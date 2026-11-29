/**
 * The Felyne Kitchen's text on the EU disc, English: runs of table 0 in two
 * message files (`strings/messages.ts`), in the order of the kitchen's
 * tables (`tables/kitchen.ts`).
 *
 * - DATA.BIN 19: the kitchen skills, entries 1124-1173. Entry 1124 is "No
 *   Kitchen Skills", so skill n is entry 1124 + n; n is the skill's number
 *   in the game's active skill list (Felyne Negotiations is 3, as the Veggie
 *   Elder checks, `tables/veggie-trades.ts`).
 * - DATA.BIN 4781: the ingredients, 172-251 (16 per chef count); the taste
 *   lines, 252-292 (a meal's `taste` is its line's place in the run); the
 *   Felyne names, 601-792 (a chef's name byte, which the game rolls as
 *   rand() % 192 at 0x09C1EA0C and keeps unique among the chefs); the
 *   categories, 842-848 (the Kitchen Board's "Main Ingrd").
 * - DATA.BIN 4781 table 3: the Felyne article book's "Kitchen Skills"
 *   series, 569-630, which describes each skill in a paragraph headed with
 *   its name ("-Felyne Heroics- When this skill…"). The [Hi] and [Lo]
 *   skills share one, and Mega Lucky Cat has none.
 *
 * The other EU languages have the same text at the same entries, in DATA.BIN
 * 20-23 and 4782-4785 (as the awards do, `strings/awards.ts`). The article
 * headers are in each language's words, so the English headers place each
 * skill's paragraph and the others are read from the same entries.
 */
import { awardLine } from "./awards.js";
import type { MessageTable } from "./messages.js";
import { CATEGORY_COUNT, TASTE_COUNT, TIER_COUNT, TIER_SIZE } from "../tables/kitchen.js";

/** Each EU language's two message files (DATA.BIN indexes). */
export const KITCHEN_TEXT_FILES = {
  en: { skills: 19, text: 4781 },
  fr: { skills: 20, text: 4782 },
  de: { skills: 21, text: 4783 },
  it: { skills: 22, text: 4784 },
  es: { skills: 23, text: 4785 },
} as const;
export type KitchenLanguage = keyof typeof KITCHEN_TEXT_FILES;

export const KITCHEN_SKILL_FILE = KITCHEN_TEXT_FILES.en.skills;
export const KITCHEN_TEXT_FILE = KITCHEN_TEXT_FILES.en.text;
/** Entry of "No Kitchen Skills": skill 0. */
export const KITCHEN_SKILL_ENTRY = 1124;
/** Skills 1-49. */
export const KITCHEN_SKILL_COUNT = 49;
export const INGREDIENT_ENTRY = 172;
export const TASTE_ENTRY = 252;
export const CATEGORY_ENTRY = 842;
export const CHEF_NAME_ENTRY = 601;
/** The names a chef can have: the game rolls one of 192. */
export const CHEF_NAME_COUNT = 192;
/** The article book's "Kitchen Skills" series, table 3 entries [first, end). */
export const ARTICLE_ENTRIES = [569, 631] as const;

export interface KitchenText {
  /** Index n is skill n + 1. */
  skills: string[];
  ingredients: string[];
  tastes: string[];
  categories: string[];
  /** By skill, as `skills`: its paragraph in the article book, or null where it has none. */
  descriptions: (string | null)[];
  /** By the name byte of a chef's record. */
  chefNames: string[];
  /** By skill: the table 3 entry `descriptions` came from, for reading the other languages. */
  descriptionEntries: (number | null)[];
}

export class KitchenTextError extends Error {}

/** The game's text on one line. */
const line = (bytes: Buffer) => bytes.toString("utf8").replace(/\s+/g, " ").trim();

function run(tables: MessageTable[] | null, first: number, count: number, what: string) {
  const strings = tables?.[0]?.strings;
  if (!strings || strings.length < first + count)
    throw new KitchenTextError(`no ${what} at table 0 entries ${first}-${first + count - 1}`);
  const texts = strings.slice(first, first + count).map((s) => line(s.bytes));
  const empty = texts.findIndex((t) => t === "");
  if (empty >= 0) throw new KitchenTextError(`${what} ${empty} is empty`);
  return texts;
}

/** An article paragraph's header and the text after it: "-Felyne Heroics- When…". */
const HEADER = /^-\s*(.+?)\s*-\s+/;

/** A skill or header's name, for matching them: "FelyneDismantle[Hi]" and "Felyne Dismantle" agree. */
const nameKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/\[.*?\]/g, "")
    .replace(/[^a-z]/g, "");

/**
 * An article paragraph split into its header's name and its text on one
 * line, or null if it has no header. The header ends a line, so it comes off
 * before the line breaks are joined (which would read its closing "-" as a
 * word broken across lines).
 */
function paragraph(
  bytes: Buffer,
  language: KitchenLanguage,
): { name: string; text: string } | null {
  const raw = bytes.toString("utf8").trimStart();
  const m = HEADER.exec(raw);
  if (!m) return null;
  return { name: m[1]!, text: awardLine(Buffer.from(raw.slice(m[0].length)), language) };
}

/** Where each English skill's paragraph is: the header that names it. */
function findDescriptions(article: { bytes: Buffer }[], skills: string[]): (number | null)[] {
  const byName = new Map<string, number>();
  for (let i = ARTICLE_ENTRIES[0]; i < ARTICLE_ENTRIES[1]; i++) {
    const p = paragraph(article[i]!.bytes, "en");
    if (p) byName.set(nameKey(p.name), i);
  }
  return skills.map((s) => byName.get(nameKey(s)) ?? null);
}

/**
 * The kitchen's text in one language, or throws if the files don't hold it
 * where expected. English places the skills' paragraphs; another language
 * takes English's `descriptionEntries`.
 */
export function readKitchenText(
  skillFile: MessageTable[] | null,
  textFile: MessageTable[] | null,
  language: KitchenLanguage = "en",
  descriptionEntries?: (number | null)[],
): KitchenText {
  const [none, ...skills] = run(
    skillFile,
    KITCHEN_SKILL_ENTRY,
    KITCHEN_SKILL_COUNT + 1,
    "kitchen skill",
  );
  if (language === "en" && !/kitchen/i.test(none!))
    throw new KitchenTextError(`entry ${KITCHEN_SKILL_ENTRY} is "${none}", not the no-skill line`);
  const article = textFile?.[3]?.strings;
  if (!article || article.length < ARTICLE_ENTRIES[1])
    throw new KitchenTextError(`no article book in table 3`);
  const entries = descriptionEntries ?? findDescriptions(article, skills);
  if (entries.length !== skills.length)
    throw new KitchenTextError(`${entries.length} description entries for ${skills.length} skills`);
  if (language === "en" && entries.filter((e) => e !== null).length < skills.length / 2)
    throw new KitchenTextError(`only ${entries.filter((e) => e !== null).length} skills described`);
  const descriptions = entries.map((e, i) => {
    if (e === null) return null;
    const p = paragraph(article[e]!.bytes, language);
    if (!p) throw new KitchenTextError(`article ${e} (skill ${i + 1}) has no header`);
    return p.text;
  });
  return {
    skills,
    ingredients: run(textFile, INGREDIENT_ENTRY, TIER_COUNT * TIER_SIZE, "ingredient"),
    tastes: run(textFile, TASTE_ENTRY, TASTE_COUNT, "taste line"),
    categories: run(textFile, CATEGORY_ENTRY, CATEGORY_COUNT, "category"),
    descriptions,
    chefNames: run(textFile, CHEF_NAME_ENTRY, CHEF_NAME_COUNT, "Felyne name"),
    descriptionEntries: entries,
  };
}
