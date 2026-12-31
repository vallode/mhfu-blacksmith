/**
 * What the hub goes by: limits, rates, times and fixed values that more than one part of it, server.ts or
 * the tests need. One only a single part uses is in that part's file.
 */
import { macNumber, BEACON_BSSID } from "../protocol.js";
import type { Rate } from "./rate.js";

/**
 * PACTs a player may send a second, however many connections it has: a disc
 * sends one a second, and one each time its votes change. Each can reach
 * every hunter in the vote.
 */
export const PACTS_PER_SECOND = 10;

/**
 * Changes of a hunter's name, state and quest in a hall, and of its ghost's identity, taken a
 * second: a game makes one every few seconds. Each is told to every linked server, and kept for it until it has it. Past it a
 * packet is dropped; the game says its state again.
 */
export const HALL_NEWS_PER_SECOND = 10;

/** SOULs a player may send a second: a disc sends at most ten. */
export const SOULS_PER_SECOND = 15;

/**
 * Link packets (HELLO, PROOF, ENTER) a player may send a second: a disc sends one every 2 s
 * at most, and a PROOF as its CHALLENGE comes. Each can cost a lookup and a line of the log.
 */
export const LINKS_PER_SECOND = 5;

/**
 * HUNTs, apart: a disc with many to share sends the next as soon as the last is answered, one
 * at a time, so a round trip and a frame each. One past this isn't answered, and the disc
 * sends it again 5 s later.
 */
export const HUNTS_PER_SECOND = 20;

/**
 * Scans a control connection is answered at once in a second: a game's takes about one
 * (packages/whetstone/docs/online-hall.md). Past it, one more is answered at the next sweep, however
 * many were asked for: a scan is one byte in, and every group and the hall roster out.
 */
export const SCANS_PER_SECOND = 5;

/** How long another server has to say what it measures of a player (measureFar); the bot waits longer. */
export const MEASURE_MS = 3000;

export interface Limits {
  /** Connections in all (aemu_postoffice: `max_num_sessions`). */
  conns: number;
  /** Connections from one address (an IPv6 one's /64, addressKey); a LAN or a carrier's NAT shares one. */
  perIp: number;
  /** Relay sockets of one MAC (aemu_postoffice: `max_num_sessions_per_mac`). */
  perMac: number;
}

export const DEFAULT_LIMITS: Limits = { conns: 4000, perIp: 256, perMac: 20 };

/** On a full server, an address with more connections than this may lose one to a newcomer (Connections.makeRoom). */
export const CROWD = 32;

/** Packets for the home server a player may send a second: more than all its own limits together. */
export const FORWARDS_PER_SECOND = 120;

/**
 * A PTP connect has this long, from its init, to find a listener and be
 * accepted; aemu_postoffice's default (`connect_time_limit_ms`), checked
 * against it by scripts/differential.ts.
 */
export const PTP_CONNECT_LIMIT_MS = 5000;

/** A relay socket has this long to send its init (aemu_postoffice: `session_init_time_limit_ms`). */
export const INIT_LIMIT_MS = 5000;

/**
 * A held socket that has sent nothing for this long is dropped (Hub.sweep):
 * a frozen or gone PPSSPP. A disc's ghost socket sends a state every half second.
 */
export const HELD_IDLE_MS = 3 * 60_000;

/**
 * A control connection has this long to log in (Hub.sweep), whatever else it sends: PPSSPP
 * does as soon as it's connected.
 */
export const LOGIN_LIMIT_MS = 15_000;

/**
 * A control connection that says nothing for this long is dropped (Hub.sweep).
 * PPSSPP pings every 2 s, even with the game paused, but Android freezes the
 * whole app soon after it leaves the screen: a player who switches away for a
 * minute or two should find the session still there. It's also how long a
 * player whose connection died without a word (a killed app, a lost network)
 * stays listed: the socket's keepalive (server/sockets.ts, KEEP_ALIVE) takes longer. Its village ghost
 * goes sooner: discs drop one after 4 s without its states.
 */
export const CTL_IDLE_MS = 3 * 60_000;

/**
 * ... and in a Gathering Hall's group, this: a hall's slot, roster entry
 * and mark aren't held as long for a hunter who may not be back.
 */
export const CTL_HALL_IDLE_MS = 60_000;

/**
 * And for one whose hall party is out on a quest: longer than the minute the discs' own games keep
 * a silent hunter (`packages/whetstone/src/patches/net-patience.ts`), as a logout here ends it for
 * all of them at once. Losing the party there costs the hunt; in the hall, only a walk back in.
 * Theirs is emulated time, so this is longer down to two thirds of full speed.
 */
export const CTL_QUEST_IDLE_MS = 90_000;

/**
 * ... and while its party loads into a quest, this: the others' games wait for
 * it, so one that's gone holds them all on the loading screen. Five of
 * PPSSPP's pings missed, and nothing from its relay sockets either.
 */
export const CTL_LOADING_IDLE_MS = 10_000;

/**
 * How long what's known of a hunter lost in the middle of a quest is kept (Groups.away): a disc
 * whose connection is back joins its hall's group again, and goes on with its party
 * (`packages/whetstone/docs/hunt-rejoin.md`). Quests are over in 50 minutes, but one lost for this
 * long has most likely stopped playing.
 */
export const AWAY_MS = 5 * 60_000;

/** Hunters a hall has room for, as the game counts those there when one comes in. */
export const HALL_ROOM = 4;

/**
 * How long after a hunter of the party goes out on a quest the party may still be loading, unless
 * its games say where their hunters are first (PLACES_MS): the quest begins for all of them at once.
 */
export const LOADING_MS = 60_000;

/**
 * A game in a quest sends each other its hunter's place many times a second, 34 bytes to port
 * 20001. It sends some as its party leaves too, all in a second or so, then none until the quest
 * begins. So the quest's are ones that have come for this long with no gap over PLACES_GAP_MS:
 * a slow network can deliver the first lot late, but not spread out.
 */
export const PLACES_MS = 3000;

export const PLACES_GAP_MS = 1000;

export const PLACE_PORT = 20001;

export const PLACE_SIZE = 34;

export const OUT = 5;

export const HOUR_MS = 3_600_000;

/** Groups one control connection may join: each is told to everyone in the group. Past it, it's dropped. */
export const JOINS: Rate = { perSecond: 1, burst: 10 };

/** ... and one address (addressKey), whose burst is as many as it may have connections (DEFAULT_LIMITS). */
export const JOINS_PER_ADDRESS: Rate = { perSecond: 20, burst: 256 };

/** Logins from one address: all of a carrier's NAT may come back at once. Past it, one is dropped. */
export const LOGINS_PER_ADDRESS: Rate = { perSecond: 10, burst: 256 };

/**
 * Datagrams a player (MAC) may have delivered, a broadcast's counted once for each it goes to, up to
 * MAX_BROADCAST_CHARGE: a released disc moving in a village of 300 sends 4,500 a second. Past it
 * they're let go.
 */
export const PDP_PACKETS: Rate = { perSecond: 6000, burst: 12_000 };

/**
 * ... and their bytes with the relay's header, counted likewise: that disc's come to 315 KB a second.
 * The burst is half of what server/sockets.ts lets wait for a slow player (OUT_LIMIT) before it's dropped.
 */
export const PDP_BYTES: Rate = { perSecond: 512 * 1024, burst: 512 * 1024 };

/** An address may have this many players' worth of both, every copy of a broadcast counted. */
export const PDP_ADDRESS_SHARE = 20;

/**
 * Copies of a broadcast that count against its player: a crowd, which anyone can bring, can't use up
 * what the others in it may send. Its address pays for all of them, which bounds what one can cause.
 */
export const MAX_BROADCAST_CHARGE = 8;

/** Players of one address (addressKey) in a group: a household's or a carrier's, not a crowd. */
export const MAX_GROUP_PER_ADDRESS = 16;

/** Lines of the log for one MAC's logins, joins, logouts and failed PTP; how many were left out is on the next. */
export const LOG_LINES: Rate = { perSecond: 0.1, burst: 20 };

/** An address may have this many players' worth of them, as a MAC is anyone's to make up. */
export const LOG_ADDRESS_SHARE = PDP_ADDRESS_SHARE;

/**
 * ... for what an address does with no player to name: connections refused, or dropped before their
 * login or init, and PTP failures with no login from there. And for every address together, as addresses are cheap.
 */
export const LOG_ADDRESS_LINES: Rate = { perSecond: 0.1, burst: 20 };

export const LOG_STRANGER_LINES: Rate = { perSecond: 2, burst: 200 };

/** Players (or addresses) each of the hub's memories of them holds, the longest untouched let go first. */
export const REMEMBERED_MAX = 4096;

/** Ended shared-MAC addresses remembered on one login (Conn.strangers), oldest dropped past this. */
export const MAX_STRANGERS = 64;

/**
 * Chat's rate limit, a token bucket per client: a burst of CHAT_BURST
 * messages, then one more each CHAT_REFILL_MS. Stock allows one a second with
 * no burst, which drops the second of two quick lines.
 */
export const CHAT_BURST = 5;

export const SERVER_NAME = new Uint8Array(128).map((_, i) => "Server".charCodeAt(i) || 0);

/**
 * The village ghosts' group (packages/whetstone/blob/village-ghosts.c, GROUP),
 * where Whetstone discs talk to the server: the beacon is announced in it as
 * a peer, since PPSSPP sends a datagram only to a MAC it has been told of.
 */
export const LINK_GROUP = "POKKE";

/** Why a PTP socket is dropped that would take the place of another address's (Seats.keeps). */
export const IN_USE = "that player's socket is open from another address";

/**
 * How long after a proof a new login from the same MAC and address may go by
 * that hunter's name before its own proof: the hall is a login of its own,
 * whose hunter gives its name before it can prove itself. For names only; a
 * mark waits for the login's own proof.
 */
export const VOUCH_MS = 6 * 60 * 60 * 1000;

export const BEACON_NUMBER = macNumber(BEACON_BSSID);

/** What the hub answers a disc's state with (aliveEvery): 'GHA2', a size no ghost packet has. */
export const ALIVE_PACKET = Uint8Array.of(0x47, 0x48, 0x41, 0x32);

/**
 * Every how many of a disc's states the hub answers (HubOptions.aliveEvery): a
 * protocol constant, as discs take 240 frames without an answer (SILENT in
 * village-ghosts.c) for a lost session, and send a state at least every 15.
 */
export const ALIVE_EVERY = 4;

/**
 * A player in a group for this long with no relay socket has none coming:
 * PPSSPP's relay is off, or its port doesn't get through. Counted from
 * joining, as a disc opens its sockets only then: one reading the hall list
 * has none, and nothing wrong.
 */
export const NO_RELAY_MS = 10_000;
