import assert from "node:assert/strict";
import { test } from "node:test";
import { findFreeSlot } from "../src/patches/pact.js";
import {
  QUEST,
  TABLES,
  REWARD_BOX,
  EQUIPMENT_BOX,
  EXTERNS,
  FREE_SLOT_FN,
  FREE_SLOT_EU,
  LARGE,
  LEVEL_FN,
  POOL,
  DEFAULT_DROPS,
  ANY_LEVEL,
  quest,
  Quest,
  offers,
  seal,
  take,
  next,
  questOffering,
  penalty,
  reward,
  amount,
  weightOf,
  jackpot,
  left,
} from "./pact-harness.js";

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
