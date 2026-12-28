/**
 * What the builder says about a checked disc, and what updating one made by
 * an earlier Whetstone means. Pure: no DOM, so the tests can read it.
 */
import type { Release } from "whetstone/src/releases.js";
import type { DiscOutcome } from "./analytics/events.js";
import { formatWhetstoneVersion } from "whetstone/src/version.js";
import type { Response } from "./protocol.js";

type Checked = Extract<Response, { type: "checked" }>;

const OLD_PATCHED_DISC =
  "That disc was patched by an older Whetstone or by randomfu, which can't be updated. Choose your original, unpatched disc image instead.";

/** The last release that saved elsewhere on FUComplete 1.3 and older (`saveFolderMoved`). */
const LAST_BEFORE_MOVE = "2026.12.24.3";

/**
 * For a disc whose save folder moved. "Yet", as the hunter may be there
 * already: builds since the move keep the last release's version until the next.
 */
const MOVED =
  " Your hunter is now kept in WHSTONE_FUC. If you've played Whetstone and yours isn't there yet, the FAQ says how to copy it.";

/** The checked disc as players know it: "FUComplete (ULJM05500)", "ULES01213 (EU)". */
export function discName(d: Checked): string {
  if (d.fuc) return `FUComplete (${d.discId})`;
  return `${d.discId ?? "This disc"}${d.region ? ` (${d.region.toUpperCase()})` : ""}`;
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
export function releasesSince(releases: readonly Release[], version: string): Release[] {
  const at = releases.findIndex((release) => release.version === version);
  return at === -1 ? [] : releases.slice(0, at);
}

/**
 * What the disc picker says about a checked disc, and whether it reads as a
 * pass: a disc is usable exactly when the tone is "ok" (`discUsable`).
 */
export function checkedMessage(
  r: Checked,
  current: string,
  releases: readonly Release[],
): { text: string; tone: "ok" | "err" } {
  const unsupported = {
    text: `${discName(r)} isn't supported (the EU, US, JP and FUC discs are).`,
    tone: "err" as const,
  };
  if (r.patched && r.previous) {
    if (!r.supported) return unsupported;
    const made = formatWhetstoneVersion(r.previous.version);
    const moved =
      r.saveFolderMoved && compareVersions(r.previous.version, LAST_BEFORE_MOVE) <= 0 ? MOVED : "";
    // Between releases a build keeps the last release's version, so the same
    // version can still mean newer patches: "made again with this page's".
    if (r.previous.version === current) {
      return {
        text: `${discName(r)} was made by Whetstone ${made}. It'll be made again with this page's Whetstone.${moved}`,
        tone: "ok",
      };
    }
    // Newer than this page: a tab left open from before a release. A version
    // that's older but not in the list (a preview or local build) is updated
    // as usual, saying nothing about saves, since its releases aren't known.
    if (compareVersions(r.previous.version, current) > 0) {
      return {
        text: `${discName(r)} was made by Whetstone ${made}, newer than this page's ${formatWhetstoneVersion(current)}. Reload the page to get the newest Whetstone.`,
        tone: "err",
      };
    }
    const since = releasesSince(releases, r.previous.version);
    const lost = since.some((release) => !release.savesCarryOver);
    const saves = lost
      ? " Saves from it won't carry over: start a new one."
      : since.length
        ? moved || " Your save is safe and carries over."
        : moved;
    return {
      text:
        `${discName(r)} was made by Whetstone ${made}. It'll be updated to ` +
        `${formatWhetstoneVersion(current)}.` +
        saves,
      tone: "ok",
    };
  }
  if (r.patched && r.undoProblem) {
    return {
      text: `That Whetstone disc can't be updated (${r.undoProblem}). Choose your original, unpatched disc image instead.`,
      tone: "err",
    };
  }
  if (r.patched) return { text: OLD_PATCHED_DISC, tone: "err" };
  if (r.supported) {
    const moved = r.saveFolderMoved ? MOVED : "";
    return { text: `${discName(r)} is supported. Ready when you are!${moved}`, tone: "ok" };
  }
  return unsupported;
}

/** `checkedMessage`'s answer in one word, for the events. */
export function discOutcome(
  r: Checked,
  current: string,
  releases: readonly Release[],
): DiscOutcome {
  const usable = discUsable(r, current, releases);
  if (usable) return r.patched ? "update" : "new";
  if (!r.supported && (r.previous || !r.patched)) return "unsupported";
  if (r.previous) return "newer";
  return r.undoProblem ? "cant-undo" : "old-patch";
}

/** Whether the disc can be patched: what `checkedMessage` passes. */
export function discUsable(r: Checked, current: string, releases: readonly Release[]): boolean {
  return checkedMessage(r, current, releases).tone === "ok";
}

/**
 * The downloaded disc's name: the chosen file's, marked as Whetstone's once,
 * even when the file is an earlier Whetstone disc being updated.
 */
export function outputName(fileName: string): string {
  const base = fileName.replace(/\.iso$/i, "").replace(/( \(Whetstone\))+$/, "");
  return `${base} (Whetstone).iso`;
}
