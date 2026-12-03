/**
 * Reports the earliest quest progress needed for each weapon, armor piece and
 * decoration, and where each material is first had (see src/lib/min-rank.ts),
 * to audit the derivation. Every answer is given on both tracks together and
 * on the Village's and the Guild's alone, with what decides it.
 * Usage: tsx scripts/compute-min-rank.ts [out.json]
 */
import fs from "fs";
import path from "path";
import { loadMinRanks, type Recipes } from "./lib/min-rank-data";
import { SCOPES, tierLabel, type Need, type Scope, type Sourced } from "../src/lib/min-rank";
import { DATA_DIR, GAME, GAME_DATA_DIR } from "../src/lib/paths";
import { readData } from "game-data";

const dataDir = DATA_DIR;
const ranks = loadMinRanks(dataDir);

type Row = Partial<Record<Scope, string>>;

const needText = (n: Need | null): string | undefined => {
  if (!n) return undefined;
  const v = n.via;
  const why = !v ? "" : v.kind === "material" ? ` (${v.name})` : ` (from ${v.name})`;
  return tierLabel(n.tier) + why;
};
const sourceText = (s: Sourced | undefined): string | undefined => {
  if (!s) return undefined;
  const v = s.via;
  const why =
    v.kind === "reward"
      ? `reward, quest ${v.quest}`
      : v.kind === "monster"
        ? `${v.monster}, quest ${v.quest}`
        : v.kind === "gather"
          ? `${v.map}, quest ${v.quest}`
          : v.kind === "combine"
            ? `combine ${v.ingredients.join(" + ")}`
            : v.kind === "trade"
              ? `Veggie Elder for ${v.give}, ${v.map}`
              : v.shop;
  return `${tierLabel(s.tier)} (${why})`;
};
const row = <T>(f: (scope: Scope) => T, text: (t: T) => string | undefined): Row =>
  Object.fromEntries(SCOPES.map((s) => [s, text(f(s))]).filter(([, t]) => t));

const recipes = (dir: string, file: string, field: string) =>
  (readData(dataDir, GAME, dir, file) as Record<string, ({ name: string } & Recipes)[]>)[field];

const weapons: Record<string, Record<string, Row>> = {};
for (const file of fs.readdirSync(path.join(GAME_DATA_DIR, "weapons"))) {
  const type = file.replace(/\.json$/, "");
  weapons[type] = Object.fromEntries(
    recipes("weapons", file, "weapons").map((w) => [
      w.name,
      row((s) => ranks.weapon(type, w.name, s), needText),
    ]),
  );
}

const armor: Record<string, Record<string, Row>> = {};
for (const file of fs.readdirSync(path.join(GAME_DATA_DIR, "armor"))) {
  armor[file.replace(/\.json$/, "")] = Object.fromEntries(
    recipes("armor", file, "armor").map((p) => [p.name, row((s) => ranks.armor(p, s), needText)]),
  );
}

const decorations: Record<string, Row> = Object.fromEntries(
  recipes(".", "decorations.json", "decorations").map((d) => [
    d.name,
    row((s) => ranks.decoration(d, s), needText),
  ]),
);

// Every material any recipe uses, and where it's first had.
const materials: Record<string, Row> = {};
const allRecipes = [
  ...fs
    .readdirSync(path.join(GAME_DATA_DIR, "weapons"))
    .flatMap((f) => recipes("weapons", f, "weapons")),
  ...fs.readdirSync(path.join(GAME_DATA_DIR, "armor")).flatMap((f) => recipes("armor", f, "armor")),
  ...recipes(".", "decorations.json", "decorations"),
];
for (const r of allRecipes)
  for (const m of [
    ...(r.create_mats ?? []),
    ...(r.improve_mats ?? []),
    ...(r.alternative_create_mats ?? []),
  ])
    materials[m.name] ??= row((s) => ranks.item(m.name, s), sourceText);

const summarize = (rows: Row[]) => {
  const counts: Record<string, Record<string, number>> = {};
  for (const scope of SCOPES) {
    const c: Record<string, number> = {};
    for (const r of rows) {
      const k = r[scope]?.replace(/ ★.*/, "") ?? "unreachable";
      c[k] = (c[k] ?? 0) + 1;
    }
    counts[scope] = c;
  }
  return counts;
};
const rowsOf = (g: Record<string, Record<string, Row>>) =>
  Object.values(g).flatMap((x) => Object.values(x));

console.log("sources:", ranks.sourceCount, "items with a known source");
console.log("weapons:", summarize(rowsOf(weapons)));
console.log("armor:", summarize(rowsOf(armor)));
console.log("decorations:", summarize(Object.values(decorations)));
console.log("materials with no source:", ranks.unsourced.size);

const out = process.argv[2];
if (out) {
  fs.writeFileSync(
    out,
    JSON.stringify(
      { weapons, armor, decorations, materials, unsourced: [...ranks.unsourced].sort() },
      null,
      1,
    ),
  );
  console.log("wrote", out);
}
