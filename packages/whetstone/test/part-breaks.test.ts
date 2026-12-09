import assert from "node:assert/strict";
import { test } from "node:test";
import { partBreaks } from "../src/game/part-breaks.js";

test("Khezu's head/back break needs its head flinched as well as its back", () => {
  const khezu = partBreaks([], null).find((b) => b.emId === 15 && b.bit === 1);
  assert.ok(khezu, "Khezu's head/back break is offered");
  assert.deepEqual([...khezu.parts].sort(), [0, 6]);
  assert.equal(khezu.all, true, "both parts must have flinched");
});

test("a break set by one part alone still asks for one part", () => {
  const gypceros = partBreaks([], null).find((b) => b.emId === 20 && b.bit === 1);
  assert.ok(gypceros);
  assert.deepEqual(gypceros.parts, [6]);
  assert.equal(gypceros.all, false);
});
