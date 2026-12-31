import assert from "node:assert/strict";
import { encodeDrops } from "../src/patches/pact-tables.js";
import { test } from "node:test";
import {
  HUD,
  QUEST,
  HEADER,
  DRAIN,
  DRAIN_RETURN,
  HUNTER,
  TABLES,
  SAVE,
  REWARD_BOX,
  EQUIPMENT_BOX,
  POUCH,
  ITEM_BOX,
  HUNTER_POUCH,
  LIVE_POUCH,
  CLEARED_FN,
  EXTERNS,
  FREE_SLOT_FN,
  LARGE,
  makeLarge,
  LEVEL_FN,
  SETTLE,
  B,
  POOL,
  DEFAULT_DROPS,
  ANY_LEVEL,
  quest,
  type Quest,
  offers,
  seal,
  take,
  next,
} from "./pact-harness.js";
import {
  questOffering,
  penalty,
  reward,
  amount,
  weightOf,
  questText,
  glass,
  jackpot,
  JACKPOT,
  JACKPOT_REWARDS,
  COIN_ITEM,
  PERK,
  perked,
} from "./pact-helpers.js";

test("the pact waits for the Guild's first urgent quest or the Village's", () => {
  const offered = (done: number[]) => {
    const q = quest(
      POOL,
      [LARGE],
      ANY_LEVEL,
      DEFAULT_DROPS,
      LEVEL_FN,
      800,
      FREE_SLOT_FN,
      EXTERNS,
      (id) => (done.includes(id) ? 1 : 0),
    );
    return q.frame()[0] === "Hunter's Pact";
  };
  assert.equal(offered([]), false);
  assert.equal(offered([1101, 10101]), false);
  assert.equal(offered([1104]), true);
  assert.equal(offered([10104]), true);
});

test("a quest opens the window: three pacts, each a penalty and its reward, and a way out", () => {
  const q = quest();
  const lines = q.frame();
  assert.equal(lines[0], "Hunter's Pact");
  const o = offers(lines);
  assert.equal(o.length, 3);
  assert.equal(new Set(o.map((x) => x.penalty)).size, 3);
  for (const { reward } of o) {
    assert.match(
      reward,
      /^(Zenny \+\d+z|Quest rewards \+[123]|Iron Ore x(10|20)|Machalite Ore x(5|10)|Dragonite Ore x(2|10 \+\d+z)|Bone Kris)$/,
    );
  }
  assert.ok(lines.includes("Hunt without a pact"));
  assert.equal(lines[1], "Quest pays 900z", "what the quest pays, then the offers");
  assert.ok(
    o.every((x) => !x.taken),
    "none taken",
  );
});

test("while it's open the game gets no buttons, no stick, and the clock stands still", () => {
  const q = quest();
  q.frame();
  q.cpu.setU32(QUEST + 0x10, 89990); // the game ticks the clock
  q.frame(B.down);
  assert.deepEqual(q.pad(), [0, 0]);
  assert.equal(q.cpu.u32(QUEST + 0x10), 90000);
});

test("taking no penalty changes nothing", () => {
  const q = quest();
  const m = q.monster(0, 3000, 1.5);
  q.frame();
  const state = () => [
    q.cpu.bytes(QUEST, 0x720),
    q.cpu.bytes(HEADER, 0x900),
    q.cpu.bytes(HUNTER, 0x700),
    q.cpu.bytes(SAVE, 0x2000),
  ];
  const before = state();
  // START does nothing here: the window stays, and the game doesn't get it.
  q.frame(B.start);
  assert.deepEqual(q.pad(), [0, 0]);
  assert.equal(q.frame()[0], "Hunter's Pact");
  seal(q);
  // Circle is held back until it's let go; then the game gets the pad again.
  for (let k = 0; k < 5; k++) q.frame();
  q.frame(B.circle);
  assert.equal(q.pad()[0], B.circle);
  q.complete();
  assert.deepEqual(state(), before);
  assert.equal(q.cpu.u16(m + 0x41e), 3000);
  assert.equal(q.attackOf(m), 1.5);
  assert.deepEqual(q.frame(), [], "the window is closed");
});

test("taking a pact shows it, and the last row seals", () => {
  const q = quest();
  q.frame();
  const lines = q.press(B.cross);
  assert.deepEqual(
    offers(lines).map((o) => o.taken),
    [true, false, false],
  );
  assert.ok(lines.includes("Seal the pact"));
  const off = q.press(B.cross);
  assert.ok(off.includes("Hunt without a pact"));
});

test("a zenny reward pays the amount it shows", () => {
  const { q } = questOffering((o) => /^Zenny/.test(o.reward) && !/^One cart/.test(o.penalty));
  const list = take(q, reward(/^Zenny/));
  const zenny = list.find(reward(/^Zenny/))!;
  // Low Rank 0 stars: 40%, 80% or 160% of the rank pay, 1000z.
  assert.equal(amount(zenny), [400, 800, 1600][weightOf(zenny) - 1]);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + amount(zenny));
  assert.equal(q.cpu.u32(QUEST + 0x18), Math.ceil((300 * (900 + amount(zenny))) / 900));
  assert.equal(q.cpu.u32(HEADER + 0x3c), 50, "HRP as it was");
});

test("a zenny pact pays its rank's pay for the quest's stars, whatever the quest pays", () => {
  // [rank, stars, the weight 2 pay]: Low 3★, High 8★, G 11★, and stars past the table as its last.
  for (const [rank, stars, pay] of [
    [1, 3, 2000],
    [2, 8, 10000],
    [5, 11, 24000],
    [5, 15, 24000],
  ] as const) {
    for (const questPay of [12, 60000]) {
      const q = quest();
      const paid = new Set<string>();
      for (let n = 1; n < 400; n++) {
        q.setUpQuest(90000 + n, rank);
        q.cpu.setU8(HEADER + 0x66, stars);
        q.cpu.setU32(QUEST + 0x14, questPay);
        q.settle();
        for (const o of offers(q.frame())) {
          if (!jackpot(o) && /^Zenny/.test(o.reward)) paid.add(`${weightOf(o)} ${amount(o)}`);
        }
      }
      assert.deepEqual(
        [...paid].sort(),
        [`1 ${(pay * 2) / 5}`, `2 ${(pay * 4) / 5}`, `3 ${(pay * 8) / 5}`],
        `rank ${rank}, ${stars}★, quest ${questPay}z`,
      );
    }
  }
});

test("a quest of no rank's zenny pact pays a share of its own pay", () => {
  // [rank byte, quest ID]: Treasure Hunting, Subjugation Training, a Challenge quest; and a Low Rank one beside them.
  for (const [rank, id, pay] of [
    [3, 4001, 6000],
    [4, 22001, 6000],
    [0, 61003, 6000],
    [0, 61999, 6000],
    [0, 62000, 1000],
    [1, 10001, 1000],
  ] as const) {
    const q = quest();
    const paid = new Set<string>();
    for (let n = 1; n < 400; n++) {
      q.setUpQuest(90000 + n, rank);
      q.cpu.setU16(HEADER + 0x64, id);
      q.cpu.setU32(QUEST + 0x14, 6000);
      q.settle();
      for (const o of offers(q.frame())) {
        if (!jackpot(o) && /^Zenny/.test(o.reward)) paid.add(`${weightOf(o)} ${amount(o)}`);
      }
    }
    assert.deepEqual(
      [...paid].sort(),
      [`1 ${(pay * 2) / 5}`, `2 ${(pay * 4) / 5}`, `3 ${(pay * 8) / 5}`],
      `rank ${rank}, quest ${id}`,
    );
  }
});

test("no HRP, and no two pacts in a window give the same thing", () => {
  // Iron Ore in every grade: it may come up once a window, never twice.
  const ore = (amount: number) => [{ id: 202, type: 0xff, amount, name: "Iron Ore" }];
  const q = quest([
    [ore(10), ore(5), ore(2), [{ id: 40, type: 5, amount: 1, name: "Bone Kris" }]],
    [[], [], [], []],
    [[], [], [], []],
  ]);
  let ores = 0;
  for (let n = 1; n < 300; n++) {
    const list = next(q, n);
    const here = list.filter(reward(/^Iron Ore/)).length;
    assert.ok(here <= 1, list.map((o) => o.reward).join(", "));
    ores += here;
    for (const o of list) assert.doesNotMatch(o.reward, /^HRP/);
    assert.equal(new Set(list.map((o) => o.reward.replace(/\d+/g, ""))).size, 3);
  }
  assert.ok(ores > 50, "it does come up");
});

test("monsters' health is never a pact: their attack is", () => {
  const q = quest();
  let attack = 0;
  for (let n = 1; n < 300; n++) {
    for (const o of next(q, n)) {
      assert.doesNotMatch(o.penalty, /health \+/);
      if (/^Monsters' attack/.test(o.penalty)) attack++;
    }
  }
  assert.ok(attack > 30, `${attack}`);
});

test("a quest won by turning in the box's ticket offers no pacts", () => {
  const q = quest();
  for (let n = 1; n < 20; n++) {
    assert.deepEqual(next(q, n, 1, "ticket"), []);
    // Treasure Hunting: type 16, with its Limited Paw Pass (928) in the box.
    q.setUpQuest(90000 + n);
    q.cpu.setU8(HEADER + 0x4c, 16);
    q.cpu.load(HEADER + 0x6c, [2, 928 | (1 << 16)]);
    q.cpu.load(HEADER + 0x700, [0x0002_0064, 0x0001_03a0, 0x01f4_0000]);
    q.settle();
    assert.deepEqual(offers(q.frame()), []);
  }
  assert.equal(next(q, 100, 1, "delivery").length, 3, "a delivery of what's gathered does");
});

/**
 * A horde quest: a hunt by its type, won by its Paw Pass Ticket, which the box
 * holds once its supplies come (SupplyCond). `n` a new quest's (a fuller clock).
 */
const horde = (q: Quest, n: number, cond: number) => {
  q.setUpQuest(90000 + n);
  q.cpu.load(HEADER + 0x6c, [2, 927 | (1 << 16)]);
  q.cpu.load(HEADER + 0x700, [0x0002_0064, 0x0001_039f, 0x01f4_0000]);
  q.cpu.setU8(HEADER + 0x46, cond);
  q.settle();
  return offers(q.frame());
};

test("a horde quest, whose ticket comes with its later supplies, offers pacts; one with the ticket from the start doesn't", () => {
  const q = quest();
  const seen = new Set<string>();
  for (let n = 1; n < 300; n++) {
    assert.deepEqual(horde(q, 2 * n, 0), [], "the ticket in the box from the start");
    const list = horde(q, 2 * n + 1, 2);
    assert.equal(list.length, 3);
    for (const o of list) seen.add(o.penalty);
  }
  // Time over wins it: no time limit pact; and no Added monster beside its ticket.
  assert.ok(![...seen].some((p) => /^Time limit:|^Added monster/.test(p)), [...seen].join(", "));
  assert.ok(
    [...seen].some((p) => /^Monsters' attack/.test(p)),
    "its monsters' pacts",
  );
});

/** The quest's goals: [flags, id, count] left (quest +0x728) and as set (+0x738). */
const goals = (q: Quest) =>
  [0x728, 0x738].map((at) =>
    [0, 8].map((k) => [
      q.cpu.u32(QUEST + at + k),
      q.cpu.u16(QUEST + at + k + 4),
      q.cpu.u16(QUEST + at + k + 6),
    ]),
  );

test("a delivery asks for more: the quest's goal, which the game checks, and the file's target", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  // Three delivered already: the game works out what's left from the count as set.
  q.cpu.setU16(QUEST + 0x72e, 7);
  take(q, penalty(/^Deliver twice/));
  assert.deepEqual(goals(q), [
    [
      [0x12, 300, 17],
      [0x11, LARGE, 1],
    ],
    [
      [0x12, 300, 20],
      [0x11, LARGE, 1],
    ],
  ]);
  assert.equal(q.cpu.u16(HEADER + 0x72), 20);
  const half = questOffering(penalty(/^Deliver 50%/), 1, "delivery").q;
  take(half, penalty(/^Deliver 50%/));
  assert.deepEqual(goals(half)[1]![0], [0x12, 300, 15]);
  assert.deepEqual(goals(half)[0]![0], [0x12, 300, 15]);
  assert.equal(half.cpu.u16(HEADER + 0x72), 15);
  // A delivery without a large monster never offers monster penalties.
  for (let n = 1; n < 100; n++) {
    for (const o of next(q, 5000 + n, 1, "delivery")) assert.doesNotMatch(o.penalty, /^Monsters/);
  }
});

test("the goal line says the new number, in each language's digits", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  const lines = {
    en: "Deliver 10 Mountain\nHerbs",
    de: "10 Gebirgskräuter abliefern",
    jp: "雪山草１０本の納品",
    none: "Deliver the herbs",
    two: "Area 2: deliver 10",
  };
  const order = ["jp", "en", "de", "en", "two", "none", "en"] as const;
  const table = 0x880;
  let at = 0x900;
  const blockOf: Record<string, number> = {};
  for (const [k, line] of Object.entries(lines)) {
    const block = at;
    q.cpu.fill(HEADER + block, 0x20, 0);
    q.cpu.write(HEADER + block + 0x20, Buffer.from(line + "\0"));
    q.cpu.setU32(HEADER + block + 4, block + 0x20);
    blockOf[k] = block;
    at += 0x60;
  }
  order.forEach((k, n) => q.cpu.setU32(HEADER + table + n * 4, blockOf[k]!));
  q.cpu.setU32(HEADER + 0x60, table);
  take(q, penalty(/^Deliver twice/));
  const goal = (n: number) => {
    const block = q.cpu.u32(HEADER + table + n * 4);
    const bytes = q.cpu.bytes((HEADER + q.cpu.u32(HEADER + block + 4)) >>> 0, 200);
    return bytes.subarray(0, bytes.indexOf(0)).toString("utf8");
  };
  assert.deepEqual(
    order.map((_, n) => goal(n)),
    [
      "雪山草２０本の納品",
      "Deliver 20 Mountain\nHerbs",
      "20 Gebirgskräuter abliefern",
      "Deliver 20 Mountain\nHerbs",
      "Area 2: deliver 20",
      "Deliver the herbs",
      "Deliver 20 Mountain\nHerbs",
    ],
  );
  // The same line is made once: the English blocks share it.
  const offset = (n: number) => q.cpu.u32(HEADER + q.cpu.u32(HEADER + table + n * 4) + 4);
  assert.equal(offset(1), offset(3));
  assert.equal(offset(5), blockOf.none! + 0x20, "a line without the number stays");
});

test("the goal lines fit EU's longest, five languages; a line too long to copy stays", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  // Five lines of 55 bytes and their ends: 280, more than 256 in all.
  const lines = ["E", "D", "F", "S", "I"].map((c) => `Deliver 10 ${c.repeat(44)}`);
  lines.push(`Deliver 10 ${"L".repeat(170)}`);
  const table = 0x880;
  lines.forEach((line, n) => {
    const block = 0x900 + n * 0x100;
    q.cpu.fill(HEADER + block, 0x20, 0);
    q.cpu.write(HEADER + block + 0x20, Buffer.from(line + "\0"));
    q.cpu.setU32(HEADER + block + 4, block + 0x20);
    q.cpu.setU32(HEADER + table + n * 4, block);
  });
  q.cpu.setU32(HEADER + table + 24, 0x900);
  q.cpu.setU32(HEADER + 0x60, table);
  take(q, penalty(/^Deliver twice/));
  const goal = (n: number) => {
    const block = q.cpu.u32(HEADER + table + n * 4);
    const bytes = q.cpu.bytes((HEADER + q.cpu.u32(HEADER + block + 4)) >>> 0, 400);
    return bytes.subarray(0, bytes.indexOf(0)).toString("utf8");
  };
  assert.deepEqual(
    [0, 1, 2, 3, 4].map(goal),
    lines.slice(0, 5).map((l) => l.replace("10", "20")),
  );
  assert.equal(goal(5), lines[5], "too long: left as it was");
});

test("a goal line after the buffer is exactly full stays", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  // Two lines of 159 bytes and their ends fill all 320; the third is only the number.
  const lines = [`10 ${"E".repeat(156)}`, `10 ${"D".repeat(156)}`, "10"];
  const table = 0x880;
  q.cpu.fill(HEADER + table, 28, 0);
  lines.forEach((line, n) => {
    const block = 0x900 + n * 0x100;
    q.cpu.fill(HEADER + block, 0x20, 0);
    q.cpu.write(HEADER + block + 0x20, Buffer.from(line + "\0"));
    q.cpu.setU32(HEADER + block + 4, block + 0x20);
    q.cpu.setU32(HEADER + table + n * 4, block);
  });
  q.cpu.setU32(HEADER + 0x60, table);
  take(q, penalty(/^Deliver twice/));
  const offsets = lines.map((_, n) => q.cpu.u32(HEADER + 0x900 + n * 0x100 + 4));
  assert.equal(offsets[1]! - offsets[0]!, 160, "the first two are copied, end to end");
  assert.equal(offsets[2], 0xb20, "no room: left as it was");
});

test("a delivery the quest's goals don't hold changes neither the file nor its text", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  // Another item in the goals: the game would still ask for 10.
  for (const at of [0x738, 0x728]) q.cpu.setU16(QUEST + at + 4, 301);
  take(q, penalty(/^Deliver twice/));
  assert.equal(q.cpu.u16(HEADER + 0x72), 10);
  assert.deepEqual(goals(q)[1]![0], [0x12, 301, 10]);
});

test("the window waits for the quest to settle, and for its file", () => {
  const q = quest();
  q.setUpQuest(95000);
  for (let k = 0; k < SETTLE - 1; k++) assert.deepEqual(q.frame(), []);
  q.cpu.setU32(QUEST + 0x4c, 0); // not loaded yet
  for (let k = 0; k < 5; k++) assert.deepEqual(q.frame(), []);
  q.cpu.setU32(QUEST + 0x4c, HEADER);
  q.frame();
  assert.equal(q.frame()[0], "Hunter's Pact");
});

test("rewards match the penalty: light ones pay little, hard ones equipment far more", () => {
  const q = quest();
  const cards = [0, 0, 0];
  const pieces = [0, 0, 0];
  for (let n = 1; n < 1500; n++) {
    const list = next(q, n);
    assert.ok(list.filter(reward(/^Bone Kris$/)).length <= 1, "one piece a window at most");
    for (const o of list) {
      if (jackpot(o)) continue;
      const w = weightOf(o);
      cards[w - 1]!++;
      if (/^Bone Kris$/.test(o.reward)) pieces[w - 1]!++;
      if (/^Dragonite/.test(o.reward)) assert.equal(w, 3, o.penalty);
      // A grade's one item offered already: the grade below's, twice as many.
      if (/^Iron Ore/.test(o.reward)) assert.equal(o.reward, `Iron Ore x${w === 1 ? 10 : 20}`);
      if (/^Machalite/.test(o.reward)) assert.equal(o.reward, `Machalite Ore x${w === 2 ? 5 : 10}`);
    }
  }
  const percent = pieces.map((n, k) => (100 * n) / cards[k]!);
  assert.ok(percent[0]! < 2 && percent[1]! < 5, `light and medium: ${percent.join(", ")}`);
  // 20 in 100, a few less where another card has the piece.
  assert.ok(percent[2]! > 14 && percent[2]! < 24, `hard: ${percent.join(", ")}`);
});

test("a quest with none of the hard grade's items pays twice as many of the middle one's, within the recipes' share", () => {
  const ore = { id: 203, type: 0xff, amount: 5, name: "Machalite Ore" };
  for (const [most, shown] of [
    [0, 10],
    [7, 7],
  ] as const) {
    const q = quest([[[], [{ ...ore, most }], [], []], POOL[1]!, POOL[2]!]);
    const seen = new Set<string>();
    for (let n = 1; n < 200; n++) {
      for (const o of next(q, n).filter(reward(/^Machalite/))) {
        if (!jackpot(o)) seen.add(`${weightOf(o)} ${o.reward}`);
      }
    }
    assert.deepEqual([...seen].sort(), ["2 Machalite Ore x5", `3 Machalite Ore x${shown}`]);
  }
});

test("a hard pact short of its grade's items never pays one a middling pact already gives all it can of", () => {
  const head = { id: 206, type: 0xff, amount: 2, name: "Bullfango Head", most: 2 };
  const tusk = { id: 203, type: 0xff, amount: 5, name: "Bulldrome Tusk" };
  const seenWith = (items: (typeof head | typeof tusk)[]) => {
    const drops = encodeDrops(
      [203, 206].map((itemId) => ({ band: "low" as const, emId: LARGE, itemId })),
    );
    const q = quest([[[], items, [], []], POOL[1]!, POOL[2]!], [LARGE], ANY_LEVEL, drops);
    const seen = new Set<string>();
    for (let n = 1; n < 300; n++) {
      const list = next(q, n);
      assert.equal(list.length, 3, "still three pacts");
      for (const o of list.filter(reward(/^Bull/))) {
        if (!jackpot(o)) seen.add(`${weightOf(o)} ${o.reward}`);
      }
    }
    return [...seen].sort();
  };
  assert.deepEqual(seenWith([head, tusk]), [
    "2 Bulldrome Tusk x5",
    "2 Bullfango Head x2",
    "3 Bulldrome Tusk x10",
  ]);
  assert.deepEqual(seenWith([head]), ["2 Bullfango Head x2"], "zenny or draws instead");
});

test("a time limit pact is a third (weight 2) or a fifth (weight 3), never both in a window", () => {
  const q = quest();
  const seen = new Set<string>();
  for (let n = 1; n < 2000; n++) {
    const times = next(q, n).filter((o) => /^Time limit:/.test(o.penalty));
    assert.ok(times.length <= 1, times.map((o) => o.penalty).join(", "));
    for (const o of times) {
      assert.match(o.penalty, /^Time limit: (10|16|17) minutes$/);
      seen.add(`${o.penalty}:${weightOf(o)}`);
    }
  }
  assert.ok(seen.has("Time limit: 16 minutes:2"), [...seen].join(", "));
  assert.ok(seen.has("Time limit: 10 minutes:3"), [...seen].join(", "));
});

test("a time limit pact is named for the minutes it leaves, rounded down", () => {
  for (const [base, third, fifth] of [
    [15, "5 minutes", "3 minutes"],
    [50, "16 minutes", "10 minutes"],
    [3, "1 minute", "0 minutes"],
  ] as const) {
    const q = quest();
    const seen = new Map<string, number>();
    for (let n = 1; n < 400; n++) {
      q.setUpQuest(90000 + n);
      q.cpu.setU32(HEADER + 0x5c, base * 1800);
      q.settle();
      for (const o of offers(q.frame())) {
        if (/^Time limit:/.test(o.penalty)) seen.set(o.penalty, weightOf(o, base));
      }
    }
    assert.equal(seen.get(`Time limit: ${third}`), 2, `${base} minutes, a third`);
    assert.equal(seen.get(`Time limit: ${fifth}`), 3, `${base} minutes, a fifth`);
  }
});

for (const [by, word] of [
  [3, "third"],
  [5, "fifth"],
] as const) {
  const timeLimit =
    by === 3 ? penalty(/^Time limit: 1[67] minutes$/) : penalty(/^Time limit: 10 minutes$/);
  test(`Time limit cut to a ${word}: the limit becomes a ${word}, the clock that less the time played`, () => {
    const { q, time } = questOffering(timeLimit);
    // The file's limit: the clock has 600 ticks (20 s) gone.
    const limit = time + 600;
    q.cpu.setU32(HEADER + 0x5c, limit);
    take(q, timeLimit);
    const cut = Math.floor(limit / by);
    assert.equal(q.cpu.u32(HEADER + 0x5c), cut, `the quest card shows a ${word} of the limit`);
    assert.equal(q.cpu.u32(QUEST + 0x10), cut - 600, "time spent (limit less clock) stays 20 s");
    assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff, "the quest file is read again next time");
    assert.deepEqual(q.frame(), [], "sealed");
  });

  test(`Time limit cut to a ${word}: a ${word} of the limit already played cuts the clock to a ${word}, the limit by as much`, () => {
    const { q, time } = questOffering(timeLimit);
    q.cpu.setU32(HEADER + 0x5c, time * by);
    take(q, timeLimit);
    const left = Math.floor(time / by);
    assert.equal(q.cpu.u32(QUEST + 0x10), left);
    assert.equal(q.cpu.u32(HEADER + 0x5c), time * by - (time - left), "time spent as it was");
  });

  test(`Time limit cut to a ${word}: a limit under the clock becomes a ${word}, the clock with it`, () => {
    const { q } = questOffering(timeLimit);
    q.cpu.setU32(HEADER + 0x5c, 1000);
    take(q, timeLimit);
    assert.equal(q.cpu.u32(HEADER + 0x5c), Math.floor(1000 / by));
    assert.equal(q.cpu.u32(QUEST + 0x10), Math.floor(1000 / by));
  });

  test(`Time limit cut to a ${word}: with no limit, or no file, the clock keeps a ${word} and nothing else changes`, () => {
    for (const file of [true, false]) {
      const { q, time } = questOffering(timeLimit);
      q.cpu.setU32(HEADER + 0x5c, file ? 0 : 90000);
      if (!file) q.cpu.setU32(QUEST + 0x4c, 0);
      take(q, timeLimit);
      assert.equal(q.cpu.u32(QUEST + 0x10), Math.floor(time / by), `file ${file}`);
      assert.equal(q.cpu.u32(HEADER + 0x5c), file ? 0 : 90000, `file ${file}: the limit as it was`);
    }
  });
}

test("one cart: the first faint takes the whole reward", () => {
  const { q } = questOffering(penalty(/^One cart/));
  take(q, penalty(/^One cart/));
  assert.equal(q.cpu.u32(QUEST + 0x18), q.cpu.u32(QUEST + 0x14));
});

test("the quest's details list the sealed pact in every language, in place of its description", () => {
  const q = quest();
  // A window with a zenny pact and no jackpot, so the quest's pay is the zenny pact's alone.
  let shown = next(q, 1);
  for (let n = 2; n < 2000; n++) {
    shown = next(q, n);
    if (shown.some(reward(/^Zenny/)) && !shown.some(jackpot)) break;
  }
  assert.ok(shown.some(reward(/^Zenny/)) && !shown.some(jackpot));
  const text = questText(q);
  const rest = text.rest();
  const list = take(q, () => true);
  const pact = list.map((o) => `${o.penalty}\n★ ${o.reward}`).join("\n");
  assert.deepEqual(text.details(), Array(7).fill(pact));
  assert.deepEqual(text.rest(), rest, "the fail conditions, other strings and tables as they were");
  // The zenny it lists is what the window showed and the quest now pays on top.
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + amount(list.find(reward(/^Zenny/))!));
  assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff, "the quest file is read again next time");
});

test("the details list only the pacts taken, and stay as they were without one", () => {
  const { q } = questOffering(penalty(/^One cart/));
  const text = questText(q);
  const list = take(q, penalty(/^One cart/));
  const taken = list.find(penalty(/^One cart/))!;
  assert.equal(text.details()[1], `${taken.penalty}\n★ ${taken.reward}`);
  const none = quest();
  const before = questText(none).details();
  assert.equal(before[1], "It seems that");
  none.frame();
  seal(none);
  none.frame();
  assert.deepEqual(questText(none).details(), before);
});

test("monsters' attack goes up once, and again after rage resets it; their health is left be", () => {
  const { q } = questOffering(penalty(/^Monsters' attack/));
  const m = q.monster(0, 3000, 1.5);
  const list = take(q, penalty(/^Monsters' attack/));
  const atk = Number(list.find(penalty(/attack/))!.penalty.match(/\+(\d+)%/)![1]);
  for (let k = 0; k < 3; k++) q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 3000);
  assert.equal(q.cpu.u16(m + 0x2e4), 3000);
  assert.ok(Math.abs(q.attackOf(m) - (1.5 * (100 + atk)) / 100) < 1e-5);
  // Rage sets the multiplier again.
  const f = Buffer.alloc(4);
  f.writeFloatLE(2);
  q.cpu.setU32(m + 0x380, f.readUInt32LE());
  q.frame();
  assert.ok(Math.abs(q.attackOf(m) - (2 * (100 + atk)) / 100) < 1e-5);
  q.frame();
  assert.ok(Math.abs(q.attackOf(m) - (2 * (100 + atk)) / 100) < 1e-5, "once per change");
});

test("no supply box empties the list, keeping its end marker, and the game's copy in the save", () => {
  const { q } = questOffering(penalty(/^No supply box$/));
  // The game copies the supplies into the reward box when the quest loads.
  q.cpu.load(REWARD_BOX, [0x0002_0064, 0x000a_0065]);
  take(q, penalty(/^No supply box$/));
  assert.deepEqual(q.cpu.bytes(REWARD_BOX, 16), Buffer.alloc(16));
  assert.equal(q.cpu.u16(HEADER + 0x700), 0);
  assert.equal(q.cpu.u16(HEADER + 0x702), 500);
});

test("no supply box leaves the key items: Paw Passes, siege shot and what the quest asks for", () => {
  const { q } = questOffering(penalty(/^No supply box$/));
  // The goal: deliver 1 of item 205.
  q.cpu.load(HEADER + 0x6c, [2, 205 | (1 << 16)]);
  // 2× 100, a Paw Pass Ticket, 10 Ballista S, 5× 101, 1× 205, 2 Limited Paw Passes, end (quest 500).
  const list = [0x0002_0064, 0x0001_039f, 0x000a_0369, 0x0005_0065, 0x0001_00cd, 0x0002_03a0];
  q.cpu.load(HEADER + 0x700, [...list, 0x01f4_0000]);
  // The game's copy, with a gap before its last two: every slot is looked at.
  q.cpu.load(REWARD_BOX, [...list.slice(0, 4), 0, 0x0001_0064, ...list.slice(4)]);
  take(q, penalty(/^No supply box$/));
  const kept = [0x0001_039f, 0x000a_0369, 0x0001_00cd, 0x0002_03a0];
  const words = (at: number, n: number) =>
    Array.from({ length: n }, (_, k) => q.cpu.u32(at + k * 4));
  assert.deepEqual(words(HEADER + 0x700, 5), [...kept, 0x01f4_0000]);
  assert.deepEqual(words(REWARD_BOX, 16), [...kept, ...Array(12).fill(0)]);
});

test("no supply box empties all 32 slots of the game's copy, a long box's last ones too", () => {
  const { q } = questOffering(penalty(/^No supply box$/));
  // 31 supplies, as the Guild's hunts have for four, then a Paw Pass Ticket.
  const list = [...Array.from({ length: 31 }, (_, k) => 0x0001_0064 + k), 0x0001_039f];
  q.cpu.load(HEADER + 0x700, [...list, 0x01f4_0000]);
  q.cpu.load(REWARD_BOX, list);
  // What follows the 32 slots in the save stays.
  q.cpu.setU32(REWARD_BOX + 32 * 4, 0x1234_5678);
  take(q, penalty(/^No supply box$/));
  const words = Array.from({ length: 33 }, (_, k) => q.cpu.u32(REWARD_BOX + k * 4));
  assert.deepEqual(words, [0x0001_039f, ...Array(31).fill(0), 0x1234_5678]);
  assert.deepEqual(
    [0, 4].map((k) => q.cpu.u32(HEADER + 0x700 + k)),
    [0x0001_039f, 0x01f4_0000],
  );
});

test("no supply box isn't offered where the box holds only key items, or key items with supplies that come later", () => {
  const q = quest();
  // A Paw Pass Ticket alone; or 2× 100 and a Ballista S on a quest whose supplies come later (SupplyCond).
  const boxes = [
    { list: [0x0001_039f, 0x01f4_0000], cond: 0, offered: false },
    { list: [0x0002_0064, 0x000a_0369, 0x01f4_0000], cond: 1, offered: false },
    { list: [0x0002_0064, 0x01f4_0000], cond: 1, offered: true },
  ];
  for (const [i, box] of boxes.entries()) {
    let seen = false;
    for (let n = 1; n < 200; n++) {
      q.setUpQuest(90000 + i * 1000 + n);
      q.cpu.load(HEADER + 0x700, box.list);
      q.cpu.setU8(HEADER + 0x46, box.cond);
      q.settle();
      if (offers(q.frame()).some((o) => o.penalty === "No supply box")) seen = true;
    }
    assert.equal(seen, box.offered, JSON.stringify(box));
  }
});

test("no supply box isn't offered in High or G Rank", () => {
  const q = quest();
  for (const rank of [2, 5]) {
    let seen = false;
    for (let n = 1; n < 200; n++) {
      q.setUpQuest(95000 + rank * 1000 + n);
      q.cpu.load(HEADER + 0x700, [0x0002_0064, 0x01f4_0000]);
      q.cpu.setU8(HEADER + 0x44, rank);
      q.settle();
      if (offers(q.frame()).some((o) => o.penalty === "No supply box")) seen = true;
    }
    assert.equal(seen, false, `rank ${rank}`);
  }
});

test("frail caps the hunter's health", () => {
  const { q } = questOffering(penalty(/^Frail/));
  take(q, penalty(/^Frail/));
  assert.equal(q.cpu.u16(HUNTER + 0x41e), 50);
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 50);
});

test("a jackpot: rarely, on a hunt, the last pact, each leaving out what it already holds", () => {
  const q = quest();
  let windows = 0;
  const seen = new Set<string>();
  for (let n = 1; n < 1500; n++) {
    const list = next(q, n);
    const k = list.findIndex(jackpot);
    if (k < 0) continue;
    windows++;
    assert.equal(k, 2, "the last");
    assert.equal(list.filter(jackpot).length, 1);
    const name = list[2]!.penalty.split(/[: ]/)[0]!;
    seen.add(name);
    assert.equal(list[2]!.reward, JACKPOT_REWARDS[name]);
    const others = list.slice(0, 2);
    assert.ok(!others.some(reward(/^Dragonite/)), "its item no other pact gives");
    const left = {
      Glass: /^One cart|^Frail/,
      Exhausted: /^Winded/,
      Bleeding: /^Frail/,
      Brawl: /^Unseen/,
    }[name];
    if (left) assert.ok(!others.some(penalty(left)), list.map((o) => o.penalty).join(", "));
  }
  // About one window in 10, and each of the five comes up (Clean cuts is a Blademaster's: the test hunter has no blade).
  assert.ok(windows > 90 && windows < 220, `${windows} of 1499`);
  assert.deepEqual([...seen].sort(), ["Bleeding", "Brawl", "Exhausted", "Glass", "Lost"]);
  for (const kind of ["delivery"] as const) {
    for (let n = 1; n < 300; n++) {
      assert.ok(
        !next(q, 2000 + n, 1, kind).some(jackpot),
        "only where there's a monster to hunt or points to gather from",
      );
    }
  }
});

test("capture or nothing only where the quest's target can be captured", () => {
  const q = quest(POOL, []);
  for (let n = 1; n < 1000; n++) {
    assert.ok(!next(q, n).some(penalty(/^Capture/)));
  }
});

/** A large monster that isn't the harness's target, and can't be captured there (Rathalos); a small one (Kelbi). */
const RATHALOS = 11;
const KELBI = 3;

/** A hunt quest whose tables list Rathalos beside the target; the clocks (up to 20) it offers Capture or nothing at. */
let captureClocks: number[] | undefined;
function withRathalos(q: Quest, n: number) {
  q.setUpQuest(90000 + n);
  q.cpu.setU16(HEADER + 0x640 + 60, RATHALOS);
  q.cpu.setU16(HEADER + 0x640 + 120, 0xffff);
}
function clocksOfferingCapture() {
  if (captureClocks) return captureClocks;
  const q = quest();
  makeLarge(q.cpu, RATHALOS);
  captureClocks = [];
  for (let n = 1; n < 400 && captureClocks.length < 20; n++) {
    withRathalos(q, n);
    q.settle();
    if (offers(q.frame()).some(penalty(/^Capture/))) captureClocks.push(n);
  }
  return captureClocks;
}

test("capture or nothing goes by the quest's targets: another monster there that can't be captured doesn't keep it out", () => {
  assert.ok(clocksOfferingCapture().length > 0);
});

test("capture or nothing isn't offered without a large monster to hunt in the goals, nor where one there can't be captured", () => {
  const q = quest();
  makeLarge(q.cpu, RATHALOS);
  const cases: [string, number[]][] = [
    ["no goal", [0, 0, 0, 0]],
    ["a delivery", [2, 300 | (10 << 16), 0, 0]],
    ["a small monster's hunt", [1, KELBI | (10 << 16), 0, 0]],
    ["a hunt of one that can't be captured", [1, RATHALOS | (1 << 16), 0, 0]],
    ["a second goal that can't be captured", [1, LARGE | (1 << 16), 1, RATHALOS | (1 << 16)]],
  ];
  // Only at clocks where the quest as it is offers it.
  for (const [name, goals] of cases) {
    for (const n of clocksOfferingCapture()) {
      withRathalos(q, n);
      q.cpu.load(HEADER + 0x6c, goals);
      q.settle();
      assert.ok(!offers(q.frame()).some(penalty(/^Capture/)), name);
    }
  }
});

test("capture or nothing: only the quest's targets are kills, the Added monster's goal among them", () => {
  const capture = penalty(/^Capture/);
  /** Capture or nothing sealed, Rathalos killed, with `second` as the quest's second goal (left and as set). */
  const kill = (second: number[] | null, captured = false, index = 0) => {
    const { q } = questOffering(capture);
    makeLarge(q.cpu, RATHALOS);
    const m = q.monster(1, 3000, 1);
    q.cpu.setU8(m + 0x1e8, RATHALOS);
    take(q, capture);
    q.frame();
    if (second) for (const at of [0x730, 0x740]) q.cpu.load(QUEST + at, second);
    q.frame();
    const sealed = q.cpu.u32(QUEST + 0x14);
    if (captured) q.cpu.call(q.symbol("rf_pact_captured"), [RATHALOS, index]);
    q.cpu.setU16(m + 0x2e4, 0);
    const lines = q.frame();
    return {
      sealed,
      now: q.cpu.u32(QUEST + 0x14),
      toast: lines.includes("Killed, not captured: no pay"),
    };
  };
  // In no goal: it wandered in, and its kill keeps the pay.
  const stray = kill(null);
  assert.ok(stray.sealed > 0);
  assert.equal(stray.now, stray.sealed);
  assert.ok(!stray.toast);
  // Named by a goal that isn't a hunt (Break's part): still no kill of the pact's.
  const part = kill([0x4014, RATHALOS | (1 << 16)]);
  assert.equal(part.now, part.sealed);
  assert.ok(!part.toast);
  // The second goal hunts it, as the Added monster's does once it's out: a kill.
  const added = kill([0x11, RATHALOS | (1 << 16)]);
  assert.ok(added.sealed > 0);
  assert.equal(added.now, 0);
  assert.ok(added.toast);
  // Captured in the other half of a party that was split, so it falls here: no kill.
  const apart = kill([0x11, RATHALOS | (1 << 16)], true);
  assert.equal(apart.now, apart.sealed);
  assert.ok(!apart.toast);
  // Another of its kind was: this one's a kill.
  assert.ok(kill([0x11, RATHALOS | (1 << 16)], true, 1).toast);
});

test("a jackpot shows its item's icon and no more words; zenny alone where the rank has no rare item", () => {
  const { q } = questOffering(glass);
  q.frame();
  assert.ok(
    q.icons().some(([id]) => id === 204),
    "Dragonite Ore's icon",
  );
  q.press(B.right);
  const on = q.press(B.right); // the cursor on the jackpot, the last pact
  assert.ok(!on.some((line) => /faster/i.test(line)), "no rule");
  assert.equal(
    on.filter((line) => /faint/.test(line)).length,
    offers(on).filter((o) => /faint/.test(o.penalty)).length,
    "faints only in penalties",
  );
  assert.ok(on.at(-1)!.includes("Choose"), "the controls, last");
  // High Rank's pool has no items: eight times its pay, 40000z.
  const high = questOffering(glass, 2).q;
  const list = offers(high.frame());
  assert.equal(list.find(glass)!.reward, "Zenny +40000z");
  assert.ok(
    high.icons().some(([id]) => id === COIN_ITEM),
    "the game's coin",
  );
});

test("Glass holds health at 1, one cart, and pays its jackpot for a completed quest", () => {
  const { q } = questOffering(glass);
  take(q, glass);
  q.frame();
  for (const at of [0x2e4, 0x41c, 0x41e]) assert.equal(q.cpu.u16(HUNTER + at), 1);
  // A potion: still 1.
  q.cpu.setU16(HUNTER + 0x2e4, 80);
  q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 1);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 8000);
  assert.equal(q.cpu.u32(QUEST + 0x18), q.cpu.u32(QUEST + 0x14), "a faint fails");
  q.complete();
  assert.deepEqual([q.cpu.u16(REWARD_BOX), q.cpu.u16(REWARD_BOX + 2)], [204, 10]);
});

test("Glass: heat, a hunter's bomb and an item don't hurt; a monster's attack, poison and lava do", () => {
  const { q } = questOffering(glass);
  const monster = 0x09b30000;
  const attack = 0x09b31000;
  const hit = (by: number, setBy = 0) => {
    q.cpu.setU8(HUNTER + 0x285, 2);
    q.cpu.setU32(HUNTER + 0x2f4, by);
    q.cpu.setU32(HUNTER + 0x2f0, attack);
    q.cpu.setU32(attack + 0x10, setBy);
  };
  q.cpu.setU8(monster + 0x1e9, 1);
  q.cpu.setU8(HUNTER + 0x1e9, 0);
  assert.equal(q.healHook(-30), -30, "before it is sealed");
  assert.equal(q.call(DRAIN, HUNTER, 1), false, "nor is the heat stopped");
  take(q, glass);
  q.frame();
  assert.equal(q.healHook(-1, HUNTER, DRAIN_RETURN), -1, "poison and lava");
  assert.equal(q.healHook(-10), 0, "an item, no hit waiting");
  assert.equal(q.call(DRAIN, HUNTER, 1), true, "the heat's tick is skipped");
  assert.equal(q.call(DRAIN, monster, 1), false, "only the hunter's");
  hit(monster);
  assert.equal(q.healHook(-30), -30, "a monster's attack");
  assert.equal(q.healHook(-30, monster), -30, "another unit's health is the game's");
  assert.equal(q.healHook(20), 20, "a heal is the game's");
  hit(HUNTER);
  assert.equal(q.healHook(-30), 0, "a hunter's attack");
  hit(0, HUNTER);
  assert.equal(q.healHook(-30), 0, "a hunter's bomb");
  hit(0, monster);
  assert.equal(q.healHook(-30), -30, "a monster's bomb");
  hit(0);
  assert.equal(q.healHook(-30), 0, "nobody's");
  q.cpu.setU32(HUNTER + 0x2f0, 0);
  assert.equal(q.healHook(-30), 0, "no attack to read");
});

test("a faint loses the jackpot: no item, its zenny off the reward, and no speed bonus", () => {
  const { q } = questOffering(glass);
  take(q, glass);
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900, "once");
  assert.equal(q.cpu.u32(QUEST + 0x18), 900, "the penalty is still the whole reward");
  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900);
  q.complete();
  assert.equal(q.cpu.u16(REWARD_BOX), 0);
});

test("a cart that loses a jackpot costs the ordinary penalty, not the quest's reward", () => {
  const exhausted = penalty(/^Exhausted: seen, -80% stamina regen$/);
  // The game's own cart takes the penalty off the reward: not yet, in the frame health reaches 0, or a frame before.
  for (const when of ["later", "same frame", "frame before"] as const) {
    const { q } = questOffering(exhausted);
    const plain = q.cpu.u32(QUEST + 0x14);
    const third = q.cpu.u32(QUEST + 0x18);
    take(q, exhausted);
    const total = q.cpu.u32(QUEST + 0x14);
    assert.ok(total > plain * 3, "a jackpot far above this small quest's pay");
    q.frame();
    const cart = () =>
      q.cpu.setU32(QUEST + 0x14, q.cpu.u32(QUEST + 0x14) - q.cpu.u32(QUEST + 0x18));
    if (when === "frame before") {
      cart();
      q.frame();
    }
    if (when === "same frame") cart();
    q.cpu.setU16(HUNTER + 0x2e4, 0);
    q.frame();
    if (when === "later") cart();
    assert.equal(q.cpu.u32(QUEST + 0x14), plain - third, when);
    assert.equal(q.cpu.u32(QUEST + 0x18), third, "the next cart costs the same");
  }
});

test("Second Wind: the cart that keeps the jackpot is refunded the jackpot's share when a second one loses it", () => {
  const exhausted = penalty(/^Exhausted: seen, -80% stamina regen$/);
  const { q } = questOffering(exhausted, 1, "hunt", perked(PERK.wind | PERK.fate));
  const plain = q.cpu.u32(QUEST + 0x14);
  const third = q.cpu.u32(QUEST + 0x18);
  take(q, exhausted);
  const cart = () => q.cpu.setU32(QUEST + 0x14, q.cpu.u32(QUEST + 0x14) - q.cpu.u32(QUEST + 0x18));
  q.frame();
  cart();
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.ok(q.cpu.u32(QUEST + 0x14) > plain, "the first faint keeps the jackpot");
  q.cpu.setU16(HUNTER + 0x2e4, 1); // up again
  q.frame();
  cart();
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), plain - 2 * third, "two ordinary carts");
  assert.equal(q.cpu.u32(QUEST + 0x18), third);
});

test("a jackpot lost tells Guild Insurance and the elites what it took back, which isn't a faint", () => {
  const exhausted = penalty(/^Exhausted: seen, -80% stamina regen$/);
  const CUT = 0x08b0ee00;
  const MOVED = 0x08b0ee80;
  const REJOIN = 0x08b0ef00;
  const externs = {
    ...{ ...EXTERNS, rf_perks_zenny_cut: CUT, rf_elite_zenny_moved: MOVED },
    rf_rejoin_zenny_moved: REJOIN,
  };
  const { q } = questOffering(
    exhausted,
    1,
    "hunt",
    quest(POOL, [LARGE], ANY_LEVEL, DEFAULT_DROPS, LEVEL_FN, 800, FREE_SLOT_FN, externs),
  );
  const told: number[][] = [];
  q.cpu.native.set(CUT, () => (told.push([q.cpu.reg[4]! | 0, q.cpu.reg[5]! | 0]), 0));
  const was: number[] = [];
  q.cpu.native.set(MOVED, () => (was.push(q.cpu.reg[4]! | 0), 0));
  const rejoin: number[] = [];
  q.cpu.native.set(REJOIN, () => (rejoin.push(q.cpu.reg[4]! | 0), 0));
  const zenny = () => [q.cpu.u32(QUEST + 0x14), q.cpu.u32(QUEST + 0x18)] as const;
  const plain = zenny();
  take(q, exhausted);
  q.frame();
  q.cpu.setU32(QUEST + 0x14, zenny()[0] - zenny()[1]);
  const carted = zenny();
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.deepEqual(zenny(), [plain[0] - plain[1], plain[1]]);
  assert.deepEqual(told, [[carted[0] - zenny()[0], carted[1] - zenny()[1]]]);
  assert.deepEqual(was, [carted[0]], "and the elites, what was there before");
  assert.deepEqual(rejoin, [carted[0]], "and hunt rejoin");
});

test("an elite that comes after the seal keeps its zenny when the jackpot is lost", () => {
  const exhausted = penalty(/^Exhausted: seen, -80% stamina regen$/);
  // With Second Wind, which keeps the jackpot past a first faint; `before` is how many the quest had when it came.
  for (const before of [0, 1]) {
    for (const sameFrame of before ? [false, true] : [false]) {
      const { q } = questOffering(exhausted, 1, "hunt", perked(PERK.wind | PERK.fate));
      const plain = q.cpu.u32(QUEST + 0x14);
      const third = q.cpu.u32(QUEST + 0x18);
      take(q, exhausted);
      const cart = () =>
        q.cpu.setU32(QUEST + 0x14, q.cpu.u32(QUEST + 0x14) - q.cpu.u32(QUEST + 0x18));
      q.frame();
      const faint = (seen = true) => {
        cart();
        q.cpu.setU16(HUNTER + 0x2e4, 0);
        if (seen) q.frame();
      };
      if (before) faint(!sameFrame);
      // As elite.c's move_zenny() does.
      const elite = plain / 2;
      const was = q.cpu.u32(QUEST + 0x14);
      const cut = q.cpu.u32(QUEST + 0x18);
      q.cpu.setU32(QUEST + 0x14, was + elite);
      q.cpu.setU32(QUEST + 0x18, Math.ceil((cut * (was + elite)) / was));
      q.cpu.call(q.symbol("rf_pact_reward_moved"), [was, was + elite]);
      q.frame();
      q.cpu.setU16(HUNTER + 0x2e4, 1); // up again
      q.frame();
      if (!before) {
        faint();
        q.cpu.setU16(HUNTER + 0x2e4, 1);
        q.frame();
      }
      faint(); // the jackpot is lost
      const left = plain - before * third + elite;
      const cost = Math.ceil((third * left) / (plain - before * third));
      const which = `${before} faints before${sameFrame ? ", that frame" : ""}`;
      assert.equal(q.cpu.u32(QUEST + 0x14), left - (2 - before) * cost, which);
      assert.equal(q.cpu.u32(QUEST + 0x18), cost, which);
    }
  }
});

test("Connections' tenth, after the seal, stays on the quest's zenny when the jackpot is lost", () => {
  const exhausted = penalty(/^Exhausted: seen, -80% stamina regen$/);
  const { q } = questOffering(exhausted);
  const zenny = () => [q.cpu.u32(QUEST + 0x14), q.cpu.u32(QUEST + 0x18)] as const;
  const [plain, third] = zenny();
  take(q, exhausted);
  q.frame();
  // As perks-starter.c's st_start() does.
  const [was, cut] = zenny();
  q.cpu.setU32(QUEST + 0x14, was + was / 10);
  q.cpu.setU32(QUEST + 0x18, cut + cut / 10);
  q.cpu.call(q.symbol("rf_pact_reward_raised"), [was, was + was / 10]);
  q.frame();
  q.cpu.setU32(QUEST + 0x14, zenny()[0] - zenny()[1]);
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.deepEqual(zenny(), [plain + plain / 10 - third - third / 10, third + third / 10]);
});

test("a faint in the first hunt's last frame is in what a jackpot lost in an emergency's second leaves", () => {
  const exhausted = penalty(/^Exhausted: seen, -80% stamina regen$/);
  const { q } = questOffering(exhausted);
  const plain = q.cpu.u32(QUEST + 0x14);
  const third = q.cpu.u32(QUEST + 0x18);
  take(q, exhausted);
  q.frame();
  const cut = () => q.cpu.setU32(QUEST + 0x14, q.cpu.u32(QUEST + 0x14) - q.cpu.u32(QUEST + 0x18));
  cut();
  const bare = q.cpu.u32(QUEST + 0x14);
  q.cpu.setU8(QUEST, 1);
  q.frame();
  q.cpu.setU8(QUEST, 0);
  q.cpu.setU32(QUEST + 0x14, bare); // emergency.c puts it back
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, LARGE]);
  q.frame();
  q.cpu.setU16(HUNTER + 0x2e4, 0); // the jackpot goes, this faint's own cut still to come
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), plain - third);
});

test("the speed bonus: the jackpot's zenny again, times the share of the time left", () => {
  for (const [left, extra] of [
    [0.5, 4000],
    [0.25, 2000],
    [0, 0],
  ] as const) {
    const { q } = questOffering(glass);
    take(q, glass);
    const start = q.cpu.u32(QUEST + 0x10);
    q.cpu.setU32(QUEST + 0x10, Math.floor(start * left));
    q.frame();
    assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 8000, "nothing while it's under way");
    q.cpu.setU8(QUEST, 1); // completed (or, with no time left, timed out)
    q.frame();
    q.frame();
    // A share in whole percents of 8000z: 49% of the clock is 3920z.
    const share = Math.floor((Math.floor(start * left) * 100) / start);
    assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 8000 + 80 * share, `${left} left`);
    assert.ok(Math.abs(80 * share - extra) <= 80);
  }
});

test("an emergency's second hunt has a speed bonus of its own, on its own clock", () => {
  const { q } = questOffering(glass);
  take(q, glass);
  q.cpu.setU8(QUEST, 1); // the first hunt cleared
  q.frame();
  q.cpu.setU8(QUEST, 0); // reopened: its pay as it began, with 20 minutes
  q.cpu.setU32(QUEST + 0x14, 8900);
  q.cpu.setU32(QUEST + 0x10, 36000);
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, LARGE]);
  q.frame();
  q.cpu.setU32(QUEST + 0x10, 27000); // three quarters left
  q.cpu.setU8(QUEST, 1);
  q.frame();
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 8900 + 6000);
});

test("a faint after the quest is completed keeps the jackpot", () => {
  const { q } = questOffering(glass);
  take(q, glass);
  q.cpu.setU8(QUEST, 1); // the quest's banner, then the wait
  q.frame();
  const paid = q.cpu.u32(QUEST + 0x14);
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), paid);
  q.complete();
  assert.deepEqual([q.cpu.u16(REWARD_BOX), q.cpu.u16(REWARD_BOX + 2)], [204, 10]);
});

test("bleeding drains a point of health every two seconds, down to 1, and takes the red with it", () => {
  const { q } = questOffering(penalty(/^Bleeding/));
  take(q, penalty(/^Bleeding/));
  q.cpu.setU16(HUNTER + 0x2e4, 5);
  q.cpu.setU16(HUNTER + 0x41c, 40);
  for (let k = 0; k < 60; k++) q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 4);
  assert.equal(q.cpu.u16(HUNTER + 0x41c), 4, "no red health to win back");
  // Paused (the game's pause, or photo mode's): no time passes for it.
  for (const paused of [1, 2]) {
    q.cpu.setU8(SAVE + 0x6af1a, paused);
    for (let k = 0; k < 600; k++) q.frame();
    assert.equal(q.cpu.u16(HUNTER + 0x2e4), 4, `none drained, paused with ${paused}`);
  }
  q.cpu.setU8(SAVE + 0x6af1a, 0);
  for (let k = 0; k < 600; k++) q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 1, "never to a faint");
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 5500, "the jackpot holds");
  // Once the quest is completed, it stops.
  q.cpu.setU16(HUNTER + 0x2e4, 50);
  q.cpu.setU8(QUEST, 1);
  for (let k = 0; k < 120; k++) q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 50);
});

test("capture or nothing: a weight-2 pact, never a jackpot", () => {
  const capture = penalty(/^Capture or nothing: no kills$/);
  const { q } = questOffering(capture);
  const card = offers(q.frame()).find(capture)!;
  assert.equal(weightOf(card), 2);
  assert.ok(!JACKPOT.test(card.penalty));
});

test("capture or nothing: a kill is no pay, a capture keeps it", () => {
  const capture = penalty(/^Capture/);
  const { q } = questOffering(capture);
  const m = q.monster(0, 3000, 1);
  take(q, capture);
  q.frame();
  const sealed = q.cpu.u32(QUEST + 0x14);
  // Captured: asleep, its health above 0, to the end of the quest.
  q.cpu.setU16(m + 0x2e4, 200);
  for (let k = 0; k < 5; k++) q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), sealed);
  // Killed: neither the quest's zenny nor the pact's reward.
  q.cpu.setU16(m + 0x2e4, 0);
  assert.ok(q.frame().includes("Killed, not captured: no pay"));
  assert.equal(q.cpu.u32(QUEST + 0x14), 0);
  q.complete();
  // Nothing paid beyond the traps and bombs the box was stocked with.
  assert.equal(q.cpu.u16(REWARD_BOX + 8), 0);

  // A monster already dead when first seen isn't a kill of the hunter's.
  const again = questOffering(capture).q;
  again.monster(1, 0, 1);
  take(again, capture);
  const was = again.cpu.u32(QUEST + 0x14);
  again.frame();
  assert.equal(again.cpu.u32(QUEST + 0x14), was);
  assert.ok(was > 0);
});

test("no pay tells hunt rejoin what it took, which isn't faints", () => {
  const capture = penalty(/^Capture/);
  const REJOIN = 0x08b0ef00;
  const externs = { ...EXTERNS, rf_rejoin_zenny_moved: REJOIN };
  const { q } = questOffering(
    capture,
    1,
    "hunt",
    quest(POOL, [LARGE], ANY_LEVEL, DEFAULT_DROPS, LEVEL_FN, 800, FREE_SLOT_FN, externs),
  );
  const was: number[] = [];
  q.cpu.native.set(REJOIN, () => (was.push(q.cpu.reg[4]! | 0), 0));
  const m = q.monster(0, 3000, 1);
  take(q, capture);
  q.frame();
  const sealed = q.cpu.u32(QUEST + 0x14);
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 0);
  assert.deepEqual(was, [sealed]);
});

test("capture or nothing: the kill that completes the quest is no pay; one after it is", () => {
  const capture = penalty(/^Capture/);
  // Its health read at 0 on the frame the quest is over.
  const a = questOffering(capture).q;
  const m = a.monster(0, 3000, 1);
  take(a, capture);
  a.frame();
  a.cpu.setU16(m + 0x2e4, 0);
  a.cpu.setU8(QUEST, 1);
  a.frame();
  assert.equal(a.cpu.u32(QUEST + 0x14), 0);
  // Alive once the quest is over, then slain: no kill of the pact's.
  const b = questOffering(capture).q;
  const n = b.monster(0, 3000, 1);
  take(b, capture);
  b.frame();
  const sealed = b.cpu.u32(QUEST + 0x14);
  b.cpu.setU8(QUEST, 1);
  b.frame();
  b.cpu.setU16(n + 0x2e4, 0);
  b.frame();
  assert.equal(b.cpu.u32(QUEST + 0x14), sealed);
});

test("capture or nothing isn't offered where a goal asks for a capture already", () => {
  const q = quest();
  for (let n = 1; n < 1000; n++) {
    q.setUpQuest(90000 + n, 1, "hunt", 50);
    q.cpu.setU32(HEADER + 0x6c, 0x101);
    q.settle();
    assert.ok(!offers(q.frame()).some(penalty(/^Capture/)));
  }
});

/** The reward box's filled { item, amount } pairs (during a quest, the supply box's copy). */
const rewardBox = (q: Quest) =>
  Array.from({ length: 32 }, (_, k) => [
    q.cpu.u16(REWARD_BOX + k * 4),
    q.cpu.u16(REWARD_BOX + k * 4 + 2),
  ]).filter(([item]) => item);
const PRTBL_SHOCK = 868;
const SPLY_PITFALL = 871;
const TRANQ_BOMB = 74;
const PIT_ONLY = 20; // a Rathian-sized monster the shock trap doesn't work on

test("capture or nothing stocks the supply box with the trap its monster takes and tranquilizer bombs", () => {
  const capture = penalty(/^Capture/);
  // The shock-only monster of the harness (77), then a pitfall-only one (20), then both listed (77 and 20).
  for (const [ems, want] of [
    [[LARGE], [PRTBL_SHOCK]],
    [[PIT_ONLY], [SPLY_PITFALL]],
    [
      [LARGE, PIT_ONLY],
      [SPLY_PITFALL, PRTBL_SHOCK],
    ],
  ] as const) {
    const { q } = questOffering(capture, 1, "hunt", quest(POOL, [LARGE, PIT_ONLY]));
    ems.forEach((em, k) => q.cpu.setU16(HEADER + 0x640 + k * 60, em));
    q.cpu.setU16(HEADER + 0x640 + ems.length * 60, 0xffff);
    q.cpu.load(REWARD_BOX, [0x0002_0064]);
    take(q, capture);
    assert.deepEqual(rewardBox(q), [
      [100, 2],
      [TRANQ_BOMB, 2 * ems.length],
      ...want.map((i) => [i, 1]),
    ]);
  }
});

test("capture or nothing stocks a trap that works for every monster", () => {
  const capture = penalty(/^Capture/);
  const PURPLE = 39; // pitfall-only, as Gypceros (20) is
  const BOTH = 1; // Rathian: either trap
  const pits = (n: number) => Array.from({ length: n }, () => [SPLY_PITFALL, 1]);
  const shocks = (n: number) => Array.from({ length: n }, () => [PRTBL_SHOCK, 1]);
  for (const { ems, goals, traps, tranqs } of [
    // Hunt the Gypceros and Purple Gypceros (10404, 2108).
    {
      ems: [PIT_ONLY, PURPLE],
      goals: [
        [PIT_ONLY, 1],
        [PURPLE, 1],
      ],
      traps: pits(2),
      tranqs: 4,
    },
    // Hunt 2 Purple Gypceros (3023): one record.
    { ems: [PURPLE], goals: [[PURPLE, 2]], traps: pits(2), tranqs: 4 },
    { ems: [BOTH], goals: [[BOTH, 1]], traps: [...pits(1), ...shocks(1)], tranqs: 2 },
    { ems: [BOTH], goals: [[BOTH, 3]], traps: [...pits(1), ...shocks(1), ...pits(1)], tranqs: 6 },
    {
      ems: [PIT_ONLY, BOTH],
      goals: [
        [PIT_ONLY, 1],
        [BOTH, 1],
      ],
      traps: [...pits(1), ...shocks(1)],
      tranqs: 4,
    },
  ]) {
    const { q } = questOffering(capture, 1, "hunt", quest(POOL, [LARGE, PIT_ONLY, PURPLE, BOTH]));
    ems.forEach((em, k) => q.cpu.setU16(HEADER + 0x640 + k * 60, em));
    q.cpu.setU16(HEADER + 0x640 + ems.length * 60, 0xffff);
    goals.forEach(([em, n], k) => q.cpu.load(HEADER + 0x6c + k * 8, [1, em! | (n! << 16)]));
    q.cpu.load(REWARD_BOX, [0x0002_0064]);
    take(q, capture);
    assert.deepEqual(
      rewardBox(q),
      [[100, 2], [TRANQ_BOMB, tranqs], ...traps],
      JSON.stringify(goals),
    );
  }
});

/** Capture or nothing sealed on a quest for `ems`, its box holding `box` and the slots of `taken` taken. */
const captureStock = (ems: number[], box: number[][], taken: number[] = [], swarm = 0) => {
  const capture = penalty(/^Capture/);
  const SWARM_FN = 0x09b60000;
  const q = quest(
    POOL,
    [LARGE, PIT_ONLY, 39, 1, 11],
    ANY_LEVEL,
    DEFAULT_DROPS,
    LEVEL_FN,
    800,
    FREE_SLOT_FN,
    {
      ...EXTERNS,
      ...(swarm ? { rf_swarm_extras: SWARM_FN } : {}),
    } as typeof EXTERNS,
  );
  q.cpu.native.set(SWARM_FN, () => swarm);
  questOffering(capture, 1, "hunt", q);
  ems.forEach((em, k) => q.cpu.setU16(HEADER + 0x640 + k * 60, em));
  q.cpu.setU16(HEADER + 0x640 + ems.length * 60, 0xffff);
  q.cpu.load(HEADER + 0x6c, [1, ems[0]! | (1 << 16)]);
  q.cpu.load(
    REWARD_BOX,
    box.map(([item, amount]) => (amount! << 16) | item!),
  );
  q.cpu.setU32(TAKEN, taken.reduce((bits, s) => bits | (1 << s), 0) >>> 0);
  take(q, capture);
  return rewardBox(q);
};
/** A bit a supply slot taken. */
const TAKEN = REWARD_BOX + 0x80;
/** `n` slots of different items, but the last `spares` of them, which repeat the first's. */
const filled = (n: number, spares = 0) =>
  Array.from({ length: n }, (_, k) => [k < n - spares ? 200 + k : 200, 1]);

test("capture or nothing in a full box takes the place of spare copies, a slot each", () => {
  // Quests 60024 (a shock-only monster and two either trap works on) and 2126: two slots left.
  const box = filled(30, 4);
  assert.deepEqual(captureStock([LARGE, 1, 11], box), [
    ...box.slice(0, 28),
    [SPLY_PITFALL, 1],
    [PRTBL_SHOCK, 1],
    [TRANQ_BOMB, 6],
    [SPLY_PITFALL, 1],
  ]);
  // Nothing to spare: what fits, and never two traps in a slot.
  assert.deepEqual(captureStock([LARGE, 1], filled(30)).slice(30), [
    [TRANQ_BOMB, 4],
    [SPLY_PITFALL, 1],
  ]);
  assert.deepEqual(captureStock([LARGE], filled(32)), filled(32));
  // The second kind for one monster isn't worth a spare.
  assert.deepEqual(captureStock([1], filled(30, 4)), [
    ...filled(30, 4),
    [TRANQ_BOMB, 2],
    [SPLY_PITFALL, 1],
  ]);
});

test("capture or nothing leaves the supply slots already taken", () => {
  // The bombs' own stack taken, and a spare copy.
  assert.deepEqual(
    captureStock(
      [LARGE],
      [
        [TRANQ_BOMB, 3],
        [100, 2],
      ],
      [0],
    ),
    [
      [TRANQ_BOMB, 3],
      [100, 2],
      [TRANQ_BOMB, 2],
      [PRTBL_SHOCK, 1],
    ],
  );
  const box = filled(32, 3);
  const after = captureStock([LARGE], box, [31]);
  assert.deepEqual(after[31], box[31], "a taken slot");
  assert.deepEqual(after.slice(29, 31), [
    [PRTBL_SHOCK, 1],
    [TRANQ_BOMB, 2],
  ]);
});

test("capture or nothing stocks for a swarm's extras, the bombs no more in a slot than are carried", () => {
  assert.deepEqual(captureStock([39], [[TRANQ_BOMB, 3]], [], 5), [
    [TRANQ_BOMB, 3],
    [TRANQ_BOMB, 8],
    [TRANQ_BOMB, 4],
    ...Array.from({ length: 6 }, () => [SPLY_PITFALL, 1]),
  ]);
});

test("capture or nothing counts a monster listed in two tables once", () => {
  const capture = penalty(/^Capture/);
  const { q } = questOffering(capture);
  // A second table, with the same emID, after the first's.
  q.cpu.setU16(HEADER + 0x600 + 16, 1);
  q.cpu.setU32(HEADER + 0x600 + 16 + 12, 0x680);
  q.cpu.setU16(HEADER + 0x680, LARGE);
  q.cpu.setU16(HEADER + 0x680 + 60, 0xffff);
  take(q, capture);
  assert.deepEqual(
    rewardBox(q).find(([item]) => item === TRANQ_BOMB),
    [TRANQ_BOMB, 2],
  );
});

test("capture or nothing gives a trap its own slot, and the bombs the box's stack", () => {
  assert.deepEqual(
    captureStock(
      [LARGE],
      [
        [PRTBL_SHOCK, 1],
        [TRANQ_BOMB, 3],
      ],
    ),
    [
      [PRTBL_SHOCK, 1],
      [TRANQ_BOMB, 5],
      [PRTBL_SHOCK, 1],
    ],
  );
});

test("lost pouch on a quest that asks for a capture stocks the traps; on any other it doesn't", () => {
  const lost = penalty(/^Lost pouch/);
  for (const goal of [0x101, 0x1]) {
    const { q } = questOffering(lost);
    q.cpu.setU32(HEADER + 0x6c, goal);
    q.cpu.load(POUCH, [0x000a_0001]);
    q.cpu.load(HUNTER_POUCH, [0x000a_0001]);
    q.cpu.load(LIVE_POUCH, [0x000a_0001]);
    q.cpu.load(REWARD_BOX, [0x0002_0064]);
    take(q, lost);
    assert.deepEqual(
      rewardBox(q).map(([item]) => item),
      goal === 0x101 ? [100, TRANQ_BOMB, PRTBL_SHOCK] : [100],
    );
  }
  // The second goal slot counts too.
  const { q } = questOffering(lost);
  q.cpu.setU32(HEADER + 0x74, 0x101);
  q.cpu.load(POUCH, [0x000a_0001]);
  q.cpu.load(HUNTER_POUCH, [0x000a_0001]);
  q.cpu.load(LIVE_POUCH, [0x000a_0001]);
  take(q, lost);
  assert.deepEqual(
    rewardBox(q).map(([item]) => item),
    [TRANQ_BOMB, PRTBL_SHOCK],
  );
});

test("lost pouch: everything in it goes to the item box, onto its stacks first", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  const BOX = ITEM_BOX;
  // The box: 95 Potions (item 1), 99 Herbs (2), then free. The pouch: 10 Potions, 5 Herbs, 3 Antidotes (3).
  q.cpu.load(BOX, [0x005f_0001, 0x0063_0002]);
  q.cpu.load(POUCH, [0x000a_0001, 0x0005_0002, 0x0003_0003]);
  q.cpu.load(HUNTER_POUCH, [0x000a_0001, 0x0005_0002, 0x0003_0003]);
  q.cpu.load(LIVE_POUCH, [0x000a_0001, 0x0005_0002, 0x0003_0003]);
  take(q, lost);
  assert.deepEqual([...q.cpu.bytes(POUCH, 24 * 4)].filter(Boolean), [], "an empty pouch");
  assert.deepEqual([...q.cpu.bytes(HUNTER_POUCH, 24 * 4)].filter(Boolean), [], "the hunter's too");
  const box = (k: number) => [q.cpu.u16(BOX + k * 4), q.cpu.u16(BOX + k * 4 + 2)];
  assert.deepEqual(
    [box(0), box(1), box(2), box(3), box(4), box(5)],
    [
      [1, 99],
      [2, 99],
      [1, 6],
      [2, 5],
      [3, 3],
      [0, 0],
    ],
  );
});

test("lost pouch keeps what the item box has no room for, in every copy, the live pouch's too", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  // A full box: 1000 slots of 99 Herbs (item 2) but one holding 95 Potions (item 1).
  q.cpu.load(
    ITEM_BOX,
    Array.from({ length: 1000 }, (_, k) => (k ? 0x0063_0002 : 0x005f_0001)),
  );
  // The pouch: 10 Potions, 5 Antidotes (3), 2 Mega Potions (4); the hunter's copy and the live pouch hold the same.
  const pouch = [0x000a_0001, 0x0005_0003, 0x0002_0004];
  q.cpu.load(POUCH, pouch);
  q.cpu.load(HUNTER_POUCH, pouch);
  q.cpu.load(LIVE_POUCH, pouch);
  take(q, lost);
  // 4 Potions fit onto the stack of 95; 6 Potions, the Antidotes and the Mega Potions stay.
  assert.deepEqual([q.cpu.u16(ITEM_BOX), q.cpu.u16(ITEM_BOX + 2)], [1, 99]);
  const left = [0x0006_0001, 0x0005_0003, 0x0002_0004, 0];
  for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH]) {
    assert.deepEqual(
      [0, 1, 2, 3].map((k) => q.cpu.u32(at + k * 4)),
      left,
      at.toString(16),
    );
  }
});

test("lost pouch empties the moved pouch, its slots past 24 too (rf_pouch_live, rf_pouch_size)", () => {
  const lost = penalty(/^Lost pouch/);
  const LIVE_FN = 0x09b60000;
  const SIZE_FN = 0x09b60010;
  const MOVED = 0x09f40000; // the live pouch in Whetstone's save data
  const q = quest(POOL, [LARGE], ANY_LEVEL, DEFAULT_DROPS, LEVEL_FN, 800, FREE_SLOT_FN, {
    ...EXTERNS,
    rf_pouch_live: LIVE_FN,
    rf_pouch_size: SIZE_FN,
  } as typeof EXTERNS);
  q.cpu.native.set(LIVE_FN, () => MOVED);
  q.cpu.native.set(SIZE_FN, () => 32);
  q.cpu.load(MOVED, [0x000a_0001]); // as the harness has the other copies
  questOffering(lost, 1, "hunt", q);
  const pouch = [0x000a_0001, 0x0005_0003, 0x0002_0004];
  q.cpu.load(POUCH, pouch);
  q.cpu.load(HUNTER_POUCH, pouch);
  q.cpu.load(LIVE_POUCH, pouch);
  q.cpu.load(MOVED, pouch);
  // Slots 24 on: 3 Herbs (2) in 25, the bow's marker in 32 (past the slots), left.
  q.cpu.setU32(MOVED + 25 * 4, 0x0003_0002);
  q.cpu.setU32(MOVED + 32 * 4, 0x00ff_0080);
  const HUD_POUCH = HUD - 0x9a;
  [1, 10, 3, 5, 4, 2].forEach((v, k) => q.cpu.setU16(HUD_POUCH + k * 2, v));
  take(q, lost);
  for (const at of [POUCH, HUNTER_POUCH, MOVED]) {
    assert.deepEqual(
      [0, 1, 2].map((k) => q.cpu.u32(at + k * 4)),
      [0, 0, 0],
      at.toString(16),
    );
  }
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((k) => q.cpu.u16(HUD_POUCH + k * 2)),
    [1, 10, 3, 5, 4, 2],
    "the HUD's old place is left alone",
  );
  assert.equal(q.cpu.u32(MOVED + 25 * 4), 0, "slot 25's Herbs went to the box");
  assert.equal(q.cpu.u32(MOVED + 32 * 4), 0x00ff_0080, "the marker stays");
  const box = Array.from({ length: 8 }, (_, k) => q.cpu.u32(ITEM_BOX + k * 4));
  assert.ok(box.includes(0x0003_0002), `the Herbs in the box: ${box.map((w) => w.toString(16))}`);
});

test("lost pouch empties the live pouch, which the game uses, of a single stack too", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost); // one stack of Potions, in every copy
  take(q, lost);
  for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH]) {
    assert.equal(q.cpu.u32(at), 0, at.toString(16));
  }
  assert.equal(q.cpu.u32(ITEM_BOX), 0x000a_0001, "in the box, once");
});

test("lost pouch isn't offered where the hunter's copy differs or the pouch is empty", () => {
  const lost = penalty(/^Lost pouch/);
  // Fate's Favour: a jackpot every window.
  for (const pouch of [[0x0005_0001], [0]]) {
    const r = quest();
    r.perks(1 << 4);
    r.cpu.load(POUCH, pouch);
    r.cpu.load(HUNTER_POUCH, [pouch[0] ? 0x000a_0001 : 0]);
    r.cpu.load(LIVE_POUCH, pouch);
    for (let n = 1; n < 60; n++) assert.ok(!next(r, n).some(lost));
  }
});

test("lost pouch whose pouch changed before the seal: nothing is moved, and nothing paid", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  // An item used as the window opened: the live pouch has one Potion fewer than the save's.
  q.cpu.load(LIVE_POUCH, [0x0009_0001]);
  take(q, lost);
  assert.equal(q.cpu.u32(POUCH), 0x000a_0001);
  assert.equal(q.cpu.u32(HUNTER_POUCH), 0x000a_0001);
  assert.equal(q.cpu.u32(LIVE_POUCH), 0x0009_0001);
  assert.equal(q.cpu.u32(ITEM_BOX), 0);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900, "the quest's own zenny");
  q.complete();
  assert.equal(q.cpu.u32(REWARD_BOX), 0, "and no item");
});

test("the jackpot's zenny keeps the reward within six digits, the speed bonus too", () => {
  const q = quest();
  let list: ReturnType<typeof offers> = [];
  for (let n = 1; n < 3000 && !list.some(glass); n++) {
    q.setUpQuest(90000 + n, 5);
    q.cpu.setU32(QUEST + 0x14, 950000);
    q.cpu.setU32(QUEST + 0x18, 50000);
    q.settle();
    list = offers(q.frame());
  }
  // G Rank 0 stars, 950000z: ten times its pay would be 120000z; 49999z brings it to 999999z.
  assert.equal(list.find(glass)!.reward, "Zenny +49999z");
  take(q, (o) => glass(o) || /^Zenny/.test(o.reward));
  assert.equal(q.cpu.u32(QUEST + 0x14), 999999);
  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 999999);
});

test("a faint's penalty keeps its share of a reward too large to multiply in 32 bits", () => {
  // As a 60000z G Rank quest with a jackpot of its rank is (20000 x 216000): this one's rank adds little.
  const { q } = questOffering(penalty(/^Lost pouch/));
  q.cpu.setU32(QUEST + 0x14, 240_000);
  q.cpu.setU32(QUEST + 0x18, 80_000);
  take(q, penalty(/^Lost pouch/));
  const total = q.cpu.u32(QUEST + 0x14);
  assert.ok(80_000 * total > 2 ** 32, `${total}z`);
  assert.ok(Math.abs(q.cpu.u32(QUEST + 0x18) - total / 3) <= 2, `${q.cpu.u32(QUEST + 0x18)}z`);
  assert.ok(3 * q.cpu.u32(QUEST + 0x18) >= total, "the third faint takes the last of it");
});

test("three faints take all of a reward a zenny pact made: none of it is left to go on with", () => {
  // Rewards a third of which isn't whole, with a penalty rounded up as the disc's quests have it.
  for (const plain of [1000, 2200, 6000, 20_000]) {
    const { q } = questOffering(reward(/^Zenny/));
    q.cpu.setU32(QUEST + 0x14, plain);
    q.cpu.setU32(QUEST + 0x18, Math.ceil(plain / 3));
    take(q, reward(/^Zenny/));
    const total = q.cpu.u32(QUEST + 0x14);
    assert.ok(total > plain);
    const cost = q.cpu.u32(QUEST + 0x18);
    assert.ok(3 * cost >= total && 2 * cost < total, `${cost}z of ${total}z`);
  }
});

const moreDraws = reward(/^Quest rewards/);

test("more quest rewards: the main table draws as many more times", () => {
  const { q } = questOffering(moreDraws);
  const more = take(q, moreDraws).find(moreDraws)!;
  assert.equal(amount(more), weightOf(more), "one more draw per weight");
  assert.equal(q.cpu.u8(TABLES + 3), 3 + amount(more));
  assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff, "the file is read afresh next time");
  q.complete();
  assert.deepEqual(rewardBox(q), [], "the game's roll makes them, not the pact");
});

/** A quest with reward-colors.c stood in for: what the pact tells the reward screen. */
function tellingQuest() {
  const told = { draws: [] as number[], tags: [] as number[][] };
  const at = { rf_reward_pact_draws: 0x08900000, rf_reward_tag: 0x08900010 };
  const q = quest(undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
    ...EXTERNS,
    ...at,
  });
  q.cpu.native.set(at.rf_reward_pact_draws, (cpu) => (told.draws.push(cpu.reg[4]! >>> 0), 0));
  q.cpu.native.set(at.rf_reward_tag, (cpu) => (told.tags.push([cpu.reg[4]!, cpu.reg[5]!]), 0));
  return { q, told };
}

test("no pay takes the added quest rewards back, and leaves an elite's", () => {
  const capture = penalty(/^Capture/);
  const paying = (o: { penalty: string; reward: string }) => capture(o) && moreDraws(o);
  const { q } = questOffering(paying);
  const m = q.monster(0, 3000, 1);
  const more = amount(take(q, paying).find(paying)!);
  assert.equal(q.cpu.u8(TABLES + 3), 3 + more);
  q.frame();
  q.cpu.setU8(TABLES + 3, 3 + more + 1); // an elite's
  q.cpu.setU16(m + 0x2e4, 0);
  assert.ok(q.frame().includes("Killed, not captured: no pay"));
  assert.equal(q.cpu.u8(TABLES + 3), 4);
});

test("no pay on an arena quest: none of the added quest rewards are drawn", () => {
  const capture = penalty(/^Capture/);
  const paying = (o: { penalty: string; reward: string }) => capture(o) && moreDraws(o);
  const q = quest();
  let n = 1;
  while (n < 3000 && !arenaQuest(q, n).some(paying)) n++;
  const m = q.monster(0, 3000, 1);
  take(q, paying);
  q.frame();
  q.cpu.setU16(m + 0x2e4, 0);
  assert.ok(q.frame().includes("Killed, not captured: no pay"));
  for (let k = 0; k < 32; k++) q.cpu.load(REWARD_BOX + k * 4, [0]);
  q.complete();
  assert.deepEqual(rewardBox(q), []);
});

test("the reward screen is told which of the main table's draws the pact added", () => {
  const { q, told } = tellingQuest();
  for (let n = 1; !offers(q.frame()).some(moreDraws); n++) {
    q.setUpQuest(90000 + n);
    q.settle();
  }
  const more = amount(take(q, moreDraws).find(moreDraws)!);
  // The table draws 3 times of its own: the added ones are the next.
  assert.deepEqual(told.draws, [((1 << more) - 1) << 3]);
});

test("an arena quest's added rewards are tagged Pact", () => {
  const { q, told } = tellingQuest();
  for (let n = 1; !arenaQuest(q, n).some(moreDraws); n++);
  take(q, moreDraws);
  for (let k = 0; k < 4; k++) q.cpu.load(REWARD_BOX + k * 4, [0x0001_0007]);
  q.complete();
  assert.ok(told.tags.length > 0);
  for (const [slot, category] of told.tags) {
    assert.ok(slot! >= 4 && slot! < 16, `slot ${slot}`);
    assert.equal(category, 5, "RF_REWARD_PACT");
  }
  assert.deepEqual(told.draws, [], "its roll doesn't read the byte");
});

test("more quest rewards are offered only where all of them fit in 9 draws", () => {
  const q = quest();
  for (const base of [7, 9]) {
    const seen = new Set<number>();
    for (let n = 1; n < 100; n++) {
      // Each a new quest: its clock above the last one's.
      q.setUpQuest(90000 + base * 1000 + n);
      q.cpu.setU8(TABLES + 3, base);
      q.settle();
      for (const o of offers(q.frame()).filter(moreDraws)) seen.add(amount(o));
    }
    // 7 draws: room for +1 and +2, not +3; 9: none.
    assert.deepEqual([...seen].sort(), base === 7 ? [1, 2] : []);
  }
});

test("more quest rewards leave room for an elite's that's still to come", () => {
  // `quest` runs a frame at once: its own native that answers 1 stands in for elite.c's count.
  const one = () => 1;
  const q = quest(
    ...([undefined, undefined, undefined, undefined, undefined, undefined, undefined] as const),
    { ...EXTERNS, ...{ rf_elite_owed: CLEARED_FN } },
    one,
  );
  const seen = new Set<number>();
  for (let n = 1; n < 100; n++) {
    q.setUpQuest(90000 + n);
    q.cpu.setU8(TABLES + 3, 7);
    q.settle();
    for (const o of offers(q.frame()).filter(moreDraws)) seen.add(amount(o));
  }
  assert.deepEqual([...seen], [1], "7 draws and the elite's");
});

/** A main table's { chance, item, amount } entries, written to the file at +0x7A0 where the test tables point. */
function setItems(q: Quest, items: number[][]) {
  [...items.flat(), 0xffff].forEach((w, k) => q.cpu.setU16(HEADER + 0x7a0 + k * 2, w));
}

/**
 * An arena quest (the Training School's, a Challenge quest: arena sets at
 * header +0x7C), its main table's draws byte `byte`: Kut-Ku Coin ×1 by 60,
 * Blackbelt Ticket ×2 by 40. Its offers.
 */
function arenaQuest(q: Quest, n: number, byte = 4) {
  q.setUpQuest(90000 + n);
  q.cpu.setU32(HEADER + 0x7c, 0x880);
  q.cpu.setU32(QUEST + 0x50, HEADER);
  q.cpu.setU8(TABLES + 3, byte);
  setItems(q, [
    [60, 884, 1],
    [40, 925, 2],
  ]);
  q.settle();
  return offers(q.frame());
}

/** An arena quest offering more quest rewards, taken; the roll's own 4 (Potions) in the box. */
function arenaDraws() {
  const q = quest();
  for (let n = 1; n < 2000; n++) {
    if (!arenaQuest(q, n).some(moreDraws)) continue;
    const more = take(q, moreDraws).find(moreDraws)!;
    for (let k = 0; k < 4; k++) q.cpu.load(REWARD_BOX + k * 4, [0x0001_0007]);
    return { q, more: amount(more) };
  }
  throw new Error("no offer matched");
}

test("more quest rewards on an arena quest: drawn from its main table after its own 4, its byte left", () => {
  const { q, more } = arenaDraws();
  assert.equal(q.cpu.u8(TABLES + 3), 4, "the roll doesn't read it there");
  q.complete();
  const box = rewardBox(q);
  assert.deepEqual(box.slice(0, 4), Array(4).fill([7, 1]), "the quest's own first");
  assert.equal(box.length, 4 + more);
  for (const [id, n] of box.slice(4))
    assert.ok((id === 884 && n === 1) || (id === 925 && n === 2), `${id} x${n}`);
  q.complete();
  assert.equal(rewardBox(q).length, 4 + more, "drawn once");
});

test("more quest rewards on an arena quest fit in its 4 draws, whatever its byte says", () => {
  const q = quest();
  for (const byte of [0, 9]) {
    const seen = new Set<number>();
    for (let n = 1; n < 100; n++)
      for (const o of arenaQuest(q, byte * 1000 + n, byte).filter(moreDraws)) seen.add(amount(o));
    assert.deepEqual([...seen].sort(), [1, 2, 3], `byte ${byte}`);
  }
});

test("an arena quest's draws stop at the quest's 16 slots, need the quest file, and give nothing for an item 0", () => {
  const full = arenaDraws().q;
  for (let k = 0; k < 16; k++) full.cpu.load(REWARD_BOX + k * 4, [0x0001_0007]);
  full.complete();
  assert.equal(rewardBox(full).length, 16, "none past the quest's slots");

  const cases: [string, (q: Quest) => void][] = [
    ["no quest file", (q) => q.cpu.setU32(QUEST + 0x50, 0)],
    ["item 0", (q) => setItems(q, [[100, 0, 1]])],
    ["no chances", (q) => setItems(q, [[0, 884, 1]])],
  ];
  for (const [why, change] of cases) {
    const { q } = arenaDraws();
    change(q);
    q.complete();
    assert.equal(rewardBox(q).length, 4, why);
  }
});

test("a quest with no reward tables offers no more of them, an arena quest too", () => {
  const q = quest();
  for (let n = 1; n < 100; n++) {
    q.setUpQuest(90000 + n);
    if (n & 1) q.cpu.setU32(HEADER + 0x7c, 0x880);
    q.cpu.setU32(QUEST + 0x5c, 0);
    q.settle();
    for (const o of offers(q.frame())) assert.doesNotMatch(o.reward, /^Quest rewards/);
  }
});

test("a penalty with nothing left to pay gives way to one that has", () => {
  // One item a grade and no reward tables: once zenny and a grade's item are
  // offered, a third penalty of that weight has nothing left, so another
  // penalty takes its place instead of paying zenny again.
  const q = quest();
  for (let n = 1; n < 300; n++) {
    q.setUpQuest(90000 + n);
    q.cpu.setU32(QUEST + 0x5c, 0);
    q.settle();
    const list = offers(q.frame());
    assert.equal(list.length, 3);
    assert.equal(new Set(list.map((o) => o.reward)).size, 3, list.map((o) => o.reward).join(", "));
  }
});

test("item and equipment rewards are paid when the quest is completed", () => {
  const { q } = questOffering(reward(/^Bone Kris$/));
  // Two pieces of equipment already in the box.
  q.cpu.load(EQUIPMENT_BOX, [0x00030501, 0, 0, 0x00070101, 0, 0]);
  const list = take(q, (o) => /x\d+$|^Bone Kris$/.test(o.reward));
  assert.equal(q.cpu.u32(EQUIPMENT_BOX + 24), 0, "nothing until the quest is done");
  // What the quest's own roll left: two items, then a sorted box.
  q.cpu.load(REWARD_BOX, [0x0001_00c8, 0x0003_00c9]);
  q.complete();
  const items = list.filter(reward(/x\d+$/));
  items.forEach((o, k) => {
    const [, amount] = o.reward.match(/x(\d+)$/)!;
    const id = { "Iron Ore": 202, "Machalite Ore": 203, "Dragonite Ore": 204 }[
      o.reward.replace(/ x\d+$/, "")
    ];
    assert.equal(q.cpu.u16(REWARD_BOX + 8 + k * 4), id);
    assert.equal(q.cpu.u16(REWARD_BOX + 10 + k * 4), Number(amount));
  });
  assert.equal(q.cpu.u16(REWARD_BOX + 8 + items.length * 4), 0);
  assert.deepEqual(
    [...q.cpu.bytes(EQUIPMENT_BOX + 24, 12)],
    [1, 5, 40, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    "Bone Kris, a melee weapon, in the first free slot",
  );
  q.complete();
  assert.equal(q.cpu.u32(EQUIPMENT_BOX + 36), 0, "paid once");
});
