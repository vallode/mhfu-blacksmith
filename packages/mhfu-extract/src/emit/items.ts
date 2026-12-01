/**
 * Maps the item table (`tables/items.ts`) onto the stats in
 * `data/mhfu/items.json` (schema: `data/schemas/item.schema.json`): each item's
 * rarity, carry limit, price, icon shape and tint, by ItemID. Names are the
 * disc's where its message file is read (`strings/skill-item-names.ts`, EU),
 * otherwise the built-in ones (`strings/names.ts`); `build-data` pairs
 * entries by ID and takes only disc names (`discName`).
 */
import type { BinaryReader } from "../binary/reader.js";
import { getNameResolver } from "../strings/names.js";
import { readItemTable } from "../tables/items.js";
import type { TableAddressResolver } from "../tables/resolver.js";
import type { MessageTable } from "../strings/messages.js";
import { discName } from "../strings/skill-item-names.js";
import { displayRarity } from "./common.js";

export interface EmittedItem {
  id: number;
  name: string;
  /** The disc's name, absent where it wasn't read or the disc names nothing. */
  discName?: string;
  rarity: number;
  carry: number;
  price: number;
  /** Icon shape: which `item-<icon>.png` the `item-icons` command wrote. */
  icon: number;
  /** Index into the palette `items.json` carries as `colors`. */
  color: number;
}

/** `items` under their disc names; `names` is message file 19's item table. */
export function withDiscItemNames(
  items: readonly EmittedItem[],
  names: MessageTable,
): EmittedItem[] {
  return items.map((item) => {
    const name = discName(names, item.id);
    if (name === null) return item;
    const { id, name: _, ...stats } = item;
    return { id, name, discName: name, ...stats };
  });
}

/** Every named item (ID 0, "None", has no name), in ID order. */
export function emitItems(reader: BinaryReader, resolver?: TableAddressResolver): EmittedItem[] {
  const names = getNameResolver();
  const out: EmittedItem[] = [];
  for (const entry of readItemTable(reader, resolver)) {
    const name = names.resolve("ItemID", entry.index);
    if (!name) continue;
    out.push({
      id: entry.index,
      name,
      rarity: displayRarity(entry.rarity),
      carry: entry.stackLimit,
      price: entry.price,
      icon: entry.iconId,
      color: entry.color,
    });
  }
  return out;
}
