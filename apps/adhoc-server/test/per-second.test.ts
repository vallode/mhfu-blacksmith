import assert from "node:assert/strict";
import { test } from "node:test";
import { deserialize, serialize } from "node:v8";
import { allow, type Tallies } from "../src/hub/per-second.js";

const times = (n: number, allowed: () => boolean) => Array.from({ length: n }, allowed);

test("as many as the limit are allowed in a second of the clock, and again in the next", () => {
  const conn: { tallies?: Tallies } = {};
  assert.deepEqual(
    times(3, () => allow(conn, "pings", 2, 5000)),
    [true, true, false],
  );
  assert.equal(allow(conn, "pings", 2, 5999), false);
  // By the clock's second, not a second since the first.
  assert.deepEqual(
    times(3, () => allow(conn, "pings", 2, 6000)),
    [true, true, false],
  );
});

test("each kind, and each connection, is counted on its own", () => {
  const conn: { tallies?: Tallies } = {};
  assert.equal(allow(conn, "links", 1, 0), true);
  assert.equal(allow(conn, "links", 1, 0), false);
  assert.equal(allow(conn, "hunts", 1, 0), true);
  assert.equal(allow({}, "links", 1, 0), true);
});

test("a count goes on in a copy, as the next process gets it", () => {
  const conn: { tallies?: Tallies } = {};
  allow(conn, "scans", 1, 0);
  assert.equal(allow(deserialize(serialize(conn)) as typeof conn, "scans", 1, 0), false);
});
