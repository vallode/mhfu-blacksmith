import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { WHETSTONE_OPTIONS } from "whetstone/src/settings.js";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const rows = [
  ...page.matchAll(/<li\s+class="feature-item( opt-in)?"(?:\s+data-options="([^"]*)")?\s*>/g),
].map((m) => ({ optIn: Boolean(m[1]), keys: m[2]?.split(" ") ?? [] }));
const options = new Map(WHETSTONE_OPTIONS.map((o) => [o.key as string, o]));

test("the about page's feature list has rows", () => {
  assert.ok(rows.length > 20, `found ${rows.length} rows`);
});

// The list fell behind the mods once; a new option has to land on it.
test("every option is on the about page's feature list", () => {
  const listed = new Set(rows.flatMap((r) => r.keys));
  assert.deepEqual(
    [...options.keys()].filter((key) => !listed.has(key)),
    [],
  );
});

test("the feature list names only options that exist", () => {
  assert.deepEqual(
    rows.flatMap((r) => r.keys).filter((key) => !options.has(key)),
    [],
  );
});

// The lead says an Opt-in feature is switched on under START → Whetstone.
test("an Opt-in feature is one the START menu switches", () => {
  assert.ok(
    rows.some((r) => r.optIn),
    "found no Opt-in rows",
  );
  assert.deepEqual(
    rows
      .filter((r) => r.optIn)
      .flatMap((r) => r.keys)
      .filter((key) => !options.get(key)?.inGame),
    [],
  );
});

test("an Opt-in row names its options", () => {
  assert.deepEqual(
    rows.filter((r) => r.optIn && r.keys.length === 0),
    [],
  );
});
