import { RELEASES } from "./releases.js";

/**
 * Version of the randomization logic, the newest release's (`releases.ts`):
 * in the spoiler log and settings strings. A change to a seed's output adds
 * a release.
 */
export const LOGIC_VERSION: number = RELEASES[0]!.version;
