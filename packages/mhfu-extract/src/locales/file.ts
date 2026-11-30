/**
 * `data/locales/<code>.json` files: the site's game text in one language
 * (schema `data/schemas/locale.schema.json`, read by the site's
 * `src/lib/i18n/game-text.ts`). Names are keyed by the site's English name
 * per kind, quest board text by quest ID, and award text by award index.
 *
 * `locales` writes only the sections it produced and keeps every other
 * section of an existing file as it is, so a run that finds quest text but
 * no name tables doesn't wipe hand-checked names, and vice versa. Keys are
 * sorted (quest IDs numerically) so reruns give clean diffs.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

/** The languages the discs have besides English: the EU disc's four and the JP disc's Japanese. */
export const LOCALE_CODES = ["de", "es", "fr", "it", "ja"] as const;
export type LocaleCode = (typeof LOCALE_CODES)[number];

/** The kinds of name a locale file translates, in the schema's order. */
export const NAME_KINDS = [
  "weapon",
  "armor",
  "item",
  "monster",
  "skill",
  "decoration",
  "map",
] as const;
export type NameKind = (typeof NAME_KINDS)[number];

export const QUEST_TEXT_FIELDS = ["title", "goal", "fail", "details", "client"] as const;
export type QuestText = Record<(typeof QUEST_TEXT_FIELDS)[number], string>;

export const AWARD_TEXT_FIELDS = ["name", "description"] as const;
export type AwardText = Record<(typeof AWARD_TEXT_FIELDS)[number], string>;

/** The Felyne Kitchen's text sections (`data/kitchen.json`), each keyed by the record's id. */
export const KITCHEN_TEXT_KINDS = [
  "skill",
  "skill_description",
  "ingredient",
  "category",
  "taste",
  "chef_name",
] as const;
export type KitchenTextKind = (typeof KITCHEN_TEXT_KINDS)[number];
export type KitchenLocale = Partial<Record<KitchenTextKind, Record<string, string>>>;

/** The Felyne Comrades' text sections (`data/comrades.json`), each keyed by the record's id. */
export const COMRADE_TEXT_KINDS = [
  "skill",
  "skill_description",
  "training",
  "training_description",
  "temperament",
  "attack_pref",
] as const;
export type ComradeTextKind = (typeof COMRADE_TEXT_KINDS)[number];
export type ComradeLocale = Partial<Record<ComradeTextKind, Record<string, string>>>;

/** Sections of text by record id, and the kinds each holds. */
const BY_ID_SECTIONS = { kitchen: KITCHEN_TEXT_KINDS, comrade: COMRADE_TEXT_KINDS } as const;

export interface LocaleFile {
  $comment?: string;
  source?: string | null;
  weapon?: Record<string, string>;
  armor?: Record<string, string>;
  item?: Record<string, string>;
  monster?: Record<string, string>;
  skill?: Record<string, string>;
  decoration?: Record<string, string>;
  map?: Record<string, string>;
  quest?: Record<string, Partial<QuestText>>;
  award?: Record<string, Partial<AwardText>>;
  kitchen?: KitchenLocale;
  comrade?: ComradeLocale;
}

/** What one run produced for one language. A section left out is kept from the existing file. */
export interface ProducedLocale {
  names: Partial<Record<NameKind, Record<string, string>>>;
  quest?: Record<string, Partial<QuestText>>;
  award?: Record<string, Partial<AwardText>>;
  kitchen?: KitchenLocale;
  comrade?: ComradeLocale;
}

const LANGUAGE_LABELS: Record<LocaleCode, string> = {
  de: "German",
  es: "Spanish",
  fr: "French",
  it: "Italian",
  ja: "Japanese",
};

/** The `$comment` of a new locale file, worded like the committed `es.json`'s. */
export function defaultComment(code: LocaleCode): string {
  const disc = code === "ja" ? "JP" : "EU";
  return (
    `${LANGUAGE_LABELS[code]} game text: names keyed by their English name, quest board text keyed by quest ID, award, kitchen and Comrade text by id. ` +
    `Missing entries fall back to English. Generated from the ${disc} disc by \`pnpm --filter mhfu-extract locales\` ` +
    `(see packages/mhfu-extract/README.md, "Localized text"); don't hand-translate official names.`
  );
}

/** `source` text: the disc and the date, e.g. "EU disc ULES01213, extracted 2026-11-09". */
export function sourceLabel(region: string, discId: string, date: Date): string {
  return `${region.toUpperCase()} disc ${discId}, extracted ${date.toISOString().slice(0, 10)}`;
}

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function sortedNames(section: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(section).sort(([a], [b]) => byKey(a, b)));
}

/** A section keyed by number, sorted numerically, each entry's fields in `fields`' order. */
function sortedById<F extends string>(
  section: Record<string, Partial<Record<F, string>>>,
  fields: readonly F[],
): Record<string, Partial<Record<F, string>>> {
  return Object.fromEntries(
    Object.entries(section)
      .sort(([a], [b]) => Number(a) - Number(b) || byKey(a, b))
      .map(([id, text]) => {
        const out: Partial<Record<F, string>> = {};
        for (const f of fields) if (text[f] !== undefined) out[f] = text[f];
        return [id, out];
      }),
  );
}

/**
 * `existing` (or a new file) with `produced` merged in, and `source` set.
 * Names, quest and award text merge entry by entry (this run's entries
 * replace the same keys, the rest stay); the kitchen's and the Comrades' sections, read whole
 * each run, replace the existing ones outright, so an entry the run no
 * longer produces goes. Key order is fixed:
 * `$comment`, `source`, the name kinds in schema order, `quest`, then
 * `award`, `kitchen` and `comrade` (each left out while there is none).
 */
export function mergeLocale(
  code: LocaleCode,
  existing: LocaleFile | null,
  produced: ProducedLocale,
  source: string,
): LocaleFile {
  const base: LocaleFile = existing ?? {};
  const out: LocaleFile = {
    $comment: base.$comment ?? defaultComment(code),
    source,
  };
  // Entry by entry: this run's entries replace the same keys, and the rest
  // (a table this run wasn't confident about, hand-checked names) stay.
  for (const kind of NAME_KINDS) {
    out[kind] = sortedNames({ ...base[kind], ...produced.names[kind] });
  }
  out.quest = sortedById({ ...base.quest, ...produced.quest }, QUEST_TEXT_FIELDS);
  const award = sortedById({ ...base.award, ...produced.award }, AWARD_TEXT_FIELDS);
  if (Object.keys(award).length > 0) out.award = award;
  for (const [key, kinds] of Object.entries(BY_ID_SECTIONS) as [
    keyof typeof BY_ID_SECTIONS,
    readonly string[],
  ][]) {
    const from = (produced[key] ?? base[key]) as Record<string, Record<string, string>> | undefined;
    const merged: Record<string, Record<string, string>> = {};
    for (const kind of kinds) {
      const section = Object.fromEntries(
        Object.entries(from?.[kind] ?? {}).sort(([a], [b]) => Number(a) - Number(b)),
      );
      if (Object.keys(section).length > 0) merged[kind] = section;
    }
    if (Object.keys(merged).length > 0) out[key] = merged;
  }
  return out;
}

/** JSON text as committed: two-space indent and a trailing newline (what Prettier gives). */
export function serializeLocale(file: LocaleFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

interface LocaleSchema {
  properties: Record<string, { $ref?: string; type?: unknown; additionalProperties?: unknown }>;
  definitions?: unknown;
}

/** Reads `data/schemas/locale.schema.json`. */
export async function loadLocaleSchema(dataDir: string): Promise<LocaleSchema> {
  return JSON.parse(
    await readFile(path.join(dataDir, "schemas", "locale.schema.json"), "utf-8"),
  ) as LocaleSchema;
}

/**
 * Checks `file` against the locale schema's shape without a JSON Schema
 * library (this package doesn't depend on one; the repo's
 * `pnpm validate-schema` runs Ajv over the written files): only the
 * schema's top-level keys, name sections of non-empty strings, numeric
 * quest IDs and the schema's quest fields. Returns the errors, or [].
 */
export function validateLocale(file: LocaleFile, schema: LocaleSchema): string[] {
  const errors: string[] = [];
  const props = schema.properties;
  for (const [key, value] of Object.entries(file)) {
    const prop = props[key];
    if (!prop) {
      errors.push(`unknown key "${key}"`);
      continue;
    }
    if (key === "$comment") {
      if (typeof value !== "string") errors.push(`$comment: not a string`);
    } else if (key === "source") {
      if (value !== null && typeof value !== "string") errors.push(`source: not a string or null`);
    } else if (prop.$ref === "#/definitions/names") {
      for (const [en, text] of Object.entries(value as Record<string, unknown>)) {
        if (typeof text !== "string" || text.length === 0)
          errors.push(`${key}["${en}"]: not a non-empty string`);
      }
    } else if (key === "quest" || key === "award") {
      const fields = Object.keys(
        ((prop.additionalProperties ?? {}) as { properties?: object }).properties ?? {},
      );
      for (const [id, text] of Object.entries(value as Record<string, Record<string, unknown>>)) {
        if (!/^[0-9]+$/.test(id)) errors.push(`${key}["${id}"]: ID isn't a number`);
        for (const [field, v] of Object.entries(text)) {
          if (!fields.includes(field)) errors.push(`${key}["${id}"].${field}: unknown field`);
          else if (typeof v !== "string") errors.push(`${key}["${id}"].${field}: not a string`);
        }
      }
    } else if (key === "kitchen" || key === "comrade") {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        errors.push(`${key}: not an object`);
        continue;
      }
      for (const [kind, section] of Object.entries(value as Record<string, unknown>)) {
        if (!(BY_ID_SECTIONS[key] as readonly string[]).includes(kind)) {
          errors.push(`${key}.${kind}: unknown section`);
          continue;
        }
        if (typeof section !== "object" || section === null || Array.isArray(section)) {
          errors.push(`${key}.${kind}: not an object`);
          continue;
        }
        for (const [id, text] of Object.entries(section)) {
          if (!/^[0-9]+$/.test(id)) errors.push(`${key}.${kind}["${id}"]: ID isn't a number`);
          if (typeof text !== "string" || text.length === 0)
            errors.push(`${key}.${kind}["${id}"]: not a non-empty string`);
        }
      }
    }
  }
  return errors;
}
