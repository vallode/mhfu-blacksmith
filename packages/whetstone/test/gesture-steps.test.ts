// The gestures' footwork (scripts/gestures/steps.ts), on legs shaped as the hunter's.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import {
  multiplyMatrices,
  transform,
  type Mat4,
  type Vec3,
} from "mhfu-extract/src/models/animation.js";
import { sampleChannel, type Motion } from "mhfu-extract/src/models/motion.js";
import { compileGesture, local, type Gesture } from "../scripts/gestures/compile.js";
import { flowing } from "../scripts/gestures/flow.js";
import { footAt, stepped } from "../scripts/gestures/steps.js";

const PARENTS = [-1, 0, 1, 2, 3, 4, 2, 6, 7, 2, 9, 10, 11, 12, 13, 10, 15, 16, 17, 10, 19];
const PLACES: Record<number, Vec3> = {
  2: [0, 101, 0],
  3: [10, -10, 0],
  4: [0, -42, 0],
  5: [0, -40, 0],
  6: [-10, -10, 0],
  7: [0, -42, 0],
  8: [0, -40, 0],
};
const bones: Bone[] = PARENTS.map((parent, id) => ({
  id,
  parent,
  scale: [1, 1, 1],
  rotation: [0, 0, 0],
  translation: PLACES[id] ?? [0, 5, 0],
  part: id < 9 ? 0 : 1,
}));
const bent = { 3: -0.25, 4: 0.5, 5: -0.25, 6: -0.25, 7: 0.5, 8: -0.25 } as Record<number, number>;
const part = (from: number, count: number): Motion => ({
  loop: true,
  loopStart: 0,
  frames: 0,
  bones: Array.from({ length: count }, (_, k) => {
    const value = bent[from + k];
    return value === undefined
      ? []
      : [
          {
            property: "rotation" as const,
            axis: 0 as const,
            keys: [{ frame: 0, value, tangentIn: 0, tangentOut: 0 }],
          },
        ];
  }),
});
const stand = [part(0, 9), part(9, 12)] as const;

const walk: Gesture = {
  name: "walk",
  steps: [{ foot: "right", from: 20, to: 40, place: [-6, -14], turn: 30 }],
  keys: [
    [0, {}],
    [30, { hips: [3, -5, -4], turn: 20 }],
    [52, { hips: [2, -5, -5], turn: 10 }],
    [70, { hips: [0, -3, -6], heels: 20 }],
    [100, {}],
  ],
};
const { legs, upper } = compileGesture(walk, bones, stand);
const [made] = stepped(walk, flowing([legs, upper]), bones, stand);
/** A foot's ankle, and a point `ahead` of it. */
const foot = (thigh: number, frame: number, ahead = 0) => {
  const m = [0, 1, 2, thigh, thigh + 1, thigh + 2]
    .map((j): Mat4 => {
      const [r, p] = [[0, 0, 0] as Vec3, [...bones[j]!.translation] as Vec3];
      for (const c of made.bones[j]!)
        (c.property === "rotation" ? r : p)[c.axis] = sampleChannel(c.keys, frame);
      return local({ ...bones[j]!, translation: p }, r);
    })
    .reduce((a, b) => multiplyMatrices(a, b));
  return transform(m, [0, 0, ahead], 1);
};
const apart = (a: Vec3, b: Vec3) => Math.hypot(...a.map((v, k) => v - b[k]!));

test("the standing foot stays put, whatever the hips do", () => {
  const stood = foot(3, 0);
  for (let f = 0; f <= 50; f += 2) assert.ok(apart(foot(3, f), stood) < 0.8, `at ${f}`);
});

test("the other is carried to its place, turns there and stays", () => {
  const stood = foot(6, 0);
  assert.ok(apart(foot(6, 18), stood) < 0.8);
  assert.ok(foot(6, 30)[1] > stood[1] + 3, "never lifted");
  const landed = foot(6, 44);
  assert.ok(apart(landed, [stood[0] - 6, stood[1], stood[2] - 14]) < 1);
  const toe = foot(6, 44, 10);
  const turned = (Math.atan2(toe[0] - landed[0], toe[2] - landed[2]) * 180) / Math.PI;
  assert.ok(Math.abs(turned - 30) < 3, `${turned}`);
});

test("on its toes, both ankles are up and the toes are not", () => {
  for (const thigh of [3, 6]) {
    assert.ok(foot(thigh, 70)[1] > foot(thigh, 0)[1] + 2);
    assert.ok(foot(thigh, 70, 12)[1] < foot(thigh, 70)[1]);
  }
});

test("a foot's next step starts where its last ended, and no step leaves it in the stand", () => {
  const twice: Gesture = {
    ...walk,
    steps: [...walk.steps!, { foot: "right", from: 60, to: 80, place: [0, 0] }],
  };
  assert.deepEqual([footAt(twice, "right", 50).x, footAt(twice, "right", 50).turn], [-6, 30]);
  assert.ok(Math.abs(footAt(twice, "right", 90).z) < 1e-9);
  assert.equal(footAt(twice, "left", 50).x, 0);
  assert.equal(footAt({ ...walk, steps: undefined }, "right", 50).z, 0);
});
