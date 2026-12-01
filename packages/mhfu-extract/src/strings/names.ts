/**
 * English name resolution for equipment/item/monster IDs.
 *
 * The equipment structs in EBOOT.BIN carry no name pointer of their own —
 * names live in separate string/pointer tables the vendored patterns don't
 * document (`amaillo/MH-Pointers-Tool` edits exactly these tables and is
 * the lead to follow for locating them; `find-names`, strings/name-search.ts,
 * searches a real disc for them). Until that pointer table's address
 * is confirmed against a real EBOOT dump, this module bootstraps names from
 * the MIT-licensed `.enum` files in mhp2g-patterns, which is itself
 * hand-transcribed (third-party, not extracted) data.
 *
 * This is intentionally the *only* place in the pipeline that resolves a
 * numeric ID to a display name, so swapping the bootstrap source for a real
 * disc-extracted string table later is a one-function change — everything
 * else in tables/ works with raw IDs and calls into this module. When
 * `extract` reads an EU disc, monster names already come from it
 * (`useMonsterNames`, `monster-names.ts`), as do the names in `items.json`
 * and `skills.json` (`skill-item-names.ts`).
 *
 * Every enum table's *declared* `str Name[N]` header count disagrees with
 * its actual entry count (an authoring quirk in the vendored file, not a
 * real data gap — see enums.ts). The parsed entry count is what's trusted,
 * and cross-checked against real EBOOT stat-array lengths it lines up
 * exactly for every table, including ChestArmorID (both are 420) — so
 * direct index lookup here is reliable.
 */
import type { EquipmentTable } from "game-data";
import { loadEnums, lookupName } from "./enums.js";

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

/** The name enum of each weapon and armor table, by game-data's table name. */
export const EQUIPMENT_NAME_TABLES = {
  melee: "WepBMID",
  ranged: "WepGunID",
  helmet: "HeadArmorID",
  plate: "ChestArmorID",
  gauntlets: "ArmArmorID",
  waist: "WaistArmorID",
  leggings: "LegArmorID",
} as const satisfies Record<EquipmentTable, NameTable>;

export interface NameResolver {
  resolve(table: NameTable, index: number): string | null;
  source: "mhp2g-patterns-enum" | "disc-extracted";
}

class EnumBootstrapResolver implements NameResolver {
  readonly source = "mhp2g-patterns-enum" as const;
  private readonly enums = loadEnums();

  resolve(table: NameTable, index: number): string | null {
    return lookupName(this.enums, table, index);
  }
}

/** Monster names from the disc (`monster-names.ts`); every other table from the enums. */
class DiscMonsterNameResolver implements NameResolver {
  readonly source = "disc-extracted" as const;
  constructor(
    private readonly monsters: readonly (string | null)[],
    private readonly rest: NameResolver,
  ) {}

  resolve(table: NameTable, index: number): string | null {
    return table === "emID" ? (this.monsters[index] ?? null) : this.rest.resolve(table, index);
  }
}

let defaultResolver: NameResolver | null = null;

export function getNameResolver(): NameResolver {
  if (!defaultResolver) defaultResolver = new EnumBootstrapResolver();
  return defaultResolver;
}

/**
 * Names monsters from the disc from now on (`siteMonsterNames` in
 * `monster-names.ts`), for `extract` once it has read them; other tables
 * keep the enums. `null` goes back to the enums.
 */
export function useMonsterNames(names: readonly (string | null)[] | null): void {
  const enums = new EnumBootstrapResolver();
  defaultResolver = names ? new DiscMonsterNameResolver(names, enums) : enums;
}
