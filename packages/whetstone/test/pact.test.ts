import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { codeSegment } from "../src/patches/mips.js";
import {
  findFreeSlot,
  GATHERED,
  OWN,
  demandCaps,
  encodeDrops,
  encodePactPool,
  encodePieceMaterials,
  findSharpnessLevel,
  findSkillList,
  HAS_SKILL_SIGNATURE,
  pactLevels,
  packNames,
  pactPool,
  RANK_PIECES,
  RELATED_PIECES,
  tiedItems,
  pactObjects,
  encodeTokens,
  trainingTokens,
  type PactPool,
} from "../src/patches/pact.js";
import {
  EQUIPMENT_ICON_SIGNATURE,
  FILL_SIGNATURE,
  findTextExterns,
  ITEM_ICON_SIGNATURE,
  ITEM_ICON_SIGNATURE_AT,
  TEXT_SETTERS,
  WINDOW_SIGNATURE,
} from "../src/patches/hud-text.js";
import { Rng } from "../src/rng.js";
import {
  HUD,
  QUEST,
  HEADER,
  HUNTER,
  CAMP,
  PAD,
  TABLES,
  SAVE,
  REWARD_BOX,
  EQUIPMENT_BOX,
  POUCH,
  ITEM_BOX,
  HUNTER_POUCH,
  EXTERNS,
  FREE_SLOT_FN,
  PAUSE,
  FREE_SLOT_EU,
  LARGE,
  LEVEL_FN,
  SETTLE,
  B,
  POOL,
  DEFAULT_DROPS,
  ANY_LEVEL,
  setPartBreaks,
  setRapidFound,
  RAPID_FIRE,
  quest,
  type Quest,
  offers,
  seal,
  take,
  closeWindow,
  type Kind,
  UNIT_MANAGER,
  UNITS,
  COMRADE_UNIT,
  DESPAWN,
  setDespawnFound,
  setSkillsFound,
  SKILL_LIST,
  next,
} from "./pact-harness.js";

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

/** As `questOffering`, in a quest already set up (its own pool, say). */
function questOfferingIn(q: Quest, wanted: (o: { penalty: string; reward: string }) => boolean) {
  for (let n = 1; n < 3000; n++) {
    if (next(q, n).some(wanted)) return { q, time: 90000 + n };
  }
  throw new Error("no offer matched");
}

/** A quest whose offers include one matching `wanted` (the draw is random); its clock. */
function questOffering(
  wanted: (o: { penalty: string; reward: string }) => boolean,
  rank = 1,
  kind: Kind = "hunt",
  q = quest(),
) {
  for (let n = 1; n < 2000; n++) {
    if (next(q, n, rank, kind).some(wanted)) return { q, time: 90000 + n };
  }
  throw new Error("no offer matched");
}

const penalty = (re: RegExp) => (o: { penalty: string }) => re.test(o.penalty);
const reward = (re: RegExp) => (o: { reward: string }) => re.test(o.reward);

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

/** What a zenny or draws offer shows: the amount it adds. */
const amount = (o: { reward: string }) => Number(o.reward.match(/\d+/)![0]);
/** The penalty's weight, from the names in pact.c. */
const weightOf = (o: { penalty: string }) =>
  JACKPOT.test(o.penalty)
    ? 4
    : /\+30%|No supply|Weary|Brittle|^Solo|^Cursed: (Attack|Defense|Hunger|Recovery|Sharpening|Reloading|Taunt)/.test(
          o.penalty,
        )
      ? 1
      : /\+100%|One cart|twice|at once|^Dry/.test(o.penalty)
        ? 3
        : 2;

test("a zenny reward pays the amount it shows", () => {
  const { q } = questOffering(reward(/^Zenny/));
  const list = take(q, reward(/^Zenny/));
  const zenny = list.find(reward(/^Zenny/))!;
  // Low Rank: half, all or twice the quest's 900z, but at least 600, 1200 or 2400.
  assert.equal(amount(zenny), [600, 1200, 2400][weightOf(zenny) - 1]);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + amount(zenny));
  assert.equal(q.cpu.u32(QUEST + 0x18), Math.floor((300 * (900 + amount(zenny))) / 900));
  assert.equal(q.cpu.u32(HEADER + 0x3c), 50, "HRP as it was");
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

test("half the time", () => {
  const { q, time } = questOffering(penalty(/^Half the time$/));
  take(q, penalty(/^Half the time$/));
  assert.equal(q.cpu.u32(QUEST + 0x10), Math.floor(time / 2));
  assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff, "the quest file is read again next time");
  assert.deepEqual(q.frame(), [], "sealed");
});

test("one cart: the first faint takes the whole reward", () => {
  const { q } = questOffering(penalty(/^One cart/));
  take(q, penalty(/^One cart/));
  assert.equal(q.cpu.u32(QUEST + 0x18), q.cpu.u32(QUEST + 0x14));
});

/**
 * Quest text: an English block (Japanese, English and Korean point at it,
 * as on the EU disc) and a German one for the rest, with only their fail
 * conditions and details set. Returns each language's details, as the
 * game reads them: the file's start plus the block's offset.
 */
function questText(q: Quest) {
  const strings = { en: 0x800, de: 0x830 };
  const blocks = { en: 0x860, de: 0x880 };
  const table = 0x8a0;
  q.cpu.write(HEADER + strings.en, Buffer.from("Reward Zero\nTime Over\0It seems that\0"));
  q.cpu.write(HEADER + strings.de, Buffer.from("Belohnung null\0Es scheint\0"));
  q.cpu.fill(HEADER + blocks.en, 0x40, 0);
  q.cpu.setU32(HEADER + blocks.en + 8, strings.en);
  q.cpu.setU32(HEADER + blocks.en + 12, strings.en + 22);
  q.cpu.setU32(HEADER + blocks.de + 8, strings.de);
  q.cpu.setU32(HEADER + blocks.de + 12, strings.de + 15);
  const slots = [blocks.en, blocks.en, blocks.de, blocks.de, blocks.de, blocks.de, blocks.en];
  slots.forEach((b, k) => q.cpu.setU32(table + HEADER + k * 4, b));
  q.cpu.setU32(HEADER + 0x60, table);
  const read = (address: number) => {
    const bytes = q.cpu.bytes(address, 400);
    return bytes.subarray(0, bytes.indexOf(0)).toString("utf8");
  };
  return {
    details: () =>
      slots.map((_, k) => {
        const block = q.cpu.u32(HEADER + table + k * 4);
        return read((HEADER + q.cpu.u32(HEADER + block + 12)) >>> 0);
      }),
    /** Everything but the details' offsets. */
    rest: () => [
      q.cpu.bytes(HEADER + strings.en, 0x60),
      q.cpu.bytes(HEADER + table, 28),
      [0, 4, 8, 16, 20].map((at) => q.cpu.u32(HEADER + blocks.en + at)),
      [0, 4, 8, 16, 20].map((at) => q.cpu.u32(HEADER + blocks.de + at)),
    ],
  };
}

test("the quest's details list the sealed pact in every language, in place of its description", () => {
  const { q } = questOffering(reward(/^Zenny/));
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
  // An item objective: 1 of item 205.
  q.cpu.load(HEADER + 0x28, [2, 205 | (1 << 16)]);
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

test("frail and weary cap the hunter's health and stamina", () => {
  const { q } = questOffering(penalty(/^Frail/));
  take(q, penalty(/^Frail|^Weary/));
  assert.equal(q.cpu.u16(HUNTER + 0x41e), 50);
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 50);
});

const glass = penalty(/^Glass: 1 health, a faint fails$/);
const JACKPOT =
  /^(Glass: 1 health, a faint fails|Exhausted: a quarter stamina|Bleeding: health drains to 1|Capture or nothing: no kills|Lost pouch: items to the box)$/;
const jackpot = penalty(JACKPOT);
/** Each jackpot's reward on the Low Rank test quest (900z): its share of the floor, its amount of Dragonite Ore (2 a hard pact). */
const JACKPOT_REWARDS: Record<string, string> = {
  Glass: "Dragonite Ore x10 +30000z",
  Exhausted: "Dragonite Ore x6 +15000z",
  Bleeding: "Dragonite Ore x8 +21000z",
  Capture: "Dragonite Ore x6 +18000z",
  Lost: "Dragonite Ore x8 +24000z",
};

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
    const left = { Glass: /^One cart|^Frail/, Exhausted: /^Weary/, Bleeding: /^Frail/ }[name];
    if (left) assert.ok(!others.some(penalty(left)), list.map((o) => o.penalty).join(", "));
  }
  // About one window in 10, and each of the five comes up.
  assert.ok(windows > 90 && windows < 220, `${windows} of 1499`);
  assert.deepEqual([...seen].sort(), ["Bleeding", "Capture", "Exhausted", "Glass", "Lost"]);
  for (const kind of ["delivery"] as const) {
    for (let n = 1; n < 300; n++) {
      assert.ok(
        !next(q, 2000 + n, 1, kind).some(jackpot),
        "only where there's a monster to hunt or points to gather from",
      );
    }
  }
});

test("capture or nothing only where every large monster can be captured", () => {
  const q = quest(POOL, []);
  for (let n = 1; n < 1000; n++) {
    assert.ok(!next(q, n).some(penalty(/^Capture/)));
  }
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
  // High Rank's pool has no items: 100000z, as 900z ten times is less.
  const high = questOffering(glass, 2).q;
  const list = offers(high.frame());
  assert.equal(list.find(glass)!.reward, "Zenny +100000z");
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
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000);
  assert.equal(q.cpu.u32(QUEST + 0x18), q.cpu.u32(QUEST + 0x14), "a faint fails");
  q.complete();
  assert.deepEqual([q.cpu.u16(REWARD_BOX), q.cpu.u16(REWARD_BOX + 2)], [204, 10]);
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
  const exhausted = penalty(/^Exhausted: a quarter stamina$/);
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
  const exhausted = penalty(/^Exhausted: a quarter stamina$/);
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

test("the speed bonus: the jackpot's zenny again, times the share of the time left", () => {
  for (const [left, extra] of [
    [0.5, 15000],
    [0.25, 7500],
    [0, 0],
  ] as const) {
    const { q } = questOffering(glass);
    take(q, glass);
    const start = q.cpu.u32(QUEST + 0x10);
    q.cpu.setU32(QUEST + 0x10, Math.floor(start * left));
    q.frame();
    assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000, "nothing while it's under way");
    q.cpu.setU8(QUEST, 1); // completed (or, with no time left, timed out)
    q.frame();
    q.frame();
    // A share in whole percents of 30000z: 49% of the clock is 14700z.
    const share = Math.floor((Math.floor(start * left) * 100) / start);
    assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000 + 300 * share, `${left} left`);
    assert.ok(Math.abs(300 * share - extra) <= 300);
  }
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

test("exhausted holds stamina at a quarter", () => {
  const { q } = questOffering(penalty(/^Exhausted/));
  take(q, penalty(/^Exhausted/));
  q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x55a), 75);
  assert.equal(q.cpu.u16(HUNTER + 0x62e), 75);
});

test("bleeding drains a point of health every two seconds, down to 1, and takes the red with it", () => {
  const { q } = questOffering(penalty(/^Bleeding/));
  take(q, penalty(/^Bleeding/));
  q.cpu.setU16(HUNTER + 0x2e4, 5);
  q.cpu.setU16(HUNTER + 0x41c, 40);
  for (let k = 0; k < 60; k++) q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 4);
  assert.equal(q.cpu.u16(HUNTER + 0x41c), 4, "no red health to win back");
  for (let k = 0; k < 600; k++) q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 1, "never to a faint");
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 21000, "the jackpot holds");
  // Once the quest is completed, it stops.
  q.cpu.setU16(HUNTER + 0x2e4, 50);
  q.cpu.setU8(QUEST, 1);
  for (let k = 0; k < 120; k++) q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 50);
});

test("capture or nothing: a kill loses the jackpot, a capture keeps it", () => {
  const capture = penalty(/^Capture/);
  const { q } = questOffering(capture);
  const m = q.monster(0, 3000, 1);
  take(q, capture);
  q.frame();
  // Captured: asleep, its health above 0, to the end of the quest.
  q.cpu.setU16(m + 0x2e4, 200);
  for (let k = 0; k < 5; k++) q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 18000);
  // Killed.
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900);
  q.complete();
  // Nothing paid beyond the traps and bombs the box was stocked with.
  assert.equal(q.cpu.u16(REWARD_BOX + 8), 0);

  // A monster already dead when first seen isn't a kill of the hunter's.
  const again = questOffering(capture).q;
  const dead = again.monster(1, 0, 1);
  take(again, capture);
  again.frame();
  assert.equal(again.cpu.u32(QUEST + 0x14), 900 + 18000);
  assert.ok(dead);
});

/** The supply copy's { item, amount } pairs that are filled. */
const supplyBox = (q: Quest) =>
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
    assert.deepEqual(supplyBox(q), [
      [100, 2],
      ...want.map((i) => [i, 1]),
      [TRANQ_BOMB, 2 * ems.length],
    ]);
  }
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
    supplyBox(q).find(([item]) => item === TRANQ_BOMB),
    [TRANQ_BOMB, 2],
  );
});

test("capture or nothing stacks onto what the box has, up to 99, and leaves a full box be", () => {
  const capture = penalty(/^Capture/);
  const a = questOffering(capture).q;
  a.cpu.load(REWARD_BOX, [(98 << 16) | PRTBL_SHOCK, (1 << 16) | TRANQ_BOMB]);
  take(a, capture);
  assert.deepEqual(supplyBox(a), [
    [PRTBL_SHOCK, 99],
    [TRANQ_BOMB, 3],
  ]);
  // Every slot filled with something else: nothing is added.
  const b = questOffering(capture).q;
  b.cpu.load(
    REWARD_BOX,
    Array.from({ length: 32 }, (_, k) => (1 << 16) | (200 + k)),
  );
  take(b, capture);
  assert.equal(supplyBox(b).length, 32);
  assert.ok(supplyBox(b).every(([item]) => item! >= 200));
});

test("lost pouch on a quest that asks for a capture stocks the traps; on any other it doesn't", () => {
  const lost = penalty(/^Lost pouch/);
  for (const goal of [0x101, 0x1]) {
    const { q } = questOffering(lost);
    q.cpu.setU32(HEADER + 0x6c, goal);
    q.cpu.load(POUCH, [0x000a_0001]);
    q.cpu.load(HUNTER_POUCH, [0x000a_0001]);
    q.cpu.load(REWARD_BOX, [0x0002_0064]);
    take(q, lost);
    assert.deepEqual(
      supplyBox(q).map(([item]) => item),
      goal === 0x101 ? [100, PRTBL_SHOCK, TRANQ_BOMB] : [100],
    );
  }
  // The second goal slot counts too.
  const { q } = questOffering(lost);
  q.cpu.setU32(HEADER + 0x74, 0x101);
  q.cpu.load(POUCH, [0x000a_0001]);
  q.cpu.load(HUNTER_POUCH, [0x000a_0001]);
  take(q, lost);
  assert.deepEqual(
    supplyBox(q).map(([item]) => item),
    [PRTBL_SHOCK, TRANQ_BOMB],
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

test("lost pouch keeps what the item box has no room for, in every copy, and the item bar's copy follows", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  // A full box: 1000 slots of 99 Herbs (item 2) but one holding 95 Potions (item 1).
  q.cpu.load(
    ITEM_BOX,
    Array.from({ length: 1000 }, (_, k) => (k ? 0x0063_0002 : 0x005f_0001)),
  );
  // The pouch: 10 Potions, 5 Antidotes (3), 2 Mega Potions (4); the hunter's and the HUD's copies hold the same.
  const HUD_POUCH = HUD - 0x9a;
  const pouch = [0x000a_0001, 0x0005_0003, 0x0002_0004];
  q.cpu.load(POUCH, pouch);
  q.cpu.load(HUNTER_POUCH, pouch);
  [1, 10, 3, 5, 4, 2].forEach((v, k) => q.cpu.setU16(HUD_POUCH + k * 2, v));
  take(q, lost);
  // 4 Potions fit onto the stack of 95; 6 Potions, the Antidotes and the Mega Potions stay.
  assert.deepEqual([q.cpu.u16(ITEM_BOX), q.cpu.u16(ITEM_BOX + 2)], [1, 99]);
  const left = [0x0006_0001, 0x0005_0003, 0x0002_0004, 0];
  for (const at of [POUCH, HUNTER_POUCH]) {
    assert.deepEqual(
      [0, 1, 2, 3].map((k) => q.cpu.u32(at + k * 4)),
      left,
      at.toString(16),
    );
  }
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((k) => q.cpu.u16(HUD_POUCH + k * 2)),
    [1, 6, 3, 5, 4, 2, 0],
  );
});

test("lost pouch leaves memory before the HUD alone where too few slots match to trust it", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  // One Potion stack: the same words before the HUD could be anything's.
  const HUD_POUCH = HUD - 0x9a;
  [1, 10].forEach((v, k) => q.cpu.setU16(HUD_POUCH + k * 2, v));
  take(q, lost);
  assert.deepEqual([q.cpu.u16(HUD_POUCH), q.cpu.u16(HUD_POUCH + 2)], [1, 10]);
  assert.equal(q.cpu.u32(HUNTER_POUCH), 0, "the hunter's copy is emptied");
});

test("lost pouch isn't offered where the hunter's copy differs or the pouch is empty", () => {
  const lost = penalty(/^Lost pouch/);
  // Fate's Favour: a jackpot every window.
  for (const pouch of [[0x0005_0001], [0]]) {
    const r = quest();
    r.perks(1 << 4);
    r.cpu.load(POUCH, pouch);
    r.cpu.load(HUNTER_POUCH, [pouch[0] ? 0x000a_0001 : 0]);
    for (let n = 1; n < 60; n++) assert.ok(!next(r, n).some(lost));
  }
});

test("lost pouch whose pouch changed before the seal: nothing is moved, and nothing paid", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  // An item used as the window opened: the hunter's copy has one Potion fewer than the save's.
  q.cpu.load(HUNTER_POUCH, [0x0009_0001]);
  take(q, lost);
  assert.equal(q.cpu.u32(POUCH), 0x000a_0001);
  assert.equal(q.cpu.u32(HUNTER_POUCH), 0x0009_0001);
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
    q.cpu.setU32(QUEST + 0x14, 150000);
    q.cpu.setU32(QUEST + 0x18, 50000);
    q.settle();
    list = offers(q.frame());
  }
  // G Rank, 150000z: ten times would be 1500000z; 849999z brings it to 999999z.
  assert.equal(list.find(glass)!.reward, "Zenny +849999z");
  take(q, (o) => glass(o) || /^Zenny/.test(o.reward));
  assert.equal(q.cpu.u32(QUEST + 0x14), 999999);
  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 999999);
});

test("more quest rewards: the main table draws as many more times", () => {
  const draws = reward(/^Quest rewards/);
  const { q } = questOffering(draws);
  const list = take(q, draws);
  const more = list.find(draws)!;
  assert.equal(amount(more), weightOf(more), "one more draw per weight");
  assert.equal(q.cpu.u8(TABLES + 3), 3 + amount(more));
  assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff, "the file is read afresh next time");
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
      for (const o of offers(q.frame()).filter(reward(/^Quest rewards/))) seen.add(amount(o));
    }
    // 7 draws: room for +1 and +2, not +3; 9: none.
    assert.deepEqual([...seen].sort(), base === 7 ? [1, 2] : []);
  }
});

test("a quest with no reward tables offers no more of them", () => {
  const q = quest();
  for (let n = 1; n < 100; n++) {
    q.setUpQuest(90000 + n);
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

/** A quest over a box of `boxSlots`, searched by the game's routine, or by the blob where it's null. */
const boxQuest = (boxSlots = 800, freeSlotFn: number | null = FREE_SLOT_FN) =>
  quest(POOL, [LARGE], ANY_LEVEL, DEFAULT_DROPS, LEVEL_FN, boxSlots, freeSlotFn);
const fillBox = (q: Quest, full: number) => {
  for (let s = 0; s < full; s++) q.cpu.setU32(EQUIPMENT_BOX + s * 12, 0x00030501);
};

/**
 * Takes the Bone Kris, then completes the quest with the box's first `full`
 * slots taken (after the offers, which a full box wouldn't make).
 */
function payKris(full: number, box = boxQuest()) {
  const { q } = questOffering(reward(/^Bone Kris$/), 1, "hunt", box);
  fillBox(q, full);
  take(q, reward(/^Bone Kris$/));
  // The whole of the largest box, and the item box's first bytes past it.
  const bytes = () => [...q.cpu.bytes(EQUIPMENT_BOX, 1000 * 12 + 24)];
  const before = bytes();
  q.complete();
  return { before, after: bytes(), slot: (s: number) => bytes().slice(s * 12, s * 12 + 4) };
}

test("an equipment reward goes past slot 400, as far as the hunter's box does", () => {
  const kris = [1, 5, 40, 0];
  assert.deepEqual(payKris(400).slot(400), kris);
  assert.deepEqual(payKris(799).slot(799), kris);
  assert.deepEqual(payKris(999, boxQuest(1000)).slot(999), kris);
});

test("with the box full, an equipment reward isn't paid and nothing is overwritten", () => {
  const { before, after } = payKris(800);
  assert.deepEqual(after, before);
});

test("where the game's routine isn't found, the first 800 slots are searched", () => {
  assert.deepEqual(payKris(400, boxQuest(1000, null)).slot(400), [1, 5, 40, 0]);
  const { before, after } = payKris(800, boxQuest(1000, null));
  assert.deepEqual(after, before);
});

test("equipment is offered only while the box has room for it", () => {
  for (const freeSlotFn of [FREE_SLOT_FN, null]) {
    const q = boxQuest(800, freeSlotFn);
    fillBox(q, 800);
    const before = [...q.cpu.bytes(EQUIPMENT_BOX, 800 * 12)];
    for (let n = 1; n < 300; n++) {
      for (const o of next(q, n)) assert.doesNotMatch(o.reward, /^Bone Kris$/);
    }
    // One slot free: offered again, and looking for room leaves the box as it was.
    q.cpu.setU32(EQUIPMENT_BOX + 799 * 12, 0);
    let offered = false;
    for (let n = 300; n < 2000 && !offered; n++) offered = next(q, n).some(reward(/^Bone Kris$/));
    assert.ok(offered);
    assert.deepEqual([...q.cpu.bytes(EQUIPMENT_BOX, 799 * 12)], before.slice(0, 799 * 12));
    assert.equal(q.cpu.u32(EQUIPMENT_BOX + 799 * 12), 0);
  }
});

test("a piece the hunter already has comes up far less than a new one", () => {
  const kris = POOL[0]![3]![0]!;
  const two: PactPool = [
    [[], [], [], [kris, { ...kris, id: 0x129, name: "Bone Axe" }]],
    POOL[1]!,
    POOL[2]!,
  ];
  /** How often 500 windows offer each piece. */
  const count = (slots: [at: number, slot: number][]) => {
    const q = quest(two);
    q.perks(PERK.armory);
    for (const [at, slot] of slots) q.cpu.setU32(EQUIPMENT_BOX + at * 12, slot);
    const seen = { kris: 0, axe: 0 };
    for (let n = 1; n <= 500; n++) {
      const list = next(q, n);
      assert.equal(list.length, 3, "still three pacts");
      seen.kris += list.filter(reward(/^Bone Kris$/)).length;
      seen.axe += list.filter(reward(/^Bone Axe$/)).length;
    }
    return seen;
  };
  const KRIS = 0x0028_0501;
  const AXE = 0x0129_0501;
  // Neither owned: the same IDs as another type, or left in an emptied slot, aren't the pieces.
  const none = count([
    [0, 0x0028_0601],
    [1, 0x0129_0500],
  ]);
  assert.ok(none.kris < none.axe * 2 && none.axe < none.kris * 2, JSON.stringify(none));
  // One owned, the axe in the box's last slot.
  const axe = count([[999, AXE]]);
  assert.ok(axe.axe > 0 && axe.axe * 4 < axe.kris, JSON.stringify(axe));
  // Both owned: still offered, but seldom.
  const both = count([
    [3, KRIS],
    [7, AXE],
  ]);
  const all = both.kris + both.axe;
  assert.ok(all > 0 && all * 4 < none.kris + none.axe, JSON.stringify({ none, both }));
});

test("a piece made from the quest's own materials comes up far more than another", () => {
  const kris = POOL[0]![3]![0]!;
  const hunted = { ...kris, name: "Bone Kris", materials: [900, 202] }; // 202: the hunt's monster drops it
  const other = { ...kris, id: 41, name: "Bone Axe", materials: [901] };
  /** How often 800 windows offer each piece. */
  const count = (pieces: PactPool[0][0], owned?: number) => {
    const q = quest([[[], [], [], pieces], POOL[1]!, POOL[2]!]);
    q.perks(PERK.armory);
    if (owned) q.cpu.setU32(EQUIPMENT_BOX, owned);
    const seen = { kris: 0, axe: 0 };
    for (let n = 1; n <= 800; n++) {
      const list = next(q, n);
      seen.kris += list.filter(reward(/^Bone Kris$/)).length;
      seen.axe += list.filter(reward(/^Bone Axe$/)).length;
    }
    return seen;
  };
  const both = count([hunted, other]);
  // 100 to 10, the 10 either.
  assert.ok(both.axe > 0 && both.axe * 8 < both.kris, JSON.stringify(both));
  const none = count([{ ...hunted, materials: [900] }, other]);
  assert.ok(none.kris + none.axe > 100, `with nothing related, any piece: ${JSON.stringify(none)}`);
  assert.ok(none.kris < none.axe * 2 && none.axe < none.kris * 2, JSON.stringify(none));
  const had = count([hunted, other], 0x0028_0501);
  assert.ok(had.axe > had.kris * 3, `related but owned, a new one: ${JSON.stringify(had)}`);
});

test("a piece made from the hunted monster's own parts comes up over twice as often as one from the rest", () => {
  const piece = (id: number, name: string, material: number) => ({
    ...POOL[0]![3]![0]!,
    id,
    name,
    materials: [material],
  });
  // 202 is the monster's own; three species drop 203.
  const pool: PactPool = [
    [[], [], [], [piece(40, "Own Sword", 202), piece(41, "Shared Sword", 203)]],
    POOL[1]!,
    POOL[2]!,
  ];
  const drops = encodeDrops(
    [
      [LARGE, 202],
      [LARGE, 203],
      [6, 203],
      [11, 203],
    ].map(([emId, itemId]) => ({ band: "low" as const, emId, itemId: itemId! })),
  );
  /** What 1200 windows offer; `target` is what a slaying is to slay, none for a hunt. */
  const count = (target?: number) => {
    const q = quest(pool, [LARGE], ANY_LEVEL, drops);
    const seen = { own: 0, shared: 0 };
    for (let n = 1; n <= 1200; n++) {
      q.setUpQuest(90000 + n);
      if (target !== undefined) {
        q.cpu.setU8(HEADER + 0x4c, 1);
        q.cpu.load(HEADER + 0x28, [1, target | (1 << 16)]);
      }
      q.settle();
      const list = offers(q.frame());
      seen.own += list.filter(reward(/^Own Sword$/)).length;
      seen.shared += list.filter(reward(/^Shared Sword$/)).length;
    }
    return seen;
  };
  // 70 to 30, and 10 for either.
  const hunt = count();
  assert.ok(hunt.shared * 1.5 < hunt.own && hunt.own < hunt.shared * 3.5, JSON.stringify(hunt));
  const slaying = count(LARGE);
  assert.ok(slaying.shared * 1.5 < slaying.own, JSON.stringify(slaying));
  const other = count(50);
  assert.ok(
    other.own < other.shared * 2 && other.shared < other.own * 2,
    `a slaying of something else isn't about the monster: ${JSON.stringify(other)}`,
  );
});

test("a pile of something gathered is a gathering quest's hard reward, never a hunt's nor a jackpot's", () => {
  const item = (id: number, amount: number, name: string) => ({ id, type: 0xff, amount, name });
  const pool: PactPool = [
    [[], [item(300, 5, "Iron Ore")], [item(300, 8, "Iron Ore")], []],
    POOL[1]!,
    POOL[2]!,
  ];
  /** The rewards 300 windows offer with Iron Ore tied to the quest: gathered, or the monster's drop. */
  const rewards = (type: number) => {
    const drops = encodeDrops([{ band: "low", emId: LARGE, itemId: 300 }]);
    const q = quest(pool, [LARGE], ANY_LEVEL, drops);
    const seen = { plain: new Set<string>(), jackpot: new Set<string>() };
    for (let n = 1; n <= 300; n++) {
      q.setUpQuest(90000 + n);
      q.cpu.setU8(HEADER + 0x4c, type);
      q.cpu.setU8(HEADER + 0x68, 11);
      q.cpu.setU32(HEADER + 0x1c, 0x200);
      q.cpu.setU32(HEADER + 0x24, 0x280);
      q.cpu.setU32(HEADER + 0x204, 0x240);
      q.cpu.setU32(HEADER + 0x240 + 24, 0xbf800000);
      q.cpu.load(HEADER + 0x280, [0x290]);
      q.cpu.load(HEADER + 0x290, [(300 << 16) | 100, 0xffff]);
      q.settle();
      for (const o of offers(q.frame())) {
        const ore = o.reward.match(/^Iron Ore x\d+/)?.[0];
        if (ore) seen[JACKPOT.test(o.penalty) ? "jackpot" : "plain"].add(ore);
      }
    }
    return seen;
  };
  const gathering = rewards(2);
  assert.deepEqual([...gathering.plain].sort(), ["Iron Ore x5", "Iron Ore x8"]);
  assert.ok(gathering.jackpot.size > 0, "a jackpot multiplies the middle grade's");
  for (const ore of gathering.jackpot) assert.ok(Number(ore.slice(10)) <= 25, ore);
  const hunt = rewards(4);
  assert.deepEqual(
    [...hunt.plain].sort(),
    ["Iron Ore x10", "Iron Ore x5"],
    "the middle grade's, twice",
  );
  assert.equal(hunt.jackpot.size, 0);
});

test("what's gathered comes in piles where a few of it aren't worth a hard penalty", () => {
  const values = new Map([
    [1, { price: 2000, carry: 99 }], // ten are worth over a third of Low Rank's 35000z
    [2, { price: 500, carry: 99 }], // too little, however many
    [3, { price: 15000, carry: 99 }], // two do without a pile
    [4, { price: 2000, carry: 99 }], // not gathered
  ]);
  const tied = tiedItems([1, 2, 3, 4].map((itemId) => ({ band: "low" as const, itemId })));
  const quests = [
    { band: "low" as const, stars: 1, items: new Set([4]), gathered: new Set([1, 2, 3]) },
  ];
  const pool = pactPool(values, [], new Rng("piles"), new Map(), tied, quests);
  assert.deepEqual(
    pool[0]![2]!.map((e) => [e.id, e.amount]),
    [
      [1, 10],
      [3, 2],
    ],
  );
});

test("a piece is the monster's whose parts it takes most of, and each hunt has its own", () => {
  const hunt = (own: number[]) => ({
    band: "low" as const,
    stars: 1,
    items: new Set([...own, 50]),
    own: new Set(own),
  });
  const quests = [hunt([10, 11]), hunt([20, 21])];
  const blade = (id: number, materials: number[]) => ({
    type: 5,
    id,
    name: `Blade ${id}`,
    rarity: 0,
    materials,
  });
  // 1 takes a part of the first monster's, but more of the second's.
  const equipment = [blade(1, [10, 20, 21]), blade(2, [10, 11]), blade(3, [50])];
  const pool = pactPool(new Map(), equipment, new Rng("parts"), new Map(), new Map(), quests);
  assert.deepEqual(
    pool[0]![3]!.map((e) => [...e.materials!].sort()),
    [[20, 21], [10, 11], []],
  );
});

test("a gathering quest pays what its points give and pieces made from it, seldom its large monster's", () => {
  const item = (id: number, name: string) => ({ id, type: 0xff, amount: 5, name });
  const piece = (id: number, name: string, materials: number[]) => ({
    ...POOL[0]![3]![0]!,
    id,
    name,
    materials,
  });
  const pool: PactPool = [
    [
      [item(202, "Monster Scale"), item(300, "Iron Ore")],
      [item(203, "Monster Shell"), item(301, "Earth Crystal")],
      [item(204, "Monster Plate")],
      [
        piece(40, "Monster Sword", [202]),
        piece(41, "Iron Sword", [300 | GATHERED]),
        piece(42, "Far Sword", [302 | GATHERED]),
      ],
    ],
    POOL[1]!,
    POOL[2]!,
  ];
  /** What 300 windows offer; as a gathering quest, or a hunt with the same gathering points. */
  const count = (type: number) => {
    const q = quest(pool);
    q.perks(PERK.armory);
    const seen: Record<string, number> = {};
    for (let n = 1; n <= 300; n++) {
      q.setUpQuest(90000 + n);
      q.cpu.setU8(HEADER + 0x4c, type);
      // Map 11: area 1 has a point on table 1, Iron Ore and Earth Crystal; no point uses table 0.
      q.cpu.setU8(HEADER + 0x68, 11);
      q.cpu.setU32(HEADER + 0x1c, 0x200);
      q.cpu.setU32(HEADER + 0x24, 0x280);
      q.cpu.setU32(HEADER + 0x204, 0x240);
      q.cpu.setU16(HEADER + 0x240 + 16, 1);
      q.cpu.setU32(HEADER + 0x240 + 24, 0xbf800000);
      q.cpu.load(HEADER + 0x280, [0x290, 0x2a0]);
      q.cpu.load(HEADER + 0x290, [(302 << 16) | 100, 0xffff]);
      q.cpu.load(HEADER + 0x2a0, [(300 << 16) | 60, (301 << 16) | 40, 0xffff]);
      q.settle();
      const list = offers(q.frame());
      assert.equal(list.length, 3);
      for (const o of list.filter((o) => !JACKPOT.test(o.penalty))) {
        const what = o.reward.match(/^(Monster|Iron|Earth|Far|Quest rewards)/)?.[1];
        if (what) seen[what] = (seen[what] ?? 0) + 1;
      }
    }
    return seen;
  };
  const gathering = count(2);
  const own = gathering.Iron! + gathering.Earth!;
  assert.ok(gathering.Monster! > 0 && gathering.Monster! * 5 < own, JSON.stringify(gathering));
  assert.equal(gathering["Quest rewards"], undefined, "no extra draws on a gathering quest");
  const hunt = count(4);
  assert.ok(hunt["Quest rewards"]! > 0, "a hunt offers them");
  assert.ok(hunt.Monster! > 5 * (hunt.Iron ?? 0), JSON.stringify(hunt));
  assert.equal(hunt.Earth, undefined, "a hunt's items are its monster's");
});

test("a gathering quest's pieces take what's gathered, and no monster's parts", () => {
  const quests = [
    { band: "low" as const, stars: 1, items: new Set([50]), gathered: new Set([10, 11]) },
    { band: "low" as const, stars: 1, items: new Set([50, 60]) },
  ];
  const blade = (id: number, materials: number[]) => ({
    type: 5,
    id,
    name: `Blade ${id}`,
    rarity: 0,
    materials,
  });
  const pool = pactPool(
    new Map(),
    [blade(1, [10, 12]), blade(2, [10, 60]), blade(3, [11, 70])],
    new Rng("gathered"),
    new Map(),
    new Map(),
    quests,
    new Set([50, 60, 11]),
  );
  assert.deepEqual(
    pool[0]![3]!.map((e) => e.materials),
    [[10 | GATHERED], [60], [11 | GATHERED]],
  );
});

test("a piece keeps its monster's parts where they can be gathered too, and its rank's rarest gathered materials", () => {
  const low = { band: "low" as const, stars: 1 };
  const pool = pactPool(
    new Map(),
    [
      { type: 5, id: 1, name: "Scale Blade", rarity: 0, materials: [60, 61] },
      { type: 5, id: 2, name: "Ore Blade", rarity: 0, materials: [5, 10, 11, 12] },
    ],
    new Rng("both"),
    new Map(),
    new Map(),
    [
      { ...low, items: new Set([60, 61]), own: new Set([60, 61]) },
      { ...low, items: new Set([70]), gathered: new Set([10, 11, 60, 61]) },
      { ...low, items: new Set([70]), gathered: new Set([10, 12]) },
      // Only High Rank's points give 5.
      { band: "high", stars: 1, items: new Set([70]), gathered: new Set([5]) },
    ],
    new Set([60, 61]),
  );
  assert.deepEqual(
    pool[0]![3]!.map((e) => e.materials),
    [
      [60 | GATHERED, 61 | GATHERED, 60, 61],
      [11 | GATHERED, 12 | GATHERED],
    ],
  );
});

test("the pool has pieces made from each quest's materials, and tells the blob what those are", () => {
  // 30 hunts, each giving its own material (100 on) and one every hunt gives.
  const quests = Array.from({ length: 30 }, (_, n) => ({
    band: "low" as const,
    stars: 1,
    items: new Set([100 + n, 50]),
  }));
  const equipment = quests.flatMap((_, n) =>
    Array.from({ length: 10 }, (_, k) => ({
      type: 5,
      id: 1 + n * 10 + k,
      name: `Blade ${n}-${k}`,
      rarity: 0,
      materials: [50, 100 + n],
    })),
  );
  const pool = pactPool(new Map(), equipment, new Rng("kin"), new Map(), new Map(), quests);
  const pieces = pool[0]![3]!;
  for (const n of quests.keys()) {
    const related = pieces.filter((e) => e.materials!.includes(100 + n));
    assert.equal(related.length, RELATED_PIECES, `hunt ${n}`);
  }
  assert.ok(
    pieces.every((e) => !e.materials!.includes(50)),
    "what every quest gives says nothing",
  );

  const piece = { id: 1, type: 5, amount: 1, name: "A" };
  const bytes = encodePieceMaterials([
    [[], [], [], [piece, { ...piece, materials: [7, 8] }]],
    [[], [], [], [{ ...piece, materials: [9] }]],
    [[], [], [], []],
  ]);
  const words = Array.from({ length: bytes.length / 2 }, (_, k) => bytes.readUInt16LE(k * 2));
  assert.deepEqual(words, [0, 2, 3, 0, 0, 0, 0, 7, 8, 0, 0, 9, 0, 0, 0]);
});

test("an item reward goes past the quest's own 16 reward slots when they're full", () => {
  // Not No supply box's: it empties the save's copy of the box, which is these slots.
  const item = (o: { penalty: string; reward: string }) =>
    /x\d+$/.test(o.reward) && !/^No supply box/.test(o.penalty);
  const { q } = questOffering(item);
  for (let s = 0; s < 16; s++) q.cpu.setU32(REWARD_BOX + s * 4, 0x0001_00c8);
  const list = take(q, item);
  q.complete();
  const amount = Number(list.find(item)!.reward.match(/x(\d+)$/)![1]);
  assert.equal(q.cpu.u16(REWARD_BOX + 16 * 4 + 2), amount);
  assert.notEqual(q.cpu.u16(REWARD_BOX + 16 * 4), 0);
});

test("the free-slot routine is found by its code, on EU and FUC alike", () => {
  const segment = { offset: 0, vaddr: 0x08804000, size: 0x400 };
  const eboot = (...copies: [number, number[]][]) => {
    const buf = Buffer.alloc(segment.size);
    for (const [at, words] of copies)
      words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
    return buf;
  };
  // FUC's differs only in where the box size's routine is.
  const fuc = FREE_SLOT_EU.map((w, k) => (k === 3 ? 0x0e214382 : w));
  assert.equal(findFreeSlot(eboot([0x100, FREE_SLOT_EU]), segment), 0x08804100);
  assert.equal(findFreeSlot(eboot([0x40, fuc]), segment), 0x08804040);
  assert.equal(findFreeSlot(eboot([0x40, FREE_SLOT_EU], [0x200, fuc]), segment), null, "two");
  const elsewhere = FREE_SLOT_EU.map((w, k) => (k === 10 ? 0x904200b8 : w));
  assert.equal(findFreeSlot(eboot([0x100, elsewhere]), segment), null, "another box");
  const otherFull = FREE_SLOT_EU.map((w, k) => (k === 19 ? 0x34027fff : w));
  assert.equal(findFreeSlot(eboot([0x100, otherFull]), segment), null, "another full value");
});

test("a failed quest pays nothing: the next quest forgets the pact", () => {
  const { q } = questOffering(reward(/^Bone Kris$/));
  take(q, reward(/^Bone Kris$/));
  // Back to the village without completing it, then another quest.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  q.setUpQuest(30000);
  q.settle();
  q.frame();
  seal(q);
  q.frame();
  q.complete();
  assert.equal(q.cpu.u32(EQUIPMENT_BOX), 0);
});

test("rewards come from the quest's rank", () => {
  const { q } = questOffering(reward(/^Rathalos Cap$/), 2);
  for (let n = 1; n < 200; n++) {
    for (const o of next(q, 3000 + n, 2)) {
      assert.doesNotMatch(o.reward, /Ore|Bone Kris/, "nothing from Low Rank");
    }
  }
  // G Rank's pool is empty: bonuses only.
  for (let n = 1; n < 50; n++) {
    for (const o of next(q, 6000 + n, 5)) {
      assert.match(o.reward, /^Zenny \+\d+z$|^Quest rewards \+\d$/);
    }
  }
});

test("the next quest starts afresh, and a hidden HUD lets go of the pad", () => {
  const q = quest();
  q.frame();
  q.press(B.cross);
  seal(q);
  closeWindow(q);
  q.setUpQuest(90000);
  // The new quest's clock is full again.
  q.cpu.setU32(QUEST + 0x10, 80000);
  q.frame();
  q.setUpQuest(90000);
  q.settle();
  const lines = q.frame();
  assert.ok(offers(lines).every((o) => !o.taken));
  for (let k = 0; k < 4; k++) q.frame(0, false);
  q.frame(B.circle, false);
  assert.equal(q.pad()[0], B.circle);
});

test("the text externs are found in an EBOOT with the game's own words", () => {
  const VADDR = 0x08804000;
  const CODE = 0x100;
  const elf = Buffer.alloc(CODE + 0x2000);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(0x2000, 0x44);
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + vaddr - VADDR + k * 4));
  const setters = VADDR + 0x100;
  const fill = VADDR + 0x400;
  const pad = VADDR + 0xc00;
  const print = VADDR + 0x1800;
  const itemIcon = VADDR + 0x1400;
  const equipmentIcon = VADDR + 0x1c00;
  // Unmasked, as on the disc: `li a1, 5` and the stores' offsets are real.
  put(setters, TEXT_SETTERS);
  put(fill, FILL_SIGNATURE);
  put(itemIcon, [0x27bdffb0]);
  put(itemIcon + ITEM_ICON_SIGNATURE_AT, ITEM_ICON_SIGNATURE);
  put(equipmentIcon, EQUIPMENT_ICON_SIGNATURE);
  const window = VADDR + 0x1000;
  put(window, WINDOW_SIGNATURE);
  put(window + 0xfc, [0x0c000000 | ((print >>> 2) & 0x3ffffff)]);
  // `lui v0, hi; jal padRead; lw a0, lo(pad)(v0); lui v0, hi; jal reset; lw a0, lo(printer)(v0)`
  put(pad - 4, [0x3c020000 | 0x08a6, 0x0c000000, 0x8c440000 | 0x2c64]);
  put(pad + 8, [0x3c020000 | 0x08a6, 0x0c000000, 0x8c440000 | 0x31a8]);
  const found = findTextExterns(elf, { segment: codeSegment(elf)!, pad } as never);
  assert.deepEqual(found, {
    rf_printer: 0x08a631a8,
    rf_print: print,
    rf_window: window,
    rf_fill: fill,
    rf_item_icon: itemIcon,
    rf_equipment_icon: equipmentIcon,
    rf_pad: 0x08a62c64,
  });
});

test("a quest after the village starts afresh even with less time on its clock", () => {
  const { q } = questOffering(penalty(/^Monsters' attack/));
  const m = q.monster(0, 3000, 1.5);
  const list = take(q, penalty(/^Monsters' attack/));
  const atk = Number(list.find(penalty(/^Monsters' attack/))!.penalty.match(/\+(\d+)%/)![1]);
  q.frame();
  const boosted = (1.5 * (100 + atk)) / 100;
  assert.ok(Math.abs(q.attackOf(m) - boosted) < 1e-5);

  // Back to the village, where lobby_task loads in game_task's place.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  // A shorter quest; its monster in the same memory, as fierce as the last one ended.
  q.setUpQuest(30000);
  q.settle();
  assert.equal(offers(q.frame()).length, 3, "the window opens");
  assert.ok(Math.abs(q.attackOf(m) - boosted) < 1e-5, "no pact yet: left as the game has it");
  assert.equal(q.cpu.u32(QUEST + 0x10), 30000);
});

test("the window is three parchment cards under a floating header and above a foot strip", () => {
  const q = quest();
  const lines = q.frame();
  const windows = q.windows();
  assert.equal(windows.length, 1, "the foot strip");
  for (const [x, y, w, h, glyph, style] of windows) {
    assert.equal(glyph, 14);
    assert.equal(style, 0, "the card's frame");
    assert.ok(
      x! >= 0 && y! >= 34 && x! + w! <= 480 && y! + h! <= 272,
      "on screen, under the gauges",
    );
  }
  const cards = q.sprites().filter(([, , w, h]) => w === 144 && h === 144);
  assert.deepEqual(
    cards.map(([x, y, w, h]) => [x, y, w, h]),
    [
      [12, 59, 144, 144], // under the cursor: lifted
      [168, 64, 144, 144],
      [324, 64, 144, 144],
    ],
  );
  assert.ok(
    cards.every(
      ([, , , , u, v, , , tex]) =>
        tex === 0x8001 && ((u === 89 && v === 97) || (u === 140 && v === 224)),
    ),
    "drawn from the HUD's parchment or dark hide sprite",
  );
  const stars = q.sprites().filter(([, , , , u, v]) => u === 122 && v === 1);
  assert.ok(stars.length >= 3, "gold weight stars on the cards");
  const fills = q.fills();
  assert.deepEqual(fills[0], [0, 0, 480, 272, 0, 0, 0, 0x70], "the screen, darkened");
  for (const [fx, fy, fw, fh] of fills) {
    assert.ok(fx! >= 0 && fy! >= 0 && fx! + fw! <= 480 && fy! + fh! <= 272, "on screen");
  }
  assert.ok(fills.length < 2500, "within the HUD's fill budget");
  // The cursor: a yellow frame round the first card.
  const marks = fills.filter(([, , , , r, g, b]) => r === 0xf0 && g === 0xd0 && b === 0x40);
  assert.equal(marks.length, 4);
  assert.ok(
    marks.every(([mx, , mw]) => mx! >= 10 && mx! + mw! <= 158),
    "round the first card",
  );
  assert.ok(lines.at(-1)!.includes("Choose"), "the controls");
  assert.deepEqual(q.layers(), [9, 1], "the HUD's own layers back after");
});

test("taking a zenny pact updates the header payout live", () => {
  const { q } = questOffering(reward(/^Zenny \+(\d+)z$/));
  const before = q.frame();
  assert.ok(before.includes("Quest pays 900z"));
  const index = offers(before).findIndex(reward(/^Zenny \+(\d+)z$/));
  for (let k = 0; k < index; k++) q.press(B.right);
  q.press(B.cross);
  const after = q.frame();
  assert.ok(
    after.some((l) => /^Quest pays \d+z \(\+\d+z\)$/.test(l)),
    `live payout in ${after}`,
  );
});

test("a card's text breaks where its phrase does: after a colon or comma, before a value", () => {
  const { q } = questOffering(penalty(/^Monsters' attack \+\d+%$/));
  const lines = q.frame();
  const o = offers(lines).find(penalty(/^Monsters'/))!;
  assert.ok(lines.includes(o.penalty.replace(/ \+\d+%$/, "")), "Monsters' attack, then");
  assert.ok(lines.includes(o.penalty.match(/\+\d+%$/)![0]), "+60%");
  const glassQuest = questOffering(glass).q;
  const g = glassQuest.frame();
  assert.ok(g.includes("Glass: 1 health,") && g.includes("a faint fails"));
});

/** The crimson paw stamp on a taken card (HUD texture 0x8001, u=0 v=94). */
const stamps = (q: Quest) => q.sprites().filter(([, , , , u, v]) => u === 0 && v === 94);
/** The light that crosses a card as it's sealed. */
const shine = (q: Quest) =>
  q.fills().filter(([, , , , r, g, b]) => r === 0xff && g === 0xf4 && b === 0xc0);

test("sounds: the cursor ticks, a pact is taken and put back, and each card chimes as it's sealed", () => {
  const q = quest();
  q.frame();
  q.frame(B.down);
  assert.deepEqual(q.sounds(), [9]);
  q.frame();
  q.frame(B.up); // back to the card
  q.frame();
  q.frame(B.cross);
  assert.deepEqual(q.sounds(), [0x13], "taken");
  q.frame();
  q.frame(B.cross);
  assert.deepEqual(q.sounds(), [0x14], "put back");
  q.frame();
  q.frame(B.cross);
  q.frame();
  q.frame(B.down); // to the seal row
  q.frame();
  q.frame(B.cross); // sealed this frame: the first card's chime with it
  let chimes = q.sounds().filter((s) => s === 25).length;
  for (let k = 0; k < 80; k++) {
    q.frame();
    chimes += q.sounds().filter((s) => s === 25).length;
  }
  assert.equal(chimes, 1, "one card");
  // Hunting without a pact closes at once, with the choose sound.
  const none = quest();
  none.frame();
  none.frame(B.up);
  none.frame();
  none.frame(B.cross);
  assert.deepEqual(none.sounds(), [0x13]);
  assert.deepEqual(none.frame(), []);
  assert.equal(none.windows().length, 0);
});

test("only the disc's confirm button takes a pact and seals; the other does nothing", () => {
  const q = quest(); // EU: Cross confirms
  q.frame();
  q.press(B.circle);
  assert.ok(
    offers(q.frame()).every((o) => !o.taken),
    "Circle takes nothing",
  );
  q.press(B.cross);
  assert.deepEqual(
    offers(q.frame()).map((o) => o.taken),
    [true, false, false],
  );
  q.press(B.up);
  q.press(B.circle);
  assert.ok(q.frame().includes("Seal the pact"), "Circle doesn't seal");
  assert.deepEqual(q.sounds(), []);
});

test("left and right go along the cards, round the ends; from the foot, to the end they face", () => {
  const q = quest();
  q.frame();
  const lifted = () =>
    q
      .sprites()
      .filter(([, , w, h]) => w === 144 && h === 144)
      .findIndex(([, y]) => y === 59);
  assert.equal(lifted(), 0);
  q.press(B.right);
  assert.equal(lifted(), 1);
  q.press(B.right);
  q.press(B.right);
  assert.equal(lifted(), 0, "round from the last to the first");
  q.press(B.left);
  assert.equal(lifted(), 2, "and back");
  q.frame(0, true, 0x80, 0x10); // the stick, left
  q.frame();
  assert.equal(lifted(), 1);
  q.press(B.down);
  assert.equal(lifted(), -1, "on the foot");
  q.press(B.up);
  assert.equal(lifted(), 1, "back to the card left");
  q.press(B.up);
  assert.equal(lifted(), -1, "up reaches the foot too");
  q.press(B.down);
  assert.equal(lifted(), 1);
  q.press(B.down);
  q.press(B.right);
  assert.equal(lifted(), -1, "right stays on the foot");
  q.press(B.left);
  assert.equal(lifted(), -1, "and so does left");
  q.press(B.up);
  assert.equal(lifted(), 1);
});

test("sealing: the rest fall away, a gleam crosses each taken card in turn, the clock held, then it fades", () => {
  const q = quest();
  q.frame();
  q.press(B.cross);
  q.press(B.right);
  q.press(B.right);
  q.press(B.cross); // the first and third
  assert.equal(stamps(q).length, 2, "two stamped");
  q.press(B.down);
  q.frame(B.cross);
  const time = q.cpu.u32(QUEST + 0x10);
  let lines = q.frame();
  assert.ok(lines.includes("Pact sealed"));
  assert.ok(!lines.some((l) => l.includes("Choose")), "no controls while it's sealed");
  const gleams: number[] = [];
  let frames = 0;
  let faded = false;
  while (q.windows().length && frames < 100) {
    gleams.push(Math.min(...shine(q).map(([x]) => x!)));
    q.cpu.setU32(QUEST + 0x10, 1); // the game ticks the clock
    lines = q.frame();
    if (q.windows().length) assert.equal(q.cpu.u32(QUEST + 0x10), time, "the clock waits");
    faded ||= q.windows().length > 0 && !lines.length;
    frames++;
  }
  assert.ok(frames > 20 && frames < 60, `about a second: ${frames} frames`);
  assert.ok(gleams[0]! < 160, "the first card's gleam first");
  assert.ok(
    gleams.some((x) => x >= 320 && x < 480),
    "then the third's",
  );
  assert.ok(faded, "the frames fade after the text");
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0, "the hunter can move");

  const skip = quest();
  skip.frame();
  skip.press(B.cross);
  skip.press(B.up);
  skip.frame(B.cross);
  skip.frame();
  assert.deepEqual(skip.frame(B.cross), [], "closed by the press");
  assert.equal(skip.windows().length, 0);
  assert.equal(skip.cpu.u8(PAD + 0x17), 1, "held until the button is up");
  skip.frame();
  assert.equal(skip.cpu.u8(PAD + 0x17), 0);
});

/** The game's coin (Tigrex Coin's icon, gold) for zenny, and its "?" (Khezu Whelp Ice Cream's, white) for more rewards. */
const COIN_ITEM = 890;
const UNKNOWN_ITEM = 883;

test("item and equipment rewards show their own icons; zenny the game's coin and more rewards its ?", () => {
  const item = reward(/ x\d+$/);
  const piece = reward(/^Bone Kris$/);
  const { q } = questOffering((o) => item(o));
  const list = offers(q.frame());
  const all = q.icons();
  assert.equal(all.length + q.pieces().length, 3, "an icon on every card");
  assert.equal(q.pieces().length, list.filter(piece).length);
  const ids0: Record<string, number> = {
    "Iron Ore": 202,
    "Machalite Ore": 203,
    "Dragonite Ore": 204,
  };
  assert.deepEqual(
    all.map(([id]) => id),
    list
      .filter((o) => !piece(o))
      .map((o) =>
        /^Zenny/.test(o.reward)
          ? COIN_ITEM
          : /^Quest rewards/.test(o.reward)
            ? UNKNOWN_ITEM
            : ids0[o.reward.replace(/ x\d+( \+\d+z)?$/, "")],
      ),
    "in card order",
  );
  const icons = all.filter(([id]) => id !== COIN_ITEM && id !== UNKNOWN_ITEM);
  const items = list.filter(item);

  // Bone Kris: a melee weapon (type 5), ID 40, by the game's routine in its rarity's colour.
  const kris = questOffering(piece).q;
  offers(kris.frame());
  const [[type, id, x, y, w, h, alpha, dim]] = kris.pieces() as [number[]];
  assert.deepEqual([type, id, w, h, alpha, dim], [5, 40, 32, 32, 0xff, 0]);
  assert.ok(x! > 0 && y! > 0 && x! + w! <= 480 && y! + h! <= 272, "on screen");
  const ids: Record<string, number> = {
    "Iron Ore": 202,
    "Machalite Ore": 203,
    "Dragonite Ore": 204,
  };
  items.forEach((o, k) => {
    const [id, x, y, w, h, marks, alpha] = icons[k]!;
    assert.equal(id, ids[o.reward.replace(/ x\d+$/, "")]);
    assert.deepEqual(
      [w, h, marks, alpha],
      [32, 32, 0, 0xff],
      "twice the pouch's icon, without overlays",
    );
    assert.ok(x! > 0 && y! > 0 && x! + w! <= 480 && y! + h! <= 272, "on screen");
  });
});

/** A quest on a disc whose pause was found, its window just opened. */
function pausingQuest(online = false) {
  const q = quest(
    POOL,
    [LARGE],
    ANY_LEVEL,
    DEFAULT_DROPS,
    LEVEL_FN,
    800,
    FREE_SLOT_FN,
    EXTERNS,
    null,
    { online },
  );
  for (let k = 0; k < 3 && !q.cpu.u8(PAD + 0x17); k++) q.frame();
  return q;
}

test("the game stops while the window is open, and goes on once it's closed", () => {
  const q = pausingQuest();
  assert.equal(q.cpu.u8(PAUSE), 2, "paused, without the game's dimming");
  assert.deepEqual(q.pauses, ["pause"]);
  // Stopped, the game skips the HUD hook: the window is drawn all the same, once a frame.
  for (let k = 0; k < 5; k++) {
    assert.equal(offers(q.frame()).length, 3);
    assert.equal(q.windows().length, 1);
  }
  q.press(B.cross);
  q.press(B.up);
  q.frame(B.cross);
  assert.equal(q.cpu.u8(PAUSE), 2, "the sealing shows while it's still stopped");
  let n = 0;
  while (q.cpu.u8(PAUSE) && n++ < 100) {
    assert.ok(q.windows().length, "drawn until the game goes on");
    q.frame();
  }
  assert.ok(n > 10 && n < 100);
  assert.deepEqual(q.pauses, ["pause", "unpause"]);
  for (let k = 0; k < 5; k++) assert.deepEqual(q.frame(), []);
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
  assert.deepEqual(q.pauses, ["pause", "unpause"]);
});

test("without a pact the game goes on at once", () => {
  const q = pausingQuest();
  q.press(B.up);
  q.frame(B.cross);
  assert.equal(q.cpu.u8(PAUSE), 0);
  assert.deepEqual(q.pauses, ["pause", "unpause"]);
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
});

test("where the game can't pause, the window opens all the same", () => {
  const q = pausingQuest(true);
  assert.equal(offers(q.frame()).length, 3);
  assert.equal(q.windows().length, 1);
  assert.equal(q.cpu.u8(PAUSE), 0);
  q.press(B.up);
  q.press(B.cross);
  assert.deepEqual(q.frame(), []);
  assert.deepEqual(q.pauses, []);
});

test("the game's input lock holds while the window is open, and is handed back after", () => {
  const q = quest();
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 1);
  // The stick moves the cursor too: down to the last row, then Cross (the disc's confirm).
  for (let k = 0; k < 3; k++) {
    q.frame(0, true, 0xff);
    q.frame();
  }
  q.frame(B.cross);
  assert.equal(q.cpu.u8(PAD + 0x17), 1, "held while Cross is down");
  assert.deepEqual(q.frame(), [], "the window is closed");
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
});

test("a lock the game holds itself is left alone", () => {
  const q = quest();
  seal(q);
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
  q.cpu.setU8(PAD + 0x17, 1); // say, a dialogue, as the next quest starts
  q.setUpQuest(95000);
  q.settle();
  q.frame();
  q.frame(B.up);
  q.frame(B.cross);
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 1);
  q.cpu.setU8(PAD + 0x17, 0); // the dialogue closes
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0, "not set again: the pact was sealed with nothing");
});

test("the pool: items by rank and worth, equipment by rarity, wearable by anyone", () => {
  const values = new Map([
    [1, { price: 300, carry: 99 }], // a handful is worth grade 1, never more
    [2, { price: 2500, carry: 99 }], // four make grade 2
    [3, { price: 25000, carry: 99 }], // one is grade 3
    [4, { price: 3000, carry: 99 }],
    [5, { price: 0, carry: 10 }], // a supply item: worth nothing
    [6, { price: 12000, carry: 1 }], // an egg: doesn't stack
    [7, { price: 20, carry: 99 }], // a Herb: never worth a pact
  ]);
  const equipment = [
    { type: 5, id: 7, name: "Bone Kris", rarity: 0 },
    { type: 6, id: 9, name: "Hunter's Bow", rarity: 6 }, // rarity 7: High Rank
    { type: 1, id: 3, name: "Male Cap", rarity: 0, bits: 1 | 4 | 8 },
    { type: 1, id: 4, name: "Leather Cap", rarity: 0, bits: 1 | 2 | 4 | 8 },
  ];
  const tied = tiedItems([
    ...[1, 2, 3, 5, 6, 7].map((itemId) => ({ band: "low" as const, itemId })),
    { band: "high" as const, itemId: 4 },
  ]);
  const pool = pactPool(values, equipment, new Rng("pool"), new Map(), tied);
  const ids = (b: number, k: number) => pool[b]![k]!.map((e) => e.id);
  assert.deepEqual(
    [0, 1, 2].map((g) => ids(0, g)),
    [[1], [2], [3]],
  );
  assert.deepEqual(
    pool[0]!.slice(0, 3).map((g) => g[0]!.amount),
    [10, 4, 1],
  );
  assert.deepEqual(ids(1, 0), [4], "High Rank's own items");
  assert.deepEqual(ids(0, 3), [4, 7], "armor first, and no male-only cap");
  assert.deepEqual(ids(1, 3), [9]);
  assert.deepEqual(pool[2], [[], [], [], []]);

  const bytes = encodePactPool(pool);
  // Low Rank's equipment: its span, then its first entry and that entry's name.
  const first = bytes.readUInt16LE(3 * 4);
  assert.equal(bytes.readUInt16LE(3 * 4 + 2), 2);
  // After the spans: how many item entries and items there are, where the names and their dictionary start.
  const [entries, items, names, dictionary] = [48, 50, 52, 54].map((at) => bytes.readUInt16LE(at));
  assert.deepEqual([entries, items], [4, 4]);
  // The entries and the items (2 bytes each), then the pieces (3).
  const piece = 56 + entries! * 2 + items! * 2 + (first - entries!) * 3;
  assert.equal(bytes.readUInt16LE(piece) & 0xfff, 4);
  assert.equal(bytes.readUInt16LE(piece) >> 12, 1, "a piece's rarity, as shown");
  assert.equal(bytes[piece + 2], 1);
  const strings = (from: number, to?: number) => bytes.toString("latin1", from, to).split("\0");
  const parts = strings(dictionary!);
  assert.equal(
    strings(names!, dictionary)[items! + first - entries!]!.replace(
      /[\x80-\xff]/g,
      (c) => parts[c.charCodeAt(0) - 0x80]!,
    ),
    "Leather Cap",
  );
});

test("no reward gives more than a third of what the recipes need of an item", () => {
  // Lost Umbrella: five recipes take 1, two take 5: 15 in all, so 5 at most.
  const umbrella = [1, 1, 1, 1, 1, 5, 5].map((quantity) => ({ itemId: 818, quantity }));
  const caps = demandCaps([...umbrella, { itemId: 202, quantity: 1 }]);
  assert.equal(caps.get(818), 5);
  assert.equal(caps.get(202), 1, "at least 1");
  assert.equal(caps.get(204), undefined, "no recipe: no limit");

  const values = new Map([
    [1, { price: 300, carry: 99 }], // grade 1 wants 10, at least 3
    [2, { price: 12000, carry: 99 }], // grade 3 wants 3 (35000z), 2 at least (21000z)
  ]);
  const tied = tiedItems([1, 2].map((itemId) => ({ band: "low" as const, itemId })));
  const pool = pactPool(
    values,
    [],
    new Rng("demand"),
    new Map([
      [1, 2],
      [2, 1],
    ]),
    tied,
  );
  assert.deepEqual(pool[0]![0], [], "2 at most is fewer than grade 1 gives: not a reward");
  assert.deepEqual(
    pool[0]![2]!.map((e) => [e.id, e.amount, e.most]),
    [],
    "nor where 1 is worth too little",
  );
  const loose = pactPool(values, [], new Rng("demand"), new Map([[2, 5]]), tied);
  assert.deepEqual(
    loose[0]![2]!.map((e) => [e.id, e.amount, e.most]),
    [[2, 3, 5]],
  );
  // A jackpot gives its multiple only up to that most: Glass's ×5 of 3 is 15, capped at 5.
  const bytes = encodePactPool(loose);
  const packed = bytes.readUInt16LE(56 + bytes.readUInt16LE(2 * 4) * 2);
  assert.equal(packed & 15, 3, "its amount");
  const item = bytes.readUInt16LE(56 + bytes.readUInt16LE(48) * 2 + (packed >> 4) * 2);
  assert.deepEqual([item & 0x7ff, item >> 11], [2, 5]);
});

test("a jackpot's pile stops at the item's share of what recipes need", () => {
  const capped: PactPool = [
    [[], [], [{ id: 204, type: 0xff, amount: 2, name: "Dragonite Ore", most: 5 }], []],
    [[], [], [], []],
    [[], [], [], []],
  ];
  const { q } = questOfferingIn(quest(capped), glass);
  const list = offers(q.frame());
  assert.equal(list.find(glass)!.reward, "Dragonite Ore x5 +30000z");
  take(q, glass);
  q.complete();
  assert.deepEqual([q.cpu.u16(REWARD_BOX), q.cpu.u16(REWARD_BOX + 2)], [204, 5]);
});

test("equipment rarities follow the quest's place among its rank's star levels", () => {
  const levels = pactLevels(
    [1, 2, 3, 4, 5, 6]
      .map((stars): { band: "low" | "high" | "g"; stars: number } => ({ band: "low", stars }))
      .concat([1, 2, 3].map((stars) => ({ band: "g" as const, stars })))
      .concat([1, 6].map((stars) => ({ band: "high" as const, stars }))),
  );
  const at = (b: number, stars: number) => [
    levels[b * 16 + stars]! & 15,
    levels[b * 16 + stars]! >> 4,
  ];
  assert.deepEqual(at(0, 1), [1, 2], "Low Rank 1 star");
  assert.deepEqual(at(0, 5), [4, 5], "Low Rank 5 stars, of 6");
  assert.deepEqual(at(0, 6), [5, 5]);
  assert.deepEqual(at(0, 0), [1, 2], "the Guild's rank-0 quests count as the first");
  assert.deepEqual(at(0, 15), [5, 5]);
  assert.deepEqual(at(1, 1), [6, 7]);
  assert.deepEqual(at(1, 6), [8, 8]);
  assert.deepEqual(at(2, 1), [9, 10]);
  assert.deepEqual(at(2, 3), [10, 10]);

  // Low Rank: a starter dagger (rarity 1) and a late piece (rarity 5).
  const pieces: PactPool = [
    [
      [],
      [],
      [],
      [
        { id: 159, type: 5, amount: 1, name: "Hunter's Dagger+", rarity: 1 },
        { id: 300, type: 5, amount: 1, name: "Late Blade", rarity: 5 },
      ],
    ],
    [[], [], [], []],
    [[], [], [], []],
  ];
  const q = quest(pieces, [LARGE], levels);
  const seen = (stars: number) => {
    const out = new Set<string>();
    for (let n = 1; n < 150; n++) {
      q.setUpQuest(90000 + stars * 1000 + n);
      q.cpu.setU8(HEADER + 0x66, stars);
      q.settle();
      for (const o of offers(q.frame()))
        if (o.reward === "Hunter's Dagger+" || o.reward === "Late Blade") out.add(o.reward);
    }
    return [...out].sort();
  };
  // Each quest's clock above the last one's, so each is a new quest.
  assert.deepEqual(seen(1), ["Hunter's Dagger+"]);
  assert.deepEqual(seen(5), ["Late Blade"], "5 stars: never the starter dagger");
});

/** Each grade has an Ore and a Tigrex part; the Tigrex parts are what the hunt's monster drops. */
const TIED_POOL: PactPool = [
  [
    [
      { id: 202, type: 0xff, amount: 10, name: "Iron Ore" },
      { id: 205, type: 0xff, amount: 5, name: "Tigrex Scale" },
    ],
    [
      { id: 203, type: 0xff, amount: 5, name: "Machalite Ore" },
      { id: 206, type: 0xff, amount: 3, name: "Tigrex Shell" },
    ],
    [
      { id: 204, type: 0xff, amount: 2, name: "Dragonite Ore" },
      { id: 207, type: 0xff, amount: 1, name: "Tigrex Claw" },
    ],
    [],
  ],
  [[], [], [], []],
  [[], [], [], []],
];
const TIGREX_DROPS = [205, 206, 207].map((itemId) => ({
  band: "low" as const,
  emId: LARGE,
  itemId,
}));

test("a hunt's item rewards are its monster's drops at its rank, and nothing else", () => {
  const q = quest(TIED_POOL, [LARGE], ANY_LEVEL, encodeDrops(TIGREX_DROPS));
  const seen = new Set<string>();
  for (let n = 1; n < 300; n++) {
    for (const reward of next(q, n).map((o) => o.reward)) {
      assert.doesNotMatch(reward, /Ore/, "not an item the quest isn't tied to");
      const item = /^(Tigrex \w+)/.exec(reward)?.[1];
      if (item) seen.add(item);
    }
  }
  assert.deepEqual([...seen].sort(), ["Tigrex Claw", "Tigrex Scale", "Tigrex Shell"]);

  // Another rank's drops, or another monster's, aren't the hunt's: no item at all.
  const other = quest(
    TIED_POOL,
    [LARGE],
    ANY_LEVEL,
    encodeDrops([
      ...TIGREX_DROPS.map((d) => ({ ...d, band: "high" as const })),
      ...TIGREX_DROPS.map((d) => ({ ...d, emId: LARGE + 1 })),
    ]),
  );
  for (let n = 1; n < 300; n++) {
    for (const o of next(other, n)) assert.doesNotMatch(o.reward, /Ore|Tigrex/);
  }
});

test("a quest's own rewards tie its items too, and with nothing tied no item comes", () => {
  const q = quest(TIED_POOL);
  const delivery = (n: number) => {
    q.setUpQuest(90000 + n, 1, "delivery");
    // Its reward tables: one, giving Tigrex Shell (and an empty entry), then the end.
    q.cpu.setU32(HEADER + 0x0c, 0x680);
    q.cpu.load(HEADER + 0x680, [0x0003_8000, 0x6a0, 0x0000_ffff]);
    q.cpu.load(HEADER + 0x6a0, [0x00ce_0032, 0xffff_0001]);
    q.settle();
    return offers(q.frame());
  };
  let shells = 0;
  for (let n = 1; n < 400; n++) {
    for (const reward of delivery(n).map((o) => o.reward)) {
      assert.doesNotMatch(reward, /Ore/, "not an item the quest isn't tied to");
      if (/^Tigrex Shell/.test(reward)) shells++;
    }
  }
  assert.ok(shells > 0);
  // A quest with nothing tied (no rewards, a monster with no drops): no item comes.
  const none = quest(TIED_POOL, [LARGE], ANY_LEVEL, encodeDrops([]));
  for (let n = 1; n < 300; n++) {
    for (const o of next(none, n)) assert.doesNotMatch(o.reward, /Ore|Tigrex/);
  }
});

test("the pool keeps every tied item that fits a grade, whatever rank it's from", () => {
  const values = new Map(
    [1, 2, ...Array.from({ length: 50 }, (_, k) => k + 10)].map((id) => [
      id,
      { price: 300, carry: 99 },
    ]),
  );
  const tied = tiedItems([
    { band: "low", itemId: 2, emId: LARGE }, // a High Rank item a Low Rank monster drops
    { band: "low", itemId: 1 },
    { band: "low", itemId: 5000 }, // past the tied bits: left out
  ]);
  assert.deepEqual([...tied.get("low")!].sort(), [1, 2]);
  const pool = pactPool(values, [], new Rng("tied"), new Map(), tied);
  const grade1 = pool[0]![0]!.map((e) => e.id);
  assert.deepEqual(grade1, [1, 2], "both tied items, and only them");

  const drops = encodeDrops([
    { band: "high", emId: LARGE, itemId: 9 },
    { band: "high", emId: LARGE, itemId: 8 },
    { band: "high", emId: LARGE, itemId: 9 },
    { band: "g", emId: 200, itemId: 1 }, // past the species: left out
  ]);
  const span = (1 * 96 + LARGE) * 4;
  const first = drops.readUInt16LE(span);
  assert.equal(drops.readUInt16LE(span + 2), 2);
  const at = 3 * 96 * 4 + first * 2;
  // Only this species drops them, so they're its own parts.
  assert.deepEqual([drops.readUInt16LE(at), drops.readUInt16LE(at + 2)], [8 | OWN, 9 | OWN]);
  assert.equal(drops.length, 3 * 96 * 4 + 2 * 2);
});

test("the Training School's tokens: what it gives with no price that stacks, in Low Rank's hardest grade alone", () => {
  const values = new Map([
    [925, { price: 0, carry: 99 }], // Blackbelt Ticket
    [147, { price: 0, carry: 99 }], // Expand Pickaxe
    [884, { price: 1000, carry: 99 }], // Kut-Ku Coin: graded as any item
    [860, { price: 10000, carry: 15 }], // Steel Egg: never drawn
    [30, { price: 0, carry: 1 }], // doesn't stack
    [927, { price: 0, carry: 99 }], // a quest item (the Paw Pass Ticket)
  ]);
  const tokens = trainingTokens([925, 147, 884, 860, 30, 927, 925, 5000], values);
  assert.deepEqual(
    [...tokens].sort((a, b) => a - b),
    [147, 925],
  );
  const bits = encodeTokens(tokens);
  assert.equal(bits.length, 2048 / 8);
  assert.equal(bits[925 >> 3]! & (1 << (925 & 7)), 1 << (925 & 7));
  assert.equal(
    bits.reduce((n, b) => n + b.toString(2).replace(/0/g, "").length, 0),
    2,
  );

  const both = new Set([147, 884, 925]);
  const tied = new Map([
    ["low", both],
    ["high", both],
  ] as const);
  const pool = pactPool(values, [], new Rng("tokens"), new Map(), tied, [], new Set(), tokens);
  const ids = (band: number, g: number) => pool[band]![g]!.map((e) => [e.id, e.amount]);
  assert.deepEqual(ids(0, 0), [[884, 3]]);
  assert.deepEqual(ids(0, 1), []);
  assert.deepEqual(ids(0, 2), [
    [147, 1],
    [925, 1],
  ]);
  for (let g = 0; g < 3; g++) assert.ok(!ids(1, g).some(([id]) => id === 925 || id === 147));
});

const BLADE = /^(Dull blade|Brittle blade|Broken blade)/;
/** A quest for a Blademaster (melee weapon kind 5), its offers until one matches. */
function bladeQuestOffering(wanted: (o: { penalty: string; reward: string }) => boolean) {
  const q = quest();
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  return questOfferingIn(q, wanted).q;
}
const sharpness = (q: Quest) => [q.cpu.u16(HUNTER + 0x10f2), q.cpu.u16(HUNTER + 0x60c)];

test("blade pacts only for a Blademaster, and only where the level function was found", () => {
  const gunner = quest();
  const found = new Set<string>();
  for (let n = 1; n < 200; n++) {
    for (const o of next(gunner, n))
      assert.doesNotMatch(o.penalty, BLADE, "a gunner has no sharpness");
  }
  const missing = quest(POOL, [LARGE], ANY_LEVEL, encodeDrops([]), null);
  missing.cpu.setU8(HUNTER + 0x4e9, 5);
  for (let n = 1; n < 200; n++) {
    for (const o of next(missing, n)) assert.doesNotMatch(o.penalty, BLADE);
  }
  const q = quest();
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  for (let n = 1; n < 900; n++) {
    const list = next(q, n);
    for (const o of list) {
      const name = BLADE.exec(o.penalty)?.[1];
      if (name) found.add(name);
    }
    // One sharpness pact a window: Dull and Brittle share a group, and Broken leaves both out.
    assert.ok(list.filter(penalty(BLADE)).length <= 1, list.map((o) => o.penalty).join(", "));
  }
  assert.deepEqual([...found].sort(), ["Brittle blade", "Broken blade", "Dull blade"]);
});

test("dull blade: the bar ends a colour lower, and a whetstone sharpens only to there", () => {
  const q = bladeQuestOffering(penalty(/^Dull blade/));
  take(q, penalty(/^Dull blade/));
  assert.deepEqual(sharpness(q), [250, 250], "the top of blue, under white");
  q.cpu.setU16(HUNTER + 0x10f2, 120); // worn to yellow, then a whetstone
  q.frame();
  assert.equal(sharpness(q)[0], 120);
  q.cpu.setU16(HUNTER + 0x10f2, 250);
  q.frame();
  assert.equal(sharpness(q)[0], 250);
  // A cart: the game refills the bar to its full length; it's held again.
  q.cpu.setU16(HUNTER + 0x60c, 300);
  q.cpu.setU16(HUNTER + 0x10f2, 300);
  q.frame();
  assert.deepEqual(sharpness(q), [250, 250]);
});

test("brittle blade: hits wear it twice as fast, a whetstone sharpens as ever", () => {
  const q = bladeQuestOffering(penalty(/^Brittle blade/));
  take(q, penalty(/^Brittle blade/));
  assert.deepEqual(sharpness(q), [300, 300]);
  q.cpu.setU16(HUNTER + 0x10f2, 290); // a hit took 10
  q.frame();
  assert.equal(sharpness(q)[0], 280);
  q.frame();
  assert.equal(sharpness(q)[0], 280, "once");
  q.cpu.setU16(HUNTER + 0x10f2, 300); // a whetstone
  q.frame();
  assert.equal(sharpness(q)[0], 300);
  q.cpu.setU16(HUNTER + 0x10f2, 140); // a hit took 160: twice is more than is left
  q.frame();
  assert.equal(sharpness(q)[0], 0, "never below nothing");
});

test("broken blade: a jackpot, sharpness held at red", () => {
  const broken = penalty(/^Broken blade: red sharpness$/);
  const q = bladeQuestOffering(broken);
  const list = take(q, broken);
  assert.equal(list.findIndex(broken), 2, "the last pact");
  assert.equal(list[2]!.reward, "Dragonite Ore x10 +30000z", "as much as Glass");
  assert.ok(!list.slice(0, 2).some(penalty(/^(Dull|Brittle) blade/)));
  assert.deepEqual(sharpness(q), [50, 50]);
  q.cpu.setU16(HUNTER + 0x10f2, 300);
  q.frame();
  assert.equal(sharpness(q)[0], 50);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000);
});

/** level(hunter, sharpness) as the EU and FUC EBOOTs have it (EU 0x088DAB94, FUC 0x088DD4DC). */
const LEVEL_EU = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x908304e9, 0x24020005, 0x00a08021, 0x10620003,
  0x00808821, 0x10000022, 0x00001021, 0x3c0208a6, 0x8c442c54, 0x0e21733a, 0x262504e8, 0x304200ff,
  0x00022880, 0x3c020898, 0x2442923c, 0x00451021, 0x962304ea, 0x8c460000, 0x7c102620, 0x00031040,
  0x00431021, 0x000218c0, 0x3c020896, 0x24429fd4, 0x00431021, 0x90450000, 0x000518c0, 0x00651823,
  0x00031840, 0x00001021, 0x00c32821, 0x84a30000, 0x0064082a, 0x10200006, 0x00000000, 0x24420001,
  0x304200ff, 0x28430007, 0x1460fff8, 0x24a50002, 0x8fbf000c, 0x8fb10008, 0x8fb00004, 0x03e00008,
];
/** FUC's differs only in the addresses it loads (the item and sharpness tables, a call). */
const LEVEL_FUC = LEVEL_EU.map(
  (w, k) =>
    ({
      12: 0x8c44dd24,
      13: 0x0e217338,
      17: 0x3c020897,
      18: 0x24426738,
      26: 0x3c020895,
      27: 0x244274d0,
    })[k] ?? w,
);

test("the sharpness level function is found by its code, on EU and FUC alike", () => {
  const segment = { offset: 0, vaddr: 0x08804000, size: 0x400 };
  const eboot = (...copies: [number, number[]][]) => {
    const buf = Buffer.alloc(segment.size);
    for (const [at, words] of copies)
      words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
    return buf;
  };
  assert.equal(findSharpnessLevel(eboot([0x100, LEVEL_EU]), segment), 0x08804100);
  assert.equal(findSharpnessLevel(eboot([0x40, LEVEL_FUC]), segment), 0x08804040);
  assert.equal(
    findSharpnessLevel(eboot([0x40, LEVEL_EU], [0x200, LEVEL_FUC]), segment),
    null,
    "two",
  );
  // The fields the blade pacts rest on: the weapon's kind, melee's 5, its ID.
  for (const [k, w] of [
    [4, 0x908304e8],
    [5, 0x24020006],
    [20, 0x962304ec],
  ] as const) {
    const changed = LEVEL_EU.map((x, j) => (j === k ? w : x));
    assert.equal(findSharpnessLevel(eboot([0x100, changed]), segment), null, `word ${k}`);
  }
});

test("dull blade only where the best colour is a fair share of the bar; none on an all-red one", () => {
  const sliver = quest();
  sliver.cpu.setU8(HUNTER + 0x4e9, 5);
  sliver.cpu.setU16(HUNTER + 0x60c, 260); // white is 250 to 260: a sliver
  const seen = new Set<string>();
  for (let n = 1; n < 300; n++) {
    for (const o of next(sliver, n)) {
      assert.doesNotMatch(o.penalty, /^Dull blade/);
      if (/^Brittle blade/.test(o.penalty)) seen.add(o.penalty);
    }
  }
  assert.equal(seen.size, 1, "Brittle still is");
  const red = quest();
  red.cpu.setU8(HUNTER + 0x4e9, 5);
  red.cpu.setU16(HUNTER + 0x60c, 40); // all red
  for (let n = 1; n < 300; n++) {
    for (const o of next(red, n)) assert.doesNotMatch(o.penalty, BLADE);
  }
});

test("a blade pact the hunter can't be read for at its seal holds, and takes once it can be", () => {
  const brittleZenny = (o: { penalty: string; reward: string }) =>
    /^Brittle blade/.test(o.penalty) && /^Zenny/.test(o.reward);
  const q = bladeQuestOffering(brittleZenny);
  const list = offers(q.frame());
  list.forEach((o, k) => {
    if (k > 0) q.press(B.right);
    if (brittleZenny(o)) q.press(B.cross);
  });
  q.cpu.setU32(HUD + 0x530, 0); // the HUD's hunter, gone for the seal
  seal(q);
  q.frame();
  q.cpu.setU32(HUD + 0x530, HUNTER);
  q.frame(); // the first frame it can be read
  assert.ok(q.cpu.u32(QUEST + 0x14) > 900, "its zenny");
  q.cpu.setU16(HUNTER + 0x10f2, 290);
  q.frame();
  assert.equal(sharpness(q)[0], 280, "and double wear");
});

test("with nothing of the quest's, no item comes, never another quest's own", () => {
  const pool: PactPool = [
    [
      [
        { id: 202, type: 0xff, amount: 10, name: "Iron Ore" },
        { id: 210, type: 0xff, amount: 3, name: "Kirin Hide" },
      ],
      [
        { id: 203, type: 0xff, amount: 5, name: "Machalite Ore" },
        { id: 211, type: 0xff, amount: 2, name: "Kirin Horn" },
      ],
      [{ id: 212, type: 0xff, amount: 1, name: "Kirin Azure Horn" }],
      [],
    ],
    [[], [], [], []],
    [[], [], [], []],
  ];
  const q = quest(pool, [LARGE], ANY_LEVEL, encodeDrops([]));
  for (let n = 1; n < 300; n++) {
    for (const o of next(q, n)) assert.doesNotMatch(o.reward, /Ore|Kirin/, "nothing tied");
  }
  // Kirin's own hunt gets its parts.
  const kirin = quest(
    pool,
    [LARGE],
    ANY_LEVEL,
    encodeDrops([210, 211, 212].map((itemId) => ({ band: "low" as const, emId: LARGE, itemId }))),
  );
  questOfferingIn(kirin, reward(/^Kirin Azure Horn/));
});

test("names that share words are packed, and read the same on the cards", () => {
  const names = ["Helm", "Mail", "Vambraces", "Tasset", "Greaves"].flatMap((part) =>
    ["Rathalos Soul", "Rathian Heart", "Golden Moon"].map((set) => `${set} ${part}`),
  );
  const { packed, dictionary } = packNames(names);
  const bytes = (list: string[]) => list.reduce((n, name) => n + name.length + 1, 0);
  assert.ok(bytes([...packed, ...dictionary]) < bytes(names) * 0.7);
  const pieces = names.map((name, k) => ({ ...POOL[0]![3]![0]!, id: 40 + k, name }));
  const q = quest([[[], [], [], pieces], POOL[1]!, POOL[2]!]);
  q.perks(PERK.armory);
  const seen = new Set<string>();
  for (let n = 1; n <= 300; n++) {
    for (const o of next(q, n)) if (!/^(Zenny|Quest)|z$/.test(o.reward)) seen.add(o.reward);
  }
  assert.deepEqual([...seen].sort(), [...names].sort());
});

test("the pool keeps every tied item, and stays within its u16 offsets", () => {
  // The widest a seed can make it: every named item tied at every rank,
  // priced to fit a grade, and 12 pieces of every rarity.
  const ids = Array.from({ length: 1116 }, (_, k) => k + 1);
  const values = new Map(ids.map((id) => [id, { price: 4800, carry: 99 }]));
  const tied = tiedItems(
    (["low", "high", "g"] as const).flatMap((band) => ids.map((itemId) => ({ band, itemId }))),
  );
  const equipment = Array.from({ length: 11 }, (_, rarity) =>
    Array.from({ length: 12 }, (_, k) => ({
      type: 5,
      id: 1000 + rarity * 12 + k,
      name: `Piece ${rarity} ${k} of a long name`.slice(0, 28),
      rarity,
    })),
  ).flat();
  const pool = pactPool(values, equipment, new Rng("cap"), new Map(), tied);
  const grade = pool[1]![0]!;
  assert.ok(grade.length > 200, `${grade.length} tied items, none sampled out`);
  assert.equal(new Set(grade.map((e) => e.id)).size, grade.length, "each item once");
  const bytes = encodePactPool(pool);
  assert.ok(bytes.length < 0x10000, `${bytes.length} bytes`);
  // Past its u16 offsets it says so, rather than writing a bad pool.
  const huge = Array.from({ length: 3000 }, (_, k) => ({
    id: k + 1,
    type: 0xff,
    amount: 1,
    name: createHash("sha256").update(`${k}`).digest("base64").slice(0, 28), // nothing to share
  }));
  assert.throws(() => encodePactPool([[huge, [], [], []]]), /64 KB/);
  // Nor more pieces for a rank than the blob can mark as owned.
  const pieces = huge.slice(0, RANK_PIECES + 1).map((e) => ({ ...e, type: 5 }));
  assert.throws(() => encodePactPool([[[], [], [], pieces]]), /past its 256/);
});

/** The pact's Guild perks (whetstone's rf.h, RF_PACT_*): bit k of rf_pact_perks(). */
const PERK = {
  head: 1 << 0,
  lucky: 1 << 1,
  clover: 1 << 2,
  wind: 1 << 3,
  fate: 1 << 4,
  haul: 1 << 5,
  pockets: 1 << 6,
  armory: 1 << 7,
  due: 1 << 8,
  look: 1 << 9,
  gambler: 1 << 10,
  terms: 1 << 11,
} as const;
/** The save's Whetstone data (rf.h's RF_SAVE_DATA), its pact milestones and the Guild Points. */
const MARKS = SAVE + 0x666e0 + 0x7fc;
const JACKPOTS_KEPT = MARKS + 2;
const GUILD_POINTS = SAVE + 0x696ec;
const SOUND_REFUSED = 21;

/** A quest whose hunter owns the perks in `mask`, from its next quest. */
function perked(mask: number, pool: PactPool = POOL) {
  const q = quest(pool);
  q.perks(mask);
  return q;
}

/** As `questOfferingIn`, its clocks from 90000 + `from`, after an earlier quest's. */
function offeringFrom(
  q: Quest,
  wanted: (o: { penalty: string; reward: string }) => boolean,
  from: number,
) {
  for (let n = from; n < from + 3000; n++) {
    if (next(q, n).some(wanted)) return n;
  }
  throw new Error("no offer matched");
}

/** The marks a kept pact adds: its weight, a jackpot 6. */
const marksOf = (o: { penalty: string }) => (JACKPOT.test(o.penalty) ? 6 : weightOf(o));

test("Hunter's Pact, the island's head: a quarter more zenny", () => {
  const { q } = questOffering(reward(/^Zenny/), 1, "hunt", perked(PERK.head));
  const list = take(q, reward(/^Zenny/));
  const zenny = list.find(reward(/^Zenny/))!;
  assert.equal(amount(zenny), [750, 1500, 3000][weightOf(zenny) - 1]);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + amount(zenny));
  const glassy = questOffering(glass, 1, "hunt", perked(PERK.head | PERK.fate)).q;
  assert.equal(offers(glassy.frame()).find(glass)!.reward, "Dragonite Ore x10 +37500z");
});

test("Fate's Favour: a jackpot in every hunt's window; Lucky Star one in 8, Four-Leaf one in 6", () => {
  const fate = perked(PERK.fate);
  for (let n = 1; n < 200; n++) assert.ok(jackpot(next(fate, n)[2]!), "the last pact");
  for (let n = 1; n < 100; n++)
    assert.ok(!next(fate, 1000 + n, 1, "delivery").some(jackpot), "a hunt's only");
  // About 125 and 167 windows of 1000 (100 without either), within 3.5 standard deviations.
  for (const [mask, low, high] of [
    [PERK.lucky, 88, 162],
    [PERK.lucky | PERK.clover, 125, 209],
  ] as const) {
    const q = perked(mask);
    let windows = 0;
    for (let n = 1; n <= 1000; n++) if (next(q, n).some(jackpot)) windows++;
    assert.ok(windows > low && windows < high, `${windows} of 1000`);
  }
});

test("Second Wind: the jackpot outlasts the first faint, but not its speed bonus; a second faint loses it", () => {
  const { q, time } = questOffering(glass, 1, "hunt", perked(PERK.wind | PERK.fate));
  take(q, glass);
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000, "the first faint keeps it");
  q.cpu.setU8(QUEST, 1); // completed with time to spare
  q.frame();
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000, "no speed bonus");
  q.complete();
  assert.deepEqual([q.cpu.u16(REWARD_BOX), q.cpu.u16(REWARD_BOX + 2)], [204, 10]);

  const again = perked(PERK.wind | PERK.fate);
  offeringFrom(again, glass, time - 90000 + 1);
  take(again, glass);
  again.cpu.setU16(HUNTER + 0x2e4, 0);
  again.frame();
  again.cpu.setU16(HUNTER + 0x2e4, 1); // up again
  again.frame();
  again.cpu.setU16(HUNTER + 0x2e4, 0);
  again.frame();
  assert.equal(again.cpu.u32(QUEST + 0x14), 900, "the second faint loses it");
});

test("Heavy Haul: an item pact and a jackpot give one more", () => {
  const q = perked(PERK.haul);
  const seen = new Set<string>();
  for (let n = 1; n < 300; n++) {
    for (const o of next(q, n)) {
      const name = o.penalty.split(/[: ]/)[0]!;
      if (jackpot(o)) {
        const was = JACKPOT_REWARDS[name]!.match(/x(\d+)/)![1]!;
        assert.equal(o.reward, JACKPOT_REWARDS[name]!.replace(`x${was}`, `x${Number(was) + 1}`));
      } else if (/ x\d+$/.test(o.reward)) {
        assert.match(o.reward, /^(Iron Ore x(11|21)|Machalite Ore x(6|11)|Dragonite Ore x3)$/);
        seen.add(o.reward);
      }
    }
  }
  assert.equal(seen.size, 5);
  const glassy = questOffering(glass, 1, "hunt", perked(PERK.haul | PERK.fate)).q;
  assert.equal(offers(glassy.frame()).find(glass)!.reward, "Dragonite Ore x11 +30000z");
  // It's paid as shown.
  const ore = reward(/^Iron Ore x11$/);
  const n = offeringFrom(q, ore, 1000);
  take(q, ore);
  q.complete();
  const slot = [...Array(32).keys()].find((k) => q.cpu.u16(REWARD_BOX + k * 4) === 202);
  assert.equal(q.cpu.u16(REWARD_BOX + slot! * 4 + 2), 11, `quest ${n}`);
});

test("Deep Pockets: quest rewards one more draw, where they all fit", () => {
  const q = perked(PERK.pockets);
  const seen = new Set<number>();
  for (let n = 1; n < 300; n++) {
    for (const o of next(q, n).filter(reward(/^Quest rewards/))) {
      assert.equal(amount(o), weightOf(o) + 1);
      seen.add(amount(o));
    }
  }
  assert.deepEqual([...seen].sort(), [2, 3, 4]);
  const draws = reward(/^Quest rewards/);
  const n = offeringFrom(q, draws, 1000);
  const more = take(q, draws).find(draws)!;
  assert.equal(q.cpu.u8(TABLES + 3), 3 + amount(more), `quest ${n}`);
});

test("Armory: pieces come up more often; Master's Due leaves their odds alone", () => {
  /** How many of 1500 windows' light, medium and hard pacts pay the piece. */
  const pieces = (mask: number) => {
    const q = perked(mask);
    const seen = [0, 0, 0];
    for (let n = 1; n <= 1500; n++) {
      for (const o of next(q, n).filter(reward(/^Bone Kris$/))) seen[weightOf(o) - 1]!++;
    }
    return seen as [number, number, number];
  };
  const plain = pieces(0);
  const armory = pieces(PERK.armory);
  const due = pieces(PERK.due);
  const all = JSON.stringify({ plain, armory, due });
  assert.ok(armory[1] > plain[1] * 1.5 && armory[2] > plain[2], all);
  assert.ok(armory[0] < armory[1] && armory[1] < armory[2], all);
  assert.ok(due[0] < due[1] && due[1] * 2 < due[2], all);
  assert.ok(Math.abs(due[2] - plain[2]) < plain[2] / 4, all);
});

test("Master's Due: every pact pays a grade up, and a hard one twice over", () => {
  const q = perked(PERK.due);
  const seen = new Set<string>();
  for (let n = 1; n < 400; n++) {
    for (const o of next(q, n)) {
      if (jackpot(o)) continue;
      const w = weightOf(o);
      seen.add(`${w} ${o.reward.replace(/\d+z$/, "")}`);
      // The easy grade only as twice as many, where the middle one's is offered already.
      if (/^Iron Ore/.test(o.reward)) assert.equal(`${w} ${o.reward}`, "1 Iron Ore x20");
      if (/^Machalite/.test(o.reward)) assert.equal(amount(o), [5, 10, 20][w - 1]);
      if (/^Dragonite/.test(o.reward))
        assert.equal(o.reward, w === 3 ? "Dragonite Ore x4" : "Dragonite Ore x2");
      if (/^Zenny/.test(o.reward)) assert.equal(amount(o), [1200, 2400, 4800][w - 1]);
      if (/^Quest rewards/.test(o.reward)) assert.equal(amount(o), Math.min(w + 1, 3));
    }
  }
  for (const s of ["1 Machalite Ore x5", "2 Dragonite Ore x2", "3 Dragonite Ore x4", "3 Zenny +"]) {
    assert.ok(seen.has(s), `${s} in ${[...seen].join(", ")}`);
  }
});

test("Second Look: □ draws a card again, once a quest", () => {
  for (const [mask, times] of [[PERK.look, 1]] as const) {
    const q = perked(mask);
    next(q, 1);
    q.press(B.cross); // the first card taken
    let lines = q.frame();
    assert.ok(
      lines.some((l) => l.includes(`Redraw ${times}`)),
      lines.at(-1),
    );
    for (let k = 0; k < times; k++) {
      const before = offers(q.frame());
      q.frame(B.square);
      assert.notEqual(q.sounds().at(-1), SOUND_REFUSED);
      const after = offers(q.frame());
      assert.notEqual(after[0]!.penalty, before[0]!.penalty, "another penalty");
      assert.ok(!after[0]!.taken, "and untaken");
      assert.deepEqual(after.slice(1), before.slice(1), "the others as they were");
      const groups = after.map((o) => o.penalty.replace(/ [+\d%].*|:.*/, ""));
      assert.equal(new Set(groups).size, 3, groups.join(", "));
    }
    lines = q.frame();
    assert.ok(!lines.some((l) => l.includes("Redraw")), "none left");
    const before = offers(lines);
    q.frame(B.square);
    assert.deepEqual(offers(q.frame()), before);
    // From the foot, nothing; and the next quest has them again.
    next(q, 2);
    q.press(B.up);
    assert.ok(!q.frame().some((l) => l.includes("Redraw")));
    assert.ok(next(q, 3) && q.frame().some((l) => l.includes(`Redraw ${times}`)));
  }
  const none = quest();
  const before = offers(none.frame());
  none.frame(B.square);
  assert.deepEqual(offers(none.frame()), before, "without the perk, □ does nothing");
});

test("Second Look on a gunner's gathering quest: the same penalty with another reward, or the spare one", () => {
  const q = perked(PERK.look);
  let changed = 0;
  for (let n = 1; n < 100; n++) {
    q.setUpQuest(90000 + n, 1, "delivery");
    // Its reward table gives the pool's three ores, so each card has an item it could pay.
    q.cpu.setU32(HEADER + 0x0c, 0x680);
    q.cpu.load(HEADER + 0x680, [0x0003_8000, 0x6a0, 0x0000_ffff]);
    // A pouch copy that isn't the save's: Dry isn't offered, so only three penalties fit.
    q.cpu.load(HUNTER_POUCH, [0x0001_0001]);
    const ores = [0, 1, 2].flatMap((g) => [33, POOL[0]![g]![0]!.id, 1]);
    [...ores, 0xffff].forEach((v, k) => q.cpu.setU16(HEADER + 0x6a0 + k * 2, v));
    q.settle();
    q.press(B.cross); // taken
    const before = offers(q.frame());
    q.frame(B.square);
    const refused = q.sounds().includes(SOUND_REFUSED);
    const lines = q.frame();
    const after = offers(lines);
    if (refused) {
      // No other reward for it either: the card stays, and so does the redraw.
      assert.deepEqual(after, before);
      assert.ok(lines.some((l) => l.includes("Redraw 1")));
      continue;
    }
    changed++;
    // Such a quest has a fourth penalty to draw: the one the other cards don't show.
    if (after[0]!.penalty !== before[0]!.penalty) {
      assert.ok(!before.some((o) => o.penalty === after[0]!.penalty), "a penalty not shown");
      assert.ok(!after[0]!.taken, "untaken");
      assert.deepEqual(after.slice(1), before.slice(1), "the others as they were");
      continue;
    }
    assert.notEqual(after[0]!.reward, before[0]!.reward);
    assert.ok(!after[0]!.taken, "untaken");
    assert.deepEqual(after.slice(1), before.slice(1), "the others as they were");
  }
  assert.ok(changed > 50, `${changed} changed`);
});

test("Gambler's Eye: a card drawn again can be a jackpot", () => {
  // Fate's odds: every hunt's redrawn jackpot is another jackpot.
  const q = perked(PERK.fate | PERK.look | PERK.gambler);
  for (let n = 1; n < 30; n++) {
    const before = next(q, n);
    q.press(B.left); // the last card, the jackpot
    q.frame(B.square);
    const after = offers(q.frame());
    assert.ok(jackpot(after[2]!), after[2]!.penalty);
    assert.notEqual(after[2]!.penalty, before[2]!.penalty);
  }
  const plain = perked(PERK.fate | PERK.look);
  for (let n = 1; n < 30; n++) {
    next(plain, n);
    plain.press(B.left);
    plain.frame(B.square);
    assert.ok(!jackpot(offers(plain.frame())[2]!), "without it, a pact like any other");
  }
});

/** Low Rank's tied test pool: a Training School coin among its light items, its ticket in the hardest, and a piece. */
const TRAINING_POOL: PactPool = [
  [
    [...TIED_POOL[0]![0]!, { id: 884, type: 0xff, amount: 3, name: "Kut-Ku Coin" }],
    TIED_POOL[0]![1]!,
    [...TIED_POOL[0]![2]!, { id: 925, type: 0xff, amount: 1, name: "Blackbelt Ticket" }],
    [{ id: 40, type: 5, amount: 1, name: "Bone Kris" }],
  ],
  [[], [], [], []],
  [[], [], [], []],
];
const BLACKBELT_TICKET = 925;

/** A quest with the training pool, a Tigrex hunt, Blackbelt Ticket a token, and the pact perks in `mask`. */
function trainingQuest(mask: number) {
  const q = quest(
    TRAINING_POOL,
    [LARGE],
    ANY_LEVEL,
    encodeDrops(TIGREX_DROPS),
    LEVEL_FN,
    800,
    FREE_SLOT_FN,
    EXTERNS,
    null,
    null,
    pactObjects(),
    [BLACKBELT_TICKET],
  );
  q.perks(mask);
  return q;
}

/**
 * The test hunt, a Training School quest (`id`) or not (0), whose reward
 * table gives Kut-Ku Coins and Blackbelt Tickets; with `ticket` false, coins alone.
 */
function training(q: Quest, n: number, id = 21001, ticket = true) {
  q.setUpQuest(90000 + n);
  q.cpu.setU16(HEADER + 0x64, id);
  q.cpu.setU32(HEADER + 0x0c, 0x680);
  q.cpu.load(HEADER + 0x680, [0x0003_8000, 0x6a0, 0x0000_ffff]);
  // { chance, item, amount }: 55 Kut-Ku Coin ×1, 20 Blackbelt Ticket ×1, then the end.
  q.cpu.load(
    HEADER + 0x6a0,
    ticket ? [0x0374_0037, 0x0014_0001, 0x0001_039d, 0x0000_ffff] : [0x0374_0037, 0xffff_0001],
  );
  q.settle();
  return offers(q.frame());
}

/** Each jackpot's reward on the training quest (900z): its share of that alone, and Blackbelt Tickets. */
const TRAINING_JACKPOTS: Record<string, string> = {
  Glass: "Blackbelt Ticket x5 +9000z",
  Exhausted: "Blackbelt Ticket x3 +4500z",
  Bleeding: "Blackbelt Ticket x4 +6300z",
  Capture: "Blackbelt Ticket x3 +5400z",
};

test("a training quest's pacts pay its own zenny and rewards, no pieces or monster parts", () => {
  const q = trainingQuest(PERK.armory);
  const seen = new Set<string>();
  // Each quest's clock fuller than the last's, so each is a new quest.
  let n = 0;
  for (const id of [20001, 21001, 22999]) {
    for (let k = 1; k < 300; k++) {
      const list = training(q, ++n, id);
      assert.equal(list.length, 3);
      for (const o of list) {
        assert.doesNotMatch(o.reward, /Tigrex|Ore|Bone Kris/, "only what the training gives");
        if (jackpot(o)) continue;
        assert.doesNotMatch(o.reward, /Ticket/, "a ticket is a jackpot's");
        seen.add(o.reward.replace(/\d+/g, "N"));
        // Half, all or twice its 900z, without the rank's floor (600, 1200, 2400).
        if (/^Zenny/.test(o.reward)) assert.equal(amount(o), [450, 900, 1800][weightOf(o) - 1]);
      }
    }
  }
  assert.ok(seen.has("Kut-Ku Coin xN"), [...seen].join(", "));
  assert.ok([...seen].some((r) => /^Zenny/.test(r)));
  assert.ok(
    [...seen].some((r) => /^Quest rewards/.test(r)),
    [...seen].join(", "),
  );

  // The same hunt off the Training School: its monster's parts and pieces, never a ticket.
  const rewards = new Set<string>();
  for (const id of [0, 19999, 23000]) {
    for (let k = 1; k < 300; k++) for (const o of training(q, ++n, id)) rewards.add(o.reward);
  }
  assert.ok(
    [...rewards].some((r) => /^Tigrex/.test(r)),
    [...rewards].join(", "),
  );
  assert.ok(rewards.has("Bone Kris"));
  assert.ok(![...rewards].some((r) => /Ticket/.test(r)), [...rewards].join(", "));
});

test("a training quest's jackpots pay its tickets and its own zenny; Lost pouch isn't one", () => {
  const q = trainingQuest(PERK.fate | PERK.look | PERK.gambler);
  const seen = new Set<string>();
  let n = 0;
  let redrawn = 0;
  for (let k = 1; k < 300; k++) {
    const list = training(q, ++n);
    const jack = list[2]!;
    assert.ok(jackpot(jack), "Fate's Favour: every window");
    const name = jack.penalty.split(/[: ]/)[0]!;
    seen.add(name);
    assert.equal(jack.reward, TRAINING_JACKPOTS[name]);
    for (const o of list) assert.doesNotMatch(o.penalty, /^(Lost pouch|Dry|Light pack)/);
    // Gambler's Eye: the jackpot drawn again is another (where one fits the other cards), paying a ticket too.
    q.press(B.left);
    q.frame(B.square);
    const again = offers(q.frame())[2]!;
    if (!jackpot(again)) continue;
    redrawn++;
    assert.match(again.reward, /^Blackbelt Ticket x\d \+\d+z$/);
  }
  assert.ok(redrawn > 200, `${redrawn} of 299`);
  assert.deepEqual([...seen].sort(), ["Bleeding", "Capture", "Exhausted", "Glass"]);

  // A training quest that gives no ticket: the jackpot pays zenny alone, never a coin.
  for (let k = 1; k < 100; k++) {
    const jack = training(q, ++n, 21001, false)[2]!;
    assert.ok(jackpot(jack));
    assert.match(jack.reward, /^Zenny \+\d+z$/);
  }
  // Off the Training School, the same pouch can lose itself.
  let lost = 0;
  for (let k = 1; k < 300; k++) if (training(q, ++n, 0).some(penalty(/^Lost pouch/))) lost++;
  assert.ok(lost > 0);
});

test("Your Terms: R turns a card's reward to another it could pay; never a jackpot's", () => {
  const q = perked(PERK.terms | PERK.lucky);
  let changed = 0;
  let jackpots = 0;
  for (let n = 1; n < 200; n++) {
    const list = next(q, n);
    const k = n % 3;
    for (let m = 0; m < k; m++) q.press(B.right);
    const lines = q.frame();
    q.frame(B.r);
    const refused = q.sounds().includes(SOUND_REFUSED);
    const after = offers(q.frame());
    assert.equal(after[k]!.penalty, list[k]!.penalty);
    if (jackpot(list[k]!)) {
      jackpots++;
      assert.ok(refused);
      assert.ok(!lines.some((l) => l.includes("Terms")), "no hint on a jackpot");
      continue;
    }
    assert.ok(lines.some((l) => l.includes("Terms")));
    if (refused) {
      assert.deepEqual(after, offers(lines));
      continue;
    }
    changed++;
    const kind = (o: { reward: string }) =>
      o.reward.replace(/[ +x]*\d+z?$/, "").replace(/Ore$/, "");
    assert.notEqual(after[k]!.reward, list[k]!.reward);
    const rewards = after.map((o) => o.reward.split(/ x| \+/)[0]);
    assert.equal(new Set(rewards).size, 3, `${rewards.join(", ")} (${kind(after[k]!)})`);
  }
  assert.ok(changed > 150 && jackpots > 0, `${changed} changed, ${jackpots} jackpots`);
});

test("Your Terms turns an item to the other one where zenny and quest rewards are taken", () => {
  const ore = (id: number, name: string) => ({ id, type: 0xff, amount: 2, name });
  const two = [ore(202, "Iron Ore"), ore(203, "Machalite Ore")];
  const q = perked(PERK.terms, [[two, two, two, []], POOL[1]!, POOL[2]!]);
  let items = 0;
  for (let n = 1; n < 600; n++) {
    const list = next(q, n);
    if (
      !/ Ore/.test(list[0]!.reward) ||
      !list.some(reward(/^Zenny/)) ||
      !list.some(reward(/^Quest/))
    )
      continue;
    items++;
    q.press(B.r);
    const [turned] = offers(q.frame());
    assert.match(turned!.reward, / Ore x2$/);
    assert.notEqual(turned!.reward, list[0]!.reward);
  }
  assert.ok(items > 20, `${items} windows`);
});

test("Master's Due doubles an item only as far as the recipes' share, never below its own amount", () => {
  const ore = { id: 203, type: 0xff, amount: 5, name: "Machalite Ore" };
  for (const [most, shown] of [
    [0, 20],
    [12, 12],
    [5, 5],
    [4, 5],
  ] as const) {
    const q = perked(PERK.due, [[[], [{ ...ore, most }], [], []], POOL[1]!, POOL[2]!]);
    const seen = new Set<string>();
    for (let n = 1; n < 200; n++) {
      for (const o of next(q, n).filter(reward(/^Machalite/))) {
        if (!jackpot(o) && weightOf(o) === 3) seen.add(o.reward);
      }
    }
    assert.deepEqual([...seen], [`Machalite Ore x${shown}`]);
  }
});

test("a completed quest counts its pacts: marks by weight, a kept jackpot 6 and one more kept", () => {
  const q = quest();
  const list = take(q, () => true);
  assert.equal(q.cpu.u16(MARKS), 0, "nothing until it's completed");
  q.complete();
  const marks = list.reduce((sum, o) => sum + marksOf(o), 0);
  assert.equal(q.cpu.u16(MARKS), marks);
  q.complete();
  assert.equal(q.cpu.u16(MARKS), marks, "once");

  let n = offeringFrom(q, glass, 1000);
  take(q, glass);
  q.complete();
  const kept = list.filter(jackpot).length + 1;
  assert.equal(q.cpu.u16(MARKS), marks + 6);
  assert.equal(q.cpu.u16(JACKPOTS_KEPT), kept);

  // A lost jackpot counts for nothing; a quest without a pact, nothing.
  n = offeringFrom(q, glass, n + 1);
  take(q, glass);
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  q.complete();
  next(q, n + 1);
  seal(q);
  closeWindow(q);
  q.complete();
  assert.deepEqual([q.cpu.u16(MARKS), q.cpu.u16(JACKPOTS_KEPT)], [marks + 6, kept]);
});

test("a test disc starts with marks, jackpots and Guild Points for every pact perk", () => {
  const plain = quest();
  assert.deepEqual(
    [plain.cpu.u16(MARKS), plain.cpu.u16(JACKPOTS_KEPT), plain.cpu.u32(GUILD_POINTS)],
    [0, 0, 0],
  );
  const q = quest(POOL, [LARGE], ANY_LEVEL, DEFAULT_DROPS, LEVEL_FN, 800, FREE_SLOT_FN, {
    ...EXTERNS,
    rf_pact_test: 2,
  });
  assert.deepEqual(
    [q.cpu.u16(MARKS), q.cpu.u16(JACKPOTS_KEPT), q.cpu.u32(GUILD_POINTS)],
    [600, 10, 1000000],
  );
});

const HUNTED = /^Hunted/;

test("Hunted is only offered where a monster can follow", () => {
  const never = (q: Quest) => {
    for (let n = 1; n < 60; n++) assert.ok(!next(q, n).some(penalty(HUNTED)));
  };
  never(quest());
  const arena = quest();
  arena.roam(2);
  never(arena);
});

test("Hunted keeps a monster on the hunter, and out of Base Camp", () => {
  const q = quest();
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const m = q.monster(0, 3000, 1.5);
  const chunk = EXTERNS.rf_em_chunks + LARGE * 0x1d0;
  q.cpu.setU16(chunk + 0x146, 1800);
  q.cpu.setU16(chunk + 0x148, 900);
  q.cpu.setU16(HUNTER + 0x29a, CAMP);
  q.cpu.setU16(m + 0x29a, CAMP + 1);
  q.cpu.setU16(m + 0x550, 500);
  take(q, penalty(HUNTED));
  q.frame();
  assert.equal(q.cpu.u8(m + 0x503), 0, "the hunter is in camp");
  assert.equal(q.cpu.u16(m + 0x550), 500);

  // Out of camp: it knows, and leaves for them.
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x506, 3);
  q.cpu.setU16(m + 0x504, CAMP + 3);
  q.cpu.setU8(m + 0x298, 1);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b9), 1);
  assert.equal(q.cpu.u16(m + 0x4be), 900);
  assert.equal(q.cpu.u8(m + 0x503), 1);
  assert.equal(q.cpu.u16(m + 0x514), 1800);
  assert.equal(q.cpu.u16(m + 0x550), 0);
  for (const at of [0x504, 0x508, 0x2e0]) assert.equal(q.cpu.u16(m + at), CAMP + 2);
  assert.equal(q.cpu.u16(m + 0x540), 0xffff);
  assert.equal(q.cpu.u8(m + 0x769), 84);

  assert.equal(q.cpu.u8(m + 0x53d), 0xff, "no call to move on while it's after them");

  // With them: it stays, whatever call to move on the game made (Bulldrome out of its areas, limping).
  q.cpu.setU16(m + 0x29a, CAMP + 2);
  q.cpu.setU8(m + 0x544, 1);
  q.cpu.setU8(m + 0x545, 1);
  q.cpu.setU8(m + 0x53d, 0x80);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 900);
  assert.deepEqual([q.cpu.u8(m + 0x544), q.cpu.u8(m + 0x545), q.cpu.u8(m + 0x53d)], [0, 0, 0xff]);

  // Between areas: still held, until the hunter is in the next.
  q.cpu.setU16(HUNTER + 0x29a, 0xffff);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0xff, "the hunter between areas");
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);

  // Back in camp: the calls are the game's again.
  q.cpu.setU16(HUNTER + 0x29a, CAMP);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0);
  q.cpu.setU8(m + 0x544, 1);
  q.cpu.setU8(m + 0x53d, 0x80);
  q.frame();
  assert.deepEqual(
    [q.cpu.u8(m + 0x544), q.cpu.u8(m + 0x53d)],
    [1, 0x80],
    "a call of the game's own stands",
  );
});

test("Hunted gives a monster's calls to move on back once it's down, or the quest is over", () => {
  const q = quest();
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const down = q.monster(0, 3000, 1.5);
  const other = q.monster(1, 3000, 1.5);
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  for (const m of [down, other]) q.cpu.setU16(m + 0x29a, CAMP + 2);
  take(q, penalty(HUNTED));
  q.frame();
  for (const m of [down, other]) assert.equal(q.cpu.u8(m + 0x53d), 0xff, "after the hunter");

  q.cpu.setU16(down + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u8(down + 0x53d), 0, "down");
  assert.equal(q.cpu.u8(other + 0x53d), 0xff, "the other still after them");

  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(q.cpu.u8(other + 0x53d), 0, "the quest over");
});

const UNSEEN = /^Unseen/;
/** A delivery with a large monster about, on a map to go round it. */
function sneakQuest(q: Quest, n: number) {
  q.setUpQuest(90000 + n, 1, "delivery");
  q.cpu.setU32(HEADER + 0x14, 0x600);
  q.cpu.setU16(HEADER + 0x600, 1);
  q.cpu.setU32(HEADER + 0x60c, 0x640);
  q.cpu.setU16(HEADER + 0x640, LARGE);
  q.cpu.setU16(HEADER + 0x640 + 60, 0xffff);
  q.settle();
  return offers(q.frame());
}

test("Unseen fails the quest once a large monster is engaged with the hunter", () => {
  const q = quest();
  q.roam();
  for (let n = 1; n < 40; n++) assert.ok(!next(q, n).some(penalty(UNSEEN)), "not on a hunt");
  let n = 100;
  let list = sneakQuest(q, n);
  while (!list.some(penalty(UNSEEN))) {
    assert.ok(n < 300, "offered on a delivery");
    list = sneakQuest(q, ++n);
  }
  assert.ok(!list.some(penalty(/^Hunted|^Monsters'|^Capture/)));
  const m = q.monster(0, 3000, 1.5);
  take(q, penalty(UNSEEN));
  const time = q.cpu.u32(QUEST + 0x10);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), time, "unnoticed: the clock as it was");
  q.cpu.setU8(m + 0x503, 1);
  const lines = q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
  assert.ok(lines.some((l) => /You were noticed/.test(l)));
});

const FRENZY_RAGE = HEADER + 0x700;
/** A hunt of the large monster with rage parameters (threshold 1000), offering a Frenzied of `weight`. */
function frenzyQuest(weight: 2 | 3, enraged = false) {
  const q = quest();
  q.cpu.setU32(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x1ac, FRENZY_RAGE);
  const tier = weight === 3 ? /^Frenzied: rage comes at once/ : /^Frenzied: rage comes sooner/;
  questOffering(penalty(tier), weight, "hunt", q);
  q.cpu.setU16(FRENZY_RAGE, 1000); // the quest's header memory, after it was written
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU16(m + 0x570, 1000);
  if (enraged) {
    q.cpu.setU32(m + 0x638, q.cpu.u32(m + 0x638) | 0x20);
    q.cpu.setU16(m + 0x56c, 900);
  }
  take(q, penalty(tier));
  return { q, m };
}

for (const [weight, needs, longer] of [
  [2, 500, 1350],
  [3, 250, 1800],
] as const) {
  test(`Frenzied (weight ${weight}) cuts the rage threshold once and stretches a rage as it starts`, () => {
    const { q, m } = frenzyQuest(weight);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x570), needs);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x570), needs, "cut once");
    q.cpu.setU32(m + 0x638, q.cpu.u32(m + 0x638) | 0x20);
    q.cpu.setU16(m + 0x56c, 900);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x56c), longer);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x56c), longer, "stretched once");
  });
}

test("Frenzied lowers a threshold an elite already cut, never raises it", () => {
  const { q, m } = frenzyQuest(2);
  q.cpu.setU16(m + 0x570, 600);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x570), 500);
  q.cpu.setU16(m + 0x570, 300);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x570), 300);
});

test("Frenzied leaves a rage already under way when first seen, and a dead monster, alone", () => {
  const { q, m } = frenzyQuest(3, true);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x56c), 900);
  const dead = frenzyQuest(3);
  dead.q.cpu.setU16(dead.m + 0x2e4, 0);
  dead.q.cpu.setU16(dead.m + 0x570, 1000);
  dead.q.frame();
  assert.equal(dead.q.cpu.u16(dead.m + 0x570), 1000);
});

test("Frenzied isn't offered where no large monster enrages", () => {
  const q = quest();
  for (let n = 1; n < 300; n++) assert.ok(!next(q, n).some(penalty(/^Frenzied/)));
});

test("Hunted leaves off after a while apart, until the hunter changes area", () => {
  const q = quest();
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x29a, CAMP + 1);
  take(q, penalty(HUNTED));
  for (let k = 0; k < 2700; k++) q.frame(0, false);
  q.cpu.setU16(m + 0x550, 500);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 500, "given up");
  assert.equal(q.cpu.u8(m + 0x53d), 0, "its calls to move on given back");
  q.cpu.setU16(HUNTER + 0x29a, 0xffff);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0, "not held again while the hunter is between areas");
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 500, "still given up in the same area");
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 3);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 0, "after them again");
});

test("Hunted goes after a new monster in a given-up one's slot, even if it shows up between areas", () => {
  const q = quest();
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x29a, CAMP + 1);
  take(q, penalty(HUNTED));
  for (let k = 0; k <= 2700; k++) q.frame(0, false);
  // Slain, and another comes into its slot while the hunter is between areas.
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 0xffff);
  q.cpu.setU16(m + 0x2e4, 3000);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x550, 500);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 0, "after them, not given up");
  assert.equal(q.cpu.u8(m + 0x53d), 0xff);
});

test("Hunted gives a captured monster's calls to move on back", () => {
  const RF_QUEST = 0x08a62c7c;
  const SPAWN_RECORD = 0x0886dd3c;
  const RECORD = 0x09f80000;
  // The capture code's externs, as monster-hp.c finds them.
  const capture = { rf_quest: RF_QUEST, rf_spawn_record: SPAWN_RECORD };
  const externs = { ...EXTERNS, ...capture };
  const q = quest(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    externs,
  );
  q.cpu.setU32(RF_QUEST, QUEST);
  q.cpu.native.set(SPAWN_RECORD, () => RECORD);
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x29a, CAMP + 2);
  take(q, penalty(HUNTED));
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0xff, "after the hunter");
  q.cpu.setU16(RECORD + 0x2e, 8); // captured: it keeps its health
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0, "captured");
});

test("Unseen waits for the sealing to end before it fails the quest", () => {
  const q = quest();
  q.roam();
  let n = 100;
  while (!sneakQuest(q, n).some(penalty(UNSEEN))) assert.ok(++n < 300);
  const m = q.monster(0, 3000, 1.5);
  const list = offers(q.frame());
  list.forEach((o, k) => {
    if (k > 0) q.press(B.right);
    if (UNSEEN.test(o.penalty)) q.press(B.cross);
  });
  q.cpu.setU8(m + 0x503, 1);
  const time = q.cpu.u32(QUEST + 0x10);
  seal(q);
  assert.equal(q.cpu.u32(QUEST + 0x10), time, "sealing: the clock held, the pact not yet broken");
  assert.ok(!q.frame().some((l) => /You were noticed/.test(l)));
  // Once the cards are gone it breaks, and the clock stays run down.
  for (let k = 0; k < 100; k++) q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
});

const BREAK = /^Break/;
/** A hunt of one monster whose head (part 6) breaks on its second flinch, 300 damage each. */
function breakQuest(q: Quest, n: number, hp: number) {
  q.setUpQuest(90000 + n);
  // The quest object's goals: a hunt of one, which alone completes it.
  for (const at of [0x728, 0x738]) q.cpu.load(QUEST + at, [0x11, LARGE | (1 << 16), 0, 0]);
  q.cpu.setU8(QUEST + 0x67c, 1);
  q.cpu.setU8(QUEST + 0x5c2 + LARGE, 0);
  const m = q.monster(0, hp, 1.5);
  q.cpu.setU16(m + 0x580 + 6 * 8, 300);
  q.settle();
  return { m, list: offers(q.frame()) };
}

function breaking(hp: number) {
  setPartBreaks([{ emId: LARGE, bit: 1, flinches: 2, all: false, parts: [6], name: "head" }]);
  const q = quest();
  setPartBreaks([]);
  let n = 1;
  let at = breakQuest(q, n, hp);
  while (!at.list.some(penalty(BREAK))) {
    assert.ok(++n < 300, "offered");
    at = breakQuest(q, n, hp);
  }
  return { q, ...at };
}

test("Break adds the part as a goal and takes health off, and the part broken keeps the quest", () => {
  const { q, m, list } = breaking(3000);
  assert.equal(list.find(penalty(BREAK))!.penalty, "Break head or fail, -25% HP");
  take(q, penalty(BREAK));
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x730), 0x4014);
  assert.equal(q.cpu.u32(QUEST + 0x734), LARGE | (1 << 16));
  assert.equal(q.cpu.u32(QUEST + 0x740), 0x4014);
  assert.equal(q.cpu.u8(QUEST + 0x67c), 2);
  assert.equal(q.cpu.u16(m + 0x41e), 2250);
  assert.equal(q.cpu.u16(m + 0x2e4), 2250);
  const time = q.cpu.u32(QUEST + 0x10);
  q.cpu.setU8(QUEST + 0x5c2 + LARGE, 2);
  q.cpu.setU16(m + 0x2e4, 0);
  for (let k = 0; k < 60; k++) q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), time);
});

test("Break fails the quest when its monster falls with the part whole", () => {
  const { q, m } = breaking(3000);
  take(q, penalty(BREAK));
  q.frame();
  const time = q.cpu.u32(QUEST + 0x10);
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), time, "a moment's grace");
  let lines: string[] = [];
  for (let k = 0; k < 30; k++) lines = q.frame();
  assert.ok(
    lines.some((l) => /fell unbroken/.test(l)),
    "said while the HUD is up",
  );
  assert.equal(q.cpu.u32(QUEST + 0x10), time);
  for (let k = 0; k < 70; k++) q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
});

test("Break takes only the health its part can spare, and isn't offered without room", () => {
  const { q, m } = breaking(1300);
  take(q, penalty(BREAK));
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 1209, "7%: the part's 600 stays within half");
  setPartBreaks([{ emId: LARGE, bit: 1, flinches: 2, all: false, parts: [6], name: "head" }]);
  const small = quest();
  setPartBreaks([]);
  for (let n = 1; n < 100; n++) assert.ok(!breakQuest(small, n, 1199).list.some(penalty(BREAK)));
});

/** The gathered item. */
const FIND = 300;
/** A gathering point: its gathers left. */
type Point = { left: number };
const HAND = (left: number): Point => ({ left });
/** The points' list in the file (area 1 of map 11), each giving FIND. */
const POINTS_AT = 0x400;

/** A delivery on map 11, its area 1 holding `points`. */
function gatheringQuest(q: Quest, n: number, points: Point[]) {
  q.setUpQuest(90000 + n, 1, "delivery");
  q.cpu.setU8(HEADER + 0x68, 11);
  q.cpu.setU32(HEADER + 0x1c, 0x200);
  q.cpu.setU32(HEADER + 0x24, 0x380);
  q.cpu.setU32(HEADER + 0x204, POINTS_AT);
  points.forEach((p, k) => {
    q.cpu.setU16(HEADER + POINTS_AT + k * 24 + 0x12, p.left);
  });
  q.cpu.setU32(HEADER + POINTS_AT + points.length * 24, 0xbf800000);
  q.cpu.load(HEADER + 0x380, [0x390]);
  q.cpu.load(HEADER + 0x390, [(FIND << 16) | 100, 0xffff]);
  q.settle();
  return offers(q.frame());
}
const left = (q: Quest, k: number) => q.cpu.u16(HEADER + POINTS_AT + k * 24 + 0x12);
const gather = (q: Quest, k: number) =>
  q.cpu.setU16(HEADER + POINTS_AT + k * 24 + 0x12, left(q, k) - 1);
/** Six points of 10 by hand: 60 gathers, a quota of 15. */
const SIX = Array.from({ length: 6 }, () => HAND(10));

/** A gathering quest offering `wanted`, on `points`; its offers. */
function gatheringOffering(
  wanted: (o: { penalty: string; reward: string }) => boolean,
  points = SIX,
) {
  const q = quest();
  for (let n = 1; n < 2000; n++) {
    if (gatheringQuest(q, n, points).some(wanted)) return q;
  }
  throw new Error("no offer matched");
}

test("gathering points bring the gathering pacts, and the jackpots that need no monster", () => {
  const seen = (points: Point[]) => {
    const q = quest();
    const out = new Set<string>();
    for (let n = 1; n < 600; n++) {
      const list = gatheringQuest(q, n, points);
      for (const o of list) out.add(o.penalty.split(/[:]/)[0]!);
    }
    return out;
  };
  const hand = seen(SIX);
  for (const p of ["Quota", "Butterfingers", "Glass", "Exhausted", "Lost pouch"]) {
    assert.ok(hand.has(p), `${p} in ${[...hand].join(", ")}`);
  }
  for (const p of ["Bleeding", "Capture or nothing", "Monsters' attack +30%"]) {
    assert.ok(!hand.has(p), p);
  }
  // A third of 12 gathers is under 10: no quota.
  assert.ok(!seen([HAND(6), HAND(6)]).has("Quota"));
});

test("Quota asks for a third of the points' gathers, in fives, and says so on its card", () => {
  const q = gatheringOffering(penalty(/^Quota/));
  const card = offers(q.frame()).find(penalty(/^Quota/))!;
  assert.equal(card.penalty, "Quota: 15 gathers, or no pay");
});

test("Quota: each gather counts and shows; short of it when the quest ends, no pay", () => {
  const q = gatheringOffering(penalty(/^Quota/));
  const list = take(q, penalty(/^Quota/));
  const pays = q.cpu.u32(QUEST + 0x14);
  // The strip shows the count once the sealing has gone.
  assert.ok(q.frame().includes("Quota 0/15"));
  gather(q, 0);
  assert.ok(q.frame().includes("Quota 1/15"));
  // A refill (a perk's) isn't a gather, nor is it taken back.
  q.cpu.setU16(HEADER + POINTS_AT + 0x12, 10);
  q.frame();
  gather(q, 1);
  q.frame();
  // A point that runs dry, emptied at once, is one gather.
  q.cpu.setU16(HEADER + POINTS_AT + 2 * 24 + 0x12, 0);
  assert.ok(q.frame().includes("Quota 3/15"));
  q.cpu.setU8(QUEST, 1); // the quest ends: time over
  assert.ok(q.frame().includes("Quota missed: no pay"));
  assert.ok(pays >= 900, "the quest paid");
  assert.equal(q.cpu.u32(QUEST + 0x14), 0);
  q.complete();
  const box = [...Array(32).keys()].map((k) => q.cpu.u16(REWARD_BOX + k * 4)).filter(Boolean);
  assert.deepEqual(box, [], list.find(penalty(/^Quota/))!.reward + " isn't paid");
});

test("Quota met: the strip says so, and the quest pays", () => {
  const q = gatheringOffering(penalty(/^Quota/));
  take(q, penalty(/^Quota/));
  const pays = q.cpu.u32(QUEST + 0x14);
  for (let k = 0; k < 15; k++) {
    gather(q, k % 6);
    q.frame();
  }
  assert.ok(q.frame().includes("Quota met"));
  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), pays);
});

test("Butterfingers: a hit drops a find; never what was carried in, nor at a scratch", () => {
  const q = gatheringOffering(penalty(/^Butterfingers/));
  // Carried in: 10 Potions and 2 of the find.
  for (const at of [POUCH, HUNTER_POUCH]) q.cpu.load(at, [0x000a_0001, 0x0002_0000 | FIND]);
  take(q, penalty(/^Butterfingers/));
  const finds = () => [POUCH, HUNTER_POUCH].map((at) => q.cpu.u16(at + 6));
  const hit = (by: number) => {
    q.cpu.setU16(HUNTER + 0x2e4, q.cpu.u16(HUNTER + 0x2e4) - by);
    return q.frame();
  };
  for (let k = 0; k < 40; k++) q.frame();
  assert.deepEqual(finds(), [2, 2], "only the find's own");
  hit(20);
  assert.deepEqual(finds(), [2, 2], "nothing found yet");
  // Three more found.
  for (const at of [POUCH, HUNTER_POUCH]) q.cpu.setU16(at + 6, 5);
  q.frame();
  assert.ok(
    hit(2).every((l) => !/Butterfingers/.test(l)),
    "a scratch (poison, heat) drops nothing",
  );
  const lines = hit(10);
  assert.deepEqual(finds(), [4, 4]);
  assert.ok(lines.includes("Butterfingers: dropped"));
  assert.ok(
    q.icons().some((i) => i[0] === FIND),
    "with the find's icon",
  );
  hit(10);
  assert.deepEqual(finds(), [4, 4], "a moment before the next");
  for (let k = 0; k < 30; k++) q.frame();
  hit(10);
  hit(0);
  for (let k = 0; k < 30; k++) q.frame();
  hit(10);
  assert.deepEqual(finds(), [2, 2], "down to what was carried in, and no further");
  for (let k = 0; k < 30; k++) q.frame();
  hit(10);
  assert.deepEqual(finds(), [2, 2]);
  assert.equal(q.cpu.u16(POUCH + 2), 10, "the Potions stay");
});

/** A quest on which Dry is offered, its pouch (in the save and the hunter's copy) as given. */
function dryQuest(pouch: number[], box: number[] = []) {
  const q = quest();
  q.cpu.load(POUCH, pouch);
  q.cpu.load(HUNTER_POUCH, pouch);
  q.cpu.load(ITEM_BOX, box);
  return questOffering(penalty(/^Dry/), 1, "hunt", q).q;
}
// Potion (7) x10, Antidote (3) x2, Herb (163) x5, Lifepowder (37) x3, Whetstone (5) x4.
const DRY_POUCH = [0x000a_0007, 0x0002_0003, 0x0005_00a3, 0x0003_0025, 0x0004_0005];

test("Dry: healing items stay in the pouch, and the game's use of one is refused with a notice", () => {
  const dry = penalty(/^Dry/);
  const q = dryQuest(DRY_POUCH, [0x0005_0007]);
  take(q, dry);
  for (const at of [POUCH, HUNTER_POUCH]) {
    assert.deepEqual(
      DRY_POUCH.map((_, k) => q.cpu.u32(at + k * 4)),
      DRY_POUCH,
      "nothing is taken from either copy",
    );
  }
  assert.equal(q.cpu.u16(ITEM_BOX + 2), 5, "and nothing goes to the item box");
  // The slot in hand, asked for by item use: a healing one is answered as empty.
  assert.deepEqual(q.useSlot(0), { item: 7, count: 0 }, "Potion");
  assert.deepEqual(q.useSlot(2), { item: 163, count: 0 }, "Herb");
  assert.deepEqual(q.useSlot(3), { item: 37, count: 0 }, "Lifepowder");
  assert.equal(q.useSlot(1), null, "an Antidote is the game's own");
  assert.equal(q.useSlot(4), null, "and a Whetstone");
  assert.equal(q.useSlot(9), null, "and an empty slot");
  const lines = q.frame();
  assert.ok(lines.includes("Dry: no healing items"));
  assert.ok(
    q.icons().some((i) => i[0] === 37),
    "with the icon of the last one refused (the Lifepowder)",
  );
  // What is picked up or combined later is just as unusable.
  q.cpu.setU32(POUCH + 4 * 5, 0x0001_0008);
  assert.deepEqual(q.useSlot(5), { item: 8, count: 0 }, "a Mega Potion");
  for (const id of [864, 157, 30, 31, 32, 870]) {
    q.cpu.setU32(POUCH + 4 * 5, (1 << 16) | id);
    assert.deepEqual(q.useSlot(5), { item: id, count: 0 }, `item ${id}`);
  }
  // An item that is out of the pouch's range reads the first slot, as the game's own lookup does.
  assert.deepEqual(q.useSlot(0xffff), { item: 7, count: 0 });
});

test("Dry crosses out a healing item's icon, in the HUD's top layer", () => {
  const dry = penalty(/^Dry/);
  const q = dryQuest(DRY_POUCH);
  assert.deepEqual(q.iconHook(7, 100, 80, 24, 24).fills, [], "before it is sealed");
  take(q, dry);
  const x = q.iconHook(7, 100, 80, 24, 24);
  assert.ok(x.fills.length > 0);
  assert.equal(x.layer, 9, "the layer the game draws in again afterwards");
  for (const [fx, fy, fw, fh] of x.fills) {
    assert.ok(fx! >= 98 && fx! + fw! <= 126 && fy! >= 78 && fy! + fh! <= 106, "inside the icon");
  }
  const red = x.fills.filter((f) => f[4] === 0xe8 && f[5] === 0x30 && f[6] === 0x30);
  assert.ok(red.length >= 24, "red strokes");
  assert.deepEqual(q.iconHook(3, 100, 80, 24, 24).fills, [], "an Antidote's isn't");
  assert.deepEqual(q.iconHook(7, 100, 80, 200, 200).fills, [], "an icon of no icon's size isn't");
  assert.ok(q.iconHook(163, 10, 10, 16, 16).fills.length > 0, "the small icons too");
});

test("Dry: no heal lands on the hunter, whatever gives it, and every loss and a faint's refill do", () => {
  const dry = penalty(/^Dry/);
  const q = dryQuest(DRY_POUCH);
  assert.equal(q.healHook(20), 20, "before it is sealed");
  take(q, dry);
  q.frame();
  assert.equal(q.healHook(20), 0, "a Horn's song, say");
  assert.equal(q.healHook(1), 0);
  assert.equal(q.healHook(-30), -30, "damage is the game's");
  assert.equal(q.healHook(0), 0);
  assert.equal(q.healHook(20, 0x09b30000), 20, "nor another hunter's");
  assert.ok(q.frame().includes("Dry: no healing items"), "with its notice");
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  assert.equal(q.healHook(100), 100, "a faint's refill");
});

test("Dry isn't offered with an empty pouch or without healing items to bar", () => {
  const never = (q: Quest) => {
    for (let n = 1; n < 300; n++) {
      assert.ok(!next(q, n).some(penalty(/^Dry/)), `offered at ${n}`);
    }
  };
  never(quest());
  const bare = quest();
  bare.cpu.load(POUCH, [0x0002_0003, 0x0004_0005]);
  bare.cpu.load(HUNTER_POUCH, [0x0002_0003, 0x0004_0005]);
  never(bare);
});

test("Dry: without a pact taken, the game's use of a healing item is left alone", () => {
  const q = dryQuest(DRY_POUCH);
  take(q, () => false);
  q.frame();
  assert.equal(q.useSlot(0), null);
  assert.deepEqual(q.iconHook(7, 100, 80, 24, 24).fills, []);
});

test("Dry is offered when only the supply box has healing items, which it leaves be", () => {
  const dry = penalty(/^Dry/);
  // Non-healing pouch (Whetstones, Antidotes, Paintballs) + First-Aid Meds (864) in the supply box.
  const pouch = [0x0004_0005, 0x0002_0003, 0x0005_00b9];
  const supplies = [0x0001_035f, 0x0003_0360, 0x0002_0361, 0x0001_0366];
  const q = quest();
  for (const at of [POUCH, HUNTER_POUCH]) q.cpu.load(at, pouch);
  let found = false;
  for (let n = 1; n < 2000; n++) {
    q.setUpQuest(90000 + n, 1, "hunt", 50);
    q.cpu.load(HEADER + 0x700, [...supplies, 0x01f4_0000]);
    q.settle();
    if (offers(q.frame()).some(dry)) {
      found = true;
      break;
    }
  }
  assert.ok(found, "Dry is offered when only the supply box has First-Aid Meds");
  q.cpu.load(REWARD_BOX, supplies);
  take(q, dry);
  const words = (at: number, n: number) =>
    Array.from({ length: n }, (_, k) => q.cpu.u32(at + k * 4));
  assert.deepEqual(words(HEADER + 0x700, 5), [...supplies, 0x01f4_0000].slice(0, 5));
  assert.deepEqual(words(REWARD_BOX, 4), supplies);
  // One handed out into the pouch is as unusable as the rest.
  q.cpu.setU32(POUCH + 4 * 3, (1 << 16) | 864);
  assert.deepEqual(q.useSlot(3), { item: 864, count: 0 });
});

/** A hunt whose offers include `re`, with `held` (pouch words) carried in both pouches. */
function carrying(re: RegExp, held: number[]) {
  const q = quest();
  for (let n = 1; n < 2000; n++) {
    for (const at of [POUCH, HUNTER_POUCH]) q.cpu.load(at, [0x000a_0001, ...held]);
    if (next(q, n).some(penalty(re))) return q;
  }
  throw new Error("no offer matched");
}

const FLASH_BOMB = 65;
const PITFALL = 78;

test("No Flash and No Traps are only offered to a hunter carrying one", () => {
  const q = quest();
  for (let n = 1; n < 300; n++) {
    assert.ok(
      !next(q, n).some(penalty(/^No Flash|^No Traps/)),
      "an empty pouch has none to give up",
    );
  }
  carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB]);
  carrying(/^No Traps/, [0x0001_0000 | PITFALL]);
});

test("No Flash: a flash bomb used fails the quest; other items don't", () => {
  const q = carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB]);
  take(q, penalty(/^No Flash/));
  const time = q.cpu.u32(QUEST + 0x10);
  for (let k = 0; k < 40; k++) q.frame();
  q.cpu.setU16(HUNTER_POUCH + 2, 9); // a Potion used
  q.frame();
  assert.ok(q.cpu.u32(QUEST + 0x10) > 1, "a potion is fine: " + time);
  q.cpu.setU16(HUNTER_POUCH + 6, 2);
  const lines = q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
  assert.ok(lines.some((l) => /flash bomb was used/.test(l)));
});

test("No Traps: a trap set fails the quest; flash bombs don't", () => {
  const q = carrying(/^No Traps/, [0x0001_0000 | PITFALL, 0x0002_0000 | FLASH_BOMB]);
  take(q, penalty(/^No Traps/));
  for (let k = 0; k < 40; k++) q.frame();
  q.cpu.setU16(HUNTER_POUCH + 10, 1); // a flash bomb thrown
  q.frame();
  assert.ok(q.cpu.u32(QUEST + 0x10) > 1, "not a trap");
  q.cpu.setU16(HUNTER_POUCH + 6, 0);
  const lines = q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
  assert.ok(lines.some((l) => /trap was set/.test(l)));
});

test("No Flash and No Traps watch each item: one gained the same frame doesn't hide one used", () => {
  const q = carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB, 0x0001_0000 | 869]);
  take(q, penalty(/^No Flash/));
  for (let k = 0; k < 40; k++) q.frame();
  q.cpu.setU16(HUNTER_POUCH + 6, 2); // a Flash Bomb thrown
  q.cpu.setU16(HUNTER_POUCH + 10, 2); // a Supply Flash Bomb picked up
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
});

test("No Traps counts a Shock Trap and a supply Pitfall Trap", () => {
  for (const id of [79, 868, 871]) {
    const q = carrying(/^No Traps/, [0x0002_0000 | id]);
    take(q, penalty(/^No Traps/));
    for (let k = 0; k < 40; k++) q.frame();
    q.cpu.setU16(HUNTER_POUCH + 6, 1);
    q.frame();
    assert.equal(q.cpu.u32(QUEST + 0x10), 1, `item ${id}`);
  }
});

test("No Flash and No Traps aren't offered where the hunter's copy of the pouch isn't the save's", () => {
  const q = quest();
  for (let n = 1; n < 300; n++) {
    q.cpu.load(POUCH, [0x000a_0001, 0x0003_0000 | FLASH_BOMB, 0x0001_0000 | PITFALL]);
    q.cpu.load(HUNTER_POUCH, [0x000a_0001]);
    assert.ok(!next(q, n).some(penalty(/^No Flash|^No Traps/)));
  }
});

test("No combines: the START menu's Combine is greyed and refused; other rows and other pacts leave it", () => {
  const COMBINE = EXTERNS.rf_pact_combine_id;
  const { q } = questOffering(penalty(/^No combines/));
  take(q, penalty(/^No combines/));
  for (let k = 0; k < 5; k++) q.frame();
  assert.equal(q.menuRow(COMBINE), 0xa, "greyed");
  assert.equal(q.menuRow(COMBINE + 1), 0, "another row keeps its colour");
  assert.equal(q.menuSelect(1), 1, "refused");
  assert.equal(q.menuSelect(0), 0, "another entry opens");
  assert.equal(q.menuRun(0), 0, "another entry runs");
  q.sounds();
  assert.equal(q.menuRun(1), B.start, "Combine, open already, closes the menu");
  assert.deepEqual(q.sounds(), [21], "refused");

  // Without the pact, Combine is the game's.
  const other = questOffering((o) => !/^No combines/.test(o.penalty));
  take(other.q, (o) => !/^No combines/.test(o.penalty));
  for (let k = 0; k < 5; k++) other.q.frame();
  assert.equal(other.q.menuRow(COMBINE), 0);
  assert.equal(other.q.menuSelect(1), 0);
  assert.equal(other.q.menuRun(1), 0);
});

test("No combines isn't offered without the START menu's calls", () => {
  const q = quest(POOL, [LARGE], ANY_LEVEL, DEFAULT_DROPS, LEVEL_FN, 800, FREE_SLOT_FN, {
    ...EXTERNS,
    rf_menu_settings: 0,
  });
  assert.throws(() => questOffering(penalty(/^No combines/), 1, "hunt", q), /no offer matched/);
});

// The gunner pacts: Light pack, Jammed, No rapid fire, Crag or Clust.
const LIGHT = /^Light pack/;
const JAMMED = /^Jammed/;
const SHOTS = /^No rapid fire/;
const GUN = /^(Light pack|Jammed|No rapid fire)/;
const BOWGUN = 6;
const CLIP = HUNTER + 0x67d;
const LOADED = HUNTER + 0x67c;
const SHOT = HUNTER + 0x55c;
const RESERVE = HUNTER + 0x646;
const NORMAL_1 = 96;
const PIERCE_1 = 99;
const CRAG_1 = 105;
const CLUST_3 = 110;
const FLAME = 111;
const stack = (item: number, n: number) => ((n << 16) | item) >>> 0;
const HUD_POUCH = HUD - 0x9a;

/**
 * A quest for a bowgunner: weapon kind 6, a clip of 6 loaded, a weapon with
 * rapid fire (ID 10), and a pouch of 10 Potions and 7 Normal S Lv1, the
 * hunter's copy the same.
 */
function gunQuest(
  own: { kind?: number; clip?: number; weapon?: number; pouch?: number[]; copy?: number[] } = {},
) {
  const q = quest();
  q.cpu.setU8(HUNTER + 0x4e9, own.kind ?? BOWGUN);
  q.cpu.setU8(CLIP, own.clip ?? 6);
  q.cpu.setU8(LOADED, own.clip ?? 6);
  q.cpu.setU16(HUNTER + 0x4ea, own.weapon ?? 10);
  const pouch = own.pouch ?? [stack(1, 10), stack(NORMAL_1, 7)];
  q.cpu.load(POUCH, pouch);
  q.cpu.load(HUNTER_POUCH, own.copy ?? pouch);
  return q;
}
/** Whether a window offers a pact like `re` within `windows` quests. */
const offersGun = (q: Quest, re: RegExp, windows = 120) => {
  for (let n = 1; n < windows; n++) if (next(q, n).some(penalty(re))) return true;
  return false;
};
const pouchOf = (at: number, slots = 6) => Array.from({ length: slots }, (_, k) => q32(at + k * 4));
let q32 = (_: number) => 0;
const readPouch = (q: Quest, at: number, slots = 6) => {
  q32 = (a) => q.cpu.u32(a);
  return pouchOf(at, slots);
};
const rapidFlags = (q: Quest) => [1, 3, 5].map((k) => q.cpu.u32(RAPID_FIRE + k * 4));

test("gunner pacts are for a bowgunner only, one a window", () => {
  for (const kind of [0, 5, 7]) {
    assert.ok(!offersGun(gunQuest({ kind }), GUN), `weapon kind ${kind}`);
  }
  const q = gunQuest();
  const found = new Set<string>();
  for (let n = 1; n < 600; n++) {
    const list = next(q, n);
    for (const o of list) if (GUN.test(o.penalty)) found.add(o.penalty);
    assert.ok(list.filter(penalty(GUN)).length <= 1, list.map((o) => o.penalty).join(", "));
  }
  assert.deepEqual([...found].sort(), [
    "Jammed: a shot less a clip",
    "Light pack: half the ammo",
    "No rapid fire, Crag or Clust",
  ]);
});

test("Jammed is offered where a clip holds more than one shot", () => {
  assert.ok(offersGun(gunQuest({ clip: 2 }), JAMMED));
  assert.ok(!offersGun(gunQuest({ clip: 1 }), JAMMED), "a clip of one: nothing to take");
  assert.ok(!offersGun(gunQuest({ clip: 0 }), JAMMED), "no clip read");
});

test("Light pack is offered where the pouch holds a stack of shots to halve, the hunter's copy found", () => {
  assert.ok(offersGun(gunQuest(), LIGHT));
  assert.ok(!offersGun(gunQuest({ pouch: [stack(1, 10)] }), LIGHT), "no shots");
  assert.ok(!offersGun(gunQuest({ pouch: [stack(1, 10), stack(NORMAL_1, 1)] }), LIGHT), "one shot");
  assert.ok(
    !offersGun(gunQuest({ pouch: [stack(NORMAL_1, 1), stack(PIERCE_1, 1), stack(1, 4)] }), LIGHT),
    "stacks of one each",
  );
  assert.ok(
    offersGun(gunQuest({ pouch: [stack(NORMAL_1, 1), stack(PIERCE_1, 2)] }), LIGHT),
    "one stack of two is enough",
  );
  assert.ok(
    !offersGun(gunQuest({ copy: [stack(1, 10), stack(NORMAL_1, 6)] }), LIGHT),
    "the copy the game uses isn't the save's",
  );
  // Items next to the shots' range aren't shots (95 Mega Dung Bomb-ish, 128 No Coating).
  assert.ok(!offersGun(gunQuest({ pouch: [stack(95, 9), stack(128, 9)] }), LIGHT));
});

test("No rapid fire, Crag or Clust is offered for a weapon with rapid fire, or with those shots in the pouch", () => {
  assert.ok(offersGun(gunQuest({ weapon: 10 }), SHOTS), "rapid fire");
  assert.ok(offersGun(gunQuest({ weapon: 12 }), SHOTS), "rapid fire, another weapon");
  assert.ok(!offersGun(gunQuest({ weapon: 11 }), SHOTS), "listed, but with no rapid fire");
  assert.ok(!offersGun(gunQuest({ weapon: 99 }), SHOTS), "not listed");
  for (const item of [CRAG_1, CLUST_3]) {
    const pouch = [stack(1, 10), stack(item, 3)];
    assert.ok(offersGun(gunQuest({ weapon: 99, pouch }), SHOTS), `item ${item} in the pouch`);
    assert.ok(
      !offersGun(gunQuest({ weapon: 99, pouch, copy: [stack(1, 10)] }), SHOTS),
      "the copy the game uses isn't the save's",
    );
  }
  assert.ok(
    !offersGun(gunQuest({ weapon: 99, pouch: [stack(1, 10), stack(FLAME, 9)] }), SHOTS),
    "Flame S",
  );
  setRapidFound(false);
  try {
    assert.ok(!offersGun(gunQuest({ weapon: 10 }), SHOTS), "no table found, no Crag or Clust");
    const pouch = [stack(1, 10), stack(CRAG_1, 3)];
    assert.ok(offersGun(gunQuest({ weapon: 10, pouch }), SHOTS), "no table, but Crag S to take");
  } finally {
    setRapidFound(true);
  }
});

test("a gunner pact on a hunter that is no bowgunner at the seal: no penalty, no reward", () => {
  for (const re of [LIGHT, JAMMED, SHOTS]) {
    const { q } = questOffering(penalty(re), 1, "hunt", gunQuest());
    q.cpu.setU8(HUNTER + 0x4e9, 5); // a weapon change before the seal
    const before = [readPouch(q, POUCH), readPouch(q, HUNTER_POUCH), rapidFlags(q)];
    take(q, penalty(re));
    q.frame();
    assert.deepEqual([readPouch(q, POUCH), readPouch(q, HUNTER_POUCH), rapidFlags(q)], before);
    assert.equal(q.cpu.u8(CLIP), 6, String(re));
    assert.equal(q.cpu.u32(QUEST + 0x14), 900, "the quest's own zenny");
    q.complete();
    assert.equal(q.cpu.u32(REWARD_BOX), 0, "and no item");
  }
});

test("Light pack and No rapid fire on a pouch whose copy changed before the seal: nothing moved, nothing paid", () => {
  for (const re of [LIGHT, SHOTS]) {
    const pouch = [stack(1, 10), stack(NORMAL_1, 7), stack(CRAG_1, 3)];
    const { q } = questOffering(penalty(re), 1, "hunt", gunQuest({ pouch }));
    q.cpu.load(HUNTER_POUCH, [stack(1, 9), stack(NORMAL_1, 7), stack(CRAG_1, 3)]); // a Potion used
    take(q, penalty(re));
    assert.deepEqual(readPouch(q, POUCH, 3), pouch);
    assert.deepEqual(readPouch(q, HUNTER_POUCH, 3), [
      stack(1, 9),
      stack(NORMAL_1, 7),
      stack(CRAG_1, 3),
    ]);
    assert.deepEqual(rapidFlags(q), [5, 0, 0x100]);
    assert.equal(q.cpu.u32(ITEM_BOX), 0);
    assert.equal(q.cpu.u32(QUEST + 0x14), 900);
  }
});

test("Light pack: each stack of shots keeps its upper half, the rest goes to the item box", () => {
  const pouch = [stack(1, 10), stack(NORMAL_1, 7), stack(PIERCE_1, 1), stack(FLAME, 4)];
  const { q } = questOffering(penalty(LIGHT), 1, "hunt", gunQuest({ pouch }));
  q.cpu.load(ITEM_BOX, [stack(NORMAL_1, 250)]); // a stack that's full for the box (99): the half goes on
  [1, 10, NORMAL_1, 7, PIERCE_1, 1, FLAME, 4].forEach((v, k) => q.cpu.setU16(HUD_POUCH + k * 2, v));
  take(q, penalty(LIGHT));
  const left = [stack(1, 10), stack(NORMAL_1, 4), stack(PIERCE_1, 1), stack(FLAME, 2), 0];
  assert.deepEqual(readPouch(q, POUCH, 5), left, "the save's pouch");
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 5), left, "the hunter's copy");
  assert.deepEqual(
    Array.from({ length: 9 }, (_, k) => q.cpu.u16(HUD_POUCH + k * 2)),
    [1, 10, NORMAL_1, 4, PIERCE_1, 1, FLAME, 2, 0],
    "the item bar's",
  );
  // The box had a stack of 250 (over its 99): the halves go to free slots, none lost.
  const box = Array.from({ length: 4 }, (_, k) => [
    q.cpu.u16(ITEM_BOX + k * 4),
    q.cpu.u16(ITEM_BOX + k * 4 + 2),
  ]);
  assert.deepEqual(box.slice(0, 1), [[NORMAL_1, 250]]);
  assert.deepEqual(
    box.slice(1).filter(([i]) => i),
    [
      [NORMAL_1, 3],
      [FLAME, 2],
    ],
  );
});

test("Light pack keeps what the item box has no room for", () => {
  const pouch = [stack(1, 10), stack(NORMAL_1, 7)];
  const { q } = questOffering(penalty(LIGHT), 1, "hunt", gunQuest({ pouch }));
  q.cpu.load(
    ITEM_BOX,
    Array.from({ length: 1000 }, () => stack(2, 99)),
  );
  take(q, penalty(LIGHT));
  assert.deepEqual(readPouch(q, POUCH, 2), pouch, "all of it stays");
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 2), pouch);
});

test("Jammed: a clip a shot short, down to one; the game's own writes lose a shot in turn", () => {
  const { q } = questOffering(penalty(JAMMED), 1, "hunt", gunQuest());
  take(q, penalty(JAMMED));
  q.frame();
  assert.deepEqual([q.cpu.u8(CLIP), q.cpu.u8(LOADED)], [5, 5], "the clip and what's loaded");
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 5, "once");
  q.cpu.setU8(LOADED, 2); // fired
  q.frame();
  assert.deepEqual([q.cpu.u8(CLIP), q.cpu.u8(LOADED)], [5, 2]);
  q.cpu.setU8(CLIP, 9); // another shot: the game sets its clip
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 8);
  q.cpu.setU8(CLIP, 2);
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 1);
  q.cpu.setU8(CLIP, 1);
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 1, "never below one");
  q.cpu.setU8(CLIP, 0);
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 1, "nor nothing");
  // A hunter that is no bowgunner (a weapon change): left alone.
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  q.cpu.setU8(CLIP, 6);
  q.frame();
  assert.equal(q.cpu.u8(CLIP), 6);

  // Without the pact, the clip is the game's.
  const other = questOffering((o) => !GUN.test(o.penalty), 1, "hunt", gunQuest());
  take(other.q, (o) => !GUN.test(o.penalty));
  other.q.frame();
  assert.deepEqual([other.q.cpu.u8(CLIP), other.q.cpu.u8(LOADED)], [6, 6]);
});

test("No rapid fire, Crag or Clust: the weapon's rapid fire off, those shots to the item box, all copies", () => {
  const pouch = [stack(1, 10), stack(CRAG_1, 3), stack(NORMAL_1, 5), stack(CLUST_3, 2)];
  const { q } = questOffering(penalty(SHOTS), 1, "hunt", gunQuest({ pouch }));
  [1, 10, CRAG_1, 3, NORMAL_1, 5, CLUST_3, 2].forEach((v, k) => q.cpu.setU16(HUD_POUCH + k * 2, v));
  take(q, penalty(SHOTS));
  assert.deepEqual(rapidFlags(q), [0, 0, 0x100], "weapon 10's flags only");
  assert.deepEqual(readPouch(q, POUCH, 4), [stack(1, 10), 0, stack(NORMAL_1, 5), 0]);
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 4), [stack(1, 10), 0, stack(NORMAL_1, 5), 0]);
  assert.deepEqual(
    Array.from({ length: 8 }, (_, k) => q.cpu.u16(HUD_POUCH + k * 2)),
    [1, 10, 0, 0, NORMAL_1, 5, 0, 0],
  );
  assert.deepEqual(
    [0, 1].map((k) => [q.cpu.u16(ITEM_BOX + k * 4), q.cpu.u16(ITEM_BOX + k * 4 + 2)]),
    [
      [CRAG_1, 3],
      [CLUST_3, 2],
    ],
    "in the box",
  );
  // What's handed out or picked up later is gone as it arrives, from every copy.
  q.cpu.load(HUNTER_POUCH + 4 * 4, [stack(CLUST_3, 1)]);
  q.cpu.load(POUCH + 4 * 4, [stack(CLUST_3, 1)]);
  q.cpu.load(HUNTER_POUCH + 5 * 4, [stack(FLAME, 4)]);
  q.frame();
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 6), [
    stack(1, 10),
    0,
    stack(NORMAL_1, 5),
    0,
    0,
    stack(FLAME, 4),
  ]);
  assert.equal(q.cpu.u32(POUCH + 4 * 4), 0);
  // Crag or Clust S loaded: emptied, and nothing to reload from.
  for (const shot of [9, 11, 12, 14]) {
    q.cpu.setU8(SHOT, shot);
    q.cpu.setU8(LOADED, 3);
    q.cpu.setU16(RESERVE, 8);
    q.frame();
    assert.deepEqual([q.cpu.u8(LOADED), q.cpu.u16(RESERVE)], [0, 0], `shot ${shot}`);
  }
  for (const shot of [0, 3, 8, 15]) {
    q.cpu.setU8(SHOT, shot);
    q.cpu.setU8(LOADED, 3);
    q.cpu.setU16(RESERVE, 8);
    q.frame();
    assert.deepEqual([q.cpu.u8(LOADED), q.cpu.u16(RESERVE)], [3, 8], `shot ${shot} stays`);
  }
  // The quest over (the game writes its pouch back): left as it is.
  q.cpu.setU8(QUEST, 1);
  q.cpu.load(HUNTER_POUCH + 4 * 4, [stack(CLUST_3, 1)]);
  q.frame();
  assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 4), stack(CLUST_3, 1));
  // A hunter that is no bowgunner (a weapon change): left alone.
  q.cpu.setU8(QUEST, 0);
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  q.frame();
  assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 4), stack(CLUST_3, 1));
  // The next quest: the game's table is its own again, and a new pact's.
  next(q, 5000);
  assert.deepEqual(rapidFlags(q), [5, 0, 0x100]);
});

test("No rapid fire without a table found takes only the shots; with a weapon that has none, only those", () => {
  setRapidFound(false);
  try {
    const pouch = [stack(1, 10), stack(CRAG_1, 3)];
    const { q } = questOffering(penalty(SHOTS), 1, "hunt", gunQuest({ pouch }));
    take(q, penalty(SHOTS));
    assert.deepEqual(readPouch(q, POUCH, 2), [stack(1, 10), 0]);
    assert.deepEqual(rapidFlags(q), [5, 0, 0x100], "a table nobody told of");
  } finally {
    setRapidFound(true);
  }
  const pouch = [stack(1, 10), stack(CRAG_1, 3)];
  const { q } = questOffering(penalty(SHOTS), 1, "hunt", gunQuest({ pouch, weapon: 11 }));
  take(q, penalty(SHOTS));
  assert.deepEqual(readPouch(q, POUCH, 2), [stack(1, 10), 0]);
  assert.deepEqual(rapidFlags(q), [5, 0, 0x100], "weapon 11 had none to take");
});

test("Solo: offered with a Comrade along, and takes its unit out of the table", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  // No Comrade in unit slot 1: never offered.
  for (let n = 1; n < 150; n++) assert.ok(!next(q, n, 1, "hunt").some(solo));
  // Not a Comrade's unit (type 12): nor.
  const slot = UNIT_MANAGER + 0x10;
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(slot, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 5);
  for (let n = 1; n < 150; n++) assert.ok(!next(q, n, 1, "hunt").some(solo));
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  assert.equal(q.cpu.u32(slot), COMRADE_UNIT, "offering it leaves the Comrade be");
  const list = take(q, solo);
  assert.equal(list.find(solo)!.penalty, "Solo: your Comrade stays home");
  q.frame();
  assert.equal(q.cpu.u32(slot), 0, "the Comrade's slot is empty once sealed");
  // It follows the hunter on its own list, so it is kept far off, each frame.
  const bits = (f: number) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(f);
    return b.readUInt32LE();
  };
  q.cpu.setU32(COMRADE_UNIT + 0x200, bits(5));
  q.frame();
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x200), bits(30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x204), bits(-30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x208), bits(30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x40), bits(30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x44), bits(-30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x210), bits(30000));
  assert.equal(q.cpu.u32(UNIT_MANAGER + 0xc), HUNTER, "the hunter's stays");
  // Another call of hook 8's leaves it benched.
  assert.equal(q.call(DESPAWN + 4, UNIT_MANAGER), false);
  assert.equal(q.cpu.u32(slot), 0);
  // The quest end's despawn reads slot 1's unit with no test: it's put back first.
  assert.equal(q.call(DESPAWN, UNIT_MANAGER), false, "the game's despawn still runs");
  assert.equal(q.cpu.u32(slot), COMRADE_UNIT);
  // And no longer kept far off, nor put back again.
  q.cpu.setU32(COMRADE_UNIT + 0x200, bits(5));
  q.cpu.setU32(slot, 0);
  q.frame();
  q.call(DESPAWN, UNIT_MANAGER);
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x200), bits(5));
  assert.equal(q.cpu.u32(slot), 0);
});

test("Solo's despawn call puts back no unit when none was benched, nor over one in the slot", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  const slot = UNIT_MANAGER + 0x10;
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(slot, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  // Not taken: nothing benched, the slot as it is.
  seal(q);
  q.frame();
  q.cpu.setU32(slot, 0);
  q.call(DESPAWN, UNIT_MANAGER);
  assert.equal(q.cpu.u32(slot), 0, "nothing benched");
  // Taken, then the slot holds another unit by the quest's end: that one stays.
  q.cpu.setU32(slot, COMRADE_UNIT);
  while (!next(q, ++n, 1, "hunt").some(solo)) assert.ok(n < 800, "offered again");
  take(q, solo);
  q.frame();
  assert.equal(q.cpu.u32(slot), 0);
  q.cpu.setU32(slot, COMRADE_UNIT + 0x2000);
  q.call(DESPAWN, UNIT_MANAGER);
  assert.equal(q.cpu.u32(slot), COMRADE_UNIT + 0x2000);
  // The unit manager gone by then: benched is forgotten, nothing written.
  q.cpu.setU32(slot, COMRADE_UNIT);
  while (!next(q, ++n, 1, "hunt").some(solo)) assert.ok(n < 1200, "offered a third time");
  take(q, solo);
  q.frame();
  q.cpu.setU32(UNITS, 0);
  q.call(DESPAWN, UNIT_MANAGER);
  q.cpu.setU32(UNITS, UNIT_MANAGER);
  q.call(DESPAWN, UNIT_MANAGER);
  assert.equal(q.cpu.u32(slot), 0, "forgotten, not put back later");
});

test("Solo leaves the Comrade where it is when the pact isn't taken", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  const slot = UNIT_MANAGER + 0x10;
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(slot, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  seal(q);
  q.frame();
  assert.equal(q.cpu.u32(slot), COMRADE_UNIT);
});

test("Solo benches a second Comrade too, and isn't offered without the unit manager", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  const slots = [UNIT_MANAGER + 0x10, UNIT_MANAGER + 0x14];
  const units = [COMRADE_UNIT, COMRADE_UNIT + 0x1000];
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  for (const [k, u] of units.entries()) {
    q.cpu.setU32(slots[k]!, u);
    q.cpu.setU32(u + 0x1e8, 12);
  }
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  take(q, solo);
  q.frame();
  for (const s of slots) assert.equal(q.cpu.u32(s), 0);
  assert.equal(q.cpu.u32(UNIT_MANAGER + 0xc), HUNTER);
  // The quest end's despawn: both go back, each in its own slot.
  q.call(DESPAWN, UNIT_MANAGER);
  for (const [k, s] of slots.entries()) assert.equal(q.cpu.u32(s), units[k]);
  // A manager pointer that isn't an address: no Comrade found, so never offered.
  const none = quest();
  none.cpu.setU32(UNITS, 0);
  for (let m = 1; m < 150; m++) assert.ok(!next(none, m, 1, "hunt").some(solo));
});

test("Solo isn't offered where the quest end's despawn wasn't found", () => {
  setDespawnFound(false);
  try {
    const solo = penalty(/^Solo/);
    const q = quest();
    q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
    q.cpu.setU32(UNIT_MANAGER + 0x10, COMRADE_UNIT);
    q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
    for (let n = 1; n < 400; n++) assert.ok(!next(q, n, 1, "hunt").some(solo));
  } finally {
    setDespawnFound(true);
  }
});

test("online quests skip pacts until multiplayer voting and shared effects exist", () => {
  const q = quest();
  q.setOnline(true);
  assert.deepEqual(next(q, 1), []);
  assert.deepEqual(q.windows(), []);
  // Going back offline offers pacts again.
  q.setOnline(false);
  assert.equal(next(q, 2).length, 3);
});

// ---------------------------------------------------------------------------
// Cursed: a negative armor skill, written into the hunter's active skills.

const SKILLS = HUNTER + SKILL_LIST;
const cursed = penalty(/^Cursed: /);
/** The curse pool, by weight, as blob/pact.c's `curses` names them; their activation IDs. */
const CURSES: Record<string, { weight: number; skill: number }> = {
  "Attack Down (Large)": { weight: 1, skill: 0x51 },
  "Defense -40": { weight: 1, skill: 0x57 },
  "Hunger Increase Hi": { weight: 1, skill: 0x49 },
  "Recovery Speed -2": { weight: 1, skill: 0x1a },
  "Sharpening Half": { weight: 1, skill: 0x27 },
  "Reloading Speed -3": { weight: 1, skill: 0x34 },
  Taunt: { weight: 1, skill: 0x10 },
  "Reckless Abandon -3": { weight: 2, skill: 0x25 },
  "Constitution -2": { weight: 2, skill: 0xcc },
  "Flat Footed": { weight: 2, skill: 0xa9 },
  Worry: { weight: 2, skill: 0xa5 },
  "Faint Duration x2": { weight: 2, skill: 0x09 },
};
const curseOf = (o: { penalty: string }) => CURSES[o.penalty.replace(/^Cursed: /, "")];
const skills = (q: Quest) => [0, 1, 2, 3, 4, 5].map((k) => q.cpu.u8(SKILLS + k));
/** A Felyne Comrade along, in unit slot 1 (Solo's test). */
function comrade(q: Quest) {
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(UNIT_MANAGER + 0x10, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  return q;
}
/** The curses a run of quests offers, by name. */
function cursesOffered(q: Quest, quests = 600, kind: Kind = "hunt") {
  const seen = new Set<string>();
  for (let n = 1; n < quests; n++) {
    for (const o of next(q, n, 1, kind).filter(cursed))
      seen.add(o.penalty.replace(/^Cursed: /, ""));
  }
  return seen;
}

test("Cursed names a skill from its weight's pool, and pays as its weight does", () => {
  const q = comrade(quest());
  const seen = new Set<string>();
  for (let n = 1; n < 800; n++) {
    for (const o of next(q, n).filter(cursed)) {
      const curse = curseOf(o);
      assert.ok(curse, `${o.penalty} is in the pool`);
      seen.add(o.penalty);
      if (/^Zenny/.test(o.reward)) assert.equal(amount(o), [600, 1200, 2400][curse.weight - 1]);
    }
  }
  // A gunner who isn't a bowgunner: neither the whetstone's nor the reload's.
  for (const name of Object.keys(CURSES)) {
    const offered = seen.has(`Cursed: ${name}`);
    assert.equal(offered, !/Sharpening|Reloading/.test(name), name);
  }
});

test("Cursed writes its skill into a free slot of the hunter's skills, and the others stay", () => {
  const q = quest();
  q.cpu.load(SKILLS, [0x0000_4e4c]); // two skills of the hunter's own: Attack Up (Small), (Large)
  const list = take(questOfferingIn(q, penalty(/^Cursed: (?!Attack)/)).q, cursed);
  const curse = curseOf(list.find(cursed)!)!;
  assert.deepEqual(skills(q), [0x4c, 0x4e, curse.skill, 0, 0, 0]);
  q.frame();
  assert.deepEqual(skills(q), [0x4c, 0x4e, curse.skill, 0, 0, 0], "once");
});

test("Cursed is written again if the game rebuilds the hunter's skills, and taken out when the quest is over", () => {
  const { q } = questOffering(cursed);
  const curse = curseOf(take(q, cursed).find(cursed)!)!;
  assert.equal(skills(q)[0], curse.skill);
  q.cpu.load(SKILLS, [0x0000_0052]); // rebuilt from the armor: Defense +20 alone
  q.frame();
  assert.deepEqual(skills(q), [0x52, curse.skill, 0, 0, 0, 0]);
  q.cpu.setU8(QUEST, 1); // completed
  q.frame();
  assert.deepEqual(skills(q), [0x52, 0, 0, 0, 0, 0]);
  q.frame();
  assert.deepEqual(skills(q), [0x52, 0, 0, 0, 0, 0], "and stays out");
});

test("Cursed comes out of the hunter's skills when the quest is left before it's over", () => {
  const { q } = questOffering(cursed);
  const curse = curseOf(take(q, cursed).find(cursed)!)!;
  q.frame();
  assert.equal(skills(q)[0], curse.skill);
  // Abandoned: back to the village, where lobby_task loads in game_task's place.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  assert.deepEqual(skills(q), [0, 0, 0, 0, 0, 0]);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
});

test("Cursed not taken leaves the hunter's skills alone", () => {
  const { q } = questOffering(cursed);
  take(q, (o) => !cursed(o));
  q.frame();
  assert.deepEqual(skills(q), [0, 0, 0, 0, 0, 0]);
});

test("the quest's details name the curse", () => {
  const { q } = questOffering(cursed);
  const text = questText(q);
  const list = take(q, cursed);
  const curse = list.find(cursed)!;
  assert.match(text.details()[0]!, new RegExp(`^${curse.penalty.replace(/[()+]/g, "\\$&")}\n★ `));
});

test("Cursed isn't offered where the hunter's skills weren't found, or none is free", () => {
  setSkillsFound(false);
  try {
    assert.deepEqual(cursesOffered(quest(), 300), new Set());
  } finally {
    setSkillsFound(true);
  }
  const full = quest();
  full.cpu.load(SKILLS, [0x3d3c_3b3a, 0x0000_3f3e]); // six of the hunter's own
  assert.deepEqual(cursesOffered(full, 300), new Set());
});

test("Cursed skips a skill whose tree the hunter's armor already gives, or that another skill the game asks first would beat", () => {
  const own = (skill: number) => {
    const q = quest();
    q.cpu.setU8(SKILLS, skill);
    return cursesOffered(q);
  };
  // Attack Up (Small): no Attack Down; the rest of its weight still come.
  const attack = own(0x4c);
  assert.ok(!attack.has("Attack Down (Large)"));
  assert.ok(attack.has("Defense -40"));
  // Attack Down of its own: the curse would cost nothing more.
  assert.ok(!own(0x4f).has("Attack Down (Large)"));
  // Stellar Hunter, which the attack code asks before Attack Down.
  assert.ok(!own(0xd1).has("Attack Down (Large)"));
  // Emboldened, which the attack and defense code ask before Worry.
  const emboldened = own(0xd3);
  assert.ok(!emboldened.has("Worry"));
  assert.ok(emboldened.has("Faint Duration x2"));
});

test("Cursed's whetstone and reload skills only for a Blademaster and a bowgunner", () => {
  const blade = quest();
  blade.cpu.setU8(HUNTER + 0x4e9, 5);
  const melee = cursesOffered(blade);
  assert.ok(melee.has("Sharpening Half"));
  assert.ok(!melee.has("Reloading Speed -3"));
  const gun = quest();
  gun.cpu.setU8(HUNTER + 0x4e9, 6);
  const bowgun = cursesOffered(gun);
  assert.ok(bowgun.has("Reloading Speed -3"));
  assert.ok(!bowgun.has("Sharpening Half"));
});

test("Cursed's Taunt and Faint Duration only with a large monster, and Taunt with a Comrade", () => {
  const delivery = cursesOffered(comrade(quest()), 600, "delivery");
  assert.ok(!delivery.has("Taunt"));
  assert.ok(!delivery.has("Faint Duration x2"));
  assert.ok(delivery.has("Worry"), [...delivery].join(", "));
  // Alone, a monster has no one else to go for.
  const alone = cursesOffered(quest());
  assert.ok(!alone.has("Taunt"));
  assert.ok(alone.has("Faint Duration x2"));
  // Nor beside Solo, which keeps the Comrade home.
  const q = comrade(quest());
  let taunts = 0;
  for (let n = 1; n < 800; n++) {
    const list = next(q, n);
    if (!list.some((o) => o.penalty === "Cursed: Taunt")) continue;
    taunts++;
    assert.ok(!list.some(penalty(/^Solo/)), `quest ${n}`);
  }
  assert.ok(taunts > 0);
});

test("Cursed's Recovery Speed never comes beside Glass or Bleeding, which leave no red health", () => {
  const q = perked(PERK.fate); // a jackpot in every hunt's window
  let beside = 0;
  for (let n = 1; n < 1500; n++) {
    const list = next(q, n);
    const jack = list.find(penalty(/^(Glass|Bleeding)/));
    if (!jack) continue;
    const curse = list.find(cursed);
    if (curse) beside++;
    assert.notEqual(curse?.penalty, "Cursed: Recovery Speed -2", `quest ${n}`);
  }
  assert.ok(beside > 0, "curses still come beside them");
});

test("Second Look draws a curse again from its weight's pool, and the seal writes the new one", () => {
  const q = perked(PERK.look);
  let again = 0;
  for (let n = 1; n < 1500 && again < 5; n++) {
    q.cpu.load(SKILLS, [0, 0]); // the game builds the hunter afresh for each quest
    const before = next(q, n);
    const k = before.findIndex(cursed);
    if (k < 0) continue;
    for (let j = 0; j < k; j++) q.press(B.right);
    q.frame(B.square);
    const after = offers(q.frame());
    if (!cursed(after[k]!)) continue;
    assert.ok(curseOf(after[k]!), after[k]!.penalty);
    if (after[k]!.penalty === before[k]!.penalty) continue;
    again++;
    q.press(B.cross);
    seal(q);
    closeWindow(q);
    assert.equal(skills(q)[0], curseOf(after[k]!)!.skill);
  }
  assert.ok(again > 0, "a curse drawn again as another");
});

test("Second Look never draws Solo beside a Taunt, nor a curse that names no skill", () => {
  // Attack Up, Defense +20, Hunger Halved and Recovery Speed +1: Taunt is the only one-star curse left.
  const own = [0x1746_524c, 0];
  const q = comrade(perked(PERK.look));
  let beside = 0;
  for (let n = 1; n < 4000 && beside < 30; n++) {
    q.cpu.load(SKILLS, own);
    const before = next(q, n);
    // Beside a Taunt, or a Solo, which leaves no one-star curse: another card drawn again.
    const at = before.findIndex((o) => o.penalty === "Cursed: Taunt" || /^Solo/.test(o.penalty));
    if (at < 0) continue;
    const k = at === 0 ? 1 : 0;
    for (let j = 0; j < k; j++) q.press(B.right);
    q.frame(B.square);
    const after = offers(q.frame());
    beside++;
    for (const o of after) {
      if (/^Cursed/.test(o.penalty)) assert.ok(curseOf(o), `quest ${n}: ${o.penalty}`);
    }
    assert.ok(
      !(after.some((o) => o.penalty === "Cursed: Taunt") && after.some(penalty(/^Solo/))),
      `quest ${n}: ${after.map((o) => o.penalty).join(", ")}`,
    );
  }
  assert.ok(beside >= 30);
});

test("Gambler's Eye doesn't draw Glass or Bleeding beside Recovery Speed", () => {
  const q = perked(PERK.fate | PERK.look | PERK.gambler);
  let beside = 0;
  for (let n = 1; n < 3000 && beside < 5; n++) {
    const before = next(q, n);
    if (!before.some(penalty(/^Cursed: Recovery/))) continue;
    beside++;
    q.press(B.left); // the last card, the jackpot
    q.frame(B.square);
    const after = offers(q.frame());
    assert.ok(jackpot(after[2]!), after[2]!.penalty);
    assert.doesNotMatch(after[2]!.penalty, /^(Glass|Bleeding)/);
  }
  assert.ok(beside > 0);
});

test("the hunter's skill list is found by has_skill's code, its offset read from it", () => {
  const segment = { offset: 0, vaddr: 0x08804000, size: 0x400 };
  const eboot = (...copies: [number, number[]][]) => {
    const buf = Buffer.alloc(segment.size);
    for (const [at, words] of copies)
      words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
    return buf;
  };
  assert.equal(findSkillList(eboot([0x100, HAS_SKILL_SIGNATURE]), segment), 0x676);
  const moved = HAS_SKILL_SIGNATURE.map((w, k) => (k === 3 ? 0x90420680 : w));
  assert.equal(findSkillList(eboot([0x40, moved]), segment), 0x680, "wherever the list is");
  assert.equal(
    findSkillList(eboot([0x40, HAS_SKILL_SIGNATURE], [0x200, HAS_SKILL_SIGNATURE]), segment),
    null,
    "two",
  );
  assert.equal(findSkillList(eboot(), segment), null, "none");
  // The words the curses rest on: a byte's ID, and six slots.
  for (const [k, w] of [
    [0, 0x30a3ffff],
    [8, 0x28a20005],
  ] as const) {
    const changed = HAS_SKILL_SIGNATURE.map((x, j) => (j === k ? w : x));
    assert.equal(findSkillList(eboot([0x100, changed]), segment), null, `word ${k}`);
  }
});
