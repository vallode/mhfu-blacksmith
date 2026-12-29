/**
 * Event quests: the quests the server hands out to Whetstone discs that go
 * online, weekly challenges and the like, which the disc puts on the
 * Gathering Hall's Event Quest board as if they had been downloaded
 * (packages/whetstone/blob/event-quests.c, option online.eventQuests).
 *
 * The quests are plain quest files (`.mib`, the QuestCipher layer taken off,
 * as packages/mhfu-extract reads them) in a folder, EVENT_QUESTS_DIR: the
 * first EVENTS_MAX that pass `checkQuest`, by file name. The folder is read
 * again every minute, so a week's quests change by changing its files; a
 * file changed in the last few seconds waits for the next reading, as it
 * may not be whole yet. A
 * quest's ID must be an event quest's, in 60000-60999 and not one of the
 * game's own downloads (60001-60038), which a save may hold; its version is
 * a hash of its bytes.
 *
 * The disc asks from a PDP socket of its own (EVENTS_PORT) to the beacon,
 * with link.ts's header; no link is needed. The hub answers from the beacon:
 *
 *   EVENTS_ASK   game    (nothing)
 *   EVENTS_LIST  server  count [1], 0 [3], then per quest: id u16, size u16, version u32
 *   EVENTS_GET   game    id u16, part u16
 *   EVENTS_PART  server  id u16, part u16, version u32, then the quest's bytes
 *                        from part * PART_BYTES, PART_BYTES of them (the last
 *                        part fewer)
 *
 * A GET for a quest that isn't listed, or a part past its end, goes
 * unanswered; the disc only keeps a part of the version it was listed at.
 */

import { fileQuestName } from "./quest-names.js";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { HEADER, LINK_MAGIC } from "./link.js";

/** The port the disc asks from, on the beacon's MAC: hunter marks' is 20103. */
export const EVENTS_PORT = 20104;
export const EVENTS_ASK = 13;
export const EVENTS_LIST = 14;
export const EVENTS_GET = 15;
export const EVENTS_PART = 16;

/** Quests listed at most: as many as the disc keeps (the vanilla board's six slots). */
export const EVENTS_MAX = 6;
/** A quest's bytes at most: a FUComplete download slot's, which every official event quest fits. */
export const QUEST_MAX = 0x22b0;
export const PART_BYTES = 1024;
const LIST_ENTRY = 8;
const PART_HEAD = 8;

/** A plain quest file: its first word the header's offset, then "2NDG"; its ID a u16 at 100. */
const QUEST_HEADER = 0x4c;
const QUEST_MAGIC = 0x47444e32;
const QUEST_ID = 100;
export const FIRST_ID = 60000;
export const LAST_ID = 60999;
/** The game's own Event Quests, which a save can hold as downloads. */
const OFFICIAL = [60001, 60038] as const;

/** What a GET may ask for at most a second, a player (over all its PDP connections): the disc asks 15 a second. */
export const EVENTS_PER_SECOND = 40;

export interface EventQuest {
  id: number;
  /** FNV-1a over its bytes, never 0. */
  version: number;
  data: Uint8Array;
  /** Where it came from, for the log. */
  source: string;
  /** What it's called, from its own text. */
  name?: string;
}

/** FNV-1a, 32 bits; 0 becomes 1, so a version is never 0. */
export function questVersion(data: Uint8Array): number {
  let h = 0x811c9dc5;
  for (const b of data) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h || 1;
}

/** The quest's ID, or why it can't be handed out. */
export function checkQuest(data: Uint8Array): number | string {
  if (data.length < QUEST_ID + 2) return `${data.length} bytes, too short for a quest`;
  if (data.length > QUEST_MAX) return `${data.length} bytes, more than a slot's ${QUEST_MAX}`;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  if (view.getUint32(0, true) !== QUEST_HEADER || view.getUint32(4, true) !== QUEST_MAGIC) {
    return "not a plain quest file (QuestCipher still on?)";
  }
  const id = view.getUint16(QUEST_ID, true);
  if (id < FIRST_ID || id > LAST_ID) return `quest ID ${id} isn't an event quest's (60000-60999)`;
  if (id >= OFFICIAL[0] && id <= OFFICIAL[1]) {
    return `quest ID ${id} is one of the game's own Event Quests`;
  }
  return id;
}

export interface Loaded {
  quests: EventQuest[];
  skipped: { source: string; reason: string }[];
}

/** A reading of a folder: also each file's bytes as taken, for the next reading. */
export interface DirReading extends Loaded {
  files: Map<string, Uint8Array>;
}

/** The quests in `files` (name and bytes), checked, in order: the first EVENTS_MAX, one per ID. */
export function takeQuests(files: { name: string; data: Uint8Array }[]): Loaded {
  const quests: EventQuest[] = [];
  const skipped: Loaded["skipped"] = [];
  for (const { name, data } of files) {
    const id = checkQuest(data);
    if (typeof id === "string") skipped.push({ source: name, reason: id });
    else if (quests.some((q) => q.id === id)) {
      skipped.push({ source: name, reason: `quest ID ${id} is listed already` });
    } else if (quests.length === EVENTS_MAX) {
      skipped.push({ source: name, reason: `only ${EVENTS_MAX} quests are handed out` });
    } else {
      const own = { id, version: questVersion(data), data, source: name };
      quests.push({ ...own, name: fileQuestName(data) });
    }
  }
  return { quests, skipped };
}

/** How long a file must have been left alone before it's read: one still being copied in isn't. */
export const SETTLE_MS = 5000;

/**
 * The `.mib` files in `dir`, by name. One too big for a slot or that can't
 * be read is skipped, with why. One changed in the last SETTLE_MS may be
 * half copied (write elsewhere and rename it in): `before`'s bytes for it,
 * the last reading's, are taken in its place, so a quest being replaced
 * keeps its place on the list until the new file is read; a file new since
 * then is skipped until the next reading.
 */
export function readQuestDir(
  dir: string,
  now = Date.now(),
  before: ReadonlyMap<string, Uint8Array> = new Map(),
): DirReading {
  const names = readdirSync(dir)
    .filter((n) => n.toLowerCase().endsWith(".mib"))
    .sort();
  const files: { name: string; data: Uint8Array }[] = [];
  const skipped: Loaded["skipped"] = [];
  for (const name of names) {
    const path = join(dir, name);
    try {
      const stat = statSync(path);
      if (!stat.isFile()) skipped.push({ source: name, reason: "not a file" });
      else if (stat.size > QUEST_MAX) {
        skipped.push({
          source: name,
          reason: `${stat.size} bytes, more than a slot's ${QUEST_MAX}`,
        });
      } else if (now - stat.mtimeMs < SETTLE_MS) {
        const last = before.get(name);
        if (last) files.push({ name, data: last });
        else skipped.push({ source: name, reason: "changed just now: read at the next reload" });
      } else files.push({ name, data: readFileSync(path) });
    } catch (error) {
      skipped.push({ source: name, reason: `can't be read: ${(error as Error).message}` });
    }
  }
  const loaded = takeQuests(files);
  return {
    quests: loaded.quests,
    skipped: [...skipped, ...loaded.skipped],
    files: new Map(files.map((f) => [f.name, f.data])),
  };
}

/** readQuestDir's asynchronous counterpart: the same reading without blocking the event loop. */
export async function readQuestDirAsync(
  dir: string,
  now = Date.now(),
  before: ReadonlyMap<string, Uint8Array> = new Map(),
): Promise<DirReading> {
  const names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith(".mib")).sort();
  const files: { name: string; data: Uint8Array }[] = [];
  const skipped: Loaded["skipped"] = [];
  for (const name of names) {
    const path = join(dir, name);
    try {
      const info = await stat(path);
      if (!info.isFile()) skipped.push({ source: name, reason: "not a file" });
      else if (info.size > QUEST_MAX) {
        skipped.push({
          source: name,
          reason: `${info.size} bytes, more than a slot's ${QUEST_MAX}`,
        });
      } else if (now - info.mtimeMs < SETTLE_MS) {
        const last = before.get(name);
        if (last) files.push({ name, data: last });
        else skipped.push({ source: name, reason: "changed just now: read at the next reload" });
      } else files.push({ name, data: await readFile(path) });
    } catch (error) {
      skipped.push({ source: name, reason: `can't be read: ${(error as Error).message}` });
    }
  }
  const loaded = takeQuests(files);
  return {
    quests: loaded.quests,
    skipped: [...skipped, ...loaded.skipped],
    files: new Map(files.map((f) => [f.name, f.data])),
  };
}

/**
 * Reads `dir` into `events` each time it's called, and logs what's handed
 * out, or why the folder can't be read, only when that changes: not every
 * minute. Once it can be read again, what's handed out is said again.
 */
export function questDirReader(
  dir: string,
  events: EventQuests,
  log: Pick<Console, "log" | "error"> = console,
  now: () => number = Date.now,
): () => void {
  let shown: string | undefined; // unknown: said at the next reading, whatever it is
  let failed = "";
  let before = new Map<string, Uint8Array>();
  return () => {
    try {
      const { quests, skipped, files } = readQuestDir(dir, now(), before);
      events.set(quests);
      before = files;
      const said =
        quests.map((q) => `${q.id} ${q.source} (${q.version.toString(16)})`).join(", ") +
        skipped.map((s) => `; skipped ${s.source}: ${s.reason}`).join("");
      if (said !== shown) log.log(`event quests: ${said || "none"}`);
      shown = said;
      failed = "";
    } catch (error) {
      const why = `event quests: can't read ${dir}: ${String(error)}`;
      if (why !== failed) log.error(why);
      failed = why;
      shown = undefined;
    }
  };
}

/**
 * questDirReader without blocking the event loop. Overlapping calls share the
 * reading under way; its promise never rejects (failures are logged as above).
 */
export function questDirReaderAsync(
  dir: string,
  events: EventQuests,
  log: Pick<Console, "log" | "error"> = console,
  now: () => number = Date.now,
): () => Promise<void> {
  let shown: string | undefined;
  let failed = "";
  let before = new Map<string, Uint8Array>();
  let running: Promise<void> | undefined;
  const read = (): Promise<void> => {
    if (running) return running;
    running = (async () => {
      try {
        const { quests, skipped, files } = await readQuestDirAsync(dir, now(), before);
        events.set(quests);
        before = files;
        const said =
          quests.map((q) => `${q.id} ${q.source} (${q.version.toString(16)})`).join(", ") +
          skipped.map((s) => `; skipped ${s.source}: ${s.reason}`).join("");
        if (said !== shown) log.log(`event quests: ${said || "none"}`);
        shown = said;
        failed = "";
      } catch (error) {
        const why = `event quests: can't read ${dir}: ${String(error)}`;
        if (why !== failed) log.error(why);
        failed = why;
        shown = undefined;
      } finally {
        running = undefined;
      }
    })();
    return running;
  };
  return read;
}

function packet(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER + body.length);
  new DataView(out.buffer).setUint32(0, LINK_MAGIC, true);
  out[4] = type;
  out.set(body, HEADER);
  return out;
}

export class EventQuests {
  private quests: EventQuest[] = [];
  private listBytes: Uint8Array = packet(EVENTS_LIST, new Uint8Array(4));
  private partBytes = new Map<number, Uint8Array[]>();

  constructor(quests: EventQuest[] = []) {
    this.set(quests);
  }

  /** Hands out these from now on. */
  set(quests: EventQuest[]): void {
    this.quests = quests.slice(0, EVENTS_MAX);
    const body = new Uint8Array(4 + this.quests.length * LIST_ENTRY);
    const view = new DataView(body.buffer);
    body[0] = this.quests.length;
    this.quests.forEach((q, k) => {
      view.setUint16(4 + k * LIST_ENTRY, q.id, true);
      view.setUint16(4 + k * LIST_ENTRY + 2, q.data.length, true);
      view.setUint32(4 + k * LIST_ENTRY + 4, q.version, true);
    });
    this.listBytes = packet(EVENTS_LIST, body);
    const parts = new Map<number, Uint8Array[]>();
    for (const q of this.quests) {
      if (parts.has(q.id)) continue;
      const count = Math.ceil(q.data.length / PART_BYTES);
      const built: Uint8Array[] = [];
      for (let part = 0; part < count; part++) {
        const bytes = q.data.subarray(part * PART_BYTES, (part + 1) * PART_BYTES);
        const partBody = new Uint8Array(PART_HEAD + bytes.length);
        const partView = new DataView(partBody.buffer);
        partView.setUint16(0, q.id, true);
        partView.setUint16(2, part, true);
        partView.setUint32(4, q.version, true);
        partBody.set(bytes, PART_HEAD);
        built.push(packet(EVENTS_PART, partBody));
      }
      parts.set(q.id, built);
    }
    this.partBytes = parts;
  }

  list(): readonly EventQuest[] {
    return this.quests;
  }

  /** What the quest with this ID is called, if it's one of these. */
  nameOf(id: number): string | undefined {
    return this.quests.find((q) => q.id === id)?.name;
  }

  listPacket(): Uint8Array {
    return this.listBytes;
  }

  /** Part `part` of quest `id`, or undefined if there's no such quest or part. */
  partPacket(id: number, part: number): Uint8Array | undefined {
    if (!Number.isInteger(part) || part < 0) return undefined;
    return this.partBytes.get(id)?.[part];
  }

  /** The answer to a packet from a disc, if any. */
  answer(payload: Uint8Array): Uint8Array | undefined {
    if (!isEventsPacket(payload)) return undefined;
    if (payload[4] === EVENTS_ASK) return this.listPacket();
    if (payload[4] !== EVENTS_GET || payload.length < HEADER + 4) return undefined;
    const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
    return this.partPacket(view.getUint16(HEADER, true), view.getUint16(HEADER + 2, true));
  }
}

/** Whether a packet to the beacon is one of the disc's event quest packets. */
export function isEventsPacket(payload: Uint8Array): boolean {
  return (
    payload.length >= HEADER &&
    new DataView(payload.buffer, payload.byteOffset, payload.length).getUint32(0, true) ===
      LINK_MAGIC &&
    (payload[4] === EVENTS_ASK || payload[4] === EVENTS_GET)
  );
}
