/**
 * Loads the game data and answers "what is the earliest quest progress at which
 * this item can be had, or this weapon / armor piece made?" (see
 * src/lib/min-rank.ts for the rules). Shared by scripts/generate-data.ts and
 * scripts/compute-min-rank.ts.
 */
import fs from "fs";
import path from "path";
import { buildItemNameIndex, normalizeItemName, type ItemRecord } from "../../src/lib/items";
import {
  earliestSources,
  needEither,
  recipeNeed,
  SCOPES,
  weaponKey,
  weaponNeeds,
  type CombinationLike,
  type GatherLayoutLike,
  type MonsterLike,
  type Need,
  type QuestLike,
  type RecipeLike,
  type Scope,
  type ShopLike,
  type Sourced,
  type VeggieElderLike,
  type WeaponLike,
  type World,
} from "../../src/lib/min-rank";
import { gameDataDir, readData } from "game-data";
import { GAME } from "../../src/lib/paths";

export type Recipes = Partial<
  Record<"create_mats" | "improve_mats" | "alternative_create_mats", RecipeLike[] | null>
>;

export interface MinRanks {
  /** What a weapon needs, by type (file name in data/mhfu/weapons) and name. */
  weapon(type: string, name: string, scope?: Scope): Need | null;
  /** What an armor piece needs, from its create recipes. */
  armor(piece: Recipes, scope?: Scope): Need | null;
  /** What a decoration needs, from its create recipes. */
  decoration(deco: Recipes, scope?: Scope): Need | null;
  /** Where an item is first had, by name. */
  item(name: string, scope?: Scope): Sourced | undefined;
  /** Where every item with a source is first had, by item ID. */
  items(scope?: Scope): ReadonlyMap<number, Sourced>;
  /** Materials nothing gives on both tracks together; they gate nothing. */
  unsourced: ReadonlySet<string>;
  /** Number of items with a known source on both tracks together. */
  sourceCount: number;
}

export function loadMinRanks(dataDir: string): MinRanks {
  const readJson = <T>(...p: string[]): T => readData(dataDir, GAME, ...p);
  const list = (dir: string) => fs.readdirSync(path.join(gameDataDir(dataDir, GAME), dir));

  const { index } = buildItemNameIndex(readJson<{ items: ItemRecord[] }>("items.json").items);
  const key = (name: string): string | undefined => {
    const id = index.get(normalizeItemName(name));
    return id === undefined ? undefined : String(id);
  };

  const world: World = {
    quests: list("quests").flatMap((f) => readJson<{ quests: QuestLike[] }>("quests", f).quests),
    monsters: list("monsters").flatMap(
      (f) => readJson<{ monsters: MonsterLike[] }>("monsters", f).monsters,
    ),
    gathering: readJson<{ layouts: GatherLayoutLike[] }>("gathering.json").layouts,
    combinations: readJson<{ combinations: CombinationLike[] }>("combinations.json").combinations,
    veggieElders: readJson<{ elders: VeggieElderLike[] }>("veggie-trades.json").elders,
    // The Peddler's lists are pools of stock drawn at random, not stages of
    // the game (mhfu-extract `shops/shops.ts`), so their first isn't the start.
    shops: readJson<{ shops: ShopLike[] }>("shops.json").shops.filter((s) => s.name !== "Peddler"),
  };
  const weaponList = list("weapons").flatMap((file) =>
    readJson<{ weapons: (WeaponLike & Recipes)[] }>("weapons", file).weapons.map((w) => ({
      ...w,
      type: file.replace(/\.json$/, ""),
    })),
  );

  const unsourced = new Set<string>();
  const everywhere = earliestSources(world, key, "any");
  const solved = new Map(
    SCOPES.map((scope) => {
      const sources = scope === "any" ? everywhere : earliestSources(world, key, scope);
      // Only the combined ladder reports unsourced materials: one track alone
      // lacks the other's on purpose, and the Event Quests only add to it.
      const options =
        scope === "any" ? { unsourced } : scope === "dlc" ? {} : { elsewhere: everywhere };
      const weapons = weaponNeeds(weaponList, sources, key, options);
      // Armor and decorations: the earlier of their create recipes.
      const created = (item: Recipes): Need | null => {
        const main = recipeNeed(item.create_mats, sources, key, options);
        if (!item.alternative_create_mats?.length) return main;
        const alt = recipeNeed(item.alternative_create_mats, sources, key, options);
        return needEither(main, alt);
      };
      return [scope, { sources, weapons, created }] as const;
    }),
  );
  const at = (scope: Scope = "any") => solved.get(scope)!;
  const byId = new Map<Scope, Map<number, Sourced>>();

  return {
    weapon: (type, name, scope) => at(scope).weapons.get(weaponKey(type, name)) ?? null,
    armor: (piece, scope) => at(scope).created(piece),
    decoration: (deco, scope) => at(scope).created(deco),
    item: (name, scope) => {
      const k = key(name);
      return k === undefined ? undefined : at(scope).sources.get(k);
    },
    items: (scope = "any") => {
      let items = byId.get(scope);
      if (!items) {
        items = new Map([...at(scope).sources].map(([k, s]) => [Number(k), s] as const));
        byId.set(scope, items);
      }
      return items;
    },
    unsourced,
    sourceCount: at().sources.size,
  };
}
