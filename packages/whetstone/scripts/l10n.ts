/**
 * Community localization CLI for Whetstone (`pnpm --filter whetstone l10n <cmd>`):
 *
 *   extract             Extract English source strings from compiled blobs & TS
 *                       tables into `locales/en.catalog.json`, Crowdin source
 *                       files `locales/en/*.json`, and `locales/crowdin-context/*.md`.
 *   sync [locale]       Sync `locales/<locale>/*.json` against the English catalog
 *                       (preserves existing translations, adds new keys as "",
 *                       removes stale keys unless `--keep-stale`).
 *   check [locale]      Strictly validate catalog/source freshness, JSON shape,
 *                       printf placeholders, ~C/~B/~I control codes, PSP font
 *                       charset, and per-string line-wrapping / column / line /
 *                       byte limits.
 *   wrap [locale]       Auto-wrap overflowing multi-line prose strings (`wrap: true`)
 *                       to their exact column and line limits.
 *   status [locale]     Print translation coverage per domain file and overall.
 *   glossary <locale>   Export a Crowdin CSV glossary of official MHFU terms from
 *                       `data/locales/<locale>.json` (Japanese: `data/strings/ja.json`).
 *   crowdin-meta        Push exact per-string `maxLength` and `context` notes to
 *                       Crowdin via API v2 (`CROWDIN_PROJECT_ID`, `CROWDIN_TOKEN`).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readData } from "game-data";
import { MONSTER_OVERLAY } from "mhfu-extract/src/overlay/monsters.js";
import { BESTIARY_FAMILIES } from "../src/bestiary-art.js";
import { extractObjectStrings } from "../src/blob/link.js";
import { DEFAULT_LOCALES_DIR } from "../src/locale-fs.js";
import {
  crowdinMaxLength,
  limitForBestiaryFamily,
  limitForBestiaryPart,
  limitForBlobString,
  limitForQuestField,
  validateLimits,
  wrapJapanese,
  wrapToColumns,
  type StringLimit,
} from "../src/locale-limits.js";
import {
  domainOfObject,
  isTranslatableString,
  LOCALE_DOMAINS,
  LOCALE_INFO,
  LOCALES,
  validateTranslation,
  type Locale,
  type LocaleDomain,
  type LocaleDomainFile,
  type LocalizedQuestText,
} from "../src/locale.js";
import { partName } from "../src/patches/bestiary.js";
import { QUESTS as ENDLESS_QUESTS, textBytes } from "../src/patches/endless.js";
import { QUEST as OVERRUN_QUEST } from "../src/patches/overrun.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(here, "..");
const repoDir = path.resolve(pkgDir, "../..");
const blobSrcDir = path.join(pkgDir, "src", "blob");
export const CATALOG_PATH = path.join(DEFAULT_LOCALES_DIR, "en.catalog.json");
export const EN_SOURCE_DIR = path.join(DEFAULT_LOCALES_DIR, "en");
export const CROWDIN_CONTEXT_DIR = path.join(DEFAULT_LOCALES_DIR, "crowdin-context");

export interface EnglishCatalog {
  $comment: string;
  /** Translatable C blob strings grouped by domain -> objectName -> English strings. */
  domains: Record<LocaleDomain, Record<string, string[]>>;
  bestiary: {
    families: string[];
    parts: string[];
  };
  quests: Record<string, LocalizedQuestText>;
}

const DOMAIN_TITLES: Record<LocaleDomain, string> = {
  menu: "START menu, settings, welcome window, HUD, camera, sound, accessibility & online",
  perks: "Guild perks sea chart, perk names, descriptions & unlock gates",
  pact: "Hunter's Pact penalties, rewards, voting & quest notices",
  smithy: "Smithy: Weapon Tree, Wishlist, New Gear, Improve Pips, Weapon Naming & Merchant Gear",
  "box-pouch": "Item Box, Item Sets, Wardrobe, Favorites, Bulk Combine, Put All & Pokke Farm",
  village: "Pokke Village, House, Felyne Kitchen Cook-off, Vallode bird, Gathering Hall & Comrades",
  quests:
    "Bestiary, Item List, Hunt Statistics, Send All, End Quest, Endless Hunts & Snappy Litter!",
};

const QUEST_TEXT_FIELDS: readonly (keyof LocalizedQuestText)[] = [
  "title",
  "goal",
  "fail",
  "details",
  "monsters",
  "client",
  "label",
];

/** Extracts the complete canonical English catalog from committed blob objects and TS tables. */
export function buildEnglishCatalog(): EnglishCatalog {
  const domains = Object.fromEntries(
    LOCALE_DOMAINS.map((d) => [d, {} as Record<string, string[]>]),
  ) as Record<LocaleDomain, Record<string, string[]>>;

  const files = readdirSync(blobSrcDir)
    .filter((f) => f.endsWith("-object.ts"))
    .sort();
  for (const file of files) {
    const text = readFileSync(path.join(blobSrcDir, file), "utf8");
    for (const match of text.matchAll(/name:\s*"([^"]+)",\s*base64:\s*"([^"]+)"/g)) {
      const [, objName, base64] = match;
      const strings = extractObjectStrings(objName!, Buffer.from(base64!, "base64")).filter(
        isTranslatableString,
      );
      if (strings.length === 0) continue;
      const domain = domainOfObject(objName!);
      domains[domain][objName!] = strings;
    }
  }

  for (const domain of LOCALE_DOMAINS) {
    domains[domain] = Object.fromEntries(
      Object.entries(domains[domain]).sort(([a], [b]) => a.localeCompare(b)),
    );
  }

  const families = [...BESTIARY_FAMILIES];
  const partsSet = new Set<string>();
  for (const monster of MONSTER_OVERLAY) {
    for (const part of Object.keys(monster.hitzones ?? {})) {
      partsSet.add(partName(part));
    }
  }
  const parts = [...partsSet].sort((a, b) => a.localeCompare(b));

  const quests: Record<string, LocalizedQuestText> = {};
  for (const q of ENDLESS_QUESTS) {
    quests[String(q.id)] = {
      ...q.text,
      label: q.label,
    };
  }
  quests[String(OVERRUN_QUEST.id)] = { ...OVERRUN_QUEST.text };

  return {
    $comment:
      "Generated by `pnpm --filter whetstone l10n extract` from compiled blob objects and TypeScript tables. Don't edit by hand.",
    domains,
    bestiary: { families, parts },
    quests,
  };
}

/** Builds the Crowdin-ready English source domain files (`locales/en/<domain>.json`, no `$comment`). */
export function buildEnglishSourceFiles(
  catalog: EnglishCatalog,
): Record<LocaleDomain, LocaleDomainFile> {
  const out = {} as Record<LocaleDomain, LocaleDomainFile>;
  for (const domain of LOCALE_DOMAINS) {
    const blob: Record<string, Record<string, string>> = {};
    for (const [objName, strings] of Object.entries(catalog.domains[domain])) {
      blob[objName] = Object.fromEntries(strings.map((s) => [s, s]));
    }
    const file: LocaleDomainFile = { blob };
    if (domain === "quests") {
      file.bestiary = {
        families: Object.fromEntries(catalog.bestiary.families.map((f) => [f, f])),
        parts: Object.fromEntries(catalog.bestiary.parts.map((p) => [p, p])),
      };
      file.quests = Object.fromEntries(
        Object.entries(catalog.quests).map(([id, fields]) => [id, { ...fields }]),
      );
    }
    out[domain] = file;
  }
  return out;
}

/** Builds a concise Markdown translator guide per domain for Crowdin's file `context`. */
export function buildCrowdinContextDoc(domain: LocaleDomain, catalog: EnglishCatalog): string {
  const lines: string[] = [
    `# ${domain}.json — ${DOMAIN_TITLES[domain]}`,
    "",
    "Strict PSP HUD rules (enforced automatically on every PR):",
    "",
    "- **Preserve `printf` placeholders (`%s`, `%d`, `%u`, `%02d`) in exact order and type.** Reordering or omitting one will crash the game.",
    "- **Preserve MHFU control codes:** `~C00`–`~C19` (colours — close opened runs with `~C00`), `~B00`–`~B09` (button icons), `~I00`–`~I06` (item icons).",
    "- **Line wrapping & box width:** MHFU HUD boxes do not auto-wrap unless noted. Keep every line within its column limit and do not exceed the max line count.",
    "- **Font characters:** ASCII, Latin-1 accented letters (`á é í ó ú ñ ü ¡ ¿ Á É Í Ó Ú Ñ Ü`, etc.) and `★ ● × … —`. Use straight quotes `\"` and `'`, never curly quotes or emoji.",
    "",
    "## Object limits in this file",
    "",
  ];

  for (const [objName, strings] of Object.entries(catalog.domains[domain])) {
    const notes = new Set<string>();
    for (const en of strings) notes.add(limitForBlobString(objName, en).note);
    lines.push(`- **\`${objName}\`** (${strings.length} strings): ${[...notes].join(" · ")}`);
  }

  if (domain === "quests") {
    lines.push(
      `- **\`bestiary.families\`**: ${limitForBestiaryFamily().note}`,
      `- **\`bestiary.parts\`**: ${limitForBestiaryPart().note}`,
      `- **\`quests.*.label\`**: ${limitForQuestField("label").note}`,
      `- **\`quests.*.title / monsters / client\`**: max 28 cols, 1 line.`,
      `- **\`quests.*.goal / fail\`**: max 28 cols × 2 lines.`,
      `- **\`quests.*.details\`**: max 28 cols × 8 lines.`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

export function serializeJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function readDomainFile(filePath: string): LocaleDomainFile {
  if (!existsSync(filePath)) return {};
  return JSON.parse(readFileSync(filePath, "utf8")) as LocaleDomainFile;
}

/** Syncs `locales/<locale>/*.json` against `catalog`, returning counts of added/removed keys. */
export function syncLocale(
  locale: string,
  catalog: EnglishCatalog,
  localesDir = DEFAULT_LOCALES_DIR,
  keepStale = false,
): { added: number; removed: number; kept: number } {
  const dir = path.join(localesDir, locale);
  mkdirSync(dir, { recursive: true });
  let added = 0;
  let removed = 0;
  let kept = 0;

  for (const domain of LOCALE_DOMAINS) {
    const filePath = path.join(dir, `${domain}.json`);
    const existing = readDomainFile(filePath);
    // Omit `$comment` so Crowdin never imports it as a translatable string.
    const out: LocaleDomainFile = {};
    if (existing.common && Object.keys(existing.common).length > 0) {
      out.common = existing.common;
    }

    const blob: Record<string, Record<string, string>> = {};
    const expectedObjects = catalog.domains[domain];
    for (const [objName, strings] of Object.entries(expectedObjects)) {
      const prev = existing.blob?.[objName] ?? {};
      const next: Record<string, string> = {};
      for (const en of strings) {
        if (en in prev) {
          next[en] = prev[en]!;
          if (prev[en]) kept++;
        } else {
          next[en] = "";
          added++;
        }
      }
      for (const en of Object.keys(prev)) {
        if (!strings.includes(en)) {
          if (keepStale) next[en] = prev[en]!;
          else removed++;
        }
      }
      blob[objName] = next;
    }
    if (existing.blob) {
      for (const objName of Object.keys(existing.blob)) {
        if (!(objName in expectedObjects)) {
          if (keepStale) blob[objName] = existing.blob[objName]!;
          else removed += Object.keys(existing.blob[objName]!).length;
        }
      }
    }
    out.blob = blob;

    if (domain === "quests") {
      const prevFam = existing.bestiary?.families ?? {};
      const nextFam: Record<string, string> = {};
      for (const f of catalog.bestiary.families) {
        if (f in prevFam) {
          nextFam[f] = prevFam[f]!;
          if (prevFam[f]) kept++;
        } else {
          nextFam[f] = "";
          added++;
        }
      }
      const prevParts = existing.bestiary?.parts ?? {};
      const nextParts: Record<string, string> = {};
      for (const p of catalog.bestiary.parts) {
        if (p in prevParts) {
          nextParts[p] = prevParts[p]!;
          if (prevParts[p]) kept++;
        } else {
          nextParts[p] = "";
          added++;
        }
      }
      out.bestiary = { families: nextFam, parts: nextParts };

      const prevQuests = existing.quests ?? {};
      const nextQuests: Record<string, Partial<LocalizedQuestText>> = {};
      for (const [id, fields] of Object.entries(catalog.quests)) {
        const prevQ = prevQuests[id] ?? {};
        const nextQ: Partial<LocalizedQuestText> = {};
        for (const field of QUEST_TEXT_FIELDS) {
          if (fields[field] === undefined) continue;
          if (field in prevQ) {
            nextQ[field] = prevQ[field]!;
            if (prevQ[field]) kept++;
          } else {
            nextQ[field] = "";
            added++;
          }
        }
        nextQuests[id] = nextQ;
      }
      out.quests = nextQuests;
    }

    writeFileSync(filePath, serializeJson(out));
  }

  return { added, removed, kept };
}

/**
 * Auto-wraps overflowing `wrap: true` multi-line prose strings in
 * `locales/<locale>/*.json` to their exact `maxCols` × `maxLines` limits.
 */
export function wrapLocaleFiles(
  locale: string,
  catalog: EnglishCatalog,
  localesDir = DEFAULT_LOCALES_DIR,
): { wrapped: number; failed: string[] } {
  const dir = path.join(localesDir, locale);
  let wrapped = 0;
  const failed: string[] = [];

  const tryWrap = (label: string, tr: string, limit: StringLimit): string => {
    if (!tr || !limit.wrap || validateLimits(tr, limit).length === 0) return tr;
    const wrap = locale === "ja" ? wrapJapanese : wrapToColumns;
    const reflowed = wrap(tr, limit.maxCols, limit.maxLines);
    if (reflowed === null) {
      failed.push(
        `${label}: cannot wrap within ${limit.maxCols} cols × ${limit.maxLines} lines (needs shorter wording)`,
      );
      return tr;
    }
    wrapped++;
    return reflowed;
  };

  for (const domain of LOCALE_DOMAINS) {
    const filePath = path.join(dir, `${domain}.json`);
    if (!existsSync(filePath)) continue;
    const file = readDomainFile(filePath);
    let dirty = false;

    for (const [objName, entries] of Object.entries(file.blob ?? {})) {
      for (const [en, tr] of Object.entries(entries)) {
        const limit = limitForBlobString(objName, en);
        const next = tryWrap(
          `${locale}/${domain}.json: ${objName}[${JSON.stringify(en)}]`,
          tr,
          limit,
        );
        if (next !== tr) {
          entries[en] = next;
          dirty = true;
        }
      }
    }

    if (domain === "quests" && file.quests) {
      for (const [id, fields] of Object.entries(file.quests)) {
        for (const field of QUEST_TEXT_FIELDS) {
          const tr = fields[field];
          if (!tr) continue;
          const limit = limitForQuestField(field);
          const next = tryWrap(`${locale}/${domain}.json: quests[${id}].${field}`, tr, limit);
          if (next !== tr) {
            fields[field] = next;
            dirty = true;
          }
        }
      }
    }

    if (dirty) writeFileSync(filePath, serializeJson(file));
  }

  return { wrapped, failed };
}

export interface DomainCoverage {
  domain: LocaleDomain;
  translated: number;
  total: number;
}

export interface LocaleCheckResult {
  locale: string;
  errors: string[];
  warnings: string[];
  coverage: DomainCoverage[];
}

const ALLOWED_TOP_KEYS = new Set(["$comment", "common", "blob", "bestiary", "quests"]);
const QUEST_TAIL_MAX = 1024;

/** Verifies every English catalog entry satisfies its own declared `StringLimit`. */
export function checkEnglishLimits(catalog: EnglishCatalog): string[] {
  const errors: string[] = [];
  for (const domain of LOCALE_DOMAINS) {
    for (const [objName, strings] of Object.entries(catalog.domains[domain])) {
      for (const en of strings) {
        const limit = limitForBlobString(objName, en);
        for (const err of validateLimits(en, limit)) {
          errors.push(`en/${domain}.json: ${objName}[${JSON.stringify(en)}]: ${err}`);
        }
      }
    }
  }
  for (const f of catalog.bestiary.families) {
    for (const err of validateLimits(f, limitForBestiaryFamily())) {
      errors.push(`en/quests.json: bestiary.families[${JSON.stringify(f)}]: ${err}`);
    }
  }
  for (const p of catalog.bestiary.parts) {
    for (const err of validateLimits(p, limitForBestiaryPart())) {
      errors.push(`en/quests.json: bestiary.parts[${JSON.stringify(p)}]: ${err}`);
    }
  }
  for (const [id, fields] of Object.entries(catalog.quests)) {
    for (const field of QUEST_TEXT_FIELDS) {
      const en = fields[field];
      if (en === undefined) continue;
      for (const err of validateLimits(en, limitForQuestField(field))) {
        errors.push(`en/quests.json: quests[${id}].${field}: ${err}`);
      }
    }
  }
  return errors;
}

/** The tree's perks, in their order (`blob/perks-chart.h`). */
const PERK_NAMES = [
  ...readFileSync(path.join(pkgDir, "blob", "perks-chart.h"), "utf8").matchAll(
    /^ {4}\{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);
/**
 * What perks.c and perks-bare-isle.c look for at the end of a perk's name:
 * the endings (`track_names`) and the whole names they know a perk by.
 */
const PERK_ENDINGS = [
  ...[" Nerve", " Sighting", " Tracks", " Captor", " Vitals", " Fortune"],
  ...[" Hoard", " Trophy", " Chart", " Survey", " Native", " Lore"],
  ...["Light Feet", "Nothing to Lose", "Bare Instinct", "Skin and Bone"],
];

/**
 * The perks' code finds perks by their names, as they're translated: a name
 * must keep its ending (each " Chart" ends as " Chart" is translated, and no
 * other perk does) and be no other perk's, or a perk does nothing in game.
 */
export function perkNameErrors(translations: Readonly<Record<string, string>>): string[] {
  const errors: string[] = [];
  const shown = (en: string) => translations[en] || en;
  const owners = new Map<string, string>();
  for (const name of PERK_NAMES) {
    const tr = shown(name);
    const other = owners.get(tr);
    if (other !== undefined && other !== name) {
      errors.push(`"${name}" and "${other}" are both "${tr}": each perk needs its own name`);
    }
    owners.set(tr, name);
    for (const ending of PERK_ENDINGS) {
      const end = shown(ending);
      if (name.endsWith(ending) === tr.endsWith(end)) continue;
      errors.push(
        name.endsWith(ending)
          ? `"${name}" is "${tr}", which must end with "${end}", the translation of "${ending}"`
          : `"${name}" is "${tr}", which can't end with "${end}", the translation of "${ending}"`,
      );
    }
  }
  return errors;
}

/**
 * Strictly validates one locale's domain files against `catalog` and
 * `StringLimit` rules. A line that is the English one is taken as not
 * translated, which is what Crowdin exports for it.
 */
export function checkLocaleFiles(
  locale: string,
  catalog: EnglishCatalog,
  localesDir = DEFAULT_LOCALES_DIR,
): LocaleCheckResult {
  const dir = path.join(localesDir, locale);
  const errors: string[] = [];
  const warnings: string[] = [];
  const coverage: DomainCoverage[] = [];

  if (!existsSync(dir)) {
    errors.push(`Locale directory missing: ${path.relative(pkgDir, dir)}`);
    return { locale, errors, warnings, coverage };
  }

  for (const domain of LOCALE_DOMAINS) {
    const filePath = path.join(dir, `${domain}.json`);
    const rel = `${locale}/${domain}.json`;
    let translated = 0;
    let total = 0;
    const expectedObjects = catalog.domains[domain];
    for (const strings of Object.values(expectedObjects)) total += strings.length;
    if (domain === "quests") {
      total += catalog.bestiary.families.length + catalog.bestiary.parts.length;
      for (const fields of Object.values(catalog.quests)) {
        total += QUEST_TEXT_FIELDS.filter((f) => fields[f] !== undefined).length;
      }
    }

    if (!existsSync(filePath)) {
      errors.push(`${rel}: file is missing (run \`pnpm --filter whetstone l10n sync ${locale}\`)`);
      coverage.push({ domain, translated, total });
      continue;
    }

    let file: LocaleDomainFile;
    try {
      file = JSON.parse(readFileSync(filePath, "utf8")) as LocaleDomainFile;
    } catch (error) {
      errors.push(`${rel}: invalid JSON (${(error as Error).message})`);
      coverage.push({ domain, translated, total });
      continue;
    }

    for (const key of Object.keys(file)) {
      if (!ALLOWED_TOP_KEYS.has(key)) errors.push(`${rel}: unknown top-level key "${key}"`);
    }

    if (file.common) {
      for (const [en, tr] of Object.entries(file.common)) {
        if (typeof tr !== "string") {
          errors.push(`${rel}: common[${JSON.stringify(en)}] must be a string`);
          continue;
        }
        if (!tr) continue;
        for (const err of validateTranslation(en, tr, locale)) {
          errors.push(`${rel}: common[${JSON.stringify(en)}]: ${err}`);
        }
      }
    }

    const blob = file.blob ?? {};
    for (const [objName, entries] of Object.entries(blob)) {
      const allowed = expectedObjects[objName];
      if (!allowed) {
        errors.push(`${rel}: unknown or stale object "${objName}"`);
        continue;
      }
      const allowedSet = new Set(allowed);
      for (const [en, tr] of Object.entries(entries)) {
        if (!allowedSet.has(en)) {
          errors.push(`${rel}: ${objName}: stale key ${JSON.stringify(en)}`);
          continue;
        }
        if (typeof tr !== "string") {
          errors.push(`${rel}: ${objName}[${JSON.stringify(en)}] must be a string`);
          continue;
        }
        if (!tr || tr === en) continue;
        translated++;
        for (const err of validateTranslation(en, tr, locale)) {
          errors.push(`${rel}: ${objName}[${JSON.stringify(en)}]: ${err}`);
        }
        const limit = limitForBlobString(objName, en);
        for (const err of validateLimits(tr, limit)) {
          errors.push(`${rel}: ${objName}[${JSON.stringify(en)}]: ${err}`);
        }
      }
    }

    if (blob["perks.o"]) {
      for (const err of perkNameErrors(blob["perks.o"])) errors.push(`${rel}: perks.o: ${err}`);
    }

    if (domain === "quests") {
      const famSet = new Set(catalog.bestiary.families);
      const famLimit = limitForBestiaryFamily();
      for (const [en, tr] of Object.entries(file.bestiary?.families ?? {})) {
        if (!famSet.has(en)) {
          errors.push(`${rel}: bestiary.families: unknown key ${JSON.stringify(en)}`);
          continue;
        }
        if (!tr || tr === en) continue;
        translated++;
        for (const err of validateTranslation(en, tr, locale)) {
          errors.push(`${rel}: bestiary.families[${JSON.stringify(en)}]: ${err}`);
        }
        for (const err of validateLimits(tr, famLimit)) {
          errors.push(`${rel}: bestiary.families[${JSON.stringify(en)}]: ${err}`);
        }
      }

      const partSet = new Set(catalog.bestiary.parts);
      const partLimit = limitForBestiaryPart();
      for (const [en, tr] of Object.entries(file.bestiary?.parts ?? {})) {
        if (!partSet.has(en)) {
          errors.push(`${rel}: bestiary.parts: unknown key ${JSON.stringify(en)}`);
          continue;
        }
        if (!tr || tr === en) continue;
        translated++;
        for (const err of validateTranslation(en, tr, locale)) {
          errors.push(`${rel}: bestiary.parts[${JSON.stringify(en)}]: ${err}`);
        }
        for (const err of validateLimits(tr, partLimit)) {
          errors.push(`${rel}: bestiary.parts[${JSON.stringify(en)}]: ${err}`);
        }
      }

      for (const [id, trFields] of Object.entries(file.quests ?? {})) {
        const enFields = catalog.quests[id];
        if (!enFields) {
          errors.push(`${rel}: quests: unknown quest ID "${id}"`);
          continue;
        }
        const merged = { ...enFields };
        for (const [field, tr] of Object.entries(trFields) as [
          keyof LocalizedQuestText,
          string,
        ][]) {
          const en = enFields[field];
          if (en === undefined) {
            errors.push(`${rel}: quests[${id}]: unknown field "${field}"`);
            continue;
          }
          if (!tr || tr === en) continue;
          translated++;
          merged[field] = tr;
          for (const err of validateTranslation(en, tr, locale)) {
            errors.push(`${rel}: quests[${id}].${field}: ${err}`);
          }
          for (const err of validateLimits(tr, limitForQuestField(field))) {
            errors.push(`${rel}: quests[${id}].${field}: ${err}`);
          }
        }
        const bytes = textBytes({
          title: merged.title,
          goal: merged.goal,
          fail: merged.fail,
          details: merged.details,
          monsters: merged.monsters,
          client: merged.client,
        });
        if (bytes > QUEST_TAIL_MAX) {
          errors.push(`${rel}: quests[${id}] text takes ${bytes} bytes (max ${QUEST_TAIL_MAX})`);
        }
      }
    }

    coverage.push({ domain, translated, total });
  }

  return { locale, errors, warnings, coverage };
}

const GLOSSARY_KINDS = ["monster", "skill", "map", "item"] as const;
type GlossaryNames = Partial<Record<(typeof GLOSSARY_KINDS)[number], Record<string, string>>>;

/**
 * The game's own names in `locale`, by their English ones: from the EU disc's
 * (`data/locales/`), or for a language it lacks, the site's string table
 * (`data/strings/`: Japanese, items only), matched to the English by ID.
 */
function officialNames(locale: string): GlossaryNames {
  const extracted = path.join(repoDir, "data", "locales", `${locale}.json`);
  if (existsSync(extracted)) return JSON.parse(readFileSync(extracted, "utf8")) as GlossaryNames;
  const dataDir = path.join(repoDir, "data");
  if (!existsSync(path.join(dataDir, "strings", `${locale}.json`))) {
    const name = LOCALE_INFO[locale as Locale]?.englishName ?? locale;
    throw new Error(
      `No glossary for ${name}: the repo has no official game text in it (data/locales/${locale}.json or data/strings/${locale}.json).`,
    );
  }
  const english = readData<GlossaryNames>(dataDir, "strings/en.json");
  const theirs = readData<GlossaryNames>(dataDir, `strings/${locale}.json`);
  return Object.fromEntries(
    GLOSSARY_KINDS.map((kind) => [
      kind,
      Object.fromEntries(
        Object.entries(theirs[kind] ?? {}).map(([id, name]) => [english[kind]?.[id] ?? "", name]),
      ),
    ]),
  );
}

/**
 * Exports a Crowdin-compatible CSV glossary (`Term:English,Term:<Lang>,Description`)
 * of the official MHFU monster, item, skill & map names in `locale`.
 */
export function buildGlossaryCsv(locale: string): string {
  const data = officialNames(locale);
  const langName = LOCALE_INFO[locale as Locale]?.englishName ?? locale;
  const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const rows: string[] = [`Term:English,Term:${langName},Description`];
  const seen = new Set<string>();
  const sections: [(typeof GLOSSARY_KINDS)[number], string][] = [
    ["monster", "Official MHFU monster name"],
    ["skill", "Official MHFU skill name"],
    ["map", "Official MHFU map / area name"],
    ["item", "Official MHFU item name"],
  ];
  for (const [kind, desc] of sections) {
    for (const [en, tr] of Object.entries(data[kind] ?? {})) {
      if (!en || !tr || en === tr || seen.has(en)) continue;
      seen.add(en);
      rows.push(`${csvCell(en)},${csvCell(tr)},${csvCell(desc)}`);
    }
  }
  return `${rows.join("\n")}\n`;
}

/**
 * Pushes exact per-string `maxLength` and `context` (column/line rules) to
 * Crowdin via API v2 so translators see live limits inside the Crowdin Editor.
 */
async function pushCrowdinMetadata(catalog: EnglishCatalog): Promise<void> {
  const projectId = process.env.CROWDIN_PROJECT_ID;
  const token = process.env.CROWDIN_TOKEN;
  if (!projectId || !token) {
    throw new Error("Set CROWDIN_PROJECT_ID and CROWDIN_TOKEN to push string limits to Crowdin.");
  }
  const base = `https://api.crowdin.com/api/v2/projects/${projectId}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  // Build map from Crowdin nested JSON identifier ("blob.menu.o.Numbers") -> StringLimit.
  const limitsByKey = new Map<string, StringLimit>();
  for (const domain of LOCALE_DOMAINS) {
    for (const [objName, strings] of Object.entries(catalog.domains[domain])) {
      for (const en of strings) {
        limitsByKey.set(`blob.${objName}.${en}`, limitForBlobString(objName, en));
      }
    }
  }
  for (const f of catalog.bestiary.families) {
    limitsByKey.set(`bestiary.families.${f}`, limitForBestiaryFamily());
  }
  for (const p of catalog.bestiary.parts) {
    limitsByKey.set(`bestiary.parts.${p}`, limitForBestiaryPart());
  }
  for (const [id, fields] of Object.entries(catalog.quests)) {
    for (const field of QUEST_TEXT_FIELDS) {
      if (fields[field] !== undefined) {
        limitsByKey.set(`quests.${id}.${field}`, limitForQuestField(field));
      }
    }
  }

  let offset = 0;
  const limit = 500;
  let updated = 0;
  while (true) {
    const res = await fetch(`${base}/strings?limit=${limit}&offset=${offset}`, { headers });
    if (!res.ok) throw new Error(`Crowdin GET /strings failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as {
      data: { data: { id: number; identifier: string; context?: string; maxLength?: number } }[];
    };
    if (body.data.length === 0) break;

    const ops: { op: "replace"; path: string; value: unknown }[] = [];
    for (const { data: s } of body.data) {
      const rule = limitsByKey.get(s.identifier);
      if (!rule) continue;
      const maxLen = crowdinMaxLength(rule);
      if (s.maxLength !== maxLen) {
        ops.push({ op: "replace", path: `/${s.id}/maxLength`, value: maxLen });
      }
      if (s.context !== rule.note) {
        ops.push({ op: "replace", path: `/${s.id}/context`, value: rule.note });
      }
    }
    if (ops.length > 0) {
      const patch = await fetch(`${base}/strings`, {
        method: "PATCH",
        headers,
        body: JSON.stringify(ops),
      });
      if (!patch.ok) {
        throw new Error(`Crowdin PATCH /strings failed: ${patch.status} ${await patch.text()}`);
      }
      updated += ops.length;
    }
    if (body.data.length < limit) break;
    offset += limit;
  }
  console.log(`Updated ${updated} string limit/context fields on Crowdin project ${projectId}.`);
}

function targetLocales(arg?: string): string[] {
  if (arg) return [arg];
  return LOCALES.filter((l): l is Exclude<Locale, "en"> => l !== "en");
}

function printStatus(result: LocaleCheckResult): void {
  const info = LOCALE_INFO[result.locale as Locale];
  const heading = info ? `${info.nativeName} (${result.locale})` : result.locale;
  let sumTranslated = 0;
  let sumTotal = 0;
  console.log(`\n${heading}`);
  for (const row of result.coverage) {
    sumTranslated += row.translated;
    sumTotal += row.total;
    const pct = row.total ? ((row.translated / row.total) * 100).toFixed(1) : "100.0";
    console.log(
      `  ${`${row.domain}.json`.padEnd(16)} ${String(row.translated).padStart(4)} / ${String(row.total).padEnd(4)} (${pct.padStart(5)}%)`,
    );
  }
  const totalPct = sumTotal ? ((sumTranslated / sumTotal) * 100).toFixed(1) : "100.0";
  console.log(
    `  ${"TOTAL".padEnd(16)} ${String(sumTranslated).padStart(4)} / ${String(sumTotal).padEnd(4)} (${totalPct.padStart(5)}%)`,
  );
}

async function main(): Promise<void> {
  const [cmd, arg1, arg2, ...rest] = process.argv.slice(2);
  const localeArg = arg1 && !arg1.startsWith("-") ? arg1 : undefined;
  const flags = new Set([arg1, arg2, ...rest].filter((a): a is string => !!a?.startsWith("-")));

  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(
      "Usage: pnpm --filter whetstone l10n <extract|sync|check|wrap|status|glossary|crowdin-meta> [locale] [--keep-stale]",
    );
    return;
  }

  const catalog = buildEnglishCatalog();

  if (cmd === "extract") {
    mkdirSync(DEFAULT_LOCALES_DIR, { recursive: true });
    mkdirSync(EN_SOURCE_DIR, { recursive: true });
    mkdirSync(CROWDIN_CONTEXT_DIR, { recursive: true });
    writeFileSync(CATALOG_PATH, serializeJson(catalog));
    const sources = buildEnglishSourceFiles(catalog);
    for (const domain of LOCALE_DOMAINS) {
      writeFileSync(path.join(EN_SOURCE_DIR, `${domain}.json`), serializeJson(sources[domain]));
      writeFileSync(
        path.join(CROWDIN_CONTEXT_DIR, `${domain}.md`),
        buildCrowdinContextDoc(domain, catalog),
      );
    }
    const blobCount = Object.values(catalog.domains).reduce(
      (sum, objs) => sum + Object.values(objs).reduce((s, arr) => s + arr.length, 0),
      0,
    );
    console.log(
      `Wrote ${path.relative(pkgDir, CATALOG_PATH)}, locales/en/*.json and locales/crowdin-context/*.md (${blobCount} blob strings, ${catalog.bestiary.families.length} families, ${catalog.bestiary.parts.length} parts, ${Object.keys(catalog.quests).length} custom quests).`,
    );
    return;
  }

  if (cmd === "sync") {
    for (const locale of targetLocales(localeArg)) {
      const { added, removed, kept } = syncLocale(
        locale,
        catalog,
        DEFAULT_LOCALES_DIR,
        flags.has("--keep-stale"),
      );
      console.log(
        `Synced locales/${locale}/: ${kept} translated kept, ${added} new keys added, ${removed} stale removed.`,
      );
    }
    return;
  }

  if (cmd === "wrap") {
    let failed = false;
    for (const locale of targetLocales(localeArg)) {
      const res = wrapLocaleFiles(locale, catalog);
      console.log(`Wrapped ${res.wrapped} overflowing string(s) in locales/${locale}/.`);
      for (const msg of res.failed) {
        console.error(`  ERROR ${msg}`);
        failed = true;
      }
    }
    if (failed) process.exitCode = 1;
    return;
  }

  if (cmd === "status") {
    for (const locale of targetLocales(localeArg)) {
      printStatus(checkLocaleFiles(locale, catalog));
    }
    return;
  }

  if (cmd === "glossary") {
    const locale = localeArg ?? "es";
    const csv = buildGlossaryCsv(locale);
    const outPath =
      arg2 && !arg2.startsWith("-")
        ? path.resolve(arg2)
        : path.join(DEFAULT_LOCALES_DIR, `glossary-${locale}.csv`);
    writeFileSync(outPath, csv);
    const count = csv.trim().split("\n").length - 1;
    console.log(`Wrote ${path.relative(process.cwd(), outPath)} (${count} official MHFU terms).`);
    return;
  }

  if (cmd === "crowdin-meta") {
    await pushCrowdinMetadata(catalog);
    return;
  }

  if (cmd === "check") {
    let failed = false;
    if (!existsSync(CATALOG_PATH)) {
      console.error("Missing locales/en.catalog.json. Run `pnpm --filter whetstone l10n extract`.");
      failed = true;
    } else if (
      JSON.stringify(JSON.parse(readFileSync(CATALOG_PATH, "utf8"))) !== JSON.stringify(catalog)
    ) {
      console.error(
        "locales/en.catalog.json is out of date. Run `pnpm --filter whetstone l10n extract`.",
      );
      failed = true;
    }

    const sources = buildEnglishSourceFiles(catalog);
    for (const domain of LOCALE_DOMAINS) {
      const enPath = path.join(EN_SOURCE_DIR, `${domain}.json`);
      if (
        !existsSync(enPath) ||
        JSON.stringify(JSON.parse(readFileSync(enPath, "utf8"))) !== JSON.stringify(sources[domain])
      ) {
        console.error(
          `locales/en/${domain}.json is missing or out of date. Run \`pnpm --filter whetstone l10n extract\`.`,
        );
        failed = true;
      }
    }

    const enLimitErrors = checkEnglishLimits(catalog);
    for (const e of enLimitErrors) {
      console.error(`  ERROR ${e}`);
      failed = true;
    }

    for (const locale of targetLocales(localeArg)) {
      const result = checkLocaleFiles(locale, catalog);
      printStatus(result);
      for (const w of result.warnings) console.warn(`  WARN  ${w}`);
      for (const e of result.errors) console.error(`  ERROR ${e}`);
      if (result.errors.length > 0) failed = true;
    }
    if (failed) process.exitCode = 1;
    else console.log("\nLocalization check passed.");
    return;
  }

  console.error(`Unknown l10n command: ${cmd}`);
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
