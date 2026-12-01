import assert from "node:assert/strict";
import test from "node:test";
import { clampView, MAX_SCALE, mapPoint, pinch, UNZOOMED, zoomAt } from "../src/lib/map-zoom";

test("zooming keeps the map point under the cursor in place", () => {
  const view = zoomAt(UNZOOMED, 2, 0.25, 0.75);
  assert.deepEqual(view, { scale: 2, x: -0.25, y: -0.75 });
  assert.deepEqual(mapPoint(view, 0.25, 0.75), [0.25, 0.75]);
});

test("the view stays between 1× and the most, with the map covering the box", () => {
  assert.deepEqual(zoomAt(UNZOOMED, 0.5, 0.5, 0.5), UNZOOMED);
  assert.equal(zoomAt(UNZOOMED, 10, 0.5, 0.5).scale, MAX_SCALE);
  assert.deepEqual(clampView({ scale: 2, x: 0.3, y: -1.4 }), { scale: 2, x: 0, y: -1 });
});

test("a pinch scales by the fingers' spread and pans with their midpoint", () => {
  const start = { scale: 2, x: -0.5, y: -0.5 };
  // Fingers spread to twice as far apart, without moving their midpoint.
  const spread = pinch(start, { x: 0.5, y: 0.5, distance: 0.2 }, { x: 0.5, y: 0.5, distance: 0.4 });
  assert.deepEqual(spread, { scale: 4, x: -1.5, y: -1.5 });
  // One finger dragging: the same spread, so a pan.
  const pan = pinch(start, { x: 0.5, y: 0.5, distance: 1 }, { x: 0.6, y: 0.4, distance: 1 });
  assert.equal(pan.scale, 2);
  assert.ok(Math.abs(pan.x - -0.4) < 1e-9 && Math.abs(pan.y - -0.6) < 1e-9);
});
