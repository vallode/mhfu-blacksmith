/**
 * Quests: hub constants, the compact quests.json bundle shape written by
 * scripts/generate-data.ts, and its decoder. Pure (no fs), so it's shared by
 * the generator, the pages and the client.
 */

import { CROWN_ORDER, type Crown } from "./crowns";

/**
 * A quest board: Village, the three Guild ranks, Training School, Treasure
 * Hunting, then the downloaded Event and Challenge Quests (not on the disc;
 * see mhfu-extract's README, "Downloadable quests"). `guildStars`: the
 * board numbers its stars like the Guild's, ★9 and up showing as G★1-G★3
 * (see `questStarLevel`).
 */
export const QUEST_HUBS = [
  { slug: "village", label: "Village", hub: "village", rank: null, guildStars: false },
  { slug: "low-rank", label: "Guild Low Rank", hub: "guild", rank: "low-rank", guildStars: true },
  {
    slug: "high-rank",
    label: "Guild High Rank",
    hub: "guild",
    rank: "high-rank",
    guildStars: true,
  },
  { slug: "g-rank", label: "Guild G Rank", hub: "guild", rank: "g-rank", guildStars: true },
  {
    slug: "training-school",
    label: "Training School",
    hub: "training-school",
    rank: null,
    guildStars: false,
  },
  {
    slug: "treasure-hunting",
    label: "Treasure Hunting",
    hub: "treasure-hunting",
    rank: null,
    guildStars: false,
  },
  { slug: "event", label: "Event", hub: "event", rank: null, guildStars: true },
  { slug: "challenge", label: "Challenge", hub: "challenge", rank: null, guildStars: false },
] as const;

export type QuestHubSlug = (typeof QUEST_HUBS)[number]["slug"];
export const QUEST_HUB_SLUGS: readonly QuestHubSlug[] = QUEST_HUBS.map((h) => h.slug);

/**
 * Boards of downloaded quests. A save has no cleared bit for them, so they
 * stay out of a hunter's quest progress, and no copy of the game has them,
 * so they aren't places to gather or stages of the game. They hold few
 * enough quests that their page lists every star level together, instead of
 * one at a time.
 */
export const DOWNLOADED_QUEST_HUBS: ReadonlySet<QuestHubSlug> = new Set(["event", "challenge"]);

/**
 * The data/ boards (a quest's `hub`) whose `clear_points` are Guild Points:
 * the Guild's result screen shows them before "Current Guild Points". The
 * Village's shows Pokke Points, and Training School and Challenge quests
 * (from the Instructor) Training School points (mhfu-extract's README,
 * "Clear points").
 */
export const GUILD_POINT_HUBS: ReadonlySet<string> = new Set(["guild", "event"]);

/** A quest's rank tier, as data/quests has it. */
export const QUEST_RANKS = ["low-rank", "high-rank", "g-rank"] as const;
export type QuestRank = (typeof QUEST_RANKS)[number];

/** The hub page a data/quests record belongs on, from its `hub` and `rank`. */
export function questHubSlug(hub: string, rank: string | null): QuestHubSlug | null {
  const match = QUEST_HUBS.find((h) => h.hub === hub && (h.rank === null || h.rank === rank));
  return match?.slug ?? null;
}

export function questHubLabel(slug: string): string {
  return QUEST_HUBS.find((h) => h.slug === slug)?.label ?? slug;
}

/** Small-monster spawns that aren't monsters: Treasure Hunting's breakable rocks. */
export const QUEST_NON_MONSTERS: ReadonlySet<string> = new Set(["Rocks"]);

/** Quest types, in the order the boards' filter lists them. */
export const QUEST_TYPES = ["hunting", "slaying", "gathering", "treasure"] as const;
export type QuestType = (typeof QUEST_TYPES)[number];

/** A quest type as the quest card heads it ("Hunting Quest"). */
export function questTypeLabel(type: QuestType): string {
  return `${type[0]!.toUpperCase()}${type.slice(1)} Quest`;
}

/**
 * A quest's type, read from its goal: the data has no type of its own (the
 * disc's quest header has one, not yet extracted). Slay N small monsters is
 * Slaying; deliveries, and the gathering tours that end on the Paw Pass
 * Ticket, are Gathering; Treasure Hunting's are Treasure; the rest (hunts
 * and the fortress defences) are Hunting.
 */
export function questType(hub: string, goal: string | null): QuestType {
  if (hub === "treasure-hunting") return "treasure";
  if (goal?.startsWith("Slay ")) return "slaying";
  if (goal?.startsWith("Deliver ") || goal?.includes("Paw Pass Ticket")) return "gathering";
  return "hunting";
}

/** The types a list of quests covers, in QUEST_TYPES order. */
export function questTypesIn(quests: Pick<Quest, "type">[]): QuestType[] {
  return QUEST_TYPES.filter((t) => quests.some((q) => q.type === t));
}

/** The ranks a list of quests covers, lowest first. */
export function questRanksIn(quests: Pick<Quest, "rank">[]): QuestRank[] {
  return QUEST_RANKS.filter((r) => quests.some((q) => q.rank === r));
}

// ---------------------------------------------------------------------------
// Bundle (public/data/quests.json)
// ---------------------------------------------------------------------------

/** Reward table kinds, as in data/schemas/quest.schema.json. */
export const REWARD_KINDS = ["main", "extra", "conditional"] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

/** [kind index into REWARD_KINDS, draws, condition, [chance, item ID, amount (omitted when 1)][]] */
export type CompactRewardTable = [
  kind: number,
  draws: number | null,
  condition: number | null,
  items: ([chance: number, itemId: number] | [chance: number, itemId: number, amount: number])[],
];

/** [name, category, slug]; category and slug are null when the site has no page for it. */
export type CompactQuestMonster = [name: string, category: string | null, slug: string | null];

/**
 * A large monster's stats in one quest: the monster, its HP (null without a
 * base HP) and its attack, defense and stagger multipliers.
 */
export type CompactMonsterStats = [
  monster: number,
  hp: number | null,
  attack: number,
  defense: number,
  stagger: number,
];

/**
 * The size a quest's large monsters roll, in percent of their base size:
 * the roll's centre and range, whether a story flag (likely the first clear)
 * holds them at 100 first, and each crowned monster's chance of a mini,
 * silver or gold crown size, in 1024ths (the roll has 1024 outcomes).
 */
export type CompactQuestSize = [
  modifier: number,
  min: number,
  max: number,
  fixedFirst: 0 | 1,
  crowns: [monster: number, mini: number, silver: number, gold: number][],
];

/** One supply list: [item ID, amount, stacks (only when more than 1)] rows, distinct, in disc order. */
export type CompactSupplies = ([number, number] | [number, number, number])[];

/**
 * A monster spawn marker on the quest's area map: [monster, kind (0 large,
 * 1 small), area, x, y, quantity, endless]. There is one row per species and
 * area; positions are whole pixels on the map's 160-step texture.
 */
export type CompactSpawn = [
  monster: number,
  kind: 0 | 1,
  area: number,
  x: number,
  y: number,
  quantity: number,
  endless?: 1,
];

/**
 * One quest. Indices point into the bundle's tables; null where a quest has
 * no value. Titles etc. index `strings`, monsters index `monsters`.
 */
export type CompactQuest = [
  id: number,
  hub: number, // index into QUEST_HUBS
  stars: number,
  map: number | null,
  fee: number,
  reward: number,
  timeLimit: number, // minutes
  target: [monster: number, amount: number] | null,
  largeMonsters: number[],
  smallMonsters: number[],
  supplies: number | null, // index into supplies
  rewardTables: number[], // indices into tables, in disc order
  title: number | null,
  goal: number | null,
  fail: number | null,
  details: number | null,
  client: number | null,
  requires: number | null, // quest ID cleared before this one appears
  urgent: 0 | 1,
  monsterStats: CompactMonsterStats[], // distinct rows, in disc order
  areaMap: 0 | 1,
  smallCounts: ([total: number] | [total: number, endless: 1])[], // parallel to smallMonsters
  size: CompactQuestSize | null, // null without large monsters
  rank: number | null, // index into QUEST_RANKS; null without a rank tier
  guildPoints: number | null, // null off GUILD_POINT_HUBS
  spawns: CompactSpawn[], // monster markers on the area map
  japanOnly?: 0 | 1, // a download only Japan got
  keyQuest?: 1, // a key quest, as the game marks it (after japanOnly)
];

export interface QuestsBundle {
  kind: "quests";
  strings: string[];
  monsters: CompactQuestMonster[];
  /** reward tables shared between quests (identical tables are stored once) */
  tables: CompactRewardTable[];
  /** supply lists shared between quests */
  supplies: CompactSupplies[];
  items: CompactQuest[];
}

// ---------------------------------------------------------------------------
// Decoded
// ---------------------------------------------------------------------------

export interface QuestMonster {
  name: string;
  /** Monster page, when the site has one. */
  href: string | null;
}

/** A monster's spawn marker on the quest's area map (`data/quests` `spawns`). */
export interface QuestSpawn {
  monster: QuestMonster;
  /** Large or small; one marker per species and area. */
  kind: "large" | "small";
  /** 0 is the Base Camp, then the map's numbered areas. */
  area: number;
  /** Pixels on the map's 160-step texture, from the species' first record there. */
  x: number;
  y: number;
  /** How many of the species spawn in the area; endless records are left out. */
  quantity: number;
  /** One of the species' records there is marked 99: it keeps coming. */
  endless: boolean;
}

/**
 * A large monster's stats in a quest, from its stat multiplier row
 * (data/schemas/quest.schema.json `multipliers`).
 */
export interface QuestMonsterStats {
  monster: QuestMonster;
  /** Base HP times the quest's HP multiplier, as the game rounds it; null without a base HP. */
  hp: number | null;
  /** Multiplies the damage it deals. */
  attack: number;
  /** Multiplies the damage it takes: lower is tougher. */
  defense: number;
  /** Multiplies the damage a part takes before the monster flinches. */
  stagger: number;
}

/**
 * How far each hit goes toward a flinch, against the same hit on the
 * monster at ×1 defense and ×1 stagger: the flinch counter takes the damage
 * after defense, and stagger scales the counter (0.75 / 2.3 ≈ 0.33).
 */
export const flinchRate = (s: Pick<QuestMonsterStats, "defense" | "stagger">): number =>
  s.defense / s.stagger;

/** A crowned large monster's chance (0-1) of each crown size in a quest. */
export interface QuestCrownChances {
  monster: QuestMonster;
  mini: number;
  silver: number;
  gold: number;
}

/** The size, in percent, a quest's large monsters roll (src/lib/crowns.ts). */
export interface QuestMonsterSize {
  /** The roll's centre: a roll of 100 gives this. */
  modifier: number;
  min: number;
  max: number;
  /** Monsters stay at 100 until a story flag (likely the quest's first clear) is set. */
  fixedFirst: boolean;
  /** Each monster with crowns; others are always 100. */
  crowns: QuestCrownChances[];
}

export interface QuestReward {
  chance: number;
  itemId: number;
  amount: number;
}

export interface QuestRewardTable {
  kind: RewardKind;
  draws: number | null;
  condition: number | null;
  items: QuestReward[];
}

export interface Quest {
  id: number;
  hub: QuestHubSlug;
  /** The quest's rank tier; null without one (and in a bundle cached before ranks were added). */
  rank: QuestRank | null;
  type: QuestType;
  stars: number;
  map: string | null;
  fee: number;
  reward: number;
  /** Guild Points for a clear; null off the Guild's boards (and in a bundle cached before they were added). */
  guildPoints: number | null;
  timeLimit: number;
  target: { monster: QuestMonster; amount: number } | null;
  largeMonsters: QuestMonster[];
  /** Each distinct large monster spawn's stats; empty when the data has none. */
  monsterStats: QuestMonsterStats[];
  smallMonsters: QuestMonster[];
  /**
   * Each small monster's total in the quest (parallel to `smallMonsters`),
   * and whether it keeps spawning, in which case the total leaves those out.
   * Empty in a bundle cached before the totals were added.
   */
  smallSpawns: { total: number; endless: boolean }[];
  /** Distinct supply rows; `stacks` is how many times the disc lists the row. */
  supplies: { itemId: number; amount: number; stacks: number }[];
  rewardTables: QuestRewardTable[];
  title: string;
  goal: string | null;
  fail: string | null;
  details: string | null;
  client: string | null;
  /** ID of the quest that must be cleared before this one appears. */
  requires: number | null;
  /** An Urgent Quest, which unlocks the next star level. */
  urgent: boolean;
  /** A download only Japan got, whose English text is a translation, not the game's. */
  japanOnly: boolean;
  /** A key quest: the game marks it on the quest counter, and its star needs it cleared before the Urgent Quest shows. */
  key: boolean;
  /** Whether area-maps.json places this quest's gathering points. */
  hasAreaMap: boolean;
  /** Monsters' spawn markers on the area map; empty without the map tables. */
  spawns: QuestSpawn[];
  /** Null without large monsters, or in a bundle cached before sizes were added. */
  monsterSize: QuestMonsterSize | null;
}

/** The size roll's outcomes: 32 tiers by 32 rolls. Crown chances are stored as counts of these. */
export const ROLL_OUTCOMES = 1024;

export function decodeQuests(b: QuestsBundle): Quest[] {
  const str = (i: number | null) => (i === null ? null : (b.strings[i] ?? null));
  const monsters: QuestMonster[] = b.monsters.map(([name, category, slug]) => ({
    name,
    href: category && slug ? `/monsters/${category}/${slug}/` : null,
  }));
  const tables: QuestRewardTable[] = b.tables.map(([kind, draws, condition, items]) => ({
    kind: REWARD_KINDS[kind] ?? "conditional",
    draws,
    condition,
    items: items.map(([chance, itemId, amount]) => ({ chance, itemId, amount: amount ?? 1 })),
  }));
  return b.items.map(
    ([
      id,
      hub,
      stars,
      map,
      fee,
      reward,
      timeLimit,
      tg,
      lm,
      sm,
      su,
      rw,
      n,
      g,
      x,
      d,
      c,
      rq,
      ur,
      ms,
      am,
      sc,
      sz,
      rk,
      gp,
      sp,
      jo,
      kq,
    ]) => ({
      id,
      hub: QUEST_HUBS[hub]?.slug ?? "village",
      rank: rk === undefined || rk === null ? null : (QUEST_RANKS[rk] ?? null),
      type: questType(QUEST_HUBS[hub]?.slug ?? "village", str(g)),
      stars,
      map: str(map),
      fee,
      reward,
      guildPoints: gp ?? null,
      timeLimit,
      target: tg ? { monster: monsters[tg[0]]!, amount: tg[1] } : null,
      largeMonsters: lm.map((i) => monsters[i]!),
      // `?? []`: a bundle cached before stats were added has none.
      monsterStats: (ms ?? []).map(([m, hp, attack, defense, stagger]) => ({
        monster: monsters[m]!,
        hp,
        attack,
        defense,
        stagger,
      })),
      smallMonsters: sm.map((i) => monsters[i]!),
      smallSpawns: (sc ?? []).map(([total, endless]) => ({ total, endless: endless === 1 })),
      supplies: (su === null ? [] : (b.supplies[su] ?? [])).map(([itemId, amount, stacks]) => ({
        itemId,
        amount,
        stacks: stacks ?? 1,
      })),
      rewardTables: rw.map((i) => tables[i]!),
      title: str(n) ?? `Quest ${id}`,
      goal: str(g),
      fail: str(x),
      details: str(d),
      client: str(c),
      requires: rq ?? null,
      urgent: ur === 1,
      japanOnly: jo === 1,
      key: kq === 1,
      hasAreaMap: am === 1,
      // `?? []`: a bundle cached before spawn markers were added has none.
      spawns: (sp ?? []).map(([m, kind, area, x, y, quantity, endless]) => ({
        monster: monsters[m]!,
        kind: kind === 1 ? "small" : "large",
        area,
        x,
        y,
        quantity,
        endless: endless === 1,
      })),
      monsterSize: sz
        ? {
            modifier: sz[0],
            min: sz[1],
            max: sz[2],
            fixedFirst: sz[3] === 1,
            crowns: sz[4].map(([m, mini, silver, gold]) => ({
              monster: monsters[m]!,
              mini: mini / ROLL_OUTCOMES,
              silver: silver / ROLL_OUTCOMES,
              gold: gold / ROLL_OUTCOMES,
            })),
          }
        : null,
    }),
  );
}

/**
 * A monster's HP in a quest, as the game works it out: base HP times the HP
 * multiplier in single precision, truncated (mhfu-extract
 * `monsters/multipliers.ts`).
 */
export function questHp(baseHp: number, multiplier: number): number {
  return Math.trunc(Math.fround(Math.fround(baseHp) * Math.fround(multiplier)));
}

/**
 * Quests left off the site for now: the 90 identical "Gathering - Snowy
 * Mountains" copies (IDs 30001-30090) on the Guild Low Rank board.
 */
export function isHiddenQuest(id: number): boolean {
  return id >= 30001 && id <= 30090;
}

/** Quests on a hub, by stars and then ID. */
export function questsOnHub(quests: Quest[], hub: string): Quest[] {
  return quests
    .filter((q) => q.hub === hub && !isHiddenQuest(q.id))
    .sort((a, b) => a.stars - b.stars || a.id - b.id);
}

/**
 * G Rank quests are stored at ★9-★11, after High Rank's ★6-★8. The game
 * shows them as G★1-G★3, on every board that numbers its stars like the
 * Guild's (`guildStars`: Event Quests do, the Village's ★9 doesn't).
 */
export const G_RANK_STAR_OFFSET = 8;

/** A star level as the game shows it: G Rank's are "G" and 1-3 stars. */
export interface StarLevel {
  g: boolean;
  stars: number;
}

/** The star level a quest on this hub (a QuestHubSlug) shows. */
export function questStarLevel(hub: string, stars: number): StarLevel {
  const guildStars = QUEST_HUBS.find((h) => h.slug === hub)?.guildStars ?? false;
  const g = guildStars && stars > G_RANK_STAR_OFFSET;
  return g ? { g: true, stars: stars - G_RANK_STAR_OFFSET } : { g: false, stars };
}

/** The star levels a hub's quests span, lowest first. */
export function questStarLevels(quests: Pick<Quest, "stars">[]): number[] {
  return [...new Set(quests.map((q) => q.stars))].sort((a, b) => a - b);
}

/** Quests a monster appears in as a large monster or the target, by hub order, stars and ID. */
export function questsWithMonster(quests: Quest[], name: string): Quest[] {
  const hubOrder = (q: Quest) => QUEST_HUB_SLUGS.indexOf(q.hub);
  return quests
    .filter((q) => q.target?.monster.name === name || q.largeMonsters.some((m) => m.name === name))
    .sort((a, b) => hubOrder(a) - hubOrder(b) || a.stars - b.stars || a.id - b.id);
}

/**
 * The star levels a monster is hunted at, lowest first: of the Village's
 * quests it's in, and of each Guild rank's (stored stars: G Rank's are
 * ★9-★11, see `questStarLevel`). A board or rank it's never hunted in is
 * missing.
 */
export type HuntStars = Partial<Record<"village" | QuestRank, number[]>>;

/** A data/quests record, as much of it as `huntStarsByMonster` reads. */
export interface QuestAppearance {
  id: number;
  hub: string;
  rank: string | null;
  stars: number;
  goal: string | null;
  target?: { monster: string } | null;
  large_monsters: { monster: string }[];
}

/**
 * The star levels each monster is hunted at on the Village and Guild boards,
 * by name. Counts the quests it's a large monster or the target in, but not
 * the gathering ones: Tigrex passes through the Village ★1 delivery "Sinking
 * Feeling", but is first hunted at ★5.
 */
export function huntStarsByMonster(quests: QuestAppearance[]): Map<string, HuntStars> {
  const out = new Map<string, HuntStars>();
  for (const q of quests) {
    if (isHiddenQuest(q.id) || questType(q.hub, q.goal) === "gathering") continue;
    const names = new Set(q.large_monsters.map((m) => m.monster));
    if (q.target) names.add(q.target.monster);
    const board =
      q.hub === "village"
        ? "village"
        : q.hub === "guild" && QUEST_RANKS.includes(q.rank as QuestRank)
          ? (q.rank as QuestRank)
          : null;
    if (!board) continue;
    for (const name of names) {
      const first = out.get(name) ?? {};
      const levels = new Set([...(first[board] ?? []), q.stars]);
      first[board] = [...levels].sort((a, b) => a - b);
      out.set(name, first);
    }
  }
  return out;
}

/** One star level of a quest board, with the quests that hold the most of a small monster. */
export interface SmallMonsterStage {
  hub: QuestHubSlug;
  stars: number;
  /** The quests with the most (all of them on a tie), each with its total. */
  best: { quest: Quest; total: number }[];
  /** Quests where it keeps spawning (not counted in the totals), when any. */
  endless: Quest[];
}

/** The boards that are stages of the game, where `smallMonsterStages` looks. */
const STAGE_HUBS: ReadonlySet<QuestHubSlug> = new Set([
  "village",
  "low-rank",
  "high-rank",
  "g-rank",
]);

/**
 * Where a small monster is most plentiful: for each star level of the village
 * and guild boards (`STAGE_HUBS`), the quests with the biggest total of it (every distinct
 * spawn table counted once), in board and star order. Star levels without it
 * are left out; Training School, Treasure Hunting and the downloaded quests
 * are not stages of the game.
 */
export function smallMonsterStages(quests: Quest[], name: string): SmallMonsterStage[] {
  const stages = new Map<string, SmallMonsterStage>();
  for (const quest of quests) {
    if (isHiddenQuest(quest.id) || !STAGE_HUBS.has(quest.hub)) continue;
    const at = quest.smallMonsters.findIndex((m) => m.name === name);
    const spawn = quest.smallSpawns[at];
    if (!spawn) continue;
    const key = `${quest.hub}:${quest.stars}`;
    let stage = stages.get(key);
    if (!stage) {
      stage = { hub: quest.hub, stars: quest.stars, best: [], endless: [] };
      stages.set(key, stage);
    }
    if (spawn.endless) stage.endless.push(quest);
    if (spawn.total === 0) continue;
    const top = stage.best[0]?.total ?? 0;
    if (spawn.total > top) stage.best = [{ quest, total: spawn.total }];
    else if (spawn.total === top) stage.best.push({ quest, total: spawn.total });
  }
  const hubOrder = (s: SmallMonsterStage) => QUEST_HUB_SLUGS.indexOf(s.hub);
  return [...stages.values()]
    .filter((s) => s.best.length > 0 || s.endless.length > 0)
    .sort((a, b) => hubOrder(a) - hubOrder(b) || a.stars - b.stars);
}

/**
 * IDs of the quests the loaded hunter has cleared, or null without a hunter
 * (or with one stored before cleared quests were read from saves).
 */
export function clearedQuestIds(
  save: { clearedQuests?: readonly number[] } | null,
): ReadonlySet<number> | null {
  return save?.clearedQuests ? new Set(save.clearedQuests) : null;
}

export function questHref(q: Pick<Quest, "hub" | "id">): string {
  return `/quests/${q.hub}/${q.id}/`;
}

/** What a conditional reward table asks for, besides clearing the quest. */
export type RewardCondition =
  /** At least `count` of the quest's large monster slain. Captures and repels don't count. */
  | { kind: "slain"; count: number }
  /** Cleared in under `minutes`. */
  | { kind: "time"; minutes: number }
  /** At least `points` Treasure Hunting points, both hunters' together. */
  | { kind: "points"; points: number };

/** Conditions from this value up are clear times: the minutes for each (EU EBOOT 0x089A822C). */
const TIME_CONDITION = 0x24;
const TIME_MINUTES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20, 25, 30];
/** Conditions from here up to the point tiers ask for the value less this many slain. */
const SLAIN_CONDITION = 0xf7;
/** Conditions from this value up are point tiers: each Treasure Hunting quest's points (EU EBOOT 0x089A7D1C). */
const POINTS_CONDITION = 0x10c;
const TREASURE_POINTS: Record<number, readonly number[]> = {
  4001: [2e3, 5e3, 8e3, 10e3, 11e3, 12e3, 13e3, 14e3, 15e3, 18e3, 20e3, 22e3, 25e3, 30e3],
  4002: [2e3, 5e3, 8e3, 10e3, 12e3, 14e3, 16e3, 18e3, 20e3, 22e3, 25e3, 27e3, 30e3, 35e3],
  4003: [2e3, 5e3, 8e3, 10e3, 12e3, 14e3, 16e3, 18e3, 20e3, 22e3, 25e3, 27e3, 30e3, 35e3],
  4004: [2e3, 5e3, 10e3, 13e3, 15e3, 17e3, 20e3, 23e3, 25e3, 27e3, 30e3, 32e3, 35e3, 40e3],
  4005: [2e3, 5e3, 10e3, 13e3, 15e3, 17e3, 20e3, 23e3, 25e3, 27e3, 30e3, 32e3, 35e3, 40e3],
  4006: [2e3, 5e3, 10e3, 13e3, 15e3, 20e3, 23e3, 25e3, 30e3, 33e3, 35e3, 37e3, 40e3, 45e3],
  4007: [2e3, 5e3, 10e3, 15e3, 18e3, 22e3, 25e3, 30e3, 35e3, 37e3, 40e3, 42e3, 45e3, 50e3],
};

/**
 * What a reward table asks for in a quest, as the game's reward roll reads
 * its raw condition (packages/mhfu-extract README, "Reward tables"). Null for
 * main and extra tables, and for a value the game doesn't check, whose table
 * it always gives (no quest has one).
 */
export function rewardCondition(
  questId: number,
  { condition }: Pick<QuestRewardTable, "condition">,
): RewardCondition | null {
  if (condition === null) return null;
  if (condition === 1) return { kind: "slain", count: 1 };
  if (condition >= POINTS_CONDITION) {
    const points = TREASURE_POINTS[questId]?.[condition - POINTS_CONDITION];
    return points === undefined ? null : { kind: "points", points };
  }
  if (condition > SLAIN_CONDITION) return { kind: "slain", count: condition - SLAIN_CONDITION };
  const minutes = TIME_MINUTES[condition - TIME_CONDITION];
  return minutes === undefined ? null : { kind: "time", minutes };
}

/** A language's words for conditions (its `quests.rewards` messages). */
interface RewardConditionWords {
  slain: (count: number) => string;
  time: (minutes: number) => string;
  points: (points: string) => string;
}

/** How a conditional reward is earned: "2 or more slain", "cleared in under 5 minutes", "10,000 points or more". */
export function rewardConditionText(
  condition: RewardCondition,
  t: RewardConditionWords,
  formatNumber: (n: number) => string,
): string {
  switch (condition.kind) {
    case "slain":
      return t.slain(condition.count);
    case "time":
      return t.time(condition.minutes);
    case "points":
      return t.points(formatNumber(condition.points));
  }
}

/** The boards of quests with fixed equipment sets, whose main table gives four items whatever it says. */
const FIXED_DRAWS_HUBS: ReadonlySet<QuestHubSlug> = new Set(["training-school", "challenge"]);

/** The draws a reward table is sure to make in a quest. */
export function rewardSureDraws(
  { hub }: Pick<Quest, "hub">,
  { kind, draws, condition }: Omit<QuestRewardTable, "items">,
): number {
  if (kind === "main") return FIXED_DRAWS_HUBS.has(hub) ? 4 : (draws ?? 0);
  return condition === 1 ? 4 : 1;
}

/**
 * How many items a reward table gives in a quest. A main table gives its
 * draws, then more up to ten while a 22 in 32 chance (Luck skills change it)
 * holds. The elder dragons' slain table (condition 1) gives four, then up to
 * six the same way. Every other table gives one.
 */
export function rewardDraws(
  quest: Pick<Quest, "hub">,
  table: Omit<QuestRewardTable, "items">,
): string {
  const sure = rewardSureDraws(quest, table);
  if (table.kind === "main") return FIXED_DRAWS_HUBS.has(quest.hub) ? `${sure}` : `${sure}–10`;
  return table.condition === 1 ? `${sure}–6` : `${sure}`;
}

/** The item a reward table always gives: a main table's first draw is its first item. */
export function rewardAlways<T>(t: { kind: string; items: readonly T[] }): T | undefined {
  return t.kind === "main" ? t.items[0] : undefined;
}

/** A reward's chance of at least one from its table: 100 for the one it always gives, else a draw's. */
export function rewardChance<T extends { chance: number }>(
  table: { kind: string; items: readonly T[] },
  reward: T,
): number {
  return reward === rewardAlways(table) ? 100 : reward.chance;
}

/** A crown a quest gives a monster the best chance of, and that chance. */
export interface BestCrown {
  crown: Crown;
  chance: number;
}

/**
 * For each crown, the quests that give a monster the best chance of it
 * (every quest tied at that chance), by quest ID. Crowns no quest can give
 * are left out; crowns are listed gold, silver, mini.
 */
export function bestCrownQuests(
  quests: readonly Quest[],
  monster: string,
): Map<number, BestCrown[]> {
  const out = new Map<number, BestCrown[]>();
  // Each quest's chances for this monster, looked up once.
  const rows = quests.flatMap((quest) => {
    const chances = quest.monsterSize?.crowns.find((c) => c.monster.name === monster);
    return chances ? [{ id: quest.id, chances }] : [];
  });
  for (const crown of CROWN_ORDER) {
    const best = Math.max(0, ...rows.map((r) => r.chances[crown]));
    if (best === 0) continue;
    for (const { id, chances } of rows)
      if (chances[crown] === best) {
        const list = out.get(id) ?? [];
        list.push({ crown, chance: best });
        out.set(id, list);
      }
  }
  return out;
}
