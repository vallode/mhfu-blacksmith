/**
 * Builds `names-en.json` (`names.ts`) from an EU disc's message file 19 and
 * monster names. Where the disc names nothing (other releases' gear and
 * items are `dummy` on it), `data/mhfu/strings/en.json`'s name stands in, so an
 * ID that holds something on any release has a name.
 */
import type { StringsDoc, StringKind } from "game-data";
import type { MessageTable } from "./messages.js";
import type { NameTable, NameTables } from "./names.js";
import {
  discName,
  EQUIPMENT_NAME_MESSAGES,
  ITEM_NAME_TABLE,
  SKILL_NAME_TABLE,
  SKILL_TREE_NAMES,
} from "./skill-item-names.js";

/** Table 0's bow charge names, "RapdLv1" to "PrceLv5". */
const BOW_CHARGE_NAMES = { first: 483, count: 15 };
/** The last `SkillID`. */
const LAST_SKILL = 99;

/**
 * Monsters neither the disc's name table nor `data/` names: the town's
 * Veggie Elder, Cat Cart, Poogie and Miner Wyverian, and the second Yama
 * Tsukami.
 */
export const UNNAMED_MONSTERS: Readonly<Record<number, string>> = {
  0: "None",
  10: "Veggie Elder",
  18: "Cat Cart",
  32: "Poogie",
  72: "Yama Tsukami",
  74: "Miner Wyverian",
};

/** "dummy (Amezari Claws)", with the name inside. */
const DUMMY_LABEL = /^dummy \((.*)\)$/;

export class NameTableError extends Error {}

/** IDs 0 to `count - 1` named by `name`, trailing unnamed ones cut off. */
function table(count: number, name: (id: number) => string | null | undefined): (string | null)[] {
  const out = Array.from({ length: count }, (_, id) => name(id) ?? null);
  while (out.length > 0 && out[out.length - 1] === null) out.pop();
  return out;
}

/**
 * Every table, from message file 19's `messages`, the disc's `monsters` by
 * emID (`siteMonsterNames`) and `data/`'s English strings.
 */
export function buildNames(
  messages: readonly MessageTable[],
  monsters: readonly (string | null)[],
  data: StringsDoc,
): NameTables {
  const message = (index: number): MessageTable => {
    const found = messages[index];
    if (!found) throw new NameTableError(`message table ${index} is missing`);
    return found;
  };
  /** The ID's disc name, or `data/`'s; ID 0 holds nothing ("Nothing equipped."). */
  const named = (index: number, kind: StringKind): (string | null)[] => {
    const disc = message(index);
    const kept = data[kind] ?? {};
    const count = Math.max(disc.strings.length, ...Object.keys(kept).map((id) => Number(id) + 1));
    return table(count, (id) =>
      // `data/` labels some of other releases' gear "dummy (its name)".
      id === 0 ? null : (discName(disc, id) ?? kept[String(id)]?.replace(DUMMY_LABEL, "$1")),
    );
  };
  const skills = message(SKILL_NAME_TABLE);
  const monsterCount = Math.max(monsters.length, ...Object.keys(UNNAMED_MONSTERS).map(Number)) + 1;

  const equipment = Object.fromEntries(
    (
      [
        ["WepBMID", "melee"],
        ["WepGunID", "ranged"],
        ["HeadArmorID", "helmet"],
        ["ChestArmorID", "plate"],
        ["ArmArmorID", "gauntlets"],
        ["WaistArmorID", "waist"],
        ["LegArmorID", "leggings"],
      ] as const
    ).map(([name, kind]) => [name, named(EQUIPMENT_NAME_MESSAGES[kind], kind)]),
  ) as Partial<Record<NameTable, (string | null)[]>>;

  return {
    ItemID: named(ITEM_NAME_TABLE, "item"),
    ...equipment,
    SkillID: table(LAST_SKILL + 1, (id) => discName(skills, SKILL_TREE_NAMES + id)),
    BowChargeID: table(BOW_CHARGE_NAMES.count, (id) =>
      discName(skills, BOW_CHARGE_NAMES.first + id),
    ),
    emID: table(
      monsterCount,
      (id) => monsters[id] ?? data.monster?.[String(id)] ?? UNNAMED_MONSTERS[id],
    ),
  };
}

/** The file's text: a table per line group, one name per line. */
export function serializeNames(names: NameTables): string {
  return `${JSON.stringify(names, null, 2)}\n`;
}
