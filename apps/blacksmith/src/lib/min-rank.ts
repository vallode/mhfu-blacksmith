/**
 * Earliest quest progress at which items and gear can be had, derived from the
 * game data rather than hand-entered rank data.
 *
 * Every item gets the earliest point it can come from, with how:
 *
 * - a quest's reward table;
 * - a carve, break or capture of a large or small monster, at the first quest
 *   that has the monster at that rank: the quest's own, even where an Urgent
 *   Quest counts as the next rank's first star. Deliveries and gathering
 *   tours only count where no hunt or slaying quest at that rank has it: the
 *   monsters in them are in the way, not the job (Village ★1 "Sinking
 *   Feeling"'s Tigrex);
 * - a gathering, mining, bug or fishing point, at the first quest whose map
 *   layout has it (`data/gathering.json` ties each layout to its quests);
 * - a combination, once every ingredient is had;
 * - a Veggie Elder trade, once his map and the item he takes are reached;
 * - a shop's first stock, from the start. Later stock stages aren't tied to
 *   progress yet, so items only they sell stay unsourced.
 *
 * A recipe needs the *latest* of its materials, and a weapon upgraded from a
 * tree parent also needs the parent. A weapon with several routes (create,
 * upgrade, alternative create) is available at the earliest. Each answer keeps
 * what decided it: the material or parent that comes last. Materials nothing
 * gives (tickets, coins, farm-only bugs) gate nothing, but the answer lists
 * them (`also`), and a route without any wins over one with them: Buster
 * Sword+ is an upgrade from Low Rank ★1, not a download ticket's recipe.
 *
 * There are two tracks, the Village's quests and the Guild's, and gear can be
 * worked out on either alone (`Scope`) or on both together ("any"), where
 * village and guild quests share one ladder (rank, then stars) and a guild
 * quest that requires a village quest comes no earlier than it. Training
 * School quests count once open (`TRAINING_UNLOCKS`). Downloaded Event
 * Quests count only in "dlc", which is "any" with them added at their Guild
 * rank and stars. An Urgent Quest counts as the star after its own (it
 * unlocks it). Challenge and Treasure quests give nothing here. Materials
 * nothing above gives are also reported as `unsourced`, so the output can be
 * audited.
 */

import { G_RANK_STAR_OFFSET, isHiddenQuest, questType } from "./quests";

export const GUILD_RANKS = ["low-rank", "high-rank", "g-rank"] as const;
export type GuildRank = (typeof GUILD_RANKS)[number];

/** A point on the ladder. Ordered by rank, then stars. */
export interface Tier {
  rank: GuildRank;
  stars: number;
}

/** A tier, or null when no route exists. */
export type Progress = Tier | null;

/** Which quests count: one hub's alone, both on one ladder, or both and the Event Quests. */
export type Track = "village" | "guild";
export type Scope = Track | "any" | "dlc";
export const SCOPES: readonly Scope[] = ["any", "village", "guild", "dlc"];

export interface QuestLike {
  id: number;
  hub: string;
  rank: string | null;
  stars: number;
  map?: string | null;
  /** An Urgent Quest, which unlocks the next star level: it counts as the star after its own. */
  urgent?: boolean;
  /** The quest's goal text, which tells hunts from deliveries and tours. */
  goal?: string | null;
  /** Quest that must be cleared before this one appears. */
  requires?: number | null;
  large_monsters: { monster: string }[];
  small_monsters?: { monster: string }[];
  reward_tables: { items: { item: string }[] }[];
}

export interface MonsterLike {
  name: string;
  /** Drop tables by rank heading ("low rank", "high-rank", "1-2 star", ...). */
  drops?: Record<string, Record<string, { name: string }[]>>;
}

/** A gathering layout: one map's points in the quests listed. */
export interface GatherLayoutLike {
  map: string;
  quests: number[];
  areas: { nodes: { items: { item: string }[] }[] }[];
}

export interface CombinationLike {
  result: { name: string };
  ingredients: { name: string }[];
}

export interface VeggieElderLike {
  maps: string[];
  trades: { give: string; common: string; rare: string }[];
}

export interface ShopLike {
  name: string;
  items: { item: string; stages: number[] }[];
}

/** Everything items come from. Only quests and monsters are required. */
export interface World {
  quests: QuestLike[];
  monsters: MonsterLike[];
  gathering?: GatherLayoutLike[];
  combinations?: CombinationLike[];
  veggieElders?: VeggieElderLike[];
  shops?: ShopLike[];
}

/** How an item is first had. Quests are by ID; items, monsters and maps by name. */
export type ItemSource =
  | { kind: "reward"; quest: number }
  | { kind: "monster"; monster: string; quest: number }
  | { kind: "gather"; map: string; quest: number }
  | { kind: "combine"; ingredients: string[] }
  | { kind: "trade"; give: string; map: string }
  | { kind: "shop"; shop: string };

/** An item's earliest point and how it's had there. */
export interface Sourced {
  tier: Tier;
  via: ItemSource;
}

export interface RecipeLike {
  name: string;
}

export interface WeaponLike {
  name: string;
  improve_from?: string | string[] | null;
  create_mats?: RecipeLike[] | null;
  improve_mats?: RecipeLike[] | null;
  alternative_create_mats?: RecipeLike[] | null;
}

/** What decides when gear can be made: its last material, or the weapon it's upgraded from. */
export type Bottleneck =
  { kind: "material"; name: string } | { kind: "upgrade"; type: string; name: string } | null;

/** The earliest point gear can be made, and what decides it. */
export interface Need {
  tier: Tier;
  via: Bottleneck;
  /** Materials it also takes that nothing gives, so they don't gate it (Pokke Ticket). */
  also?: string[];
}

/** Gear needing both: the later point decides, and it takes what either also takes. */
function needBoth(a: Need | null, b: Need | null): Need | null {
  const out = later(a, b);
  if (!out || !a || !b) return out;
  const also = [...new Set([...(a.also ?? []), ...(b.also ?? [])])];
  return also.length ? { ...out, also } : { tier: out.tier, via: out.via };
}

/** Gear made either way: a route that takes nothing unsourced, then the earlier. */
export function needEither(a: Need | null, b: Need | null): Need | null {
  if (!a || !b) return a ?? b;
  const aClean = !a.also?.length;
  if (aClean !== !b.also?.length) return aClean ? a : b;
  return earlier(a, b);
}

/** Where a recipe's materials can and can't come from. */
export interface RecipeOptions {
  /** Collects the materials nothing gives. */
  unsourced?: Set<string>;
  /**
   * On one track, every item's sources on both: a material only the other
   * track gives makes the recipe no route here, rather than one nothing gives.
   */
  elsewhere?: ReadonlyMap<string, Sourced>;
}

export type ItemKey = (name: string) => string | undefined;

export function compareTiers(a: Tier, b: Tier): number {
  return GUILD_RANKS.indexOf(a.rank) - GUILD_RANKS.indexOf(b.rank) || a.stars - b.stars;
}

/**
 * The guild stars each rank's quests span, from the quest data. The ranks
 * overlap at their ends: ★6 has both low and high rank quests, ★9 both high and
 * G-rank.
 */
const STAR_SPANS: Record<GuildRank, [number, number]> = {
  "low-rank": [1, 6],
  "high-rank": [6, 9],
  "g-rank": [9, 11],
};

/** Every tier a hunter can be at, earliest first: what a rank selector offers. */
export const STAGES: readonly Tier[] = GUILD_RANKS.flatMap((rank) => {
  const [first, last] = STAR_SPANS[rank];
  return Array.from({ length: last - first + 1 }, (_, i) => ({ rank, stars: first + i }));
});

const RANK_NAMES: Record<GuildRank, string> = {
  "low-rank": "Low Rank",
  "high-rank": "High Rank",
  "g-rank": "G-Rank",
};

export const rankName = (rank: GuildRank): string => RANK_NAMES[rank];

/** The stars the game shows for a tier: G Rank's ★9-★11 are the game's G★1-G★3. */
export const tierStars = (t: Tier): number =>
  t.rank === "g-rank" ? t.stars - G_RANK_STAR_OFFSET : t.stars;

/**
 * "High Rank ★7", in English (scripts, tests). Pages show the translated
 * form, `t.equipment.tierLabel(tier)`.
 */
export const tierLabel = (t: Tier): string => `${RANK_NAMES[t.rank]} ★${tierStars(t)}`;

/** Is this one of the offered stages? Guards values read back from storage. */
export function isStage(value: unknown): value is Tier {
  const t = value as Partial<Tier> | null;
  return !!t && STAGES.some((s) => s.rank === t.rank && s.stars === t.stars);
}

/**
 * Can a hunter who has reached `progress` make gear needing `needs`? No
 * progress (null) means no filter: everything is available. Gear with no known
 * route (undefined: Training School gear) is out of reach at any progress.
 */
export function isAvailable(needs: Tier | undefined, progress: Tier | null): boolean {
  if (!progress) return true;
  if (!needs) return false;
  return compareTiers(needs, progress) <= 0;
}

/**
 * Nothing is needed: the starting point. A new hunter starts with the
 * Village's 1★ quests, so it's the same point as those.
 */
export const START: Tier = { rank: "low-rank", stars: 1 };

/** Everything must be done: the latest point, null if either is unreachable. */
export function both(a: Progress, b: Progress): Progress {
  if (!a || !b) return null;
  return compareTiers(a, b) >= 0 ? a : b;
}

/** Either will do: the earliest point. */
export function either(a: Progress, b: Progress): Progress {
  if (!a) return b;
  if (!b) return a;
  return compareTiers(a, b) <= 0 ? a : b;
}

/** `both` for anything with a tier: the later one, which decides; the first on a tie. */
function later<T extends { tier: Tier }>(a: T | null, b: T | null): T | null {
  if (!a || !b) return null;
  return compareTiers(b.tier, a.tier) > 0 ? b : a;
}

/** `either` for anything with a tier: the earlier one; the first on a tie. */
function earlier<T extends { tier: Tier }>(a: T | null, b: T | null): T | null {
  if (!a) return b;
  if (!b) return a;
  return compareTiers(b.tier, a.tier) < 0 ? b : a;
}

/**
 * A quest's place on the ladder, if it counts in `scope`: village and guild
 * quests at their own rank and stars (a village quest without a rank counts as
 * low rank). Other hubs, and the quests the site hides, don't gate.
 */
function questTier(q: QuestLike, scope: Scope): Tier | null {
  if (isHiddenQuest(q.id)) return null;
  if (q.hub === "event" && scope === "dlc") return ranked(q);
  if (q.hub !== "village" && q.hub !== "guild") return null;
  if ((scope === "village" || scope === "guild") && q.hub !== scope) return null;
  const tier =
    q.hub === "village" ? (ranked(q) ?? { rank: "low-rank", stars: q.stars }) : ranked(q);
  return tier && q.urgent ? nextStar(tier) : tier;
}

/** The star after this one, or the next rank's first star when this rank's quests end there. */
function nextStar(t: Tier): Tier {
  const stars = t.stars + 1;
  if (stars <= STAR_SPANS[t.rank][1]) return { rank: t.rank, stars };
  const next = GUILD_RANKS[GUILD_RANKS.indexOf(t.rank) + 1];
  return next ? { rank: next, stars: STAR_SPANS[next][0] } : t;
}

/** A quest at its own rank and stars, if it has a rank. */
function ranked(q: QuestLike): Tier | null {
  return GUILD_RANKS.includes(q.rank as GuildRank)
    ? { rank: q.rank as GuildRank, stars: q.stars }
    : null;
}

/**
 * A quest's tier, but no earlier than the quest it requires: Guild ★2
 * "Attack of the Rathian" only appears after Village ★3 "Shadow in the Snow".
 * On one track, a quest that requires one from the other can't be reached.
 */
function gatedQuestTier(
  q: QuestLike,
  byId: ReadonlyMap<number, QuestLike>,
  scope: Scope,
  seen: Set<QuestLike> = new Set(),
): Tier | null {
  const tier = questTier(q, scope);
  const prereq = q.requires == null ? undefined : byId.get(q.requires);
  if (!tier || !prereq || seen.has(prereq)) return tier;
  seen.add(q);
  return both(tier, gatedQuestTier(prereq, byId, scope, seen));
}

/** "low rank", "high-rank", "g rank" -> the rank. "1-2 star..." is the first low-rank stars. */
export function dropRank(heading: string): GuildRank | null {
  const h = heading.toLowerCase().replace(/-/g, " ");
  if (h.startsWith("low rank") || /^\d+ \d+ star/.test(h) || h.startsWith("1 2 star"))
    return "low-rank";
  if (h.startsWith("high rank")) return "high-rank";
  if (h.startsWith("g rank")) return "g-rank";
  return null;
}

/** Hunting the training quest's own monster: at any rank or one, on either hub or one. */
type TrainingHunt = { hunt: GuildRank | "any"; hub?: Track };
/** Something a Training School quest needs before it opens. */
type TrainingNeed = TrainingHunt | { quest: number };

const HUNT: TrainingNeed = { hunt: "any" };
const G_HUNT: TrainingNeed = { hunt: "g-rank" };

/**
 * What opens each Training School quest that gives anything, from the
 * Monster Hunter Wiki's unlock guide (monsterhunter.wikidot.com/unlock-guide),
 * not the disc. Subjugation Training opens on hunting its monster (at G Rank
 * for the G Rank ones); the Special ones also need two earlier ones. Group
 * Training: Cephadrome is hunted in the Guild Hall, Rathian ten times (counted
 * here from the first), and Shogun Ceanataur needs Guild ★7 "The Shogun's
 * Encampment". Quests left out (unknown) give nothing here.
 */
export const TRAINING_UNLOCKS: Readonly<Record<number, readonly TrainingNeed[]>> = {
  21001: [HUNT], // Yian Kut-Ku
  21002: [HUNT], // Congalala
  21003: [HUNT], // Khezu
  21004: [HUNT], // Daimyo Hermitaur
  21005: [HUNT], // Blangonga
  21006: [HUNT], // Yian Garuga
  21007: [HUNT], // Tigrex
  21008: [HUNT], // Diablos
  21009: [HUNT], // Gravios
  21010: [HUNT], // Kirin
  21011: [HUNT, { quest: 21001 }, { quest: 21002 }], // Cephadrome
  21012: [HUNT, { quest: 21003 }, { quest: 21004 }], // Plesioth
  21013: [HUNT, { quest: 21005 }, { quest: 21006 }], // Shogun Ceanataur
  21014: [HUNT, { quest: 21007 }, { quest: 21008 }], // Rathalos
  21015: [HUNT, { quest: 21009 }, { quest: 21010 }], // Rajang
  21016: [G_HUNT], // Hypnocatrice
  21017: [G_HUNT], // Emerald Congalala
  21018: [G_HUNT], // Plum D.Hermitaur
  21019: [G_HUNT], // Nargacuga
  21020: [G_HUNT], // Copper Blangonga
  21021: [G_HUNT], // Lavasioth
  21022: [G_HUNT], // Terra S.Ceanataur
  21023: [G_HUNT], // Furious Rajang
  22002: [{ hunt: "any", hub: "guild" }], // Cephadrome Exercises
  22003: [HUNT], // Rathian Exercises
  22005: [{ quest: 2117 }], // Shogun Ceanataur Exercises
};

/** The first stock of a shop: the lowest stage any of its items is sold in. */
function firstStage(shop: ShopLike): number {
  return Math.min(...shop.items.flatMap((i) => i.stages));
}

/**
 * Earliest point and source per item key, counting the quests in `scope`.
 * Combinations and trades are repeated until nothing gets earlier, since
 * their inputs can come from each other.
 */
export function earliestSources(
  world: World,
  key: ItemKey,
  scope: Scope = "any",
): Map<string, Sourced> {
  const out = new Map<string, Sourced>();
  const add = (name: string, tier: Tier, via: ItemSource): boolean => {
    const k = key(name);
    if (k === undefined) return false;
    const was = out.get(k) ?? null;
    const now = earlier(was, { tier, via })!;
    if (now === was) return false;
    out.set(k, now);
    return true;
  };

  const byId = new Map<number, QuestLike>(world.quests.map((q) => [q.id, q]));
  const tierOf = new Map<number, Tier>();
  for (const q of world.quests) {
    const tier = gatedQuestTier(q, byId, scope);
    if (tier) tierOf.set(q.id, tier);
  }
  // Quests earliest first, so ties keep the lowest quest ID.
  const ordered = [...tierOf].sort(([a, ta], [b, tb]) => compareTiers(ta, tb) || a - b);

  // Rewards, and the first quest each monster appears in, per rank: first
  // among hunts and slayings, then among the rest.
  const hunted = new Map<string, { tier: Tier; quest: number }>();
  const met = new Map<string, { tier: Tier; quest: number }>();
  const mapReached = new Map<string, Tier>();
  for (const [id, tier] of ordered) {
    const q = byId.get(id)!;
    for (const table of q.reward_tables)
      for (const { item } of table.items) add(item, tier, { kind: "reward", quest: id });
    const seen = questType(q.hub, q.goal ?? null) === "gathering" ? met : hunted;
    // Its monsters are at the quest's own rank: an Urgent Quest that counts as
    // the next rank's first star (Village ★6's Rathalos) still has them at its own.
    const rank = ranked(q)?.rank ?? "low-rank";
    for (const { monster } of [...q.large_monsters, ...(q.small_monsters ?? [])]) {
      const k = `${monster}|${rank}`;
      if (!seen.has(k)) seen.set(k, { tier, quest: id });
    }
    if (q.map && !mapReached.has(q.map)) mapReached.set(q.map, tier);
  }

  for (const m of world.monsters)
    for (const [heading, tables] of Object.entries(m.drops ?? {})) {
      const rank = dropRank(heading);
      const k = `${m.name}|${rank}`;
      const seen = rank && (hunted.get(k) ?? met.get(k));
      if (!seen) continue;
      for (const drops of Object.values(tables))
        for (const d of drops)
          add(d.name, seen.tier, { kind: "monster", monster: m.name, quest: seen.quest });
    }

  // The Training School's quests, once open (`TRAINING_UNLOCKS`).
  const firstHunt = (monster: string, need: TrainingHunt): Tier | null => {
    for (const [id, tier] of ordered) {
      const q = byId.get(id)!;
      // The quest's own rank, as for drops: not an Urgent Quest's next star.
      if (need.hunt !== "any" && (ranked(q)?.rank ?? "low-rank") !== need.hunt) continue;
      if (need.hub && q.hub !== need.hub) continue;
      if (questType(q.hub, q.goal ?? null) === "gathering") continue;
      if (q.large_monsters.some((m) => m.monster === monster)) return tier;
    }
    return null;
  };
  const trainingTier = new Map<number, Progress>();
  const opens = (id: number, seen = new Set<number>()): Progress => {
    if (tierOf.has(id)) return tierOf.get(id)!;
    if (trainingTier.has(id)) return trainingTier.get(id)!;
    const q = byId.get(id);
    const needs = TRAINING_UNLOCKS[id];
    if (!q || !needs || seen.has(id)) return null;
    seen.add(id);
    let tier: Progress = START;
    for (const need of needs) {
      const monster = q.large_monsters[0]?.monster;
      const at =
        "quest" in need ? opens(need.quest, seen) : monster ? firstHunt(monster, need) : null;
      tier = both(tier, at);
    }
    trainingTier.set(id, tier);
    return tier;
  };
  for (const id of Object.keys(TRAINING_UNLOCKS)
    .map(Number)
    .sort((a, b) => a - b)) {
    const tier = opens(id);
    const q = byId.get(id);
    if (!tier || !q) continue;
    for (const table of q.reward_tables)
      for (const { item } of table.items) add(item, tier, { kind: "reward", quest: id });
  }

  for (const layout of world.gathering ?? []) {
    const first = layout.quests
      .filter((id) => tierOf.has(id))
      .sort((a, b) => compareTiers(tierOf.get(a)!, tierOf.get(b)!) || a - b)[0];
    if (first === undefined) continue;
    const tier = tierOf.get(first)!;
    for (const area of layout.areas)
      for (const node of area.nodes)
        for (const { item } of node.items)
          add(item, tier, { kind: "gather", map: layout.map, quest: first });
  }

  for (const shop of world.shops ?? []) {
    const stage = firstStage(shop);
    for (const { item, stages } of shop.items)
      if (stages.includes(stage)) add(item, START, { kind: "shop", shop: shop.name });
  }

  const tierOfItem = (name: string): Tier | null => {
    const k = key(name);
    return (k !== undefined && out.get(k)?.tier) || null;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const c of world.combinations ?? []) {
      let tier: Progress = START;
      for (const i of c.ingredients) tier = both(tier, tierOfItem(i.name));
      const via: ItemSource = { kind: "combine", ingredients: c.ingredients.map((i) => i.name) };
      if (tier && add(c.result.name, tier, via)) changed = true;
    }
    for (const elder of world.veggieElders ?? []) {
      const map = elder.maps.find((m) => mapReached.has(m));
      if (map === undefined) continue;
      for (const t of elder.trades) {
        const tier = both(mapReached.get(map)!, tierOfItem(t.give));
        if (!tier) continue;
        const via: ItemSource = { kind: "trade", give: t.give, map };
        if (add(t.common, tier, via)) changed = true;
        if (add(t.rare, tier, via)) changed = true;
      }
    }
  }
  return out;
}

/**
 * What a recipe needs: its last material, null if a material only the other
 * track gives. Materials nothing gives are listed in `also`; a recipe of
 * nothing but those (Training School coins and tickets) has no known route,
 * null, rather than being had from the start. An upgrade's recipe (`upgrade`)
 * is the exception: the weapon it's upgraded from gates it.
 */
export function recipeNeed(
  mats: RecipeLike[] | null | undefined,
  sources: ReadonlyMap<string, Sourced>,
  key: ItemKey,
  { unsourced, elsewhere }: RecipeOptions = {},
  upgrade = false,
): Need | null {
  let acc: Need | null = { tier: START, via: null };
  let sourced = upgrade || (mats ?? []).length === 0;
  for (const m of mats ?? []) {
    const k = key(m.name);
    const src = k === undefined ? undefined : sources.get(k);
    if (src) {
      sourced = true;
      acc = needBoth(acc, { tier: src.tier, via: { kind: "material", name: m.name } });
    } else if (k !== undefined && elsewhere?.has(k)) {
      return null;
    } else {
      unsourced?.add(m.name);
      acc = needBoth(acc, { tier: START, via: null, also: [m.name] });
    }
  }
  return sourced ? acc : null;
}

/** Key for a weapon in the maps below: names are only unique within a type. */
export const weaponKey = (type: string, name: string) => `${type}/${name}`;

/**
 * What every weapon across all types needs, keyed by `weaponKey`. Upgrade
 * parents may live in another type's tree (a Sword and Shield upgrading into
 * Dual Blades), so the whole graph is solved together: a parent is looked up in
 * the same type first, then by name across the others. A weapon with no route
 * at all, e.g. a parent missing from the data, is null.
 */
export function weaponNeeds(
  weapons: (WeaponLike & { type: string })[],
  sources: ReadonlyMap<string, Sourced>,
  key: ItemKey,
  options: RecipeOptions = {},
): Map<string, Need | null> {
  const byKey = new Map(weapons.map((w) => [weaponKey(w.type, w.name), w]));
  const byName = new Map<string, string[]>();
  for (const w of weapons) {
    const list = byName.get(w.name) ?? [];
    list.push(weaponKey(w.type, w.name));
    byName.set(w.name, list);
  }
  const findParent = (type: string, name: string): string | undefined => {
    const same = weaponKey(type, name);
    if (byKey.has(same)) return same;
    const others = byName.get(name);
    return others?.length === 1 ? others[0] : undefined;
  };

  const memo = new Map<string, Need | null>();
  const visiting = new Set<string>();

  const solve = (id: string): Need | null => {
    if (memo.has(id)) return memo.get(id)!;
    const w = byKey.get(id);
    if (!w || visiting.has(id)) return null;
    visiting.add(id);

    let best: Need | null = null;
    const hasCreate = !!w.create_mats?.length;
    const hasAlt = !!w.alternative_create_mats?.length;
    if (hasCreate) best = needEither(best, recipeNeed(w.create_mats, sources, key, options));
    if (hasAlt)
      best = needEither(best, recipeNeed(w.alternative_create_mats, sources, key, options));

    const parents = [w.improve_from ?? []].flat();
    if (parents.length) {
      const mats = recipeNeed(w.improve_mats, sources, key, options, true);
      for (const name of parents) {
        const parentId = findParent(w.type, name);
        const parent = parentId ? solve(parentId) : null;
        const from: Need | null = parent && {
          ...parent,
          via: { kind: "upgrade", type: byKey.get(parentId!)!.type, name },
        };
        best = needEither(best, needBoth(from, mats));
      }
    }
    // A root with no recorded recipe is available from the start.
    if (!hasCreate && !hasAlt && !parents.length) best = { tier: START, via: null };

    visiting.delete(id);
    memo.set(id, best);
    return best;
  };

  for (const id of byKey.keys()) solve(id);
  return memo;
}
