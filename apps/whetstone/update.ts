/**
 * What the builder says about a checked disc, and what updating one made by
 * an earlier Whetstone means. Pure: no DOM, so the tests can read it.
 */
import type { Release } from "whetstone/src/releases.js";
import { formatWhetstoneVersion } from "whetstone/src/version.js";
import type { Response } from "./protocol.js";

type Checked = Extract<Response, { type: "checked" }>;

const OLD_PATCHED_DISC =
  "That disc was patched by an older Whetstone or by randomfu, which can't be updated. Choose your original, unpatched disc image instead.";

/** The checked disc as players know it: "FUComplete (ULJM05500)", "ULES01213 (EU)". */
export function discName(d: Checked): string {
  if (d.fuc) return `FUComplete (${d.discId})`;
  return `${d.discId ?? "This disc"}${d.region ? ` (${d.region.toUpperCase()})` : ""}`;
}

/** The releases newer than `version`, newest first; none if it isn't one of them. */
export function releasesSince(releases: readonly Release[], version: string): Release[] {
  const at = releases.findIndex((release) => release.version === version);
  return at === -1 ? [] : releases.slice(0, at);
}

/** What the disc picker says about a checked disc, and whether it reads as a pass. */
export function checkedMessage(
  r: Checked,
  current: string,
  releases: readonly Release[],
): { text: string; tone: "ok" | "err" } {
  if (r.patched && r.previous) {
    const made = formatWhetstoneVersion(r.previous.version);
    if (r.previous.version === current) {
      return {
        text: `${discName(r)} was made by Whetstone ${made}. It'll be made again.`,
        tone: "ok",
      };
    }
    const lost = releasesSince(releases, r.previous.version).some(
      (release) => !release.savesCarryOver,
    );
    return {
      text:
        `${discName(r)} was made by Whetstone ${made}. It'll be updated to ` +
        `${formatWhetstoneVersion(current)}.` +
        (lost ? " Saves from it won't carry over: start a new one." : ""),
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
    return { text: `${discName(r)} is supported. Ready when you are!`, tone: "ok" };
  }
  return {
    text: `${discName(r)} isn't supported (the EU, US, JP and FUC discs are).`,
    tone: "err",
  };
}

/** Whether the disc can be patched: supported, and either untouched or able to be restored. */
export function discUsable(r: Checked): boolean {
  return r.supported && (!r.patched || r.previous !== null);
}
