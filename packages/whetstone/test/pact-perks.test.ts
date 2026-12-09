import assert from "node:assert/strict";
import { test } from "node:test";
import { type PactPool } from "../src/patches/pact-pool.js";
import { pactObjects } from "../src/patches/pact.js";
import { encodeDrops } from "../src/patches/pact-tables.js";
import {
  QUEST,
  HEADER,
  HUNTER,
  TABLES,
  SAVE,
  REWARD_BOX,
  EXTERNS,
  FREE_SLOT_FN,
  LARGE,
  LEVEL_FN,
  B,
  POOL,
  DEFAULT_DROPS,
  ANY_LEVEL,
  quest,
  Quest,
  offers,
  seal,
  take,
  closeWindow,
  next,
  questOfferingIn,
  questOffering,
  penalty,
  reward,
  amount,
  weightOf,
  glass,
  JACKPOT,
  jackpot,
  JACKPOT_REWARDS,
  PERK,
  left,
  HUNTER_POUCH,
  TIED_POOL,
  TIGREX_DROPS,
} from "./pact-harness.js";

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
