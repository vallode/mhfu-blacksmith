/**
 * The pact's pouch penalties over the live pouch's slots past 24
 * (pouch-slots.c): every one that reads or changes the pouch reaches them.
 * Lost pouch's own tests are in pact.test.ts, and a bowgunner's in
 * pact-kinds.test.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HEADER,
  HUNTER,
  POUCH,
  ITEM_BOX,
  HUNTER_POUCH,
  LIVE_POUCH,
  EXTERNS,
  FREE_SLOT_FN,
  LARGE,
  LEVEL_FN,
  POOL,
  DEFAULT_DROPS,
  ANY_LEVEL,
  quest,
  type Quest,
  offers,
  take,
  next,
} from "./pact-harness.js";
import { questOffering, penalty } from "./pact-helpers.js";

const LIVE_FN = 0x09b60000;
const SIZE_FN = 0x09b60010;
const UNCHANGED_FN = 0x09b60020;
const KEEP_FN = 0x09b60030;
/** The live pouch in Whetstone's save data, rf_save_data's `pouch`. */
const MOVED = 0x09f40000;
/** The game's 24 slots. */
const GAME = 24;
/** A bowgun (the hunter's weapon kind), and Normal S Lv1, Crag S Lv1 and Clust S Lv3. */
const BOWGUN = 6;
const NORMAL_S = 96;
const CRAG_S1 = 105;
const CLUST_S3 = 110;

/** A quest with pouch-slots linked: rf_pouch_live and rf_pouch_size as native stubs, W at `MOVED` and `slots` long. */
function pouchQuest(slots: number, unchanged = 1) {
  const q = quest(POOL, [LARGE], ANY_LEVEL, DEFAULT_DROPS, LEVEL_FN, 800, FREE_SLOT_FN, {
    ...EXTERNS,
    rf_pouch_live: LIVE_FN,
    rf_pouch_size: SIZE_FN,
    rf_pouch_unchanged: UNCHANGED_FN,
    rf_pouch_keep: KEEP_FN,
  } as typeof EXTERNS);
  q.cpu.native.set(LIVE_FN, () => MOVED);
  q.cpu.native.set(SIZE_FN, () => slots);
  q.cpu.native.set(UNCHANGED_FN, () => unchanged);
  /** Slot 25 each time the pact had the pouch kept as it then was. */
  const kept: number[] = [];
  q.cpu.native.set(KEEP_FN, () => {
    kept.push(q.cpu.u32(MOVED + 25 * 4));
    return 0;
  });
  // pouch_slot reaches W where pouch-slots.c moved it, to the bound it wrote.
  q.setLivePouch(MOVED, slots);
  return Object.assign(q, { kept });
}

/** `pouch` in the save's, the hunter's and the live copy's first 24, and `extra` in W past slot 24. */
function loadPouch(q: Quest, pouch: number[], extra: [number, number][] = []) {
  for (const at of [POUCH, HUNTER_POUCH, MOVED]) q.cpu.load(at, pouch);
  for (const [slot, word] of extra) q.cpu.setU32(MOVED + slot * 4, word);
}

/** Health down `by` for a frame (a hit's FUMBLE_HIT is 3): the lines that frame drew. */
const hit = (q: Quest, by: number) => {
  q.cpu.setU16(HUNTER + 0x2e4, q.cpu.u16(HUNTER + 0x2e4) - by);
  return q.frame();
};

/** The gathered item: the test gathering quest's delivery, and what its point gives. */
const FIND = 300;
const POINTS_AT = 0x400;

/** A delivery on map 11 whose first area's point gives FIND; its offers. */
function gathering(q: Quest, n: number) {
  q.setUpQuest(90000 + n, 1, "delivery");
  q.cpu.setU8(HEADER + 0x68, 11);
  q.cpu.setU32(HEADER + 0x1c, 0x200);
  q.cpu.setU32(HEADER + 0x24, 0x380);
  q.cpu.setU32(HEADER + 0x204, POINTS_AT);
  q.cpu.setU16(HEADER + POINTS_AT + 0x12, 10);
  q.cpu.setU32(HEADER + POINTS_AT + 24, 0xbf800000);
  q.cpu.load(HEADER + 0x380, [0x390]);
  q.cpu.load(HEADER + 0x390, [(FIND << 16) | 100, 0xffff]);
  q.settle();
  return offers(q.frame());
}

/** Draws gathering quests until one offers `wanted`; the window last drawn is that quest's. */
function gatheringOffering(q: Quest, wanted: (o: { penalty: string }) => boolean) {
  for (let n = 1; n < 2000; n++) {
    if (gathering(q, n).some(wanted)) return;
  }
  throw new Error("no offer matched");
}

test("Dry refuses a healing item in the live pouch's slot past 24", () => {
  const dry = penalty(/^Dry/);
  const q = pouchQuest(32);
  // A Potion in slot 5, so Dry is offered; slot 0 empty, for the game's own fallback.
  loadPouch(q, [0, 0, 0, 0, 0, 0x0003_0007], [[25, 0x0002_00a3]]); // 2 Herbs at slot 25
  questOffering(dry, 1, "hunt", q);
  take(q, dry);
  assert.deepEqual(q.useSlot(5), { item: 7, count: 0 }, "the first 24 as before");
  assert.deepEqual(q.useSlot(25), { item: 163, count: 0 }, "the live pouch's slot 25");
  assert.equal(q.useSlot(31), null, "an empty slot past 24");
  assert.equal(q.useSlot(32), null, "N itself, the bow's marker, isn't the pouch");
  assert.equal(q.useSlot(0xffff), null, "past the pouch reads the first slot, as the game does");
});

test("with 24 slots Dry doesn't read the live pouch's slot past 24", () => {
  const dry = penalty(/^Dry/);
  const q = pouchQuest(GAME);
  loadPouch(q, [0, 0, 0, 0, 0, 0x0003_0007], [[25, 0x0002_00a3]]);
  questOffering(dry, 1, "hunt", q);
  take(q, dry);
  assert.equal(q.useSlot(25), null, "slot 0 (empty), not W's slot 25");
});

test("without pouch-slots Dry doesn't read a slot past 24 either", () => {
  const dry = penalty(/^Dry/);
  const q = quest();
  for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH]) q.cpu.load(at, [0, 0, 0, 0, 0, 0x0003_0007]);
  questOffering(dry, 1, "hunt", q);
  take(q, dry);
  assert.equal(q.useSlot(25), null, "slot 0 (empty)");
  assert.deepEqual(q.useSlot(5), { item: 7, count: 0 }, "the first 24 still refuse");
});

test("Butterfingers drops a find from the live pouch's slot past 24", () => {
  const fumble = penalty(/^Butterfingers/);
  const q = pouchQuest(32);
  loadPouch(q, [0x000a_0001], [[25, 0x0002_012c]]); // 2 of the find carried in at slot 25
  gatheringOffering(q, fumble);
  take(q, fumble);
  const at = MOVED + 25 * 4;
  for (let k = 0; k < 40; k++) q.frame();
  assert.equal(q.cpu.u32(at), 0x0002_012c, "what was carried in isn't dropped");
  q.cpu.setU32(at, 0x0005_012c); // three more found
  q.frame();
  const lines = hit(q, 10);
  assert.equal(q.cpu.u32(at), 0x0004_012c, "one of the finds at slot 25 is dropped");
  assert.ok(lines.includes("Butterfingers: dropped"));
  assert.ok(
    q.icons().some((i) => i[0] === FIND),
    "with the find's icon",
  );
});

test("Butterfingers leaves a find carried in at a slot past 24", () => {
  const fumble = penalty(/^Butterfingers/);
  const q = pouchQuest(32);
  loadPouch(q, [0x000a_0001], [[25, 0x0002_012c]]);
  gatheringOffering(q, fumble);
  take(q, fumble);
  const at = MOVED + 25 * 4;
  for (let k = 0; k < 40; k++) q.frame();
  for (let k = 0; k < 3; k++) {
    assert.ok(
      !hit(q, 10).includes("Butterfingers: dropped"),
      "nothing more of it than at the seal",
    );
    for (let f = 0; f < 31; f++) q.frame();
  }
  assert.equal(q.cpu.u32(at), 0x0002_012c);
});

test("with 24 slots Butterfingers leaves the live pouch's slot past 24", () => {
  const fumble = penalty(/^Butterfingers/);
  const q = pouchQuest(GAME);
  loadPouch(q, [0x000a_0001], [[25, 0x0005_012c]]);
  gatheringOffering(q, fumble);
  take(q, fumble);
  for (let k = 0; k < 40; k++) q.frame();
  hit(q, 10);
  assert.equal(q.cpu.u32(MOVED + 25 * 4), 0x0005_012c);
});

test("without pouch-slots Butterfingers sees only the first 24", () => {
  const fumble = penalty(/^Butterfingers/);
  const q = quest();
  const pouch = [0x000a_0001];
  for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH]) q.cpu.load(at, pouch);
  // Past the game's 24 slots there: what looks like a find at slot 25 must be left alone.
  const probe = LIVE_POUCH + 25 * 4;
  q.cpu.setU32(probe, 0x0005_012c);
  gatheringOffering(q, fumble);
  take(q, fumble);
  for (let k = 0; k < 40; k++) q.frame();
  hit(q, 10);
  assert.equal(q.cpu.u32(probe), 0x0005_012c);
});

test("Light pack halves a shot stack in the live pouch's slot past 24, into the box", () => {
  const light = penalty(/^Light pack/);
  const q = pouchQuest(32);
  q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
  loadPouch(q, [0x000a_0060], [[25, 0x000a_0060]]); // 10 Normal S Lv1 in slot 0, and in slot 25
  questOffering(light, 1, "hunt", q);
  take(q, light);
  assert.equal(q.cpu.u16(POUCH + 2), 5, "the first 24 as before");
  assert.equal(q.cpu.u16(MOVED + 25 * 4 + 2), 5, "slot 25's stack is halved");
  assert.deepEqual(
    [q.cpu.u16(ITEM_BOX), q.cpu.u16(ITEM_BOX + 2)],
    [NORMAL_S, 10],
    "both lower halves are in the box",
  );
  assert.deepEqual(q.kept, [0x0005_0060], "kept with slot 25 halved");
});

test("Light pack keeps what the item box has no room for, past 24 too", () => {
  const light = penalty(/^Light pack/);
  const q = pouchQuest(32);
  q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
  loadPouch(q, [0x000a_0060], [[25, 0x000a_0060]]);
  // A full box: 1000 slots of 99 Herbs, so neither half finds room.
  q.cpu.load(
    ITEM_BOX,
    Array.from({ length: 1000 }, () => 0x0063_0002),
  );
  questOffering(light, 1, "hunt", q);
  take(q, light);
  assert.equal(q.cpu.u16(POUCH + 2), 10, "the stack stays whole");
  assert.equal(q.cpu.u16(MOVED + 25 * 4 + 2), 10, "so does slot 25's");
  assert.deepEqual([q.cpu.u16(ITEM_BOX), q.cpu.u16(ITEM_BOX + 2)], [2, 99]);
});

test("with 24 slots Light pack leaves a stack past 24", () => {
  const light = penalty(/^Light pack/);
  const q = pouchQuest(GAME);
  q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
  loadPouch(q, [0x000a_0060], [[25, 0x000a_0060]]);
  questOffering(light, 1, "hunt", q);
  take(q, light);
  assert.equal(q.cpu.u16(POUCH + 2), 5);
  assert.equal(q.cpu.u16(MOVED + 25 * 4 + 2), 10, "slot 25 is past the 24");
  assert.deepEqual([q.cpu.u16(ITEM_BOX), q.cpu.u16(ITEM_BOX + 2)], [NORMAL_S, 5]);
});

test("Lost pouch leaves a bowgunner's shots in the live pouch's slot past 24", () => {
  const lost = penalty(/^Lost pouch/);
  const q = pouchQuest(32);
  q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
  // 10 Potions in slot 0; 10 Normal S Lv1 in slot 25, 3 Potions in 26, 2 Antidotes in 27.
  loadPouch(
    q,
    [0x000a_0001],
    [
      [25, 0x000a_0060],
      [26, 0x0003_0001],
      [27, 0x0002_0003],
    ],
  );
  questOffering(lost, 1, "hunt", q);
  take(q, lost);
  assert.equal(q.cpu.u32(MOVED + 25 * 4), 0x000a_0060, "the shots stay");
  assert.equal(q.cpu.u32(MOVED + 26 * 4), 0, "the Potions go");
  assert.equal(q.cpu.u32(MOVED + 27 * 4), 0, "the Antidotes go");
  assert.deepEqual(readBox(q, 2), [
    [1, 13],
    [3, 2],
  ]);
  assert.equal(q.kept.length, 1, "kept without what went");
});

test("no pouch penalty is offered once a slot past 24 has changed", () => {
  const lost = penalty(/^Lost pouch/);
  const offered = (unchanged: number) => {
    const q = pouchQuest(32, unchanged);
    loadPouch(q, [0x000a_0001], [[25, 0x000a_0001]]);
    for (let n = 1; n < 100; n++) if (next(q, n).some(lost)) return true;
    return false;
  };
  assert.ok(offered(1));
  assert.ok(!offered(0));
});

/** The item box's first `n` slots, as [item, amount]. */
const readBox = (q: Quest, n: number) =>
  Array.from({ length: n }, (_, k) => [
    q.cpu.u16(ITEM_BOX + k * 4),
    q.cpu.u16(ITEM_BOX + k * 4 + 2),
  ]);

test("Lost pouch counts a bowgunner's stacks past 24 towards the three it needs", () => {
  const lost = penalty(/^Lost pouch/);
  const offered = (slots: number) => {
    const q = pouchQuest(slots);
    q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
    // Only shots in the first 24; Potions, Antidotes and Mega Potions in slots 25 to 27.
    loadPouch(
      q,
      [0x000a_0060],
      [
        [25, 0x0003_0001],
        [26, 0x0002_0003],
        [27, 0x0001_0004],
      ],
    );
    for (let n = 1; n < 100; n++) if (next(q, n).some(lost)) return true;
    return false;
  };
  assert.ok(offered(32), "32 slots: the three past 24 count");
  assert.ok(!offered(GAME), "24 slots: they're past the pouch");
});

test("No rapid fire, Crag or Clust takes Crag and Clust S from a slot past 24", () => {
  const noShots = penalty(/^No rapid fire, Crag or Clust$/);
  const crag = (5 << 16) | CRAG_S1;
  const clust = (5 << 16) | CLUST_S3;
  const q = pouchQuest(32);
  q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
  loadPouch(q, [crag], [[25, clust]]); // Crag S Lv1 in slot 0, Clust S Lv3 in slot 25
  questOffering(noShots, 1, "hunt", q);
  take(q, noShots);
  assert.equal(q.cpu.u32(MOVED + 25 * 4), 0, "slot 25's Clust S went to the box");
  const box = Array.from({ length: 8 }, (_, k) => q.cpu.u32(ITEM_BOX + k * 4));
  assert.ok(box.includes(clust), `the Clust S in the box: ${box.map((w) => w.toString(16))}`);
  assert.ok(box.includes(crag), "and the first 24's Crag S");
  assert.deepEqual(q.kept, [0], "kept without slot 25's Clust S");
  // What's picked up later is dropped, past 24 too.
  q.cpu.setU32(MOVED + 26 * 4, (3 << 16) | CRAG_S1);
  q.frame();
  assert.equal(q.cpu.u32(MOVED + 26 * 4), 0);
});

test("No rapid fire, Crag or Clust keeps nothing past 24 that the item box had no room for", () => {
  const noShots = penalty(/^No rapid fire, Crag or Clust$/);
  const q = pouchQuest(32);
  q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
  loadPouch(q, [(5 << 16) | CRAG_S1], [[25, (5 << 16) | CLUST_S3]]);
  q.cpu.load(
    ITEM_BOX,
    Array.from({ length: 1000 }, () => 0x0063_0002),
  );
  questOffering(noShots, 1, "hunt", q);
  take(q, noShots);
  assert.deepEqual(q.kept, [0]);
});

test("with 24 slots No rapid fire, Crag or Clust leaves a stack past 24", () => {
  const noShots = penalty(/^No rapid fire, Crag or Clust$/);
  const q = pouchQuest(GAME);
  q.cpu.setU8(HUNTER + 0x4e9, BOWGUN);
  loadPouch(q, [(5 << 16) | CRAG_S1], [[25, (5 << 16) | CLUST_S3]]);
  questOffering(noShots, 1, "hunt", q);
  take(q, noShots);
  assert.equal(q.cpu.u32(MOVED + 25 * 4), (5 << 16) | CLUST_S3);
});
