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
  updatesOwnFile,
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
  assert.equal(discName(disc()), "Freedom Unite (EU)");
  assert.equal(discName(disc({ fuc: true, discId: "ULJM05500" })), "FUComplete");
  assert.equal(discName(disc({ region: "jp", discId: "ULJM05500" })), "Portable 2nd G (JP)");
  assert.equal(discName(disc({ region: null })), "Unknown game");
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
    text: `This game already has Whetstone ${current}. Patching it again picks up any fixes made since.`,
    tone: "ok",
  });
});

test("a disc from an older version is updated, keeping its saves", () => {
  const r = disc({ patched: true, previous: { version: "2026.12.08.3", settings: "WSx" } });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text: `This game has Whetstone 2026.12.08.3. It'll be updated to ${current}. Your save will still work.`,
    tone: "ok",
  });
});

test("an update whose saves don't carry over says to start a new save", () => {
  const r = disc({ patched: true, previous });
  const older = [release(current), release("2026.12.08", false), release("2026.12.01")];
  assert.deepEqual(checkedMessage(r, current, older), {
    text:
      "This game has Whetstone 2026.12.01. It'll be updated to 2026.12.09. " +
      "Your old save won't work with it, so you'll need to start a new one.",
    tone: "ok",
    notice: true,
  });
});

test("a disc whose save folder has moved since says to copy the save", () => {
  const says = (version: string, saveFolderMoved: boolean, now = "2026.12.28") => {
    const list = [release("2026.12.28"), release("2026.12.24.3"), release("2026.12.24")];
    const r = disc({ patched: true, previous: { version, settings: "WSx" }, saveFolderMoved });
    const { text, tone } = checkedMessage(r, now, list);
    assert.equal(tone, "ok");
    return [/kept in WHSTONE_FUC/.test(text), /will still work/.test(text)];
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

test("a Whetstone disc whose undo record is damaged says to copy it again", () => {
  const r = disc({ patched: true, undoProblem: { newer: false, reason: "damaged" } });
  const { text, tone } = checkedMessage(r, current, releases);
  assert.match(text, /incomplete or was changed.*Copy it to this device again/);
  assert.equal(tone, "err");
});

test("a Whetstone disc whose undo record is too new for the page says to reload it", () => {
  const r = disc({ patched: true, undoProblem: { newer: true, reason: "format 9" } });
  const { text, tone } = checkedMessage(r, current, releases);
  assert.match(text, /newer Whetstone than this page\. Reload the page/);
  assert.equal(tone, "err");
});

test("a pass is a notice exactly when it says something about the player's save", () => {
  const notice = (over: Partial<Checked>, list = releases) =>
    checkedMessage(disc(over), current, list).notice;
  const lost = [release(current), release("2026.12.08", false), release("2026.12.01")];
  assert.equal(notice({}), undefined);
  assert.equal(notice({ saveFolderMoved: true }), true);
  assert.equal(notice({ patched: true, previous }), undefined);
  assert.equal(notice({ patched: true, previous }, lost), true);
  assert.equal(notice({ patched: true, previous, saveFolderMoved: true }), true);
  const same = { patched: true, previous: { version: current, settings: "WSx" } };
  assert.equal(notice(same), undefined);
  assert.equal(notice({ ...same, saveFolderMoved: true }), true);
});

test("a disc from an older Whetstone or randomfu can't be updated", () => {
  const r = disc({ patched: true });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text:
      "This game was patched by an older Whetstone or by randomfu, so it can't be updated. " +
      "Choose your original, unpatched game instead.",
    tone: "err",
  });
});

test("a supported, untouched disc is ready to patch", () => {
  assert.deepEqual(checkedMessage(disc(), current, releases), {
    text: "Your game works with Whetstone. Ready when you are!",
    tone: "ok",
  });
});

test("an unsupported disc is named with the ones that work", () => {
  assert.deepEqual(checkedMessage(disc({ supported: false }), current, releases), {
    text: "This game won't work with Whetstone. Choose Monster Hunter Freedom Unite (European or American), Monster Hunter Portable 2nd G (Japanese) or FUComplete.",
    tone: "err",
  });
});

test("a disc from a Whetstone newer than the page says to reload it", () => {
  const r = disc({ patched: true, previous: { version: "2026.12.15", settings: "WSx" } });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text:
      `This game has a newer Whetstone (2026.12.15) than this page. ` +
      "Reload the page and try again.",
    tone: "err",
  });
});

test("a disc from an older build that isn't a release is updated, saying nothing about saves", () => {
  const r = disc({ patched: true, previous: { version: "2026.12.05", settings: "WSx" } });
  const strict = [release(current), release("2026.12.08", false), release("2026.12.01")];
  assert.deepEqual(checkedMessage(r, current, strict), {
    text: `This game has Whetstone 2026.12.05. It'll be updated to ${current}.`,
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
    text: "This game won't work with Whetstone. Choose Monster Hunter Freedom Unite (European or American), Monster Hunter Portable 2nd G (Japanese) or FUComplete.",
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
  assert.equal(usable({ patched: true, undoProblem: { newer: false, reason: "damaged" } }), false);
  assert.equal(usable({ supported: false, patched: true, previous }), false);
});

test("outputName marks the disc as Whetstone's once, even when updating one", () => {
  assert.equal(outputName("MHFU.iso"), "MHFU (Whetstone).iso");
  assert.equal(outputName("MHFU.ISO"), "MHFU (Whetstone).iso");
  assert.equal(outputName("MHFU"), "MHFU (Whetstone).iso");
  assert.equal(outputName("MHFU (Whetstone).iso"), "MHFU (Whetstone).iso");
  assert.equal(outputName("MHFU (Whetstone) (Whetstone).iso"), "MHFU (Whetstone).iso");
});

test("updatesOwnFile takes only a disc Whetstone made that can be updated, never an original", () => {
  const own = (over: Partial<Checked>) => updatesOwnFile(disc(over), current, releases);
  assert.equal(updatesOwnFile(null, current, releases), false);
  assert.equal(own({ patched: true, previous }), true);
  assert.equal(own({ patched: true, previous: { version: current, settings: "" } }), true);
  assert.equal(own({}), false, "an original");
  assert.equal(own({ previous }), false, "not patched");
  assert.equal(own({ patched: true }), false, "no undo record");
  assert.equal(own({ patched: true, previous: { version: "2026.12.15", settings: "" } }), false);
  assert.equal(own({ patched: true, previous, supported: false }), false);
});

test("updatesOwnFile leaves alone the disc an old save still needs", () => {
  const breaking = [release(current), release("2026.12.08", false), release("2026.12.01")];
  const own = (version: string) =>
    updatesOwnFile(disc({ patched: true, previous: { version, settings: "" } }), current, breaking);
  assert.equal(own("2026.12.01"), false);
  assert.equal(own("2026.12.07"), false, "a preview, not in the list");
  assert.equal(own("2026.12.08"), true, "its save already is the new kind");
  assert.equal(own("2026.12.08.1"), true, "a later preview");
});
