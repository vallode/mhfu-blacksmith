import assert from "node:assert/strict";
import { test } from "node:test";
import { Rng } from "whetstone/src/rng.js";
import { permuteWithinGroups } from "../src/shuffles/shuffle.js";

test("permuteWithinGroups keeps each group's values in that group", () => {
  const slots = Array.from({ length: 60 }, (_, i) => ({ group: i % 3, value: i }));
  const next = permuteWithinGroups(
    slots,
    (s) => String(s.group),
    (s) => s.value,
    new Rng("g"),
  );
  for (const g of [0, 1, 2]) {
    const before = slots.filter((s) => s.group === g).map((s) => s.value);
    const after = next.filter((_, i) => slots[i]!.group === g);
    assert.deepEqual(
      [...after].sort((a, b) => a - b),
      before,
    );
  }
  assert.notDeepEqual(
    next,
    slots.map((s) => s.value),
  );
});
