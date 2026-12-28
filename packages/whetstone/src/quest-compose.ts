/**
 * A quest made from nothing but a map and the large monsters on it, for
 * Whetstone's server (`docs/online-hall.md`, "Making an event quest"):
 * monsters together that no quest on the disc puts together, as long as the
 * game can load them.
 *
 * Built as a quest document (mhfu-extract `quests/document.ts`):
 *
 * - **From a quest on the map** (the donor): what belongs to the map and
 *   rank, its gathering points and items, small monsters, supplies, script
 *   and header. The smallest Hunt or Slay quest on the map at the rank with
 *   large monsters and no objectives (the header's triggers, which switch
 *   small monsters on a kill of the donor's own), so the result fits a slot.
 * - **The large monsters**: one or two queues, as the game runs them. Each
 *   of the quest's spawn groups gives its first record to the first queue
 *   and its second to the second; a queue's next monster comes once the one
 *   before it is gone, and both queues' first monsters are out from the
 *   start. Each starts where a quest on the disc starts its kind on this map
 *   (`familyOf`), never two at one point; a monster with no such point
 *   isn't offered the map.
 * - **What the game can load at once**: two monsters out together need the
 *   same `emNN.ovl`, or one of them none (`OVERLAY_GROUPS`). With a second
 *   queue holding any monster with an overlay, every monster of both queues
 *   must share it; one queue alone may change overlays from monster to
 *   monster, as 21 quests on the disc do.
 * - **Goals**: up to two, each to hunt, slay or capture some of one kind of
 *   monster; all of them must be met. By default, each kind in the quest
 *   (two at most): hunted if the disc's quests ever hunt it (`goals.ts`),
 *   else slain.
 * - **Rewards**: the main list of a quest on the disc that hunts the first
 *   goal's monster at this rank, unless the spec gives its own. Its other
 *   lists aren't kept: an extra list (0x8001) or one paid on a condition,
 *   whose conditions aren't known well enough to carry to another goal.
 *   `rewardLists` writes every list instead (`RewardListSpec`), as many
 *   main lists as it likes: the game's reward roll (EU 0x0886F894) walks the
 *   tables in order and rolls each main list the same way, until the
 *   reward box's 16 quest slots are full.
 *
 * Text, terms and the rest are then `buildEventQuest`'s, so the result is a
 * plain quest with an event quest's ID.
 */
import {
  serializeQuest,
  type LargeGroup,
  type QuestDoc,
  type Spawn,
} from "mhfu-extract/src/quests/document.js";
import { MAP_NAMES } from "mhfu-extract/src/tables/quest-maps.js";
import {
  buildEventQuest,
  checkRewards,
  TEXT_LINES,
  type EventQuest,
  type EventQuestReward,
  type EventQuestSpec,
  appendSwarm,
  SWARM_MAX,
  type SwarmRequest,
} from "./event-quest.js";
import {
  CAPTURE_FLAGS,
  GOAL_ITEM,
  HUNT_FLAGS,
  SLAY_FLAGS,
  TYPE_HUNT,
  TYPE_SLAY,
} from "./game/goals.js";
import { familyOf, overlayOf, OVERLAY_GROUPS } from "./game/monster-families.js";
import { VESPOID_QUEEN } from "./game/species.js";
import { builtInMonsterNames, type MonsterNames } from "./names.js";

/** The header's rank byte, by the rank a spec names. */
export const RANKS = { low: 1, high: 2, g: 5 } as const;
export type Rank = keyof typeof RANKS;

/** A queue holds at most five monsters (a track's five entries). */
export const QUEUE_MAX = 5;
/** Two goal slots in the header. */
export const GOALS_MAX = 2;
/** Quest IDs from here on are unused copies, never a donor. */
const UNUSED_QUESTS = 30001;
const POWER_MAX = 31;
/**
 * The quest type's bit that keeps each monster's stat row as its record says
 * (EBOOT EU 0x08872BFC moves it at random within its band otherwise).
 */
const FIXED_ROWS = 0x4000;
/** `RewardTBL.Unkn1` of the main list. */
const REWARD_MAIN = 0x8000;
const QUANTITY_MAX = 5;
/** `RewardTBL.Unkn1` of an extra list (one pick) and of the elder dragons' Slay bonus. */
const REWARD_EXTRA = 0x8001;
const REWARD_SLAY = 1;
/**
 * The reward roll's draws (EU 0x0886F894): a main list's chance string is
 * ten bytes, its `draws` sure picks and then Luck's chances of more; a Slay
 * list's is EU 0x089A7F84, four sure picks and two at 22/32; an extra
 * list's one sure pick. Every pick goes in the next of the reward box's 16
 * quest slots, and the roll stops when they're full.
 */
export const MAIN_DRAWS_MAX = 10;
const SURE_PICKS = { main: 0, extra: 1, slay: 4 } as const;
export const QUEST_REWARD_SLOTS = 16;

export interface LargeMonster {
  /** An emID, or the monster's English name. */
  monster: number | string;
  /** Its stat row (0-31); by default the one the disc's quests at this rank give it most. */
  power?: number;
  /** The area (stage) it starts in; by default the first free point of its kind on the map. */
  area?: number;
  /** How many come, one after another, before the queue moves on (1-5; default 1). */
  quantity?: number;
}

/** A reward list `rewardLists` writes, in the order the game rolls them. */
export interface RewardListSpec {
  /**
   * - `main`: `draws` picks, the first always its first item, and Luck
   *   skills' chances of more, up to ten (0x8000). The first list must be one.
   * - `extra`: one pick (0x8001), as the disc's multi-monster hunts give a
   *   monster's material.
   * - `slay`: four picks and two chances of more once one of the quest's
   *   large monsters is slain: the elder dragon Slay quests' bonus list
   *   (condition 1).
   */
  kind: "main" | "extra" | "slay";
  /** A main list's sure picks (1-10). */
  draws?: number;
  items: EventQuestReward[];
}

export interface ComposeGoal {
  /** `hunt`: kill or capture; `slay`: kill; `capture`: capture only (a kill fails the quest). */
  kind: "hunt" | "slay" | "capture";
  monster: number | string;
  /** How many; by default every one of that kind in the quest. */
  count?: number;
}

export interface ComposeSpec extends Omit<EventQuestSpec, "text"> {
  /** A map ID or its name (`MAP_NAMES`, as "Volcano (Night)"). */
  map: number | string;
  rank: Rank;
  /** One or two queues of large monsters; a bare name or emID is the monster with its defaults. */
  large: (LargeMonster | number | string)[][];
  goals?: ComposeGoal[];
  /** Every reward list, in place of the one main list `rewards` sets. */
  rewardLists?: RewardListSpec[];
  /**
   * More of the first queue's first monster, out at once with the quest's
   * own (1-18; `blob/swarm.c`), around the middle of the area it starts in.
   * Each that comes out adds one to its goal, which counts only the quest's
   * own in the file, so a game without the blob's swarm can clear it.
   */
  swarm?: number;
  /** As `EventQuestSpec.text`; `title` and `details` are needed, and the rest default from the monsters and the donor. */
  text: EventQuestSpec["text"] & { title: string; details: string };
}

export interface ComposedQuest extends EventQuest {
  /** The quest the map's parts came from. */
  donor: number;
}

/** The disc's quests as documents (mhfu-extract `checkQuest`), the ones that can be rebuilt. */
export type DiscQuests = readonly QuestDoc[];

const RANK_BYTES = new Set<number>(Object.values(RANKS));
const isPlayable = (doc: QuestDoc) =>
  doc.header.questId < UNUSED_QUESTS && RANK_BYTES.has(doc.header.rank);

const species = (doc: QuestDoc) => doc.large.flatMap((g) => g.spawns);

/**
 * Where the large monsters of `docs`' quests on `map` start. A Vespoid Queen
 * that waits for Vespoids to be slain (`attr1`, record `+6`) does so high in
 * the air, over a place others start at on the ground: a composed quest has
 * her out from the start, so her point is at their height, as `outAtOnce`
 * (`patches/pact-added.ts`) has it. Left out where none starts there.
 */
function startsOn(docs: DiscQuests, map: number): Spawn[] {
  const starts = docs.filter((d) => d.header.map === map).flatMap(species);
  return starts.flatMap((s) => {
    if (s.monster !== VESPOID_QUEEN || s.attr1 === 0) return [s];
    const ground = starts.find(
      (o) => o.monster !== VESPOID_QUEEN && o.stage === s.stage && o.x === s.x && o.z === s.z,
    );
    return ground ? [{ ...s, y: ground.y }] : [];
  });
}

const goalFlags = (h: QuestDoc["header"]) => h.unk6c | (h.unk6d << 8) | (h.unk6e << 16);

function mapOf(map: number | string): number {
  if (typeof map === "number") {
    if (!MAP_NAMES[map]) throw new Error(`map ${map} isn't a map`);
    return map;
  }
  const found = Object.entries(MAP_NAMES).find(([, n]) => n.toLowerCase() === map.toLowerCase());
  if (!found)
    throw new Error(
      `map ${JSON.stringify(map)} isn't one of: ${Object.values(MAP_NAMES).join(", ")}`,
    );
  return Number(found[0]);
}

function monsterOf(
  monster: number | string,
  names: MonsterNames,
  known: ReadonlySet<number>,
): number {
  if (typeof monster === "number") {
    if (!known.has(monster))
      throw new Error(`monster ${monster} is no large monster in the disc's quests`);
    return monster;
  }
  const id = [...known].find((em) => names(em).toLowerCase() === monster.toLowerCase());
  if (id === undefined) throw new Error(`no large monster is called ${JSON.stringify(monster)}`);
  return id;
}

/** `text` broken into lines of at most `width`, or null if a word is longer. */
function wrap(text: string, width: number): string[] | null {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    if (word.length > width) return null;
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width)
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

const listed = (names: string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Makes a quest from `spec` with the disc's quests (`docs`) as the map's source; throws why it can't. */
export function composeQuest(
  docs: DiscQuests,
  spec: ComposeSpec,
  names: MonsterNames = builtInMonsterNames,
): ComposedQuest {
  for (const field of ["title", "details"] as const) {
    if (typeof spec.text?.[field] !== "string") throw new Error(`text.${field}: give one`);
  }
  const map = mapOf(spec.map);
  const mapName = MAP_NAMES[map]!;
  if (!(spec.rank in RANKS))
    throw new Error(`rank must be one of ${Object.keys(RANKS).join(", ")}`);
  const rank = RANKS[spec.rank];
  const playable = docs.filter(isPlayable);
  const known = new Set(playable.flatMap((d) => species(d).map((s) => s.monster)));

  // ---- the donor
  const donors = playable
    .filter(
      (d) =>
        d.header.map === map &&
        d.header.rank === rank &&
        [TYPE_HUNT, TYPE_SLAY].includes(d.header.questType & 0xff) &&
        d.header.objectives.every((o) => o.kind === 0) &&
        d.large.length > 0,
    )
    .map((doc) => ({ doc, size: serializeQuest(doc).length }))
    .sort((a, b) => a.size - b.size || a.doc.header.questId - b.doc.header.questId);
  const donor = donors[0]?.doc;
  if (!donor)
    throw new Error(
      `no ${spec.rank} rank Hunt or Slay quest on ${mapName} to take its gathering and small monsters from`,
    );

  // ---- the queues
  if (!Array.isArray(spec.large) || spec.large.length < 1 || spec.large.length > 2) {
    throw new Error("large must be one or two queues of monsters");
  }
  spec.large.forEach((queue, q) => {
    if (!Array.isArray(queue) || queue.length < 1 || queue.length > QUEUE_MAX) {
      throw new Error(`large[${q}] must hold 1 to ${QUEUE_MAX} monsters`);
    }
  });
  if (spec.large[1] && spec.large[1].length > spec.large[0]!.length) {
    throw new Error(
      "large[1] can't be longer than large[0]: a spawn group's second monster needs a first",
    );
  }
  const queues = spec.large.map((queue) =>
    queue.map((entry) => {
      const m = typeof entry === "object" && entry !== null ? entry : { monster: entry };
      return { ...m, em: monsterOf(m.monster, names, known) };
    }),
  );

  const withOverlay = (queue: (typeof queues)[number]) =>
    queue.filter((m) => overlayOf(m.em) !== null);
  if (queues[1] && withOverlay(queues[1]).length > 0) {
    const groups = new Set(
      [...queues[0]!, ...queues[1]].map((m) => overlayOf(m.em)).filter((g) => g !== null),
    );
    if (groups.size > 1) {
      const named = [...groups].map((g) =>
        listed(
          OVERLAY_GROUPS[g!]!.filter((em) =>
            [...queues[0]!, ...queues[1]!].some((m) => m.em === em),
          ).map(names),
        ),
      );
      throw new Error(
        `these can't be out at once: their code shares one slot in memory (${named.join("; ")}). Put them in one queue, or pair them with monsters that need no overlay`,
      );
    }
  }

  // ---- where each starts, and its record
  const sameRank = playable.filter((d) => d.header.rank === rank);
  /** The disc's records of `em`: at this rank first, then any. */
  const recordsOf = (em: number) => [
    ...sameRank.flatMap(species).filter((s) => s.monster === em),
    ...playable.flatMap(species).filter((s) => s.monster === em),
  ];
  const starts = new Map<string, Spawn>();
  for (const s of startsOn(playable, map)) {
    starts.set(`${s.monster}:${s.stage}:${s.x}:${s.y}:${s.z}`, s);
  }
  // The stat table the quests at this rank with these monsters (or their
  // kin) use most; a row means something else in another table.
  const kin = (em: number, d: QuestDoc) => species(d).some((s) => familyOf(em).includes(s.monster));
  const tables = new Map<number, number>();
  for (const d of sameRank.filter((d) => queues.flat().some((m) => kin(m.em, d)))) {
    tables.set(d.header.statTable, (tables.get(d.header.statTable) ?? 0) + 1);
  }
  const table =
    spec.monsters?.statTable ??
    [...tables].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ??
    donor.header.statTable;
  const used = new Set<string>();
  const point = (s: Spawn) => `${s.stage}:${s.x}:${s.y}:${s.z}`;
  const changes: string[] = [];

  const records = queues.map((queue, q) =>
    queue.map((m, k): Spawn => {
      const where = `large[${q}][${k}]`;
      const family = familyOf(m.em);
      const own = [...starts.values()].filter((s) => family.includes(s.monster));
      if (own.length === 0) {
        const maps = [
          ...new Set(
            playable
              .filter((d) => species(d).some((s) => family.includes(s.monster)))
              .map((d) => d.header.map),
          ),
        ];
        throw new Error(
          `${where}: no quest starts ${names(m.em)} or its kin on ${mapName}; it starts on ${maps.map((n) => MAP_NAMES[n] ?? n).join(", ")}`,
        );
      }
      // In an area the spec names, a point another large monster starts at
      // will do once its kin's are taken.
      const anyone = [...starts.values()];
      const inArea = [
        ...own.filter((s) => s.stage === m.area),
        ...anyone.filter((s) => s.stage === m.area && !family.includes(s.monster)),
      ];
      if (m.area !== undefined && inArea.length === 0) {
        throw new Error(
          `${where}: no large monster starts in area ${m.area} of ${mapName}; ${names(m.em)} does in ${[...new Set(own.map((s) => s.stage))].join(", ")}`,
        );
      }
      const at = (m.area === undefined ? own : inArea).find((s) => !used.has(point(s)));
      if (!at) {
        const areas = [...new Set(anyone.filter((s) => !used.has(point(s))).map((s) => s.stage))];
        throw new Error(
          `${where}: every point ${names(m.em)} ${m.area === undefined ? "starts at" : `can start at in area ${m.area}`} on ${mapName} is taken; give it an area where a large monster starts: ${areas.join(", ")}`,
        );
      }
      used.add(point(at));

      const disc = recordsOf(m.em);
      const template = disc[0]!;
      // Its usual row at this rank in that table, else its kin's.
      const rows = (match: (em: number) => boolean) => {
        const counts = new Map<number, number>();
        for (const d of sameRank.filter((d) => d.header.statTable === table)) {
          for (const s of species(d).filter((s) => match(s.monster))) {
            counts.set(s.power, (counts.get(s.power) ?? 0) + 1);
          }
        }
        return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
      };
      const usual =
        rows((em) => em === m.em) ?? rows((em) => family.includes(em)) ?? template.power;
      const power = m.power ?? usual;
      if (!Number.isInteger(power) || power < 0 || power > POWER_MAX) {
        throw new Error(`${where}.power must be a whole number from 0 to ${POWER_MAX}`);
      }
      const quantity = m.quantity ?? 1;
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > QUANTITY_MAX) {
        throw new Error(`${where}.quantity must be a whole number from 1 to ${QUANTITY_MAX}`);
      }
      changes.push(
        `${names(m.em)}${quantity > 1 ? ` x${quantity}` : ""}: queue ${q + 1}, area ${at.stage}, power ${power}`,
      );
      return {
        ...template,
        quantity,
        power,
        attr1: 0,
        attr2: 0,
        stage: at.stage,
        flag: 0,
        data1: [0, 0, 0, 0],
        rotation: at.rotation,
        x: at.x,
        y: at.y,
        z: at.z,
        data2: [0, 0, 0, 0],
      };
    }),
  );
  const large: LargeGroup[] = records[0]!.map((first, k) => {
    const spawns = [first, ...(records[1]?.[k] ? [records[1][k]!] : [])];
    return { unk1: 1, unk2: 0, preload: spawns.map((s) => s.monster), spawns };
  });

  // ---- a swarm
  const leader = records[0]![0]!;
  let swarm: SwarmRequest | undefined;
  if (spec.swarm !== undefined) {
    if (
      !Number.isInteger(spec.swarm) ||
      (spec.swarm as number) < 1 ||
      (spec.swarm as number) > SWARM_MAX
    ) {
      throw new Error(`swarm must be a whole number from 1 to ${SWARM_MAX}`);
    }
    if (donor.small.groups.some((g) => g.spawns.length > 0)) {
      throw new Error(
        `swarm: ${mapName} has small monsters at this rank, which would take the swarm's places in memory; pick a map without`,
      );
    }
    if ((spec.monsters?.sizeVariation ?? 0) !== 0) {
      throw new Error(
        "swarm: monsters.sizeVariation must be 0, so every game rolls the same sizes",
      );
    }
    swarm = {
      extras: spec.swarm,
      base: records.length,
      places: swarmPlaces(
        [...starts.values()].filter(
          (s) => s.stage === leader.stage && Math.abs(s.y - leader.y) < SAME_FLOOR,
        ),
        spec.swarm,
      ),
    };
    changes.push(
      `swarm: ${spec.swarm} more ${names(leader.monster)} out at once, area ${leader.stage}`,
    );
  }

  // ---- goals
  const all = records.flat();
  const total = (em: number) =>
    all.filter((s) => s.monster === em).reduce((n, s) => n + s.quantity, 0);
  const kinds = [...new Set(all.map((s) => s.monster))];
  const capturable = new Set(capturableMonsters(playable));
  let goals: { flags: number; em: number; count: number; verb: string }[];
  if (spec.goals === undefined) {
    if (kinds.length > GOALS_MAX) {
      throw new Error(
        `the quest has ${kinds.length} kinds of large monster; say which (at most ${GOALS_MAX}) are its goals`,
      );
    }
    goals = kinds.map((em) =>
      capturable.has(em)
        ? { flags: HUNT_FLAGS, em, count: total(em), verb: "Hunt" }
        : { flags: SLAY_FLAGS, em, count: total(em), verb: "Slay" },
    );
  } else {
    if (!Array.isArray(spec.goals) || spec.goals.length < 1 || spec.goals.length > GOALS_MAX) {
      throw new Error(`goals must hold 1 to ${GOALS_MAX} goals`);
    }
    goals = spec.goals.map((g, k) => {
      const em = monsterOf(g.monster, names, known);
      if (!kinds.includes(em)) throw new Error(`goals[${k}]: the quest has no ${names(em)}`);
      const count = g.count ?? total(em);
      if (!Number.isInteger(count) || count < 1 || count > total(em)) {
        throw new Error(
          `goals[${k}].count must be from 1 to ${total(em)}, the ${names(em)} in the quest`,
        );
      }
      if (g.kind === "slay") return { flags: SLAY_FLAGS, em, count, verb: "Slay" };
      if (g.kind !== "hunt" && g.kind !== "capture") {
        throw new Error(`goals[${k}].kind must be hunt, slay or capture`);
      }
      if (!capturable.has(em)) {
        throw new Error(`goals[${k}]: ${names(em)} can't be captured; slay it`);
      }
      return g.kind === "hunt"
        ? { flags: HUNT_FLAGS, em, count, verb: "Hunt" }
        : { flags: CAPTURE_FLAGS, em, count, verb: "Capture" };
    });
    if (new Set(goals.map((g) => g.em)).size < goals.length)
      throw new Error("goals: two goals name one monster");
  }

  // ---- the document
  const doc: QuestDoc = structuredClone(donor);
  const h = doc.header;
  h.statTable = table;
  const [g1, g2] = goals;
  h.unk6c = g1!.flags & 0xff;
  h.unk6d = (g1!.flags >> 8) & 0xff;
  h.unk6e = g1!.flags >>> 16;
  h.targetId = g1!.em;
  h.targetNum = g1!.count;
  h.unk74 = g2 ? g2.flags : 0;
  h.unk78 = g2 ? (g2.em | (g2.count << 16)) >>> 0 : 0;
  h.unk6a = goals.length;
  const hunts = goals.some((g) => g.flags !== SLAY_FLAGS);
  h.questType = ((h.questType & ~0xff) | (hunts ? TYPE_HUNT : TYPE_SLAY)) >>> 0;
  // Every game in the quest gives the swarm the same rows: none moved at random.
  if (swarm) h.questType = (h.questType | FIXED_ROWS) >>> 0;
  doc.large = large;

  // Rewards: a quest's at this rank whose first goal is the same monster.
  // Hunt and Slay quests first, then an elder dragon's repel.
  const named = sameRank.filter(
    (d) =>
      d.header.targetId === g1!.em &&
      !(goalFlags(d.header) & GOAL_ITEM) &&
      d.rewards.some((r) => r.kind === REWARD_MAIN),
  );
  const source =
    named.find((d) => [HUNT_FLAGS, SLAY_FLAGS].includes(goalFlags(d.header))) ?? named[0];
  const main = (source ?? donor).rewards.find((r) => r.kind === REWARD_MAIN);
  if (!main) throw new Error("no main reward list to start from");
  if (spec.rewardLists !== undefined) {
    if (spec.rewards !== undefined) throw new Error("give rewards or rewardLists, not both");
    doc.rewards = rewardTables(spec.rewardLists);
  } else {
    doc.rewards = [
      spec.rewards === undefined
        ? structuredClone(main)
        : { ...main, items: checkRewards(spec.rewards).map((r) => ({ ...r })) },
    ];
  }

  // Text: the goal and monster lines from the monsters unless the spec has
  // its own, the fail and client lines the donor's unless it does.
  const fitted = (field: "goal" | "monsters", line: string): string => {
    const own = spec.text[field];
    if (own !== undefined) return own;
    const lines = wrap(line, TEXT_LINES[field].width);
    if (!lines || lines.length > TEXT_LINES[field].lines) {
      throw new Error(`text.${field}: ${JSON.stringify(line)} doesn't fit its window; give one`);
    }
    return lines.join("\n");
  };
  const article = (name: string) => (/^[AEIOU]/.test(name) ? "an" : "a");
  // A swarm's goal grows by the extras that come out, as many as fit.
  const some = (g: (typeof goals)[number]) =>
    swarm && g.em === leader.monster
      ? `every ${names(g.em)}`
      : `${g.count === 1 ? article(names(g.em)) : g.count} ${names(g.em)}`;
  // "Hunt a Tigrex and a Rajang": a verb the goal before has isn't said again.
  const goal = fitted(
    "goal",
    goals
      .map((g, k) => (k > 0 && g.verb === goals[0]!.verb ? some(g) : `${g.verb} ${some(g)}`))
      .join(" and "),
  );
  const monsters = fitted("monsters", listed(kinds.map(names)));
  const donorText = doc.text.blocks[doc.text.slots.find((s) => s >= 0) ?? 0] ?? [];
  const text = { ...spec.text, goal, monsters };
  doc.text = {
    slots: doc.text.slots.map(() => 0),
    blocks: [[text.title, goal, donorText[2] ?? "", text.details, monsters, donorText[5] ?? ""]],
  };

  const {
    large: _,
    goals: __,
    map: ___,
    rank: ____,
    rewards: _____,
    rewardLists: ______,
    swarm: _______,
    ...rest
  } = spec;
  const built = buildEventQuest(serializeQuest(doc), {
    ...rest,
    ...(swarm && { monsters: { ...rest.monsters, sizeVariation: 0 } }),
    text,
  });
  if (swarm) built.payload = appendSwarm(built.payload, swarm);
  return {
    ...built,
    donor: donor.header.questId,
    changes: [
      `${mapName}, ${spec.rank} rank, stat table ${table}, from quest ${donor.header.questId}`,
      ...changes,
      `goals: ${goals.map((g) => `${g.verb.toLowerCase()} ${g.count} ${names(g.em)}`).join(", ")}`,
      spec.rewardLists
        ? `rewards: the spec's ${spec.rewardLists.length} lists (${spec.rewardLists
            .map((l) => (l.kind === "main" ? `main ×${l.draws}` : l.kind))
            .join(
              ", ",
            )}), ${sureSlots(spec.rewardLists)} of the box's ${QUEST_REWARD_SLOTS} quest slots sure; picks past ${QUEST_REWARD_SLOTS} are lost`
        : `rewards: quest ${(source ?? donor).header.questId}'s main list${spec.rewards ? ", then the spec's" : ""}`,
      ...built.changes.slice(1),
    ],
  };
}

/** Start points this far apart in height are on another floor of the area. */
const SAME_FLOOR = 300;
/** The swarm's rings: six at 0.4 of the area's half-width, then twelve at 0.8. */
const RINGS = [
  { count: 6, at: 0.4 },
  { count: 12, at: 0.8 },
] as const;

/**
 * Where a swarm's extras stand: rings round the middle of the box the area's
 * start points make, the inner one first, so they come out in the room the
 * disc's own quests use.
 */
export function swarmPlaces(
  points: readonly { x: number; z: number }[],
  extras: number,
): [number, number][] {
  if (points.length === 0) throw new Error("swarm: no start points in the area to place it by");
  const xs = points.map((p) => p.x);
  const zs = points.map((p) => p.z);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const half = Math.max(Math.min(x1 - x0, z1 - z0) / 2, MIN_HALF);
  const out: [number, number][] = [];
  for (const ring of RINGS) {
    for (let k = 0; k < ring.count && out.length < extras; k++) {
      const a = (2 * Math.PI * k) / ring.count;
      out.push([
        Math.round(cx + Math.cos(a) * half * ring.at),
        Math.round(cz + Math.sin(a) * half * ring.at),
      ]);
    }
  }
  return out;
}
/** An area with one start point still gets rings this wide. */
const MIN_HALF = 800;

const sureSlots = (lists: RewardListSpec[]) =>
  lists.reduce((n, l) => n + (l.kind === "main" ? (l.draws ?? 0) : SURE_PICKS[l.kind]), 0);

/** `lists` as the quest's reward tables; throws why they aren't lists a quest can have. */
function rewardTables(lists: RewardListSpec[]): QuestDoc["rewards"] {
  if (!Array.isArray(lists) || lists.length === 0) throw new Error("rewardLists: none given");
  if (lists[0]!.kind !== "main") throw new Error("rewardLists: the first list must be a main one");
  const tables = lists.map((l, k) => {
    const what = `rewardLists[${k}]`;
    if (!(l?.kind in SURE_PICKS)) {
      throw new Error(`${what}.kind must be main, extra or slay, not ${JSON.stringify(l?.kind)}`);
    }
    if (l.kind === "main") {
      const d = l.draws;
      if (typeof d !== "number" || !Number.isInteger(d) || d < 1 || d > MAIN_DRAWS_MAX) {
        throw new Error(
          `${what}.draws must be a whole number from 1 to ${MAIN_DRAWS_MAX}, not ${JSON.stringify(d)}`,
        );
      }
    } else if (l.draws !== undefined) {
      throw new Error(`${what}.draws: only a main list has draws`);
    }
    let items;
    try {
      items = checkRewards(l.items);
    } catch (error) {
      throw new Error(`${what}: ${(error as Error).message}`);
    }
    return {
      kind: l.kind === "main" ? REWARD_MAIN : l.kind === "extra" ? REWARD_EXTRA : REWARD_SLAY,
      param: l.kind === "main" ? l.draws! << 8 : 0,
      items: items.map((r) => ({ ...r })),
    };
  });
  const sure = sureSlots(lists);
  if (sure > QUEST_REWARD_SLOTS) {
    throw new Error(
      `rewardLists: ${sure} sure picks, more than the reward box's ${QUEST_REWARD_SLOTS} quest slots`,
    );
  }
  return tables;
}

/** What `composeQuest` offers on a map, for a form that picks from it (the quest editor). */
export interface MapChoice {
  map: number;
  name: string;
  /** The ranks a donor is found at. */
  ranks: Rank[];
  /** The large monsters that can start on it, with the areas they can start in. */
  monsters: { em: number; areas: number[] }[];
  /** Every area a large monster starts in, which `LargeMonster.area` may name. */
  areas: number[];
}

/** The maps `composeQuest` can make a quest on from `docs`, and what each offers. */
export function composeChoices(docs: DiscQuests): MapChoice[] {
  const playable = docs.filter(isPlayable);
  const known = [...new Set(playable.flatMap((d) => species(d).map((s) => s.monster)))].sort(
    (a, b) => a - b,
  );
  const out: MapChoice[] = [];
  for (const [id, name] of Object.entries(MAP_NAMES)) {
    const map = Number(id);
    const ranks = (Object.keys(RANKS) as Rank[]).filter((r) =>
      playable.some(
        (d) =>
          d.header.map === map &&
          d.header.rank === RANKS[r] &&
          [TYPE_HUNT, TYPE_SLAY].includes(d.header.questType & 0xff) &&
          d.header.objectives.every((o) => o.kind === 0) &&
          d.large.length > 0,
      ),
    );
    if (ranks.length === 0) continue;
    const starts = startsOn(playable, map);
    const monsters = known.flatMap((em) => {
      const family = familyOf(em);
      const areas = [
        ...new Set(starts.filter((s) => family.includes(s.monster)).map((s) => s.stage)),
      ].sort((a, b) => a - b);
      return areas.length ? [{ em, areas }] : [];
    });
    const areas = [...new Set(starts.map((s) => s.stage))].sort((a, b) => a - b);
    out.push({ map, name, ranks, monsters, areas });
  }
  return out;
}

/** The monsters a Hunt goal may name (capturable): the first goal of some quest on the disc that hunts it. */
export function capturableMonsters(docs: DiscQuests): number[] {
  return [
    ...new Set(
      docs
        .filter(isPlayable)
        .flatMap((d) => (goalFlags(d.header) === HUNT_FLAGS ? [d.header.targetId] : [])),
    ),
  ].sort((a, b) => a - b);
}
