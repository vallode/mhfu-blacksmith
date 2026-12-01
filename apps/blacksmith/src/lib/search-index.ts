import { slugify } from "./slug";

export const SEARCH_CATEGORIES = [
  "weapon",
  "armor",
  "decoration",
  "monster",
  "quest",
  "item",
  "page",
] as const;

export type SearchCategory = (typeof SEARCH_CATEGORIES)[number];

export interface SearchEntry {
  name: string;
  slug: string;
  url: string;
  category: SearchCategory;
  type: string;
  /** An item's icon colour */
  color?: string;
  rank: string | null;
  rarity: number;
  elements: string;
  skills: string;
  /** `name` in the site's language, added on the client (not in search-data.json). */
  localName?: string;
}

/**
 * Compact on-the-wire shape for `/search-data.json`:
 * - Repeated strings (`type`, `rank`, `color`) are interned into top-level tables.
 * - `url` is derived from `(category, type, rank, slug)`.
 * - `s` (slug) is omitted when it equals `slugify(name)`.
 * - Empty/default fields (`rank: null`, `rarity: 0`, `elements: ""`, `skills: ""`)
 *   are omitted entirely.
 */
export interface CompactSearchEntry {
  /** Name */
  n: string;
  /** Category index in SEARCH_CATEGORIES */
  c: number;
  /** Type index in bundle.t */
  t: number;
  /** Explicit slug, omitted when equal to slugify(n) */
  s?: string;
  /** Rank index in bundle.rk */
  rk?: number;
  /** Color index in bundle.co */
  co?: number;
  /** Rarity (omitted when 0) */
  r?: number;
  /** Elements string (omitted when empty) */
  e?: string;
  /** Skills/keywords string (omitted when empty) */
  k?: string;
}

export interface CompactSearchBundle {
  t: string[];
  rk: string[];
  co: string[];
  items: CompactSearchEntry[];
}

export function searchEntryUrl(
  category: SearchCategory,
  type: string,
  rank: string | null,
  slug: string,
): string {
  switch (category) {
    case "weapon":
      return `/blacksmith/${type}/${slug}/`;
    case "armor":
      return `/armorsmith/${type}/${rank}/${slug}/`;
    case "decoration":
      return `/decorations/${slug}/`;
    case "monster":
      return `/monsters/${type}/${slug}/`;
    case "quest":
      return `/quests/${type}/${slug}/`;
    case "item":
      return `/items/${slug}/`;
    case "page":
      return `/${slug}/`;
  }
}

export function encodeSearchBundle(entries: readonly SearchEntry[]): CompactSearchBundle {
  const types: string[] = [];
  const typeIndex = new Map<string, number>();
  const ranks: string[] = [];
  const rankIndex = new Map<string, number>();
  const colors: string[] = [];
  const colorIndex = new Map<string, number>();

  const intern = (list: string[], map: Map<string, number>, val: string): number => {
    let idx = map.get(val);
    if (idx === undefined) {
      idx = list.length;
      list.push(val);
      map.set(val, idx);
    }
    return idx;
  };

  const items: CompactSearchEntry[] = entries.map((e) => {
    const out: CompactSearchEntry = {
      n: e.name,
      c: SEARCH_CATEGORIES.indexOf(e.category),
      t: intern(types, typeIndex, e.type),
    };
    if (e.slug !== slugify(e.name)) out.s = e.slug;
    if (e.rank !== null) out.rk = intern(ranks, rankIndex, e.rank);
    if (e.color) out.co = intern(colors, colorIndex, e.color);
    if (e.rarity) out.r = e.rarity;
    if (e.elements) out.e = e.elements;
    if (e.skills) out.k = e.skills;
    return out;
  });

  return { t: types, rk: ranks, co: colors, items };
}

export function decodeSearchBundle(raw: CompactSearchBundle | SearchEntry[]): SearchEntry[] {
  // Backwards-compatible with an already-cached uncompacted array.
  if (Array.isArray(raw)) return raw;
  const { t: types, rk: ranks, co: colors, items } = raw;
  return items.map((e) => {
    const category = SEARCH_CATEGORIES[e.c]!;
    const type = types[e.t]!;
    const slug = e.s ?? slugify(e.n);
    const rank = e.rk !== undefined ? (ranks[e.rk] ?? null) : null;
    const entry: SearchEntry = {
      name: e.n,
      slug,
      url: searchEntryUrl(category, type, rank, slug),
      category,
      type,
      rank,
      rarity: e.r ?? 0,
      elements: e.e ?? "",
      skills: e.k ?? "",
    };
    if (e.co !== undefined) entry.color = colors[e.co];
    return entry;
  });
}
