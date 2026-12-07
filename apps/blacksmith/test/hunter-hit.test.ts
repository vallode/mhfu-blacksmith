import assert from "node:assert/strict";
import { test } from "node:test";
import { capsuleHitsSphere, hurtSpheres } from "../src/lib/hunter-hit";

test("the spheres sit one radius in from the feet and the head", () => {
  assert.deepEqual(hurtSpheres([10, -95, 0], [-10, -95, 0], [0, 49, 0]), [
    [0, -55, 0],
    [0, 9, 0],
  ]);
});

test("spheres with the head on the feet stay there", () => {
  assert.deepEqual(hurtSpheres([0, 0, 0], [0, 0, 0], [0, 0, 0]), [
    [0, 0, 0],
    [0, 0, 0],
  ]);
});

test("a capsule hits along its length and at its caps", () => {
  const hits = (center: [number, number, number]) =>
    capsuleHitsSphere([0, 0, 0], [100, 0, 0], 10, center, 40);
  assert.ok(hits([50, 50, 0]));
  assert.ok(!hits([50, 51, 0]));
  assert.ok(hits([150, 0, 0]));
  assert.ok(!hits([-51, 0, 0]));
});

test("a capsule with no length is a sphere", () => {
  assert.ok(capsuleHitsSphere([0, 0, 0], [0, 0, 0], 10, [0, 50, 0], 40));
  assert.ok(!capsuleHitsSphere([0, 0, 0], [0, 0, 0], 10, [0, 51, 0], 40));
});
