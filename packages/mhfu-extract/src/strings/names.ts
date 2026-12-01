/**
 * English names for equipment, item, skill and monster IDs, for code that
 * has an ID and no disc to read its name from, or a disc with no English
 * (JP): `names-en.json`, which `mhfu-extract names` writes from an EU disc
 * (`build-names.ts`). A table's array is by ID; null names nothing.
 *
 * This is the one place in the pipeline that turns a numeric ID into a
 * display name; everything else in tables/ works with raw IDs and calls into
 * this module. `build-data` goes by IDs (`build/name-extract.ts`). When
 * `extract` reads an EU disc, monster names come from it
 * (`useMonsterNames`, `monster-names.ts`).
 *
 * The file is read at run time, so the browser builds serve it from their
 * `node:fs` shim.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { EquipmentTable } from "game-data";

export type NameTable =
  | "HeadArmorID"
  | "ChestArmorID"
  | "ArmArmorID"
  | "WaistArmorID"
  | "LegArmorID"
  | "WepBMID"
  | "WepGunID"
  | "AncRustID"
  | "SkillID"
  | "BowChargeID"
  | "ItemID"
  | "emID";

/** The name table of each weapon and armor table, by game-data's table name. */
export const EQUIPMENT_NAME_TABLES = {
  melee: "WepBMID",
  ranged: "WepGunID",
  helmet: "HeadArmorID",
  plate: "ChestArmorID",
  gauntlets: "ArmArmorID",
  waist: "WaistArmorID",
  leggings: "LegArmorID",
} as const satisfies Record<EquipmentTable, NameTable>;

/** `names-en.json`'s tables. */
export type NameTables = Partial<Record<NameTable, (string | null)[]>>;

export interface NameResolver {
  resolve(table: NameTable, index: number): string | null;
}

export const NAMES_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "names-en.json");

let tables: NameTables | null = null;

/** Every table of `names-en.json`. */
export function nameTables(): NameTables {
  return (tables ??= JSON.parse(readFileSync(NAMES_PATH, "utf-8")) as NameTables);
}

const tableResolver: NameResolver = {
  resolve: (table, index) => nameTables()[table]?.[index] ?? null,
};

/** Monster names from the disc (`monster-names.ts`); every other table from the file. */
class DiscMonsterNameResolver implements NameResolver {
  constructor(private readonly monsters: readonly (string | null)[]) {}

  resolve(table: NameTable, index: number): string | null {
    return table === "emID" ? (this.monsters[index] ?? null) : tableResolver.resolve(table, index);
  }
}

let defaultResolver: NameResolver = tableResolver;

export function getNameResolver(): NameResolver {
  return defaultResolver;
}

/**
 * Names monsters from the disc from now on (`siteMonsterNames` in
 * `monster-names.ts`), for `extract` once it has read them; other tables
 * keep the file's. `null` goes back to the file's monsters too.
 */
export function useMonsterNames(names: readonly (string | null)[] | null): void {
  defaultResolver = names ? new DiscMonsterNameResolver(names) : tableResolver;
}
