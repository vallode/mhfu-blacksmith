import assert from "node:assert/strict";
import { test } from "node:test";
import type { Release } from "whetstone/src/releases.js";
import type { Response } from "../protocol.js";
import {
  checkedMessage,
  compareVersions,
  discName,
  discUsable,
  outputName,
  releasesSince,
} from "../update.js";

type Checked = Extract<Response, { type: "checked" }>;

const disc = (over: Partial<Checked> = {}): Checked => ({
  type: "checked",
  discId: "ULES01213",
  region: "eu",
  supported: true,
  patched: false,
  previous: null,
  undoProblem: null,
  fuc: false,
  saveFolderMoved: false,
  ...over,
});

const release = (version: string, savesCarryOver = true): Release => ({
  version,
  savesCarryOver,
  changes: [],
});

const previous = { version: "2026.12.01", settings: "WSx" };
const current = "2026.12.09";
const releases = [
  release(current),
  release("2026.12.08.3"),
  release("2026.12.08"),
  release("2026.12.01"),
];

test("discName names the disc as players know it", () => {
  assert.equal(discName(disc()), "ULES01213 (EU)");
  assert.equal(discName(disc({ fuc: true, discId: "ULJM05500" })), "FUComplete (ULJM05500)");
  assert.equal(discName(disc({ discId: null, region: null })), "This disc");
  assert.equal(discName(disc({ region: null })), "ULES01213");
});

test("releasesSince names the releases after a version, newest first", () => {
  assert.deepEqual(
    releasesSince(releases, "2026.12.08.3").map((r) => r.version),
    [current],
  );
  assert.deepEqual(
    releasesSince(releases, "2026.12.01").map((r) => r.version),
    [current, "2026.12.08.3", "2026.12.08"],
  );
});

test("releasesSince has nothing for the newest version or one not in the list", () => {
  assert.deepEqual(releasesSince(releases, current), []);
  assert.deepEqual(releasesSince(releases, "2026.11.30"), []);
});

test("a disc from this version is made again", () => {
  const r = disc({ patched: true, previous: { version: current, settings: "WSx" } });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text: `ULES01213 (EU) was made by Whetstone ${current}. It'll be made again with this page's Whetstone.`,
    tone: "ok",
  });
});

test("a disc from an older version is updated, keeping its saves", () => {
  const r = disc({ patched: true, previous: { version: "2026.12.08.3", settings: "WSx" } });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text: `ULES01213 (EU) was made by Whetstone 2026.12.08.3. It'll be updated to ${current}. Your save is safe and carries over.`,
    tone: "ok",
  });
});

test("an update whose saves don't carry over says to start a new save", () => {
  const r = disc({ patched: true, previous });
  const older = [release(current), release("2026.12.08", false), release("2026.12.01")];
  assert.deepEqual(checkedMessage(r, current, older), {
    text:
      "ULES01213 (EU) was made by Whetstone 2026.12.01. It'll be updated to 2026.12.09. " +
      "Saves from it won't carry over: start a new one.",
    tone: "ok",
  });
});

test("a disc whose save folder has moved since says to copy the save", () => {
  const says = (version: string, saveFolderMoved: boolean, now = "2026.12.28") => {
    const list = [release("2026.12.28"), release("2026.12.24.3"), release("2026.12.24")];
    const r = disc({ patched: true, previous: { version, settings: "WSx" }, saveFolderMoved });
    const { text, tone } = checkedMessage(r, now, list);
    assert.equal(tone, "ok");
    return [/kept in WHSTONE_FUC/.test(text), /carries over/.test(text)];
  };
  assert.deepEqual(says("2026.12.24.3", true), [true, false]);
  assert.deepEqual(says("2026.12.24", true), [true, false]);
  // Not in the list, and made again before the next release.
  assert.deepEqual(says("2026.12.05", true), [true, false]);
  assert.deepEqual(says("2026.12.24.3", true, "2026.12.24.3"), [true, false]);
  assert.deepEqual(says("2026.12.24.3", false), [false, true]);
  assert.deepEqual(says("2026.12.28", true), [false, false]);
  // The original disc, patched again.
  const original = checkedMessage(disc({ saveFolderMoved: true }), current, releases);
  assert.match(original.text, /Ready when you are! .*kept in WHSTONE_FUC/);
});

test("a Whetstone disc whose undo record is damaged says why it can't be updated", () => {
  const r = disc({
    patched: true,
    undoProblem: "the undo record is damaged",
  });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text:
      "That Whetstone disc can't be updated (the undo record is damaged). " +
      "Choose your original, unpatched disc image instead.",
    tone: "err",
  });
});

test("a disc from an older Whetstone or randomfu can't be updated", () => {
  const r = disc({ patched: true });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text:
      "That disc was patched by an older Whetstone or by randomfu, which can't be updated. " +
      "Choose your original, unpatched disc image instead.",
    tone: "err",
  });
});

test("a supported, untouched disc is ready to patch", () => {
  assert.deepEqual(checkedMessage(disc(), current, releases), {
    text: "ULES01213 (EU) is supported. Ready when you are!",
    tone: "ok",
  });
});

test("an unsupported disc is named with the ones that work", () => {
  assert.deepEqual(checkedMessage(disc({ supported: false }), current, releases), {
    text: "ULES01213 (EU) isn't supported (the EU, US, JP and FUC discs are).",
    tone: "err",
  });
});

test("a disc from a Whetstone newer than the page says to reload it", () => {
  const r = disc({ patched: true, previous: { version: "2026.12.15", settings: "WSx" } });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text:
      `ULES01213 (EU) was made by Whetstone 2026.12.15, newer than this page's ${current}. ` +
      "Reload the page to get the newest Whetstone.",
    tone: "err",
  });
});

test("a disc from an older build that isn't a release is updated, saying nothing about saves", () => {
  const r = disc({ patched: true, previous: { version: "2026.12.05", settings: "WSx" } });
  const strict = [release(current), release("2026.12.08", false), release("2026.12.01")];
  assert.deepEqual(checkedMessage(r, current, strict), {
    text: `ULES01213 (EU) was made by Whetstone 2026.12.05. It'll be updated to ${current}.`,
    tone: "ok",
  });
});

test("compareVersions orders date versions by their parts as numbers", () => {
  assert.ok(compareVersions("2026.12.09", "2026.12.10") < 0);
  assert.ok(compareVersions("2026.12.10", "2026.12.09") > 0);
  assert.ok(compareVersions("2026.12.09.2", "2026.12.09") > 0);
  assert.ok(compareVersions("2026.12.09", "2026.12.09.2") < 0);
  assert.ok(compareVersions("2026.12.09.10", "2026.12.09.9") > 0);
  assert.equal(compareVersions("2026.12.09", "2026.12.09"), 0);
});

test("a Whetstone disc that restores to an unsupported one isn't supported", () => {
  const r = disc({ supported: false, patched: true, previous });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text: "ULES01213 (EU) isn't supported (the EU, US, JP and FUC discs are).",
    tone: "err",
  });
});

test("discUsable passes exactly what checkedMessage passes", () => {
  const usable = (over: Partial<Checked>) => discUsable(disc(over), current, releases);
  assert.equal(usable({}), true);
  assert.equal(usable({ supported: false }), false);
  assert.equal(usable({ patched: true, previous }), true);
  assert.equal(usable({ patched: true, previous: { version: current, settings: "" } }), true);
  assert.equal(usable({ patched: true, previous: { version: "2026.12.15", settings: "" } }), false);
  assert.equal(usable({ patched: true }), false);
  assert.equal(usable({ patched: true, undoProblem: "damaged" }), false);
  assert.equal(usable({ supported: false, patched: true, previous }), false);
});

test("outputName marks the disc as Whetstone's once, even when updating one", () => {
  assert.equal(outputName("MHFU.iso"), "MHFU (Whetstone).iso");
  assert.equal(outputName("MHFU.ISO"), "MHFU (Whetstone).iso");
  assert.equal(outputName("MHFU"), "MHFU (Whetstone).iso");
  assert.equal(outputName("MHFU (Whetstone).iso"), "MHFU (Whetstone).iso");
  assert.equal(outputName("MHFU (Whetstone) (Whetstone).iso"), "MHFU (Whetstone).iso");
});
