import assert from "node:assert/strict";
import { test } from "node:test";
import { readData } from "game-data";
import {
  bestMeals,
  chefChance,
  chefSkillOdds,
  encodeKitchen,
  mealFor,
  patternSlot,
  triggerChance,
  type KitchenFile,
} from "../src/lib/kitchen";
import { DATA_DIR, GAME } from "../src/lib/paths";
import type { KitchenChef } from "../src/lib/save-store";

const kitchen = encodeKitchen(readData<KitchenFile>(DATA_DIR, GAME, "kitchen.json"));

// Gideon's first chef (test/fixtures/MHP2NDG.BIN): type 3 likes Bran (+3).
const chef: KitchenChef = {
  name: 189,
  level: 9,
  type: 3,
  skills: [13, 43, 22],
  patterns: [11, 12, 13],
};

test("the bundle has every tier's 16 ingredients, with their ids", () => {
  assert.equal(kitchen.ingredients.length, 5);
  for (const tier of kitchen.ingredients) assert.equal(tier.length, 16);
  assert.equal(kitchen.ingredients[1]![0]!.id, 16);
  assert.equal(kitchen.chefNames.length, 192);
  assert.equal(kitchen.skillDescriptions.length, 50);
});

test("five chefs' Milk and Drink meal gives Health +50 and Stamina +50", () => {
  const meal = mealFor(kitchen, 5, 6, 5)!;
  assert.deepEqual(meal.categories, [5, 6]);
  assert.deepEqual(
    meal.effects.map((e) => [e.stat, e.value]),
    [
      ["health", 50],
      ["stamina", 50],
    ],
  );
});

test("a chef's chance: the meal's affinity sets the base, the level multiplies it", () => {
  // Bran + Bran counts once: affinity 3 (18 in 10000 × 200).
  assert.equal(chefChance(kitchen, chef, 3, 3), triggerChance(kitchen, 3, 9));
  assert.equal(triggerChance(kitchen, 3, 9), 36);
  // Nothing the chef likes never triggers.
  assert.equal(chefChance(kitchen, chef, 0, 1), 0);
  assert.deepEqual(bestMeals(kitchen, chef), {
    pairs: [
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
      [3, 4],
      [3, 5],
      [3, 6],
    ],
    affinity: 3,
  });
});

test("a chef's skill odds follow its pattern for its level band", () => {
  assert.deepEqual([1, 3, 4, 6, 7, 9].map(patternSlot), [0, 0, 1, 1, 2, 2]);
  // Level 9 uses pattern 13: 30/30/40.
  assert.deepEqual(chefSkillOdds(kitchen, chef), [
    { skill: 13, chance: 30 },
    { skill: 43, chance: 30 },
    { skill: 22, chance: 40 },
  ]);
  // Empty skill slots drop out.
  assert.deepEqual(
    chefSkillOdds(kitchen, { ...chef, skills: [0, 43, 0] }).map((s) => s.skill),
    [43],
  );
});
