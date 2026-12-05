/**
 * The unreleased changes: one-line notes in `changes/*.md`, a file per PR so
 * that PRs don't conflict, which `release.ts` turns into a release.
 *
 * A line is `kind: note`, with a `!` before the colon if saves don't carry
 * over.
 */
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
      return { kind: kind as ChangeKind, text: text!, breaksSaves: bang === "!" };
    });
  if (!changes.length) throw new Error(`${file}: no changes`);
  return changes;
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

/** `changes` as a release: features first, then changes, fixes and the rest. */
export function toRelease(version: string, changes: readonly Change[]): Release {
  return {
    version,
    savesCarryOver: !changes.some((c) => c.breaksSaves),
    changes: CHANGE_KINDS.flatMap((kind) => changes.filter((c) => c.kind === kind)).map(
      ({ kind, text }) => ({ kind, text }),
    ),
  };
}

const HEADINGS: Record<ChangeKind, string> = {
  feature: "New",
  change: "Changed",
  fix: "Fixed",
  misc: "Other",
};

/** `release`'s notes for its GitHub release, in Markdown that Discord reads too. */
export function releaseNotes(release: Release): string {
  const sections = CHANGE_KINDS.flatMap((kind) => {
    const lines = release.changes.filter((c) => c.kind === kind).map((c) => `- ${c.text}`);
    return lines.length ? [`## ${HEADINGS[kind]}\n${lines.join("\n")}`] : [];
  });
  if (!release.savesCarryOver)
    sections.unshift("**Saves from the last release don't carry over.**");
  return sections.join("\n\n");
}
