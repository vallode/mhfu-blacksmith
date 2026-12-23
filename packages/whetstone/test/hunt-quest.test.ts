import assert from "node:assert/strict";
import { test } from "node:test";
import { rowOf } from "../scripts/hunt/quest.js";

// As read back from the quest under way in the game.
test("a village quest's row on its board", () => {
  const row = (id: number) => {
    const { from, up, along } = rowOf(id);
    return [from.top === 6 ? "Chief" : "Nekoht", up, along];
  };
  assert.deepEqual(row(10501), ["Chief", 0, 0]);
  assert.deepEqual(row(10401), ["Chief", 1, 0]);
  assert.deepEqual(row(10208), ["Chief", 3, 7]);
  assert.deepEqual(row(10001), ["Chief", 5, 0]);
  assert.deepEqual(row(11201), ["Nekoht", 1, 0]);
  assert.deepEqual(row(11014), ["Nekoht", 3, 13]);
});

test("no row for what isn't on a village board", () => {
  for (const id of [2120, 9999, 10000, 10601, 10901, 11300]) {
    assert.throws(() => rowOf(id), /isn't a village quest/);
  }
});
