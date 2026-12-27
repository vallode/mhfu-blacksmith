import assert from "node:assert/strict";
import { test } from "node:test";
import { BinaryReader } from "../src/binary/reader.js";
import { readMotion, type Motion, type MotionChannel } from "../src/models/motion.js";
import { writeMotion } from "../src/models/motion-write.js";

const RAW_TURN = Math.PI / 0x2000;
const turn = (axis: 0 | 1 | 2, ...keys: [frame: number, raw: number][]): MotionChannel => ({
  property: "rotation",
  axis,
  keys: keys.map(([frame, raw]) => ({
    frame,
    value: raw * RAW_TURN,
    tangentIn: -3 * RAW_TURN,
    tangentOut: 7 * RAW_TURN,
  })),
});
const place: MotionChannel = {
  property: "translation",
  axis: 1,
  keys: [{ frame: 0, value: 101.75, tangentIn: 0, tangentOut: 0.0625 }],
};
const motion = (bones: MotionChannel[][], loop = false, loopStart = 0): Motion => ({
  loop,
  loopStart,
  frames: Math.max(0, ...bones.flat().map((c) => c.keys.at(-1)?.frame ?? 0)),
  bones,
});

test("a motion reads back as it was written", () => {
  const made = motion(
    [[], [turn(0, [0, -0x8000], [40, 0x7fff]), place], [turn(2, [6, 5])]],
    true,
    20,
  );
  const written = writeMotion(made);
  assert.deepEqual(readMotion(new BinaryReader(written), 0), made);
  assert.equal(written.readUInt32LE(8), written.length);
});

test("channels go in the order of their bits", () => {
  const [a, b] = [turn(0, [0, 1]), turn(2, [0, 2])];
  assert.deepEqual(writeMotion(motion([[place, b, a]])), writeMotion(motion([[a, b, place]])));
});

test("two keys may share a frame, as some of the game's do, but not go back", () => {
  writeMotion(motion([[turn(1, [40, 1], [40, 2])]]));
  assert.throws(() => writeMotion(motion([[turn(1, [40, 1], [38, 2])]])), /before the last one/);
});

test("what the format can't hold is refused", () => {
  assert.throws(() => writeMotion(motion([[turn(0, [0, 0x8000])]])), /out of range/);
  assert.throws(() => writeMotion(motion([[turn(0, [0, NaN])]])), /out of range/);
  assert.throws(() => writeMotion(motion([[turn(0)]])), /no keys/);
  assert.throws(
    () => writeMotion(motion([[turn(0, [0, 1]), turn(0, [0, 2])]])),
    /same channel twice/,
  );
});
