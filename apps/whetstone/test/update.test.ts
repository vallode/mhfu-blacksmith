import assert from "node:assert/strict";
import { test } from "node:test";
import type { Release } from "whetstone/src/releases.js";
import type { Response } from "../protocol.js";
import { checkedMessage, discName, discUsable, releasesSince } from "../update.js";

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
    text: `ULES01213 (EU) was made by Whetstone ${current}. It'll be made again.`,
    tone: "ok",
  });
});

test("a disc from an older version is updated, keeping its saves", () => {
  const r = disc({ patched: true, previous: { version: "2026.12.08.3", settings: "WSx" } });
  assert.deepEqual(checkedMessage(r, current, releases), {
    text: `ULES01213 (EU) was made by Whetstone 2026.12.08.3. It'll be updated to ${current}.`,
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

test("discUsable wants a supported disc that's untouched or can be restored", () => {
  assert.equal(discUsable(disc()), true);
  assert.equal(discUsable(disc({ supported: false })), false);
  assert.equal(discUsable(disc({ patched: true, previous })), true);
  assert.equal(discUsable(disc({ patched: true })), false);
  assert.equal(discUsable(disc({ supported: false, patched: true, previous })), false);
});
