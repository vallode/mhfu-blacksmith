/**
 * Signal bars (packages/whetstone/blob/signal-bars.c, the online.signal
 * option): each disc times its own round trip to the server, and shows its
 * party's beside their name plates in a quest.
 *
 * About once a second a disc online sends PING to the beacon from a PDP socket of
 * its own (port 20108, PPSSPP adds its offset), with link.ts's header: a stamp
 * from its microsecond clock, and its own round trip as it last worked it out.
 * The hub answers at once, with no wait for its next write batch, so the
 * time between the two is the round trip itself:
 *
 *   PING   game    stamp u32, its round trip in ms u16 (NONE: none yet), 0 [2];
 *                  0x8000 more while its connection is unsteady
 *   PINGS  server  stamp u32 (the PING's), count u8, 1, hunters in the halls
 *                  u16, then a member each: MAC [6], its round trip in ms u16
 *                  (NONE: none lately)
 *
 * PINGS lists the other members of the asker's Gathering Hall group, with
 * the round trip each last told; one that hasn't told any in STALE_MS has
 * NONE, and one whose disc never sent a PING (an older Whetstone) isn't
 * listed, so it gets no bars. A round trip goes on as told, its unsteady bit
 * and all, with the way between two linked servers added; the disc adds its
 * own. Elsewhere (the village) the list is empty.
 *
 * The hunters in the halls are those of the asker's game in any Gathering Hall,
 * on every linked server, out on a quest or not: the START menu's Online row
 * shows them (blob/village-ghosts.c), and asks with a PING from the village
 * ghosts' socket. The 1 before says the number is there: a server from before
 * it sent zeros, and discs from before it read neither.
 */

import { HEADER, LINK_MAGIC, packet } from "./link.js";

export const PING = 23;
export const PINGS = 24;
export const PING_SIZE = HEADER + 8;
/** No round trip: a disc that hasn't worked one out yet, or a member that told none lately. */
export const NONE = 0xffff;
/** How long a told round trip stands. */
export const STALE_MS = 5000;
/** PINGs a connection may send a second; more aren't answered. */
export const PINGS_PER_SECOND = 4;
/** Members a PINGS lists at most: a hall holds 4, or 6 with more hunters. */
export const PINGS_MAX = 15;
const ENTRY = 8;

/** Whether a beacon packet is a PING: the link magic, its type and its body. */
export function isPing(payload: Uint8Array): boolean {
  return (
    payload.length >= PING_SIZE &&
    payload[4] === PING &&
    new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true) === LINK_MAGIC
  );
}

/** A PING's stamp and the round trip it tells (undefined: none yet). */
export function readPing(payload: Uint8Array): { stamp: number; ms?: number } {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
  const ms = view.getUint16(HEADER + 4, true);
  return {
    stamp: view.getUint32(HEADER, true),
    ...(ms === NONE ? {} : { ms }),
  };
}

/** A member of the asker's group: its MAC, and its round trip in ms or NONE. */
export interface Told {
  mac: Uint8Array;
  ms: number;
}

/** The PINGS answering a PING with this stamp; `inHalls` is how many hunters the halls have. */
export function pingsPacket(stamp: number, members: readonly Told[], inHalls: number): Uint8Array {
  const count = Math.min(members.length, PINGS_MAX);
  const { out, view } = packet(PINGS, HEADER + 8 + count * ENTRY);
  view.setUint32(HEADER, stamp >>> 0, true);
  out[HEADER + 4] = count;
  out[HEADER + 5] = 1;
  view.setUint16(HEADER + 6, Math.min(inHalls, 0xffff), true);
  for (let k = 0; k < count; k++) {
    const at = HEADER + 8 + k * ENTRY;
    out.set(members[k]!.mac.subarray(0, 6), at);
    view.setUint16(at + 6, members[k]!.ms, true);
  }
  return out;
}

/** What a member last told (a PING's, never NONE), as PINGS gives it: NONE once STALE_MS old. */
export function toldNow(told: { ms: number; at: number }, now: number): number {
  return now - told.at > STALE_MS ? NONE : told.ms;
}
