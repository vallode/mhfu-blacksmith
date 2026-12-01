/**
 * Item, equipment and skill names in the EU disc's other languages. Message
 * files 20-23 hold French, German, Italian and Spanish in the same tables,
 * at the same indexes, as English file 19 (`skill-item-names.ts`).
 */
import type { MessageTable } from "./messages.js";
import { EQUIPMENT_NAME_TABLES, type NameTable } from "./names.js";
import {
  discName,
  EQUIPMENT_NAME_MESSAGES,
  ITEM_NAME_TABLE,
  SKILL_NAME_TABLE,
  SKILL_TREE_NAMES,
} from "./skill-item-names.js";

export const ENGLISH_NAME_FILE = 19;
/** DATA.BIN index of each translated language's message file with the names. */
export const TRANSLATED_NAME_FILES = { fr: 20, de: 21, it: 22, es: 23 } as const;
export type TranslatedLanguage = keyof typeof TRANSLATED_NAME_FILES;

/** The last `SkillID`, whose tree name is at `SKILL_TREE_NAMES` + it. */
const LAST_SKILL = 99;

export class TranslationError extends Error {}

/** Translated names by ID; null where there is none, or it's the English one. */
export type TranslatedTables = Partial<Record<NameTable, (string | null)[]>>;

/**
 * `translated`'s names that differ from `english`'s. Throws
 * `TranslationError` if a table is missing or the two files' tables don't
 * have as many strings, as then their indexes don't line up.
 */
export function translatedNames(
  english: readonly MessageTable[],
  translated: readonly MessageTable[],
): TranslatedTables {
  /** Names at `offset` + ID, for IDs 1 to `last`. */
  const names = (index: number, offset: number, last?: number): (string | null)[] => {
    const en = english[index];
    const other = translated[index];
    if (!en || !other) throw new TranslationError(`message table ${index} is missing`);
    if (en.strings.length !== other.strings.length)
      throw new TranslationError(
        `message table ${index} has ${other.strings.length} strings, English ${en.strings.length}`,
      );
    const count = (last ?? en.strings.length - 1) + 1;
    return Array.from({ length: count }, (_, id) => {
      if (id === 0) return null;
      const source = discName(en, offset + id);
      const name = discName(other, offset + id);
      return source === null || name === source ? null : name;
    });
  };
  const equipment = Object.entries(EQUIPMENT_NAME_MESSAGES).map(([slot, index]) => [
    EQUIPMENT_NAME_TABLES[slot as keyof typeof EQUIPMENT_NAME_TABLES],
    names(index, 0),
  ]);
  return {
    ItemID: names(ITEM_NAME_TABLE, 0),
    ...(Object.fromEntries(equipment) as TranslatedTables),
    SkillID: names(SKILL_NAME_TABLE, SKILL_TREE_NAMES, LAST_SKILL),
  };
}
