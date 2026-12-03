/**
 * Maps the Felyne Kitchen's tables (`tables/kitchen.ts`) and text
 * (`strings/kitchen.ts`) onto `data/mhfu/kitchen.json` (schema:
 * `data/schemas/kitchen.schema.json`), in its named view: names inline, as
 * `@mhfu/game-data`'s `hydrate` gives them back.
 */
import type { KitchenTables, MealStat } from "../tables/kitchen.js";
import type { KitchenText } from "../strings/kitchen.js";
import { TIER_SIZE } from "../tables/kitchen.js";

export interface EmittedKitchen {
  categories: { id: number; name: string }[];
  ingredients: { id: number; name: string; chefs: number; category: number }[];
  tiers: {
    chefs: number;
    price: number;
    meals: {
      categories: [number, number];
      effects: { stat: MealStat; value: number }[];
      taste: number;
    }[];
  }[];
  tastes: { id: number; text: string }[];
  levels: { level: number; xp: number; menu_size: number; chance_multiplier: number }[];
  affinity_chances: number[];
  chef_types: { id: number; affinity: number[] }[];
  skill_patterns: { id: number; chances: [number, number, number] }[];
  /** `description`, the article book's paragraph, where it has one. */
  skills: { id: number; name: string; description?: string }[];
  /** By a chef's name byte. */
  chef_names: { id: number; name: string }[];
}

export function emitKitchen(tables: KitchenTables, text: KitchenText): EmittedKitchen {
  return {
    categories: text.categories.map((name, id) => ({ id, name })),
    ingredients: tables.categories.map((category, id) => ({
      id,
      name: text.ingredients[id]!,
      chefs: Math.floor(id / TIER_SIZE) + 1,
      category,
    })),
    tiers: tables.meals.map((meals, t) => ({
      chefs: t + 1,
      price: tables.prices[t]!,
      meals,
    })),
    tastes: text.tastes.map((text, id) => ({ id, text })),
    levels: tables.menuSizes.map((menu_size, i) => ({
      level: i + 1,
      xp: tables.levelXp[i]!,
      menu_size,
      chance_multiplier: tables.levelMultipliers[i]!,
    })),
    affinity_chances: tables.affinityChances,
    chef_types: tables.chefTypes.map((affinity, id) => ({ id, affinity })),
    skill_patterns: tables.skillPatterns.map((chances, id) => ({ id, chances })),
    skills: text.skills.map((name, i) => {
      const description = text.descriptions[i];
      return description ? { id: i + 1, name, description } : { id: i + 1, name };
    }),
    chef_names: text.chefNames.map((name, id) => ({ id, name })),
  };
}
