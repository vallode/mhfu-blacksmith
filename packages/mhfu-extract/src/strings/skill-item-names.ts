/**
 * Item, equipment and skill names from the EU disc's English message file 19
 * (`strings/messages.ts`): table 1 names items by ItemID, `EQUIPMENT_TABLE`'s
 * name weapons and armor by their ID; in table 0 a skill tree's name is at
 * 806 + its `SkillID` and an activation's at 906 + its ID. The US disc's
 * names are the same.
 */
import type { EquipmentTable } from "game-data";
import type { MessageTable } from "./messages.js";

export const ITEM_NAME_TABLE = 1;
export const SKILL_NAME_TABLE = 0;
export const SKILL_TREE_NAMES = 806;
export const SKILL_ACTIVATION_NAMES = 906;
/** Each weapon and armor table's message table of names, by game-data's table name. */
export const EQUIPMENT_NAME_MESSAGES = {
  melee: 3,
  ranged: 5,
  helmet: 7,
  plate: 9,
  gauntlets: 11,
  waist: 13,
  leggings: 15,
} as const satisfies Record<EquipmentTable, number>;

/** Weapon and armor names by game-data's table name and ID. */
export type EquipmentNames = Record<EquipmentTable, Record<string, string>>;

/** Names the game gives slots that hold nothing in this release. */
const UNNAMED = /^(dummy|[－-]+|)$/i;

/** A string as a name, without the stray trailing spaces some have; null if it names nothing. */
export function discName(table: MessageTable, index: number): string | null {
  const text = table.strings[index]?.bytes.toString("utf8").trim();
  return text === undefined || UNNAMED.test(text) ? null : text;
}

/**
 * Every weapon's and armor piece's name; ID 0 ("Nothing equipped.") and
 * slots that name nothing are left out. Throws if a table is missing.
 */
export function equipmentNames(tables: readonly MessageTable[]): EquipmentNames {
  return Object.fromEntries(
    Object.entries(EQUIPMENT_NAME_MESSAGES).map(([slot, index]) => {
      const table = tables[index];
      if (!table) throw new Error(`message table ${index} (${slot} names) is missing`);
      const names: Record<string, string> = {};
      for (let id = 1; id < table.strings.length; id++) {
        const name = discName(table, id);
        if (name !== null) names[id] = name;
      }
      return [slot, names];
    }),
  ) as EquipmentNames;
}
