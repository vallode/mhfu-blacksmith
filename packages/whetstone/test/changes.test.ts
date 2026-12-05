import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { nextVersion, parseChanges, releaseNotes, toRelease } from "../scripts/changes.js";

test("every change file parses", () => {
  const dir = new URL("../changes/", import.meta.url);
  if (!existsSync(dir)) return;
  for (const file of readdirSync(dir).filter((f) => !f.startsWith("."))) {
    assert.ok(file.endsWith(".md"), `${file} is a .md file`);
    parseChanges(file, readFileSync(new URL(file, dir), "utf8"));
  }
});

test("change lines become a release, features first", () => {
  const changes = parseChanges(
    "a.md",
    "fix: Fixed.\nchange: Different.\n\nfeature!: New: a thing.\n",
  );
  assert.deepEqual(toRelease("2026.12.04", changes), {
    version: "2026.12.04",
    savesCarryOver: false,
    changes: [
      { kind: "feature", text: "New: a thing." },
      { kind: "change", text: "Different." },
      { kind: "fix", text: "Fixed." },
    ],
  });
});

test("a malformed change file is refused", () => {
  assert.throws(() => parseChanges("a.md", "Fixed a thing."), /not "kind/);
  assert.throws(() => parseChanges("a.md", "bug: Fixed."), /isn't one of/);
  assert.throws(() => parseChanges("a.md", "fix(hud.size): Fixed."), /not "kind/);
  assert.throws(() => parseChanges("a.md", "\n"), /no changes/);
});

test("a second release in a day is .2", () => {
  assert.equal(nextVersion("2026.12.03.14", "2026.12.04"), "2026.12.04");
  assert.equal(nextVersion("2026.12.04", "2026.12.04"), "2026.12.04.2");
  assert.equal(nextVersion("2026.12.04.9", "2026.12.04"), "2026.12.04.10");
  assert.equal(nextVersion("2026.12.04", "2026.12.03"), "2026.12.04.2");
});

test("a release's notes are listed by kind", () => {
  const release = toRelease("2026.12.04", parseChanges("a.md", "fix: Fixed.\nfeature!: New.\n"));
  assert.equal(
    releaseNotes(release),
    "**Saves from the last release don't carry over.**\n\n## New\n- New.\n\n## Fixed\n- Fixed.",
  );
});
