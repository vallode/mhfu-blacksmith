/**
 * Maps `ParsedQuest` (src/quests/parser.ts) onto the data/quests/*.json
 * schema shape (data/schemas/quest.schema.json).
 *
 * Every numeric/structured field below is either a raw disc value or
 * named by ID as the equipment emit modules name things
 * (src/strings/names.ts). Quest board text (title/goal/fail/
 * details/client) is the first populated `LangPTRs` slot, verbatim: English
 * on the EU disc, Japanese on the JP disc (whose slots all alias the same
 * Japanese text). See README's "Quests" section.
 */
import { JAPAN_ONLY_QUESTS } from "../overlay/japan-only-quests.js";
import type {
  ArenaEquipment,
  ArenaSet,
  ArenaSlot,
  MonsterSpawn,
  ParsedQuest,
  RewardTable,
  SmallMonsterTable,
  SupplyItem,
} from "../quests/parser.js";
import type { MultiplierRow } from "../monsters/multipliers.js";
import { crownChances, sizeRange, type Crowns, type SizeTables } from "../monsters/sizes.js";
import { EQUIPMENT_NAME_TABLES, getNameResolver } from "../strings/names.js";
import {
  areaOfStage,
  projectToMap,
  type MapLayout,
  type MapLayouts,
} from "../tables/map-layout.js";
import { resolveMapName } from "../tables/quest-maps.js";
import { QUEST_PREREQUISITES } from "../tables/quest-prerequisites.js";
import { URGENT_QUESTS } from "../tables/urgent-quests.js";
import type { Rank } from "./common.js";

export type QuestHub =
  "village" | "guild" | "training-school" | "treasure-hunting" | "event" | "challenge";

/**
 * The quest board, from the quest ID (`m#####.mib`). The disc numbers its
 * quests in blocks, one block per board and star level (`1001`-`1022` is
 * Guild Low Rank's ★3, `10101`-`10118` the Village's ★2, ...):
 *  - `1`-`10`/`101`-`109`: Guild Low Rank ★1 and ★2. The Monster Hunter
 *    Wiki's Guild Hall list has all 19 with the disc's fee, reward, locale
 *    and client. Many share a title and client with a Village quest
 *    (`2` and `10105` are both "Reckless Bulldrome Hunter" for the "Troubled
 *    Father"), but pay 12x their fee like every Guild quest, where the
 *    Village pays 6x. Some only appear once a prerequisite is cleared (`109`
 *    "Attack of the Rathian" after `10203` "Shadow in the Snow").
 *  - `1xxx`/`2xxx`/`3xxx`: Guild Low (★3-★5) / High (★6-★8) / G Rank.
 *  - `4xxx`: Treasure Hunting (client always "Treshi").
 *  - `10xxx`/`11xxx`: Village, ★1-★6 then ★7-★9 (many from the "Pokke
 *    Village Chief"; `10004`/`10108` are the Village's two Tigrex quests).
 *  - `20xxx`-`22xxx`: Training School (client always "Instructor"):
 *    Basic Training and the weapon Mastery quests, then the Subjugation
 *    Training quests.
 *  - `30001`-`30090`: 90 identical "Gathering - Snowy Mountains" copies
 *    with Guild Low Rank's header rank; kept there (the site hides them).
 *  - `60xxx`: Event Quests, `61xxx`: Challenge Quests. Downloadable, never
 *    on the disc (src/quests/dlc.ts). Event Quests number their stars like
 *    the Guild's (★9-★11 are G★1-G★3) and carry its rank tiers.
 *
 * The header's `rank` byte is not the board: the Village's `10xxx` quests
 * carry the same values as Guild Low Rank. It is the quest's rank tier
 * (`RANK_TIER`).
 */
export function questHub(questId: number): QuestHub | null {
  if (questId >= 1 && questId < 4000) return "guild";
  if (questId >= 4000 && questId < 5000) return "treasure-hunting";
  if (questId >= 10000 && questId < 12000) return "village";
  if (questId >= 20000 && questId < 23000) return "training-school";
  if (questId >= 30001 && questId <= 30090) return "guild";
  if (questId >= 60000 && questId < 61000) return "event";
  if (questId >= 61000 && questId < 62000) return "challenge";
  return null;
}

/**
 * `questHeader.Rank` -> rank tier. 1/2/5 agree with the quest ID block on
 * every Guild quest. Village quests use them too: `10xxx`
 * are 1 (one ★6 is 2), `11xxx` 2 (one ★9 is 5). 0 (the Training School's
 * Basic/Mastery quests, the Village's two Tigrex quests and the Guild's ★1
 * and ★2), 3 (Treasure Hunting) and 4 (Subjugation Training) have no tier.
 * The Guild's ★1/★2 quests and the Village's two Tigrex quests (★1 and ★2)
 * are still Low Rank, so they are emitted as low rank (`questRank`).
 */
const RANK_TIER: Record<number, Rank> = {
  1: "low-rank",
  2: "high-rank",
  5: "g-rank",
};

/**
 * Unused quest slots, skipped rather than emitted as garbage. Every text
 * field is one placeholder literal: "**********" on the JP disc, "none" on
 * the EU disc. On EU that is `m50001`-`m50003` (0 zenny fee, 1 zenny reward)
 * and `m40001`-`m40008` (0 zenny fee, real monsters and rewards, but no
 * text in any language, so never shown on a quest board).
 */
/** The emitted rank: the header's tier, or Low Rank for the Guild's and Village's rank-0 quests. */
function questRank(hub: QuestHub, headerRank: number): Rank | null {
  return RANK_TIER[headerRank] ?? (hub === "guild" || hub === "village" ? "low-rank" : null);
}

const PLACEHOLDER_TITLES = new Set(["**********", "none"]);

export function isPlaceholderQuest(parsed: ParsedQuest): boolean {
  return PLACEHOLDER_TITLES.has(parsed.strings?.title ?? "");
}

export interface EmittedSupply {
  itemId: number;
  item: string;
  amount: number;
}

export interface EmittedRewardItem {
  chance: number;
  itemId: number;
  item: string;
  amount: number;
}

/**
 * What a reward table is, from `RewardTBL.Unkn1` (see `classifyRewardTable`):
 *  - "main": the main reward pool (`0x8000`). Always the first table.
 *  - "extra": a fixed extra reward (`0x8001`), one pick per table.
 *  - "conditional": any other value, a condition the game's reward roll
 *    checks (README "Reward tables"), kept raw in `condition`.
 */
export type RewardTableKind = "main" | "extra" | "conditional";

export interface EmittedRewardTable {
  kind: RewardTableKind;
  /** How many times the table is drawn, or null where the disc data doesn't say. */
  draws: number | null;
  /** Raw `RewardTBL.Unkn1` of a "conditional" table; null for main and extra tables. */
  condition: number | null;
  items: EmittedRewardItem[];
}

export interface EmittedMonsterSpawn {
  /** emID. */
  monsterId: number;
  monster: string;
  quantity: number;
  power: number;
  /** The stat multiplier row this spawn gets (src/monsters/multipliers.ts); absent without one. */
  multipliers?: MultiplierRow;
  /**
   * The chance this monster rolls a mini, silver or gold crown size here
   * (`crownChances`; silver short of gold). Absent for a monster without
   * crowns, or without the size tables. For a quest with
   * `monster_size.fixed_until_flag`, it's the chance once the flag is set.
   */
  crown_chances?: Crowns;
  /** Where it starts on the quest's area map; absent without the map tables or art there. */
  spawns?: EmittedSpawnPoint[];
}

/** A pixel on the quest's area map, in AREA_MAP_SIZE (160) steps. */
export interface EmittedSpawnPoint {
  /** 0 is the Base Camp, then the map's numbered areas. */
  area: number;
  x: number;
  y: number;
}

/** A small monster's record on the area map. */
export interface EmittedSmallSpawnPoint extends EmittedSpawnPoint {
  /** How many the record spawns there. */
  quantity: number;
  /** The record's quantity is 99: the species keeps coming. */
  endless?: true;
}

/**
 * A large monster's stat multiplier row: by its emID, the quest's
 * `statTable` and the spawn's `power` (`multiplierRow`), or null.
 */
export type MultiplierLookup = (
  emId: number,
  statTable: number,
  power: number,
) => MultiplierRow | null;

export interface EmittedSmallMonsterSpawn {
  /** emID. */
  monsterId: number;
  monster: string;
  /** The most of this species in any single zone. */
  max_quantity: number;
  /** All of this species across the quest's zones, each distinct spawn table counted once. */
  total_quantity: number;
  /** Present when a spawn is marked 99, which the game uses for a species that keeps coming; those spawns are left out of the counts. */
  endless?: true;
  /** Each of its records on the quest's area map, when the map tables place them. */
  spawns?: EmittedSmallSpawnPoint[];
}

export interface EmittedQuestTarget {
  /** emID. */
  monsterId: number;
  monster: string;
  amount: number;
}

export interface EmittedArenaEquipment {
  slot: ArenaSlot;
  /** The slot's equipment ID, as in data/armor and data/weapons. */
  id: number;
  /** The disc's name for it; training-only gear has no record in data/ to name it. */
  name: string | null;
  /** An armor piece's upgrade level (and any nonzero value on a melee weapon). */
  level?: number;
  /** A bowgun's attachment bits, raw. */
  attachments?: number;
  decorations: string[];
  /** `decorations`' ItemIDs, in the same order. */
  decorationIds: number[];
}

/** One loadout of a Training School quest (src/quests/parser.ts `ArenaSet`). */
export interface EmittedArenaSet {
  /** On the first set, how many hunters the quest is for; 0 on the others. */
  players: number;
  /** Raw; what it scales isn't confirmed. */
  point_multiplier: number;
  equipment: EmittedArenaEquipment[];
  items: EmittedSupply[];
}

export interface EmittedQuest {
  id: number;
  hub: QuestHub;
  rank: Rank | null;
  stars: number;
  map: string | null;
  fee: number;
  reward: number;
  penalty: number;
  /** The header's points for a clear, raw: Guild Points on the Guild's boards (README "Clear points"). */
  clear_points: number;
  time_limit_minutes: number;
  target: EmittedQuestTarget | null;
  supplies: EmittedSupply[];
  reward_tables: EmittedRewardTable[];
  large_monsters: EmittedMonsterSpawn[];
  /** How big the large monsters can be; null without large monsters or the size tables. */
  monster_size: EmittedMonsterSize | null;
  small_monsters: EmittedSmallMonsterSpawn[];
  /** The Training School's loadouts, the hunter's gear on the quest; only on quests that have them. */
  arena_sets?: EmittedArenaSet[];
  title: string | null;
  goal: string | null;
  details: string | null;
  fail: string | null;
  client: string | null;
  /** Quest ID that must be cleared before this one appears, or null if none is known. */
  requires: number | null;
  /** An Urgent Quest: the one that unlocks the next star level. Hand-entered, not on the disc. */
  urgent: boolean;
  /** A key quest: bit 26 of the header's quest type, as the game marks it. Left out on other quests. */
  key?: true;
  /** The quest scales flinch thresholds by its monsters' `multipliers.status` (`FLINCH_SCALING_FLAG`). */
  scales_flinch: boolean;
  /** A download only Japan got; its English text is translated by hand. Left out on other quests. */
  japan_only?: true;
}

/**
 * The header's `questType` flag (u32 @ 0x4C) that makes the game scale
 * flinch thresholds by the quest's fourth stat multiplier. The quest
 * manager (EU `*0x08A62C7C`) keeps the word at `+0x28`, and the threshold
 * refill (EU `game_task` `0x09AD3B88`, `hitzones.ts` `readFlinchThresholds`)
 * scales a part only with this bit set, or with the part's bit in the
 * monster's `+0x572` mask, which a few species' own code sets (Blangonga's
 * parts 0-2, Congalala's 2-3, and others). On the EU disc it is on the
 * Guild's G-rank quests and some of the Village's and Training School's,
 * and off on the Guild's high-rank quests, whose multiplier is 1.3-1.5.
 * Read from EU savestates: the manager's word matched quest 10004's header.
 */
export const FLINCH_SCALING_FLAG = 0x20000000;

/**
 * The header's `questType` bit 26 (the same word): a key quest, one the
 * game's counter marks and that its star needs cleared. Bit 25 is the
 * Urgent Quest bit, the same 22 quests as the hand-entered `urgent`.
 */
export const KEY_QUEST_FLAG = 1 << 26;

/**
 * The quest's monster size, in percent of each monster's base size (see
 * src/monsters/sizes.ts). Monsters without crowns are always 100.
 */
export interface EmittedMonsterSize {
  /** The header's `MonSizeModifier`: the size a roll of 100 gives. */
  modifier: number;
  /** The smallest and largest size a roll can give. */
  min: number;
  max: number;
  /**
   * The save flag (bit) these story quests wait on: until it is set, every
   * monster is 100 and `modifier`, `min` and `max` don't apply.
   */
  fixed_until_flag?: number;
}

function monsterSize(
  parsed: ParsedQuest,
  sizes: SizeTables | undefined,
): EmittedMonsterSize | null {
  if (!sizes || parsed.largeMonsters.length === 0) return null;
  const { questId, monSizeModifier, sizeVariation } = parsed.header;
  const flag = sizes.fixedSizeQuests.get(questId);
  return {
    modifier: monSizeModifier,
    ...sizeRange(sizes, monSizeModifier, sizeVariation),
    ...(flag != null ? { fixed_until_flag: flag } : {}),
  };
}

function resolveSupplies(supplies: SupplyItem[]): EmittedSupply[] {
  const names = getNameResolver();
  const out: EmittedSupply[] = [];
  for (const s of supplies) {
    const item = names.resolve("ItemID", s.itemId);
    if (item) out.push({ itemId: s.itemId, item, amount: s.amount });
  }
  return out;
}

const REWARD_MAIN = 0x8000;
const REWARD_EXTRA = 0x8001;

/**
 * Decodes `RewardTBL.Unkn1`/`Unkn2`. Evidence, across all 837 tables of the
 * 551 EU quests (README "Reward tables" has the full breakdown):
 *  - `Unkn1 = 0x8000` heads every quest except the 7 Treasure Hunting ones,
 *    exactly once and always first: the main reward pool. Its `Unkn2` is
 *    `N << 8` with N = 4..7 (0 on one training quest, 8 on a download),
 *    rising with the quest's stars, and `Unkn2` is 0 on every other table. N is read as the
 *    main pool's sure draws; the game's reward roll reads it so, and
 *    may add more.
 *  - `Unkn1 = 0x8001` tables follow the main table on multi-monster hunts
 *    (one per large monster, holding that monster's material) and on
 *    Fortress/Rajang quests (Commendations). Each sums to 100%, so each is
 *    one draw.
 *  - Every other value is a condition: 1 on elder dragon "Slay" quests (the
 *    monster slain), 0x28-0x32 on Training School quests (a clear time; the
 *    downloadable challenge quests have 0x25-0x34), 0xf9-0x101 on "Survive
 *    or deliver the Paw Pass Ticket" quests (how many slain) and 0x10c-0x119
 *    on Treasure Hunting quests (14 tiers of points). Their draws are the
 *    reward roll's, not the file's.
 */
export function classifyRewardTable(
  table: Pick<RewardTable, "unkn1" | "unkn2">,
): Omit<EmittedRewardTable, "items"> {
  if (table.unkn1 === REWARD_MAIN)
    return { kind: "main", draws: table.unkn2 >> 8, condition: null };
  if (table.unkn1 === REWARD_EXTRA) return { kind: "extra", draws: 1, condition: null };
  return { kind: "conditional", draws: null, condition: table.unkn1 };
}

function resolveRewardTables(tables: RewardTable[]): EmittedRewardTable[] {
  const names = getNameResolver();
  return tables.map((table) => {
    const items: EmittedRewardItem[] = [];
    for (const i of table.items) {
      const item = names.resolve("ItemID", i.itemId);
      if (item) items.push({ chance: i.chance, itemId: i.itemId, item, amount: i.amount });
    }
    return { ...classifyRewardTable(table), items };
  });
}

/** Points are pixels in a 160-step map, so a tenth of one is finer than the art. */
const tenth = (n: number) => Math.round(n * 10) / 10;

/**
 * A spawn record's pixel on its map, or null when the map's tables aren't
 * known, the stage isn't drawn on it, or the point lands off the art.
 */
function spawnPoint(
  map: MapLayout | undefined,
  stage: number,
  x: number | undefined,
  z: number | undefined,
): EmittedSpawnPoint | null {
  if (!map || x === undefined || z === undefined) return null;
  const area = areaOfStage(map, stage);
  if (area === null) return null;
  const pixel = projectToMap(map, area, x, z);
  if (!pixel || !map.onArt(pixel[0], pixel[1])) return null;
  return { area, x: tenth(pixel[0]), y: tenth(pixel[1]) };
}

/** The map a quest is on, from its header's map ID. */
function questMap(maps: MapLayouts | undefined, mapId: number): MapLayout | undefined {
  return maps?.get(mapId);
}

/** Dedupes exact-duplicate (monster, quantity, power) rows — `LargeMonTable`s are occasionally repeated verbatim, same as small monster tables (see dedupeSmallMonsters). */
function dedupeLargeMonsters(
  spawns: (MonsterSpawn & { stage: number })[],
  header: Pick<ParsedQuest["header"], "statTable" | "monSizeModifier" | "sizeVariation">,
  multipliers?: MultiplierLookup,
  sizes?: SizeTables,
  map?: MapLayout,
): EmittedMonsterSpawn[] {
  const names = getNameResolver();
  const byKey = new Map<string, EmittedMonsterSpawn>();
  const seenPoints = new Set<string>();
  const out: EmittedMonsterSpawn[] = [];
  for (const spawn of spawns) {
    const monster = names.resolve("emID", spawn.monsterId);
    if (!monster) continue;
    const key = `${monster}:${spawn.quantity}:${spawn.power}`;
    let entry = byKey.get(key);
    if (!entry) {
      const row = multipliers?.(spawn.monsterId, header.statTable, spawn.power);
      const crowns =
        sizes && crownChances(sizes, spawn.monsterId, header.monSizeModifier, header.sizeVariation);
      entry = {
        monsterId: spawn.monsterId,
        monster,
        quantity: spawn.quantity,
        power: spawn.power,
        ...(row ? { multipliers: row } : {}),
        ...(crowns ? { crown_chances: crowns } : {}),
      };
      byKey.set(key, entry);
      out.push(entry);
    }
    const point = spawnPoint(map, spawn.stage, spawn.x, spawn.z);
    if (!point) continue;
    const pointKey = `${point.area}:${point.x}:${point.y}`;
    // A repeated table has the same positions; keep each point once.
    if (seenPoints.has(`${key}|${pointKey}`)) continue;
    seenPoints.add(`${key}|${pointKey}`);
    (entry.spawns ??= []).push(point);
  }
  return out;
}

/** The quantity the game gives a species that keeps spawning (554 spawn records on disc, against at most 20 for the rest). */
const ENDLESS_QUANTITY = 99;

/**
 * Small-monster spawn tables are frequently repeated across several
 * `SmallMonIndex` entries (real quests seen with the *entire* zone list
 * pointing at the same records 2x+ — see `readSmallMonsters`'s docs). Those
 * repeats are dropped (same zone, same record address), then one row per
 * species remains: the largest quantity in any single zone, and the total
 * across the quest's distinct spawn tables.
 */
function dedupeSmallMonsters(
  tables: SmallMonsterTable[],
  map?: MapLayout,
): EmittedSmallMonsterSpawn[] {
  const names = getNameResolver();
  const seen = new Set<string>();
  const stats = new Map<string, { id: number; max: number; total: number; endless: boolean }>();
  // Kept apart from `stats` so adding positions leaves the species order as it was.
  const points = new Map<string, Map<string, EmittedSmallSpawnPoint>>();
  for (const table of tables) {
    const key = `${table.stageId}:${table.dataPtr}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const inTable = new Map<string, { id: number; quantity: number; endless: boolean }>();
    for (const spawn of table.monsters) {
      const monster = names.resolve("emID", spawn.monsterId);
      if (!monster) continue;
      const entry = inTable.get(monster) ?? { id: spawn.monsterId, quantity: 0, endless: false };
      if (spawn.quantity === ENDLESS_QUANTITY) entry.endless = true;
      else entry.quantity += spawn.quantity;
      inTable.set(monster, entry);

      const point = spawnPoint(map, table.stageId, spawn.x, spawn.z);
      if (!point) continue;
      const speciesPoints = points.get(monster) ?? new Map<string, EmittedSmallSpawnPoint>();
      points.set(monster, speciesPoints);
      const endless = spawn.quantity === ENDLESS_QUANTITY;
      const pointKey = `${point.area}:${point.x}:${point.y}:${spawn.quantity}`;
      if (!speciesPoints.has(pointKey))
        speciesPoints.set(pointKey, {
          ...point,
          quantity: spawn.quantity,
          ...(endless ? { endless: true as const } : {}),
        });
    }
    for (const [monster, { id, quantity, endless }] of inTable) {
      const row = stats.get(monster) ?? { id, max: 0, total: 0, endless: false };
      row.max = Math.max(row.max, quantity);
      row.total += quantity;
      row.endless ||= endless;
      stats.set(monster, row);
    }
  }
  return [...stats.entries()].map(([monster, { id, max, total, endless }]) => {
    const speciesPoints = points.get(monster);
    return {
      monsterId: id,
      monster,
      max_quantity: max,
      total_quantity: total,
      ...(endless ? { endless: true as const } : {}),
      ...(speciesPoints && speciesPoints.size > 0 ? { spawns: [...speciesPoints.values()] } : {}),
    };
  });
}

/** An item's name, or an error: a loadout without one would lose it silently. */
function arenaItemName(questId: number, id: number): string {
  const name = getNameResolver().resolve("ItemID", id);
  if (name === null) throw new Error(`quest ${questId}: arena set item ${id} has no name`);
  return name;
}

/**
 * The u16 after the ID is an armor piece's upgrade level and a bowgun's
 * attachment bits (`attachments`, on any ranged weapon). It's 0 on every
 * melee weapon on the disc; anything else there is kept as `level`.
 */
function arenaLevel(e: ArenaEquipment): Pick<EmittedArenaEquipment, "level" | "attachments"> {
  if (e.slot === "ranged") return e.level === 0 ? {} : { attachments: e.level };
  if (e.slot !== "melee" || e.level !== 0) return { level: e.level };
  return {};
}

function emitArenaSets(questId: number, sets: ArenaSet[]): EmittedArenaSet[] {
  const names = getNameResolver();
  return sets.map((set) => ({
    players: set.players,
    point_multiplier: set.pointMultiplier,
    equipment: set.equipment.map((e) => ({
      slot: e.slot,
      id: e.id,
      name: names.resolve(EQUIPMENT_NAME_TABLES[e.slot], e.id),
      ...arenaLevel(e),
      decorations: e.decorations.map((d) => arenaItemName(questId, d)),
      decorationIds: [...e.decorations],
    })),
    items: set.items.map((i) => ({
      itemId: i.itemId,
      item: arenaItemName(questId, i.itemId),
      amount: i.amount,
    })),
  }));
}

/**
 * `targetId`/`targetNum` name the quest's primary hunt/capture objective —
 * null when there isn't a single specific target (`targetNum === 0`, or
 * `targetId` doesn't resolve to a real monster, e.g. Treasure Hunting
 * quests, which reuse this field for something else entirely: real values
 * like 928 are far outside emID's 90-entry range).
 */
function resolveTarget(targetId: number, targetNum: number): EmittedQuestTarget | null {
  if (targetNum <= 0) return null;
  const monster = getNameResolver().resolve("emID", targetId);
  return monster ? { monsterId: targetId, monster, amount: targetNum } : null;
}

/**
 * Maps one parsed `.mib` quest to the `data/quests/*.json` shape, or null for
 * an unused/disabled quest slot or a quest on no board (see `questHub`).
 * Large monsters get their stat multipliers from `multipliers`, the quest
 * its `monster_size` from `sizes`, and monsters their map positions from
 * `maps`, if each is given.
 */
export function emitQuest(
  parsed: ParsedQuest,
  multipliers?: MultiplierLookup,
  sizes?: SizeTables,
  maps?: MapLayouts,
): EmittedQuest | null {
  if (isPlaceholderQuest(parsed)) return null;
  const { header } = parsed;
  const hub = questHub(header.questId);
  if (!hub) return null;
  const map = questMap(maps, header.map);

  return {
    id: header.questId,
    hub,
    rank: questRank(hub, header.rank),
    stars: header.questStars,
    map: resolveMapName(header.map),
    fee: header.fee,
    reward: header.reward,
    penalty: header.penalty,
    clear_points: header.clearPoints,
    // Raw ticks -> minutes: confirmed exact (no remainder) against every
    // real sample checked, e.g. quest ID 1's timeLimit=90000 -> 50 minutes.
    time_limit_minutes: Math.round(header.timeLimit / 1800),
    target: resolveTarget(header.targetId, header.targetNum),
    supplies: resolveSupplies(parsed.supplies),
    reward_tables: resolveRewardTables(parsed.rewards),
    large_monsters: dedupeLargeMonsters(parsed.largeMonsters, header, multipliers, sizes, map),
    monster_size: monsterSize(parsed, sizes),
    small_monsters: dedupeSmallMonsters(parsed.smallMonsters, map),
    ...(parsed.arenaSets.length > 0
      ? { arena_sets: emitArenaSets(header.questId, parsed.arenaSets) }
      : {}),
    title: parsed.strings?.title ?? null,
    goal: parsed.strings?.goal ?? null,
    details: parsed.strings?.details ?? null,
    fail: parsed.strings?.fail ?? null,
    client: parsed.strings?.client ?? null,
    requires: QUEST_PREREQUISITES[header.questId] ?? null,
    urgent: URGENT_QUESTS.has(header.questId),
    ...((header.questType & KEY_QUEST_FLAG) !== 0 ? { key: true as const } : {}),
    scales_flinch: (header.questType & FLINCH_SCALING_FLAG) !== 0,
    ...(JAPAN_ONLY_QUESTS.has(header.questId) ? { japan_only: true as const } : {}),
  };
}

export const QUEST_HUB_TO_FILE: Record<QuestHub, string> = {
  village: "quests/village.json",
  guild: "quests/guild.json",
  "training-school": "quests/training-school.json",
  "treasure-hunting": "quests/treasure-hunting.json",
  event: "quests/event.json",
  challenge: "quests/challenge.json",
};

/** Boards whose quests are downloaded, not on the disc: no file without them, so an extract without `--dlc` leaves `data/` alone. */
export const DOWNLOADED_HUBS: ReadonlySet<QuestHub> = new Set(["event", "challenge"]);

/** Maps every parsed quest into the `data/quests/*.json`-shaped output, grouped by hub, dropping unused slots. */
export function emitQuestsFile(
  parsedQuests: ParsedQuest[],
  multipliers?: MultiplierLookup,
  sizes?: SizeTables,
  maps?: MapLayouts,
): Record<string, { quests: EmittedQuest[] }> {
  const byHub: Record<QuestHub, EmittedQuest[]> = {
    village: [],
    guild: [],
    "training-school": [],
    "treasure-hunting": [],
    event: [],
    challenge: [],
  };
  for (const parsed of parsedQuests) {
    const emitted = emitQuest(parsed, multipliers, sizes, maps);
    if (emitted) byHub[emitted.hub].push(emitted);
  }

  const output: Record<string, { quests: EmittedQuest[] }> = {};
  for (const hub of Object.keys(byHub) as QuestHub[]) {
    if (DOWNLOADED_HUBS.has(hub) && byHub[hub].length === 0) continue;
    // The Japan-only downloads are read after the rest.
    if (DOWNLOADED_HUBS.has(hub)) byHub[hub].sort((a, b) => a.id - b.id);
    output[QUEST_HUB_TO_FILE[hub]] = { quests: byHub[hub] };
  }
  return output;
}
