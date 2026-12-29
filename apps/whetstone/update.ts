/**
 * What the builder says about a checked disc, and what updating one made by
 * an earlier Whetstone means. Pure: no DOM, so the tests can read it.
 */
import type { ReleaseMeta } from "whetstone/src/release-meta.js";
import type { DiscOutcome } from "./analytics/events.js";
import { formatWhetstoneVersion } from "whetstone/src/version.js";
import type { Response } from "./protocol.js";

type Checked = Extract<Response, { type: "checked" }>;

const OLD_PATCHED_DISC =
  "This game was patched by an older Whetstone or by randomfu, so it can't be updated. Choose your original, unpatched game instead.";

const UNSUPPORTED =
  "This game won't work with Whetstone. Choose Monster Hunter Freedom Unite (European or American), Monster Hunter Portable 2nd G (Japanese) or FUComplete.";

const NEWER_UNDO =
  "This game has a newer Whetstone than this page. Reload the page and try again. If that doesn't help, choose your original, unpatched game.";

const BROKEN_UNDO =
  "This Whetstone game is incomplete or was changed after it was made, so it can't be updated. Copy it to this device again, or choose your original, unpatched game.";

/** The last release that saved elsewhere on FUComplete 1.3 and older (`saveFolderMoved`). */
const LAST_BEFORE_MOVE = "2026.12.24.3";

/**
 * For a disc whose save folder moved. "Yet", as the hunter may be there
 * already: builds since the move keep the last release's version until the next.
 */
const MOVED =
  " Your hunter is now kept in WHSTONE_FUC. If you've played Whetstone and yours isn't there yet, the FAQ says how to copy it.";

/** The checked disc as players know it: "FUComplete", "Freedom Unite (EU)", "Portable 2nd G (JP)". */
export function discName(d: Checked): string {
  if (d.fuc) return "FUComplete";
  if (!d.region) return "Unknown game";
  return d.region === "jp" ? "Portable 2nd G (JP)" : `Freedom Unite (${d.region.toUpperCase()})`;
}

/**
 * Orders two date versions ("2026.12.09", "2026.12.09.2"): negative when `a`
 * is older, positive when newer. Parts compare as numbers, and a missing
 * part counts as 0, so "2026.12.09" < "2026.12.09.2".
 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The releases newer than `version`, newest first; none if it isn't one of them. */
export function releasesSince(releases: readonly ReleaseMeta[], version: string): ReleaseMeta[] {
  const at = releases.findIndex((release) => release.version === version);
  return at === -1 ? [] : releases.slice(0, at);
}

/**
 * What the disc picker says about a checked disc, and whether it reads as a
 * pass: a disc is usable exactly when the tone is "ok" (`discUsable`). `notice`
 * marks a pass that says something the player has to know about their save.
 */
export function checkedMessage(
  r: Checked,
  current: string,
  releases: readonly ReleaseMeta[],
): { text: string; tone: "ok" | "err"; notice?: true } {
  const unsupported = { text: UNSUPPORTED, tone: "err" as const };
  if (r.patched && r.previous) {
    if (!r.supported) return unsupported;
    const made = formatWhetstoneVersion(r.previous.version);
    const moved =
      r.saveFolderMoved && compareVersions(r.previous.version, LAST_BEFORE_MOVE) <= 0 ? MOVED : "";
    // Between releases a build keeps the last release's version, so the same
    // version can still mean newer patches: worth patching again.
    if (r.previous.version === current) {
      return {
        text: `This game already has Whetstone ${made}. Patching it again picks up any fixes made since.${moved}`,
        tone: "ok",
        ...(moved && { notice: true }),
      };
    }
    // Newer than this page: a tab left open from before a release. A version
    // that's older but not in the list (a preview or local build) is updated
    // as usual, saying nothing about saves, since its releases aren't known.
    if (compareVersions(r.previous.version, current) > 0) {
      return {
        text: `This game has a newer Whetstone (${made}) than this page. Reload the page and try again.`,
        tone: "err",
      };
    }
    const since = releasesSince(releases, r.previous.version);
    const lost = since.some((release) => !release.savesCarryOver);
    const saves = lost
      ? " Your old save won't work with it, so you'll need to start a new one."
      : since.length
        ? moved || " Your save will still work."
        : moved;
    return {
      text:
        `This game has Whetstone ${made}. It'll be updated to ` +
        `${formatWhetstoneVersion(current)}.` +
        saves,
      tone: "ok",
      ...((lost || moved) && { notice: true }),
    };
  }
  if (r.patched && r.undoProblem) {
    return { text: r.undoProblem.newer ? NEWER_UNDO : BROKEN_UNDO, tone: "err" };
  }
  if (r.patched) return { text: OLD_PATCHED_DISC, tone: "err" };
  if (r.supported) {
    const moved = r.saveFolderMoved ? MOVED : "";
    return {
      text: `Your game works with Whetstone. Ready when you are!${moved}`,
      tone: "ok",
      ...(moved && { notice: true }),
    };
  }
  return unsupported;
}

/** `checkedMessage`'s answer in one word, for the events. */
export function discOutcome(
  r: Checked,
  current: string,
  releases: readonly ReleaseMeta[],
): DiscOutcome {
  const usable = discUsable(r, current, releases);
  if (usable) return r.patched ? "update" : "new";
  if (!r.supported && (r.previous || !r.patched)) return "unsupported";
  if (r.previous || r.undoProblem?.newer) return "newer";
  return r.undoProblem ? "cant-undo" : "old-patch";
}

/** Whether the disc can be patched: what `checkedMessage` passes. */
export function discUsable(r: Checked, current: string, releases: readonly ReleaseMeta[]): boolean {
  return checkedMessage(r, current, releases).tone === "ok";
}

/**
 * Whether the player's own file may be updated: only a disc Whetstone made
 * that can be updated. An original is never written to, and neither is a disc
 * whose save won't work with the new version: it's the only one that plays it.
 * (A save that only moved folder can be copied, so that disc isn't needed.)
 */
export function updatesOwnFile(
  r: Checked | null,
  current: string,
  releases: readonly ReleaseMeta[],
): boolean {
  if (!r?.patched || !r.previous || !discUsable(r, current, releases)) return false;
  // By version, not `releasesSince`: a preview's isn't in the list.
  const { version } = r.previous;
  return releases.every((to) => to.savesCarryOver || compareVersions(to.version, version) <= 0);
}

/**
 * The downloaded disc's name: the chosen file's, marked as Whetstone's once,
 * even when the file is an earlier Whetstone disc being updated.
 */
export function outputName(fileName: string): string {
  const base = fileName.replace(/\.iso$/i, "").replace(/( \(Whetstone\))+$/, "");
  return `${base} (Whetstone).iso`;
}
