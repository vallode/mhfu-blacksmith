import { RELEASE_META } from "./release-meta.js";

/**
 * Version of Whetstone's patches, the newest release's (`release-meta.ts`): in
 * its log, its settings strings and the START menu's window. Between
 * releases, a build keeps the last one's version.
 */
export const WHETSTONE_VERSION: string = RELEASE_META[0]!.version;

/**
 * A version as players see it: "2026.12.01", or "v6" for the numbered
 * versions settings strings had before the dates.
 */
export function formatWhetstoneVersion(version: string | number): string {
  return typeof version === "number" ? `v${version}` : version;
}
