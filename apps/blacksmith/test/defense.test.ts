import assert from "node:assert/strict";
import { test } from "node:test";
import { damageMitigation } from "../src/lib/defense";

test("defense takes off defense / (defense + 160) of a hit, to one decimal", () => {
  assert.equal(damageMitigation(160), 50);
  assert.equal(damageMitigation(367), 69.6);
  assert.equal(damageMitigation(597), 78.9);
});

test("the game counts at least 2 defense", () => {
  assert.equal(damageMitigation(0), 1.2);
  assert.equal(damageMitigation(-20), 1.2);
  assert.equal(damageMitigation(2), 1.2);
});
