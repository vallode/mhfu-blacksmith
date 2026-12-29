/** Which in-game languages the patch page offers, and how it names them. */
import { LOCALE_INFO, LOCALES, type Locale } from "whetstone/src/locale.js";

/** Each language's translated share, 0 to 1, as the build counted it (`build.mjs`). */
export type Coverage = Readonly<Partial<Record<Locale, number>>>;

/** From here on it's called done: words that are the same as in English can't be told from untranslated ones. */
const DONE = 0.95;

/** English, and each language with something translated, with how much of it is. */
export function offeredLanguages(coverage: Coverage): { code: Locale; label: string }[] {
  return LOCALES.flatMap((code): { code: Locale; label: string }[] => {
    const { nativeName } = LOCALE_INFO[code];
    if (code === "en") return [{ code, label: nativeName }];
    const share = coverage[code] ?? 0;
    if (share <= 0) return [];
    if (share >= DONE) return [{ code, label: nativeName }];
    const percent = Math.max(1, Math.floor(share * 100));
    return [{ code, label: `${nativeName} (${percent}% translated)` }];
  });
}
