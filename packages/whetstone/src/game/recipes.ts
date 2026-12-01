/**
 * Crafting and upgrade materials, from the EBOOT's `EquipmentCreate` and
 * `EquipmentUpgrade` tables (mhfu-extract's `tables/recipes.ts`): four
 * slots of u16 item ID and u16 quantity a recipe.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { DECORATION_ITEM_ID_OFFSET } from "mhfu-extract/src/emit/decorations.js";
import {
  EQUIP_CREATE_ENTRY_SIZE,
  EQUIP_UPGRADE_ENTRY_SIZE,
} from "mhfu-extract/src/tables/offsets.js";
import {
  equipmentCreateLayout,
  equipmentUpgradeLayout,
  type EquipmentCreateTables,
} from "mhfu-extract/src/tables/recipes.js";
import type { NameTable } from "mhfu-extract/src/strings/names.js";
import type { TableAddressResolver } from "mhfu-extract/src/tables/resolver.js";
import { itemName, tableName } from "../names.js";

const CRAFT_SLOTS = 4;

/** One material a recipe needs. */
export interface RecipeSlot {
  /** Which recipe the slot belongs to, e.g. "Create: Rathalos Helm". */
  recipe: string;
  /** EBOOT file offset of the recipe's first material: tells apart recipes with the same name. */
  entry: number;
  /** EBOOT file offset of the material's u16 item ID (its u16 quantity follows). */
  offset: number;
  itemId: number;
  quantity: number;
}

const CREATE_NAME_TABLES: Partial<Record<keyof EquipmentCreateTables, NameTable>> = {
  head: "HeadArmorID",
  chest: "ChestArmorID",
  arm: "ArmArmorID",
  waist: "WaistArmorID",
  leg: "LegArmorID",
  greatSwordLongSword: "WepBMID",
  lanceGunlance: "WepBMID",
  swordAndShieldDualBlades: "WepBMID",
  hammerHuntingHorn: "WepBMID",
  ancientRustBlademaster: "WepBMID",
  lightBowgun: "WepGunID",
  heavyBowgun: "WepGunID",
  bow: "WepGunID",
  ancientRustGunner: "WepGunID",
};

function createName(section: keyof EquipmentCreateTables, equipId: number): string {
  if (section === "decoration") return itemName(equipId + DECORATION_ITEM_ID_OFFSET);
  const table = CREATE_NAME_TABLES[section];
  return (table && tableName(table, equipId)) ?? `${section} ${equipId}`;
}

/**
 * Every material slot in use: crafting recipes and weapon upgrades.
 *
 * Every create entry is included, whatever its `Hide` byte says: the field
 * isn't documented, and on the EU disc starter gear such as Buster Sword
 * has it set. Shuffling an unused entry's materials does no harm.
 */
export function collectRecipeSlots(
  eboot: Buffer,
  resolver: TableAddressResolver | undefined,
): RecipeSlot[] {
  const reader = new BinaryReader(eboot);
  const slots: RecipeSlot[] = [];
  const addMaterials = (recipe: string, materialsAt: number): void => {
    for (let k = 0; k < CRAFT_SLOTS; k++) {
      const offset = materialsAt + k * 4;
      const itemId = reader.u16(offset);
      const quantity = reader.u16(offset + 2);
      if (itemId !== 0 && quantity !== 0) {
        slots.push({ recipe, entry: materialsAt, offset, itemId, quantity });
      }
    }
  };

  const create = equipmentCreateLayout(reader, resolver);
  for (const [section, { offset, count }] of Object.entries(create) as [
    keyof EquipmentCreateTables,
    { offset: number; count: number },
  ][]) {
    for (let i = 0; i < count; i++) {
      const at = offset + i * EQUIP_CREATE_ENTRY_SIZE;
      addMaterials(`Create: ${createName(section, reader.u16(at + 2))}`, at + 4);
    }
  }

  const upgrade = equipmentUpgradeLayout(reader, resolver);
  for (const [section, table] of [
    ["blademaster", "WepBMID"],
    ["gunner", "WepGunID"],
  ] as const) {
    const { offset, count } = upgrade[section];
    for (let i = 1; i < count; i++) {
      const name = tableName(table, i) ?? `${section} ${i}`;
      addMaterials(`Upgrade from: ${name}`, offset + i * EQUIP_UPGRADE_ENTRY_SIZE);
    }
  }
  return slots;
}
