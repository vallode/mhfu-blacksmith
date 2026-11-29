/**
 * The user's site preferences (Options page), kept in localStorage. Pure
 * read/write helpers, so code that runs before React state exists (the tree
 * filter's initial value) can read them too; components use
 * PreferencesContext.
 */
import { STAGES, type Tier } from "./min-rank";
import { isTreeFilterId, type TreeFilterId } from "./tree-filter";
import { isLocale, type Locale } from "./i18n/locales";

export interface Preferences {
  /** The site's language, or "auto" to follow the browser's. */
  language: Locale | "auto";
  /** Show the true (raw) attack and element values in brackets next to the displayed ones. */
  showRawValues: boolean;
  /** An Effective raw row on weapon pages: true attack × sharpness × affinity. */
  showEffectiveRaw: boolean;
  /** Pulse the green hover and selection highlights (off: a steady highlight). */
  animateHighlights: boolean;
  /** Gold names for equipment in the loaded hunter's equipment box. */
  markOwned: boolean;
  /** Material squares and the craftable highlight on weapon tree rows. */
  showCraftProgress: boolean;
  /** "owned/required" material amounts in recipes. */
  showMaterialCounts: boolean;
  /** Count a recipe's zenny cost when deciding whether a weapon can be made. */
  checkZenny: boolean;
  /** CLEAR!! on quests the loaded hunter has cleared. */
  markCleared: boolean;
  /** The loaded hunter's kill and capture counts on monster pages. */
  showHuntRecords: boolean;
  /** The weapon tree filter a new visit starts on. */
  defaultTreeFilter: TreeFilterId;
  /** The highest guild quest the hunter can take (one of `STAGES`), or null to show all gear. */
  questProgress: Tier | null;
}

export const DEFAULT_PREFERENCES: Preferences = {
  language: "auto",
  showRawValues: true,
  showEffectiveRaw: false,
  animateHighlights: true,
  markOwned: true,
  showCraftProgress: true,
  showMaterialCounts: true,
  checkZenny: true,
  markCleared: true,
  showHuntRecords: true,
  defaultTreeFilter: "all",
  questProgress: null,
};

export const PREFERENCES_KEY = "mhfu_prefs";

/** Keeps only stored values of the right type, so an old or hand-edited entry can't break the site. */
export function parsePreferences(raw: string | null): Preferences {
  if (!raw) return DEFAULT_PREFERENCES;
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return DEFAULT_PREFERENCES;
  }
  if (!stored || typeof stored !== "object") return DEFAULT_PREFERENCES;
  const record = stored as Record<string, unknown>;
  const prefs = { ...DEFAULT_PREFERENCES };
  for (const key of Object.keys(DEFAULT_PREFERENCES) as (keyof Preferences)[]) {
    const value = record[key];
    if (key === "language") {
      if (value === "auto" || isLocale(value)) prefs.language = value;
    } else if (key === "defaultTreeFilter") {
      if (isTreeFilterId(value)) prefs.defaultTreeFilter = value;
    } else if (key === "questProgress") {
      // The stage itself, not the parsed copy, so it compares equal to the choices.
      const t = value as Partial<Tier> | null;
      prefs.questProgress = STAGES.find((s) => s.rank === t?.rank && s.stars === t?.stars) ?? null;
    } else if (typeof value === "boolean") {
      prefs[key] = value;
    }
  }
  return prefs;
}

export function readPreferences(): Preferences {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;
  try {
    return parsePreferences(localStorage.getItem(PREFERENCES_KEY));
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function writePreferences(prefs: Preferences): void {
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors (e.g. private browsing quota); the choice lasts until reload.
  }
}
