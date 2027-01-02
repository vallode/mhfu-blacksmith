/**
 * Every release's version and whether saves carried over to it, newest
 * first: `RELEASES` (`releases.ts`) without its notes, so the web app's page
 * needn't load them. `pnpm release:whetstone` writes both.
 */
export interface ReleaseMeta {
  /**
   * The day it came out, as "2026.12.01". A second release the same day is
   * "2026.12.01.2", a third ".3".
   */
  version: string;
  /**
   * Whether a save from the release before keeps working: false when
   * Whetstone's save data moved, so the player should start a fresh one.
   */
  savesCarryOver: boolean;
}

export const RELEASE_META: readonly ReleaseMeta[] = [
  { version: "2026.12.31.2", savesCarryOver: true },
  { version: "2026.12.31", savesCarryOver: true },
  { version: "2026.12.29", savesCarryOver: true },
  { version: "2026.12.27", savesCarryOver: true },
  { version: "2026.12.24.3", savesCarryOver: true },
  { version: "2026.12.24.2", savesCarryOver: true },
  { version: "2026.12.24", savesCarryOver: true },
  { version: "2026.12.23.2", savesCarryOver: true },
  { version: "2026.12.23", savesCarryOver: true },
  { version: "2026.12.22", savesCarryOver: true },
  { version: "2026.12.20.2", savesCarryOver: true },
  { version: "2026.12.20", savesCarryOver: true },
  { version: "2026.12.19.2", savesCarryOver: true },
  { version: "2026.12.19", savesCarryOver: true },
  { version: "2026.12.18.2", savesCarryOver: true },
  { version: "2026.12.18", savesCarryOver: true },
  { version: "2026.12.16.2", savesCarryOver: true },
  { version: "2026.12.16", savesCarryOver: true },
  { version: "2026.12.15", savesCarryOver: true },
  { version: "2026.12.13", savesCarryOver: true },
  { version: "2026.12.09.3", savesCarryOver: true },
  { version: "2026.12.09.2", savesCarryOver: true },
  { version: "2026.12.09", savesCarryOver: true },
  { version: "2026.12.08.3", savesCarryOver: true },
  { version: "2026.12.08.2", savesCarryOver: true },
  { version: "2026.12.08", savesCarryOver: true },
  { version: "2026.12.07", savesCarryOver: true },
  { version: "2026.12.03.14", savesCarryOver: true },
  { version: "2026.12.03.13", savesCarryOver: true },
  { version: "2026.12.03.12", savesCarryOver: true },
  { version: "2026.12.03.11", savesCarryOver: true },
  { version: "2026.12.03.10", savesCarryOver: true },
  { version: "2026.12.03.9", savesCarryOver: true },
  { version: "2026.12.03.8", savesCarryOver: true },
  { version: "2026.12.03.7", savesCarryOver: true },
  { version: "2026.12.03.6", savesCarryOver: true },
  { version: "2026.12.03.5", savesCarryOver: true },
  { version: "2026.12.03.4", savesCarryOver: true },
  { version: "2026.12.03.3", savesCarryOver: true },
  { version: "2026.12.03.2", savesCarryOver: true },
  { version: "2026.12.03", savesCarryOver: true },
  { version: "2026.12.02.4", savesCarryOver: true },
  { version: "2026.12.02.3", savesCarryOver: true },
  { version: "2026.12.02.2", savesCarryOver: true },
  { version: "2026.12.02", savesCarryOver: true },
  { version: "2026.12.01.17", savesCarryOver: true },
  { version: "2026.12.01.16", savesCarryOver: true },
  { version: "2026.12.01.15", savesCarryOver: true },
  { version: "2026.12.01.14", savesCarryOver: true },
  { version: "2026.12.01.13", savesCarryOver: true },
  { version: "2026.12.01.12", savesCarryOver: true },
  { version: "2026.12.01.11", savesCarryOver: true },
  { version: "2026.12.01.10", savesCarryOver: false },
  { version: "2026.12.01.9", savesCarryOver: true },
  { version: "2026.12.01.8", savesCarryOver: true },
  { version: "2026.12.01.7", savesCarryOver: true },
  { version: "2026.12.01.6", savesCarryOver: true },
  { version: "2026.12.01.5", savesCarryOver: true },
  { version: "2026.12.01.4", savesCarryOver: true },
  { version: "2026.12.01.3", savesCarryOver: true },
  { version: "2026.12.01.2", savesCarryOver: true },
  { version: "2026.12.01", savesCarryOver: true },
];
