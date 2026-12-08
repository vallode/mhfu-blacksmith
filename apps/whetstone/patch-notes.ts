/**
 * The patch notes page's releases (patch-notes.html), which build.mjs writes
 * in place of its <!--RELEASES--> mark: Whetstone's releases, newest first,
 * each with its notes under New, Changed, Fixed and Other.
 *
 * Only releases made from change notes are listed (`changes/`, turned into a
 * release by `pnpm release:whetstone`): their every change has a kind. The
 * releases before them were written another way and aren't patch notes.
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

function releaseHtml(release: Release, latest: boolean): string {
  const id = releaseId(release.version);
  const day = releaseDay(release.version);
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const groups = CHANGE_KINDS.map((kind) => ({
    kind,
    notes: release.changes.filter((c) => c.kind === kind).map((c) => c.text),
  })).filter((g) => g.notes.length);

  const counts = groups
    .map(
      (g) =>
        `<li class="release-count kind-${g.kind}">${g.notes.length} ${CHANGE_HEADINGS[g.kind].toLowerCase()}</li>`,
    )
    .join("");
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
        `<h4 class="release-group-title" id="${id}-${g.kind}">${sprite(g.kind)}${CHANGE_HEADINGS[g.kind]}</h4>` +
        `<ul class="release-notes">${g.notes.map((n, i) => noteHtml(n, g.notes[i - 1])).join("")}</ul>` +
        `</section>`,
    )
    .join("");

  return (
    `<article class="release${latest ? " latest" : ""}" id="${id}" aria-labelledby="${id}-title">` +
    `<header class="release-head">` +
    `<h3 class="release-title" id="${id}-title"><a href="#${id}">${escape(release.version)}</a>${latest ? `<span class="release-latest">Latest</span>` : ""}</h3>` +
    `<p class="release-date"><time datetime="${day}">${date}</time></p>` +
    `<ul class="release-counts" aria-label="In this release">${counts}</ul>` +
    `</header>` +
    warning +
    intro +
    sections +
    `</article>`
  );
}

/** The page's releases as HTML, or a note that the first is yet to come. */
export function patchNotesHtml(releases: readonly Release[]): string {
  const listed = patchNoteReleases(releases);
  if (!listed.length)
    return `<p class="release-empty"><img src="images/whetstone-icon.png" alt="" width="17" height="17" /><span>The first patch notes arrive with Whetstone's next release.</span></p>`;
  return listed.map((r, i) => releaseHtml(r, i === 0)).join("\n");
}
