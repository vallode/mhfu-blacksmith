/**
 * The Felyne Kitchen's tables in `game_sub.ovl`: its ingredients, the meals
 * they make, and the odds of a chef's kitchen skill. Read on the EU disc,
 * where the overlay loads at `0x09C19000` and the kitchen's code sits around
 * `0x09C1AD00`-`0x09C1F200`; the addresses below are EU.
 *
 * The meal (`0x09C1D620`, `0x09C1D7C0`):
 *
 * - The number of chefs on shift picks the tier, 1 to 5 (the kitchen keeps
 *   `chefs - 1`, set at `0x09C1CB24`). Each tier has 16 ingredients; their
 *   categories are `CATEGORIES_EU`, 80 bytes in tier order.
 * - The menu shows the tier's 16 in a random order (`0x09C1AD20` shuffles
 *   them each visit) and offers the first few: how many by the level of the
 *   first chef in the order, `MENU_SIZES_EU` (`0x09C1CB60`).
 * - The hunter picks two. Their categories, smaller first, choose one of 28
 *   pairs (the same category twice is a pair too), and `MEALS_EU` gives
 *   each tier's 28 meals: up to two effects `{ u8 stat, s8 value }` and the
 *   taste line the game shows, `u16`.
 * - The meal costs `MEAL_PRICES_EU` (u16 per chef count, taken from the
 *   hunter's money at `0x09C1CEE0`).
 *
 * The skills (`0x09C1DBA0`, then `0x09C1DE50`), for each chef on shift:
 *
 * - The chef's type (save record byte 6) is a row of `CHEF_TYPES_EU`: an
 *   affinity for each category (and an eighth byte the BBQ Service reads).
 *   The meal's affinity is the row's value for the first ingredient's
 *   category plus, when the second's differs, the value for that one.
 * - The chef's skill triggers on `rand() % 10000 < base * multiplier`:
 *   base by affinity (`AFFINITY_CHANCES_EU`, 0-6), multiplier by the chef's
 *   level (`LEVEL_MULTIPLIERS_EU`, levels 1-9).
 * - Then one of the chef's three skills (record bytes 7-9) is picked by a
 *   pattern of three percentages, `SKILL_PATTERNS_EU`. The chef carries
 *   three patterns (bytes 10-12), for levels 1-3, 4-6 and 7 on.
 *
 * Levels come from experience (`LEVEL_XP_EU`: the least for each level;
 * a hired chef gets its level's least, `0x09C1E914`).
 *
 * The other tables sit at fixed distances from the categories in the EU
 * overlay; each is checked by shape when read.
 */
import type { BinaryReader } from "../binary/reader.js";

/** EU file offsets in `game_sub.ovl`. */
export const CATEGORIES_EU = 0xb69d0;
export const MEALS_EU = 0xb6a30;
export const MENU_SIZES_EU = 0xb6a20;
export const CHEF_TYPES_EU = 0xb6418;
export const MEAL_PRICES_EU = 0xb6518;
export const SKILL_PATTERNS_EU = 0xb6528;
export const LEVEL_XP_EU = 0xb6878;
export const AFFINITY_CHANCES_EU = 0xb6fe8;
export const LEVEL_MULTIPLIERS_EU = 0xb6ff8;

export const CATEGORY_COUNT = 7;
export const TIER_COUNT = 5;
export const TIER_SIZE = 16;
/** Category pairs, the same category twice included: 7 * 8 / 2. */
export const PAIR_COUNT = (CATEGORY_COUNT * (CATEGORY_COUNT + 1)) / 2;
export const MEAL_SIZE = 6;
export const LEVEL_COUNT = 9;
export const CHEF_TYPE_COUNT = 32;
export const CHEF_TYPE_SIZE = 8;
export const PATTERN_COUNT = 15;
/** The highest affinity a meal can have with a chef: 3 + 3. */
export const MAX_AFFINITY = 6;
/** The skill roll is out of this. */
export const CHANCE_SCALE = 10000;
/** Taste lines in the kitchen's text. */
export const TASTE_COUNT = 41;
/** Stat bytes of a meal's effects, 1-9 (0 is no effect). */
export const MEAL_STATS = [
  "attack",
  "defense",
  "health",
  "stamina",
  "fire_res",
  "water_res",
  "thunder_res",
  "dragon_res",
  "ice_res",
] as const;
export type MealStat = (typeof MEAL_STATS)[number];

export interface KitchenMeal {
  /** The two categories, smaller first. */
  categories: [number, number];
  effects: { stat: MealStat; value: number }[];
  taste: number;
}

export interface KitchenTables {
  /** File offset of the category table. */
  offset: number;
  /** Each ingredient's category, 16 per tier. */
  categories: number[];
  /** Per tier (chef count - 1), the 28 meals in pair order. */
  meals: KitchenMeal[][];
  /** Per chef count - 1. */
  prices: number[];
  /** Per level - 1: how many ingredients the menu offers. */
  menuSizes: number[];
  /** Per level - 1: the least experience. */
  levelXp: number[];
  /** Per level - 1. */
  levelMultipliers: number[];
  /** Per affinity 0-6. */
  affinityChances: number[];
  /** Per chef type: its affinity for each category. */
  chefTypes: number[][];
  /** Each pattern's chance for the chef's first, second and third skill, in percent. */
  skillPatterns: [number, number, number][];
}

/** The pairs in the game's order: `[a, b]` with `a <= b`, `a` slowest. */
export const PAIRS: readonly [number, number][] = Array.from({ length: CATEGORY_COUNT }, (_, a) =>
  Array.from({ length: CATEGORY_COUNT - a }, (_, i) => [a, a + i] as [number, number]),
).flat();

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const fits = (reader: BinaryReader, at: number, size: number) =>
  at >= 0 && at + size <= reader.length;

/** Every tier's categories rise from 0 to 6 and use six of the seven at least. */
function readCategories(reader: BinaryReader, at: number): number[] | null {
  if (!fits(reader, at, TIER_COUNT * TIER_SIZE)) return null;
  const out: number[] = [];
  for (let t = 0; t < TIER_COUNT; t++) {
    const tier = range(TIER_SIZE).map((i) => reader.u8(at + t * TIER_SIZE + i));
    if (tier[0] !== 0 || tier[TIER_SIZE - 1] !== CATEGORY_COUNT - 1) return null;
    if (tier.some((c, i) => i > 0 && c < tier[i - 1]!)) return null;
    if (new Set(tier).size < CATEGORY_COUNT - 1) return null;
    out.push(...tier);
  }
  return out;
}

function readMeals(reader: BinaryReader, at: number): KitchenMeal[][] | null {
  if (!fits(reader, at, TIER_COUNT * PAIR_COUNT * MEAL_SIZE)) return null;
  const tiers: KitchenMeal[][] = [];
  for (let t = 0; t < TIER_COUNT; t++) {
    const meals: KitchenMeal[] = [];
    for (const [p, pair] of PAIRS.entries()) {
      const row = at + (t * PAIR_COUNT + p) * MEAL_SIZE;
      const effects: KitchenMeal["effects"] = [];
      for (const e of [0, 2]) {
        const stat = reader.u8(row + e);
        const value = reader.s8(row + e + 1);
        if (stat === 0) {
          if (value !== 0) return null;
          continue;
        }
        if (stat > MEAL_STATS.length || value === 0) return null;
        effects.push({ stat: MEAL_STATS[stat - 1]!, value });
      }
      const taste = reader.u16(row + 4);
      if (taste >= TASTE_COUNT) return null;
      meals.push({ categories: [pair[0], pair[1]], effects, taste });
    }
    tiers.push(meals);
  }
  return tiers;
}

const u16s = (reader: BinaryReader, at: number, n: number) =>
  fits(reader, at, n * 2) ? range(n).map((i) => reader.u16(at + i * 2)) : null;
const u8s = (reader: BinaryReader, at: number, n: number) =>
  fits(reader, at, n) ? range(n).map((i) => reader.u8(at + i)) : null;
const rising = (xs: number[] | null, strict = false) =>
  xs !== null && xs.every((x, i) => i === 0 || (strict ? x > xs[i - 1]! : x >= xs[i - 1]!));

function readAt(reader: BinaryReader, offset: number): KitchenTables | null {
  const at = (eu: number) => offset + eu - CATEGORIES_EU;
  const categories = readCategories(reader, offset);
  const meals = categories && readMeals(reader, at(MEALS_EU));
  if (!meals) return null;

  const prices = u16s(reader, at(MEAL_PRICES_EU), TIER_COUNT);
  const menuSizes = u8s(reader, at(MENU_SIZES_EU), LEVEL_COUNT);
  const levelXp = u16s(reader, at(LEVEL_XP_EU), LEVEL_COUNT);
  const levelMultipliers = u16s(reader, at(LEVEL_MULTIPLIERS_EU), LEVEL_COUNT);
  const affinityChances = u16s(reader, at(AFFINITY_CHANCES_EU), MAX_AFFINITY + 1);
  if (!rising(prices) || !rising(menuSizes, true) || !rising(levelXp, true)) return null;
  if (!rising(levelMultipliers, true) || !rising(affinityChances, true)) return null;
  if (menuSizes!.at(-1) !== TIER_SIZE || levelXp![0] !== 0 || affinityChances![0] !== 0)
    return null;
  // The best chance must stay a chance.
  if (affinityChances!.at(-1)! * levelMultipliers!.at(-1)! > CHANCE_SCALE) return null;

  const chefTypes: number[][] = [];
  for (let t = 0; t < CHEF_TYPE_COUNT; t++) {
    const row = u8s(reader, at(CHEF_TYPES_EU) + t * CHEF_TYPE_SIZE, CATEGORY_COUNT);
    if (!row || row.some((a) => a > MAX_AFFINITY / 2) || row.every((a) => a === 0)) return null;
    chefTypes.push(row);
  }

  const skillPatterns: [number, number, number][] = [];
  for (let p = 0; p < PATTERN_COUNT; p++) {
    const row = u8s(reader, at(SKILL_PATTERNS_EU) + p * 3, 3);
    if (!row || row[0]! + row[1]! + row[2]! !== 100) return null;
    skillPatterns.push([row[0]!, row[1]!, row[2]!]);
  }

  return {
    offset,
    categories: categories!,
    meals,
    prices: prices!,
    menuSizes: menuSizes!,
    levelXp: levelXp!,
    levelMultipliers: levelMultipliers!,
    affinityChances: affinityChances!,
    chefTypes,
    skillPatterns,
  };
}

/**
 * The kitchen's tables in `game_sub.ovl` (its reader, file offsets): at the
 * EU offset, or wherever else the categories' shape is found.
 */
export function readKitchenTables(reader: BinaryReader): KitchenTables | null {
  const eu = readAt(reader, CATEGORIES_EU);
  if (eu) return eu;
  for (let at = 0; at + TIER_COUNT * TIER_SIZE <= reader.length; at++) {
    if (at === CATEGORIES_EU || !readCategories(reader, at)) continue;
    const found = readAt(reader, at);
    if (found) return found;
  }
  return null;
}
