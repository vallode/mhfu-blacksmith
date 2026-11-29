/**
 * The Felyne Kitchen, from data/kitchen.json (read from the disc by
 * mhfu-extract, `tables/kitchen.ts` says how the game uses each table):
 *
 * - The chefs on shift (1-5) set the menu: 16 ingredients each, of which the
 *   kitchen offers a shuffled few, more as the first chef in the order
 *   levels up (`menu_size`).
 * - A meal is two ingredients. Their categories, as a pair, give its
 *   effects and taste line for that number of chefs.
 * - Each chef on shift may then trigger a kitchen skill: the meal's affinity
 *   with the chef's type (0-6) sets the base chance, the chef's level
 *   multiplies it, out of 10000.
 *
 * - A chef that triggers picks one of its three skills, with odds from the
 *   pattern its record holds for its level (1-3, 4-6, 7-9).
 *
 * The bundle (public/data/kitchen.json) is the file in its named view, less
 * what the page doesn't show. Text is English; the page translates it by id
 * (`GameText.kitchen`).
 */
import type { KitchenChef } from "@/lib/save-store";

export type MealStat =
  | "attack"
  | "defense"
  | "health"
  | "stamina"
  | "fire_res"
  | "water_res"
  | "thunder_res"
  | "dragon_res"
  | "ice_res";

export interface MealEffect {
  stat: MealStat;
  value: number;
}

export interface Meal {
  /** The two categories, smaller first. */
  categories: [number, number];
  effects: MealEffect[];
  taste: number;
}

/** data/kitchen.json as `readData` gives it. */
export interface KitchenFile {
  categories: { id: number; name: string }[];
  ingredients: { id: number; name: string; chefs: number; category: number }[];
  tiers: { chefs: number; price: number; meals: Meal[] }[];
  tastes: { id: number; text: string }[];
  levels: { level: number; xp: number; menu_size: number; chance_multiplier: number }[];
  affinity_chances: number[];
  chef_types: { id: number; affinity: number[] }[];
  skill_patterns: { id: number; chances: [number, number, number] }[];
  skills: { id: number; name: string; description?: string }[];
  chef_names: { id: number; name: string }[];
}

export interface KitchenBundle {
  /** English names, by category id. */
  categories: string[];
  /** By tier (chefs - 1): each ingredient's id, English name and category, in the game's order. */
  ingredients: { id: number; name: string; category: number }[][];
  tiers: { chefs: number; price: number; meals: Meal[] }[];
  /** English, by a meal's taste. */
  tastes: string[];
  levels: { level: number; xp: number; menuSize: number; multiplier: number }[];
  affinityChances: number[];
  /** English names, by skill number (index 0 is unused). */
  skills: string[];
  /** The article book's English paragraph, by skill number; null where there is none. */
  skillDescriptions: (string | null)[];
  /** English, by a chef's name byte. */
  chefNames: string[];
  /** By chef type: its affinity (0-3) for each category. */
  chefTypes: number[][];
  /** By pattern: the odds, in percent, of picking each of a chef's three skills. */
  skillPatterns: number[][];
}

/** Each category's icon (Meat, Vegetable, Fish, Bran, Fruit, Milk, Drink), as an item's. */
export const CATEGORY_ICONS: readonly { type: string; color: string }[] = [
  { type: "meat", color: "red" },
  { type: "herb", color: "green" },
  { type: "fish", color: "blue" },
  { type: "seed", color: "yellow" },
  { type: "seed", color: "orange" },
  { type: "fluid", color: "white" },
  { type: "fluid", color: "orange" },
];

/** The trigger roll is out of this. */
export const CHANCE_SCALE = 10000;

/** The bundle the page reads, from the file. */
export function encodeKitchen(file: KitchenFile): KitchenBundle {
  const byId = <T extends { id: number }, V>(list: T[], f: (x: T) => V): V[] => {
    const out: V[] = [];
    for (const x of list) out[x.id] = f(x);
    return out;
  };
  return {
    categories: byId(file.categories, (c) => c.name),
    ingredients: file.tiers.map((tier) =>
      file.ingredients
        .filter((i) => i.chefs === tier.chefs)
        .map((i) => ({ id: i.id, name: i.name, category: i.category })),
    ),
    tiers: file.tiers,
    tastes: byId(file.tastes, (t) => t.text),
    levels: file.levels.map((l) => ({
      level: l.level,
      xp: l.xp,
      menuSize: l.menu_size,
      multiplier: l.chance_multiplier,
    })),
    affinityChances: file.affinity_chances,
    skills: ["", ...file.skills.map((s) => s.name)],
    skillDescriptions: [null, ...file.skills.map((s) => s.description ?? null)],
    chefNames: byId(file.chef_names, (c) => c.name),
    // The rows' eighth byte is the chef's BBQ, which the page doesn't show.
    chefTypes: file.chef_types.map((t) => t.affinity.slice(0, file.categories.length)),
    skillPatterns: file.skill_patterns.map((p) => p.chances),
  };
}

/** The meal two categories make with this many chefs, in either order. */
export function mealFor(bundle: KitchenBundle, chefs: number, a: number, b: number): Meal | null {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  return (
    bundle.tiers[chefs - 1]?.meals.find((m) => m.categories[0] === lo && m.categories[1] === hi) ??
    null
  );
}

/** A meal is bad when it lowers anything. */
export const isBadMeal = (meal: Meal) => meal.effects.some((e) => e.value < 0);

/**
 * A meal's affinity with a chef type: the type's affinity for the first
 * category, plus its affinity for the second when that's another category.
 */
export function mealAffinity(affinity: readonly number[], a: number, b: number): number {
  return (affinity[a] ?? 0) + (a === b ? 0 : (affinity[b] ?? 0));
}

/** The chance, in percent, that a chef at `level` triggers a skill on a meal of `affinity`. */
export function triggerChance(bundle: KitchenBundle, affinity: number, level: number): number {
  const base = bundle.affinityChances[affinity] ?? 0;
  const multiplier = bundle.levels[level - 1]?.multiplier ?? 0;
  return (base * multiplier * 100) / CHANCE_SCALE;
}

/** A chef's affinity with the meal of categories `a` and `b`, 0-6. */
export const chefAffinity = (bundle: KitchenBundle, chef: KitchenChef, a: number, b: number) =>
  mealAffinity(bundle.chefTypes[chef.type] ?? [], a, b);

/** The chance, in percent, that `chef` triggers a skill on the meal of categories `a` and `b`. */
export const chefChance = (bundle: KitchenBundle, chef: KitchenChef, a: number, b: number) =>
  triggerChance(bundle, chefAffinity(bundle, chef, a, b), chef.level);

/** Which of a chef's three patterns its level uses: levels 1-3, 4-6, then 7-9. */
export const patternSlot = (level: number) => (level <= 3 ? 0 : level <= 6 ? 1 : 2);

/**
 * The odds, in percent, that a chef picks each of its skills when it
 * triggers, at its level. Empty skill slots (0) are left out, so these can
 * add up to less than 100: the rest of the time it picks nothing.
 */
export function chefSkillOdds(
  bundle: KitchenBundle,
  chef: KitchenChef,
): { skill: number; chance: number }[] {
  const pattern = bundle.skillPatterns[chef.patterns[patternSlot(chef.level)] ?? -1] ?? [];
  return chef.skills
    .map((skill, i) => ({ skill, chance: pattern[i] ?? 0 }))
    .filter((s) => s.skill > 0 && s.chance > 0);
}

/** The meals (category pairs, smaller first) that suit a chef best, and their affinity. */
export function bestMeals(
  bundle: KitchenBundle,
  chef: KitchenChef,
): { pairs: [number, number][]; affinity: number } {
  const count = bundle.categories.length;
  let best = 0;
  let pairs: [number, number][] = [];
  for (let a = 0; a < count; a++)
    for (let b = a; b < count; b++) {
      const affinity = chefAffinity(bundle, chef, a, b);
      if (affinity > best) [best, pairs] = [affinity, [[a, b]]];
      else if (affinity === best && best > 0) pairs.push([a, b]);
    }
  return { pairs, affinity: best };
}
