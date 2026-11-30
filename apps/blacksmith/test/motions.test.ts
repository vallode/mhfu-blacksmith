import assert from "node:assert/strict";
import { test } from "node:test";
import { inPlace, parseMotions, rootPath, underneath, type MotionClip } from "../src/lib/motions";

/** A motions file (before gzip) as mhfu-extract's motion-pack.ts writes it. */
function motionsFile(): Uint8Array {
  const bytes: number[] = [..."MHM2"].map((c) => c.charCodeAt(0));
  const u8 = (v: number) => bytes.push(v & 0xff);
  const u16 = (v: number) => bytes.push(v & 0xff, (v >> 8) & 0xff);
  u16(1); // clips
  u16(2); // slot
  u16(60); // frames
  u8(1); // loop
  u16(15); // loop start
  u8(2); // covers bones 0 and 1
  u8(0);
  u8(1);
  u16(2); // tracks
  u8(0);
  u8(1);
  u16(2); // bone 0 rotation, 2 keys
  u8(1);
  u8(0);
  u16(2); // bone 1 translation, 2 keys
  u8(0);
  u8(30); // rotation frames 0, 30
  u8(0);
  u8(255);
  u16(300); // translation frames 0, 300
  [0, 0, 0, 0x7fff, 0, 0x7fff, 0, -0x7fff].forEach(u16); // rotation deltas
  [16, 32, -48, 0, 0, 16].forEach(u16); // translation deltas, 1/16
  return Uint8Array.from(bytes);
}

test("parseMotions reads tracks back from their delta-coded keys", () => {
  const [clip, ...rest] = parseMotions(motionsFile());
  assert.equal(rest.length, 0);
  assert.equal(clip!.slot, 2);
  assert.equal(clip!.duration, 1);
  assert.equal(clip!.loop, true);
  assert.equal(clip!.loopStart, 0.25);
  assert.deepEqual(clip!.bones, [0, 1]);
  const [turn, move] = clip!.tracks;
  assert.equal(turn!.path, "rotation");
  assert.deepEqual([...turn!.times], [0, 0.5]);
  assert.deepEqual([...turn!.values], [0, 0, 0, 1, 0, 1, 0, 0]);
  assert.equal(move!.bone, 1);
  assert.deepEqual([...move!.times], [0, 5]);
  assert.deepEqual([...move!.values], [1, 2, -3, 1, 2, -2]);
});

test("parseMotions rejects another file and trailing bytes", () => {
  assert.throws(() => parseMotions(new TextEncoder().encode("glTF....")), /Not a motions file/);
  assert.throws(() => parseMotions(Uint8Array.from([...motionsFile(), 0])), /trailing/);
});

test("inPlace pins the hips' horizontal position to the bind pose, not deeper bones", () => {
  const track = (bone: number) => ({
    bone,
    path: "translation" as const,
    times: Float32Array.of(0, 1),
    values: Float32Array.of(0, 5, 0, 100, 6, 200),
  });
  const clip: MotionClip = {
    slot: 0,
    duration: 1,
    loop: false,
    loopStart: 0,
    tracks: [track(1), track(2)],
  };
  const parents = [-1, 0, 1];
  const [hips, tail] = inPlace(
    clip,
    (bone) => parents[bone]!,
    () => [3, 4, 7],
  ).tracks;
  assert.deepEqual([...hips!.values], [3, 5, 7, 3, 6, 7]);
  assert.deepEqual([...tail!.values], [0, 5, 0, 100, 6, 200]);
  assert.deepEqual([...clip.tracks[0]!.values], [0, 5, 0, 100, 6, 200], "input untouched");
});

test("underneath plays the base motion on the bones a part motion doesn't cover", () => {
  const track = (bone: number) => ({
    bone,
    path: "rotation" as const,
    times: Float32Array.of(0),
    values: Float32Array.of(0, 0, 0, 1),
  });
  const base: MotionClip = {
    slot: 1,
    duration: 3,
    loop: true,
    loopStart: 0,
    tracks: [track(1), track(5), track(6)],
  };
  const head: MotionClip = { ...base, slot: 20, bones: [5, 6, 7], tracks: [track(5)] };
  assert.deepEqual(
    underneath(head, base)!.tracks.map((t) => t.bone),
    [1],
  );
  assert.equal(underneath(base, base), null, "a whole-body motion");
});

/** A one-second monster motion whose root bone (bone 1) walks 600 units forward. */
const walk: MotionClip = {
  slot: 3,
  duration: 1,
  loop: false,
  loopStart: 0,
  tracks: [
    {
      bone: 1,
      path: "translation",
      times: new Float32Array([0, 1]),
      values: new Float32Array([0, 50, 0, 0, 50, 600]),
    },
  ],
};

test("rootPath moves the model where the root bone walks, and pins the bone across the ground", () => {
  const { clip, path } = rootPath(walk, [5, 0, 7]);
  assert.deepEqual([...clip.tracks[0]!.values], [5, 50, 7, 5, 50, 7]);
  const last = path.times.length - 1;
  assert.equal(path.times[last], 1);
  assert.deepEqual([path.positions[0], path.positions[2]], [-5, -7]);
  assert.ok(Math.abs(path.positions[last * 3 + 2]! - 593) < 1e-3);
  assert.equal(path.yaw[last], 0);
});

test("rootPath turns the walk as the game turns the monster", () => {
  // Facing a quarter turn left (+X) from the start: the walk goes along +X.
  const turned = rootPath(walk, [0, 0, 0], { slot: 3, yaw: [90, 90] }).path;
  const last = turned.times.length - 1;
  assert.ok(Math.abs(turned.positions[last * 3]! - 600) < 1e-3);
  assert.ok(Math.abs(turned.positions[last * 3 + 2]!) < 1e-3);
  assert.ok(Math.abs(turned.yaw[last]! - Math.PI / 2) < 1e-6);
  // A turn with no travel: the yaw keeps its last value past the end of `yaw`.
  const spin = rootPath({ ...walk, tracks: [] }, [0, 0, 0], { slot: 3, yaw: [0, -10, -20] }).path;
  assert.ok(Math.abs(spin.yaw[spin.yaw.length - 1]! + (20 * Math.PI) / 180) < 1e-6);
  assert.equal(spin.positions[spin.positions.length - 1], 0);
});
