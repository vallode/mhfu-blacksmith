import { RELEASES } from "./releases.js";

/**
 * Version of Whetstone's patches, the newest release's (`releases.ts`): in
 * its log, its settings strings and the START menu's window. A change that
 * makes the same settings give a different disc adds a release (and bumps
 * randomfu's `LOGIC_VERSION` with it).
 */
export const WHETSTONE_VERSION: string = RELEASES[0]!.version;

/**
 * A version as players see it: "2026.12.01", or "v6" for the numbered
 * versions settings strings had before the dates.
 */
export function formatWhetstoneVersion(version: string | number): string {
  return typeof version === "number" ? `v${version}` : version;
}
