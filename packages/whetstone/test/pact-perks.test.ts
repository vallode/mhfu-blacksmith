import { saved } from "./save-data.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { pactObjects } from "../src/patches/pact.js";
import { type PactPool } from "../src/patches/pact-pool.js";
import { encodeDrops } from "../src/patches/pact-tables.js";
import {
  QUEST,
  HEADER,
  HUNTER,
  CAMP,
  TABLES,
  SAVE,
  BLOB,
  REWARD_BOX,
  HUNTER_POUCH,
  EXTERNS,
  FREE_SLOT_FN,
  HUD,
  LARGE,
  LEVEL_FN,
  B,
  POOL,
  DEFAULT_DROPS,
  ANY_LEVEL,
  setPartBreaks,
  quest,
  type Quest,
  offers,
  seal,
  take,
  closeWindow,
  next,
} from "./pact-harness.js";
import {
  float,
  questOffering,
  penalty,
  reward,
  amount,
  weightOf,
  glass,
  JACKPOT,
  jackpot,
  JACKPOT_REWARDS,
  TIED_POOL,
  TIGREX_DROPS,
  PERK,
  perked,
} from "./pact-helpers.js";

/** The save's Whetstone data (rf.h's RF_SAVE_DATA), its pact milestones and the Guild Points. */
const MARKS = saved("pact_marks");
const JACKPOTS_KEPT = saved("pact_jackpots");
const GUILD_POINTS = SAVE + 0x696ec;
const SOUND_REFUSED = 21;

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

test("Hunter's Pact, the island's head: a quarter more zenny, but not a jackpot's", () => {
  const { q } = questOffering(reward(/^Zenny/), 1, "hunt", perked(PERK.head));
  const list = take(q, reward(/^Zenny/));
  const zenny = list.find(reward(/^Zenny/))!;
  assert.equal(amount(zenny), [500, 1000, 2000][weightOf(zenny) - 1]);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + amount(zenny));
  const glassy = questOffering(glass, 1, "hunt", perked(PERK.head | PERK.fate)).q;
  assert.equal(offers(glassy.frame()).find(glass)!.reward, "Dragonite Ore x10 +8000z");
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
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 8000, "the first faint keeps it");
  q.cpu.setU8(QUEST, 1); // completed with time to spare
  q.frame();
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 8000, "no speed bonus");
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

/** What the pact tells the server's log (rf.h, rf_pact_said), read. */
function saidOf(q: Quest) {
  const v = q.cpu.call(q.symbol("rf_pact_said"), []) >>> 0;
  return {
    taken: v & 7,
    holding: (v >>> 8) & 7,
    paid: (v >>> 16) & 7,
    lost: (v >>> 24) & 3,
    wind: v >>> 31 === 1,
  };
}

test("the server's log hears a jackpot's faint, Second Wind, and what was put in the rewards", () => {
  const start = () => {
    const { q } = questOffering(glass, 1, "hunt", perked(PERK.wind | PERK.fate));
    assert.equal(saidOf(q).taken, 0, "nothing before the seal");
    take(q, glass);
    return q;
  };
  const faint = (q: Quest) => {
    q.cpu.setU16(HUNTER + 0x2e4, 0);
    q.frame();
    q.cpu.setU16(HUNTER + 0x2e4, 1);
    q.frame();
  };
  const jackpotOnly = { taken: 4, holding: 4, paid: 0, lost: 0, wind: false };
  const q = start();
  assert.deepEqual(saidOf(q), jackpotOnly);
  // Its cards, as the server reads them: the jackpot's item (204) and how many, and its zenny.
  const CARDS = 0x09a12300;
  q.cpu.call(q.symbol("rf_pact_cards_said"), [CARDS]);
  assert.deepEqual([q.cpu.u8(CARDS + 25), q.cpu.u8(CARDS + 26)], [4, 0xff], "a jackpot, an item");
  assert.equal(q.cpu.u16(CARDS + 28), 204);
  assert.equal(q.cpu.u32(CARDS + 32), 8000);
  const promised = q.cpu.u8(CARDS + 27);
  faint(q);
  assert.deepEqual(saidOf(q), { ...jackpotOnly, wind: true });
  q.cpu.setU8(QUEST, 1);
  q.frame();
  q.complete();
  assert.deepEqual(saidOf(q), { ...jackpotOnly, wind: true, paid: 4 });
  assert.equal(q.cpu.u16(REWARD_BOX + 2), promised, "as many as the card said");

  const lost = start();
  faint(lost);
  faint(lost);
  lost.cpu.setU8(QUEST, 1);
  lost.frame();
  lost.complete();
  assert.deepEqual(saidOf(lost), { ...jackpotOnly, wind: true, lost: 1 });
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
  assert.equal(offers(glassy.frame()).find(glass)!.reward, "Dragonite Ore x11 +8000z");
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

test("Armory: hard pacts pay pieces more often; Master's Due leaves their odds alone", () => {
  /** Of 1500 windows' light, medium and hard pacts, how many in 1000 pay the piece (a rate: how many of each weight are drawn varies). */
  const pieces = (mask: number) => {
    const q = perked(mask);
    const seen = [0, 0, 0];
    const drawn = [0, 0, 0];
    for (let n = 1; n <= 1500; n++) {
      for (const o of next(q, n).filter((o) => !jackpot(o))) {
        drawn[weightOf(o) - 1]!++;
        if (reward(/^Bone Kris$/)(o)) seen[weightOf(o) - 1]!++;
      }
    }
    return seen.map((s, k) => Math.round((s * 1000) / drawn[k]!)) as [number, number, number];
  };
  const plain = pieces(0);
  const armory = pieces(PERK.armory);
  const due = pieces(PERK.due);
  const all = JSON.stringify({ plain, armory, due });
  for (const [light, medium] of [plain, armory, due])
    assert.deepEqual([light, medium], [0, 0], all);
  assert.ok(armory[2] > plain[2] * 1.25, all);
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
      // The easy grade only as twice as many, where the ones above are offered already; never for a hard pact.
      if (/^Iron Ore/.test(o.reward)) assert.match(`${w} ${o.reward}`, /^[12] Iron Ore x20$/);
      if (/^Machalite/.test(o.reward)) assert.equal(amount(o), [5, 10, 20][w - 1]);
      if (/^Dragonite/.test(o.reward))
        assert.equal(o.reward, w === 3 ? "Dragonite Ore x4" : "Dragonite Ore x2");
      if (/^Zenny/.test(o.reward)) assert.equal(amount(o), [800, 1600, 3200][w - 1]);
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
    [{ id: 40, type: 5, amount: 1, name: "Bone Kris", materials: [205] }], // the Tigrex's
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
 * It pays `reward`, less `faint` for each faint.
 */
function training(
  q: Quest,
  n: number,
  id = 21001,
  ticket = true,
  [reward, faint] = [900, 300] as readonly [number, number],
) {
  q.setUpQuest(90000 + n);
  q.cpu.setU32(QUEST + 0x14, reward);
  q.cpu.setU32(QUEST + 0x18, faint);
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
  Glass: "Blackbelt Ticket x5 +7200z",
  Exhausted: "Blackbelt Ticket x3 +3600z",
  Bleeding: "Blackbelt Ticket x4 +4950z",
  Brawl: "Blackbelt Ticket x4 +4950z",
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
        // 40%, 80% or 160% of its 900z, not of the rank's pay.
        if (/^Zenny/.test(o.reward)) assert.equal(amount(o), [360, 720, 1440][weightOf(o) - 1]);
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

test("One cart isn't offered where a faint already takes the whole reward, nor by Second Look", () => {
  const q = trainingQuest(PERK.look);
  let n = 0;
  const carts = (reward: number, faint: number) => {
    let dealt = 0;
    let redrawn = 0;
    for (let k = 1; k < 300; k++) {
      const list = training(q, ++n, 21001, true, [reward, faint]);
      assert.equal(list.length, 3);
      if (list.some(penalty(/^One cart/))) {
        dealt++;
        continue;
      }
      q.frame(B.square);
      if (offers(q.frame()).some(penalty(/^One cart/))) redrawn++;
    }
    return { dealt, redrawn };
  };
  assert.deepEqual(carts(1000, 1000), { dealt: 0, redrawn: 0 });
  assert.deepEqual(carts(1000, 1100), { dealt: 0, redrawn: 0 });
  // Three faints, two, and a quest that pays nothing (no faint takes all of nothing).
  for (const [reward, faint] of [
    [900, 300],
    [1000, 999],
    [0, 0],
  ] as const) {
    const { dealt, redrawn } = carts(reward, faint);
    assert.ok(dealt > 0 && redrawn > 0, `${reward}z, ${faint}z a faint: ${dealt}, ${redrawn}`);
  }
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
  assert.deepEqual([...seen].sort(), ["Bleeding", "Brawl", "Exhausted", "Glass"]);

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
  for (const [middling, amount, most, shown] of [
    [true, 5, 0, [20]],
    [true, 5, 12, [12]],
    [true, 5, 5, []], // the grade below's, which can't be doubled: not paid
    [false, 3, 0, [6]],
    [false, 3, 3, [3]],
    [false, 3, 2, [3]],
  ] as const) {
    const entries = [{ ...ore, amount, most }];
    const items = middling ? [[], entries, [], []] : [[], [], entries, []];
    const q = perked(PERK.due, [items, POOL[1]!, POOL[2]!]);
    const seen = new Set<string>();
    for (let n = 1; n < 200; n++) {
      for (const o of next(q, n).filter(reward(/^Machalite/))) {
        if (!jackpot(o) && weightOf(o) === 3) seen.add(o.reward);
      }
    }
    assert.deepEqual(
      [...seen],
      shown.map((n) => `Machalite Ore x${n}`),
    );
  }
});

test("what seldom drops comes from hard pacts and jackpots alone, Master's Due or not", () => {
  const scale = { id: 203, type: 0xff, amount: 1, name: "Heavenly Scale", rare: true };
  const common = { id: 204, type: 0xff, amount: 2, name: "Dragonite Ore" };
  for (const mask of [0, PERK.due, PERK.due | PERK.terms]) {
    const q = perked(mask, [[[], [common], [scale, common], []], POOL[1]!, POOL[2]!]);
    const seen = new Set<string>();
    const note = (list: ReturnType<typeof offers>) => {
      for (const o of list.filter(reward(/^Heavenly/))) {
        seen.add(jackpot(o) ? "jackpot" : `weight ${weightOf(o)}`);
      }
    };
    for (let n = 1; n < 400; n++) {
      note(next(q, n));
      if (mask & PERK.terms) {
        q.press(B.r);
        note(offers(q.frame()));
      }
    }
    assert.deepEqual([...seen].sort(), ["jackpot", "weight 3"], `perks ${mask}`);
  }
});

test("Master's Due never costs a middling pact its item: with only rare ones above, the light grade's, doubled", () => {
  const item = (id: number, name: string, amount: number) => ({ id, type: 0xff, amount, name });
  const light = item(202, "Iron Ore", 3);
  const skull = { ...item(203, "Iodrome Skull", 3), rare: true };
  const low = [[light], [], [skull], []];
  for (const mask of [0, PERK.due]) {
    const q = perked(mask, [low, POOL[1]!, POOL[2]!]);
    const seen = new Set<string>();
    for (let n = 1; n < 300; n++) {
      for (const o of next(q, n).filter((o) => !jackpot(o) && /^I/.test(o.reward))) {
        seen.add(`${weightOf(o)} ${o.reward}`);
      }
    }
    // A hard one still goes no lower than the middle grade.
    const lightly = mask ? "1 Iron Ore x6" : "1 Iron Ore x3";
    assert.deepEqual(
      [...seen].sort(),
      [lightly, "2 Iron Ore x6", "3 Iodrome Skull x3"],
      `perks ${mask}`,
    );
  }
});

test("Master's Due never costs a pact its item, whatever its grades hold", () => {
  const item = (id: number, name: string, most: number, rare = false) => ({
    ...{ id, type: 0xff, amount: 2, name, most },
    ...(rare && { rare }),
  });
  const capped = (g: number) => item(202 + g, `Ore ${g}`, 2);
  const more = (g: number) => item(202 + g, `Ore ${g}`, 0);
  const skull = item(202, "Ore skull", 2, true);
  const paid = (mask: number, low: PactPool[number]) => {
    const q = perked(mask, [low, POOL[1]!, POOL[2]!]);
    const weights = new Set<number>();
    for (let n = 1; n < 120; n++) {
      for (const o of next(q, n))
        if (!jackpot(o) && /^Ore/.test(o.reward)) weights.add(weightOf(o));
    }
    return [...weights].sort();
  };
  for (const [low, weights] of [
    [[[capped(1)], [], [], []], [1]],
    [
      [[more(1)], [], [], []],
      [1, 2],
    ],
    [[[], [capped(2)], [], []], [2]],
    [
      [[], [capped(2)], [skull], []],
      [2, 3],
    ],
    [
      [[more(1)], [], [skull], []],
      [1, 2, 3],
    ],
    [
      [[capped(1)], [more(2)], [], []],
      [1, 2, 3],
    ],
  ] as [PactPool[number], number[]][]) {
    const names = JSON.stringify(low.map((g) => g.map((e) => [e.name, e.most])));
    assert.deepEqual(paid(0, low), weights, `without, ${names}`);
    const due = paid(PERK.due, low);
    assert.ok(
      weights.every((w) => due.includes(w)),
      `with ${due}, ${names}`,
    );
  }
});

test("Master's Due doesn't double what seldom drops; Heavy Haul still gives one more", () => {
  const scale = { id: 203, type: 0xff, amount: 2, name: "Heavenly Scale", most: 11 };
  for (const [mask, rare, shown] of [
    [0, true, 2],
    [PERK.due, true, 2],
    [PERK.due | PERK.haul, true, 3],
    [PERK.due, false, 4],
  ] as const) {
    const q = perked(mask, [[[], [], [{ ...scale, rare }], []], POOL[1]!, POOL[2]!]);
    const seen = new Set<number>();
    for (let n = 1; n < 200; n++) {
      for (const o of next(q, n).filter(reward(/^Heavenly/))) {
        if (!jackpot(o) && weightOf(o) === 3) seen.add(amount(o));
      }
    }
    assert.deepEqual([...seen], [shown], `perks ${mask}, rare ${rare}`);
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
  // Guild Points already spent on perks come off the balance (perks.c): the count keeps them too.
  q.cpu.setU32(GUILD_POINTS, 1000000);
  q.cpu.setU32(saved("points_spent"), 50000);
  q.cpu.call(q.symbol("rf_init"), [0, SAVE, BLOB]);
  assert.equal(q.cpu.u32(GUILD_POINTS), 1050000);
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
  // Yama Tsukami's script waits on its quest.
  const offered = (em: number) => {
    const q = quest();
    q.roam();
    q.cpu.setU8(EXTERNS.rf_em_chunks + em * 0x1d0 + 0x14f, 1);
    for (let n = 1; n < 400; n++) {
      q.setUpQuest(90000 + n, 1, "hunt", 50);
      q.cpu.setU16(HEADER + 0x640, em);
      q.settle();
      if (offers(q.frame()).some(penalty(HUNTED))) return true;
    }
    return false;
  };
  assert.ok(!offered(58));
  assert.ok(offered(LARGE), "but another in its place");
});

test("Hunted keeps a monster on the hunter, and out of Base Camp", () => {
  const q = quest();
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const m = q.monster(0, 3000, 1.5);
  // Partway through an animation: the speed bonus waits for a move's first step.
  q.cpu.setU32(m + 0x90, float(50));
  q.cpu.setU32(m + 0x94, float(2));
  q.cpu.setU16(m + 0xbc, 1);
  q.cpu.setU8(m + 0x1d5, 1);
  q.cpu.setU32(m + 0x4b0, float(1));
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

test("Unseen never shares a window with Bloodthirst, which drains only once noticed", () => {
  const q = quest(undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
    ...EXTERNS,
    rf_pact_thirst: 2,
  });
  q.roam();
  let unseen = 0;
  let thirst = 0;
  for (let n = 1; n < 800; n++) {
    const list = sneakQuest(q, n);
    const both = [UNSEEN, /^Bloodthirst/].map((name) => list.some(penalty(name)));
    if (both[0]) unseen++;
    if (both[1]) thirst++;
    assert.ok(!(both[0] && both[1]), list.map((o) => o.penalty).join(", "));
  }
  assert.ok(unseen > 10 && thirst > 10, `${unseen} and ${thirst}: both are offered here`);
});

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
  assert.equal((q.cpu.call(q.symbol("rf_pact_said"), []) >>> 29) & 1, 1, "the server's log hears");
  const kept = q.cpu.call(q.symbol("rf_pact_record"), []) >>> 0;
  assert.equal(kept & 7, 0, "the record's own bits are left alone");
  assert.equal((kept >>> 27) & 1, 1, "the hunt's record too");
  const cards = [0, 1, 2].map((k) => (kept >>> (3 + 7 * k)) & 127);
  const slot = list.findIndex(penalty(UNSEEN));
  assert.equal(cards[slot], 15, "by its number");
  assert.equal((kept >>> 24) & 7, 1 << slot, "taken, and no other");
  assert.equal((kept >>> 28) & 7, 1 << slot, "and held");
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

function breaking(hp: number, name = "head") {
  setPartBreaks([{ emId: LARGE, bit: 1, flinches: 2, all: false, parts: [6], name }]);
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

test("Break's card says the whole of its two lines", () => {
  const name = "left hind leg tip"; // two full lines of the card
  const { list } = breaking(3000, name);
  assert.equal(list.find(penalty(BREAK))!.penalty, `Break ${name} or fail, -25% HP`);
});

test("online, Break takes a full monster's health off once, though the console running it was first", () => {
  const { q, m } = breaking(3000);
  q.cpu.setU8(m + 0x6db, 0);
  q.cpu.setU16(m + 0x2e4, 2250);
  take(q, penalty(BREAK));
  q.frame();
  assert.deepEqual([q.cpu.u16(m + 0x2e4), q.cpu.u16(m + 0x41e)], [2250, 2250]);
});

test("Break's health isn't taken off an emergency's monster, even one of the same species", () => {
  const { q } = breaking(3000);
  take(q, penalty(BREAK));
  q.frame();
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, LARGE]);
  const second = q.monster(1, 3000, 1.5);
  q.frame();
  assert.equal(q.cpu.u16(second + 0x41e), 3000);
  assert.equal(q.cpu.u16(second + 0x2e4), 3000);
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
