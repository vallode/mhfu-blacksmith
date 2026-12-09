import assert from "node:assert/strict";
import { test } from "node:test";
import { RELEASES, type Release } from "whetstone/src/releases.js";
import {
  patchNoteReleases,
  patchNotesHtml,
  releaseDay,
  releaseId,
  releasePage,
} from "../patch-notes.js";

const next: Release = {
  version: "2026.12.08.2",
  savesCarryOver: false,
  changes: [
    { kind: "feature", text: "Guild perks: zoom the <Guild> chart & more." },
    { kind: "fix", text: "Gathering Hall: eating no longer crashes." },
  ],
};

test("only releases made from change notes are listed, so the page starts empty", () => {
  assert.deepEqual(patchNoteReleases(RELEASES.filter((r) => r.changes.some((c) => !c.kind))), []);
  assert.match(
    patchNotesHtml([{ version: "2026.12.01", savesCarryOver: true, changes: [{ text: "Old." }] }]),
    /release-empty/,
  );
  assert.deepEqual(patchNoteReleases([next, ...RELEASES]).slice(0, 1), [next]);
});

test("a release shows its day, its notes by kind, escaped, and a fresh-save warning", () => {
  assert.equal(releaseDay("2026.12.08.2"), "2026-12-08");
  assert.equal(releaseDay("2026.12.08"), "2026-12-08");
  assert.equal(releaseId("2026.12.08.2"), "v2026-12-08-2");
  assert.throws(() => releaseDay("v3"));

  const html = patchNotesHtml([next]);
  assert.match(html, /id="v2026-12-08-2"/);
  assert.match(html, /<time datetime="2026-12-08">8 December 2026<\/time>/);
  assert.match(html, /release-latest/);
  assert.match(html, /Start a new save/);
  assert.match(
    html,
    /<span class="note-subject">Guild perks:<\/span> zoom the &lt;Guild&gt; chart &amp; more\./,
  );
  assert.ok(html.indexOf(">New<") < html.indexOf(">Fixed<"), "New comes before Fixed");
  assert.doesNotMatch(html, />Changed</, "kinds with no notes are left out");
  assert.doesNotMatch(html, /release-intro/);
  assert.match(html, /1 new<\/li><li class="release-count kind-fix">1 fixed/);
});

test("a release's optional intro is escaped and rendered as paragraphs", () => {
  const html = patchNotesHtml([
    {
      ...next,
      intro: "Context <here> & there.\n\nSecond paragraph.",
    },
  ]);
  assert.match(
    html,
    /<p class="release-intro">Context &lt;here&gt; &amp; there\.<\/p><p class="release-intro">Second paragraph\.<\/p>/,
  );
});

test("each release links to a page of its own, which lists only that release", () => {
  assert.equal(releasePage("2026.12.08.2"), "patch-notes-2026-12-08-2.html");
  assert.throws(() => releasePage("v3"));
  const older: Release = { ...next, version: "2026.12.07" };
  const html = patchNotesHtml([next, older]);
  assert.match(html, /<a href="patch-notes-2026-12-08-2\.html">2026\.12\.08\.2<\/a>/);
  assert.match(html, /<a href="patch-notes-2026-12-07\.html">2026\.12\.07<\/a>/);
  const only = patchNotesHtml([next, older], "2026.12.07");
  assert.match(only, /id="v2026-12-07"/);
  assert.doesNotMatch(only, /v2026-12-08-2/);
  assert.doesNotMatch(only, /release-title/, "the page title is the version, so the card has none");
  assert.doesNotMatch(only, /release-latest/, "the latest badge stays with the latest release");
});
