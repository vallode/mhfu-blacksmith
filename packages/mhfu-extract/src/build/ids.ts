/**
 * Game-ID identity for `compare` and `build-data`.
 *
 * Both sides are matched on the game's own IDs, never by name:
 *
 * - **Disc side.** `extract` writes each record's ID, and one beside every
 *   name it refers by (`build/name-extract.ts` renames them as `data/` does).
 * - **Site side.** Each weapon and armor record carries its game ID;
 *   game-data's `"equipment-ids.json"` view (`readData`) lists them per
 *   slot, ID -> site item. Decorations and materials resolve through
 *   `data/mhfu/items.json`'s `name`/`aliases`, with the same normalization as
 *   the site's own `src/lib/items.ts`.
 */
import { readData, readStringsDoc } from "game-data";
import { GAME } from "../game.js";

/** Keys of game-data's `equipment-ids.json` view. */
export type EquipmentSlot =
  "leggings" | "helmet" | "plate" | "gauntlets" | "waist" | "melee" | "ranged";

export interface EquipmentIdEntry {
  name: string;
  type?: string;
  sex?: string;
}

/** Same normalization as the site's `src/lib/items.ts` `normalizeItemName`. */
export function normalizeItemName(name: string): string {
  return name
    .replace(/\s+x\d+$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Case-, space- and punctuation-insensitive key; keeps "+" ("Kut-Ku Scale" vs "Kut-Ku Scale+"). Same as game-data's `looseName`. */
export function looseName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9+]/g, "");
}

export interface ItemRecord {
  id: number;
  name: string;
  aliases?: string[];
}

/** Site-side lookups, loaded from a `data/` directory. */
export interface SiteIndex {
  /** game-data's `equipment-ids.json` view: slot -> ID -> site item (null for IDs the site doesn't list). */
  equipment: Record<EquipmentSlot, (EquipmentIdEntry | null)[]>;
  /** `data/mhfu/items.json` by ID. */
  items: Map<number, ItemRecord>;
  /** Monster names by emID, and skill tree names by `SkillID` (`data/mhfu/strings`). */
  monsterNames: Map<number, string>;
  skillNames: Map<number, string>;
  /** Item ID of a site material/decoration name (`name` or alias), or null if unknown/ambiguous. */
  itemIdOf(name: string): number | null;
  /** Game ID of a site armor/weapon, or null if game-data's `equipment-ids.json` view doesn't list it. */
  equipmentIdOf(
    slot: EquipmentSlot,
    item: { name: string; type?: string; sex?: string },
  ): number | null;
  /** Every game ID in `slot` whose site name is `name` (any weapon type / sex). */
  equipmentIdsByName(slot: EquipmentSlot, name: string): number[];
  /** emID of a site monster name (`data/mhfu/strings`), or null if no monster has it. */
  monsterIdOf(name: string): number | null;
}

/** Key used to find a site item's ID: weapons share an ID space per slot, so the weapon type disambiguates; Guild Guard pieces need `sex`. */
function equipmentKey(slot: EquipmentSlot, name: string, typeOrSex: string | undefined): string {
  return `${slot}\u0000${name}\u0000${typeOrSex ?? ""}`;
}

export function loadSiteIndex(dataDir: string): SiteIndex {
  const equipment = readData<SiteIndex["equipment"]>(dataDir, GAME, "equipment-ids.json");
  const itemsFile = readData<{ items: ItemRecord[] }>(dataDir, GAME, "items.json");

  const items = new Map(itemsFile.items.map((i) => [i.id, i]));
  const strings = readStringsDoc(dataDir, GAME);
  const byId = (table: Record<string, string> = {}) =>
    new Map(Object.entries(table).map(([id, name]) => [Number(id), name]));
  const monsterNames = byId(strings.monster);
  const skillNames = byId(strings.skill);
  const monsterIds = new Map([...monsterNames].map(([id, name]) => [name, id]));
  const owners = new Map<string, Set<number>>();
  const looseOwners = new Map<string, Set<number>>();
  for (const item of itemsFile.items) {
    for (const n of [item.name, ...(item.aliases ?? [])]) {
      const key = normalizeItemName(n);
      if (!key) continue;
      owners.set(key, (owners.get(key) ?? new Set()).add(item.id));
      looseOwners.set(looseName(n), (looseOwners.get(looseName(n)) ?? new Set()).add(item.id));
    }
  }

  const byKey = new Map<string, number>();
  const byName = new Map<string, number[]>();
  for (const [slot, entries] of Object.entries(equipment) as [
    EquipmentSlot,
    (EquipmentIdEntry | null)[],
  ][]) {
    entries.forEach((entry, id) => {
      if (!entry) return;
      const disambiguator = slot === "melee" || slot === "ranged" ? entry.type : entry.sex;
      byKey.set(equipmentKey(slot, entry.name, disambiguator), id);
      const nameKey = equipmentKey(slot, entry.name, undefined);
      byName.set(nameKey, [...(byName.get(nameKey) ?? []), id]);
    });
  }

  return {
    equipment,
    items,
    monsterNames,
    skillNames,
    itemIdOf(name) {
      // Exact (site normalization) first, then ignoring spaces and
      // punctuation ("Constitutn Jewel" = "ConstitutnJewel").
      const ids = owners.get(normalizeItemName(name)) ?? looseOwners.get(looseName(name));
      return ids && ids.size === 1 ? [...ids][0]! : null;
    },
    equipmentIdOf(slot, item) {
      if (slot === "melee" || slot === "ranged")
        return byKey.get(equipmentKey(slot, item.name, item.type)) ?? null;
      // Only duplicated names carry `sex` in equipment-ids.json.
      return (
        byKey.get(equipmentKey(slot, item.name, item.sex)) ??
        byKey.get(equipmentKey(slot, item.name, undefined)) ??
        null
      );
    },
    equipmentIdsByName(slot, name) {
      return byName.get(equipmentKey(slot, name, undefined)) ?? [];
    },
    monsterIdOf(name) {
      return monsterIds.get(name) ?? null;
    },
  };
}
