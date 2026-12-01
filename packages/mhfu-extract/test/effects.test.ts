/** What a row's reaction byte does to the hunter (monsters/effects.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { effectOf } from "../src/monsters/effects.js";

test("effectOf reads wind, tremor and roar reactions", () => {
  assert.deepEqual(effectOf(6), { wind: "weak" });
  assert.deepEqual(effectOf(5), { wind: "strong" });
  assert.deepEqual(effectOf(7), { wind: "dragon" });
  assert.deepEqual(effectOf(0x13), { tremor: true });
  assert.deepEqual(effectOf(0x14), { tremor: true });
  for (let r = 0x16; r <= 0x19; r++) assert.deepEqual(effectOf(r), { roar: "small" });
  for (let r = 0x1a; r <= 0x1e; r++) assert.deepEqual(effectOf(r), { roar: "large" });
  for (const r of [0, 1, 4, 8, 0x12, 0x15, 0x1f]) assert.equal(effectOf(r), null);
});
