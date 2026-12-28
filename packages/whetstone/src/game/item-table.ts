/**
 * The item table (`itemTable`, `ITEM_ENTRY_SIZE` bytes a record): each item's
 * buy price, rarity and carry limit, as the shops and the item pouch read them.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import {
  ITEM_ENTRY_SIZE,
  TABLE_COUNTS,
  resolveTableOffset,
} from "mhfu-extract/src/tables/offsets.js";
import type { TableAddressResolver } from "mhfu-extract/src/tables/resolver.js";
import type { GameData } from "./load.js";
import { itemName } from "../names.js";

/** Where the item table is, and which of a record's fields is its price. */
export interface ItemTable {
  /** File offset of item 0's record in the EBOOT. */
  base: number;
  /** Items with a record (regular items and decorations). */
  count: number;
  /** Offset of the u32 buy price within a record. */
  priceField: number;
}

/** General store prices on the EU disc, from the game's own shop screen. */
export const KNOWN_PRICES: readonly [number, number][] = [
  [163, 20], // Herb
  [7, 66], // Potion
  [11, 60], // Antidote
  [153, 80], // Whetstone
  [21, 300], // Cool Drink
  [22, 250], // Hot Drink
  [144, 60], // Old Pickaxe
  [145, 160], // Iron Pickaxe
];
/** Carry limits known from the game. */
export const KNOWN_STACKS: readonly [number, number][] = [
  [7, 10], // Potion
  [153, 20], // Whetstone
];
/** Offset of the u8 carry limit within a record. */
export const STACK_FIELD = 3;
/**
 * The record's u8 of flags at +4 (`iconDeco` in `mhfu-extract`'s
 * `tables/items.ts`), and its bit for an Account Item: an item the Guild
 * takes for Pokke Points, whose description ends "(Account Item)". On the
 * EU disc the bit is set on exactly those 36 items (Mountain Herbs, Royal
 * Rhino, Dragon Treasure, the eggs and ores carried in quests) and no other.
 */
export const FLAGS_FIELD = 4;
export const ACCOUNT_ITEM_BIT = 0x2;
/** The items whose description ends "(Account Item)": the same IDs on every disc. */
export const ACCOUNT_ITEMS: readonly number[] = [
  173, 175, 176, 192, 197, 212, 213, 214, 241, 242, 261, 262, 303, 304, 305, 306, 307, 308, 309,
  310, 311, 312, 313, 314, 315, 316, 317, 318, 876, 877, 878, 879, 880, 881, 882, 883,
];

/**
 * Finds the item table and its buy-price field: the one u32 field that
 * holds every known general store price. Throws when none does, or when the
 * carry limits don't match, rather than editing the wrong bytes.
 */
export function locateItemTable(
  eboot: Buffer,
  resolver: TableAddressResolver | undefined,
): ItemTable {
  const reader = new BinaryReader(eboot);
  const base = resolveTableOffset("itemTable", reader, resolver);
  const count = TABLE_COUNTS.regularItems + TABLE_COUNTS.decorations;
  const record = (id: number) => base + id * ITEM_ENTRY_SIZE;
  const fields: number[] = [];
  for (let field = 0; field + 4 <= ITEM_ENTRY_SIZE; field += 2) {
    if (KNOWN_PRICES.every(([id, price]) => reader.u32(record(id) + field) === price)) {
      fields.push(field);
    }
  }
  if (fields.length !== 1) {
    const potion = reader.bytes(record(7), ITEM_ENTRY_SIZE).toString("hex");
    throw new Error(
      `Couldn't confirm the item table's price field (${fields.length} candidates; Potion's record is ${potion}). Prices and carry limits can't be randomized on this disc yet.`,
    );
  }
  for (const [id, stack] of KNOWN_STACKS) {
    const found = reader.u8(record(id) + STACK_FIELD);
    if (found !== stack) {
      throw new Error(
        `The item table's carry limit for ${itemName(id)} reads ${found}, expected ${stack}. Prices and carry limits can't be randomized on this disc yet.`,
      );
    }
  }
  return { base, count, priceField: fields[0]! };
}

/** The item table, or null on a disc where `locateItemTable` can't confirm it. */
export function findItemTable(game: GameData): ItemTable | null {
  try {
    return locateItemTable(game.eboot, game.resolver);
  } catch {
    return null;
  }
}
