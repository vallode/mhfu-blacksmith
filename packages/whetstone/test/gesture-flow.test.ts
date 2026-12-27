// The gestures' easing (scripts/gestures/flow.ts) and the idle under them (src/gestures/breathe.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { sampleChannel, type Motion } from "mhfu-extract/src/models/motion.js";
import { goneRound } from "../src/gestures/breathe.js";
import { flowing } from "../scripts/gestures/flow.js";

const HEAD = 11;
const HAND = 7;
const CHEST = 1;
const values = [0, 0, 0, 0, 1, -1, 0, 0, 0, 0, 0];
const motion = (bones: number, more: Partial<Motion> = {}): Motion => ({
  loop: false,
  loopStart: 0,
  frames: 200,
  bones: Array.from({ length: bones }, () => [
    {
      property: "rotation" as const,
      axis: 0 as const,
      keys: values.map((value, k) => ({ frame: k * 20, value, tangentIn: 0, tangentOut: 0 })),
    },
  ]),
  ...more,
});
const samples = (m: Motion, bone: number) =>
  Array.from({ length: m.frames / 2 + 1 }, (_, k) => sampleChannel(m.bones[bone]![0]!.keys, k * 2));
const pull = (v: number[]) =>
  Math.max(...v.slice(2).map((c, k) => Math.abs(c - 2 * v[k + 1]! + v[k]!)));
const top = (v: number[]) => v.indexOf(Math.max(...v));

test("a turn starts and stops softer, and still gets most of the way", () => {
  const raw = motion(12);
  const [, upper] = flowing([motion(9), raw]);
  for (const bone of [CHEST, HAND, HEAD]) {
    const [was, now] = [samples(raw, bone), samples(upper, bone)];
    assert.ok(pull(now) < pull(was) * 0.95, `bone ${bone}: ${pull(now)} of ${pull(was)}`);
    assert.ok(Math.max(...now) > 0.8);
  }
});

test("the head comes after the chest, and the hands get closest to their keys", () => {
  const [, upper] = flowing([motion(9), motion(12)]);
  const [chest, hand, head] = [CHEST, HAND, HEAD].map((b) => samples(upper, b));
  assert.ok(top(head!) > top(chest!));
  assert.ok(Math.max(...hand!) > Math.max(...chest!));
});

test("both ends stay as they were", () => {
  for (const m of flowing([motion(9), motion(12)]))
    for (let bone = 0; bone < m.bones.length; bone++) {
      const v = samples(m, bone);
      assert.ok(Math.abs(v[0]!) < 1e-6 && Math.abs(v.at(-1)!) < 1e-6);
    }
});

test("a looping motion goes round until it's long enough, and any other is left alone", () => {
  const loop = [motion(9, { loop: true }), motion(12, { loop: true })] as const;
  const [legs] = goneRound(loop, 500);
  assert.equal(legs.frames, 600);
  assert.equal(sampleChannel(legs.bones[0]![0]!.keys, 480), 1);
  const once = [motion(9), motion(12)] as const;
  assert.equal(goneRound(once, 500), once);
  const late = [motion(9, { loop: true, loopStart: 20 }), loop[1]] as const;
  assert.equal(goneRound(late, 500), late);
  const uneven = [motion(9, { loop: true, frames: 80 }), loop[1]] as const;
  assert.equal(goneRound(uneven, 500), uneven);
});
