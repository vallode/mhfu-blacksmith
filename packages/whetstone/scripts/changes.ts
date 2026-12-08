/**
 * The unreleased changes: one-line notes in `changes/*.md`, a file per PR so
 * that PRs don't conflict, which `release.ts` turns into a release.
 *
 * A line is `kind: note`, with a `!` before the colon if saves don't carry
 * over. A note starts with its subject, `Subject: what changed`, as Dota 2's
 * patch notes do, so that a release lists notes on one thing together; a
 * Guild perk's and a pact's subject is fixed (`subjectProblem`).
 */
import { readFileSync } from "node:fs";
import type { ChangeKind, Release } from "../src/releases.js";

export const CHANGE_KINDS: readonly ChangeKind[] = ["feature", "change", "fix", "misc"];

export interface Change {
  kind: ChangeKind;
  text: string;
  breaksSaves: boolean;
}

const LINE = /^([a-z]+)(!?): (\S.*)$/;

/** The changes in one file of `changes/`, named `file` in errors. */
export function parseChanges(file: string, source: string): Change[] {
  const changes = source
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line): Change => {
      const match = LINE.exec(line);
      if (!match) throw new Error(`${file}: not "kind: note": ${line}`);
      const [, kind, bang, text] = match;
      if (!CHANGE_KINDS.includes(kind as ChangeKind))
        throw new Error(`${file}: ${kind} isn't one of ${CHANGE_KINDS.join(", ")}`);
      const problem = subjectProblem(kind as ChangeKind, text!);
      if (problem) throw new Error(`${file}: ${problem}: ${line}`);
      return { kind: kind as ChangeKind, text: text!, breaksSaves: bang === "!" };
    });
  if (!changes.length) throw new Error(`${file}: no changes`);
  return changes;
}

/** The longest a subject may be: a name, not a sentence. */
export const SUBJECT_MAX = 40;

/** A note's subject: what comes before its first colon, if it's short enough to be one. */
export function noteSubject(text: string): string | undefined {
  const match = /^([^:]+): \S/.exec(text);
  return match && match[1]!.length <= SUBJECT_MAX ? match[1] : undefined;
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A pattern for any of `names` as a whole word, as written (case counts). */
const anyName = (names: readonly string[]) =>
  new RegExp(`(?<![\\w'])(?:${names.map(escapeRegex).join("|")})(?![\\w'])`);

/**
 * Perks that share their name with something else in the game, which a note
 * names without meaning the perk: the Bestiary perk is a part of the
 * Bestiary.
 */
const NOT_ONLY_PERKS = new Set(["Bestiary"]);

/**
 * The Guild perks' and pacts' names, read from the blob's own tables: the
 * perks in `perks-chart.h` (not the islands' keystones), the pacts in
 * `pact.c`'s penalties, each up to its colon ("Hunted: monsters follow
 * you" is Hunted).
 */
function blobNames() {
  const blob = (file: string) => readFileSync(new URL(`../blob/${file}`, import.meta.url), "utf8");
  const perks = [
    ...blob("perks-chart.h").matchAll(/^\s*\{"([^"]+)", "[^"]*", (?:-?\d+, ){4}(\w+),/gm),
  ]
    .filter(([, name, size]) => size !== "KEYSTONE" && !NOT_ONLY_PERKS.has(name!))
    .map(([, name]) => name!);
  const table = /penalty\[PENALTIES\] = \{([\s\S]*?)\n\};/.exec(blob("pact.c"))?.[1];
  const pacts = [...(table ?? "").matchAll(/\{"([^"]+)", /g)].map(
    ([, name]) => name!.split(":")[0]!,
  );
  if (perks.length < 50 || pacts.length < 20)
    throw new Error("couldn't read the Guild perks' and pacts' names from the blob");
  return { perks: anyName(perks), pacts: anyName(pacts) };
}
let names: ReturnType<typeof blobNames> | undefined;

/**
 * Subjects a Guild perk's or a pact's note must start with: a new one's
 * (features only), a changed one's (`Guild perk: Sighting …`, never a
 * feature), and the whole system's (never a new one).
 */
const FIXED_SUBJECTS = [
  {
    thing: "Guild perk",
    word: /\bperks?\b/i,
    named: () => (names ??= blobNames()).perks,
    added: "New guild perk",
    changed: "Guild perk",
    system: "Guild perks",
  },
  {
    thing: "pact",
    word: /\bpacts?\b/i,
    named: () => (names ??= blobNames()).pacts,
    added: "New pact",
    changed: "Pact",
    system: "Hunter's Pact",
  },
] as const;

/** What's wrong with a note's subject, if anything. */
export function subjectProblem(kind: ChangeKind, text: string): string | undefined {
  const subject = noteSubject(text);
  if (!subject)
    return `start with what it's about, "Subject: what changed", a subject of at most ${SUBJECT_MAX} characters`;
  const rest = text.slice(subject.length + 1);
  for (const { word, named, added, changed, system } of FIXED_SUBJECTS) {
    if (subject === added && kind !== "feature") return `"${added}:" is for a feature`;
    if (subject === changed && kind === "feature") return `a new one starts "${added}:"`;
    if (
      subject === system &&
      kind === "feature" &&
      /\bnew\b/i.test(rest) &&
      (word.test(rest) || named().test(rest))
    )
      return `a new one starts "${added}:", one note each`;
  }
  if (
    FIXED_SUBJECTS.some((f) => subject === f.added || subject === f.changed || subject === f.system)
  )
    return undefined;
  for (const { thing, word, named, added, changed, system } of FIXED_SUBJECTS) {
    const name = named().exec(text)?.[0];
    if (word.test(text) || name)
      return `${name ? `names the ${thing} ${name}: ` : ""}start with "${added}:" (a new one), "${changed}: <name>" (a changed one) or "${system}:" (all of them)`;
  }
  return undefined;
}

/**
 * The version of a release made on `day` ("2026.12.01") after `latest`. A
 * `day` before `latest`'s, from a clock in an earlier timezone, counts as it.
 */
export function nextVersion(latest: string, day: string): string {
  const parts = latest.split(".");
  const latestDay = parts.slice(0, 3).join(".");
  return day > latestDay ? day : `${latestDay}.${Number(parts[3] ?? 1) + 1}`;
}

/**
 * `changes` as a release: features first, then changes, fixes and the rest,
 * and within a kind, notes on one subject together, where its first one was.
 */
export function toRelease(version: string, changes: readonly Change[], intro?: string): Release {
  const trimmedIntro = intro?.trim();
  return {
    version,
    savesCarryOver: !changes.some((c) => c.breaksSaves),
    ...(trimmedIntro ? { intro: trimmedIntro } : {}),
    changes: CHANGE_KINDS.flatMap((kind) => {
      const ofKind = changes.filter((c) => c.kind === kind);
      const subjects = [...new Set(ofKind.map((c) => noteSubject(c.text)))];
      return subjects.flatMap((s) => ofKind.filter((c) => noteSubject(c.text) === s));
    }).map(({ kind, text }) => ({ kind, text })),
  };
}

/** Each kind's heading in release notes, on GitHub and the patch notes page. */
export const CHANGE_HEADINGS: Record<ChangeKind, string> = {
  feature: "New",
  change: "Changed",
  fix: "Fixed",
  misc: "Other",
};

/** `release`'s notes for its GitHub release, in Markdown that Discord reads too. */
export function releaseNotes(release: Release): string {
  const sections = CHANGE_KINDS.flatMap((kind) => {
    const lines = release.changes
      .filter((c) => c.kind === kind)
      .map((c) => {
        const subject = noteSubject(c.text);
        return subject ? `- **${subject}:**${c.text.slice(subject.length + 1)}` : `- ${c.text}`;
      });
    return lines.length ? [`## ${CHANGE_HEADINGS[kind]}\n${lines.join("\n")}`] : [];
  });
  if (release.intro?.trim()) sections.unshift(release.intro.trim());
  if (!release.savesCarryOver)
    sections.unshift("**Saves from the last release don't carry over.**");
  return sections.join("\n\n");
}
