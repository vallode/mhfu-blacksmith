/**
 * The weapons' records (`WepBMValues` / `WepGunValues`, mhfu-extract's
 * `tables/weapons.ts`): attack, affinity, element or status, slots and
 * rarity, with each record's offset so they can be rewritten in place.
 * The dual-element weapons keep their elements in `WepDualAttr`.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import type { NameTable } from "mhfu-extract/src/strings/names.js";
import {
  TABLE_COUNTS,
  WEAPON_BM_ENTRY_SIZE,
  WEAPON_GUN_ENTRY_SIZE,
  resolveTableOffset,
} from "mhfu-extract/src/tables/offsets.js";
import type { TableAddressResolver } from "mhfu-extract/src/tables/resolver.js";
import { readDualAttributeWeapons } from "mhfu-extract/src/tables/dual-attributes.js";
import {
  CLASS_MODIFIER_KEYS,
  ELEMENT_NAMES,
  STATUS_NAMES,
  readModelToWeaponType,
  readWeaponClassModifiers,
  type WeaponTypeName,
} from "mhfu-extract/src/tables/weapons.js";
import { tableName } from "../names.js";

/** A stat field in a weapon record: its offset in the record and how it's stored. */
export interface Field {
  at: number;
  size: "u8" | "s8" | "u16";
}

interface Layout {
  family: "Blademaster" | "Gunner";
  table: "weaponsBlademaster" | "weaponsGunner";
  names: NameTable;
  size: number;
  count: number;
  attack: Field;
  /** Element type (u8) and value. */
  element: { type: number; value: Field };
  /** Status type (u8) and value, Blademaster only. */
  status: { type: number; value: Field } | null;
  /** Offset of `SharpnessAmount` (u8), Blademaster only. */
  sharpnessAmount: number | null;
  /** Offset of the decoration slots (u8). */
  slots: number;
}

export const AFFINITY: Field = { at: 13, size: "s8" };

const LAYOUTS: Layout[] = [
  {
    family: "Blademaster",
    table: "weaponsBlademaster",
    names: "WepBMID",
    size: WEAPON_BM_ENTRY_SIZE,
    count: TABLE_COUNTS.weaponsBlademaster,
    attack: { at: 10, size: "u16" },
    element: { type: 14, value: { at: 15, size: "u8" } },
    status: { type: 16, value: { at: 17, size: "u8" } },
    sharpnessAmount: 9,
    slots: 18,
  },
  {
    family: "Gunner",
    table: "weaponsGunner",
    names: "WepGunID",
    size: WEAPON_GUN_ENTRY_SIZE,
    count: TABLE_COUNTS.weaponsGunner,
    attack: { at: 8, size: "u16" },
    element: { type: 17, value: { at: 18, size: "u8" } },
    status: null,
    sharpnessAmount: null,
    slots: 12,
  },
];

/** Whether a weapon's extra damage is an element or a status. */
export type AttributeKind = "element" | "status";

/** One weapon's stats, as stored. */
export interface WeaponStats {
  family: Layout["family"];
  index: number;
  name: string;
  type: WeaponTypeName;
  /** Raw rarity (shown as rarity + 1). */
  rarity: number;
  /** EBOOT offset of the record. */
  offset: number;
  attackField: Field;
  attack: number;
  affinity: number;
  /** Blademaster sharpness amount, for the shown affinity; null for Gunner weapons. */
  sharpnessAmount: number | null;
  /** The element or status the record has, if any: which field and its value. */
  element: {
    kind: AttributeKind;
    type: number;
    name: string;
    field: Field;
    value: number;
  } | null;
  /**
   * Offsets of the element and status type bytes (each followed by its
   * value) when the weapon can gain or change one; null when it can't (a
   * bowgun, a dual-element weapon, or one with both).
   */
  attributes: { element: number; status: number | null } | null;
  slotsAt: number;
  slots: number;
  classMod: number;
}

/** A field's value in the record at `at`. */
function read(reader: BinaryReader, at: number, field: Field): number {
  if (field.size === "u16") return reader.u16(at + field.at);
  return field.size === "s8" ? reader.s8(at + field.at) : reader.u8(at + field.at);
}

/** Every named weapon of a known type with an attack, in table order (Blademaster, then Gunner). */
export function collectWeaponStats(
  eboot: Buffer,
  resolver: TableAddressResolver | undefined,
): WeaponStats[] {
  const reader = new BinaryReader(eboot);
  const modelType = readModelToWeaponType(reader, resolver);
  const classMods = readWeaponClassModifiers(reader, resolver);
  // Their elements are in WepDualAttr; all-zero entries are padding.
  const dual = new Set(
    readDualAttributeWeapons(reader, resolver)
      .filter((d) => d.attributes.some((a) => a.flag !== 0))
      .map((d) => d.weaponId),
  );
  const out: WeaponStats[] = [];
  for (const layout of LAYOUTS) {
    const base = resolveTableOffset(layout.table, reader, resolver);
    for (let index = 1; index < layout.count; index++) {
      const name = tableName(layout.names, index);
      const offset = base + index * layout.size;
      const type = modelType[reader.u16(offset)] ?? null;
      // Records with no attack aren't real weapons (unused entries).
      if (!name || !type || read(reader, offset, layout.attack) === 0) continue;
      const elementType = reader.u8(offset + layout.element.type);
      const statusType = layout.status ? reader.u8(offset + layout.status.type) : 0;
      let element: WeaponStats["element"] = null;
      const isDual = layout.family === "Blademaster" && dual.has(index);
      if (isDual) {
        // Left alone: the game reads this weapon's elements from WepDualAttr.
      } else if (ELEMENT_NAMES[elementType]) {
        const field = layout.element.value;
        element = {
          kind: "element",
          type: elementType,
          name: ELEMENT_NAMES[elementType],
          field,
          value: read(reader, offset, field),
        };
      } else if (layout.status && STATUS_NAMES[statusType]) {
        const field = layout.status.value;
        element = {
          kind: "status",
          type: statusType,
          name: STATUS_NAMES[statusType],
          field,
          value: read(reader, offset, field),
        };
      }
      // Only a record whose bytes are empty or known, and not both set, is
      // rewritten: an unknown type may mean something to the game.
      const canTake =
        !isDual &&
        (layout.status !== null || type === "bow") &&
        (elementType === 0 || ELEMENT_NAMES[elementType] !== undefined) &&
        (statusType === 0 || STATUS_NAMES[statusType] !== undefined) &&
        !(elementType !== 0 && statusType !== 0);
      out.push({
        family: layout.family,
        index,
        name,
        type,
        rarity: reader.u8(offset + 2),
        offset,
        attackField: layout.attack,
        attack: read(reader, offset, layout.attack),
        affinity: read(reader, offset, AFFINITY),
        sharpnessAmount:
          layout.sharpnessAmount === null ? null : reader.u8(offset + layout.sharpnessAmount),
        element,
        attributes: canTake
          ? { element: layout.element.type, status: layout.status?.type ?? null }
          : null,
        slotsAt: layout.slots,
        slots: reader.u8(offset + layout.slots),
        classMod: classMods[CLASS_MODIFIER_KEYS[type]],
      });
    }
  }
  return out;
}
