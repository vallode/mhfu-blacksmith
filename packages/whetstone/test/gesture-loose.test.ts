// What keeps a gesture from freezing: loose joints (scripts/gestures/flow.ts) and the idle under it (src/gestures/breathe.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import { sampleChannel, type Motion } from "mhfu-extract/src/models/motion.js";
import { stillOf } from "../scripts/gestures/borrow.js";
import { borrowBody, idleUnder, poseAt, type Pair } from "../src/gestures/breathe.js";
import { flowing } from "../scripts/gestures/flow.js";

const HAND = 5;
const CHEST = 1;
const HEAD = 11;
/** Every joint turns to 1 between frames 40 and 60, on both X and Y, and stays. */
const motion = (bones: number, more: Partial<Motion> = {}): Motion => ({
  loop: false,
  loopStart: 0,
  frames: 200,
  bones: Array.from({ length: bones }, () =>
    ([0, 1] as const).map((axis) => ({
      property: "rotation" as const,
      axis,
      keys: [0, 40, 60, 200].map((frame) => ({
        frame,
        value: frame > 40 ? 1 : 0,
        tangentIn: 0,
        tangentOut: 0,
      })),
    })),
  ),
  ...more,
});
const draft: Pair = [motion(9), motion(12)];
const highest = (m: Motion, bone: number, axis = 0) =>
  Math.max(
    ...Array.from({ length: 101 }, (_, k) => sampleChannel(m.bones[bone]![axis]!.keys, k * 2)),
  );

test("a loose hand swings past and settles; the head hardly does, and the chest never", () => {
  const [, upper] = flowing(draft, true);
  assert.ok(highest(upper, HAND) > 1.05);
  assert.ok(highest(upper, HEAD) < 1.03);
  assert.ok(highest(upper, CHEST) < 1.01);
  assert.ok(highest(upper, HEAD, 1) < 1.01);
  assert.ok(Math.abs(sampleChannel(upper.bones[HAND]![0]!.keys, 200) - 1) < 1e-6);
  assert.ok(highest(flowing(draft)[1], HAND) < 1.01);
});

const bones: Bone[] = Array.from({ length: 21 }, (_, id) => ({
  id,
  parent: id - 1,
  scale: [1, 1, 1],
  rotation: [0, 0, 0],
  translation: [0, 5, 0],
  part: id < 9 ? 0 : 1,
}));
/** 60 frames, leaning out and back. */
const sway = (count: number): Motion => ({
  loop: true,
  loopStart: 0,
  frames: 60,
  bones: Array.from({ length: count }, (_, k) =>
    k === 0
      ? [
          {
            property: "rotation" as const,
            axis: 0 as const,
            keys: [0, 30, 60].map((frame) => ({
              frame,
              value: frame === 30 ? 0.4 : 0,
              tangentIn: 0,
              tangentOut: 0,
            })),
          },
        ]
      : [],
  ),
});
const idle = { name: "idle", motion: [sway(9), sway(12)] as Pair };

test("the idle comes round to its start as the gesture ends, and moves until then", () => {
  const under = idleUnder(idle, 200);
  assert.equal((under.from + 200) % 60, 0);
  assert.equal(idleUnder(idle, 120).from, 0);
  const flat = (count: number): Motion => ({
    ...motion(count),
    bones: Array.from({ length: count }, () => []),
  });
  const made = borrowBody([flat(9), flat(12)], under, bones);
  const lean = (f: number) => poseAt(made, bones, f).turn[0]![0];
  assert.ok(Math.abs(lean(200)) < 1e-3);
  assert.ok(lean(180) > 0.05, "eased out before the end");
  assert.throws(() => idleUnder({ ...idle, motion: draft }, 200), /doesn't loop/);
});

test("a freeze is told from a move", () => {
  assert.equal(stillOf([sway(9), sway(12)], bones) < 20, true);
  assert.ok(stillOf(draft, bones) >= 130);
});
