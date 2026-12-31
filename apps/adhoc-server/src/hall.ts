/**
 * Who is in each Gathering Hall, for the Online Gathering Hall's list on a
 * Whetstone disc (packages/whetstone/blob/hall-marks.c), which shows the
 * hunters in the hall under its cursor and which of them are out on a quest.
 *
 * The server knows who is in each hall's group; the hunters' names and
 * whether they're on a quest it reads from the game's own hall packets, the
 * PDP datagrams it relays between the hall's players (MHFU's, every region:
 * EU, US and JP discs play together). Each starts with a 24-byte header:
 *
 *   +5   0x10
 *   +6   type
 *   +8   u16 big endian: the bytes after the header
 *   +14  the MAC it's for (FF FF FF FF FF FF: everyone)
 *
 * and these types say what the list needs (seen in PPSSPP, EU and FUC):
 *
 *   0x62  a hunter coming into the hall, to everyone   +24 00 12, +26 name: UTF-16 [10]
 *   0x64  a hunter's card and place, every 2/3 second  +24 00 12, +26 name: UTF-16 [10]
 *   0x61  a hunter's state, every 2 seconds           last byte: 2 in the hall,
 *                                                      3 with a quest taken, 4 at the
 *                                                      gate, 5 out on it;
 *                                                      the byte before it: 1 from the
 *                                                      hunter who took the quest;
 *                                                      the 6 before that: its MAC
 *
 * The game sends them as broadcasts, which PPSSPP's relay sends to each peer
 * the server has told it of, so a hunter alone in a hall would send nothing:
 * the server tells a disc that knows to ignore it (HALL_VERSION) of the
 * beacon as a peer in a hall too, and reads what the disc sends it.
 *
 * The list's scan gets it all as extra scan entries (`rosterEntries`): every
 * hall, even an empty one, so the disc can join one instead of looking for it
 * first (faster); a header entry that says the rest follows; and two entries a
 * hunter: the name's halves in the group name, which hall, which hunter, which
 * half and the state in the BSSID. Before them all goes what each party out is
 * on, and for how long (`partyEntries`), as far as the disc's buffer has room:
 * the first sent are the first a full one loses. And before those, with more
 * hunters than it names, how many are in every hall (`countsEntries`).
 *
 * In a hall, Select Destination opens the same list, and a disc can't scan
 * while it's in a group. So it asks for the same entries over the features'
 * shared socket, from when the list opens until it closes, with link.ts's header:
 *
 *   ROSTER_ASK  game    a number of the disc's u8, whether it takes the halls'
 *                       languages (languages.ts) u8, 0 [2]
 *   ROSTER      server  that number u8, which part u8, how many parts u8,
 *                       entries u8, then each entry: group name [8], BSSID [6]
 *
 * It's answered only in a hall, at once. An older disc never asks, and an
 * older server doesn't answer.
 */

import { HEADER as LINK_HEADER, LINK_MAGIC, packet } from "./link.js";
import { GROUP_LEN, NICKNAME_LEN } from "./protocol.js";

const ENCODER = new TextEncoder();
const UTF16 = new TextDecoder("utf-16le");

/** The halls' groups: "MHP2Q0" and the hall's number from 00. */
export const HALLS = 24;
/** The PDP port the hall's game packets go to. */
export const HALL_PORT = 20000;
const HALL_GROUP = /^MHP2Q0(\d\d)$/;

/** The hall a group is, 0-23, or -1 (live.ts's hallNumber numbers them from 1). */
export function hallIndex(group: string): number {
  const hall = HALL_GROUP.exec(group);
  if (!hall) return -1;
  const n = Number(hall[1]);
  return n < HALLS ? n : -1;
}

/**
 * Whether a group is one of the Pokke Training School's 24 Group Training
 * rooms, "MHP2A000" to "MHP2A023", 4 hunters each: the game's own, on any
 * disc. They're only counted (hub.ts's counts, ping.ts): nothing the server
 * does in a hall goes on there.
 */
export function isTraining(group: string | undefined): boolean {
  const room = /^MHP2A0(\d\d)$/.exec(group ?? "");
  return room !== null && Number(room[1]) < 24;
}

/** A hall's group name. */
export function hallGroup(hall: number): string {
  return `MHP2Q0${String(hall).padStart(2, "0")}`;
}

/**
 * The first Whetstone version ("WHST" and five digits) that hides the beacon
 * in a hall and reads the roster: older discs are sent neither.
 */
export const HALL_VERSION = 2;

/**
 * What a disc that gets a lost hunter back into their quest says to its party, and so to the
 * beacon (packages/whetstone/blob/hunt-rejoin.c): HRJ0 every few seconds of a quest, that it can.
 * The rest (HRJ1, HRJ2) is the party's own, but for a hunter's word that their quest is over.
 */
export function rejoinPacket(payload: Uint8Array): "able" | "left" | "other" | undefined {
  if (payload[0] !== 0x48 || payload[1] !== 0x52 || payload[2] !== 0x4a) return undefined;
  if (payload[3] === 0x30) return "able";
  return payload[3] === 0x31 && payload[15] === REJOIN_LEFT ? "left" : "other";
}
/** The stage an HRJ1 gives once its hunter's quest is over, in every version of it. */
const REJOIN_LEFT = 6;

/** Whether a Whetstone product code is one that reads the hall roster. */
export function readsRoster(product: string): boolean {
  return /^WHST\d{5}$/.test(product) && Number(product.slice(4)) >= HALL_VERSION;
}

/** A hunter's name in the roster: UTF-16, as the game keeps it. */
export const NAME_CHARS = 8;
const NAME_BYTES = NAME_CHARS * 2;

/** What a hall packet says: the sender's name, or its state, or nothing. */
export type HallNews = { name: Uint8Array } | { state: number; taker: string } | undefined;

const HEADER = 24;
const MARK = 0x10;
const HELLO = 0x62;
const CARD = 0x64;
const STATE = 0x61;
const STATE_SIZE = 186;

/** Where a hall packet that gives its hunter's name (hallNamed) has it. */
export const HALL_NAME_AT = HEADER + 2;

/**
 * Whether it's one of the game's packets, by its header: MARK at +5, or 1 or
 * 2 for one sent again until it's answered (a quest's), whose number is at +0.
 */
export function isGamePacket(p: Uint8Array): boolean {
  const mark = p[5];
  return (
    p.length >= HEADER + 2 &&
    (mark === MARK || mark === 1 || mark === 2) &&
    p[4] === 1 &&
    ((p[8]! << 8) | p[9]!) === p.length - HEADER
  );
}

const MOVE_MAGIC = 0x31564f4d; // 'MOV1'

/**
 * Whether it's where a hunter in a hall is (packages/whetstone/blob/hall-moves.c),
 * 15 a second: for the others in the hall, nothing to the server.
 */
export function isHallMove(p: Uint8Array): boolean {
  return (
    p.length === 20 && new DataView(p.buffer, p.byteOffset, 4).getUint32(0, true) === MOVE_MAGIC
  );
}

/** Whether it's a hall packet, by its header. */
function isHallPacket(p: Uint8Array): boolean {
  return p.length >= HEADER + 2 && p[5] === MARK && ((p[8]! << 8) | p[9]!) === p.length - HEADER;
}

/** Whether it's a hall packet that gives its hunter's name. */
export function hallNamed(p: Uint8Array): boolean {
  if (!isHallPacket(p) || (p[6] !== HELLO && p[6] !== CARD)) return false;
  return p.length >= HALL_NAME_AT + NAME_BYTES && p[24] === 0 && p[25] === 0x12;
}

/** What a hall packet tells of its sender, if it's one of the three above. */
export function readHallPacket(p: Uint8Array): HallNews {
  if (!isHallPacket(p)) return undefined;
  const type = p[6];
  if (hallNamed(p)) {
    const name = rosterName(p.subarray(HALL_NAME_AT));
    return name && { name };
  }
  if (type === STATE && p.length === STATE_SIZE) {
    // The six bytes before the state and the taker's own flag: the MAC of the hunter who took the quest.
    let taker = "";
    for (let k = p.length - 8; k < p.length - 2; k++) taker += p[k]!.toString(16).padStart(2, "0");
    return { state: p[p.length - 1]!, taker };
  }
  return undefined;
}

/** A packet's UTF-16 name as a roster name: up to its first NUL, the rest zero; undefined if empty. */
export function rosterName(from: Uint8Array): Uint8Array | undefined {
  // A copy: a Buffer's own slice() is a view, and zeroing that would change the packet itself.
  const name = new Uint8Array(from.subarray(0, NAME_BYTES));
  let end = 0;
  while (end < NAME_CHARS && (name[2 * end]! | name[2 * end + 1]!) !== 0) end++;
  name.fill(0, 2 * end);
  return end ? name : undefined;
}

/** A roster name as text. */
export function nameText(name: Uint8Array): string {
  return UTF16.decode(name).replace(/\0+$/, "");
}

/** A PPSSPP nickname as a roster name, for a hunter whose own the server hasn't seen. */
export function nicknameName(nickname: Uint8Array): Uint8Array {
  const out = new Uint8Array(NAME_BYTES);
  for (let k = 0; k < NAME_CHARS && k < NICKNAME_LEN && nickname[k] !== 0; k++) {
    // ASCII as is; anything else as '?', which the game's font has.
    out[2 * k] = nickname[k]! < 0x80 ? nickname[k]! : 0x3f;
  }
  return out;
}

/** One hunter in a hall, as the roster lists it. */
export interface RosterHunter {
  name: Uint8Array;
  /** The game's state byte (above); 0 when unknown. */
  state: number;
}

/** Hunters of a hall out on one quest. */
export interface RosterParty {
  /** Their places among the hall's hunters. */
  hunters: number[];
  /** Whole minutes since they left. */
  minutes: number;
  /** The quest's name; "" when unknown. */
  quest: string;
  /** The monster it's for, for the icon beside its name. */
  monster?: number;
  /** Its rank as the disc shows it (labels.ts's questStars): 1-9, or G_RANK and 1-3. */
  stars?: number;
  /** The map it's on, and its time limit in minutes. */
  map?: number;
  limit?: number;
  /** The place of the hunter who posted it, if they're out on it too. */
  poster?: number;
}

/** A roster entry's BSSID: locally administered and unicast, then hall, hunter, half, state, and 'W'. */
const ENTRY = 0x06;
export const HALL_ENTRY = ENTRY;
/** ... and its last byte. */
export const HALL_ENTRY_END = 0x57;
/** The totals' BSSID: ENTRY, then this, where the others have a hall or 0xFF. */
const COUNTS = 0xfe;
const HEADER_NAME = ENCODER.encode("WHSTHALL");
/** At most this many hunters a hall, and in all: an entry is 28 bytes of the disc's buffer. */
export const ROSTER_PER_HALL = 8;
export const ROSTER_MAX = 64;
/**
 * Entries the disc's buffer takes (blob/beacon.h, RF_SCAN_ROOM, has one more
 * for countsEntries), and those a
 * scan needs besides the roster and the parties: the halls, the header, the
 * beacon and the village's group (and any other, like the Training School's).
 */
export const SCAN_ROOM = 160;
const SCAN_REST = HALLS + 3;
/**
 * A party's entries have this in the place of the hunter's place. A disc from before them takes
 * them for other groups, which it has no use for; they're sent first, so a full buffer loses them first.
 */
const PARTY = 0x10;
export const PARTIES_PER_HALL = 4;
const PARTY_HEAD = 2;
/**
 * A quest's name, in UTF-8, at most: the game's longest. So a party is
 * PARTY_PARTS entries at most, with its monster and stars; a disc skips one of more.
 */
export const QUEST_NAME_BYTES = 35;
const PARTY_PARTS = 5;

/**
 * The roster's scan entries, as [group name, BSSID]: two a hunter, in hall
 * order, then the header. A hall goes in whole or not at all, at most
 * ROSTER_MAX hunters in all. The header's BSSID is ENTRY, 0xFF, a bit for
 * each hall with anyone in it (halls 0-7 in the first byte), and how many
 * hunters the roster lists, so the disc knows which halls are in use and
 * whether it read every entry. The header goes last so it's at the front of
 * the scan's list (PPSSPP puts each new group in front).
 */
export function rosterEntries(halls: RosterHunter[][]): [Uint8Array, Uint8Array][] {
  const out: [Uint8Array, Uint8Array][] = [];
  const occupied = new Uint8Array(3);
  let count = 0;
  for (let hall = 0; hall < halls.length && hall < HALLS; hall++) {
    const inHall = halls[hall]!;
    if (inHall.length) occupied[hall >> 3]! |= 1 << (hall & 7);
    const hunters = inHall.slice(0, ROSTER_PER_HALL);
    if (count + hunters.length > ROSTER_MAX) continue;
    for (let slot = 0; slot < hunters.length; slot++, count++) {
      const { name, state } = hunters[slot]!;
      for (let half = 0; half < 2; half++) {
        const group = new Uint8Array(GROUP_LEN);
        group.set(name.subarray(half * GROUP_LEN, half * GROUP_LEN + GROUP_LEN));
        out.push([group, Uint8Array.of(ENTRY, hall, slot, half, state & 0xff, 0x57)]);
      }
    }
  }
  out.push([HEADER_NAME, Uint8Array.of(ENTRY, 0xff, ...occupied, count)]);
  return out;
}

/**
 * With more hunters than the roster names, how many are in every hall, so the
 * disc can still tell which are full: a scan entry of four bits a hall, the lower ones
 * first, over the group name (halls 0-15) and the BSSID's last four bytes.
 * ROSTER_PER_HALL at most, so no two spell a hall's group name. A disc from
 * before it takes it for another group, which it has no use for; one that
 * reads it has room for it past SCAN_ROOM, so it takes none of the parties'.
 * It's sent before everything else, so with SCAN_ROOM full an older disc loses only this.
 */
export function countsEntries(halls: RosterHunter[][]): [Uint8Array, Uint8Array][] {
  const bytes = new Uint8Array(HALLS / 2);
  let all = 0;
  halls.slice(0, HALLS).forEach((hunters, hall) => {
    const n = Math.min(hunters.length, ROSTER_PER_HALL);
    bytes[hall >> 1]! |= n << (4 * (hall & 1));
    all += n;
  });
  if (all <= ROSTER_MAX) return [];
  return [[bytes.slice(0, GROUP_LEN), Uint8Array.of(ENTRY, COUNTS, ...bytes.subarray(GROUP_LEN))]];
}

/** `text` in UTF-8, cut to at most `max` bytes between two characters. */
function utf8Within(text: string, max: number): Uint8Array {
  const out = new Uint8Array(max);
  const { written } = ENCODER.encodeInto(text, out);
  return out.subarray(0, written);
}

/**
 * The scan entries for the parties out on a quest, `room` at most, as
 * [group name, BSSID]. A party is some bytes over a few entries' group
 * names: a bit for each of its hunters' places in the roster, the minutes
 * they've been out (255 at most), the quest's name in UTF-8, and after a 0 its
 * monster, its stars, its map, its time limit and the place of the hunter who posted it, from 1 (a
 * disc from before them reads the name up to the 0), as many as there's room for: all but after a name
 * past 32 bytes, only the game's longest. Each entry's BSSID is
 * ENTRY, the hall, PARTY and which party of the hall, which entry, how many
 * the party has, and 'W'. A party's name goes in whole or not at all.
 */
export function partyEntries(halls: RosterParty[][], room: number): [Uint8Array, Uint8Array][] {
  const entries = (bytes: number) => Math.ceil(bytes / GROUP_LEN);
  let spare = room;
  // Every party's name before any's facts: those only take what's left.
  const listed = halls.slice(0, HALLS).flatMap((parties, hall) =>
    parties.slice(0, PARTIES_PER_HALL).flatMap((party, k) => {
      const places = party.hunters.filter((slot) => slot < ROSTER_PER_HALL);
      const name = utf8Within(party.quest, QUEST_NAME_BYTES);
      const least = entries(PARTY_HEAD + name.length);
      if (!places.length || least > spare) return [];
      spare -= least;
      return [{ ...party, hall, k, places, name, least }];
    }),
  );
  return listed.flatMap(({ hall, k, places, name, least, minutes, ...quest }) => {
    const { monster, stars, map, limit, poster } = quest;
    const by = poster !== undefined && places.includes(poster) ? poster + 1 : 0;
    const most = Math.min(PARTY_PARTS, least + spare) * GROUP_LEN;
    const after = [0, monster ?? 0, stars ?? 0, map ?? 0, limit ?? 0, by].slice(
      0,
      most - PARTY_HEAD - name.length,
    );
    if (!after.some((byte) => byte)) after.length = 0;
    const bytes = Uint8Array.of(
      places.reduce((bits, slot) => bits | (1 << slot), 0),
      Math.min(Math.max(minutes, 0), 255),
      ...name,
      ...after,
    );
    const count = entries(bytes.length);
    spare -= count - least;
    return Array.from({ length: count }, (_, part): [Uint8Array, Uint8Array] => {
      const group = new Uint8Array(GROUP_LEN);
      group.set(bytes.subarray(part * GROUP_LEN, (part + 1) * GROUP_LEN));
      return [group, Uint8Array.of(ENTRY, hall, PARTY | k, part, count, 0x57)];
    });
  });
}

export const ROSTER_ASK = 26;
export const ROSTER = 27;
export const ROSTER_ASK_SIZE = LINK_HEADER + 4;

/** Whether a ROSTER_ASK's disc takes the halls' languages: one from before them refuses an answer that long. */
export function asksLanguages(ask: Uint8Array): boolean {
  return ask[LINK_HEADER + 1] !== 0;
}

/** ROSTER_ASKs a login may send a second; more aren't answered. */
export const ROSTER_ASKS_PER_SECOND = 2;
/** Entries a ROSTER carries: a packet the disc's shared socket takes (blob/net-share.c, LONGEST). */
export const ROSTER_PART = 72;
const ROSTER_ENTRY = GROUP_LEN + 6;

/** Whether a beacon packet is a ROSTER_ASK. */
export function isRosterAsk(payload: Uint8Array): boolean {
  return (
    payload.length >= ROSTER_ASK_SIZE &&
    payload[4] === ROSTER_ASK &&
    new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true) === LINK_MAGIC
  );
}

/** The ROSTERs answering a ROSTER_ASK, with these scan entries: all full but the last. */
export function rosterPackets(
  ask: Uint8Array,
  entries: readonly [Uint8Array, Uint8Array][],
): Uint8Array[] {
  const parts = Math.ceil(entries.length / ROSTER_PART);
  return Array.from({ length: parts }, (_, part) => {
    const some = entries.slice(part * ROSTER_PART, (part + 1) * ROSTER_PART);
    const { out } = packet(ROSTER, LINK_HEADER + 4 + some.length * ROSTER_ENTRY);
    out.set([ask[LINK_HEADER]!, part, parts, some.length], LINK_HEADER);
    some.forEach(([name, bssid], k) => {
      const at = LINK_HEADER + 4 + k * ROSTER_ENTRY;
      out.set(name, at);
      out.set(bssid, at + GROUP_LEN);
    });
    return out;
  });
}

/** How many party entries a scan with this roster, and these `others`' groups, has room for. */
export function partyRoom(roster: number, others: number): number {
  return SCAN_ROOM - SCAN_REST - (roster - 1) - others;
}
