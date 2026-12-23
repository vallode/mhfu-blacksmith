import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseTime, plist } from "../scripts/hunt/nightly-install.js";
import {
  addKnown,
  dateOf,
  lock,
  nightName,
  nightSeeds,
  staleNights,
} from "../scripts/hunt/nightly.js";

test("a night's seeds come from its date, and no two nights share one", () => {
  const today = nightSeeds("2026-12-22", 10_000);
  assert.deepEqual(today, nightSeeds("2026-12-22", 10_000));
  assert.ok(today.at(-1)! < nightSeeds("2026-12-23", 1)[0]!);
  assert.ok(today.every((s) => Number.isInteger(s) && s < 2 ** 31));
  assert.equal(dateOf(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});

test("only night folders older than 14 days are pruned", () => {
  const names = ["2026-12-07", "2026-12-07-2", "2026-12-08", "2026-12-22", "base", "2026-12-01x"];
  assert.deepEqual(staleNights(names, "2026-12-22"), ["2026-12-07", "2026-12-07-2"]);
});

test("a second run in a day gets its own folder", () => {
  assert.equal(nightName([], "2026-12-22"), "2026-12-22");
  assert.equal(nightName(["2026-12-22", "2026-12-22-2"], "2026-12-22"), "2026-12-22-3");
});

test("known.json gains each new signature once, and keeps when it was first seen", () => {
  const before = { old: { build: "aaa", date: "2026-12-01" } };
  const { known, fresh } = addKnown(before, ["old", "new", "new", "constructor"], "bbb", "d");
  assert.deepEqual(fresh, ["new", "constructor"]);
  assert.deepEqual(known.old, before.old);
  assert.deepEqual(known.new, { build: "bbb", date: "d" });
});

test("the lock refuses a second run and takes over a dead one's", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hunt-lock-"));
  try {
    const file = path.join(dir, "lock");
    const unlock = lock(file);
    assert.throws(() => lock(file), /already running/);
    unlock();
    // No process has this ID: macOS stops at 99999.
    writeFileSync(file, "999999");
    lock(file);
    assert.equal(readFileSync(file, "utf8"), String(process.pid));
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("the job runs the checkout's script with an absolute node", () => {
  assert.deepEqual(parseTime("03:30"), { hour: 3, minute: 30 });
  for (const bad of ["24:00", "3", "03:60"]) assert.throws(() => parseTime(bad));
  const text = plist({
    node: "/opt/a&b/node",
    home: "/home/x/hunts",
    hour: 3,
    minute: 5,
    env: { PATH: "/usr/bin:/bin" },
  });
  assert.match(text, /<string>\/opt\/a&amp;b\/node<\/string>/);
  assert.match(text, /hunts\/checkout\/packages\/whetstone\/scripts\/hunt\/nightly\.ts/);
  assert.match(text, /<integer>3<\/integer>[\s\S]*<integer>5<\/integer>/);
});
