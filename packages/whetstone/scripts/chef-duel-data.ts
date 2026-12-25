// Writes blob/chef-duel-data.h: the Felyne Kitchen's tables the chef duel
// reads (chef names, ingredients, each chef type's speciality, the meals each
// pair of categories makes), from data/kitchen.json and data/strings/en.json;
// and the parts a win can find in the dish (each large monster's rarest, by
// rank), from data/monsters/ and the tables that say what's gathered, sold or
// combined.
//
//   pnpm --filter whetstone exec tsx scripts/chef-duel-data.ts
//
// test/chef-duel.test.ts checks the header matches.
import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readData, readRawData } from "game-data";
import { ACCOUNT_ITEMS } from "../src/game/item-table.js";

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

// ---- What's this? The parts a win finds in the dish ----

interface Drop {
  item: number;
  chance: string | number;
}
interface Monster {
  id: number;
  small?: boolean;
  drops?: Record<string, Record<string, Drop[]>>;
}
const files = (dir: string) =>
  readdirSync(path.join(data, dir))
    .filter((f) => f.endsWith(".json"))
    .sort();
/** The large monsters, by emID. */
const large = files("monsters")
  .flatMap((f) => readRawData<{ monsters: Monster[] }>(data, "monsters", f).monsters)
  .filter((m) => !m.small)
  .sort((a, b) => a.id - b.id);

/** Every item ID anywhere under `o` as `{ item: n }`. */
function itemsIn(o: unknown, into = new Set<number>()): Set<number> {
  if (Array.isArray(o)) for (const v of o) itemsIn(v, into);
  else if (o && typeof o === "object") {
    const { item } = o as { item?: unknown };
    if (typeof item === "number") into.add(item);
    for (const v of Object.values(o)) itemsIn(v, into);
  }
  return into;
}
/** Items a hunter comes by without the monster: gathered, sold or combined. */
const common = new Set([
  ...itemsIn(readRawData(data, "gathering.json")),
  ...itemsIn(readRawData(data, "shops.json")),
  ...readRawData<{ combinations: { result: number }[] }>(
    data,
    "combinations.json",
  ).combinations.map((c) => c.result),
]);

/** Never found: Account Items (brains, livers, dung) are the Guild's, turned in for Pokke Points. */
const account = new Set(ACCOUNT_ITEMS);

const FIND_RANKS = 3; /* low, high, G */
const FIND_PICKS = 4;
/** The most species a part is shared by and still a monster's own. */
const OWN_SPECIES = 4;
/**
 * A drop table's rank, from its heading: low, high, G, or VILLAGE for the Village's 1-2★ ("1-2 star";
 * "1-2 star guild" and "1-2 star rank" are low rank's); -1 for none of them.
 */
const VILLAGE = FIND_RANKS;
const HEADINGS: Record<string, number> = {
  "low rank": 0,
  "1-2 star guild": 0,
  "1-2 star rank": 0,
  "high rank": 1,
  "g rank": 2,
  "1-2 star": VILLAGE,
};
const rankOf = (heading: string) =>
  HEADINGS[
    heading
      .toLowerCase()
      .replace(/(\w)-(\w)/g, "$1 $2")
      .replace("1 2", "1-2")
  ] ?? -1;
const percent = (c: string | number) => (typeof c === "number" ? c : Number.parseFloat(c));
/** How many large species drop each item, at any rank. */
const species = new Map<number, Set<number>>();
for (const m of large)
  for (const tables of Object.values(m.drops ?? {}))
    for (const list of Object.values(tables))
      for (const { item } of list) species.set(item, (species.get(item) ?? new Set()).add(m.id));

/**
 * A monster's parts a win can find, by rank: its own (OWN_SPECIES), not common nor an
 * Account Item, each at its best chance in the rank's tables; the FIND_PICKS rarest, rarest first.
 * A rank with none borrows the nearest one's (high, then G, for low; G, then low, for high; high,
 * then low, for G).
 */
function findsOf(m: Monster): number[][] {
  const best = Array.from({ length: FIND_RANKS + 1 }, () => new Map<number, number>());
  for (const [heading, tables] of Object.entries(m.drops ?? {})) {
    const into = best[rankOf(heading)];
    if (!into) continue;
    for (const list of Object.values(tables))
      for (const { item, chance } of list) {
        if (common.has(item) || account.has(item)) continue;
        if ((species.get(item)?.size ?? 0) > OWN_SPECIES) continue;
        into.set(item, Math.max(into.get(item) ?? 0, percent(chance)));
      }
  }
  if (!best[0]!.size) best[0] = best[VILLAGE]!;
  const picks = best.slice(0, FIND_RANKS).map((parts) => {
    const sorted = [...parts].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    return sorted.slice(0, FIND_PICKS).map(([item]) => item);
  });
  const nearest = [
    [1, 2],
    [2, 0],
    [1, 0],
  ];
  return picks.map((p, rank) =>
    p.length ? p : (nearest[rank]!.map((r) => picks[r]!).find((q) => q.length) ?? []),
  );
}
const finds = large
  .map((m) => ({ em: m.id, parts: findsOf(m) }))
  .filter(({ parts }) => parts.some((p) => p.length));

/** Each distinct list of parts once (the first none, for monsters without any), and where. */
const rows: string[] = [Array(FIND_PICKS).fill(0).join(", ")];
const rowOf = (parts: number[]) => {
  const row = Array.from({ length: FIND_PICKS }, (_, k) => parts[k] ?? 0).join(", ");
  if (!rows.includes(row)) rows.push(row);
  return rows.indexOf(row);
};
const findRows = finds.map((f) => f.parts.map(rowOf));

/** The header's text. */
export function chefDuelHeader() {
  return `/*
 * The Felyne Kitchen's tables for the chef duel (chef-duel.c), written by
 * scripts/chef-duel-data.ts from data/kitchen.json, data/strings/en.json and
 * data/monsters/: don't edit. The game's English names; the blob's text is English on every disc.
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

/*
 * What's this? The parts a win can find in the dish: each large monster's own (dropped by at most
 * ${OWN_SPECIES} species, never gathered, sold or combined, nor an Account Item), its ${FIND_PICKS} rarest,
 * rarest first, by rank (low, high, G; a rank without any has the nearest one's), 0 after the last.
 * Each list once, in duel_find_rows (the first empty), and each monster's by rank as its place there.
 */
#define DUEL_FIND_MONSTERS ${finds.length}
#define DUEL_FIND_RANKS ${FIND_RANKS}
#define DUEL_FIND_PICKS ${FIND_PICKS}
static const u8 duel_find_monsters[DUEL_FIND_MONSTERS] = {${finds.map((f) => f.em).join(", ")}};
static const u16 duel_find_rows[${rows.length}][DUEL_FIND_PICKS] = {
${rows.map((r) => `    {${r}}`).join(",\n")}};
static const u8 duel_finds[DUEL_FIND_MONSTERS][DUEL_FIND_RANKS] = {
${findRows.map((r) => `    {${r.join(", ")}}`).join(",\n")}};

#endif
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(path.join(here, "../blob/chef-duel-data.h"), chefDuelHeader());
  console.log(
    `${names.length} names, ${ingredients.length} ingredients, ${types.length} chef types, ${finds.length} monsters' finds, ${rows.length} lists of parts`,
  );
}
