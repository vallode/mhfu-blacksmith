/**
 * randomfu's releases, newest first: its release notes, written for
 * players. The newest one's version is `LOGIC_VERSION` (`version.ts`).
 *
 * A change that alters a seed's output adds a release at the top, in the
 * same PR. A Whetstone release changes discs too, so it adds one here that
 * names it in `whetstone`, whose notes it shares (`whetstone/src/releases.ts`).
 */
import type { OptionKey } from "./settings.js";

export interface Release {
  /** The logic version: one more than the release before. */
  version: number;
  /** The Whetstone release this one brings in, if any: its notes apply too. */
  whetstone?: string;
  /** What changed in randomfu itself, each under the option it's about. */
  changes: readonly { option?: OptionKey; text: string }[];
}

export const RELEASES: readonly Release[] = [
  { version: 27, whetstone: "2026.12.01.3", changes: [] },
  { version: 26, whetstone: "2026.12.01.2", changes: [] },
  { version: 25, whetstone: "2026.12.01", changes: [] },
];
