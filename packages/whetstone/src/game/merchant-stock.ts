/**
 * Which equipment the weapon merchant gains (`smithy.merchantGear`), and what
 * each piece waits for: worked out from the disc's recipes and monster drops,
 * so a randomizer's changes to either carry over.
 */
import type { Band } from "./tiers.js";

/**
 * The tier each large monster's parts open at, by emID. Low Rank's tiers are
 * `GATES` 1 to 4, about two village stars after the first hunt. A large
 * monster not listed keeps what's made from its parts off sale.
 */
export const MONSTER_TIERS: ReadonlyMap<number, number> = new Map([
  // Bulldrome and the drome leaders.
  ...[68, 27, 28, 31, 77].map((em) => [em, 1] as const),
  // Yian Kut-Ku, Cephadrome, Congalala.
  ...[6, 38, 8, 52].map((em) => [em, 2] as const),
  // Khezu, Gypceros, Plesioth, Daimyo Hermitaur.
  ...[15, 20, 39, 21, 46, 48].map((em) => [em, 3] as const),
  // Blangonga, Monoblos, Shogun Ceanataur, Basarios, Red Khezu.
  ...[51, 26, 44, 67, 22, 45].map((em) => [em, 4] as const),
]);

/** The large monsters, by emID: those whose parts decide a piece's tier. */
export const LARGE_MONSTERS: ReadonlySet<number> = new Set([
  1, 2, 6, 7, 8, 11, 14, 15, 17, 20, 21, 22, 26, 27, 28, 31, 33, 36, 37, 38, 39, 40, 41, 42, 43, 44,
  45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 58, 59, 60, 64, 65, 67, 68, 71, 75, 76, 77, 78, 79,
  80, 81, 82, 83, 84, 85, 86, 87, 88, 89,
]);

/**
 * The rarities sold, as shown, and the earliest gate of each: a rarity's
 * upgrades made of ore and bone alone still wait. The rarity gives the rank.
 */
const RARITY_GATES: ReadonlyMap<number, { rank: "low" | "high"; gate: number }> = new Map([
  [1, { rank: "low", gate: 0 }],
  [2, { rank: "low", gate: 0 }],
  [3, { rank: "low", gate: 2 }],
  [4, { rank: "low", gate: 3 }],
  [6, { rank: "high", gate: 5 }],
  [7, { rank: "high", gate: 5 }],
  [8, { rank: "high", gate: 6 }],
]);

/** A material only large monsters give, this rarely at best (in %), keeps a piece off sale. */
const RARE_CHANCE = 3;

/**
 * The gates, in the blob's order (`blob/merchant-gear.c`): Low Rank's tiers 0
 * (no large monster's parts) to 4, then High Rank's two.
 */
export const GATES = 7;
const HIGH_GATE = 5;
/** The first of Low Rank's tiers whose High Rank pieces wait for High Rank's second gate. */
const HIGH_LATE_TIER = 3;

export interface Drop {
  emId: number;
  band: Band;
  itemId: number;
  chance: number;
}

export interface Gear {
  /** The store's category: armor 0-4 by slot, 5 Blademaster, 6 Gunner. */
  category: number;
  id: number;
  /** As shown. */
  rarity: number;
  /** The ways to make it: each the items it takes, from scratch (upgrades included). */
  routes: readonly (readonly number[])[];
}

export interface StockEntry {
  category: number;
  id: number;
  gate: number;
}

/** What each rank's quests give at their gathering points. */
export type Gathered = Readonly<Record<"low" | "high", ReadonlySet<number>>>;

/**
 * The tier a material needs at a rank: 0 when the rank's (or Low Rank's)
 * gathering points give it, whoever drops it too, or no large monster does; the
 * easiest dropper's otherwise, and null when it can't be had: only monsters
 * kept off sale or only higher ranks drop it, or all give it too rarely.
 */
export function materialTier(
  item: number,
  drops: readonly Drop[],
  gathered: Gathered,
  rank: "low" | "high",
): number | null {
  if (drops.length === 0 || gathered.low.has(item) || gathered[rank].has(item)) return 0;
  const now = drops.filter((d) => d.band === "low" || d.band === rank);
  if (now.length === 0) return null;
  // Small monsters' parts are as good as gathered.
  if (now.some((d) => !LARGE_MONSTERS.has(d.emId))) return 0;
  const tiers = now.flatMap((d) => {
    const tier = MONSTER_TIERS.get(d.emId);
    return tier === undefined || d.chance <= RARE_CHANCE ? [] : [tier];
  });
  return tiers.length === 0 ? null : Math.min(...tiers);
}

/**
 * What the merchant gains: each piece of a rank's rarities that has a route
 * all of whose materials can be had, none of them `special` (tickets, coins),
 * at the gate of its hardest material. In `gear`'s order, by gate.
 */
export function merchantStock(
  gear: readonly Gear[],
  drops: readonly Drop[],
  gathered: Gathered,
  special: (itemId: number) => boolean,
): StockEntry[] {
  const byItem = new Map<number, Drop[]>();
  for (const drop of drops) {
    const list = byItem.get(drop.itemId);
    if (list) list.push(drop);
    else byItem.set(drop.itemId, [drop]);
  }
  const out: StockEntry[] = [];
  for (const piece of gear) {
    const sold = RARITY_GATES.get(piece.rarity);
    if (!sold) continue;
    const { rank } = sold;
    let best: number | null = null;
    for (const route of piece.routes) {
      let tier: number | null = 0;
      for (const item of route) {
        const needs: number | null = special(item)
          ? null
          : materialTier(item, byItem.get(item) ?? [], gathered, rank);
        tier = needs === null || tier === null ? null : Math.max(tier, needs);
      }
      if (tier !== null && (best === null || tier < best)) best = tier;
    }
    if (best === null) continue;
    const earliest = rank === "low" ? best : HIGH_GATE + (best >= HIGH_LATE_TIER ? 1 : 0);
    const gate = Math.max(sold.gate, earliest);
    out.push({ category: piece.category, id: piece.id, gate });
  }
  return out.sort((a, b) => a.gate - b.gate);
}
