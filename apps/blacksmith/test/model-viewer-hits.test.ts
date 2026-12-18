/** Which attacks show and the hit on the size hunter (lib/model-viewer/hit-tracker.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Vec3 } from "../src/lib/hunter-hit";
import {
  attackActive,
  createHitTracker,
  strongestHit,
  type HitFrame,
} from "../src/lib/model-viewer/hit-tracker";

const attack = { slot: 3, from: 10, to: 20 };

test("attackActive: only in its own motion", () => {
  assert.equal(attackActive(attack, { slot: 4, frame: 15 }), false);
  assert.equal(attackActive(attack, { slot: 3, frame: 15 }), true);
});

test("attackActive: from its first frame, up to but not at `to`", () => {
  assert.equal(attackActive(attack, { slot: 3, frame: 9.99 }), false);
  assert.equal(attackActive(attack, { slot: 3, frame: 10 }), true);
  assert.equal(attackActive(attack, { slot: 3, frame: 19.99 }), true);
  assert.equal(attackActive(attack, { slot: 3, frame: 20 }), false);
});

test("strongestHit: none reaching is no hit", () => {
  assert.equal(strongestHit([]), undefined);
});

test("strongestHit: one that does damage beats a roar", () => {
  const roar = { attack: { harmless: true } };
  const bite = { attack: {} };
  assert.equal(strongestHit([roar, bite]), bite);
});

test("strongestHit: with only roars, the first", () => {
  const roar = { attack: { harmless: true } };
  const wind = { attack: { harmless: true } };
  assert.equal(strongestHit([roar, wind]), roar);
});

const here: Vec3 = [0, 0, 0];
const frame = (
  slot: number,
  at: number,
  hitting?: { harmless?: boolean },
  more: Partial<HitFrame> = {},
): HitFrame => ({
  at: { slot, frame: at },
  visible: true,
  position: here,
  hitting,
  ...more,
});

test("no attack reaching: no hit, unchanged, no pause", () => {
  const tracker = createHitTracker();
  assert.deepEqual(tracker.update(frame(1, 0)), { hit: null, changed: false, pause: false });
});

test("a damaging hit is found at its first frame (rounded down) and pauses once", () => {
  const tracker = createHitTracker();
  assert.deepEqual(tracker.update(frame(1, 12.7, {})), {
    hit: { frame: 12, harmless: false },
    changed: true,
    pause: true,
  });
  // Still hitting: kept, and playing on doesn't pause again.
  const next = tracker.update(frame(1, 13, {}));
  assert.deepEqual(next.hit, { frame: 12, harmless: false });
  assert.equal(next.changed, false);
  assert.equal(next.pause, false);
});

test("the hit stays as the motion loops, and pauses again the next time round", () => {
  const tracker = createHitTracker();
  const first = tracker.update(frame(1, 12, {})).hit;
  assert.equal(tracker.update(frame(1, 30)).hit, first);
  const again = tracker.update(frame(1, 12, {}));
  assert.equal(again.pause, true);
  assert.deepEqual(again.hit, { frame: 12, harmless: false });
  // A new hit object, as the original made one, so the notice re-renders.
  assert.equal(again.changed, true);
});

test("a harmless hit is found without pausing, and only while none is found", () => {
  const tracker = createHitTracker();
  assert.deepEqual(tracker.update(frame(1, 5, { harmless: true })), {
    hit: { frame: 5, harmless: true },
    changed: true,
    pause: false,
  });
  const later = tracker.update(frame(1, 6, { harmless: true }));
  assert.deepEqual(later.hit, { frame: 5, harmless: true });
  assert.equal(later.changed, false);
});

test("a damaging hit replaces a harmless one", () => {
  const tracker = createHitTracker();
  tracker.update(frame(1, 5, { harmless: true }));
  assert.deepEqual(tracker.update(frame(1, 8, {})), {
    hit: { frame: 8, harmless: false },
    changed: true,
    pause: true,
  });
});

test("another motion clears the hit and what struck", () => {
  const tracker = createHitTracker();
  tracker.update(frame(1, 12, {}));
  assert.deepEqual(tracker.update(frame(2, 0)), { hit: null, changed: true, pause: false });
  // Struck was cleared with it: the next damaging hit pauses.
  assert.equal(tracker.update(frame(2, 4, {})).pause, true);
});

test("another motion still hitting finds its own hit", () => {
  const tracker = createHitTracker();
  tracker.update(frame(1, 12, {}));
  assert.deepEqual(tracker.update(frame(2, 3, {})).hit, { frame: 3, harmless: false });
});

test("hiding the hunter clears the hit", () => {
  const tracker = createHitTracker();
  tracker.update(frame(1, 12, {}));
  assert.equal(tracker.update(frame(1, 13, undefined, { visible: false })).hit, null);
});

test("moving the hunter clears the hit", () => {
  const tracker = createHitTracker();
  tracker.update(frame(1, 12, {}));
  const moved = tracker.update(frame(1, 13, undefined, { position: [5, 0, 0] }));
  assert.deepEqual(moved, { hit: null, changed: true, pause: false });
  // Standing still where it was put keeps the next hit.
  tracker.update(frame(1, 14, { harmless: true }, { position: [5, 0, 0] }));
  assert.deepEqual(tracker.update(frame(1, 15, undefined, { position: [5, 0, 0] })).hit, {
    frame: 14,
    harmless: true,
  });
});
