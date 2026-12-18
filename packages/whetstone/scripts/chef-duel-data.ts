// Writes blob/chef-duel-data.h: the Felyne Kitchen's tables the chef duel
// reads (chef names, ingredients, each chef type's speciality, the meals each
// pair of categories makes), from data/kitchen.json and data/strings/en.json.
//
//   pnpm --filter whetstone exec tsx scripts/chef-duel-data.ts
//
// test/chef-duel.test.ts checks the header matches.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readData, readRawData } from "game-data";

const here = path.dirname(fileURLToPath(import.meta.url));
const data = path.resolve(here, "../../../data");

interface Kitchen {
  ingredients: { id: number; category: number }[];
  chef_types: { id: number; affinity: number[] }[];
  tiers: {
    meals: { categories: [number, number]; effects: { stat: string; value: number }[] }[];
  }[];
}
/** The kitchen's tables, and its English names by ID. */
export const kitchen = readRawData<Kitchen>(data, "kitchen.json");
export const strings = readData<
  Record<"kitchen_ingredient" | "kitchen_chef_name", Record<string, string>>
>(data, "strings/en.json");

const CATEGORIES = 7;
const PAIRS = (CATEGORIES * (CATEGORIES + 1)) / 2;
/** What a pair's meal is to the cook-off, as the header's enum has them. */
const MEALS = ["MEAL_OTHER", "MEAL_STAT", "MEAL_BAD"] as const;

/** A list of strings as one array of NUL-ended strings and each one's offset. */
function stringsTable(name: string, list: string[]) {
  let text = "";
  const offsets: number[] = [];
  for (const s of list) {
    if (!/^[\x20-\x7e]*$/.test(s)) throw new Error(`${name}: not plain ASCII: ${s}`);
    offsets.push(text.length);
    text += `${s}\0`;
  }
  const escaped = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\0/g, "\\0");
  const chunks = escaped.match(/.{1,90}(?:\\0|$)/g) ?? [];
  return [
    `static const char ${name}_text[] =\n${chunks.map((c) => `    "${c}"`).join("\n")};`,
    `static const u16 ${name}[] = {${offsets.join(", ")}};`,
  ].join("\n");
}

const names = Object.entries(strings.kitchen_chef_name)
  .sort((a, b) => Number(a[0]) - Number(b[0]))
  .map(([, n]) => n);
const ingredients = [...kitchen.ingredients].sort((a, b) => a.id - b.id);
const ingredientNames = ingredients.map((i) => strings.kitchen_ingredient[String(i.id)]!);
const types = [...kitchen.chef_types].sort((a, b) => a.id - b.id);

// The meals by tier, in the game's order of category pairs (i <= j).
const pairIndex = (a: number, b: number) => {
  const [i, j] = a <= b ? [a, b] : [b, a];
  return i * CATEGORIES - (i * (i - 1)) / 2 + (j - i);
};
const meals = kitchen.tiers.map((tier) => {
  const row = Array.from({ length: PAIRS }, () => MEALS.indexOf("MEAL_OTHER"));
  for (const { categories, effects } of tier.meals) {
    if (!effects.length) continue;
    const best = effects.reduce((x, y) => (y.value > x.value ? y : x));
    const kind = effects.some(({ value }) => value < 0)
      ? "MEAL_BAD"
      : best.stat === "attack" || best.stat === "defense"
        ? "MEAL_STAT"
        : "MEAL_OTHER";
    row[pairIndex(...categories)] = MEALS.indexOf(kind);
  }
  return row;
});

/** The header's text. */
export function chefDuelHeader() {
  return `/*
 * The Felyne Kitchen's tables for the chef duel (chef-duel.c), written by
 * scripts/chef-duel-data.ts from data/kitchen.json and data/strings/en.json:
 * don't edit. The game's English names; the blob's text is English on every disc.
 */
#ifndef CHEF_DUEL_DATA_H
#define CHEF_DUEL_DATA_H

#define DUEL_CHEF_NAMES ${names.length}
#define DUEL_INGREDIENTS ${ingredients.length}
#define DUEL_CHEF_TYPES ${types.length}
#define DUEL_CATEGORIES ${CATEGORIES}
#define DUEL_TIERS ${meals.length}
#define DUEL_PAIRS ${PAIRS}

/* Chef names by the save's name byte. */
${stringsTable("duel_chef_names", names)}

/* Ingredient names by ID; an ID's tier is the chefs it needs, less one (ID / 16). */
${stringsTable("duel_ingredient_names", ingredientNames)}
static const u8 duel_ingredient_category[] = {${ingredients.map((i) => i.category).join(", ")}};

/* Each chef type's speciality in each category, 0 to 3 (the save's chef record +6). */
static const u8 duel_affinity[DUEL_CHEF_TYPES][DUEL_CATEGORIES] = {
${types.map((t) => `    {${t.affinity.slice(0, CATEGORIES).join(", ")}}`).join(",\n")}};

/*
 * The meal two categories make, by tier (chefs hired, less one) and pair: one with a drawback (a bad
 * pair), one whose best boost is Attack or Defense, or any other, none included.
 */
enum { ${MEALS.join(", ")} };
static const u8 duel_meals[DUEL_TIERS][DUEL_PAIRS] = {
${meals.map((row) => `    {${row.join(", ")}}`).join(",\n")}};

#endif
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(path.join(here, "../blob/chef-duel-data.h"), chefDuelHeader());
  console.log(
    `${names.length} names, ${ingredients.length} ingredients, ${types.length} chef types`,
  );
}
