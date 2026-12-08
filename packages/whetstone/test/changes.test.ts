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

test("change lines become a release, features first, a subject's notes together", () => {
  const changes = parseChanges(
    "a.md",
    "fix: Bestiary: fixed.\nchange: Item Box: different.\nfeature!: Bestiary: a thing.\n" +
      "change: HUD: smaller.\nchange: Item Box: another.\n",
  );
  assert.deepEqual(toRelease("2026.12.04", changes), {
    version: "2026.12.04",
    savesCarryOver: false,
    changes: [
      { kind: "feature", text: "Bestiary: a thing." },
      { kind: "change", text: "Item Box: different." },
      { kind: "change", text: "Item Box: another." },
      { kind: "change", text: "HUD: smaller." },
      { kind: "fix", text: "Bestiary: fixed." },
    ],
  });
});

test("a note starts with its subject, and a Guild perk's or a pact's is fixed", () => {
  const ok = (line: string) => assert.doesNotThrow(() => parseChanges("a.md", line), line);
  const refused = (line: string, why: RegExp) =>
    assert.throws(() => parseChanges("a.md", line), why, line);
  refused("fix: Silent title screen.", /Subject: what changed/);
  ok("feature: New guild perk: At Ease keeps your stamina full.");
  ok("change: Guild perk: Sighting lasts longer.");
  ok("feature: Guild perks: zoom the chart with L and R.");
  ok("feature: New pact: Hunted keeps monsters after you.");
  ok("fix: Pact: Quota counts every gather.");
  ok("change: Hunter's Pact: pacts unlock sooner.");
  refused("feature: At Ease, a Guild perk: stamina stays full.", /"New guild perk:"/);
  refused(
    "feature: Guild perk: At Ease keeps your stamina full.",
    /a new one starts "New guild perk:"/,
  );
  refused("change: New guild perk: At Ease.", /is for a feature/);
  refused("feature: Item Box: two new pacts.", /"New pact:"/);
  refused("feature: Pact: Hunted keeps monsters after you.", /a new one starts "New pact:"/);
  // The system's subjects take no new perk or pact.
  refused(
    "feature: Hunter's Pact: two new pacts, Hunted and Unseen.",
    /a new one starts "New pact:"/,
  );
  refused("feature: Guild perks: Watchful Eye, a new perk.", /a new one starts "New guild perk:"/);
  ok("feature: Guild perks: zoom the chart, new on L and R.");
  // A perk or pact named, not called one, needs its subject too.
  refused("fix: Comrades: Watchful Eye shows health again.", /names the Guild perk Watchful Eye/);
  refused("change: Hunted: monsters follow you more slowly.", /names the pact Hunted/);
  ok("feature: Bestiary: replaces the Monster List.");
  // A subject is a name, not a sentence.
  refused(
    "fix: The Gallery's monster scenes play from the title screen again: they crashed.",
    /at most 40 characters/,
  );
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
  const release = toRelease(
    "2026.12.04",
    parseChanges("a.md", "fix: HUD: fixed.\nfeature!: HUD: new.\n"),
  );
  assert.equal(
    releaseNotes(release),
    "**Saves from the last release don't carry over.**\n\n## New\n- **HUD:** new.\n\n## Fixed\n- **HUD:** fixed.",
  );

  const withIntro = toRelease(
    "2026.12.04",
    parseChanges("a.md", "fix: HUD: fixed.\n"),
    "  A small hotfix for the quest HUD.  ",
  );
  assert.equal(withIntro.intro, "A small hotfix for the quest HUD.");
  assert.equal(
    releaseNotes(withIntro),
    "A small hotfix for the quest HUD.\n\n## Fixed\n- **HUD:** fixed.",
  );
});
