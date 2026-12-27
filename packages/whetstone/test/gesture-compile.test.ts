// The gestures' compiler (scripts/gestures/compile.ts), on a skeleton shaped as the hunter's.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import { sampleChannel, type Motion, type MotionChannel } from "mhfu-extract/src/models/motion.js";
import { compileGesture, type Gesture, type Reach } from "../scripts/gestures/compile.js";

const PARENTS = [-1, 0, 1, 2, 3, 4, 2, 6, 7, 2, 9, 10, 11, 12, 13, 10, 15, 16, 17, 10, 19];
const PLACES: Record<number, [number, number, number]> = {
  3: [10, -18, 0],
  4: [0, -40, 0],
  5: [0, -36, 0],
  6: [-10, -18, 0],
  7: [0, -40, 0],
  8: [0, -36, 0],
  10: [0, 14, 0],
  11: [4, 20, -2],
  12: [14, 2, 0],
  13: [28, 0, 0],
  14: [26, 0, 0],
  15: [-4, 20, -2],
  16: [-14, 2, 0],
  17: [-28, 0, 0],
  18: [-26, 0, 0],
};
const bones: Bone[] = PARENTS.map((parent, id) => ({
  id,
  parent,
  scale: [1, 1, 1],
  rotation: [0, 0, 0],
  translation: PLACES[id] ?? [0, 0, 0],
  part: id < 9 ? 0 : 1,
}));
const still = (
  property: "rotation" | "translation",
  axis: 0 | 1 | 2,
  value: number,
): MotionChannel => ({
  property,
  axis,
  keys: [{ frame: 0, value, tangentIn: 0, tangentOut: 0 }],
});
const part = (count: number, channels: Record<number, MotionChannel[]>): Motion => ({
  loop: true,
  loopStart: 0,
  frames: 0,
  bones: Array.from({ length: count }, (_, k) => channels[k] ?? []),
});
const stand = [
  part(9, {
    2: [still("translation", 1, 101)],
    3: [still("rotation", 0, -0.2)],
    4: [still("rotation", 0, 0.4)],
    6: [still("rotation", 0, -0.2)],
    7: [still("rotation", 0, 0.4)],
  }),
  part(12, { 3: [still("rotation", 2, -1)], 7: [still("rotation", 2, 1)] }),
] as const;
const at = (channels: MotionChannel[], axis: number, frame: number, property = "rotation") =>
  sampleChannel(channels.find((c) => c.property === property && c.axis === axis)!.keys, frame);

const nod = (more: Partial<Gesture> = {}): Gesture => ({
  name: "nod",
  keys: [
    [0, {}],
    [20, { joints: { HEAD: [30, 0, 0] } }],
    [40, { joints: { HEAD: [30, 0, 0] } }],
    [60, {}],
  ],
  ...more,
});

test("only the joints named move, and the rest stay as they stood", () => {
  const { legs, upper } = compileGesture(nod(), bones, stand);
  assert.equal(upper.frames, 60);
  assert.equal(upper.loop, false);
  assert.equal(at(legs.bones[2]!, 1, 30, "translation"), 101);
  assert.equal(at(upper.bones[7]!, 2, 30), 1);
  assert.ok(Math.abs(at(upper.bones[11]!, 0, 20) - Math.PI / 6) < 1e-9);
});

test("a hold is still, and nothing overshoots", () => {
  const { upper } = compileGesture(nod(), bones, stand);
  for (let f = 0; f <= 60; f += 2) {
    const x = at(upper.bones[11]!, 0, f);
    assert.ok(x > -1e-9 && x < Math.PI / 6 + 1e-9, `${x} at ${f}`);
    if (f >= 20 && f <= 40) assert.ok(Math.abs(x - Math.PI / 6) < 1e-9);
  }
});

test("a gesture that loops says where to", () => {
  const { upper } = compileGesture(nod({ loopTo: 20 }), bones, stand);
  assert.deepEqual([upper.loop, upper.loopStart], [true, 20]);
});

test("either hand gets to where it's sent", () => {
  const reach = (side: 1 | -1): Reach => ({
    wrist: [side * 17, 40, 10],
    elbow: [side, 0, 0.3],
    fingers: [-side * 0.8, 0.6, 0],
    palm: [-side * 0.4, -0.6, 0.6],
  });
  const { misses } = compileGesture(
    {
      name: "both",
      keys: [
        [0, {}],
        [20, { leftHand: reach(1), rightHand: reach(-1) }],
      ],
    },
    bones,
    stand,
  );
  assert.equal(misses.length, 2);
  for (const miss of misses) assert.ok(miss < 2, `${miss} units off`);
});

test("the hips move and the feet stay: the knees bend to it", () => {
  const { legs, misses } = compileGesture(
    {
      name: "dip",
      keys: [
        [0, {}],
        [20, { hips: [0, -5, 0] }],
        [40, {}],
      ],
    },
    bones,
    stand,
  );
  assert.equal(at(legs.bones[2]!, 1, 20, "translation"), 96);
  assert.equal(misses.length, 2);
  for (const miss of misses) assert.ok(miss < 0.2, `${miss} units off`);
  for (const knee of [4, 7]) assert.ok(at(legs.bones[knee]!, 0, 20) > 0.45);
  assert.equal(at(legs.bones[4]!, 0, 40), 0.4);
});

test("keys go forward from 0, on even frames, on the hunter's skeleton", () => {
  for (const frames of [
    [2, 20],
    [0, 21],
    [0, 20, 20],
  ])
    assert.throws(
      () => compileGesture({ name: "bad", keys: frames.map((f) => [f, {}]) }, bones, stand),
      /is at frame/,
    );
  assert.throws(() => compileGesture(nod(), bones.slice(1), stand), /20 joints/);
});
