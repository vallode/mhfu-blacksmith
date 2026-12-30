import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type DayOf,
  type PlayersOf,
  returningPlayers,
  uniquePlayers,
  uniqueView,
} from "../src/unique.js";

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
      [() => undefined],
      T,
    ),
    {
      all: [3, 3, 5],
      servers: { 0: [1, 2, 4], 1: [2, 2, 3] },
      returning: null,
    },
  );
});

test("a time with a day in it that a server can't say isn't counted; those without are", () => {
  const cut = of({ "2026-12-27": ["z"], "2026-12-20": undefined });
  assert.deepEqual(uniquePlayers([cut], T), [1, 1, null]);
  assert.deepEqual(uniquePlayers([eu, cut], T), [2, 3, null]);
  assert.deepEqual(uniquePlayers([eu, () => undefined], T), [null, null, null]);
});

/** Days kept since `from`: who was on, one only still on from the day before as "-a". */
const kept =
  (from: string, days: Record<string, string[] | undefined>): DayOf =>
  (day) => {
    if (day < from) return { macs: [] };
    const on = day in days ? days[day] : [];
    return (
      on && {
        macs: on.map((m) => m.replace("-", "")),
        stayed: on.filter((m) => m.startsWith("-")).map((m) => m.slice(1)),
      }
    );
  };

test("a week's new players who logged in again the week after, on any server", () => {
  const home = kept("2026-12-06", {
    "2026-12-06": ["old"], // 21 days ago
    "2026-12-13": ["old", "first"], // the week's first day
    "2026-12-19": ["last", "gone", "today", "late"], // its last
    "2026-12-20": ["first", "later", "-late"], // the week after's first
    "2026-12-26": ["old"], // its last
    "2026-12-27": ["today"], // not over, so not counted
  });
  // Nobody was on it until the 12th.
  const edge = kept("2026-12-06", {
    "2026-12-12": ["gone"],
    "2026-12-15": ["moved"],
    "2026-12-26": ["last"],
  });
  assert.deepEqual(returningPlayers([home], T), { came: 5, back: 1 });
  // "gone" wasn't new, and "last" came back on the other one.
  assert.deepEqual(returningPlayers([home, edge], T), { came: 5, back: 2 });
});

test("who was new isn't said till every server has a week of records before, or with a day unknown", () => {
  const long = kept("2026-12-06", {});
  assert.deepEqual(returningPlayers([long], T), { came: 0, back: 0 });
  const short = kept("2026-12-07", { "2026-12-15": ["b"], "2026-12-21": ["b"] });
  assert.equal(returningPlayers([short], T), null);
  assert.equal(returningPlayers([long, short], T), null);
  assert.equal(returningPlayers([long, kept("2026-11-01", { "2026-12-01": undefined })], T), null);
  assert.equal(returningPlayers([() => ({ macs: [] })], T), null);
});
