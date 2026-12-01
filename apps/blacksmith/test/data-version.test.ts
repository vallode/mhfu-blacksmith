import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createDataVersionCheck,
  dataVersionOf,
  DataVersionMismatch,
  withDataVersion,
} from "../src/lib/data-version";

test("the first stamped file sets the version, a file from another one is refused", () => {
  const check = createDataVersionCheck();
  check.check("/data/awards.json", [{ v: "b" }]); // arrays aren't stamped
  check.check("/data/x.json", { kind: "x" }); // nor are unstamped files
  assert.equal(check.version, null);
  check.check("/data/dictionaries.json", { v: "a", strings: [] });
  check.check("/data/weapon-bow.json", { v: "a" });
  assert.throws(
    () => check.check("/data/decorations.json", { v: "b" }),
    (e) => e instanceof DataVersionMismatch && e.expected === "a" && e.got === "b",
  );
});

test("every object-shaped data file carries the same version as the manifest", (t) => {
  const dir = path.join(import.meta.dirname, "..", "public", "data");
  const manifestPath = path.join(dir, "data-manifest.json");
  if (!fs.existsSync(manifestPath)) return t.skip("public/data not generated");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as {
    version: string;
    files: string[];
  };
  for (const file of manifest.files) {
    const body: unknown = JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8"));
    if (Array.isArray(body)) continue;
    assert.equal(dataVersionOf(body), manifest.version, file);
  }
});

test("a check made with its build's version refuses another version from the first file", () => {
  const check = createDataVersionCheck("a");
  assert.equal(check.version, "a");
  assert.throws(
    () => check.check("/data/dictionaries.json", { v: "old", strings: [] }),
    (e) => e instanceof DataVersionMismatch && e.expected === "a" && e.got === "old",
  );
  check.check("/data/weapon-bow.json", { v: "a" });
});

test("withDataVersion adds the version as a query, so the precache doesn't match", () => {
  assert.equal(withDataVersion("/data/weapon-bow.json", "a1"), "/data/weapon-bow.json?v=a1");
  assert.equal(withDataVersion("/data/x.json?y=1", "a1"), "/data/x.json?y=1&v=a1");
});
