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
 * until the game opens its own port 10000 or 20000.
 */

import { EVENTS_PORT } from "./events.js";
import { HALL_PORT } from "./hall.js";
import { LINK_PORT } from "./link.js";
import { MARKS_PORT } from "./marks.js";
import { PACT_PORT } from "./pacts.js";

/** The game ports MHFU and Whetstone open PDP sockets on. */
export const GAME_PORTS: readonly number[] = [
  10000, // the game's own (blob/wardrobe.c)
  HALL_PORT, // the Gathering Hall's packets
  20001, // the game's own (blob/wardrobe.c)
  LINK_PORT, // village ghosts and linking
  20102, // the Wardrobe (blob/wardrobe.c)
  MARKS_PORT,
  EVENTS_PORT,
  PACT_PORT,
  20106, // hall equipment (blob/hall-equipment.c)
  20107, // hunt statistics (blob/hunt-stats.c)
];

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

/** A player's port offset from the ports of its open PDP sockets; undefined if it has none but port 0. */
export function offsetOf(ports: Iterable<number>): number | undefined {
  const votes = new Map<number, number>();
  for (const port of ports) {
    if (port === 0) continue; // PPSSPP leaves 0 as it is: it says nothing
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
  return best;
}
