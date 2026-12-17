/** The model viewer's frame arithmetic and weapon grip (lib/model-viewer/frames.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MathUtils } from "three";
import {
  frameAt,
  GRIP_OFF,
  GRIP_ON,
  GRIP_SLIDE,
  gripWeight,
  lastFrame,
  smoothstep,
  stepFrames,
  wrapTime,
} from "../src/lib/model-viewer/frames";

test("frameAt reads a stepped-to frame as that frame, not a hair before it", () => {
  assert.equal(frameAt(7 / 60), 7);
  assert.equal(Math.floor(frameAt(7 / 60)), 7);
  assert.equal(frameAt(0.5), 30);
  assert.equal(frameAt(0), 0);
});

test("lastFrame rounds down a motion's length in frames", () => {
  assert.equal(lastFrame(1), 60);
  assert.equal(lastFrame(1.01), 60);
});

test("stepFrames steps from the frame shown", () => {
  assert.deepEqual(stepFrames(10 / 60, 1, 1), { from: 10, to: 11 });
  assert.deepEqual(stepFrames(10.6 / 60, 1, -1), { from: 10, to: 9 });
});

test("stepFrames stays at or after the first frame", () => {
  assert.deepEqual(stepFrames(2 / 60, 1, -5), { from: 2, to: 0 });
});

test("stepFrames stays at or before the last frame", () => {
  assert.deepEqual(stepFrames(58 / 60, 1, 5), { from: 58, to: 60 });
});

test("stepFrames counts from the last frame when the time is past it", () => {
  assert.deepEqual(stepFrames(1.5, 1, -1), { from: 60, to: 59 });
});

test("wrapTime keeps a time within a loop, either way", () => {
  assert.equal(wrapTime(0.25, 1), 0.25);
  assert.equal(wrapTime(1.25, 1), 0.25);
  assert.equal(wrapTime(-0.25, 1), 0.75);
});

test("smoothstep is three.js's on each side of and within its edges", () => {
  for (const x of [-1, 8, 10, 12, 16, 20])
    assert.equal(smoothstep(x, 8, 16), MathUtils.smoothstep(x, 8, 16), `at ${x}`);
  assert.equal(smoothstep(8, 8, 16), 0);
  assert.equal(smoothstep(16, 8, 16), 1);
  assert.equal(smoothstep(12, 8, 16), 0.5);
});

test("gripWeight: a fist on the handle line hands the weapon over wholly", () => {
  assert.equal(gripWeight({ x: 1, y: 2, z: 3 }, [1, 2, 3]), 1);
  assert.equal(gripWeight({ x: 1, y: 2, z: 3 + GRIP_ON }, [1, 2, 3]), 1);
});

test("gripWeight: the fist can slide along the handle", () => {
  assert.equal(gripWeight({ x: 0, y: 0, z: GRIP_SLIDE + GRIP_ON }, [0, 0, 0]), 1);
  assert.equal(gripWeight({ x: 0, y: 0, z: -(GRIP_SLIDE + GRIP_ON) }, [0, 0, 0]), 1);
  assert.equal(gripWeight({ x: 0, y: 0, z: GRIP_SLIDE + GRIP_OFF }, [0, 0, 0]), 0);
});

test("gripWeight: a fist off the handle leaves the weapon in its own hand", () => {
  assert.equal(gripWeight({ x: GRIP_OFF, y: 0, z: 0 }, [0, 0, 0]), 0);
  assert.equal(gripWeight({ x: 0, y: GRIP_OFF + 5, z: 0 }, [0, 0, 0]), 0);
});

test("gripWeight blends between the two", () => {
  assert.equal(gripWeight({ x: (GRIP_ON + GRIP_OFF) / 2, y: 0, z: 0 }, [0, 0, 0]), 0.5);
});
