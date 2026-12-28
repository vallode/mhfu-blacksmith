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
    const filePath = path.join(dir, `${domain}.json`);
    if (!existsSync(filePath)) continue;
    files.push(JSON.parse(readFileSync(filePath, "utf8")) as LocaleDomainFile);
  }
  if (files.length === 0) return null;
  return mergeLocaleDomainFiles(locale, files);
}
