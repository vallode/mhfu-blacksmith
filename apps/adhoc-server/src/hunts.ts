/**
 * Hunt records: every hunt a linked Whetstone hunter who turned on Share Hunt
 * Stats finishes, for the leaderboards (stats.ts) and the charts to come. See
 * docs/leaderboards.md.
 *
 * The game keeps a record of each hunt (packages/whetstone/docs/hunt-stats.md,
 * "The file") and sends it as it is, in a HUNT link packet to the beacon
 * (link.ts's header and port), once its hunter has been proven (KNOWN) in the
 * village: only hunts finished while sharing is on, the oldest first, one at a
 * time (packages/whetstone/blob/hunt-share.c). The server answers HUNT_ACK
 * with the record's number whether it kept it or not, so the game goes on to
 * the next; it doesn't answer what it can't read, nor a hunter that hasn't
 * proven itself on this connection.
 *
 * Anything a game sends can be made up. So a record is only kept if it
 * hangs together (below), at most MAX_PER_DAY a hunter a day; and it counts on
 * a leaderboard only once it's corroborated (stats.ts's BY_PARTY, BY_HALL):
 * another linked hunter's record matches and the two were in a Gathering Hall
 * together that day, or the server saw the hunter in a hall with someone else,
 * linked or not, while the quest went on. Never alone, and never one of two
 * quests at the same time (OVERLAPS).
 *
 * HUNT, little endian after link.ts's 8-byte header:
 *
 *    0  hunter ID [16]
 *   16  sent u32       when this was sent, by the clock the record's `ended` is by: the
 *                      server takes the quest to have ended (sent - ended) seconds ago
 *   20  disc [4]       "EU", "US", "JP" or "FUC", 0 after
 *   24  log u32        which run of numbers the record's is one of: made at a hunter's first hunt
 *                      (hunt-log.c's totals), so a new one of the same name has another
 *   28  the record [128], blob/hunt-log.h's struct hunt_record
 *
 * Longer ones are read too: records only grow at their end.
 *
 * HUNT_ACK: the record's number u32, status u8 (STORED, DUPLICATE, REFUSED), 0 [3].
 */

import { HEADER, ID_LEN, LINK_MAGIC, type Answer, type Sender } from "./link.js";
import { DAY_MS, OVERLAPS, type StatsStore } from "./stats.js";

export const HUNT = 9;
export const HUNT_ACK = 10;

export const RECORD_SIZE = 128;
const RECORD = HEADER + ID_LEN + 12;
export const HUNT_SIZE = RECORD + RECORD_SIZE;
export const HUNT_ACK_SIZE = HEADER + 8;

export const CLEARED = 1;
export const FAILED = 2;
export const ABANDONED = 3;

export const STORED = 0;
export const DUPLICATE = 1;
export const REFUSED = 2;

export const MAX_MONSTERS = 8;
/** The most of a species a record's list can say, slain or captured: four bits. */
export const MAX_LISTED = 15;
/** Large monsters on one quest, slain and captured together: as many as one of the record's counts can say. */
export const MAX_COUNT = 255;
export const WEAPON_CLASSES = 11;
/** The record's u16 counters, in order: hunt-log.h's enum from S_HITS on. */
export const COUNTERS = [
  "hits",
  "rolled",
  "best",
  "crits",
  "negative",
  "weak",
  "poison",
  "paralysis",
  "sleep",
  "ko",
  "largeSlain",
  "smallSlain",
  "taken",
  "struck",
  "hardest",
  "healed",
  "lowest",
  "faints",
  "evades",
  "unhurt",
  "carves",
  "gathers",
  "drinks",
  "meals",
  "sharpens",
  "distance",
  "areas",
  "combat",
  "time",
  "elites",
] as const;
export type Counter = (typeof COUNTERS)[number];

/** How old a record may be when it's sent (a save that was offline a while). */
export const MAX_AGE_S = 365 * 24 * 60 * 60;
/**
 * How far a console's clock may have gone back between a hunt and its sending
 * (summer time's end, a time zone crossed): the hunt then ended just now, or
 * before those already placed there.
 */
export const MAX_BACK_S = 24 * 60 * 60;
/**
 * Kept hunts a clock set back is stepped before, one at a time, to find a hunt its place
 * (HuntLog.packet). A hunt with no place found by then is kept, but never ranks.
 */
export const MAX_STEPS_BACK = 64;
/** Records kept a hunter a day (by when their quests ended). */
export const MAX_PER_DAY = 300;
/** How far two of one hunter's quests may overlap: two clocks, read seconds apart. */
export const OVERLAP_S = 120;
/** How far apart two party members' ends may be and still be the same quest. */
export const MATCH_S = 180;
/** Hunters in a quest: four, or six in a hall room with Whetstone's extra hunters. */
export const MAX_HUNTERS = 6;

export interface Monster {
  em: number;
  slain: number;
  captured: number;
}

export interface HuntRecord {
  hunter: string;
  /** The console's clock when it was sent, and `ended` by the same clock: seconds since 1970. */
  sent: number;
  disc: string;
  /** The hunter's file's ID (hunt-stats.md): the numbers are its own. Never 0. */
  log: number;
  /** The save's number for it, from 1. A save gone back on gives its new hunts old ones' numbers. */
  seq: number;
  ended: number;
  version: number;
  quest: number;
  weapon: number;
  weaponClass: number;
  result: number;
  hunters: number;
  comrades: number;
  zenny: number;
  partyDamage: number;
  slain: number;
  captured: number;
  parts: number;
  partyFaints: number;
  /** Bit 0: the quest lent the gear. Bits 1-2: its rank, 1 low, 2 high, 3 G. Bits 3-30: its pacts (hunt-stats.md). */
  flags: number;
  monsters: Monster[];
  damage: number;
  element: number;
  smallDamage: number;
  fixed: number;
  counts: Record<Counter, number>;
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

/** A HUNT packet's record; undefined unless it's a HUNT packet with a whole one. */
export function parseHunt(payload: Uint8Array): HuntRecord | undefined {
  if (payload.length < HUNT_SIZE) return undefined;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
  if (view.getUint32(0, true) !== LINK_MAGIC || payload[4] !== HUNT) return undefined;
  const u32 = (at: number) => view.getUint32(RECORD + at, true);
  const u16 = (at: number) => view.getUint16(RECORD + at, true);
  const u8 = (at: number) => payload[RECORD + at]!;
  const monsters: Monster[] = [];
  for (let k = 0; k < MAX_MONSTERS; k++) {
    const em = u8(0x24 + 2 * k);
    const count = u8(0x25 + 2 * k);
    if (em) monsters.push({ em, slain: count & 15, captured: count >> 4 });
  }
  const disc = Buffer.from(payload.subarray(HEADER + ID_LEN + 4, HEADER + ID_LEN + 8)).toString(
    "latin1",
  );
  return {
    hunter: hex(payload.subarray(HEADER, HEADER + ID_LEN)),
    sent: view.getUint32(HEADER + ID_LEN, true),
    disc: disc.replace(/\0.*$/s, ""),
    log: view.getUint32(HEADER + ID_LEN + 8, true),
    seq: u32(0),
    ended: u32(4),
    version: u32(8),
    quest: u16(0xc),
    weapon: u16(0xe),
    weaponClass: u8(0x10),
    result: u8(0x11),
    hunters: u8(0x12),
    comrades: u8(0x13),
    zenny: u32(0x14),
    partyDamage: u32(0x18),
    slain: u8(0x1c),
    captured: u8(0x1d),
    parts: u8(0x1e),
    partyFaints: u8(0x1f),
    flags: u32(0x20),
    monsters,
    damage: u32(0x34),
    element: u32(0x38),
    smallDamage: u32(0x3c),
    fixed: u32(0x40),
    counts: Object.fromEntries(COUNTERS.map((name, k) => [name, u16(0x44 + 2 * k)])) as Record<
      Counter,
      number
    >,
  };
}

/** A HUNT packet: what the game sends (the tests make theirs with it). */
export function huntPacket(r: HuntRecord): Uint8Array {
  const out = new Uint8Array(HUNT_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(0, LINK_MAGIC, true);
  out[4] = HUNT;
  out.set(Buffer.from(r.hunter, "hex").subarray(0, ID_LEN), HEADER);
  view.setUint32(HEADER + ID_LEN, r.sent, true);
  out.set(Buffer.from(r.disc, "latin1").subarray(0, 4), HEADER + ID_LEN + 4);
  view.setUint32(HEADER + ID_LEN + 8, r.log, true);
  const u32 = (at: number, v: number) => view.setUint32(RECORD + at, v, true);
  const u16 = (at: number, v: number) => view.setUint16(RECORD + at, v, true);
  [r.seq, r.ended, r.version].forEach((v, k) => u32(4 * k, v));
  u16(0xc, r.quest);
  u16(0xe, r.weapon);
  out.set([r.weaponClass, r.result, r.hunters, r.comrades], RECORD + 0x10);
  u32(0x14, r.zenny);
  u32(0x18, r.partyDamage);
  out.set([r.slain, r.captured, r.parts, r.partyFaints], RECORD + 0x1c);
  u32(0x20, r.flags);
  r.monsters
    .slice(0, MAX_MONSTERS)
    .forEach((m, k) => out.set([m.em, m.slain | (m.captured << 4)], RECORD + 0x24 + 2 * k));
  [r.damage, r.element, r.smallDamage, r.fixed].forEach((v, k) => u32(0x34 + 4 * k, v));
  COUNTERS.forEach((name, k) => u16(0x44 + 2 * k, r.counts[name]));
  return out;
}

export function ackPacket(seq: number, status: number): Uint8Array {
  const out = new Uint8Array(HUNT_ACK_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(0, LINK_MAGIC, true);
  out[4] = HUNT_ACK;
  view.setUint32(HEADER, seq, true);
  out[HEADER + 4] = status;
  return out;
}

/** Why a record that could be read isn't kept; undefined if it hangs together. */
export function implausible(r: HuntRecord): string | undefined {
  if (r.log === 0 || r.seq === 0) return "seq";
  if (r.result !== CLEARED && r.result !== FAILED && r.result !== ABANDONED) return "result";
  // 0 is a clock that couldn't be read.
  if (r.ended === 0 || r.sent === 0) return "clock";
  if (r.ended - r.sent > MAX_BACK_S || r.sent - r.ended > MAX_AGE_S) return "age";
  // No quest takes under a second, and one of no length would overlap nothing.
  if (r.counts.time === 0) return "time";
  if (r.weaponClass >= WEAPON_CLASSES) return "weapon";
  if (r.hunters < 1 || r.hunters > MAX_HUNTERS) return "hunters";
  if (!/^[A-Z]{0,4}$/.test(r.disc)) return "disc";
  if (r.slain + r.captured > MAX_COUNT) return "monster count";
  for (const how of ["slain", "captured"] as const) {
    const listed = r.monsters.reduce((n, m) => n + m[how], 0);
    // The game counts more than it lists only when the list is full, or one of its counts is.
    const cut = r.monsters.length === MAX_MONSTERS || r.monsters.some((m) => m[how] === MAX_LISTED);
    if (listed > r[how] || (listed < r[how] && !cut)) return "monster count";
  }
  return undefined;
}

export interface HuntLogOptions {
  stats: StatsStore;
  now?: () => number;
  /**
   * Whether a hunter is still linked. One that isn't (unlinked while its
   * connection stayed open) is answered as if it hadn't proven itself.
   */
  known?: (hunter: string) => boolean;
  /** A line for the server's log: each record refused, and why. */
  log?: (line: string) => void;
}

/** Takes HUNT packets (link.ts's `other`) into the stats store. */
export class HuntLog {
  private readonly stats: StatsStore;
  private readonly now: () => number;
  private readonly known: (hunter: string) => boolean;

  constructor(private readonly options: HuntLogOptions) {
    this.stats = options.stats;
    this.now = options.now ?? Date.now;
    this.known = options.known ?? (() => true);
  }

  packet(from: Sender, payload: Uint8Array): Answer {
    if (payload[4] !== HUNT) return { replies: [] };
    const r = parseHunt(payload);
    // Not the game's: nothing to answer. Nor a hunter that hasn't proven itself this session.
    if (!r || !from.hunter || r.hunter !== from.hunter || !this.known(r.hunter))
      return { replies: [] };
    const reply = (status: number) => ({ replies: [ackPacket(r.seq, status)] });
    const refuse = (why: string) => {
      this.options.log?.(`hunt ${r.seq} of ${r.hunter.slice(0, 8)} refused: ${why}`);
      return reply(REFUSED);
    };
    if (this.stats.hasHunt(r)) return reply(DUPLICATE);
    const why = implausible(r);
    if (why) return refuse(why);
    const now = this.now();
    const time = r.counts.time * 1000;
    const slack = OVERLAP_S * 1000;
    const full = (at: number) => this.stats.huntsOn(r, Math.floor(at / DAY_MS)) >= MAX_PER_DAY;
    let ended = now - Math.max(0, r.sent - r.ended) * 1000;
    let overlaps: boolean;
    if (r.ended > r.sent) {
      // The console's clock went back since: when it ended isn't known, so several such hunts, sent
      // together, go one before another rather than all at once. Each takes up its own time still.
      const earliest = now - MAX_BACK_S * 1000;
      const place = this.stats.placeBefore(r, ended, time, slack, earliest, MAX_STEPS_BACK);
      ({ ended, overlaps } = place);
      if (full(ended)) return refuse("too many that day");
    } else {
      // Before the rest, as one refused can be sent over and over.
      if (full(ended)) return refuse("too many that day");
      overlaps = this.stats.overlapped(r, ended - time, ended, slack) !== undefined;
    }
    // A village quest can be fast-forwarded, so its own time may be longer than it took: kept, but never ranked.
    // Together: kept but not corroborated, it'd be a duplicate when sent again, and never rank.
    this.stats.transaction(() => {
      this.stats.addHunt(r, ended, now, overlaps ? OVERLAPS : undefined);
      if (!overlaps && !this.stats.corroborate(r, MATCH_S * 1000))
        this.stats.corroborateByHall(r, OVERLAP_S * 1000);
    });
    return reply(STORED);
  }
}
