/**
 * The endless hunts (`quests.endless`): a quest for each rank on the Guild's
 * boards, Low Rank 5★, High Rank 8★ and G★3, where large monsters keep
 * coming, one at a time, until the hunter ends the quest; the longer the run,
 * the more each hunt pays, the shorter the clock and the fewer the supplies. Blob code runs it (`blob/endless.c`, on
 * the code loader's quest load, quest frame, HUD and rewards hooks); this
 * file builds what it reads from the disc's quests and adds the quest's
 * board record.
 *
 * - The quests: IDs no quest uses, put on their star's Guild list by the
 *   blob (`quest-lists.ts`) and on its `levelN.mib` here. The game keeps
 *   clear flags for 2238 and 3235 (as randomfu's Unknown Monster quests use
 *   2237 and 3234), but for no spare Low Rank ID: its lookup (EU 0x0884FDC4)
 *   returns 0xFFFF for 1221 and the flag is left alone, so clearing that one
 *   isn't remembered. Each file is a plain hunt of its rank on the Jungle at
 *   night (the template), rewritten by the blob after each load.
 * - The monsters: every large monster the disc's quests start on that map
 *   and the rank's quests have, but elder dragons and those with stat tables
 *   of their own (Fatalis, the siege monsters), and the Vespoid Queen. Each
 *   comes at a point the disc starts it at there, at the level the rank's
 *   quests near its star give it with the template's stat table, with the
 *   rewards of a quest of the rank that hunts it.
 * - Memory: the game sets aside room for a track's monsters when it loads
 *   the quest, sized for the largest model (DATA.BIN `emmodel/emNN.pac`) and
 *   the largest of its second sound file (a table in `game_task`, `SOUND`).
 *   The blob queues the pool's largest of each at the load.
 */
import { decodeObjects } from "../blob/link.js";
import { ENDLESS_OBJECTS } from "../blob/endless-object.js";
import type { Edits } from "../edits.js";
import { addBoardRecord, type NewRecord } from "../game/board-add.js";
import { RECORD_HEADER_SIZE, RECORD_QUEST_ID, align } from "../game/board.js";
import { HUNT_FLAGS, SLAY_FLAGS, setGoals } from "../game/goals.js";
import type { GameData, LoadedQuest } from "../game/load.js";
import { FEE, PENALTY, QUEST_TYPE, REWARD } from "../game/quest-fields.js";
import { collectRewardLists } from "../game/monster-rewards.js";
import {
  readSpawns,
  START_POSITION_OFFSET,
  START_ROTATION_OFFSET,
  START_STAGE_OFFSET,
} from "../game/spawns.js";
import { BAND_NAMES, questTier, type Band } from "../game/tiers.js";
import type { LocaleBundle } from "../locale.js";
import { questHub } from "mhfu-extract/src/emit/quests.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { monsterNames, type MonsterNames } from "../names.js";
import type { Report } from "../report.js";
import { findImports, SYSTEM_TIME_LOW_NID } from "./code-loader.js";
import { findQuestLoadSites, type HookSites } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import { findUnique, hiLo, jumpTarget, maskImmediates, type Segment } from "./mips.js";
import { findKeyQuestSites } from "./key-quests.js";
import { findMonsterExterns } from "./monster-hp.js";
import { prepareCombine } from "./combine.js";
import { prepareEndlessGrid } from "./endless-grid.js";
import { findQuestInfo } from "./endless-info.js";
import { findSoundExterns } from "./send-all.js";
import { boardList, listIndex } from "./quest-lists.js";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { CARD_ART_SPRITE, CARD_SHEET, drawCardArt, HOURGLASS, type CardArt } from "./card-art.js";
import {
  locateMonsterChunks,
  MONSTER_CHUNK_SIZE,
  MULTIPLIER_SET_OFFSET,
} from "mhfu-extract/src/monsters/hitzones.js";
import type { RewardTable, SupplyItem } from "mhfu-extract/src/quests/parser.js";
import { Writer } from "mhfu-extract/src/quests/document.js";

/** The Jungle at night. */
export const MAP = 20;

export interface QuestText {
  title: string;
  goal: string;
  fail: string;
  details: string;
  monsters: string;
  client: string;
}

export interface EndlessQuest {
  band: Band;
  id: number;
  board: "guild";
  /** The board's star list (1-11; Guild 9-11 are G★1-3). */
  star: number;
  /** The header's star byte. */
  stars: number;
  level: string;
  /** The contract fee: a run pays far more than a hunt, so it costs far more (about 11 times the star's usual). */
  fee: number;
  text: QuestText;
  /** The quest card's top line, in place of its type ("Hunting Quest"): at most 20 characters, as the game's longest. */
  label: string;
  /**
   * The sprites the card's top and bottom rows show, in place of the quest
   * type's (a Hunting Quest's alternate 432 and 433): one, or two that
   * alternate, each a sprite of the HUD's table (380-526 seen on EU) or new
   * art on the card's sheet (`card-art.ts`), or null for the type's own.
   */
  border: readonly [BorderSprite] | readonly [BorderSprite, BorderSprite] | null;
}

export type BorderSprite = number | CardArt;

/** The card's top line for all three. */
const LABEL = "Endless Hunt";

const FAIL = "3 faints or Time Over\n(keeps a third)";
const MONSTERS = "Large monsters";
const GOAL = "Hunt as many Large\nMonsters as possible";

/** The three, by rank. Text lines are at most 28 characters, as the game's own. */
export const QUESTS: readonly EndlessQuest[] = [
  {
    band: "low",
    id: 1221,
    board: "guild",
    star: 5,
    stars: 5,
    level: "mission_jpn/level5.mib",
    fee: 6000,
    label: LABEL,
    border: [HOURGLASS],
    text: {
      title: "Wild Turf War",
      goal: GOAL,
      fail: FAIL,
      details:
        "Monsters in the region\nare suddenly fighting over\nterritory! If we don't thin\n" +
        "them out, they'll overrun\nthe trade routes. Hunt what\nyou can and we'll bring\n" +
        "supplies as long as we dare!",
      monsters: MONSTERS,
      client: "Worried Merchant",
    },
  },
  {
    band: "high",
    id: 2238,
    board: "guild",
    star: 8,
    stars: 8,
    level: "mission_jpn/level8.mib",
    fee: 10000,
    label: LABEL,
    border: [HOURGLASS],
    text: {
      title: "Stampede!!",
      goal: GOAL,
      fail: FAIL,
      details:
        "Our scouts report a massive,\nunprovoked, migration\nstraight through this area.\n" +
        "The environmental effects\ncould be devastating! Hold\nthe perimeter.",
      monsters: MONSTERS,
      client: "Guild Field Commander",
    },
  },
  {
    band: "g",
    id: 3235,
    board: "guild",
    star: 11,
    stars: 11,
    level: "mission_jpn/level11.mib",
    fee: 25000,
    label: LABEL,
    border: [HOURGLASS],
    text: {
      title: "Apex Gathering",
      goal: GOAL,
      fail: FAIL,
      details:
        "The oldest wyverns are all\nconverging here, not to\nflee, but to conquer. We\n" +
        "will try to supply you for\nas long as we can, show them\nyour worth!",
      monsters: MONSTERS,
      client: "Guild Master",
    },
  },
];

export const textStrings = (t: QuestText) => [
  t.title,
  t.goal,
  t.fail,
  t.details,
  t.monsters,
  t.client,
];

/** The card's top line fits in the game's longest ("Epic Hunting Quest" and the like). */
const LABEL_MAX = 20;

/**
 * The bytes the blob writes after the template: the strings, six pointers,
 * seven languages (`write_text` in endless.c), then the waves' species list.
 */
export const textBytes = (t: QuestText) =>
  align(Buffer.byteLength(textStrings(t).join("\0") + "\0", "utf8")) + 6 * 4 + 7 * 4 + 4 * 4;

/** Why a quest's text doesn't fit where the blob puts it, or null. */
export function textProblem(q: EndlessQuest): string | null {
  const bytes = textBytes(q.text);
  if (bytes > TAIL_BYTES)
    return `its text takes ${bytes} bytes, more than the ${TAIL_BYTES} it has`;
  if ([...q.label].length > LABEL_MAX) return `its label is over ${LABEL_MAX} characters`;
  return null;
}

/** Where `endlessTest` puts them instead: first on the Village Chief's 6★ board, as the test save's chief opens it. */
export const TEST_SLOT = { board: "village", star: 6, level: "mission_jpn/level6.mib" } as const;

/** Elder dragons (Kushala Daora, Chameleos, Teostra, Lunastra, Lao-Shan Lung and Ashen, Yama Tsukami) and the Vespoid Queen. */
export const LEFT_OUT = new Set([54, 59, 56, 57, 12, 13, 26, 80]);
/** The stat multiplier set of large monsters (`emChunk +0x14F`); Fatalis and the siege monsters have others. */
const LARGE_SET = 1;
/** emChunk +0x5C bit 2, which a large monster record's +0x35 copies. */
const SMALL_FLAG_OFFSET = 0x5c;

/** questType bits (the decomp's MissionFlag). */
const SLAYING = 1 << 0;
const HUNTING = 1 << 2;
const SPECIAL = (1 << 18) | (1 << 19) | (1 << 21) | (1 << 22) | (1 << 23) | (1 << 24);
/** Reward table kinds. */
const MAIN = 0x8000;
const EXTRA = 0x8001;
/** The loader's buffer: the quest, then what the blob adds after it. */
const QUEST_MAX = 0x6800;
/** What the blob writes after the template: its text and the waves' species list, at most. */
const TAIL_BYTES = 1024;
/** The reward set buffer in the blob (`tables` in endless.c). */
const SET_ROOM = 1024;
const SETS_PER_SPECIES = 3;

/**
 * The sound files' table: `andi $3, $17, 0xFF; sll; addu; sll; lui $2, hi;
 * addiu $2, $2, lo; addu; lhu $20, 0($2)`, the second of a monster's three
 * DATA.BIN indexes (EU 0x08872160, table 0x09BD8400 in game_task).
 */
const SOUND_SIGNATURE = [
  0x322300ff, 0x00031040, 0x00431021, 0x00021840, 0x3c020000, 0x24420000, 0x00431021, 0x94540000,
];
const SOUND_BYTES = 6;
const SOUND_FILE = 2;

/** The sound files' table (a game_task address), or why it can't be found. */
export function findSoundTable(eboot: Buffer, segment: Segment): number | string {
  const [at] = findUnique(eboot, segment, [SOUND_SIGNATURE.map(maskImmediates)], maskImmediates);
  if (at == null) return "this EBOOT's monster sound files don't match";
  const word = (k: number) => eboot.readUInt32LE(segment.offset + (at - segment.vaddr) + k * 4);
  return hiLo(word(4), word(5));
}

/**
 * Where a quest's start gives it its seed (EU 0x0886993C): online, the 15
 * bytes everyone on the quest was sent (EU 0x08A62C8C), else its own rolls.
 * `lui; lw` the network state, `lui; addu; lw` its online word, `andi 1; sltu;
 * bnezl; lui $a2`, the offline loop, then `addiu $a2` and the copy.
 */
const SEED_SIGNATURE = [
  0x3c020000, 0x8c430000, 0x3c020000, 0x00621021, 0x8c420000, 0x30420001, 0x0002102b, 0x54400000,
  0x3c060000, 0x00008021, 0x3c020000, 0x8c440000, 0x0c000000, 0x00002821, 0x02301821, 0xa0620000,
  0x26100001, 0x2a02000f, 0x14400000, 0x00000000, 0x10000000, 0x00000000, 0x00002821, 0x24c60000,
  0x90c30000, 0x02252021, 0x24a50005, 0xa0830000,
];

/** The seed everyone on an online quest shares, and how to tell it's online; or why they can't be found. */
export function findPartySeed(eboot: Buffer, segment: Segment): Record<string, number> | string {
  const [at] = findUnique(eboot, segment, [SEED_SIGNATURE.map(maskImmediates)], maskImmediates);
  if (at == null) return "this EBOOT's quest seed doesn't match";
  const word = (k: number) => eboot.readUInt32LE(segment.offset + (at - segment.vaddr) + k * 4);
  return {
    rf_endless_net: hiLo(word(0), word(1)),
    // An offset, not an address: the blob reads it as a number.
    rf_endless_net_online: hiLo(word(2), word(4)),
    rf_endless_net_seed: hiLo(word(8), word(23)),
  };
}

export interface Species {
  em: number;
  level: number;
  /** emChunk +0x5C bit 2. */
  small: number;
  starts: { stage: number; rotation: number; x: number; y: number; z: number }[];
  sets: RewardTable[][];
  name: string;
  model: number;
  sound: number;
}

export interface EndlessTables {
  quest: EndlessQuest;
  template: LoadedQuest;
  payload: Buffer;
  /** Where the blob writes the waves: the template's text, which the quest doesn't use once it's rewritten. */
  waves: number;
  species: Species[];
  /** Indexes in `species` of the largest model and sound. */
  pads: [number, number];
  fee: number;
  reward: number;
  penalty: number;
  pay: number;
  supplies: [SupplyItem[], SupplyItem[], SupplyItem[]];
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const kinds = (rewards: RewardTable[], allowed: number[]) =>
  rewards.some((t) => t.unkn1 === MAIN) && rewards.every((t) => allowed.includes(t.unkn1));

/** The bytes `write_set` in endless.c needs for a set. */
export const setBytes = (set: readonly RewardTable[]) =>
  set.length * 8 + 4 + set.reduce((n, t) => n + t.items.length * 6 + 6, 0);

/** The supply box, then half and a little, from the template's (Maps left out: the hunter has one). */
export function supplyLists(template: readonly SupplyItem[]): EndlessTables["supplies"] {
  const MAP = 863;
  const FIRST_AID = 864;
  const RATION = 865;
  const full = template.filter((s) => s.itemId !== MAP && s.amount > 0).slice(0, 32);
  const seen = new Map<number, number>();
  const half = full.filter((s) => {
    const n = (seen.get(s.itemId) ?? 0) + 1;
    seen.set(s.itemId, n);
    const of = full.filter((x) => x.itemId === s.itemId).length;
    return n <= Math.ceil(of / 2);
  });
  const small = [
    { itemId: FIRST_AID, amount: 3 },
    { itemId: RATION, amount: 2 },
  ];
  return [full, half, small];
}

/**
 * The bytes a quest file's text takes (its strings, their pointer blocks and
 * the language table), 4-aligned, if nothing else the header points at is in
 * among them.
 */
export function textRoom(payload: Buffer): { start: number; end: number } | null {
  const STRINGS = 96;
  const LANGS = 7;
  const FIELDS = 6;
  const langs = payload.readUInt32LE(STRINGS);
  if (langs === 0 || langs + LANGS * 4 > payload.length) return null;
  let start = langs;
  let end = langs + LANGS * 4;
  const blocks = new Set<number>();
  for (let k = 0; k < LANGS; k++) {
    const block = payload.readUInt32LE(langs + k * 4);
    if (block !== 0) blocks.add(block);
  }
  for (const block of blocks) {
    if (block + FIELDS * 4 > payload.length) return null;
    start = Math.min(start, block);
    end = Math.max(end, block + FIELDS * 4);
    for (let k = 0; k < FIELDS; k++) {
      const at = payload.readUInt32LE(block + k * 4);
      if (at === 0) continue;
      const nul = payload.indexOf(0, at);
      if (at >= payload.length || nul < 0) return null;
      start = Math.min(start, at);
      end = Math.max(end, nul + 1);
    }
  }
  start = align(start);
  end &= ~3;
  // Nothing else the header points at may be in there (its pointers are at 8-0x24).
  for (let off = 8; off <= 0x24; off += 4) {
    const v = payload.readUInt32LE(off);
    if (v >= start && v < end) return null;
  }
  return start >= 0x80 && end > start ? { start, end } : null;
}

/** Everything the blob's tables hold, from the quests as `edits` has them. */
export function endlessTables(
  game: GameData,
  edits: Edits,
  soundTable: number,
  monsterName: MonsterNames,
  quest: EndlessQuest,
): EndlessTables | string {
  const rank = BAND_NAMES[quest.band];
  const ovl = game.gameTask.ovl;
  const chunks = locateMonsterChunks(ovl);
  if (!chunks) return "game_task's monster table wasn't found";
  const chunk = (em: number) => chunks.offset + em * MONSTER_CHUNK_SIZE;
  const setOf = (em: number) => ovl.reader.s8(chunk(em) + MULTIPLIER_SET_OFFSET);

  const all = game.quests.flatMap((quest) => {
    const tier = questTier(quest.parsed);
    if (!tier) return [];
    const payload = edits.questNow(quest);
    return [{ quest, tier, payload, spawns: readSpawns(payload, quest.parsed.header) }];
  });
  const ranked = all.filter((q) => q.tier.band === quest.band && q.quest.parsed.header.rank !== 0);
  // The template, levels and pay are the Guild's (Low Rank has Village quests too, on a gentler scale).
  const guild = ranked.filter((q) => questHub(q.quest.parsed.header.questId) === "guild");
  const speciesOf = (q: (typeof all)[number]) => new Set(q.spawns.large.map((s) => s.monsterId));

  // The template: a plain hunt of the rank, of one large monster on the map, the most stars.
  const templates = guild.filter((q) => {
    const { header } = q.quest.parsed;
    if (header.map !== MAP || speciesOf(q).size !== 1) return false;
    if (!(header.questType & (HUNTING | SLAYING)) || header.questType & SPECIAL) return false;
    if (q.spawns.large.some((s) => s.quantity !== 1) || header.targetNum !== 1) return false;
    const goals = setGoals(q.payload);
    if (goals.length !== 1 || (goals[0]!.flags !== HUNT_FLAGS && goals[0]!.flags !== SLAY_FLAGS)) {
      return false;
    }
    return kinds(q.quest.parsed.rewards, [MAIN, EXTRA]);
  });
  templates.sort(
    (a, b) =>
      b.quest.parsed.header.questStars - a.quest.parsed.header.questStars ||
      a.quest.parsed.header.questId - b.quest.parsed.header.questId,
  );
  const template = templates.find(
    (t) =>
      align(t.payload.length) + TAIL_BYTES <= QUEST_MAX &&
      textRoom(t.payload) !== null &&
      textRoom(t.payload)!.end - textRoom(t.payload)!.start >= WAVES_BYTES,
  );
  if (!template) return `no ${rank} hunt on the Jungle at night can be its template`;
  const header = template.quest.parsed.header;

  // Where each monster starts on the map, from every quest there.
  const starts = new Map<number, Species["starts"]>();
  for (const q of all) {
    if (q.quest.parsed.header.map !== MAP) continue;
    for (const { offset, monsterId } of q.spawns.large) {
      const p = q.payload;
      const point = {
        stage: p.readUInt16LE(offset + START_STAGE_OFFSET),
        rotation: p.readUInt32LE(offset + START_ROTATION_OFFSET),
        x: p.readFloatLE(offset + START_POSITION_OFFSET),
        y: p.readFloatLE(offset + START_POSITION_OFFSET + 4),
        z: p.readFloatLE(offset + START_POSITION_OFFSET + 8),
      };
      const list = starts.get(monsterId) ?? starts.set(monsterId, []).get(monsterId)!;
      if (!list.some((s) => JSON.stringify(s) === JSON.stringify(point))) list.push(point);
    }
  }

  // The monster's own drops at the rank, and its capture rewards as a quest's table.
  const sub = edits.dataFileNow(game.gameSub.index);
  const own = new Map<number, Set<number>>();
  const captures = new Map<number, RewardTable[]>();
  for (const list of collectRewardLists(game.gameSub.ovl)) {
    const items = list.entries.flatMap((entry, i) => {
      const at = list.offset + i * list.stride;
      const itemId = sub.readUInt16LE(at + 2);
      const amount = list.stride === 6 ? sub.readUInt16LE(at + 4) : 1;
      return itemId !== 0 ? [{ chance: entry.chance, itemId, amount }] : [];
    });
    for (const ref of list.refs) {
      if (ref.rank !== quest.band) continue;
      const drops = own.get(ref.emId) ?? own.set(ref.emId, new Set()).get(ref.emId)!;
      for (const item of items) drops.add(item.itemId);
      if (ref.source === "capture" && list.stride === 6 && items.length > 0) {
        captures.set(ref.emId, [{ unkn1: MAIN, unkn2: 0, itemsPtr: 0, items }]);
      }
    }
  }

  // Rewards: each quest of the rank of that monster alone gives a set; one
  // without one gets its capture rewards at the rank, or failing those the main
  // tables of quests it's met in alongside others. A set without any of the
  // monster's own drops is a quest's filler (Mystery Bone, Cricket, seeds:
  // Yian Kut-Ku's quests have nothing else), so it's left out.
  const solo = new Map<number, RewardTable[][]>();
  const shared = new Map<number, RewardTable[][]>();
  const add = (to: Map<number, RewardTable[][]>, em: number, set: RewardTable[]) => {
    const drops = own.get(em);
    if (!drops || !set.some((t) => t.items.some((i) => drops.has(i.itemId)))) return;
    const sets = to.get(em) ?? to.set(em, []).get(em)!;
    if (sets.length < SETS_PER_SPECIES && setBytes(set) <= SET_ROOM) sets.push(set);
  };
  for (const q of ranked) {
    const species = speciesOf(q);
    const { rewards } = q.quest.parsed;
    if (species.size === 1 && kinds(rewards, [MAIN, EXTRA])) add(solo, [...species][0]!, rewards);
    else if (species.size > 1) {
      const main = rewards.filter((t) => t.unkn1 === MAIN);
      if (main.length === 1) for (const em of species) add(shared, em, main);
    }
  }

  // Levels: what the rank's quests near its star give it with the template's stat table.
  const levelOf = (em: number) => {
    const with_ = (q: (typeof ranked)[number]) =>
      q.quest.parsed.header.statTable === header.statTable ? q.spawns.large : [];
    const near = guild
      .filter((q) => q.quest.parsed.header.questStars >= quest.stars - 1)
      .flatMap(with_)
      .filter((s) => s.monsterId === em);
    const any = guild.flatMap(with_).filter((s) => s.monsterId === em);
    const own = template.spawns.large[0]!.power;
    return near.length > 0
      ? median(near.map((s) => s.power))
      : any.length > 0
        ? median(any.map((s) => s.power))
        : own;
  };

  const files = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
  const soundAt = soundTable - ovl.loadBase;
  const sizeOf = (index: number | undefined) =>
    index !== undefined && index < game.dataBin.fileCount ? game.dataBin.lengthOf(index) : -1;
  const atRank = new Set(ranked.flatMap((q) => q.spawns.large.map((s) => s.monsterId)));
  const species: Species[] = [];
  for (const em of [...starts.keys()].sort((a, b) => a - b)) {
    if (LEFT_OUT.has(em) || setOf(em) !== LARGE_SET || !atRank.has(em)) continue;
    const capture = captures.get(em);
    const sets = solo.get(em) ?? (capture ? [capture] : (shared.get(em) ?? []));
    if (sets.length === 0) continue;
    const model = sizeOf(files.get(`emmodel/em${String(em).padStart(2, "0")}.pac`));
    const sound =
      soundAt >= 0 && soundAt + (em + 1) * SOUND_BYTES <= ovl.reader.buf.length
        ? sizeOf(ovl.reader.buf.readUInt16LE(soundAt + em * SOUND_BYTES + SOUND_FILE))
        : -1;
    if (model < 0 || sound < 0) continue;
    species.push({
      em,
      level: levelOf(em),
      small: (ovl.reader.buf[chunk(em) + SMALL_FLAG_OFFSET]! >> 2) & 1,
      starts: starts.get(em)!,
      sets,
      name: monsterName(em),
      model,
      sound,
    });
  }
  if (species.length < 2) return "too few large monsters on the Jungle at night";
  const largest = (by: (s: Species) => number) =>
    species.reduce((best, s, k) => (by(s) > by(species[best]!) ? k : best), 0);

  const money = guild.filter(
    (q) =>
      q.quest.parsed.header.questStars >= quest.stars - 1 &&
      (q.quest.parsed.header.questType & HUNTING) !== 0,
  );
  const reward = median(money.map((q) => q.quest.parsed.header.reward));
  return {
    quest,
    template: template.quest,
    payload: template.payload,
    waves: textRoom(template.payload)!.start,
    species,
    pads: [largest((s) => s.model), largest((s) => s.sound)],
    fee: quest.fee,
    reward,
    penalty: median(money.map((q) => q.quest.parsed.header.penalty)),
    pay: reward,
    supplies: supplyLists(template.quest.parsed.supplies),
  };
}

const DIR_MAGIC = 0x32444845; // "EHD2"
const DIR_BYTES = 8;
const DATA_MAGIC = 0x31444845; // "EHD1"
const DATA_BYTES = 64;
/** What the blob writes in the template's old text: six tables and five records. */
export const WAVES_BYTES = 6 * 16 + 5 * 64;
const SPECIES_BYTES = 20;
/** `MAX_QUESTS` in endless.c. */
const MAX_QUESTS = 3;

export interface BoardList {
  /** The board's list in the EBOOT. */
  list: number;
  /** Its index in the pointer table. */
  index: number;
}

/**
 * The blob's tables (`blob/endless.c`): a count, then a `struct data` per
 * quest, then what they point at, offsets from the start. None at all is the
 * reward grid on its own (Guild perks without the endless hunts).
 */
export function encodeEndless(quests: readonly { t: EndlessTables; list: BoardList }[]): Buffer {
  if (quests.length > MAX_QUESTS) throw new Error(`the blob takes up to ${MAX_QUESTS} quests`);
  const w = new Writer();
  w.fill(0, DIR_BYTES + quests.length * DATA_BYTES);
  w.patch32(0, DIR_MAGIC);
  w.patch32(4, quests.length);

  const sets = new Map<string, number>();
  const setAt = (rewards: RewardTable[]) => {
    const values = [rewards.length];
    for (const table of rewards) {
      values.push(table.unkn1, table.unkn2, table.items.length);
      for (const item of table.items) values.push(item.chance, item.itemId, item.amount);
    }
    const key = values.join(",");
    if (!sets.has(key)) {
      w.align(4);
      sets.set(key, w.pos);
      for (const v of values) w.u16(v);
    }
    return sets.get(key)!;
  };

  quests.forEach(({ t, list }, q) => {
    const base = DIR_BYTES + q * DATA_BYTES;
    w.align(4);
    const speciesAt = w.pos;
    w.fill(0, t.species.length * SPECIES_BYTES);

    const text = w.pos;
    // The quest's six strings, then the card's label.
    const strings = [...textStrings(t.quest.text), t.quest.label];
    w.bytes(Buffer.from(strings.map((s) => `${s}\0`).join(""), "utf8"));
    // Then the border's two sprites (sprite 0: the type's own), each with
    // the cell to draw it from (0xffff: its own).
    const border = t.quest.border ?? [0];
    for (const sprite of [border[0], border[1] ?? border[0]]) {
      if (typeof sprite === "number") {
        w.u16(sprite);
        w.u16(0xffff);
        w.u16(0xffff);
      } else {
        w.u16(CARD_ART_SPRITE);
        w.u16(sprite.at[0]);
        w.u16(sprite.at[1]);
      }
    }
    const supplies = t.supplies.map((items) => {
      w.align(4);
      const at = w.pos;
      w.u16(items.length);
      for (const s of items) {
        w.u16(s.itemId);
        w.u16(s.amount);
      }
      return at;
    });
    w.align(4);
    const record = w.pos;
    const first = t.template.parsed.header.largeMonPtr;
    const recordAt = t.payload.readUInt32LE(first + 12);
    w.bytes(t.payload.subarray(recordAt, recordAt + 60));

    const entries = t.species.map((s) => {
      w.align(4);
      const startsAt = w.pos;
      for (const p of s.starts) {
        w.u16(p.stage);
        w.u16(0);
        w.u32(p.rotation);
        w.f32(p.x);
        w.f32(p.y);
        w.f32(p.z);
      }
      const offsets = s.sets.map(setAt);
      w.align(4);
      const setsAt = w.pos;
      for (const o of offsets) w.u32(o);
      const nameAt = w.pos;
      w.bytes(Buffer.from(`${s.name}\0`, "utf8"));
      return { startsAt, setsAt, nameAt };
    });

    t.species.forEach((s, k) => {
      const at = speciesAt + k * SPECIES_BYTES;
      const e = entries[k]!;
      w.patch32(at, s.em | (s.level << 8) | (s.small << 16) | (s.starts.length << 24));
      w.patch32(at + 4, s.sets.length);
      w.patch32(at + 8, e.startsAt);
      w.patch32(at + 12, e.setsAt);
      w.patch32(at + 16, e.nameAt);
    });
    const h = t.template.parsed.header;
    [
      DATA_MAGIC,
      t.quest.id | (h.questId << 16),
      t.payload.length | (t.quest.stars << 16) | (t.species.length << 24),
      t.fee,
      t.reward,
      t.penalty,
      t.pay,
      list.list,
      list.index | (t.pads[0] << 16) | (t.pads[1] << 24),
      speciesAt,
      text,
      supplies[0]!,
      supplies[1]!,
      supplies[2]!,
    ].forEach((v, n) => w.patch32(base + n * 4, v));
    w.patch32(base + DATA_BYTES - 8, record);
    w.patch32(base + DATA_BYTES - 4, t.waves);
  });
  w.align(4);
  return w.done();
}

/** The board record: the template's header with the quest's ID, stars and money. */
export function endlessRecord(t: EndlessTables): NewRecord {
  const header = Buffer.from(t.payload.subarray(0x4c, 0x4c + RECORD_HEADER_SIZE));
  const field = (offset: number) => offset - 0x4c;
  const STORY = (1 << 25) | (1 << 26);
  header.writeUInt32LE((header.readUInt32LE(field(QUEST_TYPE)) & ~STORY) >>> 0, field(QUEST_TYPE));
  header.writeUInt32LE(t.fee, field(FEE));
  header.writeUInt32LE(t.reward, field(REWARD));
  header.writeUInt32LE(t.penalty, field(PENALTY));
  header.writeUInt16LE(t.quest.id, RECORD_QUEST_ID);
  header.writeUInt8(t.quest.stars, RECORD_QUEST_ID + 2);
  return { header, strings: textStrings(t.quest.text) };
}

const GRID_TITLE = "Bigger reward grid";
const TITLE = "Endless hunts";

const starName = (q: { star: number }) => (q.star > 8 ? `G★${q.star - 8}` : `${q.star}★`);

/**
 * The quest card's type line ("Hunting Quest"): the card (`key-quests.ts`)
 * reads the type's string ID from a table and gets its text, `lui $v0; sll
 * $v1, $s7, 1; addiu $v0; addu $v0, $v0, $v1; lhu $a1, 0($v0); lui $v0; jal
 * text; lw $a0, lo($v0)` (EU 0x09A8CBF0), then centres and prints it. The
 * blob answers that call with its own label for its quests, so it's centred
 * as the game's.
 */
const LABEL_SIGNATURE = [
  0x3c020000, 0x00171840, 0x24420000, 0x00431021, 0x94450000, 0x3c020000, 0x0c000000, 0x8c440000,
];
const LABEL_CALL = 6;
/** The `sll` of the quest's type, whose source register differs. */
const LABEL_TYPE = 1;
/** How far into the card the call is (EU 0x1B0). */
const LABEL_SCAN = 0x400;

/**
 * The card's top and bottom rows: a helper of the card's calls `rows(card,
 * kind)` (EU 0x09A8DA10, from 0x09A8D8DC) with the kind of the quest type,
 * and it draws a sprite from its table eight times along each, through
 * `draw(sprites, x, y, w, h, 0xff, 0xff, 0xff, 0x80, sprite)` (EU
 * 0x0882C11C) with each row's place from a layout (x, y, w, h, then the step
 * as an s32), a Hunting Quest's alternating two sprites. The blob draws the
 * rows itself for its quests, with their sprites.
 */
const BORDER_CALL_SIGNATURE = [
  0x02402021, 0x0c000000, 0x02202821, 0x00402821, 0x0c000000, 0x02402021,
];
const BORDER_CALL = 4;
const BORDER_FN_SIGNATURE = [
  0x27bdffd0, 0xafbf002c, 0xafb50028, 0xafb40024, 0xafb30020, 0xafb2001c, 0xafb10018, 0x7c051c20,
  0x24020005, 0x14620002, 0xafb00014, 0x24050002, 0x7c059420, 0x3c0209b0, 0x3c1409b0, 0x3c1309b0,
  0x00121840, 0x244249c0, 0x269447dc, 0x267347e8, 0x0000a821, 0x00438821, 0x24020002, 0x56420007,
  0x96220000, 0x32a20001, 0x50400004, 0x96220000, 0x96220000, 0x24420001, 0x3042ffff, 0x3050ffff,
  0x24020080, 0xafa20000, 0xafb00004, 0x8e830008, 0x240900ff, 0x3c02089d, 0x00750018, 0x86850000,
  0x8c44bbec, 0x96860002, 0x86870004, 0x00001812, 0x00a31021, 0x86880006, 0x3045ffff, 0x01205021,
  0x0e20b047, 0x01205821,
];

/**
 * The start of `draw` (EU 0x0882C11C), immediates masked: it finds the
 * sprite's record in the HUD's sprite table (EU 0x089391A8; 12-byte records
 * of s16 u, v, w, h, then u16 texture and set) from `lui` and `addiu` at
 * words 13 and 16.
 */
const DRAW_SIGNATURE = [
  0x27bdff80, 0xafbf002c, 0xafbe0028, 0xafb70024, 0xafb60020, 0xafb5001c, 0xafb40018, 0x00a0a021,
  0x8fa50084, 0xafb30014, 0xafb20010, 0x00051840, 0xafb1000c, 0x3c020894, 0x00651821, 0xafb00008,
  0x244291a8, 0x00031880, 0x00438021,
].map(maskImmediates);

export function findBorderCall(
  game: GameData,
  segment: Segment,
): { call: LoaderCall; externs: Record<string, number> } | string {
  const mismatch = "this game's quest card rows don't match";
  const ovl = game.lobbyTask.ovl;
  const buf = ovl.reader.buf;
  const masked = BORDER_CALL_SIGNATURE.map(maskImmediates);
  const fnMasked = BORDER_FN_SIGNATURE.map(maskImmediates);
  const matches = (at: number, sig: number[]) =>
    at >= 0 &&
    at + sig.length * 4 <= buf.length &&
    sig.every((w, k) => maskImmediates(buf.readUInt32LE(at + k * 4)) === w);
  const hits: number[] = [];
  for (let at = 0; at + masked.length * 4 <= buf.length; at += 4) {
    if (!matches(at, masked)) continue;
    const call = ovl.loadBase + at + BORDER_CALL * 4;
    const target = jumpTarget(buf.readUInt32LE(at + BORDER_CALL * 4), call);
    if (matches(target - ovl.loadBase, fnMasked)) hits.push(at);
  }
  if (hits.length !== 1) return mismatch;
  const call = ovl.loadBase + hits[0]! + BORDER_CALL * 4;
  const target = jumpTarget(buf.readUInt32LE(hits[0]! + BORDER_CALL * 4), call);
  const fn = target - ovl.loadBase;
  const at = (k: number) => buf.readUInt32LE(fn + k * 4);
  const draw = jumpTarget(at(48), target + 48 * 4);
  const drawAt = segment.offset + (draw - segment.vaddr);
  const word = (k: number) => game.eboot.readUInt32LE(drawAt + k * 4);
  if (
    draw < segment.vaddr ||
    draw + DRAW_SIGNATURE.length * 4 > segment.vaddr + segment.size ||
    DRAW_SIGNATURE.some((w, k) => maskImmediates(word(k)) !== w)
  )
    return "this game's sprite drawer doesn't match";
  return {
    call: { call, target, overlay: game.lobbyTask, site: "rf_endless_border_site" },
    externs: {
      rf_endless_border_top: hiLo(at(14), at(18)),
      rf_endless_border_bottom: hiLo(at(15), at(19)),
      rf_endless_border_sprites: hiLo(at(37), at(40)),
      rf_endless_border_draw: draw,
      rf_endless_sprite_table: hiLo(word(13), word(16)),
    },
  };
}

export function findLabelCall(game: GameData): { call: LoaderCall; record: number } | string {
  const ovl = game.lobbyTask.ovl;
  const buf = ovl.reader.buf;
  const card = findKeyQuestSites(buf, ovl.loadBase, game.eboot);
  if (typeof card === "string") return card;
  const start = card.card - ovl.loadBase;
  // The register with the quest's type is `$s7` on EU and US, `$s6` on JP.
  const line = (word: number, k: number) =>
    k === LABEL_TYPE ? (word & ~(0x1f << 16)) >>> 0 : maskImmediates(word);
  const masked = LABEL_SIGNATURE.map(line);
  const hits: number[] = [];
  for (let at = start; at < start + LABEL_SCAN && at + masked.length * 4 <= buf.length; at += 4) {
    if (masked.every((w, k) => line(buf.readUInt32LE(at + k * 4), k) === w)) hits.push(at);
  }
  if (hits.length !== 1) return "this game's quest card type line doesn't match";
  const call = ovl.loadBase + hits[0]! + LABEL_CALL * 4;
  return {
    call: {
      call,
      target: jumpTarget(buf.readUInt32LE(hits[0]! + LABEL_CALL * 4), call),
      overlay: game.lobbyTask,
      site: "rf_endless_label_site",
    },
    record: card.externs.rf_card_record!,
  };
}

/** The card sheet's DATA.BIN file, once its art is known to fit. */
function cardSheet(game: GameData, edits: Edits): number | string {
  const index = [...loadFileList(game.region)].find(([, name]) => name === CARD_SHEET)?.[0];
  if (index === undefined || index >= game.dataBin.fileCount) return `${CARD_SHEET} is missing`;
  const art = drawCardArt(edits.dataFileNow(index));
  return typeof art === "string" ? art : index;
}

/** A quest's card rows without new art: the type's own, if they'd need it. */
const withoutArt = ({ t, list }: { t: EndlessTables; list: BoardList }) => ({
  t: t.quest.border?.some((s) => typeof s !== "number")
    ? { ...t, quest: { ...t.quest, border: null } }
    : t,
  list,
});

/** Applies localized text and card label from `bundle` to an endless quest, falling back to English. */
function localizeEndlessQuest(quest: EndlessQuest, bundle?: LocaleBundle): EndlessQuest {
  const tr = bundle?.quests?.[String(quest.id)];
  if (!tr) return quest;
  return {
    ...quest,
    label: tr.label || quest.label,
    text: {
      title: tr.title || quest.text.title,
      goal: tr.goal || quest.text.goal,
      fail: tr.fail || quest.text.fail,
      details: tr.details || quest.text.details,
      monsters: tr.monsters || quest.text.monsters,
      client: tr.client || quest.text.client,
    },
  };
}

/** What `quests.endless` adds, or why it can't go in. */
export function prepareEndless(
  game: GameData,
  edits: Edits,
  sites: HookSites,
  menus: Parameters<typeof prepareCombine>[1],
  test = false,
  /** Without them, only the bigger reward grid goes in, for the Guild perks' rewards. */
  quests = true,
  bundle?: LocaleBundle,
) {
  const { eboot } = game;
  const { segment } = sites;
  const questLoad = findQuestLoadSites(
    eboot,
    segment,
    game.lobbyTask.ovl.reader.buf,
    game.lobbyTask.ovl.loadBase,
    game.gameTask.ovl.reader.buf,
    game.gameTask.ovl.loadBase,
  );
  if (typeof questLoad === "string") return questLoad;
  const time = findImports(eboot, segment).get(SYSTEM_TIME_LOW_NID);
  if (time === undefined) return "this EBOOT doesn't import sceKernelGetSystemTimeLow";
  const text = findTextExterns(eboot, sites);
  if (typeof text === "string") return text;
  const monsters = findMonsterExterns(game.gameTask.ovl.reader.buf, game.gameTask.ovl);
  if (typeof monsters === "string") return monsters;
  const combine = prepareCombine(eboot, menus, game.lobbyTask);
  if (typeof combine === "string") return combine;
  const sound = findSoundTable(eboot, segment);
  if (typeof sound === "string") return sound;
  const seed = findPartySeed(eboot, segment);
  if (typeof seed === "string") return seed;
  const grid = prepareEndlessGrid(eboot, segment);
  if (typeof grid === "string") return grid;
  // The card's label, rows and art are the look of it: the quest goes in without them.
  const label = findLabelCall(game);
  const border = typeof label === "string" ? label : findBorderCall(game, segment);
  // So is the quest info screen's goal and money while a run is under way.
  const info = findQuestInfo(eboot, segment);
  const menuSound = findSoundExterns(eboot, segment);
  if (typeof menuSound === "string") return menuSound;

  // Each quest: its board, tables and record. One that can't go in is left out.
  const names = monsterNames(game);
  const skipped: string[] = [];
  let table: number | undefined;
  const placed = (quests ? QUESTS : []).flatMap((baseQuest) => {
    const quest = localizeEndlessQuest(baseQuest, bundle);
    const slot = { ...quest, ...(test ? TEST_SLOT : {}) };
    const fail = (why: string) => (skipped.push(`${quest.text.title}: ${why}`), []);
    const problem = textProblem(quest);
    if (problem) return fail(problem);
    const list = boardList(eboot, segment, slot);
    if (typeof list === "string") return fail(list);
    const board = game.boards.find((b) => b.path === slot.level);
    if (!board) return fail(`${slot.level} wasn't read`);
    if (board.records.some((r) => r.questId === quest.id)) {
      return fail(`${slot.level} already has quest ${quest.id}`);
    }
    const t = endlessTables(game, edits, sound, names, quest);
    if (typeof t === "string") return fail(t);
    table = list.table;
    return [
      { t, list: { list: list.list, index: listIndex(slot) }, board, record: endlessRecord(t) },
    ];
  });
  if (!quests) table = 0;
  if ((quests && placed.length === 0) || table === undefined) return skipped.join("; ");

  /** The board files with the records added, from the files as `e` has them by then. */
  const withRecords = (e: Edits) => {
    const files = new Map<number, Buffer>();
    for (const { board, record } of placed) {
      const out = addBoardRecord(files.get(board.index) ?? e.dataFileNow(board.index), record);
      if (typeof out === "string") return `${board.path}: ${out}`;
      files.set(board.index, out);
    }
    return files;
  };
  const checked = withRecords(edits);
  if (typeof checked === "string") return checked;
  const sheet = !quests
    ? "no endless hunts"
    : typeof border === "string"
      ? border
      : cardSheet(game, edits);
  const data = encodeEndless(typeof sheet === "string" ? placed.map(withoutArt) : placed);
  const where = (t: EndlessTables) =>
    `${t.quest.text.title} (Guild ${starName(t.quest)}, quest ${t.quest.id})`;
  const gridOnly: Report = {
    title: GRID_TITLE,
    notes: ["Rewards past 32 kinds of item are shown on a grid of smaller cells."],
    lines: [],
    summary: `${GRID_TITLE}: on`,
  };
  const report: Report = {
    title: TITLE,
    notes: [
      ...placed.map(
        ({ t }) => `${where(t)}: from quest ${t.template.parsed.header.questId}, ${t.fee}z fee.`,
      ),
      ...skipped.map((s) => `Left out: ${s}.`),
      typeof label === "string"
        ? `The quest card keeps the type's label: ${label}.`
        : `The quest card's label: "${LABEL}".`,
      typeof info === "string"
        ? `The quest info screen keeps the game's goal and money lines: ${info}.`
        : `The quest info screen shows "Large Monsters", the monsters hunted and the run's money.`,
      typeof sheet === "string"
        ? `The quest card keeps the type's rows: ${sheet}.`
        : `The quest card's top and bottom rows: an hourglass, drawn on ${CARD_SHEET} (DATA.BIN file ${sheet}).`,
      `${data.length} bytes of tables in the blob.`,
    ],
    lines: placed.map(({ t }) => ({
      where: where(t),
      text: `${t.species.length} monsters: ${t.species.map((s) => s.name).join(", ")}`,
    })),
    summary: `${TITLE}: on (${placed.map(({ t }) => `${t.quest.text.title}, ${t.species.length} monsters`).join("; ")})`,
  };
  return {
    data: { rf_endless_data: data, rf_endless_grid: grid.code },
    calls: [
      ...grid.calls,
      ...(typeof label === "string" || !quests ? [] : [label.call]),
      ...(typeof border === "string" || !quests ? [] : [border.call]),
      ...(typeof info === "string" || !quests ? [] : info),
    ],
    externs: {
      ...grid.externs,
      ...seed,
      ...(typeof label === "string" || !quests ? {} : { rf_endless_card_record: label.record }),
      ...(typeof border === "string" || !quests ? {} : border.externs),
      rf_sound: menuSound.rf_sound!,
      rf_sound_object: menuSound.rf_sound_object!,
      rf_game_task: game.gameTask.ovl.loadBase,
      rf_endless_lists: table,
      rf_endless_default_buf: questLoad.defaultBuffer,
      rf_endless_roll: sites.rewardRoll,
      rf_monsters: monsters.rf_monsters!,
      rf_window: text.rf_window!,
      rf_printer: text.rf_printer!,
      rf_print: text.rf_print!,
      rf_pouch_slot: combine.externs.rf_pouch_slot!,
      rf_save_object: combine.externs.rf_save_object!,
      sceKernelGetSystemTimeLow: time,
    },
    questLoad,
    report: quests ? report : gridOnly,
    /** Adds the board records onto the board files as they are by then. */
    patch: (e: Edits) => {
      const files = withRecords(e);
      if (typeof files === "string") throw new Error(files);
      for (const [index, out] of files) out.copy(e.dataFile(index));
      if (typeof sheet === "string") return;
      const art = drawCardArt(e.dataFileNow(sheet));
      if (typeof art === "string") throw new Error(art);
      art.copy(e.dataFile(sheet));
    },
  };
}

export const endlessObjects = () => decodeObjects(ENDLESS_OBJECTS);

export const endlessHunt: LoaderFeature = {
  title: TITLE,
  // The Guild perks' Victory Spoils shows its rewards on the endless hunts' bigger grid.
  on: (settings) => settings["quests.endless"] || settings["guild.perks"],
  prepare: ({ game, settings, edits, sites, menus, endlessTest, options }) => {
    if (typeof sites === "string") return sites;
    const quests = settings["quests.endless"];
    const found = prepareEndless(
      game,
      edits,
      sites,
      menus,
      endlessTest,
      quests,
      options.localeBundle,
    );
    if (typeof found === "string") return found;
    // The disc's choice + 1: an extern's address is never 0.
    const externs = { ...found.externs, rf_endless_test: endlessTest ? 2 : 1 };
    return { objects: endlessObjects(), ...found, externs };
  },
};
