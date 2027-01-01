/**
 * Whetstone's in-game localization: supported locales, translation bundle
 * format, string classification, and translator validation checks.
 *
 * Pure TypeScript (no Node `fs`), so the browser builder (`apps/whetstone`)
 * and Node CLI/tests share the exact same types, lookup and validation rules.
 * Community translation files live in `packages/whetstone/locales/<code>/`
 * split by domain (`LOCALE_DOMAINS`), merged into one `LocaleBundle` at build
 * or patch time. Missing or empty translations fall back cleanly to English.
 */
import type { BlobStrings } from "./blob/link.js";

/**
 * Languages supported for patched discs. Add a language code here once its
 * `locales/<code>/` directory is created and passes `pnpm --filter whetstone l10n check`.
 * The code is the directory's name, which is Crowdin's `%two_letters_code%`
 * (`crowdin.yml`): `pt` is its Brazilian Portuguese. The builder offers a
 * language once some of it is translated (`localeCoverage`).
 */
export const LOCALES = ["en", "es", "fr", "de", "it", "pt", "ja"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

export interface LocaleInfo {
  code: Locale;
  /** The language's name in that language, shown in the builder. */
  nativeName: string;
  /** The language's English name, for logs and reports. */
  englishName: string;
  /**
   * EU and US discs' DATA.BIN message file index holding official game strings
   * (monster/item/equipment/skill names and Bestiary descriptions), if they
   * have it (en 19, fr 20, de 21, it 22, es 23). Without one, the
   * game's own names are the English ones.
   */
  messageFile?: number;
  /**
   * Quest `LangPTRs` slot index (0 ja, 1 en, 2 de, 3 fr, 4 es, 5 it, 6 ko), if
   * the game has one for it. The custom quests need none: they write their
   * text to every slot, whatever language the game is in.
   */
  questSlot?: number;
}

export const LOCALE_INFO: Readonly<Record<Locale, LocaleInfo>> = {
  en: {
    code: "en",
    nativeName: "English",
    englishName: "English",
    messageFile: 19,
    questSlot: 1,
  },
  es: {
    code: "es",
    nativeName: "Español",
    englishName: "Spanish",
    messageFile: 23,
    questSlot: 4,
  },
  fr: {
    code: "fr",
    nativeName: "Français",
    englishName: "French",
    messageFile: 20,
    questSlot: 3,
  },
  de: {
    code: "de",
    nativeName: "Deutsch",
    englishName: "German",
    messageFile: 21,
    questSlot: 2,
  },
  it: {
    code: "it",
    nativeName: "Italiano",
    englishName: "Italian",
    messageFile: 22,
    questSlot: 5,
  },
  // The game was never released in Portuguese, so it has neither.
  pt: {
    code: "pt",
    nativeName: "Português (Brasil)",
    englishName: "Portuguese",
  },
  // The EU disc has no Japanese. The JP disc does, but its names aren't read (`readDiscMonsterNames`).
  ja: {
    code: "ja",
    nativeName: "日本語",
    englishName: "Japanese",
    questSlot: 0,
  },
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/**
 * Domain files under `locales/<code>/<domain>.json`, split by feature area so
 * community translators can work on different areas in parallel without merge
 * conflicts.
 */
export const LOCALE_DOMAINS = [
  "menu",
  "perks",
  "pact",
  "smithy",
  "box-pouch",
  "village",
  "quests",
] as const;
export type LocaleDomain = (typeof LOCALE_DOMAINS)[number];

/** Which domain file each blob object's strings belong in. */
export const OBJECT_DOMAINS: Readonly<Record<string, LocaleDomain>> = {
  // START menu, welcome window, settings, HUD, camera, audio, accessibility, online
  "area-exits.o": "menu",
  "auto-climb.o": "menu",
  "buff-timers.o": "menu",
  "button-icons.o": "menu",
  "camera.o": "menu",
  "colour-blind.o": "menu",
  "damage.o": "menu",
  "frames60.o": "menu",
  "hall-marks.o": "menu",
  "helmet.o": "menu",
  "hitboxes.o": "menu",
  "horn-songs.o": "menu",
  "hunter-marks.o": "menu",
  "intro.o": "menu",
  "languages.o": "menu",
  "last-played.o": "menu",
  "light-sensitivity.o": "menu",
  "link.o": "menu",
  "lost-stamina.o": "menu",
  "menu.o": "menu",
  "mitigation.o": "menu",
  "monster-hp.o": "menu",
  "monster-shadows.o": "menu",
  "photo.o": "menu",
  "ppsspp-setup.o": "menu",
  "ppsspp-text.o": "menu",
  "ratio.o": "menu",
  "release-notice.o": "menu",
  "save-check.o": "menu",
  "see-through.o": "menu",
  "sharpness-edge.o": "menu",
  "signal-bars.o": "menu",
  "silhouette.o": "menu",
  "sound-levels.o": "menu",
  "swap-confirm.o": "menu",
  "target-camera.o": "menu",
  "true-values.o": "menu",
  "village-ghosts.o": "menu",
  "village-night.o": "menu",
  // Guild perks
  "perks.o": "perks",
  // Hunter's Pact
  "pact.o": "pact",
  "pact-vote.o": "pact",
  // Smithy
  "decoration-names.o": "smithy",
  "improve-pips.o": "smithy",
  "merchant-gear.o": "smithy",
  "new-gear.o": "smithy",
  "weapon-boon.o": "smithy",
  "weapon-history.o": "smithy",
  "weapon-rite.o": "smithy",
  "weapon-tree.o": "smithy",
  "wishlist.o": "smithy",
  // Item Box, Pouch, Pokke Farm
  "combine-list.o": "box-pouch",
  "combine.o": "box-pouch",
  "farm-upgrades.o": "box-pouch",
  "favorites.o": "box-pouch",
  "gather.o": "box-pouch",
  "harvest.o": "box-pouch",
  "item-filters.o": "box-pouch",
  "item-sets.o": "box-pouch",
  "pouch-slots.o": "box-pouch",
  "put-all.o": "box-pouch",
  "quick-equip.o": "box-pouch",
  "supply-mark.o": "box-pouch",
  "wardrobe.o": "box-pouch",
  // Pokke Village, House, Felyne Kitchen, Gathering Hall
  "chef-bubble.o": "village",
  "chef-duel.o": "village",
  "early-tigrex.o": "village",
  "face-gender.o": "village",
  "felyne-fling.o": "village",
  "felyne-rename.o": "village",
  "hall-equipment.o": "village",
  "hall-meals.o": "village",
  "hall-rebuild.o": "village",
  "hall-smithy.o": "village",
  "peddler-pack.o": "village",
  "peddler-stock.o": "village",
  "poogie-follow.o": "village",
  "poogie.o": "village",
  "requests-board.o": "village",
  "requests.o": "village",
  "save-anywhere.o": "village",
  "stay-in-bed.o": "village",
  "two-comrades.o": "village",
  "village-bird.o": "village",
  // Quests, Reference books, Rewards, Hunt stats
  "bestiary.o": "quests",
  "contract-fee.o": "quests",
  "dlc-quests.o": "quests",
  "emergency.o": "quests",
  "empty-comrade.o": "quests",
  "endless.o": "quests",
  "event-quests.o": "quests",
  "hunt-log.o": "quests",
  "hunt-share.o": "quests",
  "hunt-stats.o": "quests",
  "item-list.o": "quests",
  "key-quests.o": "quests",
  "overrun.o": "quests",
  "quest-end.o": "quests",
  "quest-time.o": "quests",
  "reward-colors.o": "quests",
  "send-all.o": "quests",
  "shared-urgents.o": "quests",
};

/** Domain for a blob object name; unlisted objects default to `"menu"`. */
export function domainOfObject(objectName: string): LocaleDomain {
  return OBJECT_DOMAINS[objectName] ?? "menu";
}

/** Translatable fields of a custom quest card (`endless`, `overrun`). */
export interface LocalizedQuestText {
  title: string;
  goal: string;
  fail: string;
  details: string;
  monsters: string;
  client: string;
  /** Optional quest card top banner (e.g. `"Endless Hunt"`, max 20 columns). */
  label?: string;
}

/** Shape of one domain file under `locales/<code>/<domain>.json`. */
export interface LocaleDomainFile {
  $comment?: string;
  /** Optional shared fallbacks used when an object doesn't override a string. */
  common?: Record<string, string>;
  /** Blob C string translations: objectName -> english -> translated. */
  blob?: Record<string, Record<string, string>>;
  /** TypeScript-built Bestiary labels (families and hitzone body parts). */
  bestiary?: {
    families?: Record<string, string>;
    parts?: Record<string, string>;
  };
  /** TypeScript-built custom quest texts keyed by quest ID (e.g. `"1221"`, `"2014"`). */
  quests?: Record<string, Partial<LocalizedQuestText>>;
}

/** Merged translation bundle for one locale, passed to `applyMods` / `runWhetstone`. */
export interface LocaleBundle {
  locale: Locale;
  common?: Readonly<Record<string, string>>;
  blob: Readonly<Record<string, Readonly<Record<string, string>>>>;
  bestiary?: {
    families?: Readonly<Record<string, string>>;
    parts?: Readonly<Record<string, string>>;
  };
  quests?: Readonly<Record<string, Partial<LocalizedQuestText>>>;
}

/** Merges domain files into one `LocaleBundle`, dropping empty strings so English stands in. */
export function mergeLocaleDomainFiles(
  locale: Locale,
  files: readonly LocaleDomainFile[],
): LocaleBundle {
  const common: Record<string, string> = {};
  const blob: Record<string, Record<string, string>> = {};
  const families: Record<string, string> = {};
  const parts: Record<string, string> = {};
  const quests: Record<string, Partial<LocalizedQuestText>> = {};

  for (const file of files) {
    if (file.common) {
      for (const [en, tr] of Object.entries(file.common)) {
        if (tr) common[en] = tr;
      }
    }
    if (file.blob) {
      for (const [obj, entries] of Object.entries(file.blob)) {
        const dest = (blob[obj] ??= {});
        for (const [en, tr] of Object.entries(entries)) {
          if (tr) dest[en] = tr;
        }
      }
    }
    if (file.bestiary?.families) {
      for (const [en, tr] of Object.entries(file.bestiary.families)) {
        if (tr) families[en] = tr;
      }
    }
    if (file.bestiary?.parts) {
      for (const [en, tr] of Object.entries(file.bestiary.parts)) {
        if (tr) parts[en] = tr;
      }
    }
    if (file.quests) {
      for (const [id, fields] of Object.entries(file.quests)) {
        const dest = (quests[id] ??= {});
        for (const [k, v] of Object.entries(fields) as [keyof LocalizedQuestText, string][]) {
          if (v) dest[k] = v;
        }
      }
    }
  }

  return {
    locale,
    ...(Object.keys(common).length > 0 && { common }),
    blob,
    ...(Object.keys(families).length > 0 || Object.keys(parts).length > 0
      ? {
          bestiary: {
            ...(Object.keys(families).length > 0 && { families }),
            ...(Object.keys(parts).length > 0 && { parts }),
          },
        }
      : {}),
    ...(Object.keys(quests).length > 0 && { quests }),
  };
}

/** Builds a `linkBlob` string lookup callback from a `LocaleBundle` (undefined for English). */
export function makeBlobStrings(bundle?: LocaleBundle | null): BlobStrings | undefined {
  if (!bundle || bundle.locale === "en") return undefined;
  return (objectName, english) => {
    const byObject = bundle.blob[objectName]?.[english];
    if (byObject !== undefined && byObject.length > 0) return byObject;
    const shared = bundle.common?.[english];
    if (shared !== undefined && shared.length > 0) return shared;
    return undefined;
  };
}

// ---------------------------------------------------------------- string classification & validation

/**
 * Technical / internal string literals in `.rodata.str1.1` that must never be
 * offered for translation (paths, file names, network identifiers, sentinel
 * strings, raw hex/digit tables).
 */
const INTERNAL_STRINGS = new Set([
  "dummy",
  "0123456789abcdef",
  "0123456789ABCDEF",
  "0123456789",
  "ROYGBWP",
  "lobby_task.ovl",
  "game_task.ovl",
  "arcade_task.ovl",
  "WHST00002",
  "WHSTHALL",
  "MHP2Q0",
  "WHTSTN",
  "HUNTS_",
  "HUNTX_",
  "ms0",
  "ef0",
  ".OL1",
  ":/PSP/SAVEDATA/",
  "adhoc.vallode.com",
  "whetstone.vallode.com",
  "whetstone.vallode.com/link",
  "https://whetstone.vallode.com",
  "Whetstone",
  " Whetstone~C00",
]);

const INTERNAL_PATTERNS: readonly RegExp[] = [
  /^(disc0|ms0|flash0|host0):/,
  /\.ovl$|\.bin$|\.ini$|\.json$|\.pac$|\.mib$/i,
  /^\/PSP\//,
  /^PSP\/SAVEDATA\//,
  /^WHSTONE_/,
  /^HTTP\/1\.[01]/,
  /^(GET|POST|PUT|HEAD) \//,
  /^Host: |^Content-|^User-Agent:/,
  /^\[.*\]$/, // INI section headers in ppsspp-setup.c (e.g. "[Network]")
  /^[A-Za-z0-9_]+=/, // INI key=value lines (e.g. "EnableNetworking=True")
  /^~[CBI][0-9A-Za-z]{2}$/, // lone colour/button/icon code
  /^[\s0-9.,:;!?/+\-*=<>()[\]{}|\\'"`~#%×÷·•●★☆_—–-]+$/, // no letters at all
];

/**
 * Whether a C string literal extracted from a blob object is player-visible
 * text that should appear in the localization catalog. Format-only strings
 * (e.g. `"~C05%s~C00"`, `"%d/%d"`), paths, INI keys and pure punctuation are
 * excluded automatically.
 */
export function isTranslatableString(text: string): boolean {
  if (!text || text.trim().length === 0) return false;
  if (INTERNAL_STRINGS.has(text)) return false;
  for (const re of INTERNAL_PATTERNS) if (re.test(text)) return false;
  // Strip control codes (~Cxx, ~Bxx, ~Ixx) and printf format specifiers (%s, %02d, etc.).
  const stripped = text
    .replace(/~[CBI][0-9A-Za-z]{2}/g, "")
    .replace(/%%|%[-+0 #]*\d*(?:\.\d+)?[hlL]*[diuoxXfFeEgGaAcspn]/g, "");
  // Must contain at least one letter (ASCII or Latin).
  if (!/[A-Za-z\u00C0-\u024F]/.test(stripped)) return false;
  // Single-letter hotkey/marker codes like "S", "L", "R", "G", "x" are not words unless explicitly included.
  const trimmed = stripped.trim();
  if (trimmed.length === 1 && !/^[AI]$/.test(trimmed)) return false;
  return true;
}

/** Extracts printf format specifiers in order (ignoring `%%`), e.g. `["%s", "%d", "%02d"]`. */
export function extractPrintfSpecs(text: string): string[] {
  const specs: string[] = [];
  const re = /%(%|[-+0 #]*\d*(?:\.\d+)?[hlL]*[diuoxXfFeEgGaAcspn])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1] !== "%") specs.push(m[0]);
  }
  return specs;
}

/** Extracts MHFU text control codes (`~Cxx`, `~Bxx`, `~Ixx`). */
export function extractControlCodes(text: string): {
  colors: string[];
  buttons: string[];
  icons: string[];
} {
  const colors: string[] = [];
  const buttons: string[] = [];
  const icons: string[] = [];
  for (const m of text.matchAll(/~([CBI])([0-9A-Za-z]{2})/g)) {
    const code = m[0];
    if (m[1] === "C") colors.push(code);
    else if (m[1] === "B") buttons.push(code);
    else icons.push(code);
  }
  return { colors, buttons, icons };
}

/**
 * Characters every language can use: printable ASCII + newline, Latin-1
 * Supplement (accented letters, `¡`, `¿`, `×`, `÷`, `°`, `º`, `ª`, `«`, `»`),
 * French's `œ`, `Œ` and `Ÿ`, and symbols already used by Whetstone. The game
 * draws its text on every disc (EU, US, JP and FUComplete) with the PSP's own
 * Japanese font, `jpn0.pgf`, which has all of these.
 */
const ALLOWED_EXTRA_CHARS = new Set([
  "\n",
  "★",
  "☆",
  "●",
  "○",
  "△",
  "□",
  "…",
  "—",
  "–",
  "−",
  "▶",
  "◀",
  "™",
  "œ",
  "Œ",
  "Ÿ",
]);

let japanese: ReadonlySet<string> | undefined;

/**
 * What Japanese adds: the kana, kanji, punctuation and full-width letters of
 * JIS X 0208 (rows 1-8 and 16-84), all in `jpn0.pgf`. Its characters below
 * U+3000 are left out: the game draws some of them half as wide as
 * `displayColumns` counts. Half-width katakana isn't in it, for the same reason.
 */
export function japaneseChars(): ReadonlySet<string> {
  if (japanese) return japanese;
  const chars = new Set<string>();
  const decoder = new TextDecoder("euc-jp");
  for (let row = 1; row <= 84; row++) {
    if (row > 8 && row < 16) continue;
    for (let cell = 1; cell <= 94; cell++) {
      const ch = decoder.decode(Uint8Array.of(0xa0 + row, 0xa0 + cell));
      if (ch.length === 1 && ch >= "\u3000" && ch !== "\ufffd") chars.add(ch);
    }
  }
  return (japanese = chars);
}

/** Characters in `text` that may not render, or not at their counted width, in a `locale` translation. */
export function unsupportedChars(text: string, locale?: string): string[] {
  const bad = new Set<string>();
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const isAscii = cp >= 0x20 && cp <= 0x7e;
    const isLatin1 = cp >= 0x00a0 && cp <= 0x00ff;
    if (isAscii || isLatin1 || ALLOWED_EXTRA_CHARS.has(ch)) continue;
    if (locale === "ja" && japaneseChars().has(ch)) continue;
    bad.add(ch);
  }
  return [...bad];
}

/**
 * Display columns `text` takes in MHFU's HUD printer, mirroring `rf_columns`
 * in `blob/rf-util.h`: `~Cxx` is 0, `~Bxx`/`~Ixx` is 2, ASCII and Latin
 * letters are 1, `×`/`÷` and symbols/CJK are 2. The game (EU 0x08894874) draws
 * `×`, `÷`, `…` and dashes in 1, so those are counted one too wide, never too
 * narrow.
 */
export function displayColumns(text: string): number {
  let cols = 0;
  for (let i = 0; i < text.length;) {
    if (text[i] === "~" && i + 3 < text.length) {
      const kind = text[i + 1];
      if (kind === "C") {
        i += 4;
        continue;
      }
      if (kind === "B" || kind === "I") {
        cols += 2;
        i += 4;
        continue;
      }
    }
    const cp = text.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;
    if (cp === 0x0a) continue;
    if (cp < 0x80) cols += 1;
    else if (cp === 0xd7 || cp === 0xf7)
      cols += 2; // ×, ÷
    else if (cp < 0x250)
      cols += 1; // Latin-1 Supplement and Extended (œ), the game's own bound
    else cols += 2;
  }
  return cols;
}

/**
 * Validates a translated string against its English source. Returns a list of
 * human-readable errors (empty when valid). Enforces printf specifier order
 * and types so a bad translation can never crash `rf_print` on the PSP.
 * `locale` decides which characters it can use.
 */
export function validateTranslation(
  english: string,
  translated: string,
  locale?: string,
): string[] {
  const errors: string[] = [];
  if (translated.includes("\0")) {
    errors.push("contains an embedded NUL byte");
  }
  const enSpecs = extractPrintfSpecs(english);
  const trSpecs = extractPrintfSpecs(translated);
  if (enSpecs.length !== trSpecs.length || enSpecs.some((s, i) => s !== trSpecs[i])) {
    errors.push(
      `printf placeholders must match English order and types (expected [${enSpecs.join(", ")}], got [${trSpecs.join(", ")}])`,
    );
  }
  const enCodes = extractControlCodes(english);
  const trCodes = extractControlCodes(translated);
  // Button and icon codes must be preserved (order may change with grammar, multiset must match).
  const sorted = (arr: string[]) => [...arr].sort().join(",");
  if (sorted(enCodes.buttons) !== sorted(trCodes.buttons)) {
    errors.push(
      `button codes mismatch (expected [${enCodes.buttons.join(", ")}], got [${trCodes.buttons.join(", ")}])`,
    );
  }
  if (sorted(enCodes.icons) !== sorted(trCodes.icons)) {
    errors.push(
      `icon codes mismatch (expected [${enCodes.icons.join(", ")}], got [${trCodes.icons.join(", ")}])`,
    );
  }
  // If English closes colours with ~C00, ensure translation does too when it opens any ~C code.
  if (
    trCodes.colors.some((c) => c !== "~C00") &&
    enCodes.colors.includes("~C00") &&
    !trCodes.colors.includes("~C00")
  ) {
    errors.push("opens a ~C colour code without closing with ~C00");
  }
  const bad = unsupportedChars(translated, locale);
  if (bad.length > 0) {
    errors.push(
      `contains unsupported font character(s): ${bad.map((c) => JSON.stringify(c)).join(", ")}`,
    );
  }
  return errors;
}
