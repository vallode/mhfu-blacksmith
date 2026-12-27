// Giving a drafted gesture a real motion's body (src/gestures/breathe.ts,
// and scripts/gestures/borrow.ts, which finds and judges them).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import type { Quat } from "mhfu-extract/src/models/animation.js";
import type { Motion, MotionChannel } from "mhfu-extract/src/models/motion.js";
import { findBodies, judge } from "../scripts/gestures/borrow.js";
import { borrowBody, poseAt, type Pair } from "../src/gestures/breathe.js";

const PARENTS = [-1, 0, 1, 2, 3, 4, 2, 6, 7, 2, 9, 10, 11, 12, 13, 10, 15, 16, 17, 10, 19];
const bones: Bone[] = PARENTS.map((parent, id) => ({
  id,
  parent,
  scale: [1, 1, 1],
  rotation: [0, 0, 0],
  translation: id ? [id >= 15 ? -10 : 10, 5, 0] : [0, 0, 0],
  part: id < 9 ? 0 : 1,
}));
const HEAD = 20;
const RIGHT_ARM = 16;
/** Joints turned about x, each by its angle at even steps of the motion. */
const pair = (frames: number, turns: Record<number, number[]>): Pair => {
  const channels = (j: number): MotionChannel[] => {
    const values = turns[j] ?? [0, 0];
    const gap = frames / (values.length - 1);
    return [
      {
        property: "rotation",
        axis: 0,
        keys: values.map((value, k) => ({ frame: k * gap, value, tangentIn: 0, tangentOut: 0 })),
      },
    ];
  };
  const part = (from: number, to: number): Motion => ({
    loop: false,
    loopStart: 0,
    frames,
    bones: Array.from({ length: to - from }, (_, k) => channels(from + k)),
  });
  return [part(0, 9), part(9, 21)];
};
const turnOf = (motion: Pair, joint: number, frame: number) => {
  const [x, , , w] = poseAt(motion, bones, frame).turn[joint] as Quat;
  return 2 * Math.atan2(x, w);
};
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.02, `${a}, not ${b}`);

const draft = pair(120, { [RIGHT_ARM]: [0, 1, 1, 1, 0] });
const same = { name: "same", motion: pair(200, { [RIGHT_ARM]: [0, 0, 1, 1, 0, 0] }) };
const other = { name: "other", motion: pair(200, { [RIGHT_ARM]: [-2, -2, -2] }) };
const short = { name: "short", motion: pair(60, {}) };

test("the motion most like the draft comes first, and one too short isn't there", () => {
  const found = findBodies(draft, bones, [other, short, same]);
  assert.deepEqual(
    found.map((m) => m.source.name),
    ["same", "other"],
  );
});

const CHEST = 10;
const facing = (motion: Pair, joints: number[], frame: number) =>
  joints.reduce((sum, j) => sum + turnOf(motion, j, frame), 0);
const TO_HEAD = [2, 9, CHEST, 19, HEAD];
const TO_ARM = [2, 9, CHEST, 15, RIGHT_ARM];
const nodding = {
  name: "nodding",
  motion: pair(120, {
    3: [0.2, 0.6, 0.6],
    [CHEST]: [0.1, 0.7, 0.7],
    [HEAD]: [0, 0.8, 0.8],
    [RIGHT_ARM]: [-1, -1],
  }),
};
const match = { source: nodding, from: 0, rate: 1, cost: 0 };

test("the legs move as the motion's do and the back takes a share, but the head and arms hold", () => {
  const made = borrowBody(draft, match, bones, { legs: 1, back: 0.5, head: 0, arms: 0 });
  near(turnOf(made, 3, 60), 0.4);
  near(turnOf(made, CHEST, 60), 0.3);
  near(facing(made, TO_HEAD, 60), 0);
  near(facing(made, TO_ARM, 60), 1);
  const { head, knees } = judge(made, draft, bones);
  assert.ok(head < 1);
  assert.equal(Math.round(knees), 0);
});

test("a head's share lets it go with the back, by no more than that", () => {
  const made = borrowBody(draft, match, bones, { legs: 1, back: 0.5, head: 0.5, arms: 0 });
  near(facing(made, TO_HEAD, 60), 0.15);
  near((judge(made, draft, bones).head * Math.PI) / 180, 0.15);
});

test("both ends are the draft's stand", () => {
  const made = borrowBody(draft, match, bones);
  for (const end of [0, 120]) for (const j of [3, CHEST, HEAD]) near(turnOf(made, j, end), 0);
});

test("a turn past half way round goes on, not back the long way", () => {
  const spin = { name: "spin", motion: pair(120, { 3: [0, 2, 4, 6] }) };
  const [legs] = borrowBody(draft, { source: spin, from: 0, rate: 1, cost: 0 }, bones);
  const { keys } = legs.bones[3]!.find((c) => c.axis === 0)!;
  keys.slice(1).forEach((k, i) => assert.ok(Math.abs(k.value - keys[i]!.value) < Math.PI));
});

test("a knee bent past the draft's and hips off their place are told", () => {
  const sway: MotionChannel = {
    property: "translation",
    axis: 0,
    keys: [0, 60, 120].map((frame) => ({
      frame,
      value: frame === 60 ? 18 : 10,
      tangentIn: 0,
      tangentOut: 0,
    })),
  };
  const [legs, upper] = pair(120, { 4: [0, 0.5, 0] });
  legs.bones[2]!.push(sway);
  const { knees, sway: off } = judge([legs, upper], draft, bones);
  near(off, 8);
  near((knees * Math.PI) / 180, 0.5);
});

test("a gesture that loops still does with a body under it", () => {
  const [legs, upper] = draft;
  const looping: Pair = [legs, upper].map((m) => ({ ...m, loop: true, loopStart: 40 })) as [
    Motion,
    Motion,
  ];
  const [match] = findBodies(looping, bones, [same]);
  for (const part of borrowBody(looping, match!, bones))
    assert.deepEqual([part.loop, part.loopStart], [true, 40]);
  for (const part of borrowBody(draft, match!, bones)) assert.equal(part.loop, false);
});
