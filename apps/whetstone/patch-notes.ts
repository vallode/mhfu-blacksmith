/**
 * The patch notes page's releases (patch-notes.html), which build.mjs writes
 * in place of its <!--RELEASES--> mark: Whetstone's releases, newest first,
 * each with its notes under New, Changed, Fixed and Other.
 *
 * Only releases made from change notes are listed (`changes/`, turned into a
 * release by `pnpm release:whetstone`): their every change has a kind. The
 * releases before them were written another way and aren't patch notes.
 *
 * Each release also has a page of its own (`releasePage`), which build.mjs
 * writes, so one release's notes can be linked on their own.
 *
 * It runs at build time, so the page is plain HTML, with no script.
 */
import { CHANGE_HEADINGS, CHANGE_KINDS, noteSubject } from "whetstone/scripts/changes.js";
import type { ChangeKind, Release } from "whetstone/src/releases.js";

/** Each kind's sprite from images/ and its tint (a site colour token), as the option sections'. */
const KIND_ICONS: Record<ChangeKind, { icon: string; tint?: string }> = {
  feature: { icon: "star" },
  change: { icon: "cycle", tint: "var(--color-gem-cyan)" },
  fix: { icon: "cog", tint: "var(--color-gem-green)" },
  misc: { icon: "note", tint: "var(--color-gem-orange)" },
};

/** The releases the page lists: those made from change notes, newest first. */
export function patchNoteReleases(releases: readonly Release[]): Release[] {
  return releases.filter((r) => r.changes.length && r.changes.every((c) => c.kind));
}

/** The day a version ("2026.12.03", "2026.12.03.2") came out, as "2026-12-03". */
export function releaseDay(version: string): string {
  const match = /^(\d{4})\.(\d{2})\.(\d{2})(?:\.\d+)?$/.exec(version);
  if (!match) throw new Error(`not a Whetstone version: ${version}`);
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/** The anchor a release's notes are linked by: "v2026-12-03-2". */
export function releaseId(version: string): string {
  return `v${version.replaceAll(".", "-")}`;
}

/** The file a release's own page is written to, and so its link: "patch-notes-2026-12-03-2.html". */
export function releasePage(version: string): string {
  releaseDay(version);
  return `patch-notes-${version.replaceAll(".", "-")}.html`;
}

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function sprite(kind: ChangeKind): string {
  const { icon, tint } = KIND_ICONS[kind];
  const style = `--icon: url(images/${icon}.png)${tint ? `; --tint: ${tint}` : ""}`;
  return `<span class="icon" style="${style}" aria-hidden="true"></span>`;
}

/**
 * A note, its subject ("Item Box:") picked out, as Dota 2's patch notes do. A
 * note on the same subject as the one before (`toRelease` puts them
 * together) sits closer to it.
 */
function noteHtml(note: string, before: string | undefined): string {
  const subject = noteSubject(note);
  const same = subject !== undefined && before !== undefined && noteSubject(before) === subject;
  const text = subject
    ? `<span class="note-subject">${escape(subject)}:</span> ${escape(note.slice(subject.length + 1).trimStart())}`
    : escape(note);
  return `<li class="release-note${same ? " same-subject" : ""}">${text}</li>`;
}

/** A release's day, long ("8 December 2026"), and its counts by kind, as the head's date and pills. */
function dateAndCounts(release: Release): string {
  const day = releaseDay(release.version);
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const counts = CHANGE_KINDS.map((kind) => ({
    kind,
    n: release.changes.filter((c) => c.kind === kind).length,
  }))
    .filter((g) => g.n)
    .map(
      (g) =>
        `<li class="release-count kind-${g.kind}">${g.n} ${CHANGE_HEADINGS[g.kind].toLowerCase()}</li>`,
    )
    .join("");
  return (
    `<p class="release-date"><time datetime="${day}">${date}</time></p>` +
    `<ul class="release-counts" aria-label="In this release">${counts}</ul>`
  );
}

function releaseHtml(release: Release, latest: boolean, single = false): string {
  const id = releaseId(release.version);
  const groups = CHANGE_KINDS.map((kind) => ({
    kind,
    notes: release.changes.filter((c) => c.kind === kind).map((c) => c.text),
  })).filter((g) => g.notes.length);

  const warning = release.savesCarryOver
    ? ""
    : `<p class="release-warning"><span class="icon" style="--icon: url(images/ko.png)" aria-hidden="true"></span><span><b>Start a new save.</b> Saves from the release before don't carry over.</span></p>`;
  const intro = release.intro?.trim()
    ? release.intro
        .trim()
        .split(/\n\s*\n/)
        .map((p) => `<p class="release-intro">${escape(p.trim())}</p>`)
        .join("")
    : "";
  const sections = groups
    .map(
      (g) =>
        `<section class="release-group kind-${g.kind}" aria-labelledby="${id}-${g.kind}">` +
        `<h${single ? 3 : 4} class="release-group-title" id="${id}-${g.kind}">${sprite(g.kind)}${CHANGE_HEADINGS[g.kind]}</h${single ? 3 : 4}>` +
        `<ul class="release-notes">${g.notes.map((n, i) => noteHtml(n, g.notes[i - 1])).join("")}</ul>` +
        `</section>`,
    )
    .join("");

  return (
    `<article class="release${latest ? " latest" : ""}${single ? " single" : ""}" id="${id}" aria-labelledby="${single ? "page-title" : `${id}-title`}">` +
    (single
      ? ""
      : `<header class="release-head">` +
        `<h3 class="release-title" id="${id}-title"><a href="${releasePage(release.version)}">${escape(release.version)}</a>${latest ? `<span class="release-latest">Latest</span>` : ""}</h3>` +
        dateAndCounts(release) +
        `</header>`) +
    warning +
    intro +
    sections +
    `</article>`
  );
}

/** The page's releases as HTML, or a note that the first is yet to come. */
export function patchNotesHtml(releases: readonly Release[], only?: string): string {
  const listed = patchNoteReleases(releases);
  if (!listed.length)
    return `<p class="release-empty"><img src="images/whetstone-icon.png" alt="" width="17" height="17" /><span>The first patch notes arrive with Whetstone's next release.</span></p>`;
  return listed
    .filter((r) => only === undefined || r.version === only)
    .map((r) => releaseHtml(r, r === listed[0], only !== undefined))
    .join("\n");
}

/**
 * A release's own page's header: its version as the title, with the badge if
 * it's the latest, then the day and the counts by kind, all in the one bar.
 */
export function releaseTitleHtml(releases: readonly Release[], version: string): string {
  const listed = patchNoteReleases(releases);
  const release = listed.find((r) => r.version === version);
  if (!release) throw new Error(`no patch notes for ${version}`);
  const latest = listed[0] === release;
  return (
    `<div class="release-head-row">` +
    `<h2 class="page-title" id="page-title">${escape(version)}${latest ? `<span class="release-latest">Latest</span>` : ""}</h2>` +
    dateAndCounts(release) +
    `</div>`
  );
}
