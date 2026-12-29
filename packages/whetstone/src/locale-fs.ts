/**
 * Node filesystem loader for Whetstone's community locale files
 * (`packages/whetstone/locales/<code>/<domain>.json`). Kept separate from
 * `locale.ts` so the browser web app (`apps/whetstone`) never bundles `node:fs`
 * locale directory reading — the browser fetches a pre-merged JSON file per
 * locale instead.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LOCALE_DOMAINS,
  mergeLocaleDomainFiles,
  type Locale,
  type LocaleBundle,
  type LocaleDomainFile,
} from "./locale.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_LOCALES_DIR = path.resolve(here, "..", "locales");

const readDomain = (dir: string, domain: string): LocaleDomainFile | null => {
  const filePath = path.join(dir, `${domain}.json`);
  if (!existsSync(filePath)) return null;
  return JSON.parse(readFileSync(filePath, "utf8")) as LocaleDomainFile;
};

/** Every string in `value`, by its keys. */
function* strings(value: unknown, at: string[] = []): Generator<[key: string, text: string]> {
  if (typeof value === "string") yield [JSON.stringify(at), value];
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) yield* strings(child, [...at, key]);
  }
}

/**
 * How much of `locale` is translated, of the English in `locales/en/`. A line
 * that is still the English one isn't: Crowdin fills what nobody has
 * translated with the source text.
 */
export function localeCoverage(
  locale: Locale,
  localesDir = DEFAULT_LOCALES_DIR,
): { translated: number; total: number } {
  let translated = 0;
  let total = 0;
  for (const domain of LOCALE_DOMAINS) {
    const theirs = new Map(strings(readDomain(path.join(localesDir, locale), domain)));
    for (const [key, english] of strings(readDomain(path.join(localesDir, "en"), domain))) {
      total++;
      const text = theirs.get(key);
      if (text && text !== english) translated++;
    }
  }
  return { translated, total };
}

/**
 * Loads and merges all domain JSON files for `locale` from `localesDir`.
 * Returns `null` for `"en"` or when no domain files exist for `locale`.
 */
export function loadLocaleBundle(
  locale: Locale,
  localesDir = DEFAULT_LOCALES_DIR,
): LocaleBundle | null {
  if (locale === "en") return null;
  const dir = path.join(localesDir, locale);
  const files: LocaleDomainFile[] = [];
  for (const domain of LOCALE_DOMAINS) {
    const file = readDomain(dir, domain);
    if (file) files.push(file);
  }
  if (files.length === 0) return null;
  return mergeLocaleDomainFiles(locale, files);
}
