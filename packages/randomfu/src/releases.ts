/**
 * randomfu's releases, newest first: its release notes, written for
 * players. The newest one's version is `LOGIC_VERSION` (`version.ts`).
 *
 * A change that alters a seed's output adds a release at the top, in the
 * same PR. A Whetstone release changes discs too, so it adds one here that
 * names it in `whetstone`, whose notes it shares (`whetstone/src/releases.ts`);
 * `pnpm release:whetstone` writes that one.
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
  { version: 85, whetstone: "2026.12.31.2", changes: [] },
  { version: 84, whetstone: "2026.12.31", changes: [] },
  { version: 83, whetstone: "2026.12.29", changes: [] },
  { version: 82, whetstone: "2026.12.27", changes: [] },
  { version: 81, whetstone: "2026.12.24.3", changes: [] },
  { version: 80, whetstone: "2026.12.24.2", changes: [] },
  { version: 79, whetstone: "2026.12.24", changes: [] },
  { version: 78, whetstone: "2026.12.23.2", changes: [] },
  { version: 77, whetstone: "2026.12.23", changes: [] },
  { version: 76, whetstone: "2026.12.22", changes: [] },
  { version: 75, whetstone: "2026.12.20.2", changes: [] },
  { version: 74, whetstone: "2026.12.20", changes: [] },
  { version: 73, whetstone: "2026.12.19.2", changes: [] },
  { version: 72, whetstone: "2026.12.19", changes: [] },
  { version: 71, whetstone: "2026.12.18.2", changes: [] },
  { version: 70, whetstone: "2026.12.18", changes: [] },
  { version: 69, whetstone: "2026.12.16.2", changes: [] },
  { version: 68, whetstone: "2026.12.16", changes: [] },
  { version: 67, whetstone: "2026.12.15", changes: [] },
  { version: 66, whetstone: "2026.12.13", changes: [] },
  { version: 65, whetstone: "2026.12.09.3", changes: [] },
  { version: 64, whetstone: "2026.12.09.2", changes: [] },
  { version: 63, whetstone: "2026.12.09", changes: [] },
  { version: 62, whetstone: "2026.12.08.3", changes: [] },
  { version: 61, whetstone: "2026.12.08.2", changes: [] },
  { version: 60, whetstone: "2026.12.08", changes: [] },
  { version: 59, whetstone: "2026.12.07", changes: [] },
  { version: 58, whetstone: "2026.12.03.14", changes: [] },
  { version: 57, whetstone: "2026.12.03.13", changes: [] },
  { version: 56, whetstone: "2026.12.03.12", changes: [] },
  { version: 55, whetstone: "2026.12.03.11", changes: [] },
  { version: 54, whetstone: "2026.12.03.10", changes: [] },
  { version: 53, whetstone: "2026.12.03.9", changes: [] },
  { version: 52, whetstone: "2026.12.03.8", changes: [] },
  { version: 51, whetstone: "2026.12.03.7", changes: [] },
  { version: 50, whetstone: "2026.12.03.6", changes: [] },
  { version: 49, whetstone: "2026.12.03.5", changes: [] },
  { version: 48, whetstone: "2026.12.03.4", changes: [] },
  { version: 47, whetstone: "2026.12.03.3", changes: [] },
  { version: 46, whetstone: "2026.12.03.2", changes: [] },
  { version: 45, whetstone: "2026.12.03", changes: [] },
  { version: 44, whetstone: "2026.12.02.4", changes: [] },
  { version: 43, whetstone: "2026.12.02.3", changes: [] },
  { version: 42, whetstone: "2026.12.02", changes: [] },
  { version: 41, whetstone: "2026.12.01.17", changes: [] },
  { version: 40, whetstone: "2026.12.01.16", changes: [] },
  { version: 39, whetstone: "2026.12.01.15", changes: [] },
  { version: 38, whetstone: "2026.12.01.14", changes: [] },
  { version: 37, whetstone: "2026.12.01.13", changes: [] },
  { version: 36, whetstone: "2026.12.01.12", changes: [] },
  { version: 35, whetstone: "2026.12.01.11", changes: [] },
  { version: 34, whetstone: "2026.12.01.10", changes: [] },
  { version: 33, whetstone: "2026.12.01.9", changes: [] },
  { version: 32, whetstone: "2026.12.01.8", changes: [] },
  { version: 31, whetstone: "2026.12.01.7", changes: [] },
  { version: 30, whetstone: "2026.12.01.6", changes: [] },
  {
    version: 29,
    whetstone: "2026.12.01.5",
    changes: [
      {
        text: "On a JP disc, FUComplete included, hints, the spoiler log and rewritten quest text name monsters and equipment as the English game does, such as Plum D.Hermitaur and Hornet Helm. A shorter name can fit a goal line the old one didn't, so a seed's quest goals can differ.",
      },
      { text: "On every disc, the spoiler log spells equipment names as the game does." },
    ],
  },
  { version: 28, whetstone: "2026.12.01.4", changes: [] },
  { version: 27, whetstone: "2026.12.01.3", changes: [] },
  { version: 26, whetstone: "2026.12.01.2", changes: [] },
  { version: 25, whetstone: "2026.12.01", changes: [] },
];
