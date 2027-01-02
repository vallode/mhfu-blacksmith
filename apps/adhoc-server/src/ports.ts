/**
 * PPSSPP's port offset: each PPSSPP adds its own (Settings, Networking, "Port
 * offset"; 10000 by default, often 0, up to 60000 in the menu and any u16 in its
 * ini) to every port the game uses, and the relay sees those ports. The sum
 * wraps past 65535 (PPSSPP's offset_port_simple): an offset of 60000 puts the
 * ghosts' 20100 on 14564. Port 0 stays 0, and a sum that wraps to 0 is 65535. Two players whose offsets differ would send to
 * ports the other hasn't opened, so the hub translates a datagram's ports from
 * the sender's offset to the receiver's.
 *
 * Nothing tells the server a player's offset; it's read from the PDP sockets
 * the player has open. MHFU and Whetstone open theirs on known game ports, so
 * each open port says the offset is that port less one of them. The offset is
 * the one most open ports agree on, and of those the roundest, as players pick
 * round numbers: 20102 alone could be 0 (the Wardrobe's port), 2 (the ghosts')
 * or 102 (the hall's), and 0 wins. Another open port settles most doubts; an
 * offset that isn't round may still read as a rounder neighbour (1230 for 1234)
 * until the game opens its own port 10000 or 20000. In the village a disc has the
 * ghosts' socket alone, and 20600 is as round at 10600 (the game's port) as at 500: there it's theirs.
 *
 * The offset can't change while a player is logged in, so one already read stands for as
 * long as no other has more of the open ports: with the features' sockets closed (a quest
 * departing), the game's 10000 alone on a player at 10000 is 20000 on the relay, which by
 * itself reads as the hall's port at 0.
 */

import { EVENTS_PORT } from "./events.js";
import { HALL_PORT } from "./hall.js";
import { LINK_PORT } from "./link.js";
import { MARKS_PORT } from "./marks.js";
import { PACT_PORT } from "./pacts.js";

/** The port offset a PPSSPP has unless its player changed it. */
export const DEFAULT_OFFSET = 10000;

/** The port the game sends its hall packets from, in the hall and on its quests. */
export const SENDING_PORT = 10000;

/** The game ports MHFU and Whetstone (NET_PORT_*, packages/whetstone/blob/net.h) open PDP sockets on. */
export const GAME_PORTS: readonly number[] = [
  SENDING_PORT,
  HALL_PORT, // the Gathering Hall's packets
  20001, // the game's own
  LINK_PORT, // village ghosts and linking
  20102, // the Wardrobe
  MARKS_PORT,
  EVENTS_PORT,
  PACT_PORT,
  20106, // hall equipment
  20107, // hunt statistics
  20108, // signal bars (signal.ts)
  20109, // the features' one socket, since 2026.12.20 (SHARED_PORT)
];

/**
 * Whetstone's online features' one socket (NET_PORT_SHARED,
 * packages/whetstone/blob/net-share.c). Discs before it opened one a feature,
 * on 20102 to 20108, and each opening stalls PPSSPP's relay mode for a round
 * trip to the server.
 */
export const SHARED_PORT = 20109;

/**
 * The older discs' ports for what players send each other (not the server),
 * by the packet's first word: the Wardrobe's looks, hall equipment and its
 * answers, hunt statistics.
 */
const OWN_PORT_BY_MAGIC: ReadonlyMap<number, number> = new Map([
  [0x31445257, 20102], // 'WRD1'
  [0x31514548, 20106], // 'HEQ1'
  [0x41514548, 20106], // 'HEQA'
  [0x31545348, 20107], // 'HST1'
]);
const OWN_PORTS: ReadonlySet<number> = new Set(OWN_PORT_BY_MAGIC.values());

/**
 * Where a packet sent to game port `port` goes for a player with no socket
 * there: one for a feature's own port to the shared socket, and one for the
 * shared socket to the feature's own, by what it holds; undefined otherwise.
 * So older discs and newer ones see each other.
 */
export function bridgedPort(port: number, payload: Uint8Array): number | undefined {
  if (OWN_PORTS.has(port)) return SHARED_PORT;
  if (port !== SHARED_PORT || payload.length < 4) return undefined;
  const magic =
    (payload[0]! | (payload[1]! << 8) | (payload[2]! << 16) | (payload[3]! << 24)) >>> 0;
  return OWN_PORT_BY_MAGIC.get(magic);
}

const PORT_RANGE = 0x10000;

/** `a - b` in u16 ports, wrapping as PPSSPP's do. */
function minus(a: number, b: number): number {
  return (a - b + PORT_RANGE) % PORT_RANGE;
}

/** A port as the relay sees it, from a game port and a player's offset (PPSSPP's offset_port_simple). */
export function relayPort(game: number, offset: number): number {
  if (game === 0) return 0;
  return (game + offset) % PORT_RANGE || PORT_RANGE - 1;
}

/** A game port, from a port as the relay sees it and a player's offset; 0 stays 0, as in relayPort. */
export function gamePort(port: number, offset: number): number {
  return port === 0 ? 0 : minus(port, offset);
}

/** Whether a port as the relay sees it is one of the game's at an offset. */
export function fits(port: number, offset: number): boolean {
  return GAME_PORTS.includes(gamePort(port, offset));
}

/** Trailing decimal zeros of a non-negative number; 0 counts as the roundest of all. */
function roundness(n: number): number {
  if (n === 0) return Infinity;
  let zeros = 0;
  while (n % 10 === 0) {
    n /= 10;
    zeros++;
  }
  return zeros;
}

/**
 * A player's port offset from the ports of its open PDP sockets; undefined if it has none but
 * port 0. `known`, the offset read before, wins a tie, but in the village
 * the ghosts' port does.
 */
export function offsetOf(
  ports: Iterable<number>,
  known?: number,
  village = false,
): number | undefined {
  const votes = new Map<number, number>();
  const ghosts: number[] = [];
  for (const port of ports) {
    if (port === 0) continue; // PPSSPP leaves 0 as it is: it says nothing
    if (village) ghosts.push(minus(port, LINK_PORT));
    for (const game of GAME_PORTS) {
      const offset = minus(port, game);
      votes.set(offset, (votes.get(offset) ?? 0) + 1);
    }
  }
  let best: number | undefined;
  let bestVotes = 0;
  for (const [offset, n] of votes) {
    if (n > bestVotes || (n === bestVotes && roundness(offset) > roundness(best!))) {
      best = offset;
      bestVotes = n;
    }
  }
  // Not if another is far rounder: 20109 alone, an older disc's, is 0 and not the ghosts' 9.
  const theirs = ghosts.find(
    (offset) =>
      votes.get(offset) === bestVotes &&
      (offset === best || roundness(best!) - roundness(offset) < 2),
  );
  if (theirs !== undefined) return theirs;
  return known !== undefined && bestVotes > 0 && votes.get(known) === bestVotes ? known : best;
}
