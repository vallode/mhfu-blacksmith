/**
 * The Felyne Comrades' text on the EU disc, English: runs of table 0 in the
 * two message files the Felyne Kitchen's text is in (`strings/kitchen.ts`),
 * in the order of the Comrades' tables (`tables/comrades.ts`).
 *
 * - DATA.BIN 19: the Comrade Skills, entries 1384-1419 (skill n is entry
 *   1384 + n, as the EBOOT's name list at `0x089AD120` gives them); the
 *   temperaments, 1420-1435 (the record's temperament byte, as the status
 *   screen reads them through `0x089AD168`); the attack preferences,
 *   1436-1441.
 * - DATA.BIN 4781: each skill's line on the Comrade Board, 1912-1947, in
 *   skill order; the training regimens' names, 1891-1896, and their lines,
 *   1874-1879, in the board's order (Hand-to-Hand … Meditation, then Rest),
 *   which puts Rest last where the save's regimen number puts it first.
 *
 * The other EU languages have the same text at the same entries, in DATA.BIN
 * 20-23 and 4782-4785 (`KITCHEN_TEXT_FILES`, `strings/kitchen.ts`).
 */
import type { KitchenLanguage } from "./kitchen.js";
import type { MessageTable } from "./messages.js";
import {
  ATTACK_PREF_COUNT,
  SKILL_COUNT,
  TEMPERAMENT_COUNT,
  TRAINING_COUNT,
} from "../tables/comrades.js";

export const COMRADE_SKILL_ENTRY = 1384;
export const TEMPERAMENT_ENTRY = 1420;
export const ATTACK_PREF_ENTRY = 1436;
export const SKILL_DESCRIPTION_ENTRY = 1912;
/** The board's first regimen, Hand-to-Hand (regimen 1); Rest (regimen 0) follows Meditation. */
export const TRAINING_ENTRY = 1891;
export const TRAINING_DESCRIPTION_ENTRY = 1874;

export interface ComradeText {
  /** By skill number. */
  skills: string[];
  skillDescriptions: string[];
  /** By regimen number (Rest first). */
  trainings: string[];
  trainingDescriptions: string[];
  temperaments: string[];
  attackPrefs: string[];
}

export class ComradeTextError extends Error {}

/** The game's text on one line. */
const line = (bytes: Buffer) => bytes.toString("utf8").replace(/\s+/g, " ").trim();

function run(tables: MessageTable[] | null, first: number, count: number, what: string) {
  const strings = tables?.[0]?.strings;
  if (!strings || strings.length < first + count)
    throw new ComradeTextError(`no ${what} at table 0 entries ${first}-${first + count - 1}`);
  const texts = strings.slice(first, first + count).map((s) => line(s.bytes));
  const empty = texts.findIndex((t) => t === "");
  if (empty >= 0) throw new ComradeTextError(`${what} ${empty} is empty`);
  return texts;
}

/** The board lists Rest last; the save numbers it 0. */
const restFirst = (board: string[]) => [board.at(-1)!, ...board.slice(0, -1)];

/** Where each text first appears in `texts`: the list's pattern of repeats. */
const repeats = (texts: string[]) => texts.map((t) => texts.indexOf(t)).join();

/**
 * The Comrades' text in one language, or throws if the files don't hold it
 * where expected. English's words check its entries. Another language's
 * entries must repeat where English's do (two "Aims Large", two "Aims
 * Small" among the temperaments, no repeats elsewhere), when `english` is
 * given.
 */
export function readComradeText(
  skillFile: MessageTable[] | null,
  textFile: MessageTable[] | null,
  language: KitchenLanguage = "en",
  english?: ComradeText,
): ComradeText {
  const isEnglish = language === "en";
  const skills = run(skillFile, COMRADE_SKILL_ENTRY, SKILL_COUNT, "Comrade Skill");
  if (isEnglish && !/flute/i.test(skills[0]!))
    throw new ComradeTextError(`entry ${COMRADE_SKILL_ENTRY} is "${skills[0]}", not the Flute`);
  const skillDescriptions = run(
    textFile,
    SKILL_DESCRIPTION_ENTRY,
    SKILL_COUNT,
    "Comrade Skill line",
  );
  if (isEnglish && !skillDescriptions.every((d) => /comrade/i.test(d)))
    throw new ComradeTextError(`entries ${SKILL_DESCRIPTION_ENTRY}+ aren't the skills' lines`);
  const text: ComradeText = {
    skills,
    skillDescriptions,
    trainings: restFirst(run(textFile, TRAINING_ENTRY, TRAINING_COUNT, "regimen")),
    trainingDescriptions: restFirst(
      run(textFile, TRAINING_DESCRIPTION_ENTRY, TRAINING_COUNT, "regimen line"),
    ),
    temperaments: run(skillFile, TEMPERAMENT_ENTRY, TEMPERAMENT_COUNT, "temperament"),
    attackPrefs: run(skillFile, ATTACK_PREF_ENTRY, ATTACK_PREF_COUNT, "attack preference"),
  };
  if (english) {
    for (const key of Object.keys(text) as (keyof ComradeText)[]) {
      if (repeats(text[key]) !== repeats(english[key]))
        throw new ComradeTextError(`${language} ${key} don't repeat where English's do`);
    }
  }
  return text;
}
