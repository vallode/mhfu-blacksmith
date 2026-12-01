/**
 * The smithy's armor pieces: each slot's `ArmorValues` record (mhfu-extract's
 * `tables/armor.ts`) that an `EquipmentCreate` entry makes, with its rarity
 * and `HunterType` bits (1 male, 2 female, 4 Blademaster, 8 Gunner;
 * mhfu-extract's `emit/armor.ts`).
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { HUNTER_TYPE_BITS } from "mhfu-extract/src/emit/armor.js";
import type { NameTable } from "mhfu-extract/src/strings/names.js";
import {
  ARMOR_SLOT_COUNTS,
  ARMOR_SLOTS,
  armorValuesOffsets,
  type ArmorSlot,
} from "mhfu-extract/src/tables/armor.js";
import { ARMOR_ENTRY_SIZE, EQUIP_CREATE_ENTRY_SIZE } from "mhfu-extract/src/tables/offsets.js";
import { equipmentCreateLayout } from "mhfu-extract/src/tables/recipes.js";
import type { TableAddressResolver } from "mhfu-extract/src/tables/resolver.js";
import { tableName } from "../names.js";

export const HUNTER_TYPE_AT = 4;
export const RARITY_AT = 5;

export const SLOT_NAMES: Record<ArmorSlot, { table: NameTable; label: string }> = {
  head: { table: "HeadArmorID", label: "Head" },
  chest: { table: "ChestArmorID", label: "Chest" },
  arm: { table: "ArmArmorID", label: "Arms" },
  waist: { table: "WaistArmorID", label: "Waist" },
  leg: { table: "LegArmorID", label: "Legs" },
};

/** True if a piece has at least one sex bit and one hunter type bit. */
export function wearable(bits: number): boolean {
  const { male, female, blademaster, gunner } = HUNTER_TYPE_BITS;
  return (bits & (male | female)) !== 0 && (bits & (blademaster | gunner)) !== 0;
}

/** Who a piece is for: Blademaster only, Gunner only, or both. */
export type HunterClass = "blade" | "gun" | "both";

export function hunterClass(bits: number): HunterClass | null {
  if (!wearable(bits)) return null;
  const blade = (bits & HUNTER_TYPE_BITS.blademaster) !== 0;
  const gun = (bits & HUNTER_TYPE_BITS.gunner) !== 0;
  return blade && gun ? "both" : blade ? "blade" : "gun";
}

/** A piece the smithy makes. */
export interface ArmorPiece {
  slot: ArmorSlot;
  index: number;
  /** File offset of the `ArmorValue`. */
  at: number;
  /** Raw rarity (shown as rarity + 1). */
  rarity: number;
  /** `HunterType` bits. */
  bits: number;
  hunter: HunterClass;
}

/**
 * Every piece a create entry makes, by slot and index: not piece 0, IDs
 * past the slot's array or pieces with no sex or hunter type bit.
 */
export function readArmorPieces(
  eboot: Buffer,
  resolver: TableAddressResolver | undefined,
): ArmorPiece[] {
  const reader = new BinaryReader(eboot);
  const create = equipmentCreateLayout(reader, resolver);
  const values = armorValuesOffsets(reader, resolver);
  const pieces: ArmorPiece[] = [];
  for (const slot of ARMOR_SLOTS) {
    const { offset, count } = create[slot];
    const made = new Set<number>();
    for (let i = 0; i < count; i++) made.add(reader.u16(offset + i * EQUIP_CREATE_ENTRY_SIZE + 2));
    for (const index of [...made].sort((a, b) => a - b)) {
      if (index <= 0 || index >= ARMOR_SLOT_COUNTS[slot]) continue;
      const at = values[slot] + index * ARMOR_ENTRY_SIZE;
      const bits = reader.u8(at + HUNTER_TYPE_AT);
      const hunter = hunterClass(bits);
      if (!hunter) continue;
      pieces.push({ slot, index, at, rarity: reader.u8(at + RARITY_AT), bits, hunter });
    }
  }
  return pieces;
}

/** A piece's name, or its slot and index when it has none. */
export function pieceName(piece: { slot: ArmorSlot; index: number }): string {
  const { table, label } = SLOT_NAMES[piece.slot];
  return tableName(table, piece.index) ?? `${label} ${piece.index}`;
}
