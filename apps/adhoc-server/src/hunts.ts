/**
 * Hunt records: what a linked Whetstone hunter reports of each quest it
 * finished, for the leaderboards' hunt counts (stats.ts) and later a hunt
 * feed on Discord. See docs/leaderboards.md.
 *
 * The game keeps a record when a quest ends and sends it, as a HUNT link
 * packet to the beacon (link.ts's header and port), once its hunter has been
 * proven again (KNOWN) in the village. The server answers HUNT_ACK with the
 * record's number whether it kept it or not, so the game can drop it; it
 * doesn't answer what it can't read, nor a hunter that hasn't proven itself
 * on this connection.
 *
 * Anything a game sends can be made up. So a record is only kept if it
 * hangs together (below), at most MAX_PER_DAY a hunter a day, never two of
 * one hunter's quests at the same time; and it counts on a leaderboard only
 * once it's corroborated (stats.ts's BY_PARTY, BY_HALL): another linked
 * hunter in the same party sent a matching record and the two were in a
 * Gathering Hall together that day, or the server saw the hunter in a hall
 * with someone else, linked or not, while the quest went on. Never alone.
 *
 * HUNT, little endian after link.ts's 8-byte header:
 *
 *    0  hunter ID [16]
 *   16  seq u32        the save's record number, from 1, never reused
 *   20  ended u32      when the quest ended, by the game's clock (unix seconds)
 *   24  sent u32       when this was sent, by the same clock: the server takes
 *                      the quest to have ended (sent - ended) seconds ago
 *   28  clear u32      seconds from the quest's start to its end
 *   32  party u32      the party's hash (partyHash), 0 alone
 *   36  pact u32       the Hunter's Pact terms kept, a bit each (0: no pact)
 *   40  version u32    Whetstone's version, YYYYMMDD
 *   44  quest u16      the quest's ID
 *   46  weapon u16     the hunter's weapon's ID, in its class
 *   48  result u8      CLEARED, FAILED or ABANDONED
 *   49  carts u8       the hunter's own carts
 *   50  class u8       the weapon's class (the game's order)
 *   51  hunters u8     hunters in the quest, 1 alone
 *   52  region u8      the disc: 0 EU, 1 US, 2 JP, 3 FUComplete
 *   53  pactFlags u8   bit 0: a jackpot pact
 *   54  slain u16      large monsters slain
 *   56  captured u16   large monsters captured
 *   58  count u8       entries in `monsters`, up to MAX_MONSTERS
 *   59  0
 *   60  monsters, MAX_MONSTERS of: em u16, how u8 (SLAIN, CAPTURED),
 *       crown u8 (0 none, 1 small, 2 silver, 3 gold), size u16 (per mille), 0 u16
 *
 * HUNT_ACK: seq u32, status u8 (STORED, DUPLICATE, REFUSED), 0 [3].
 */

import { HEADER, ID_LEN, LINK_MAGIC, type Answer, type Sender } from "./link.js";
import { DAY_MS, type StatsStore } from "./stats.js";

export const HUNT = 9;
export const HUNT_ACK = 10;

export const MAX_MONSTERS = 8;
const MONSTER_BYTES = 8;
const BODY = 60;
export const HUNT_SIZE = HEADER + BODY + MAX_MONSTERS * MONSTER_BYTES;
export const HUNT_ACK_SIZE = HEADER + 8;

export const CLEARED = 1;
export const FAILED = 2;
export const ABANDONED = 3;

export const SLAIN = 1;
export const CAPTURED = 2;

export const STORED = 0;
export const DUPLICATE = 1;
export const REFUSED = 2;

/** The longest quest kept: an endless hunt's, with room to spare. */
export const MAX_CLEAR_S = 6 * 60 * 60;
/** How old a record may be when it's sent (a save that was offline a while). */
export const MAX_AGE_S = 30 * 24 * 60 * 60;
/** Records kept a hunter a day (by when their quests ended). */
export const MAX_PER_DAY = 48;
/** How far two of one hunter's quests may overlap: two clocks, read seconds apart. */
export const OVERLAP_S = 120;
/** How far apart two party members' ends may be and still be the same quest. */
export const MATCH_S = 180;
/** Hunters in a quest: four, or six in a hall room with Whetstone's extra hunters. */
export const MAX_HUNTERS = 6;
/** Large monsters in one quest: an endless hunt's go on. */
export const MAX_SLAIN = 255;

export interface Monster {
  em: number;
  how: number;
  crown: number;
  size: number;
}

export interface HuntRecord {
  hunter: string;
  seq: number;
  ended: number;
  sent: number;
  clear: number;
  party: number;
  pact: number;
  version: number;
  quest: number;
  weapon: number;
  result: number;
  carts: number;
  weaponClass: number;
  hunters: number;
  region: number;
  pactFlags: number;
  slain: number;
  captured: number;
  monsters: Monster[];
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

/** A HUNT packet's record; undefined unless it's exactly a HUNT packet's size and its count fits. */
export function parseHunt(payload: Uint8Array): HuntRecord | undefined {
  if (payload.length !== HUNT_SIZE) return undefined;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
  if (view.getUint32(0, true) !== LINK_MAGIC || payload[4] !== HUNT) return undefined;
  const at = HEADER;
  const count = payload[at + 58]!;
  if (count > MAX_MONSTERS) return undefined;
  const monsters: Monster[] = [];
  for (let k = 0; k < count; k++) {
    const m = at + BODY + k * MONSTER_BYTES;
    monsters.push({
      em: view.getUint16(m, true),
      how: payload[m + 2]!,
      crown: payload[m + 3]!,
      size: view.getUint16(m + 4, true),
    });
  }
  return {
    hunter: hex(payload.subarray(at, at + ID_LEN)),
    seq: view.getUint32(at + 16, true),
    ended: view.getUint32(at + 20, true),
    sent: view.getUint32(at + 24, true),
    clear: view.getUint32(at + 28, true),
    party: view.getUint32(at + 32, true),
    pact: view.getUint32(at + 36, true),
    version: view.getUint32(at + 40, true),
    quest: view.getUint16(at + 44, true),
    weapon: view.getUint16(at + 46, true),
    result: payload[at + 48]!,
    carts: payload[at + 49]!,
    weaponClass: payload[at + 50]!,
    hunters: payload[at + 51]!,
    region: payload[at + 52]!,
    pactFlags: payload[at + 53]!,
    slain: view.getUint16(at + 54, true),
    captured: view.getUint16(at + 56, true),
    monsters,
  };
}

/** A HUNT packet: what the game sends (the tests make theirs with it). */
export function huntPacket(r: HuntRecord): Uint8Array {
  const out = new Uint8Array(HUNT_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(0, LINK_MAGIC, true);
  out[4] = HUNT;
  const at = HEADER;
  out.set(Buffer.from(r.hunter, "hex").subarray(0, ID_LEN), at);
  view.setUint32(at + 16, r.seq, true);
  view.setUint32(at + 20, r.ended, true);
  view.setUint32(at + 24, r.sent, true);
  view.setUint32(at + 28, r.clear, true);
  view.setUint32(at + 32, r.party, true);
  view.setUint32(at + 36, r.pact, true);
  view.setUint32(at + 40, r.version, true);
  view.setUint16(at + 44, r.quest, true);
  view.setUint16(at + 46, r.weapon, true);
  out[at + 48] = r.result;
  out[at + 49] = r.carts;
  out[at + 50] = r.weaponClass;
  out[at + 51] = r.hunters;
  out[at + 52] = r.region;
  out[at + 53] = r.pactFlags;
  view.setUint16(at + 54, r.slain, true);
  view.setUint16(at + 56, r.captured, true);
  out[at + 58] = r.monsters.length;
  r.monsters.slice(0, MAX_MONSTERS).forEach((m, k) => {
    const o = at + BODY + k * MONSTER_BYTES;
    view.setUint16(o, m.em, true);
    out[o + 2] = m.how;
    out[o + 3] = m.crown;
    view.setUint16(o + 4, m.size, true);
  });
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

/**
 * The party's hash, as every member's game works it out: CRC-32 of the
 * quest's ID (u16) and then each hunter's name as the game keeps it (UTF-16,
 * 10 characters, zero filled), the names in order of their bytes. It tells
 * one party's quest from another's with the same quest and time, and holds no
 * name the server could read back.
 */
export function partyHash(quest: number, names: string[]): number {
  const units = names.map((n) => {
    const out = new Uint8Array(20);
    for (let k = 0; k < Math.min(n.length, 10); k++) {
      out[2 * k] = n.charCodeAt(k) & 0xff;
      out[2 * k + 1] = n.charCodeAt(k) >>> 8;
    }
    return out;
  });
  units.sort((a, b) => Buffer.compare(a, b));
  const bytes = new Uint8Array(2 + 20 * units.length);
  bytes[0] = quest & 0xff;
  bytes[1] = quest >>> 8;
  units.forEach((u, k) => bytes.set(u, 2 + 20 * k));
  return crc32(bytes);
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Why a record that could be read isn't kept; undefined if it hangs together. */
export function implausible(r: HuntRecord): string | undefined {
  if (r.seq === 0) return "seq";
  if (r.result !== CLEARED && r.result !== FAILED && r.result !== ABANDONED) return "result";
  if (r.sent < r.ended || r.sent - r.ended > MAX_AGE_S) return "age";
  if (r.clear === 0 || r.clear > MAX_CLEAR_S) return "clear time";
  if (r.hunters < 1 || r.hunters > MAX_HUNTERS) return "hunters";
  if ((r.hunters === 1) !== (r.party === 0)) return "party";
  if (r.carts > 9) return "carts";
  if (r.slain + r.captured > MAX_SLAIN) return "monsters";
  let slain = 0;
  let captured = 0;
  for (const m of r.monsters) {
    if (m.how === SLAIN) slain++;
    else if (m.how === CAPTURED) captured++;
    else return "monster";
    if (m.crown > 3) return "crown";
  }
  if (slain > r.slain || captured > r.captured) return "monster count";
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
}

/** Takes HUNT packets (link.ts's `other`) into the stats store. */
export class HuntLog {
  private readonly stats: StatsStore;
  private readonly now: () => number;
  private readonly known: (hunter: string) => boolean;

  constructor(options: HuntLogOptions) {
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
    if (this.stats.hasHunt(r.hunter, r.seq)) return reply(DUPLICATE);
    if (implausible(r)) return reply(REFUSED);
    const now = this.now();
    const ended = now - (r.sent - r.ended) * 1000;
    const day = Math.floor(ended / DAY_MS);
    if (this.stats.huntsOn(r.hunter, day) >= MAX_PER_DAY) return reply(REFUSED);
    if (this.stats.overlaps(r.hunter, ended - r.clear * 1000, ended, OVERLAP_S * 1000))
      return reply(REFUSED);
    this.stats.addHunt(r, ended, now);
    if (r.party !== 0 && !this.stats.corroborate(r.hunter, r.seq, MATCH_S * 1000))
      this.stats.corroborateByHall(r.hunter, r.seq, OVERLAP_S * 1000);
    return reply(STORED);
  }
}
