/** The motion controls' lists (lib/model-viewer/motion-lists.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { motionLists } from "../src/lib/model-viewer/motion-lists";
import type { MotionState } from "../src/lib/model-viewer/types";

const motion = (index: number, slots: number[], more: Partial<MotionState> = {}): MotionState => ({
  count: slots.length,
  index,
  slot: slots[index]!,
  frames: 60,
  longestFrames: 60,
  playing: true,
  slots,
  ...more,
});

// Slots 0, 2 and 4 move; 1 and 3 attack.
const slots = [0, 1, 2, 3, 4];
const attackSlots = new Set([1, 3]);

test("no motions: no lists, and nowhere to go", () => {
  const { lists, active, go } = motionLists(null, attackSlots, {});
  assert.deepEqual(lists, []);
  assert.equal(active, "all");
  assert.equal(go("all", 0), null);
});

test("the hunter's named motions are one list", () => {
  const named = motion(2, slots, { motions: slots.map(() => ({ kind: "idle" as const })) });
  const { lists, active } = motionLists(named, attackSlots, {});
  assert.deepEqual(lists, [{ kind: "all", position: 2, count: 5 }]);
  assert.equal(active, "all");
});

test("without attacks, one list", () => {
  const { lists, active, go } = motionLists(motion(1, slots), new Set(), {});
  assert.deepEqual(lists, [{ kind: "all", position: 1, count: 5 }]);
  assert.equal(active, "all");
  assert.deepEqual(go("all", 7), { index: 7 });
});

test("when every motion attacks, one list", () => {
  const { lists } = motionLists(motion(0, [1, 3]), attackSlots, {});
  assert.deepEqual(lists, [{ kind: "all", position: 0, count: 2 }]);
});

test("moves and attacks split into two lists, at the motion shown", () => {
  const { lists, active } = motionLists(motion(3, slots), attackSlots, {});
  assert.equal(active, "attacks");
  assert.deepEqual(lists, [
    { kind: "moves", position: 0, count: 3 },
    { kind: "attacks", position: 1, count: 2 },
  ]);
});

test("the other list stands at the motion it last showed", () => {
  const { lists, active } = motionLists(motion(1, slots), attackSlots, { moves: 4 });
  assert.equal(active, "attacks");
  assert.deepEqual(lists[0], { kind: "moves", position: 2, count: 3 });
  assert.deepEqual(lists[1], { kind: "attacks", position: 0, count: 2 });
});

test("a list it last showed nothing in, or a motion no longer in it, stands at its start", () => {
  const { lists } = motionLists(motion(1, slots), attackSlots, { moves: 3 });
  assert.equal(lists[0]!.position, 0);
});

test("going within the list shown selects its motion, wrapping", () => {
  const { go } = motionLists(motion(2, slots), attackSlots, {});
  assert.deepEqual(go("moves", 2), { index: 4 });
  assert.deepEqual(go("moves", 3), { index: 0 });
  assert.deepEqual(go("moves", -1), { index: 4 });
});

test("going to the other list remembers the motion shown in its own", () => {
  const { go } = motionLists(motion(2, slots), attackSlots, {});
  assert.deepEqual(go("attacks", 1), { index: 3, remember: { group: "moves", index: 2 } });
});

test("going to `all` while split selects by index", () => {
  const { go } = motionLists(motion(2, slots), attackSlots, {});
  assert.deepEqual(go("all", 1), { index: 1 });
});
