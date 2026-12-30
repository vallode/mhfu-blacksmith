import assert from "node:assert/strict";
import { test } from "node:test";
import { findSkillList, HAS_SKILL_SIGNATURE } from "../src/patches/pact.js";
import {
  QUEST,
  HEADER,
  HUNTER,
  REWARD_BOX,
  POUCH,
  ITEM_BOX,
  HUNTER_POUCH,
  LIVE_POUCH,
  REFILL_RETURNS,
  EXTERNS,
  FREE_SLOT_FN,
  HUD,
  LARGE,
  LEVEL_FN,
  B,
  POOL,
  DEFAULT_DROPS,
  ANY_LEVEL,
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
  PAUSE,
  setDespawnFound,
  setSkillsFound,
  SKILL_LIST,
  next,
} from "./pact-harness.js";
import {
  questOfferingIn,
  questOffering,
  penalty,
  amount,
  questText,
  jackpot,
  PERK,
  perked,
} from "./pact-helpers.js";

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

test("gathering points bring the gathering pacts, and no jackpot: every one needs a large monster", () => {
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
  for (const p of ["Quota", "Butterfingers"]) {
    assert.ok(hand.has(p), `${p} in ${[...hand].join(", ")}`);
  }
  for (const p of [
    "Glass",
    "Lost pouch",
    "Brawl",
    "Bleeding",
    "Exhausted",
    "Winded",
    "Capture or nothing",
    "Monsters' attack +30%",
  ]) {
    assert.ok(!hand.has(p), p);
  }
  // A third of 12 gathers is under 10: no quota.
  assert.ok(!seen([HAND(6), HAND(6)]).has("Quota"));
});

test("a gathering quest that time over wins never offers a time limit pact; a delivery does", () => {
  const THIRD = penalty(/^Time limit: (16|17) minutes$/);
  const FIFTH = penalty(/^Time limit: 10 minutes$/);
  const seen = (target: number, count: number) => {
    const q = quest();
    let third = 0;
    let fifth = 0;
    for (let n = 1; n < 400; n++) {
      q.setUpQuest(90000 + n, 1, "delivery");
      q.cpu.setU16(HEADER + 0x70, target);
      q.cpu.setU16(HEADER + 0x72, count);
      q.settle();
      const list = offers(q.frame());
      const hasThird = list.some(THIRD);
      const hasFifth = list.some(FIFTH);
      assert.ok(!(hasThird && hasFifth), "never both in one window");
      if (hasThird) third++;
      if (hasFifth) fifth++;
    }
    return { third, fifth };
  };
  assert.deepEqual(seen(301, 0), { third: 0, fifth: 0 }, "nothing to deliver");
  assert.deepEqual(seen(927, 1), { third: 0, fifth: 0 }, "a Paw Pass Ticket the box doesn't hold");
  assert.deepEqual(seen(928, 1), { third: 0, fifth: 0 }, "a Limited Paw Pass the box doesn't hold");
  const delivery = seen(300, 10);
  assert.ok(delivery.third > 0, "a delivery of 10 offers a third");
  assert.ok(delivery.fifth > 0, "a delivery of 10 offers a fifth");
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
  const said = q.cpu.call(q.symbol("rf_pact_said"), []) >>> 0;
  assert.deepEqual(
    [(said >>> 8) & 7, (said >>> 24) & 3],
    [0, 3],
    "the server's log: none held, no pay",
  );
  const kept = q.cpu.call(q.symbol("rf_pact_record"), []) >>> 0;
  assert.notEqual((kept >>> 24) & 7, 0, "the hunt's record: taken");
  assert.equal((kept >>> 28) & 7, 0, "but not held");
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
  for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH])
    q.cpu.load(at, [0x000a_0001, 0x0002_0000 | FIND]);
  take(q, penalty(/^Butterfingers/));
  const finds = () => q.cpu.u16(LIVE_POUCH + 6);
  const hit = (by: number) => {
    q.cpu.setU16(HUNTER + 0x2e4, q.cpu.u16(HUNTER + 0x2e4) - by);
    return q.frame();
  };
  for (let k = 0; k < 40; k++) q.frame();
  assert.equal(finds(), 2, "only the find's own");
  hit(20);
  assert.equal(finds(), 2, "nothing found yet");
  // Three more found: in the live pouch alone, until the quest ends.
  q.cpu.setU16(LIVE_POUCH + 6, 5);
  q.frame();
  assert.ok(
    hit(2).every((l) => !/Butterfingers/.test(l)),
    "a scratch (poison, heat) drops nothing",
  );
  const lines = hit(10);
  assert.equal(finds(), 4);
  assert.ok(lines.includes("Butterfingers: dropped"));
  assert.ok(
    q.icons().some((i) => i[0] === FIND),
    "with the find's icon",
  );
  hit(10);
  assert.equal(finds(), 4, "a moment before the next");
  for (let k = 0; k < 30; k++) q.frame();
  hit(10);
  hit(0);
  for (let k = 0; k < 30; k++) q.frame();
  hit(10);
  assert.equal(finds(), 2, "down to what was carried in, and no further");
  for (let k = 0; k < 30; k++) q.frame();
  hit(10);
  assert.equal(finds(), 2);
  assert.equal(q.cpu.u16(POUCH + 2), 10, "the Potions stay");
});

/** A quest on which Dry is offered, its pouch (in the save's, the hunter's and the live copy) as given. */
function dryQuest(pouch: number[], box: number[] = []) {
  const q = quest();
  for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH]) q.cpu.load(at, pouch);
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
  // What is picked up or combined later is just as unusable: it lands in the live pouch alone.
  q.cpu.setU32(LIVE_POUCH + 4 * 5, 0x0001_0008);
  assert.deepEqual(q.useSlot(5), { item: 8, count: 0 }, "a Mega Potion");
  for (const id of [864, 157, 30, 31, 32, 870]) {
    q.cpu.setU32(LIVE_POUCH + 4 * 5, (1 << 16) | id);
    assert.deepEqual(q.useSlot(5), { item: id, count: 0 }, `item ${id}`);
  }
  // An item that is out of the pouch's range reads the first slot, as the game's own lookup does.
  assert.deepEqual(q.useSlot(0xffff), { item: 7, count: 0 });
});

test("Dry goes by the live pouch the game uses, not the save's, which the quest leaves behind", () => {
  const dry = penalty(/^Dry/);
  const q = dryQuest(DRY_POUCH);
  take(q, dry);
  // A First-Aid Med from the supply box: in the live pouch only.
  q.cpu.setU32(LIVE_POUCH + 4 * 6, 0x0002_0360);
  assert.deepEqual(q.useSlot(6), { item: 864, count: 0 }, "refused");
  // The Potions drunk before the seal, the slot refilled with Paintballs: the save still has Potions.
  q.cpu.setU32(LIVE_POUCH, 0x0003_00b9);
  assert.equal(q.cpu.u16(POUCH), 7);
  assert.equal(q.useSlot(0), null, "the Paintballs are the game's");
  // The last of a stack used: the save's count is stale.
  q.cpu.setU32(LIVE_POUCH + 4 * 2, 0);
  assert.equal(q.useSlot(2), null, "an empty slot is the game's own refusal");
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

test("Dry: the red bar still comes back, and without its notice", () => {
  const dry = penalty(/^Dry/);
  const q = dryQuest(DRY_POUCH);
  take(q, dry);
  for (let k = 0; k < 120; k++) q.frame(); // the seal's notices gone
  assert.equal(q.healHook(1, HUNTER, REFILL_RETURNS[0]), 1, "its call of one");
  assert.equal(q.healHook(3, HUNTER, REFILL_RETURNS[1]), 3, "and its call of the gap");
  assert.ok(!q.frame().includes("Dry: no healing items"), "no notice");
  assert.equal(q.healHook(1, HUNTER, REFILL_RETURNS[0] + 4), 0, "a heal from elsewhere isn't");
  assert.equal(q.healHook(1, HUNTER, REFILL_RETURNS[1] - 4), 0);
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
  for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH]) q.cpu.load(at, pouch);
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
  // One handed out into the pouch (the live one) is as unusable as the rest.
  q.cpu.setU32(LIVE_POUCH + 4 * 3, (1 << 16) | 864);
  assert.deepEqual(q.useSlot(3), { item: 864, count: 0 });
});

/** A hunt whose offers include `re`, with `held` (pouch words) carried in both pouches. */
function carrying(re: RegExp, held: number[]) {
  const q = quest();
  for (let n = 1; n < 2000; n++) {
    for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH]) q.cpu.load(at, [0x000a_0001, ...held]);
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

const TRAPS = /^No Traps/;
const CAPTURE = /^Capture or nothing/;
const carryTrap = (q: Quest) => {
  for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH])
    q.cpu.load(at, [0x000a_0001, 0x0001_0000 | PITFALL]);
};
const together = (list: ReturnType<typeof next>) =>
  list.some(penalty(TRAPS)) && list.some(penalty(CAPTURE));

test("No Traps and Capture or nothing are never offered together", () => {
  const q = quest();
  const seen = { traps: 0, capture: 0 };
  for (let n = 1; n < 2000 && (seen.traps < 10 || seen.capture < 10); n++) {
    carryTrap(q);
    const list = next(q, n);
    assert.ok(!together(list), list.map((o) => o.penalty).join(", "));
    seen.traps += +list.some(penalty(TRAPS));
    seen.capture += +list.some(penalty(CAPTURE));
  }
  assert.ok(seen.traps >= 10 && seen.capture >= 10, "both are offered on this quest");
});

test("Second Look never draws No Traps beside Capture or nothing, nor the other way", () => {
  const q = perked(PERK.look);
  let redrawn = 0;
  for (let n = 1; n < 3000 && redrawn < 20; n++) {
    carryTrap(q);
    const before = next(q, n);
    const at = before.findIndex((o) => TRAPS.test(o.penalty) || CAPTURE.test(o.penalty));
    if (at < 0) continue;
    // Another card drawn again, beside the one already in the window.
    const k = at === 0 ? 1 : 0;
    for (let j = 0; j < k; j++) q.press(B.right);
    q.frame(B.square);
    const after = offers(q.frame());
    redrawn++;
    assert.ok(!together(after), `quest ${n}: ${after.map((o) => o.penalty).join(", ")}`);
  }
  assert.ok(redrawn >= 20);
});

test("No Traps isn't offered where a goal asks for a capture", () => {
  const q = quest();
  for (let n = 1; n < 300; n++) {
    carryTrap(q);
    q.setUpQuest(90000 + n, 1, "hunt", 50);
    q.cpu.setU32(HEADER + 0x6c, 0x101);
    q.settle();
    assert.ok(!offers(q.frame()).some(penalty(TRAPS)));
  }
  // The same hunter on a hunt gets it.
  carrying(TRAPS, [0x0001_0000 | PITFALL]);
});

/** The hunter's item in use, as the game notes it before taking one from the pouch. */
const using = (q: ReturnType<typeof carrying>, item: number) => q.cpu.setU16(HUNTER + 0x694, item);

test("No Flash and No Traps: one stolen by a Melynx or thrown away isn't one used", () => {
  for (const [name, item] of [
    [/^No Flash/, FLASH_BOMB],
    [/^No Traps/, PITFALL],
  ] as const) {
    const q = carrying(name, [0x0003_0000 | item]);
    take(q, penalty(name));
    for (let k = 0; k < 40; k++) q.frame();
    using(q, 1); // a Potion, drunk before
    q.cpu.setU16(LIVE_POUCH + 6, 2);
    q.frame();
    assert.ok(q.cpu.u32(QUEST + 0x10) > 1, String(name));
    using(q, item);
    q.cpu.setU16(LIVE_POUCH + 6, 1);
    q.frame();
    assert.equal(q.cpu.u32(QUEST + 0x10), 1, String(name));
  }
});

test("No Flash: a flash bomb used fails the quest; other items don't", () => {
  const q = carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB]);
  take(q, penalty(/^No Flash/));
  const time = q.cpu.u32(QUEST + 0x10);
  for (let k = 0; k < 40; k++) q.frame();
  q.cpu.setU16(LIVE_POUCH + 2, 9); // a Potion used
  q.frame();
  assert.ok(q.cpu.u32(QUEST + 0x10) > 1, "a potion is fine: " + time);
  using(q, FLASH_BOMB);
  q.cpu.setU16(LIVE_POUCH + 6, 2);
  const lines = q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
  assert.ok(lines.some((l) => /flash bomb was used/.test(l)));
});

test("No Flash: one thrown between an emergency's two hunts doesn't fail the second", () => {
  const q = carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB]);
  take(q, penalty(/^No Flash/));
  for (let k = 0; k < 40; k++) q.frame();
  q.cpu.setU8(QUEST, 1); // cleared
  q.frame();
  using(q, FLASH_BOMB);
  q.cpu.setU16(LIVE_POUCH + 6, 2);
  q.frame();
  q.cpu.setU8(QUEST, 0); // reopened
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, LARGE]);
  q.frame();
  assert.ok(q.cpu.u32(QUEST + 0x10) > 1);
});

test("a pact failing the quest keeps the time played for time spent, the limit as it was", () => {
  for (const [name, limit, spent] of [
    ["600 ticks played", 600, 600],
    ["a limit under the clock: none played", -1, 0],
    ["no limit: nothing kept", null, -1],
  ] as const) {
    const q = carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB]);
    take(q, penalty(/^No Flash/));
    for (let k = 0; k < 40; k++) q.frame();
    const kept = () => q.cpu.call(q.symbol("rf_pact_spent"), []) | 0;
    assert.equal(kept(), -1, `${name}: nothing kept before the quest fails`);
    const file = limit === null ? 0 : q.cpu.u32(QUEST + 0x10) + limit;
    q.cpu.setU32(HEADER + 0x5c, file);
    using(q, FLASH_BOMB);
    q.cpu.setU16(LIVE_POUCH + 6, 2);
    q.frame();
    assert.equal(q.cpu.u32(QUEST + 0x10), 1, name);
    assert.equal(kept(), spent, name);
    assert.equal(q.cpu.u32(HEADER + 0x5c), file, `${name}: the limit as it was`);
    // Back to the village, then another quest.
    q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
    q.frame(0, false);
    q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
    q.setUpQuest();
    q.settle();
    assert.equal(kept(), -1, `${name}: the next quest forgets it`);
  }
});

test("No Traps: a trap set fails the quest; flash bombs don't", () => {
  const q = carrying(/^No Traps/, [0x0001_0000 | PITFALL, 0x0002_0000 | FLASH_BOMB]);
  take(q, penalty(/^No Traps/));
  for (let k = 0; k < 40; k++) q.frame();
  using(q, FLASH_BOMB);
  q.cpu.setU16(LIVE_POUCH + 10, 1); // a flash bomb thrown
  q.frame();
  assert.ok(q.cpu.u32(QUEST + 0x10) > 1, "not a trap");
  using(q, PITFALL);
  q.cpu.setU16(LIVE_POUCH + 6, 0);
  const lines = q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
  assert.ok(lines.some((l) => /trap was set/.test(l)));
});

test("No Flash and No Traps watch each item: one gained the same frame doesn't hide one used", () => {
  const q = carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB, 0x0001_0000 | 869]);
  take(q, penalty(/^No Flash/));
  for (let k = 0; k < 40; k++) q.frame();
  using(q, FLASH_BOMB);
  q.cpu.setU16(LIVE_POUCH + 6, 2); // a Flash Bomb thrown
  q.cpu.setU16(LIVE_POUCH + 10, 2); // a Supply Flash Bomb picked up
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
});

test("No Traps counts a Shock Trap and a supply Pitfall Trap", () => {
  for (const id of [79, 868, 871]) {
    const q = carrying(/^No Traps/, [0x0002_0000 | id]);
    take(q, penalty(/^No Traps/));
    for (let k = 0; k < 40; k++) q.frame();
    using(q, id);
    q.cpu.setU16(LIVE_POUCH + 6, 1);
    q.frame();
    assert.equal(q.cpu.u32(QUEST + 0x10), 1, `item ${id}`);
  }
});

test("No Flash and No Traps aren't offered where time over wins the quest", () => {
  const seen = (goal: number) => {
    const q = quest();
    for (let n = 1; n < 300; n++) {
      for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH])
        q.cpu.load(at, [0x000a_0001, 0x0003_0000 | FLASH_BOMB, 0x0001_0000 | PITFALL]);
      q.setUpQuest(90000 + n, 1, "hunt", 50);
      if (goal) q.cpu.load(HEADER + 0x6c, [2, (1 << 16) | goal]); // a horde's: deliver a Paw Pass Ticket
      q.settle();
      if (offers(q.frame()).some(penalty(/^No Flash|^No Traps/))) return true;
    }
    return false;
  };
  assert.ok(seen(0), "a hunt has them");
  assert.ok(!seen(101), "a horde quest doesn't");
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

/**
 * A quest for a bowgunner: weapon kind 6, a clip of 6 loaded, a weapon with
 * rapid fire (ID 10), and a pouch of 10 Potions and 7 Normal S Lv1, the
 * hunter's copy and the live pouch (`copy`, where it differs) the same.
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
  q.cpu.load(HUNTER_POUCH, pouch);
  q.cpu.load(LIVE_POUCH, own.copy ?? pouch);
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
    q.cpu.load(LIVE_POUCH, [stack(1, 9), stack(NORMAL_1, 7), stack(CRAG_1, 3)]); // a Potion used
    take(q, penalty(re));
    assert.deepEqual(readPouch(q, POUCH, 3), pouch);
    assert.deepEqual(readPouch(q, LIVE_POUCH, 3), [
      stack(1, 9),
      stack(NORMAL_1, 7),
      stack(CRAG_1, 3),
    ]);
    assert.deepEqual(rapidFlags(q), [5, 0, 0x100]);
    assert.equal(q.cpu.u32(ITEM_BOX), 0);
    assert.equal(q.cpu.u32(QUEST + 0x14), 900);
  }
});

const LOST = /^Lost pouch/;

/** Three stacks besides shots: 10 Potions, 5 Antidotes (3), 2 Mega Potions (4). */
const KIT = [stack(1, 10), stack(3, 5), stack(4, 2)];

test("Lost pouch is offered to a bowgunner only with three stacks besides shots to lose", () => {
  const shots = [stack(NORMAL_1, 7), stack(PIERCE_1, 3)];
  assert.ok(offersGun(gunQuest({ pouch: [...KIT, ...shots] }), LOST), "three stacks and shots");
  assert.ok(
    !offersGun(gunQuest({ pouch: [...KIT.slice(0, 2), ...shots] }), LOST, 100),
    "two stacks: too little to lose for a jackpot",
  );
  assert.ok(!offersGun(gunQuest({ pouch: shots }), LOST, 100), "shots only");
  assert.ok(
    offersGun(gunQuest({ kind: 5, pouch: [stack(1, 10)] }), LOST),
    "no bowgun: one stack is enough, as before",
  );
  assert.ok(
    offersGun(gunQuest({ kind: 5, pouch: shots }), LOST),
    "shots only, but no bowgun: they go",
  );
});

test("Lost pouch counts only the stacks the item box can take", () => {
  const pouch = [...KIT, stack(NORMAL_1, 7)];
  /** A full box (99 Herbs, item 2, in every slot) but `own` at its start. */
  const boxed = (own: number[], kind = BOWGUN) => {
    const q = gunQuest({ kind, pouch });
    q.cpu.load(
      ITEM_BOX,
      Array.from({ length: 1000 }, (_, k) => own[k] ?? stack(2, 99)),
    );
    return q;
  };
  assert.ok(!offersGun(boxed([]), LOST, 100), "a full box takes nothing");
  assert.ok(!offersGun(boxed([], 5), LOST, 100), "nor from a hunter who isn't a bowgunner");
  assert.ok(!offersGun(boxed([0, 0]), LOST, 100), "two free slots take two of the three stacks");
  assert.ok(offersGun(boxed([0, 0, 0]), LOST), "three free slots take all three");
  assert.ok(
    offersGun(boxed([0, 0, stack(4, 98)]), LOST),
    "or two, and a stack of Mega Potions with room",
  );
  assert.ok(
    !offersGun(boxed([0, 0, stack(4, 99)]), LOST, 100),
    "but not a stack of them that's full",
  );
  assert.ok(offersGun(boxed([0], 5), LOST), "one free slot is a stack lost, for another weapon");
});

test("Lost pouch: a bowgunner keeps their shots, and the card says so", () => {
  const pouch = [...KIT, stack(NORMAL_1, 7), stack(FLAME, 4), stack(128, 5)];
  const { q } = questOffering(penalty(LOST), 1, "hunt", gunQuest({ pouch }));
  const card = offers(q.frame()).find(penalty(LOST))!;
  assert.equal(card.penalty, "Lost pouch: all but your shots");
  take(q, penalty(LOST));
  const kept = [0, 0, 0, stack(NORMAL_1, 7), stack(FLAME, 4), 0];
  assert.deepEqual(readPouch(q, POUCH, 6), kept, "the save's pouch");
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 6), kept, "the hunter's copy");
  // The kit and the item next to the shots (128) are in the box.
  assert.deepEqual(readPouch(q, ITEM_BOX, 5), [...KIT, stack(128, 5), 0]);
});

test("Lost pouch on a hunter that isn't a bowgunner takes the shots too", () => {
  const pouch = [stack(1, 10), stack(NORMAL_1, 7)];
  const { q } = questOffering(penalty(LOST), 1, "hunt", gunQuest({ kind: 5, pouch }));
  const card = offers(q.frame()).find(penalty(LOST))!;
  assert.equal(card.penalty, "Lost pouch: items to the box");
  take(q, penalty(LOST));
  assert.deepEqual(readPouch(q, POUCH, 2), [0, 0]);
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 2), [0, 0]);
  assert.deepEqual(readPouch(q, ITEM_BOX, 2), pouch);
});

test("Lost pouch goes by the weapon held at the seal, not the one the card was drawn for", () => {
  const pouch = [...KIT, stack(NORMAL_1, 7)];
  // Drawn for a bowgunner, sealed with another weapon: the shots go too.
  {
    const { q } = questOffering(penalty(LOST), 1, "hunt", gunQuest({ pouch }));
    q.cpu.setU8(HUNTER + 0x4e9, 5);
    take(q, penalty(LOST));
    assert.deepEqual(readPouch(q, POUCH, 4), [0, 0, 0, 0]);
    assert.deepEqual(readPouch(q, ITEM_BOX, 4), pouch);
    assert.ok(q.cpu.u32(QUEST + 0x14) > 900, "paid");
  }
  // Drawn for another weapon, sealed with a bowgun: the shots stay.
  {
    const { q } = questOffering(penalty(LOST), 1, "hunt", gunQuest({ kind: 5, pouch }));
    q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
    take(q, penalty(LOST));
    assert.deepEqual(readPouch(q, POUCH, 4), [0, 0, 0, stack(NORMAL_1, 7)]);
    assert.deepEqual(readPouch(q, HUNTER_POUCH, 4), [0, 0, 0, stack(NORMAL_1, 7)]);
    assert.ok(q.cpu.u32(QUEST + 0x14) > 900, "paid");
  }
  // Drawn for another weapon with one stack besides shots, sealed with a bowgun: too little to lose.
  {
    const few = [stack(1, 10), stack(NORMAL_1, 7)];
    const { q } = questOffering(penalty(LOST), 1, "hunt", gunQuest({ kind: 5, pouch: few }));
    q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
    take(q, penalty(LOST));
    assert.deepEqual(readPouch(q, POUCH, 2), few, "nothing taken");
    assert.equal(q.cpu.u32(ITEM_BOX), 0, "nothing in the box");
    assert.equal(q.cpu.u32(QUEST + 0x14), 900, "the quest's own zenny");
  }
});

test("Light pack: each stack of shots keeps its upper half, the rest goes to the item box", () => {
  const pouch = [stack(1, 10), stack(NORMAL_1, 7), stack(PIERCE_1, 1), stack(FLAME, 4)];
  const { q } = questOffering(penalty(LIGHT), 1, "hunt", gunQuest({ pouch }));
  q.cpu.load(ITEM_BOX, [stack(NORMAL_1, 250)]); // a stack that's full for the box (99): the half goes on
  take(q, penalty(LIGHT));
  const left = [stack(1, 10), stack(NORMAL_1, 4), stack(PIERCE_1, 1), stack(FLAME, 2), 0];
  assert.deepEqual(readPouch(q, POUCH, 5), left, "the save's pouch");
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 5), left, "the hunter's copy");
  assert.deepEqual(
    Array.from({ length: 9 }, (_, k) => q.cpu.u16(LIVE_POUCH + k * 2)),
    [1, 10, NORMAL_1, 4, PIERCE_1, 1, FLAME, 2, 0],
    "the live pouch",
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
  take(q, penalty(SHOTS));
  assert.deepEqual(rapidFlags(q), [0, 0, 0x100], "weapon 10's flags only");
  assert.deepEqual(readPouch(q, POUCH, 4), [stack(1, 10), 0, stack(NORMAL_1, 5), 0]);
  assert.deepEqual(readPouch(q, HUNTER_POUCH, 4), [stack(1, 10), 0, stack(NORMAL_1, 5), 0]);
  assert.deepEqual(
    Array.from({ length: 8 }, (_, k) => q.cpu.u16(LIVE_POUCH + k * 2)),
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
  q.cpu.load(LIVE_POUCH + 4 * 4, [stack(CLUST_3, 1)]);
  q.cpu.load(HUNTER_POUCH + 4 * 4, [stack(CLUST_3, 1)]);
  q.cpu.load(POUCH + 4 * 4, [stack(CLUST_3, 1)]);
  q.cpu.load(LIVE_POUCH + 5 * 4, [stack(FLAME, 4)]);
  q.frame();
  assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 4), 0);
  assert.deepEqual(readPouch(q, LIVE_POUCH, 6), [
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

/** The despawns made, logged by despawnStub: their count, then each unit taken out. */
const DESPAWN_LOG = 0x08a70200;
/**
 * The game's despawn(units) at DESPAWN, as far as Solo needs it: logs slot 1's
 * unit, and empties slot 1 and slot 2 where it holds the same unit.
 */
const despawnStub = (q: ReturnType<typeof quest>) =>
  q.cpu.load(DESPAWN, [
    0x8c880010, // lw $t0, 0x10($a0)
    0x3c0908a7, // lui $t1, 0x08a7
    0x8d2a0200, // lw $t2, 0x200($t1)
    0x000a5880, // sll $t3, $t2, 2
    0x01695821, // addu $t3, $t3, $t1
    0xad680204, // sw $t0, 0x204($t3)
    0x254a0001, // addiu $t2, $t2, 1
    0xad2a0200, // sw $t2, 0x200($t1)
    0x8c8c0014, // lw $t4, 0x14($a0)
    0x15880002, // bne $t4, $t0, past the store
    0x00000000, // nop
    0xac800014, // sw $zero, 0x14($a0)
    0x03e00008, // jr $ra
    0xac800010, // sw $zero, 0x10($a0)
  ]);
const despawned = (q: ReturnType<typeof quest>) =>
  Array.from({ length: q.cpu.u32(DESPAWN_LOG) }, (_, k) => q.cpu.u32(DESPAWN_LOG + 4 + 4 * k));

test("Solo: offered with a Comrade along, and despawns it with the game's own despawn", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  despawnStub(q);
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
  assert.deepEqual(despawned(q), []);
  const list = take(q, solo);
  assert.equal(list.find(solo)!.penalty, "Solo: your Comrade stays home");
  q.frame();
  assert.deepEqual(despawned(q), [COMRADE_UNIT], "despawned once");
  assert.equal(q.cpu.u32(slot), 0);
  assert.equal(q.cpu.u32(UNIT_MANAGER + 0xc), HUNTER, "the hunter's stays");
  for (let k = 0; k < 5; k++) q.frame();
  assert.deepEqual(despawned(q), [COMRADE_UNIT], "and only once");
  // Another call of hook 8's runs as it was.
  assert.equal(q.call(DESPAWN + 4, UNIT_MANAGER), false);
  // The quest end's despawn reads slot 1's unit with no test: with the slot empty, skipped.
  assert.equal(q.call(DESPAWN, UNIT_MANAGER), true, "skipped");
  assert.equal(q.called(), 0);
});

test("Solo's despawn waits for the game to go on: paused, it draws the Comrade still", () => {
  const solo = penalty(/^Solo/);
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
    {
      online: false,
    },
  );
  despawnStub(q);
  const slot = UNIT_MANAGER + 0x10;
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(slot, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  assert.ok(q.cpu.u8(PAUSE), "the window stops the game");
  offers(q.frame()).forEach((o, k) => {
    if (k > 0) q.press(B.right);
    if (solo(o)) q.press(B.cross);
  });
  seal(q);
  let frames = 0;
  while (q.cpu.u8(PAUSE)) {
    assert.deepEqual(despawned(q), [], "not while the game is stopped");
    assert.equal(q.cpu.u32(slot), COMRADE_UNIT);
    assert.ok(++frames < 100, "the game goes on");
    q.frame();
  }
  q.frame();
  assert.deepEqual(despawned(q), [COMRADE_UNIT], "once it runs again");
  assert.equal(q.cpu.u32(slot), 0);
  for (let k = 0; k < 5; k++) q.frame();
  assert.deepEqual(despawned(q), [COMRADE_UNIT], "and only once");
});

/** A quest with a Felyne Comrade in unit slot 1, Solo's window open; the despawn stubbed. */
function soloQuest(q: Quest) {
  const solo = penalty(/^Solo/);
  despawnStub(q);
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(UNIT_MANAGER + 0x10, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  return n;
}

/** Takes Solo and seals, the last press's frame the seal's. */
function sealSolo(q: Quest) {
  const solo = penalty(/^Solo/);
  offers(q.frame()).forEach((o, k) => {
    if (k > 0) q.press(B.right);
    if (solo(o)) q.press(B.cross);
  });
  q.press(B.down);
  q.frame(B.cross);
}

test("Solo's despawn waits out any pause, the player's own too", () => {
  const q = quest();
  soloQuest(q);
  sealSolo(q);
  // The player pauses (the game's pause byte) before the next frame.
  q.cpu.setU8(PAUSE, 1);
  for (let k = 0; k < 10; k++) q.frame();
  assert.deepEqual(despawned(q), [], "not while paused");
  assert.equal(q.cpu.u32(UNIT_MANAGER + 0x10), COMRADE_UNIT);
  q.cpu.setU8(PAUSE, 0);
  q.frame();
  assert.deepEqual(despawned(q), [COMRADE_UNIT], "once the game goes on");
});

test("a Solo due when the quest is left isn't carried into the next quest", () => {
  const q = quest();
  const n = soloQuest(q);
  sealSolo(q);
  q.cpu.setU8(PAUSE, 1);
  q.frame();
  // Left still paused: back to the village, where lobby_task loads in game_task's place.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  assert.deepEqual(despawned(q), [], "not out of a quest");
  // The next quest, with its own Comrade and no Solo taken, the pause lifted only there.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  next(q, n + 1, 1, "hunt");
  q.cpu.setU8(PAUSE, 0);
  for (let k = 0; k < 5; k++) q.frame();
  assert.deepEqual(despawned(q), []);
  assert.equal(q.cpu.u32(UNIT_MANAGER + 0x10), COMRADE_UNIT);
});

test("a Solo due as the quest is left, the game running again, despawns nothing", () => {
  const q = quest();
  soloQuest(q);
  sealSolo(q);
  q.cpu.setU8(PAUSE, 1);
  q.frame();
  // The pause ends in the frame the village's task loads.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.cpu.setU8(PAUSE, 0);
  q.frame(0, false);
  assert.deepEqual(despawned(q), []);
  assert.equal(q.cpu.u32(UNIT_MANAGER + 0x10), COMRADE_UNIT, "slot left alone");
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
});

test("the quest end's despawn runs with a unit in slot 1, and is skipped with none", () => {
  const q = quest();
  const slot = UNIT_MANAGER + 0x10;
  // With or without Solo: a unit in slot 1, the game's despawn runs.
  q.cpu.setU32(slot, COMRADE_UNIT);
  assert.equal(q.call(DESPAWN, UNIT_MANAGER), false);
  // None: it would read a unit at 0, so it's skipped.
  q.cpu.setU32(slot, 0);
  assert.equal(q.call(DESPAWN, UNIT_MANAGER), true);
  // A unit manager that isn't an address: skipped too.
  assert.equal(q.call(DESPAWN, 0), true);
});

test("Solo leaves the Comrade where it is when the pact isn't taken", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  despawnStub(q);
  const slot = UNIT_MANAGER + 0x10;
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(slot, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  seal(q);
  q.frame();
  assert.equal(q.cpu.u32(slot), COMRADE_UNIT);
  assert.deepEqual(despawned(q), []);
  assert.equal(q.call(DESPAWN, UNIT_MANAGER), false, "the quest end's despawn runs");
});

test("Solo despawns a second Comrade too, and isn't offered without the unit manager", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  despawnStub(q);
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
  assert.deepEqual(despawned(q), units, "each, through slot 1");
  for (const s of slots) assert.equal(q.cpu.u32(s), 0);
  assert.equal(q.cpu.u32(UNIT_MANAGER + 0xc), HUNTER);
  assert.equal(q.call(DESPAWN, UNIT_MANAGER), true, "the quest end's despawn skipped");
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

test("without the vote's code (online play off), online quests have no pacts", () => {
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
      if (/^Zenny/.test(o.reward)) assert.equal(amount(o), [400, 800, 1600][curse.weight - 1]);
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

test("Cursed is laid again on an emergency's second hunt, after the first one's end took it out", () => {
  const { q } = questOffering(cursed);
  const curse = curseOf(take(q, cursed).find(cursed)!)!;
  q.cpu.setU8(QUEST, 1); // the first hunt cleared
  q.frame();
  assert.equal(skills(q)[0], 0, "out, as at any quest's end");
  q.cpu.setU8(QUEST, 0); // reopened
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, LARGE]);
  q.frame();
  assert.equal(skills(q)[0], curse.skill);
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
  let redrawn = 0;
  for (let n = 1; n < 3000 && beside < 5; n++) {
    const before = next(q, n);
    if (!before.some(penalty(/^Cursed: Recovery/))) continue;
    beside++;
    q.press(B.left); // the last card, the jackpot
    q.frame(B.square);
    const after = offers(q.frame());
    if (jackpot(after[2]!)) redrawn++;
    assert.doesNotMatch(after[2]!.penalty, /^(Glass|Bleeding)/);
  }
  assert.ok(beside > 0);
  assert.ok(redrawn > 0, "it still draws another jackpot where one fits");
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
