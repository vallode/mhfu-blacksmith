/**
 * Event quests for Whetstone's server (`online.eventQuests`,
 * `docs/online-hall.md`, "Making an event quest"): a quest file made from
 * one the game has, with an event quest's ID and what the spec changes. The
 * server serves the files in its `EVENT_QUESTS_DIR`
 * (`apps/adhoc-server/src/events.ts`); `scripts/event-quest.ts` writes them.
 *
 * The result is a plain quest (no QuestCipher), as the blob puts it on the
 * board. Text and rewards are appended to the file and pointed at, so their
 * length is free; the file must still fit a FUComplete slot (0x22B0 bytes).
 * Its monsters stay the base's: a quest with others is made from nothing
 * (`quest-compose.ts`), which then comes here for the rest.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import {
  LANG_SLOTS,
  STRING_FIELDS,
  readQuestHeader,
  readQuestStrings,
  readRewards,
  primaryQuestStrings,
  type StringField,
} from "mhfu-extract/src/quests/parser.js";
import { FEE, PENALTY, REWARD, TICKS_PER_MINUTE, TIME_LIMIT } from "./game/quest-fields.js";
import { POWER_OFFSET, SIZE_PERCENT_OFFSET, SIZE_VARIATIONS, readSpawns } from "./game/spawns.js";

/** A plain quest's first two words: its header's offset, then `2NDG`. */
export const QUEST_HEADER = 0x4c;
export const QUEST_MAGIC = 0x47444e32;
/** The quest's ID (u16), which the board finds it by. */
export const QUEST_ID = 100;
/** The biggest quest the blob keeps: a FUComplete download slot. */
export const QUEST_MAX = 0x22b0;
/** Event quests' IDs, less the game's own downloads (60001-60038), which a save may hold. */
export const FIRST_ID = 60000;
export const LAST_ID = 60999;
export const OFFICIAL_IDS = [60001, 60038] as const;

/**
 * Each text's lines and characters a line: the most the game's own quests
 * use on the EU disc (a details line of 29 ends in a space), which their
 * windows show whole. A longer line runs past the window's edge.
 */
export const TEXT_LINES: Record<StringField, { lines: number; width: number }> = {
  title: { lines: 1, width: 28 },
  goal: { lines: 2, width: 28 },
  fail: { lines: 2, width: 28 },
  details: { lines: 7, width: 28 },
  monsters: { lines: 2, width: 28 },
  client: { lines: 1, width: 20 },
};

const STAT_TABLE = 0x49;
const SIZE_VARIATION = 0x4a;
/** `RewardTBL.Unkn1` of the main list (mhfu-extract `emit/quests.ts`). */
const REWARD_MAIN = 0x8000;
const POWER_MAX = 31;

export interface EventQuestReward {
  item: number;
  amount: number;
  /** Percent; a list's chances add up to 100. */
  chance: number;
}

export interface EventQuestSpec {
  /** The new quest's ID: 60000-60999, not 60001-60038. */
  id: number;
  /** Any of the six texts; the rest stay the base quest's. Shown in every language. */
  text?: Partial<Record<StringField, string>>;
  fee?: number;
  reward?: number;
  penalty?: number;
  minutes?: number;
  monsters?: {
    /** The size roll's centre, in percent (`MonSizeModifier`). */
    size?: number;
    /** How far the roll strays (0-4, `SIZE_VARIATIONS`), and so which crowns can come. */
    sizeVariation?: number;
    /** Which of the three stat tables (0 usual, 1 gentler, 2 hand-set). */
    statTable?: number;
    /** Each large monster's stat row (0-31) in the quest's order; null keeps one. */
    power?: (number | null)[];
  };
  /** The main reward list, in place of the base's. */
  rewards?: EventQuestReward[];
}

/** What changed, a line each, for the person making it. */
export interface EventQuest {
  payload: Buffer;
  changes: string[];
}

const int = (v: unknown, min: number, max: number, what: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(
      `${what} must be a whole number from ${min} to ${max}, not ${JSON.stringify(v)}`,
    );
  }
  return v;
};

/** Pads to a 4-byte boundary, as the game's own files keep their strings and tables. */
const aligned = (buf: Buffer) => Buffer.concat([buf, Buffer.alloc((4 - (buf.length % 4)) % 4)]);

/** `payload` with `texts` (in `STRING_FIELDS`' order) appended as the text of every language. */
export function writeQuestText(
  payload: Buffer,
  header: { stringPtrTbl: number },
  texts: readonly string[],
): Buffer {
  let out = aligned(payload);
  const append = (buf: Buffer): number => {
    const at = out.length;
    out = Buffer.concat([out, aligned(buf)]);
    return at;
  };
  const pointers = texts.map((t) =>
    append(Buffer.concat([Buffer.from(t, "utf8"), Buffer.alloc(1)])),
  );
  const block = Buffer.alloc(texts.length * 4);
  pointers.forEach((p, k) => block.writeUInt32LE(p, k * 4));
  const blockAt = append(block);
  // Every language's slot: a disc shows the one for its language.
  for (let k = 0; k < LANG_SLOTS.length; k++)
    out.writeUInt32LE(blockAt, header.stringPtrTbl + k * 4);
  return out;
}

/** Throws why `list` isn't a reward list a quest can have. */
export function checkRewards(list: EventQuestReward[]): EventQuestReward[] {
  if (!Array.isArray(list) || list.length === 0) throw new Error("rewards: the list is empty");
  list.forEach((r, k) => {
    int(r.item, 1, 0xfffe, `rewards[${k}].item`);
    int(r.amount, 1, 99, `rewards[${k}].amount`);
    int(r.chance, 1, 100, `rewards[${k}].chance`);
  });
  const total = list.reduce((sum, r) => sum + r.chance, 0);
  if (total !== 100) throw new Error(`rewards: the chances add up to ${total}, not 100`);
  return list;
}

/** Throws why `base` can't be made into an event quest, or `spec` isn't a good one. */
export function buildEventQuest(base: Buffer, spec: EventQuestSpec): EventQuest {
  if (
    base.length < 0x80 ||
    base.readUInt32LE(0) !== QUEST_HEADER ||
    base.readUInt32LE(4) !== QUEST_MAGIC
  ) {
    throw new Error("the base isn't a plain quest file (QuestCipher still on, or not a quest)");
  }
  const id = int(spec.id, FIRST_ID, LAST_ID, "id");
  if (id >= OFFICIAL_IDS[0] && id <= OFFICIAL_IDS[1]) {
    throw new Error(`id ${id} is one of the game's own Event Quests (60001-60038)`);
  }
  let payload: Buffer = aligned(Buffer.from(base));
  const header = readQuestHeader(new BinaryReader(payload));
  const changes = [`id ${header.questId} -> ${id}`];
  payload.writeUInt16LE(id, QUEST_ID);
  /** Appends `buf` and gives its offset. */
  const append = (buf: Buffer): number => {
    const at = payload.length;
    payload = Buffer.concat([payload, aligned(buf)]);
    return at;
  };

  const terms: [keyof EventQuestSpec, number, number][] = [
    ["fee", FEE, 999999],
    ["reward", REWARD, 999999],
    ["penalty", PENALTY, 999999],
  ];
  for (const [key, at, max] of terms) {
    if (spec[key] === undefined) continue;
    const v = int(spec[key], 0, max, key);
    changes.push(`${key} ${payload.readUInt32LE(at)} -> ${v}`);
    payload.writeUInt32LE(v, at);
  }
  if (spec.minutes !== undefined) {
    const v = int(spec.minutes, 1, 50, "minutes");
    changes.push(`minutes ${payload.readUInt32LE(TIME_LIMIT) / TICKS_PER_MINUTE} -> ${v}`);
    payload.writeUInt32LE(v * TICKS_PER_MINUTE, TIME_LIMIT);
  }

  const m = spec.monsters ?? {};
  if (m.size !== undefined) {
    const v = int(m.size, 25, 250, "monsters.size");
    changes.push(`size ${payload.readUInt32LE(SIZE_PERCENT_OFFSET)}% -> ${v}%`);
    payload.writeUInt32LE(v, SIZE_PERCENT_OFFSET);
  }
  if (m.sizeVariation !== undefined) {
    const v = int(m.sizeVariation, 0, SIZE_VARIATIONS.length - 1, "monsters.sizeVariation");
    changes.push(`size variation ${payload[SIZE_VARIATION]} -> ${v}`);
    payload[SIZE_VARIATION] = v;
  }
  if (m.statTable !== undefined) {
    const v = int(m.statTable, 0, 2, "monsters.statTable");
    changes.push(`stat table ${payload[STAT_TABLE]} -> ${v}`);
    payload[STAT_TABLE] = v;
  }
  if (m.power !== undefined) {
    const large = readSpawns(payload, header).large;
    if (m.power.length > large.length) {
      throw new Error(
        `monsters.power has ${m.power.length} entries; the quest has ${large.length} large monsters`,
      );
    }
    m.power.forEach((p, k) => {
      if (p === null) return;
      const v = int(p, 0, POWER_MAX, `monsters.power[${k}]`);
      const spawn = large[k]!;
      changes.push(`monster ${k} (emID ${spawn.monsterId}) power ${spawn.power} -> ${v}`);
      payload[spawn.offset + POWER_OFFSET] = v;
    });
  }

  if (spec.rewards !== undefined) {
    const list = checkRewards(spec.rewards);
    const main = readRewards(new BinaryReader(payload), header)
      .map((t, k) => ({ ...t, at: header.rewardsPtr + k * 8 }))
      .filter((t) => t.unkn1 === REWARD_MAIN);
    if (main.length === 0) throw new Error("rewards: the base quest has no main reward list");
    const items = Buffer.alloc(list.length * 6 + 6);
    list.forEach((r, k) => {
      items.writeUInt16LE(r.chance, k * 6);
      items.writeUInt16LE(r.item, k * 6 + 2);
      items.writeUInt16LE(r.amount, k * 6 + 4);
    });
    items.writeUInt16LE(0xffff, list.length * 6);
    const at = append(items);
    for (const t of main) payload.writeUInt32LE(at, t.at + 4);
    changes.push(`main rewards: ${main[0]!.items.length} items -> ${list.length}`);
  }

  if (spec.text !== undefined) {
    for (const key of Object.keys(spec.text)) {
      if (!(STRING_FIELDS as readonly string[]).includes(key)) {
        throw new Error(`text.${key}: not one of ${STRING_FIELDS.join(", ")}`);
      }
    }
    for (const f of STRING_FIELDS) {
      const t = spec.text[f];
      if (t === undefined) continue;
      if (typeof t !== "string" || !/^[\x20-\x7e\n]*$/.test(t)) {
        throw new Error(`text.${f}: printable ASCII and \\n only, which the game's font has`);
      }
      const lines = t.split("\n");
      const { lines: most, width } = TEXT_LINES[f];
      if (lines.length > most)
        throw new Error(`text.${f}: ${lines.length} lines; its window shows ${most}`);
      const long = lines.find((l) => l.length > width);
      if (long !== undefined) {
        throw new Error(
          `text.${f}: ${JSON.stringify(long)} is ${long.length} characters; a line holds ${width}`,
        );
      }
    }
    const was = primaryQuestStrings(readQuestStrings(new BinaryReader(payload), header));
    if (!was || header.stringPtrTbl === 0)
      throw new Error("text: the base quest has no text table");
    payload = writeQuestText(
      payload,
      header,
      STRING_FIELDS.map((f) => spec.text![f] ?? was[f]),
    );
    for (const f of STRING_FIELDS) {
      if (spec.text[f] !== undefined) changes.push(`${f}: ${JSON.stringify(spec.text[f])}`);
    }
  }

  if (payload.length > QUEST_MAX) {
    throw new Error(`the quest is ${payload.length} bytes; a slot holds ${QUEST_MAX}`);
  }
  return { payload, changes };
}

/** A swarm's request (`blob/swarm.c`, `struct request`): "WSW1". */
export const SWARM_MAGIC = 0x31575357;
/** The most extras: the monster manager's 20 slots, less the tracks' two. */
export const SWARM_MAX = 18;

export interface SwarmRequest {
  /** How many extras come out once the quest's own large monsters are. */
  extras: number;
  /** How many of the quest's own come out first: its tracks' first ones (1 or 2). */
  base: number;
  /** Where each extra stands: x, z. */
  places: [number, number][];
}

/**
 * `payload` with a swarm's request appended: its magic, the quest's ID, the
 * counts and a check word, then each extra's x and z. The blob looks for it
 * in the file and takes it only with the file's own ID and a good check.
 */
export function appendSwarm(payload: Buffer, request: SwarmRequest): Buffer {
  const extras = int(request.extras, 1, SWARM_MAX, "swarm");
  const base = int(request.base, 1, 2, "swarm base");
  if (request.places.length !== extras)
    throw new Error(`swarm: ${extras} extras need ${extras} places`);
  const block = Buffer.alloc(12 + extras * 8);
  block.writeUInt32LE(SWARM_MAGIC, 0);
  block.writeUInt16LE(payload.readUInt16LE(QUEST_ID), 4);
  block.writeUInt8(extras, 6);
  block.writeUInt8(base, 7);
  block.writeUInt32LE(~(SWARM_MAGIC ^ block.readUInt32LE(4)) >>> 0, 8);
  request.places.forEach(([x, z], k) => {
    block.writeFloatLE(x, 12 + k * 8);
    block.writeFloatLE(z, 16 + k * 8);
  });
  const out = Buffer.concat([aligned(payload), block]);
  if (out.length > QUEST_MAX) {
    throw new Error(`the quest is ${out.length} bytes with its swarm; a slot holds ${QUEST_MAX}`);
  }
  return out;
}
