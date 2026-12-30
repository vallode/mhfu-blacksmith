/** The builder's settings: as the player left them, from a file, and against the last run's. */
import { isLocale, type Locale } from "whetstone/src/locale.js";
import {
  WHETSTONE_OPTIONS,
  SettingsError,
  applyWhetstoneSettings,
  defaultWhetstoneSettings,
  encodeWhetstoneSettings,
  whetstoneSettingsFromJson,
  type WhetstoneSettings,
} from "whetstone/src/settings.js";
import { EVERYTHING_ON, PRESETS, pageSettings, presetSettings } from "./steps.js";

/** Where the browser keeps them. */
export const STORE = "whetstone.web.v1";

/** What's kept under `STORE` for `settings`. */
export function storedSettings(settings: WhetstoneSettings): string {
  return JSON.stringify({ settings });
}

/**
 * The settings the player had last time, or on a first visit the first
 * preset's. A page that doesn't show the options has everything on, and keeps
 * only the language, if it's one of `languages`.
 */
export function restoreSettings(
  storage: () => Pick<Storage, "getItem">,
  showOptions: boolean,
  languages: readonly { code: Locale }[],
): WhetstoneSettings {
  const fresh = showOptions ? presetSettings(PRESETS[0]!) : EVERYTHING_ON;
  try {
    const { settings: stored } = JSON.parse(storage().getItem(STORE) ?? "{}") as {
      settings?: Record<string, unknown>;
    };
    if (!stored) return fresh;
    if (!showOptions) {
      const lang = stored["mods.language"];
      return isLocale(lang) && languages.some((l) => l.code === lang)
        ? applyWhetstoneSettings(fresh, { "mods.language": lang })
        : fresh;
    }
    // An option missing from them is newer, so it keeps its default; one no longer here is dropped.
    const known = new Set<string>(WHETSTONE_OPTIONS.map((o) => o.key));
    const kept = Object.fromEntries(Object.entries(stored).filter(([k]) => known.has(k)));
    return pageSettings(applyWhetstoneSettings(defaultWhetstoneSettings(), kept));
  } catch {
    // Damaged, or storage is off.
    return fresh;
  }
}

/** The most a settings file can have: a disc picked by mistake is never read. */
export const MAX_SETTINGS_FILE = 256 * 1024;

/** The settings in a JSON file the player chose. */
export async function importSettings(
  file: Pick<File, "size" | "text">,
): Promise<WhetstoneSettings> {
  if (file.size > MAX_SETTINGS_FILE) {
    throw new SettingsError("That file is too large to be a Whetstone settings JSON file.");
  }
  return pageSettings(whetstoneSettingsFromJson(await file.text()));
}

/** What a run was made from, to tell when its results no longer match. */
export interface RanWith {
  /** The settings' share string. */
  settings: string;
  iso: File;
}

/** Whether the last run's results are of other settings or another disc than those chosen now. */
export function isStale(
  ranWith: RanWith | null,
  settings: WhetstoneSettings,
  iso: File | null,
): boolean {
  return (
    ranWith !== null &&
    (ranWith.settings !== encodeWhetstoneSettings(settings) || ranWith.iso !== iso)
  );
}
