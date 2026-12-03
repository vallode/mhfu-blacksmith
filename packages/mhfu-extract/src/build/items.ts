/**
 * `build-data`'s `items` target: writes the disc's items into
 * `data/mhfu/items.json`, pairing by ID: each item's name, rarity, carry limit,
 * price, icon and colour (`emit/items.ts`), and the colour palette next to
 * them. An item the file lacks is added; a renamed one keeps its old name as
 * an alias. Where the disc names nothing (another release's items), the
 * committed name stays. Regions, placeholder flags and the Japanese names
 * stay as committed; placeholders get no stats.
 */
import type { EmittedItem } from "../emit/items.js";

export const ITEM_STAT_FIELDS = ["rarity", "carry", "price", "icon", "color"] as const;
export type ItemStatField = (typeof ITEM_STAT_FIELDS)[number];

interface CommittedItem {
  id: number;
  name: string;
  rarity?: number;
  carry?: number;
  price?: number;
  icon?: number;
  color?: number;
  regions?: string[];
  placeholder?: true;
  aliases?: string[];
  [key: string]: unknown;
}

/** One item the disc renamed (`before` undefined: added). */
export interface ItemNameChange {
  id: number;
  before: string | undefined;
  after: string;
}

/** One stat the disc changed; `before` is undefined where the committed item had none. */
export interface ItemStatChange {
  id: number;
  name: string;
  field: ItemStatField;
  before: number | undefined;
  after: number;
}

export interface ItemsMerge {
  content: { items: CommittedItem[] } & Record<string, unknown>;
  changes: ItemStatChange[];
  names: ItemNameChange[];
  /** Committed, non-placeholder items the disc has no entry for, left as they were. */
  missing: { id: number; name: string }[];
}

/**
 * The committed file with the disc's names and stats; placeholders are left
 * alone. New stats go before `regions`; every other key keeps its place, and
 * items stay in ID order. `colors` is the disc's palette, kept as committed
 * when absent.
 */
export function mergeItems(committed: unknown, disc: EmittedItem[], colors?: string[]): ItemsMerge {
  const doc = committed as ItemsMerge["content"];
  if (!Array.isArray(doc?.items)) throw new Error("data/mhfu/items.json has no items array");
  const byId = new Map(disc.map((item) => [item.id, item]));
  const changes: ItemStatChange[] = [];
  const names: ItemNameChange[] = [];
  const missing: ItemsMerge["missing"] = [];

  const merge = (item: CommittedItem, found: EmittedItem): CommittedItem => {
    const name = found.discName ?? item.name;
    const renamed: CommittedItem = { ...item, name };
    if (name !== item.name) {
      names.push({ id: item.id, before: item.name, after: name });
      renamed.aliases = [...new Set([...(item.aliases ?? []), item.name])].filter(
        (a) => a !== name,
      );
    }
    const stats = {
      rarity: found.rarity,
      carry: found.carry,
      price: found.price,
      icon: found.icon,
      color: found.color,
    };
    for (const field of ITEM_STAT_FIELDS) {
      if (item[field] !== found[field])
        changes.push({ id: item.id, name, field, before: item[field], after: found[field] });
    }
    // `regions` last: spreading `rest` keeps every other key where it was.
    const { regions, ...rest } = renamed;
    const out: CommittedItem = { ...rest, ...stats };
    if (regions) out.regions = regions;
    return out;
  };

  const known = new Set(doc.items.map((item) => item.id));
  const items = doc.items.map((item) => {
    const found = byId.get(item.id);
    if (item.placeholder || !found) {
      if (!item.placeholder) missing.push({ id: item.id, name: item.name });
      return item;
    }
    return merge(item, found);
  });
  for (const found of disc) {
    if (known.has(found.id) || found.discName === undefined) continue;
    names.push({ id: found.id, before: undefined, after: found.discName });
    items.push(merge({ id: found.id, name: found.discName }, found));
  }
  items.sort((a, b) => a.id - b.id);
  const { items: _, ...head } = doc;
  return {
    content: { ...head, ...(colors ? { colors } : {}), items },
    changes,
    names,
    missing,
  };
}
