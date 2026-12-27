import assert from "node:assert/strict";
import { test } from "node:test";
import { type PlayersOf, uniquePlayers, uniqueView } from "../src/unique.js";

const T = Date.UTC(2026, 11, 27, 12);
const of =
  (days: Record<string, string[] | undefined>): PlayersOf =>
  (day) =>
    day in days ? days[day] : [];
const eu = of({
  "2026-12-27": ["a"],
  "2026-12-21": ["a", "b"], // the 7th day
  "2026-12-20": ["b", "c"], // the 8th
  "2026-11-28": ["d"], // the 30th
  "2026-11-27": ["e"], // the 31st
});
const sg = of({ "2026-12-27": ["b", "f"], "2026-12-01": ["a"] });

test("different players over a day, 7 and 30, each once however many days and servers", () => {
  assert.deepEqual(
    uniqueView(
      new Map([
        [0, eu],
        [1, sg],
      ]),
      T,
    ),
    {
      all: [3, 3, 5],
      servers: { 0: [1, 2, 4], 1: [2, 2, 3] },
    },
  );
});

test("a time with a day in it that a server can't say isn't counted; those without are", () => {
  const cut = of({ "2026-12-27": ["z"], "2026-12-20": undefined });
  assert.deepEqual(uniquePlayers([cut], T), [1, 1, null]);
  assert.deepEqual(uniquePlayers([eu, cut], T), [2, 3, null]);
  assert.deepEqual(uniquePlayers([eu, () => undefined], T), [null, null, null]);
});
