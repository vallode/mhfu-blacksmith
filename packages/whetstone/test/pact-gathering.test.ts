import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HUD,
  QUEST,
  HEADER,
  HUNTER,
  REWARD_BOX,
  POUCH,
  ITEM_BOX,
  HUNTER_POUCH,
  quest,
  Quest,
  offers,
  take,
  next,
  questOffering,
  penalty,
  reward,
  FIND,
  POINTS_AT,
  left,
  gather,
  EXTERNS,
  B,
  POOL,
  LARGE,
  ANY_LEVEL,
  DEFAULT_DROPS,
  LEVEL_FN,
  FREE_SLOT_FN,
} from "./pact-harness.js";

/** A gathering point: its gathers left. */
type Point = { left: number };

const HAND = (left: number): Point => ({ left });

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
