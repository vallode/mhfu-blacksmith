/**
 * The server's core: the PRO ad hoc server and aemu_postoffice relay, over
 * connections that each carry one of PPSSPP's streams (see protocol.ts). It
 * knows nothing of sockets: server.ts feeds it what each TCP connection
 * reads, and the tests feed it bytes.
 *
 * Groups belong to a game (protocol.ts's gameKey: MHFU's EU, US and JP codes
 * are one game), as on a stock PRO server. What it adds to a stock pair:
 * - The beacon: a Whetstone disc's scan ends with the group BEACON, which
 *   tells the disc it's on Whetstone's server; it won't go online elsewhere.
 * - The village's group, POKKE, is in a Whetstone disc's scan with nobody in it
 *   too, so a join never waits for a group whose last hunter just left.
 * - Interest (optional): Whetstone's village ghost packets go to each player
 *   at full rate only from its nearest peers; the rest at most every so often.
 * - Away: a player out of the village (on a quest) draws no ghosts, so it's
 *   sent each peer's state only when the peer changes place, and every
 *   AWAY_EVERY_MS to keep the peer counted online; no identities.
 * - Batching: a connection that was sent nothing for flushMs gets what comes at once;
 *   what follows within flushMs goes out in one write.
 * - Linking (optional): PDP datagrams a Whetstone disc sends to the beacon's
 *   MAC go to link.ts, never to a player, and its answers come back as
 *   datagrams from the beacon, on the port they were sent to (the ghosts'
 *   20100 plus the player's PPSSPP port offset, which the relay sees). A hunter it proves or links is kept on
 *   the player's control connection for the session.
 * - Port offsets (ports.ts): PPSSPP adds its player's own to every port, so a
 *   datagram's ports are translated from the sender's offset to the receiver's.
 * - A PDP datagram sent to the broadcast MAC (ff:ff:ff:ff:ff:ff) goes to
 *   everyone else in the sender's group with that port open. PPSSPP sends a
 *   broadcast as a copy per peer, so this only matters to other clients.
 * - The hub (protocol.ts's HUB_MAC): a peer everyone in the village group is
 *   told of, which no player is. A datagram sent to it goes to the group as
 *   a broadcast does, so a newer disc uploads each packet once.
 * - Ghost versions: released discs send v1 ghost packets a copy per peer,
 *   newer ones v2 to the hub (ghost.ts). Each PDP socket's version is what it
 *   last sent, and what it gets is translated to it.
 * - The hall roster (hall.ts): who is in each Gathering Hall, with names and
 *   quests read from the game's hall packets, in the scans of a disc that
 *   reads it, which is also told of the beacon in a hall so a hunter alone in
 *   one still sends its packets somewhere.
 * - Other servers (peers.ts, optional): each tells the others of its logins, relay sockets and
 *   groups, and keeps a mirror of theirs (Conn.server), a Conn with nothing at the other end of it. So
 *   everything here that asks who's in a group or where a datagram goes finds players of any
 *   server. A datagram for others' players goes to each of their servers once, whose hub sends it
 *   on to its own, by its own rules. What's for the beacon goes to the home server, but pings.
 */

import {
  BROADCAST,
  BROADCAST_NUMBER,
  CTL_C2S_SIZE,
  GROUP_LEN,
  INIT_PDP,
  INIT_PDP_UNRELIABLE,
  INIT_PTP_ACCEPT,
  INIT_PTP_CONNECT,
  INIT_PTP_LISTEN,
  INIT_SIZE,
  NICKNAME_LEN,
  OPCODE_CHAT,
  OPCODE_CONNECT,
  OPCODE_DISCONNECT,
  OPCODE_LOGIN,
  OPCODE_PING,
  OPCODE_SCAN,
  OPCODE_SCAN_COMPLETE,
  PDP_BLOCK_MAX,
  PDP_HEADER,
  bssidPacket,
  chatPacket,
  concat,
  connectPacket,
  disconnectPacket,
  fieldText,
  groupBssid,
  macBytes,
  macKey,
  macNumber,
  ptpConnectPacket,
  scanPacket,
  gameKey,
  BEACON,
  BEACON_BSSID,
  WHETSTONE_PRODUCT,
  HUB,
  HUB_GROUP,
  HUB_IP,
  HUB_MAC,
  HUB_NAME,
  HUB_NUMBER,
} from "./protocol.js";
import {
  type Ghost,
  type Kind,
  IDENTITY,
  OPAQUE,
  STATE,
  V1,
  ghostKind,
  ghostName,
  ghostSignature,
  readGhost,
  sameV1Name,
  stateToV1,
  v1ToIdentity,
  v1ToState,
} from "./ghost.js";
import type { Days, Online } from "./days.js";
import { ENTER, FALLBACK_NAME, HELLO, LINK_MAGIC, PROOF, addressKey, type Linker } from "./link.js";
import { HUNT } from "./hunts.js";
import { MARKS_ASK_GAP_MS, askedMacs, isMarksAsk, macHex, type Marks } from "./marks.js";
import { EVENTS_PER_SECOND, isEventsPacket, type EventQuests } from "./events.js";
import { isReleaseAsk, type Releases } from "./releases.js";
import { isPact, readPact, type Pacts } from "./pacts.js";
import { questMonster, questName, questPlace, questStars } from "./labels.js";
import { isQuestPacket, type QuestLog } from "./quest-log.js";
import { isSoul, readSoul, type Souls } from "./souls.js";
import { PINGS_PER_SECOND, isPing, pingsPacket, readPing, toldNow, type Told } from "./signal.js";
import { STAND_IN_NICKNAME, untagged, vouched, type Names } from "./names.js";
import { bridgedPort, gamePort, offsetOf, relayPort } from "./ports.js";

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
/**
 * A party's hunters leave within this of the one before: their games load the quest at once. A
 * taker back from one can't have the next loading as soon.
 */
const LEFT_TOGETHER_MS = 30_000;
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
import {
  HALLS,
  HALL_PORT,
  type RosterHunter,
  type RosterParty,
  hallGroup,
  hallIndex,
  isHallMove,
  isTraining,
  nameText,
  nicknameName,
  readHallPacket,
  readsRoster,
  partyEntries,
  partyRoom,
  ROSTER_ASKS_PER_SECOND,
  isRosterAsk,
  rosterEntries,
  rosterName,
  rosterPackets,
} from "./hall.js";
import { type Presence } from "./stats.js";
import {
  CONTROL,
  DATAGRAM,
  DELIVER,
  PTP,
  type PeerHunter,
  type PeerMessage,
  type QuestOn,
  decodeFrame,
  encodeFrame,
} from "./peer-wire.js";
import { HOME } from "./peers.js";
import type { FarPlayer, PingFigures } from "./ping.js";

/** How long another server has to say what it measures of a player (measureFar); the bot waits longer. */
export const MEASURE_MS = 3000;

/** One connection's transport, as the hub sees it. */
export interface Link {
  /** Where it came from, for the per-address limit. */
  ip?: string;
  send(data: Uint8Array): void;
  close(reason: string): void;
}

/** "rival": a PDP socket kept off its port by one from another address (Hub.keeps). */
type PoMode = "init" | "pdp" | "rival" | "listen" | "connect" | "ptp";

export interface Limits {
  /** Connections in all (aemu_postoffice: `max_num_sessions`). */
  conns: number;
  /** Connections from one address (an IPv6 one's /64, addressKey); a LAN or a carrier's NAT shares one. */
  perIp: number;
  /** Relay sockets of one MAC (aemu_postoffice: `max_num_sessions_per_mac`). */
  perMac: number;
}

export const DEFAULT_LIMITS: Limits = { conns: 4000, perIp: 256, perMac: 20 };

export interface HubOptions {
  /** What one server, address and player may hold; DEFAULT_LIMITS when undefined. */
  limits?: Limits;
  /**
   * What a connection is sent goes at once, then what comes within this long of that
   * together (0: each on its own, at once).
   */
  flushMs: number;
  /** Village ghost interest management; off when undefined. */
  interest?: InterestOptions;
  /**
   * Answer every this many of a v2 disc's ghost states to the hub (the first
   * at once) with ALIVE_PACKET from the hub: a disc that hears nothing at all
   * for a while knows its session is gone and joins again. Counted in states,
   * not time, so it keeps pace with the disc's frames at any emulation speed.
   * Off when undefined or 0.
   */
  aliveEvery?: number;
  /**
   * A chat line from Server to a Whetstone disc as it logs in, at most once a
   * day per player (MAC); none when undefined. At most 63 bytes.
   */
  welcome?: string;
  /**
   * A chat line from Server to a Whetstone disc in a group with no relay
   * socket (NO_RELAY_MS), at most once an hour per player; none when
   * undefined. At most 63 bytes.
   */
  relayHelp?: string;
  /** Counts each day's players (days.ts); none when undefined. */
  days?: Pick<Days, "login">;
  /** Links hunters to Discord accounts (link.ts); off when undefined. */
  linker?: Linker;
  /** Answers a disc's MARKS_ASK in a hall with its hunters' marks (marks.ts); with `linker` only. */
  marks?: Marks;
  /** The names only their owners may go by (names.ts); none when undefined. */
  names?: Names;
  /** Hands out event quests to any disc that asks (events.ts); off when undefined. */
  events?: EventQuests;
  /** Tells a disc that asks when a newer Whetstone is out (releases.ts); off when undefined. */
  releases?: Releases;
  /** Logs how each hunter's online quest goes and ends (quest-log.ts); not when undefined. */
  quests?: QuestLog;
  /** Runs the Hunter's Pact votes of online quests (pacts.ts); none when undefined. */
  pacts?: Pacts;
  /**
   * A line for the server's log (journald stamps the time): each login, group
   * joined, kick and control connection's end, for working out why a player
   * can't get online. None when undefined. A caught error (Hub.failed) comes
   * as level "error".
   */
  log?: (line: string, level?: "warn" | "error") => void;
  /** Keeps Soullink's shared health on online quests (souls.ts); none when undefined. */
  souls?: Souls;
  /** The other servers (peers.ts); undefined when this is the only one. */
  peers?: PeerPort;
  /** The round trip on a player's connections (ping.ts), for a server that asks; none when undefined. */
  measure?: (links: Link[]) => Promise<PingFigures | undefined>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/** The way to the other servers, as the hub uses it. */
export interface PeerPort {
  /** This server's number; HOME has the linker, marks, pacts, souls and events. */
  self: number;
  /** Sends a server a frame of peer-wire.ts's. */
  send(id: number, frame: Uint8Array): void;
  /** The round trip to a server (ms), once known. */
  rtt(id: number): number | undefined;
  /** Whether a server can be asked to `measure` now: it's connected, and of a release that does. */
  measures(id: number): boolean;
}

export interface InterestOptions {
  /** Each player gets every packet of its nearest this many peers in the same place. */
  nearest: number;
  /** ... and of the others one every this many ms, or when they change what they do. */
  farEveryMs: number;
  /** ... and nothing at all of those past the nearest this many; no cap when undefined. */
  max?: number;
}

export interface Counters {
  msgsIn: number;
  bytesIn: number;
  msgsOut: number;
  bytesOut: number;
}

interface Group {
  key: string;
  game: string;
  name: Uint8Array;
  text: string;
  bssid: Uint8Array;
  members: Set<Conn>;
  /** The Gathering Hall it is, 0-23, or -1 (hall.ts). */
  hall: number;
}

type ScanEntry = [name: Uint8Array, bssid: Uint8Array];

/** What a scan says of the halls (Hub.roster). */
type Roster = Record<"halls" | "hunters" | "parties", ScanEntry[]>;

/** A game's roster as last made, and what it holds for (Hub.roster). */
interface MadeRoster {
  roster: Roster;
  /** Hub.proofs then: a nickname in it may be a protected one. */
  proofs: number;
  /** It says the same from `from` to before `until` (hub clock), if nothing changes. */
  from: number;
  until: number;
}

/** A ghost state in the version it wasn't sent in, once a receiver has needed it (Hub.state). */
interface Converted {
  payload?: Uint8Array;
}

/** Who's where (Hub.counts). */
export interface Counts {
  hunters: number;
  village: number;
  /** Each hall with a group, by its number from 1. */
  halls: { hall: number; hunters: number }[];
  training: number;
}

/** Another server, and its players as this one knows them. */
interface Peer {
  id: number;
  /** Its logins and relay sockets, by its numbers for them. */
  conns: Map<number, Conn>;
  /** The far ends of PTP connections to it, by streamKey. */
  streams: Map<string, Conn>;
}

const streamKey = (stream: number, ours: boolean) => `${ours ? "ours" : "theirs"}:${stream}`;

/** Packets for the home server a player may send a second: more than all its own limits together. */
export const FORWARDS_PER_SECOND = 120;

const EMPTY = new Uint8Array(0);
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();
/**
 * A PTP connect has this long, from its init, to find a listener and be
 * accepted; aemu_postoffice's default (`connect_time_limit_ms`), checked
 * against it by scripts/differential.ts.
 */
const PTP_CONNECT_LIMIT_MS = 5000;
const PTP_CONNECT_RETRY_MS = 250;
/** A player's PTP failures are logged at most this often: a game may try again and again. */
const PTP_LOG_MS = 5000;
/** A relay socket has this long to send its init (aemu_postoffice: `session_init_time_limit_ms`). */
const INIT_LIMIT_MS = 5000;
/**
 * PDP sockets one player (MAC) may have held past the init limit for a
 * login that hasn't come (Hub.hold); a newer one takes the oldest's place.
 * Under the relay sockets it may have logged in (DEFAULT_LIMITS.perMac).
 */
const HELD_PER_MAC = 8;
/**
 * ... and one address, and everyone: past these, one isn't held but
 * dropped (a client names any MAC it likes). Enough for a carrier's NAT
 * with several players back from the background at once.
 */
const HELD_PER_IP = 64;
const HELD_MAX = 1000;
/**
 * A held socket that has sent nothing for this long is dropped (Hub.sweep):
 * a frozen or gone PPSSPP. A disc's ghost socket sends a state every half second.
 */
const HELD_IDLE_MS = 3 * 60_000;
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
 * stays listed: the socket's keepalive (server.ts, KEEP_ALIVE) takes longer. Its village ghost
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
/** The hall states (hall.ts) of a hunter at the gate, and out on a quest. */
const AT_GATE = 4;
const OUT = 5;
/** A state packet's taker with no quest taken. */
const NOBODY = "000000000000";
/**
 * A login on a MAC whose older login has said nothing for this long takes
 * its place: the same PPSSPP back (PPSSPP pings every 2 s), not another
 * that shares the MAC.
 */
const STALE_LOGIN_MS = 10_000;
const HOUR_MS = 3_600_000;
/** Logins kept a MAC, for ClientStats.loginsHour (dashboard.ts shows this many as "20+"). */
const LOGINS_KEPT = 20;
/** A token bucket's size and how fast it fills again (Bucket). */
export interface Rate {
  perSecond: number;
  burst: number;
}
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
 * The burst is half of what server.ts lets wait for a slow player (OUT_LIMIT) before it's dropped.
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
/** What a relay socket may have sent that nothing is reading yet: a PTP connect's bytes before its accept. */
const PTP_EARLY_MAX = 64 * 1024;
/** How often a player's nearest-peers radius is worked out again. */
const RADIUS_MS = 250;
/** A sender's identity goes to a player at most this often, unless it changes. */
const IDENTITY_EVERY_MS = 2000;
/**
 * A player out of the village is sent a peer's state at most this often, unless
 * the peer changes place: the disc counts a peer online for 10 s after its last.
 */
const AWAY_EVERY_MS = 3000;
/** A ghost state's move when Online is going off (with in_village 0), in either version. */
const MOVE_GONE = 4;

/**
 * Chat's rate limit, a token bucket per client: a burst of CHAT_BURST
 * messages, then one more each CHAT_REFILL_MS. Stock allows one a second with
 * no burst, which drops the second of two quick lines.
 */
const CHAT_BURST = 5;
const CHAT_REFILL_MS = 1000;
const SERVER_NAME = new Uint8Array(128).map((_, i) => "Server".charCodeAt(i) || 0);
/**
 * The village ghosts' group (packages/whetstone/blob/village-ghosts.c, GROUP),
 * where Whetstone discs talk to the server: the beacon is announced in it as
 * a peer, since PPSSPP sends a datagram only to a MAC it has been told of.
 */
const LINK_GROUP = "POKKE";
/** The beacon's address as a peer: TEST-NET-1, which no player has and nothing answers. */
const BEACON_IP = 0xc0000201;
const BEACON_NAME = new Uint8Array(NICKNAME_LEN).map((_, i) => "Whetstone".charCodeAt(i) || 0);
const CHAT_SLOW_DOWN = chatText("You are sending messages too often, please slow down :)");
/** Told to each of two players whose PPSSPPs share a MAC, once they're both linked or want one port. */
const SHARED_MAC = chatText("Another PPSSPP here has your MAC: change it in Networking");
/** ... and each login once in this long. */
const SHARED_MAC_EVERY_MS = 60 * 60 * 1000;
/** Why a PTP socket is dropped that would take the place of another address's (Hub.keeps). */
export const IN_USE = "that player's socket is open from another address";
/** Told to a player who shows as someone else for using a protected name (names.ts). */
const NAME_TAKEN = "Others see you as Hunter: that name is a team member's";
/** ... once they've been in the group this long: a name's owner has proven it by then. */
const NAME_TAKEN_MS = 30_000;
/** ... and once in this long. */
const NAME_TAKEN_EVERY_MS = 60 * 60 * 1000;
/**
 * How long after a proof a new login from the same MAC and address may go by
 * that hunter's name before its own proof: the hall is a login of its own,
 * whose hunter gives its name before it can prove itself. For names only; a
 * mark waits for the login's own proof.
 */
const VOUCH_MS = 6 * 60 * 60 * 1000;
const BEACON_NUMBER = macNumber(BEACON_BSSID);
/** No player may log in as the beacon: discs take what comes from it as the server's. */
const BEACON_MAC = macKey(BEACON_BSSID, 0);
/** What the hub answers a disc's state with (aliveEvery): 'GHA2', a size no ghost packet has. */
export const ALIVE_PACKET = Uint8Array.of(0x47, 0x48, 0x41, 0x32);
/**
 * Every how many of a disc's states the hub answers (HubOptions.aliveEvery): a
 * protocol constant, as discs take 240 frames without an answer (SILENT in
 * village-ghosts.c) for a lost session, and send a state at least every 15.
 */
export const ALIVE_EVERY = 4;
/** How long a player who was welcomed isn't welcomed again. */
const WELCOME_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * A player in a group for this long with no relay socket has none coming:
 * PPSSPP's relay is off, or its port doesn't get through. Counted from
 * joining, as a disc opens its sockets only then: one reading the hall list
 * has none, and nothing wrong.
 */
export const NO_RELAY_MS = 10_000;
/** How long a player who was told so (HubOptions.relayHelp) isn't told again; each hall or village is a login. */
const RELAY_HELP_EVERY_MS = 60 * 60 * 1000;

/** A chat message's 64 bytes: the text, cut at 63, then NULs. */
function chatText(text: string): Uint8Array {
  const out = new Uint8Array(64);
  out.set(ENCODER.encode(text).subarray(0, 63));
  return out;
}

/**
 * A login that ends after this long with nothing from its player is logged with how long:
 * PPSSPP pings every 2 s, so it was cut off that long before, whatever ended it.
 */
const QUIET_LOG_MS = 5000;

/** Longest UTF-8-valid prefix of `bytes` within `maxBytes`. */
function utf8Prefix(bytes: Uint8Array, maxBytes: number): Uint8Array {
  if (bytes.length <= maxBytes) return bytes;
  let len = maxBytes;
  while (len > 0 && (bytes[len]! & 0xc0) === 0x80) len--;
  return bytes.subarray(0, len);
}

/** Formats `[<tag>] <raw>` into a 64-byte NUL-terminated chat message, keeping `[<tag>] ` intact. */
function taggedChatMessage(raw: Uint8Array, tag: string): Uint8Array {
  const out = new Uint8Array(64);
  const prefix = ENCODER.encode(`[${tag}] `);
  const max = 63;
  if (prefix.length >= max) {
    const inner = utf8Prefix(ENCODER.encode(tag), max - 2);
    out[0] = 0x5b; // '['
    out.set(inner, 1);
    out[1 + inner.length] = 0x5d; // ']'
    return out;
  }
  const kept = utf8Prefix(raw, max - prefix.length);
  out.set(prefix);
  out.set(kept, prefix.length);
  return out;
}

class Conn {
  inbuf: Uint8Array = EMPTY;
  /** When the hub last answered this connection's MARKS_ASK (marks.ts). */
  marksAt?: number;
  /** On a login: the second its player's event quest asks are counted in, and how many it has made. */
  eventsSecond?: number;
  eventsAsked?: number;
  /** On a login: when the hub last answered its player's RELEASE_ASK (releases.ts). */
  releaseAt?: number;
  /** The second its PACTs are counted in, and how many it has sent (PACTS_PER_SECOND). */
  pactsSecond?: number;
  pactsAsked?: number;
  /** The second its SOULs are counted in, and how many it has sent (SOULS_PER_SECOND). */
  soulsSecond?: number;
  soulsAsked?: number;
  /** On a login: the second its link packets are counted in, and how many it has sent, HUNTs apart. */
  linksSecond?: number;
  linksAsked?: number;
  huntsAsked?: number;
  /** On a login: the second its PINGs are counted in, and how many it has sent (signal.ts). */
  pingSecond?: number;
  pingsAsked?: number;
  /** On a login: the second its ROSTER_ASKs are counted in, and how many it has sent (hall.ts). */
  rosterSecond?: number;
  rostersAsked?: number;
  /** On a login: the round trip its disc last told in a PING, and when (hub clock). */
  told?: { ms: number; at: number };
  /** What's waiting to be sent, in one buffer: out[0..outLen). */
  out?: Uint8Array;
  outLen = 0;
  /** How big the last flush was, to size the next buffer. */
  outHint = 1024;
  /** When output last went out (hub clock). */
  flushedAt = -Infinity;
  counters: Counters = { msgsIn: 0, bytesIn: 0, msgsOut: 0, bytesOut: 0 };
  /** When it last sent anything (hub clock). */
  heardAt = 0;
  closed = false;
  // ctl
  mac?: string;
  macNum = 0;
  macRaw?: Uint8Array;
  name?: Uint8Array;
  product?: string;
  ip = 0;
  group?: Group;
  /** The address it came from. */
  addr?: string;
  /** ... as addresses are told apart (addressKey): an IPv6 one's /64. Set with `cameFrom`. */
  addrKey?: string;
  /** On a login: the groups it may still join (JOINS). */
  joins?: Bucket;
  /** On a login, or a relay socket with none: what its player may still have delivered (PDP_PACKETS, PDP_BYTES). */
  pdpPackets?: Bucket;
  pdpBytes?: Bucket;
  /** Whether it counts against its MAC's relay sockets. */
  counted = false;
  /** Chat messages this client may still send at once (CHAT_BURST at most), as of chatAt. */
  chatTokens = CHAT_BURST;
  /** When chatTokens was last brought up to date (hub clock). */
  chatAt = 0;
  /**
   * The linked hunter this player proved to be this session (link.ts), hex. On a relay socket from
   * another address than its login's (Hub.voiceOf): the one proven over it.
   */
  hunter?: string;
  /** When it was opened (hub clock), for the log. */
  openedAt = 0;
  /** Relay sockets its player opened while it was logged in, for the log. */
  relaySockets = 0;
  /**
   * On a login: its player's PPSSPP port offset as last read, kept while no PDP socket is open (ports.ts).
   * On a PDP socket: its login's (loginOf), by which its ports are translated.
   */
  offset?: number;
  /** ... and whether it was read from PDP sockets of the login's own address, so nobody else's count any more (Hub.readOffset). */
  offsetHere = false;
  /** On a login: when a PTP failure of its player's was last logged (Hub.logPtp). */
  ptpLoggedAt?: number;
  /** Its scans, and when it last asked for one, for the log. */
  scans = 0;
  scanAt = 0;
  /** The second its scans are counted in, and how many were answered (SCANS_PER_SECOND). */
  scansSecond?: number;
  scansAnswered = 0;
  /** It asked for more, and is owed one answer at the next sweep. */
  scanOwed = false;
  /** When it joined the group it's in. */
  groupAt = 0;
  /** The group it last left and when, for the log. */
  left?: { group: string; at: number };
  /** Leaves it sent with no group to leave, for the log. */
  strayLeaves = 0;
  /** In a group with no relay socket for NO_RELAY_MS (Hub.checkRelay), until it opens one. */
  noRelay = false;
  /**
   * On a login given its MAC back (Hub.handBack): the addresses (addrKey) of the logins that shared it
   * and ended. A relay socket from one isn't this player's.
   */
  strangers?: Set<string>;
  /** On a login: a relay socket has come from its own address, so one from elsewhere can't say who it is (Hub.link). */
  relayHere = false;
  /** On a login: when it was last told SHARED_MAC. */
  sharedAt?: number;
  /** The last broadcast it was a target of (Hub.fanOut). */
  fanned = 0;
  /** On a relay socket: it may be an ended login's on its MAC, so it goes once silent (Hub.handBack). */
  unsure = false;
  /** On a login: its hunter's name, from its hall (hall.ts) or village (ghost.ts) packets: UTF-16, 8 characters. */
  hallName?: Uint8Array;
  /** Its hunter's state in the hall it's in, from its hall packets; 0 when not known. */
  hallState = 0;
  /** The MAC of the hunter who took its quest, from its hall packets (hall.ts). */
  hallTaker?: string;
  /** When its hunter last went out on a quest (hub clock), by its hall packets. */
  outAt?: number;
  /** What the linked servers were last told of its ghost (heard): its version, and which identity. */
  ghostTold?: { version: 1 | 2; gen: number };
  /** The quest it's out on, as it was called when it left (partiesOut). */
  quest?: QuestOn;
  /** The second what's new of its hunter is counted in, and how much (HALL_NEWS_PER_SECOND). */
  hallSecond?: number;
  hallNews?: number;
  /** Since then, its game's current run of places, and when that showed it's in the quest (PLACES_MS). */
  places?: { from: number; to: number };
  huntingAt?: number;
  /** Its pact socket (pacts.ts): the relay socket its last PACT came from, and that socket's port. */
  pactSocket?: { conn: Conn; port: number };
  // po
  mode: PoMode = "init";
  port = 0;
  /** When this socket's address has held its port since (inherited on same-address replacement, Hub.stays). */
  since?: number;
  dmac?: string;
  dport = 0;
  /** The MAC a relay socket's init sends to, as a number. */
  dmacNum = 0;
  peer?: Conn;
  /** When a PTP connect began (hub clock). */
  connectAt?: number;
  timer?: unknown;
  /** Drops a relay socket that never sends its init, or holds one whose player hasn't logged in. */
  initTimer?: unknown;
  /** The MAC a relay socket's init names, while its player has not logged in yet. */
  waitingFor?: string;
  ghost?: Ghost;
  /** The ghost version this PDP socket last sent (1 or 2); undefined: none yet. */
  version?: 1 | 2;
  /** Its latest identity (a v2 identity packet; for v1, made from the name), and a count of its changes. */
  identity?: Uint8Array;
  identityGen = 0;
  /** Which of each sender's identities it was last given, and when. */
  identities?: WeakMap<Conn, { at: number; gen: number }>;
  radius2 = Infinity;
  /** The squared distance past which it gets nothing from its place (the interest cap). */
  max2 = Infinity;
  radiusAt = -Infinity;
  sentAt?: WeakMap<Conn, { at: number; sig: number }>;
  /** What of each sender's state it was last given while away from the village (awayDue). */
  awaySent?: WeakMap<Conn, { at: number; sig: number }>;
  /** States to the hub until the next ALIVE_PACKET. */
  aliveIn = 0;
  /** The last name its player's own packets gave, and whether it may go by it (Hub.mayShow). */
  named?: {
    name: string;
    allowed: boolean;
    /** For a protected name: whose login that was for, and Hub.proofs then. None: anyone's name. */
    proven?: { owner?: Conn; proofs: number };
  };
  // Linked servers.
  /** The server it's on, for a mirror of another's; undefined for this one's own. */
  server?: number;
  /** A login's or relay socket's number, by its own server. */
  id = 0;
  /** When it came, for which of two on one MAC (or port) is newer, the same on every server (Hub.nextStamp). */
  stamp = 0;
  /** On the far end of a PTP connection to another server: its number, and whether this server gave it. */
  stream?: { id: number; ours: boolean };
  /** On a login: the second its packets for the home server are counted in, and how many (FORWARDS_PER_SECOND). */
  forwardsSecond?: number;
  forwards?: number;

  constructor(
    readonly kind: "ctl" | "po",
    readonly link: Link,
  ) {}

  cameFrom(addr: string | undefined): void {
    this.addr = addr;
    this.addrKey = addr === undefined ? undefined : addressKey(addr);
  }
}

/**
 * What of a Conn means something only in its own process, so the next one isn't told
 * (Hub.handOver): its link and timers, its output (sent first), its group (which lists its
 * members), what it was last given of each sender, which is only sent again, and whether it may
 * go by its name, worked out again. Any other field goes along by itself; one added to Conn that
 * can't be copied has to be named here.
 */
const OWN = [
  "link",
  "out",
  "outLen",
  "outHint",
  "flushedAt",
  "timer",
  "initTimer",
  "group",
  "identities",
  "sentAt",
  "awaySent",
  "addrKey",
  "fanned",
  "named",
] as const satisfies readonly (keyof Conn)[];

/** A Conn for the next process; other connections it points at are places in HubState.conns. */
type ConnState = Omit<Conn, (typeof OWN)[number] | "peer" | "pactSocket" | "cameFrom"> & {
  peer?: number;
  pactSocket?: { conn: number; port: number };
};

/** What's left of a Rate, as of `at` (hub clock); below 0 when the last thing taken cost more than there was. */
interface Bucket {
  left: number;
  at: number;
}

/** What's left of the log for someone, and the lines of theirs left out since the last. */
interface LogRoom {
  room: Bucket;
  missed: number;
}

/** What an address may still do. */
interface AddressRates {
  logins: Bucket;
  joins: Bucket;
  pdpPackets: Bucket;
  pdpBytes: Bucket;
}

/** Who a MAC was last proven to be, and where from and when (VOUCH_MS). */
interface Vouch {
  hunter: string;
  addr?: string;
  at: number;
}

/** Everything the hub knows, for the process that takes over from this one (handover.ts). */
export interface HubState {
  conns: ConnState[];
  groups: (Omit<Group, "members"> & { members: number[] })[];
  users: [mac: string, conn: number][];
  /** Each MAC's newest login's; that login has it too, but for an older release's. */
  offsets: Map<number, number>;
  /** Held relay sockets, and PTP connects waiting to be accepted, as places in `conns`. */
  held: number[];
  connects: number[];
  nextIp: number;
  welcomed: Map<string, number>;
  totals: Hub["totals"];
  /** Optional: an older release's state has none. */
  loginsOf?: Map<string, number[]>;
  /** Optional, likewise. */
  relayHelped?: Map<string, number>;
  /** Other servers' players; places past the end of `conns` are in here. */
  mirrors?: ConnState[];
  peers?: number[];
  hunters?: Map<string, PeerHunter>;
  vouches?: Map<string, Vouch>;
  nameTold?: Map<string, number>;
  rates?: Map<string, AddressRates>;
  nextId?: number;
  nextStream?: number;
}

/** A PDP socket whose own last ghost state says it's out of the village: on a quest. */
/** The name of the group a login is in (POKKE, MHP2Q003), without its game's part of the key. */
function groupName(conn: Conn): string | undefined {
  const key = conn.group?.key;
  return key?.slice(key.indexOf("/") + 1);
}

function away(conn: Conn): boolean {
  return conn.ghost !== undefined && !conn.ghost.inVillage;
}

export class Hub {
  private conns = new Map<Link, Conn>();
  /** Those of `conns` with a number, by it. Changed with `conns` only: addOwn, removeOwn, number. */
  private readonly ownById = new Map<number, Conn>();
  /**
   * Everything in `conns` and `mirrors` that has a MAC, by it. Changed with those only: addOwn,
   * removeOwn, keepMirror, forgetMirror, setMac.
   */
  private readonly byMac = new Map<string, Set<Conn>>();
  private users = new Map<string, Conn>();
  /** Every login open on each MAC, this server's and the others', in the order they came. */
  private logins = new Map<string, Set<Conn>>();
  private groups = new Map<string, Group>();
  /** Hunters in all of each game's Gathering Halls. */
  private readonly hallHunters = new Map<string, number>();
  /** Each game's roster as last made; forgotten when what it's made from changes (staleRoster). */
  private readonly rosters = new Map<string, MadeRoster>();
  /** PDP sockets by MAC, then port: the relay's lookup for every datagram. */
  private pdps = new Map<number, Map<number, Conn>>();
  /**
   * The PPSSPP port offsets of each MAC with a PDP socket open (ports.ts): its logins', each once, the
   * oldest login's first. More than one only on a shared MAC.
   */
  private offsets = new Map<number, number[]>();
  private listeners = new Map<string, Conn>();
  private connects = new Map<string, Conn>();
  private pending = new Set<Conn>();
  /** Those of `pending` that go as soon as what's being handled is through. */
  private soon = new Set<Conn>();
  /** Relay sockets whose init came before their player's control login, by MAC. */
  private waiting = new Map<string, Set<Conn>>();
  private perIp = new Map<string, number>();
  /** Relay sockets held past the init limit for their player's login (Hub.hold): their datagrams are let go. */
  private held = new Set<Conn>();
  private heldPerIp = new Map<string, number>();
  /** Relay sockets by MAC and address (macKeyAt), so one address can't use up another's. */
  private perMac = new Map<string, number>();
  /** What each address may still do, by addrKey. */
  private rates = new Map<string, AddressRates>();
  /** Each MAC's room in the log (LOG_LINES), and the lines left out since the last. */
  private logged = new Map<string, LogRoom>();
  /** ... each address's for all its players (LOG_ADDRESS_SHARE). */
  private loggedAt = new Map<string, LogRoom>();
  /** ... each address's with no player (LOG_ADDRESS_LINES), and what they have together (LOG_STRANGER_LINES). */
  private loggedFrom = new Map<string, LogRoom>();
  private loggedStrangers?: LogRoom;
  /** PDP sockets kept off their port by another address's (keeps), by MAC. */
  private rivals = new Map<string, Set<Conn>>();
  /** Players the datagram being handled has gone to, for what it costs its sender. */
  private copies = 0;
  /** Counts broadcasts, so each reaches a socket once (fanOut). */
  private fans = 0;
  private flushTimer: unknown;
  private nextIp = 1;
  /** When each player (MAC) was last welcomed, for `welcome`. */
  private welcomed = new Map<string, number>();
  /** When each player (MAC) was last told their relay is off, for `relayHelp`. */
  private relayHelped = new Map<string, number>();
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  readonly totals = {
    msgsIn: 0,
    bytesIn: 0,
    msgsOut: 0,
    bytesOut: 0,
    pdpIn: 0,
    pdpBroadcasts: 0,
    pdpHub: 0,
    pdpDelivered: 0,
    pdpSkipped: 0,
    /** Datagrams let go past PDP_PACKETS or PDP_BYTES. */
    pdpLimited: 0,
    refused: 0,
    /** Throws caught on the way in (Hub.failed): a bug, each one logged with its stack. */
    errors: 0,
    /** Control logins, and the ends of logged-in control connections. */
    logins: 0,
    logouts: 0,
  };
  /** Each MAC's last proven hunter, and where it was proven from and when (VOUCH_MS). */
  private readonly vouches = new Map<string, Vouch>();
  /**
   * Counts every change to who a login or relay socket is proven to be, or to a hunter's account:
   * whether a name may be shown, worked out before one, may no longer be so.
   */
  private proofs = 0;
  /** When each player was last told NAME_TAKEN. */
  private readonly nameTold = new Map<string, number>();
  /** Each MAC's latest logins (hub clock), the newest LOGINS_KEPT, for spotting a reconnect loop. */
  private loginsOf = new Map<string, number[]>();
  /** The other servers there's a session with, and all their logins and relay sockets. */
  private readonly peers = new Map<number, Peer>();
  private readonly mirrors = new Set<Conn>();
  /** Players other servers were asked to measure, by server and MAC, and who waits for it. */
  private readonly measuring = new Map<string, ((figures?: PingFigures) => void)[]>();
  /** Without a linker: proven hunters, as the home server told of them. */
  private readonly hunters = new Map<string, PeerHunter>();
  private nextId = 1;
  private nextStream = 1;
  private lastStamp = 0;

  constructor(private readonly options: HubOptions) {
    this.now = options.now ?? Date.now;
    const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    // A timer's throw would end the process from the event loop, as a packet's would.
    this.setTimer = (fn, ms) => setTimer(() => this.guard(undefined, fn), ms);
    this.clearTimer =
      options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  open(kind: "ctl" | "po", link: Link): void {
    const limits = this.options.limits ?? DEFAULT_LIMITS;
    const addr = link.ip;
    if (
      this.conns.size >= limits.conns ||
      (addr !== undefined && (this.perIp.get(addressKey(addr)) ?? 0) >= limits.perIp)
    ) {
      this.totals.refused++;
      this.logStranger(addr, `refused ${kind} from ${addr ?? "?"}: too many connections`);
      try {
        link.close("too many connections");
      } catch {
        // Already gone.
      }
      return;
    }
    const conn = new Conn(kind, link);
    conn.openedAt = this.now();
    conn.heardAt = conn.openedAt;
    conn.cameFrom(addr);
    if (conn.addrKey !== undefined) increment(this.perIp, conn.addrKey);
    this.addOwn(conn);
    if (kind === "po") this.awaitInit(conn, INIT_LIMIT_MS);
  }

  private addOwn(conn: Conn): void {
    this.conns.set(conn.link, conn);
    if (conn.id) this.ownById.set(conn.id, conn);
    this.indexMac(conn);
  }

  private removeOwn(conn: Conn): void {
    this.conns.delete(conn.link);
    if (this.ownById.get(conn.id) === conn) this.ownById.delete(conn.id);
    this.unindexMac(conn);
  }

  /** Gives a connection its MAC, and finds it by it from then on (withMac). */
  private setMac(conn: Conn, mac: string): void {
    this.unindexMac(conn);
    putMac(conn, mac);
    this.indexMac(conn);
  }

  private indexMac(conn: Conn): void {
    if (!conn.mac) return;
    const there = this.byMac.get(conn.mac);
    if (there) there.add(conn);
    else this.byMac.set(conn.mac, new Set([conn]));
  }

  private unindexMac(conn: Conn): void {
    if (!conn.mac) return;
    const there = this.byMac.get(conn.mac);
    if (there?.delete(conn) && !there.size) this.byMac.delete(conn.mac);
  }

  /** The connections with this MAC, the other servers' too. */
  private withMac(mac: string): Iterable<Conn> {
    return this.byMac.get(mac) ?? [];
  }

  private awaitInit(conn: Conn, ms: number): void {
    conn.initTimer = this.setTimer(() => {
      conn.initTimer = undefined;
      if (conn.closed || conn.mode !== "init") return;
      if (!conn.waitingFor) this.kick(conn, "no init");
      else this.hold(conn);
    }, ms);
  }

  /** Finds it again by the player it's `waitingFor`. */
  private awaitLogin(conn: Conn): void {
    let sockets = this.waiting.get(conn.waitingFor!);
    if (!sockets) this.waiting.set(conn.waitingFor!, (sockets = new Set()));
    sockets.add(conn);
  }

  /** A player's PDP sockets by port, to add one to. */
  private portsOf(macNum: number): Map<number, Conn> {
    let ports = this.pdps.get(macNum);
    if (!ports) this.pdps.set(macNum, (ports = new Map()));
    return ports;
  }

  data(link: Link, data: Uint8Array): void {
    const conn = this.conns.get(link);
    if (!conn || conn.closed) return;
    conn.heardAt = this.now();
    conn.counters.msgsIn++;
    conn.counters.bytesIn += data.length;
    this.totals.msgsIn++;
    this.totals.bytesIn += data.length;
    conn.inbuf = conn.inbuf.length ? concat([conn.inbuf, data]) : data;
    this.guard(conn, () => (conn.kind === "ctl" ? this.ctl(conn) : this.po(conn)));
  }

  /** Runs `fn`, and what it throws goes to `failed`, for `conn` if one. */
  private guard(conn: Conn | undefined, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      this.failed(error, conn);
    }
  }

  /**
   * A throw caught where it would otherwise end the process, and with it every
   * player's session (systemd starts another, but halls and quests are over):
   * counted (`errors`) and logged with its stack, and the connection it came
   * from, if any, dropped, as what the hub knows of it may be half changed.
   * Everyone else goes on. server.ts's API calls come here too, as `where`.
   */
  failed(error: unknown, conn?: Conn, where?: string): void {
    this.totals.errors++;
    const from = conn
      ? `error from ${conn.kind} ${conn.mac ?? conn.waitingFor ?? conn.addr ?? "?"}`
      : where
        ? `${where}: error`
        : "error";
    this.options.log?.(`${from}: ${(error as Error)?.stack ?? String(error)}`, "error");
    if (!conn) return;
    try {
      this.drop(conn, "server error");
    } catch {
      // It threw again: drop takes it off the connections first, before what can throw.
    }
    try {
      conn.link.close("server error");
    } catch {
      // Already gone.
    }
  }

  /**
   * Drops control connections that don't log in (LOGIN_LIMIT_MS), and what has said nothing
   * for too long: control connections (CTL_IDLE_MS, or CTL_HALL_IDLE_MS in a hall and
   * CTL_QUEST_IDLE_MS out on its quest, less while a party loads: heldUp), and relay sockets
   * whose player isn't logged in, held or left open after their login went, or maybe so (Conn.unsure), and rivals (HELD_IDLE_MS). By what came in
   * only: a busy group's news to a frozen player isn't a sign of life. A login with a newer one on
   * its MAC goes as soon as it's stale: this server may have heard of that one before it was, and
   * the others take it for alive until told (keeps). And answers the scans
   * owed (SCANS_PER_SECOND), and looks for players with no relay (checkRelay). server.ts
   * calls it every second.
   */
  sweep(): void {
    const now = this.now();
    for (const conn of this.conns.values()) {
      if (conn.kind === "ctl" && !conn.mac) {
        if (now - conn.openedAt >= LOGIN_LIMIT_MS)
          this.guard(conn, () => this.kick(conn, "no login"));
        continue;
      }
      if (conn.kind === "ctl" && this.stale(conn) && this.outdated(conn)) {
        this.guard(conn, () => this.kick(conn, "logged in again"));
        continue;
      }
      if (conn.scanOwed) this.guard(conn, () => this.scan(conn));
      const limit =
        conn.kind === "ctl"
          ? (conn.group?.hall ?? -1) < 0
            ? CTL_IDLE_MS
            : conn.hallState === OUT
              ? CTL_QUEST_IDLE_MS
              : CTL_HALL_IDLE_MS
          : this.held.has(conn) ||
              conn.unsure ||
              conn.mode === "rival" ||
              (conn.mode !== "init" && !this.users.has(conn.mac!))
            ? HELD_IDLE_MS
            : Infinity;
      const quiet = now - conn.heardAt;
      if (quiet >= limit)
        this.guard(conn, () => this.kick(conn, `silent for ${Math.round(quiet / 1000)} s`));
      else if (quiet >= CTL_LOADING_IDLE_MS && this.heldUp(conn, now))
        this.guard(conn, () => this.dropLoading(conn, quiet));
      else if (conn.group) this.guard(conn, () => this.checkRelay(conn, now));
    }
    // Those whose ports' holders have gone stale meanwhile.
    for (const mac of [...this.rivals.keys()]) this.guard(undefined, () => this.seatRivals(mac));
  }

  /** Whether a newer login is open on a login's MAC, here or on another server. */
  private outdated(conn: Conn): boolean {
    for (const other of this.logins.get(conn.mac!) ?? [])
      if (other !== conn && this.newer(other, conn)) return true;
    return false;
  }

  /**
   * Whether a login that has gone quiet holds up others on their way into a quest: it's at the
   * gate or out with a party (the same hunter took their quest) that left LOADING_MS ago at
   * most and isn't in the quest yet, and none of its relay sockets has said anything either.
   */
  private heldUp(conn: Conn, now: number): boolean {
    const group = conn.group;
    if (conn.kind !== "ctl" || !group || group.hall < 0 || conn.hallState < AT_GATE) return false;
    if (!conn.hallTaker || conn.hallTaker === NOBODY) return false;
    const party = [...group.members].filter(
      (m) => m.hallState >= AT_GATE && m.hallTaker === conn.hallTaker,
    );
    if (party.length < 2) return false;
    const outAt = Math.max(...party.map((m) => m.outAt ?? -Infinity));
    if (now - outAt >= LOADING_MS) return false;
    // Since it left: one lost or still out on this taker's last quest says nothing of this one.
    if (party.some((m) => m.huntingAt !== undefined && m.huntingAt > outAt)) return false;
    // What a relay socket on another server says isn't all heard here.
    for (const po of this.pdps.get(conn.macNum)?.values() ?? [])
      if (po.server !== undefined) return false;
    return this.relaysOf(conn.mac!).every((po) => now - po.heardAt >= CTL_LOADING_IDLE_MS);
  }

  /** Drops a login that holds up its party, and its relay sockets, which the others may wait on. */
  private dropLoading(conn: Conn, quiet: number): void {
    const reason = `silent for ${Math.round(quiet / 1000)} s as its party loads a quest`;
    const relays = this.relaysOf(conn.mac!);
    this.kick(conn, reason);
    // Unless the MAC went back to another login of a shared one, whose they may be.
    if (!this.users.has(conn.mac!)) for (const po of relays) this.kick(po, reason);
  }

  private relaysOf(mac: string): Conn[] {
    return [...this.withMac(mac)].filter((c) => c.kind === "po" && c.server === undefined);
  }

  /**
   * Whether a login's player has a relay socket, one from before this login too, or has had one in
   * it. Not that of another player who shares the MAC.
   */
  private hasRelay(conn: Conn): boolean {
    if (conn.relaySockets > 0 || this.perMac.has(macKeyAt(conn))) return true;
    for (const po of this.pdps.get(conn.macNum)?.values() ?? [])
      if (this.loginsOfSocket(po).includes(conn)) return true;
    return false;
  }

  /**
   * A login in a group for NO_RELAY_MS with no relay socket: the player sees nobody and nobody
   * sees them, though PPSSPP shows them online. Logged once a login, and said to a Whetstone disc.
   */
  private checkRelay(conn: Conn, now: number): void {
    if (conn.noRelay || now - conn.groupAt < NO_RELAY_MS || this.hasRelay(conn)) return;
    conn.noRelay = true;
    this.options.log?.(
      `no relay ${who(conn)}: ${Math.round((now - conn.groupAt) / 1000)} s in ${conn.group!.text} ` +
        "with no relay socket: PPSSPP's relay is off, or the relay port is blocked",
    );
    if (!this.options.relayHelp || !WHETSTONE_PRODUCT.test(conn.product!)) return;
    this.chatOnce(conn, this.options.relayHelp, this.relayHelped, RELAY_HELP_EVERY_MS);
  }

  /** The other end closed it, or server.ts did (`reason`, such as an idle timeout). */
  closed(link: Link, reason = "closed by the player"): void {
    const conn = this.conns.get(link);
    if (conn) this.guard(conn, () => this.drop(conn, reason));
  }

  // The PRO ad hoc control protocol.

  private ctl(conn: Conn): void {
    while (conn.inbuf.length && !conn.closed) {
      const op = conn.inbuf[0]!;
      const size = CTL_C2S_SIZE[op];
      if (size === undefined) return this.kick(conn, `unknown opcode ${op}`);
      if (conn.inbuf.length < size) return;
      const packet = conn.inbuf.subarray(0, size);
      conn.inbuf = conn.inbuf.subarray(size);
      if (!conn.mac && op !== OPCODE_LOGIN) return this.kick(conn, "not logged in");
      switch (op) {
        case OPCODE_PING:
          break;
        case OPCODE_LOGIN: {
          const mac = macKey(packet, 1);
          const name = packet.slice(1 + 6, 1 + 6 + NICKNAME_LEN);
          name[NICKNAME_LEN - 1] = 0;
          const product = DECODER.decode(packet.subarray(1 + 6 + NICKNAME_LEN));
          if (
            conn.mac ||
            !/^[A-Z0-9]{9}$/.test(product) ||
            mac === BROADCAST ||
            mac === HUB ||
            mac === BEACON_MAC ||
            mac === "000000000000" ||
            name[0] === 0
          ) {
            return this.kick(conn, "bad login");
          }
          const from = this.ratesOf(conn);
          if (from && !take(from.logins, LOGINS_PER_ADDRESS, this.now()))
            return this.kick(conn, "logging in too often");
          this.login(conn, mac, name, product);
          break;
        }
        case OPCODE_CONNECT: {
          const group = packet.subarray(1, 1 + GROUP_LEN);
          let k = 0;
          for (; k < GROUP_LEN && group[k] !== 0; k++) {
            const c = group[k]!;
            const ok =
              (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
            if (!ok) return this.kick(conn, "bad group name");
          }
          if (conn.group) return this.kick(conn, "already in a group");
          if (fieldText(packet, 1, GROUP_LEN) === BEACON)
            return this.kick(conn, "the beacon isn't a group");
          // Not simply let go: the game would wait for its answer. A leave needs no count, as
          // only one that follows a join is told to anyone.
          const [now, from] = [this.now(), this.ratesOf(conn)];
          if (
            !take((conn.joins ??= full(JOINS, now)), JOINS, now) ||
            (from && !take(from.joins, JOINS_PER_ADDRESS, now))
          )
            return this.kick(conn, "joining groups too often");
          if (this.crowded(conn, fieldText(packet, 1, GROUP_LEN)))
            return this.kick(conn, "too many players from one address in the group");
          this.join(conn, fieldText(packet, 1, GROUP_LEN));
          break;
        }
        case OPCODE_DISCONNECT:
          // With no group, nothing to do, as aemu_postoffice. The PRO server drops the player,
          // whose PPSSPP then logs in again; games do leave twice.
          if (!conn.group) conn.strayLeaves++;
          else {
            conn.left = { group: conn.group.text, at: this.now() };
            this.leave(conn);
            this.tell({ t: "leave", id: conn.id });
          }
          break;
        case OPCODE_SCAN: {
          if (conn.group) return this.kick(conn, "scan in a group");
          conn.scans++;
          conn.scanAt = this.now();
          const second = Math.floor(conn.scanAt / 1000);
          if (conn.scansSecond !== second) {
            conn.scansSecond = second;
            conn.scansAnswered = 0;
          }
          // Not dropped: a game may be waiting for the answer.
          if (conn.scansAnswered >= SCANS_PER_SECOND) conn.scanOwed = true;
          else {
            conn.scansAnswered++;
            this.scan(conn);
          }
          break;
        }
        case OPCODE_CHAT:
          {
            // A burst of CHAT_BURST, then one a second per client; one past
            // that is dropped and answered by a line from "Server" to the
            // sender, and costs nothing. No filter, no mute list.
            const now = this.now();
            const refilled = Math.floor((now - conn.chatAt) / CHAT_REFILL_MS);
            if (refilled > 0) {
              conn.chatTokens = Math.min(CHAT_BURST, conn.chatTokens + refilled);
              conn.chatAt += refilled * CHAT_REFILL_MS;
            }
            if (conn.chatTokens === 0) {
              this.queue(conn, chatPacket(CHAT_SLOW_DOWN, SERVER_NAME));
              break;
            }
            // A full bucket starts refilling from its first spend.
            if (conn.chatTokens === CHAT_BURST) conn.chatAt = now;
            conn.chatTokens--;
            if (!conn.group) break;
            // The text ends at its first NUL (the rest is zeroed) or at 63 bytes.
            const text = packet.subarray(1, 64);
            const end = text.indexOf(0);
            const message = this.chatMessage(conn, end < 0 ? text : text.subarray(0, end));
            this.chat(conn, message);
            this.tell({ t: "chat", id: conn.id, text: message });
          }
          break;
      }
    }
  }

  /** A scan's answer: the game's groups, what a Whetstone disc's has besides, and its end. */
  private scan(conn: Conn): void {
    conn.scanOwed = false;
    const game = gameKey(conn.product!);
    const roster = readsRoster(conn.product!) ? this.roster(game) : undefined;
    // First, so last on the disc's list: what its buffer has no room for is these.
    for (const [name, bssid] of roster?.parties ?? []) this.queue(conn, scanPacket(name, bssid));
    for (const group of this.groups.values()) {
      if (group.game === game && !(roster && group.hall >= 0))
        this.queue(conn, scanPacket(group.name, group.bssid));
    }
    // The village's group is listed with nobody in it too: a disc that saw it listed joins
    // it with a dialog that rescans until it's listed again, for good if its last hunter
    // left meanwhile (PPSSPP's never closes by itself). Joining makes it.
    const village = `${game}/${LINK_GROUP}`;
    if (WHETSTONE_PRODUCT.test(conn.product!) && !this.groups.has(village))
      this.queue(conn, scanPacket(ENCODER.encode(LINK_GROUP), groupBssid(village)));
    for (const [name, bssid] of [...(roster?.halls ?? []), ...(roster?.hunters ?? [])])
      this.queue(conn, scanPacket(name, bssid));
    // Last, so it's first in the scan's list: PPSSPP puts each new group in front.
    if (WHETSTONE_PRODUCT.test(conn.product!))
      this.queue(conn, scanPacket(ENCODER.encode(BEACON), BEACON_BSSID));
    this.queue(conn, Uint8Array.of(OPCODE_SCAN_COMPLETE));
  }

  /** A login's chat line to the others in its group, this server's. */
  private chat(conn: Conn, message: Uint8Array): void {
    for (const peer of conn.group?.members ?? [])
      if (peer !== conn) this.queue(peer, chatPacket(message, this.nickname(conn)));
  }

  /** Chat payload for `conn`: `[<discord>] <text>` when proven and named, else `<text>`. */
  private chatMessage(conn: Conn, raw: Uint8Array): Uint8Array {
    const discord = conn.hunter ? this.hunterOf(conn.hunter).discordName : undefined;
    // The display name is whatever its owner called themselves as they linked.
    if (discord && discord !== FALLBACK_NAME && this.mayUse(conn, discord))
      return taggedChatMessage(raw, discord);
    const out = new Uint8Array(64);
    out.set(untagged(raw));
    return out;
  }

  /** Whether a player may go by this name (names.ts); of a relay socket, by what was proven over it. */
  private mayUse(conn: Conn, name: string): boolean {
    const { names } = this.options;
    if (!names || names.allows(name, undefined)) return true;
    const hunter = conn.hunter ?? this.vouchedHunter(conn);
    return hunter !== undefined && names.allows(name, this.hunterOf(hunter).account);
  }

  /** What a hunter's link says of it, or on another server than the home, what that said. */
  private hunterOf(id: string): PeerHunter {
    const { linker } = this.options;
    if (!linker) return this.hunters.get(id) ?? { id };
    return { id, discordName: linker.discordName(id), account: linker.accountOf(id) };
  }

  /** The hunter this login's MAC and address were last proven to be, for its name and port only (VOUCH_MS). */
  private vouchedHunter(conn: Conn): string | undefined {
    const last = this.vouches.get(conn.mac!);
    if (!last || last.addr === undefined || addressKey(last.addr) !== conn.addrKey)
      return undefined;
    return this.now() - last.at < VOUCH_MS ? last.hunter : undefined;
  }

  /** A player's PPSSPP nickname as the others may see it. */
  private nickname(conn: Conn): Uint8Array {
    const mine = this.mayUse(conn, fieldText(conn.name!, 0, NICKNAME_LEN));
    return mine ? conn.name! : STAND_IN_NICKNAME;
  }

  /** A packet from a player's PDP socket, its hunter's name as the others may see it. */
  private vouched(conn: Conn, payload: Uint8Array): Uint8Array {
    if (!this.options.names) return payload;
    return vouched(payload, (name, mac) => {
      // Only the login from this socket's address: another's proof isn't theirs.
      const owner = this.voiceOf(conn);
      // A quest's host passes on the others' names: each is that hunter's to have, not the host's.
      if (mac && mac !== conn.mac) {
        const named = this.users.get(mac);
        const here = named?.group !== undefined && named.group === this.loginOf(conn)?.group;
        return here ? this.mayUse(named, name) : this.options.names!.allows(name, undefined);
      }
      const allowed = this.mayShow(conn, owner, name);
      if (!allowed && owner) this.nameTaken(owner, name);
      return allowed;
    });
  }

  /**
   * Whether a socket's player may go by the name its packet gives: `owner`, the login it speaks for
   * (voiceOf), or with none, who was proven over the socket. Its packets give the same one many
   * times a second, so the last answer is kept while it stands.
   */
  private mayShow(conn: Conn, owner: Conn | undefined, name: string): boolean {
    const last = conn.named;
    if (last?.name === name) {
      const { proven } = last;
      if (!proven || (proven.owner === owner && proven.proofs === this.proofs)) return last.allowed;
    }
    if (this.options.names!.allows(name, undefined)) {
      conn.named = { name, allowed: true };
      return true;
    }
    const player = owner ?? conn;
    const allowed = this.mayUse(player, name);
    // One allowed for an earlier login's proof isn't kept: that ends by itself (VOUCH_MS).
    conn.named =
      allowed && !player.hunter
        ? undefined
        : { name, allowed, proven: { owner, proofs: this.proofs } };
    return allowed;
  }

  /** Logs a protected name's use, and tells its player how they show. */
  private nameTaken(owner: Conn, name: string): void {
    if (!owner.group || this.now() - owner.groupAt < NAME_TAKEN_MS) return;
    const last = this.nameTold.get(owner.mac!);
    if (last !== undefined && this.now() - last < NAME_TAKEN_EVERY_MS) return;
    this.options.log?.(`name ${who(owner)}: not theirs to use, shown as Hunter: "${name}"`);
    this.chatOnce(owner, NAME_TAKEN, this.nameTold, NAME_TAKEN_EVERY_MS);
  }

  private login(conn: Conn, mac: string, name: Uint8Array, product: string): void {
    this.setMac(conn, mac);
    conn.name = name;
    conn.product = product;
    // Made up, 10.x.y.z: never the network's or broadcast address, nor the hub's.
    do conn.ip = 0x0a000000 | this.hostPart(this.nextIp++);
    while (conn.ip === HUB_IP || (conn.ip & 0xffffff) === 0 || (conn.ip & 0xffffff) === 0xffffff);
    this.number(conn);
    // A stock server keeps both and warns; the newer login is the one that's reachable. First,
    // so an older one that ends here has no MAC to hand back.
    this.users.set(mac, conn);
    this.addLogin(conn);
    this.tell({ t: "login", ...this.loginOfConn(conn) });
    const shared = this.displace(conn);
    this.totals.logins++;
    this.noteLogin(mac);
    this.options.days?.login(mac, fieldText(name, 0, NICKNAME_LEN));
    this.logSession(
      conn,
      () =>
        `login ${who(conn)} ${product} from ${conn.addr ?? "?"}` +
        (shared ? " (another login on this MAC is still open: a shared MAC?)" : ""),
    );
    if (this.options.welcome && WHETSTONE_PRODUCT.test(product))
      this.chatOnce(conn, this.options.welcome, this.welcomed, WELCOME_EVERY_MS);
    this.reoffset(conn);
    // Relay sockets that came first (PPSSPP may open them while its login is still on the way).
    this.letIn(mac);
    this.settlePorts(mac);
  }

  /**
   * A new login's elders on its MAC: those of this server that have gone quiet are the same
   * PPSSPP's, and go. Whether any other is left.
   */
  private displace(conn: Conn): boolean {
    let shared = false;
    for (const other of [...(this.logins.get(conn.mac!) ?? [])]) {
      if (other === conn) continue;
      if (other.server === undefined && this.stale(other)) this.kick(other, "logged in again");
      else shared = true;
    }
    return shared;
  }

  /** The last 24 bits of a made-up address: linked servers each have a range, the home's the largest. */
  private hostPart(n: number): number {
    const { self } = this.options.peers ?? {};
    if (self === undefined) return n & 0xffffff;
    return self === HOME ? n & 0x7fffff : ((0x80 + self) << 16) | (n & 0xffff);
  }

  /** Gives a login or relay socket of this server's its number and stamp. */
  private number(conn: Conn): void {
    // takeOver has numbered one that was still waiting for its login.
    if (this.ownById.get(conn.id) === conn) this.ownById.delete(conn.id);
    conn.id = this.nextId++;
    this.ownById.set(conn.id, conn);
    // Later than any stamp seen, another server's too, whose clock may be ahead.
    conn.stamp = this.lastStamp = Math.max(this.now(), this.lastStamp + 0.001);
  }

  /** Whether `a` came after `b`: every server says the same of any two. */
  private newer(a: Conn, b: Conn): boolean {
    if (a.stamp !== b.stamp) return a.stamp > b.stamp;
    const self = this.options.peers?.self ?? HOME;
    const [on, other] = [a.server ?? self, b.server ?? self];
    return on === other ? a.id > b.id : on > other;
  }

  /** Every connection, the other servers' too. */
  private *all(): Generator<Conn> {
    yield* this.conns.values();
    yield* this.mirrors;
  }

  /** Lets in the relay sockets that wait for this player's login; not another address's, which wait for its own. */
  private letIn(mac: string): void {
    const waiting = this.waiting.get(mac);
    if (!waiting) return;
    for (const socket of [...waiting]) {
      if (!this.loginFrom(mac, socket.addrKey)) continue;
      waiting.delete(socket);
      if (!waiting.size && this.waiting.get(mac) === waiting) this.waiting.delete(mac);
      socket.waitingFor = undefined;
      this.unhold(socket);
      if (!socket.closed) this.po(socket);
    }
  }

  /** Whether a login has said nothing for so long that its PPSSPP is likely gone. */
  private stale(conn: Conn): boolean {
    return this.now() - conn.heardAt >= STALE_LOGIN_MS;
  }

  private noteLogin(mac: string): void {
    const now = this.now();
    const times = [...(this.loginsOf.get(mac) ?? []), now].slice(-LOGINS_KEPT);
    remember(this.loginsOf, mac, times, (t) => now - t[t.length - 1]! >= HOUR_MS);
  }

  private addLogin(conn: Conn): void {
    let logins = this.logins.get(conn.mac!);
    if (!logins) this.logins.set(conn.mac!, (logins = new Set()));
    logins.add(conn);
    conn.relayHere ||= this.hasRelayHere(conn);
  }

  private removeLogin(conn: Conn): void {
    const logins = this.logins.get(conn.mac!);
    if (logins?.delete(conn) && !logins.size) this.logins.delete(conn.mac!);
  }

  /** Whether a login's player has a PDP socket open from the login's own address. */
  private hasRelayHere({ macNum, addrKey }: Conn): boolean {
    if (addrKey === undefined) return false;
    for (const po of this.pdps.get(macNum)?.values() ?? []) if (po.addrKey === addrKey) return true;
    return false;
  }

  /**
   * A relay socket taken in, noted on the logins of its address. Those from elsewhere stay, as a
   * carrier may give each connection its own, until one from the login's wants their port (keeps).
   */
  private noteRelay(socket: Conn): void {
    if (socket.addrKey === undefined) return;
    for (const login of this.logins.get(socket.mac!) ?? [])
      if (login.addrKey === socket.addrKey) login.relayHere = true;
  }

  /** What an address may still do; undefined with no address. */
  private ratesOf({ addrKey }: Conn): AddressRates | undefined {
    if (addrKey === undefined) return undefined;
    const now = this.now();
    const rates = this.rates.get(addrKey) ?? {
      logins: full(LOGINS_PER_ADDRESS, now),
      joins: full(JOINS_PER_ADDRESS, now),
      pdpPackets: full(PDP_PACKETS, now, PDP_ADDRESS_SHARE),
      pdpBytes: full(PDP_BYTES, now, PDP_ADDRESS_SHARE),
    };
    // Each time, so others' addresses don't push out one in use, and its limits with it.
    remember(this.rates, addrKey, rates);
    return rates;
  }

  /** A line of the log on a login, if its MAC (LOG_LINES) and its address (LOG_ADDRESS_SHARE) have room for one. */
  private logSession(login: Conn, line: () => string): void {
    if (!this.options.log) return;
    const now = this.now();
    const mac = login.mac!;
    const last = this.logged.get(mac) ?? { room: full(LOG_LINES, now), missed: 0 };
    remember(this.logged, mac, last);
    if (!roomFor(last, LOG_LINES, now)) return;
    const { addrKey } = login;
    let here: LogRoom | undefined;
    if (addrKey !== undefined) {
      const room = full(LOG_LINES, now, LOG_ADDRESS_SHARE);
      here = this.loggedAt.get(addrKey) ?? { room, missed: 0 };
      remember(this.loggedAt, addrKey, here);
      if (!roomFor(here, LOG_LINES, now, LOG_ADDRESS_SHARE)) return;
    }
    this.options.log(
      line() + leftOut(last, "this MAC's") + (here ? leftOut(here, "this address's") : ""),
    );
  }

  /** A line of the log on a connection with no player of its own, if its address and all of them have room for one. */
  private logStranger(addr: string | undefined, line: string): void {
    if (!this.options.log) return;
    const now = this.now();
    const key = addr === undefined ? "" : addressKey(addr);
    const last = this.loggedFrom.get(key) ?? { room: full(LOG_ADDRESS_LINES, now), missed: 0 };
    remember(this.loggedFrom, key, last);
    const all = (this.loggedStrangers ??= { room: full(LOG_STRANGER_LINES, now), missed: 0 });
    if (!roomFor(last, LOG_ADDRESS_LINES, now) || !roomFor(all, LOG_STRANGER_LINES, now)) return;
    this.options.log(line + leftOut(last, "this address's") + leftOut(all, "all addresses'"));
  }

  /** A chat line from Server. */
  private say(conn: Conn, text: Uint8Array): void {
    if (conn.server === undefined) this.queue(conn, chatPacket(text, SERVER_NAME));
    else this.tellOne(conn.server, { t: "say", id: conn.id, text });
  }

  /** A chat line from Server, once `everyMs` a player at most; `told` has when each last had it. */
  private chatOnce(conn: Conn, text: string, told: Map<string, number>, everyMs: number): void {
    const now = this.now();
    const last = told.get(conn.mac!);
    if (last !== undefined && now - last < everyMs) return;
    remember(told, conn.mac!, now, (at) => now - at >= everyMs);
    this.say(conn, chatText(text));
  }

  /** Whether a group has all the players of a login's address it may (MAX_GROUP_PER_ADDRESS). */
  private crowded(conn: Conn, text: string): boolean {
    if (conn.addrKey === undefined) return false;
    let here = 0;
    for (const m of this.groups.get(`${gameKey(conn.product!)}/${text}`)?.members ?? [])
      if (m.addrKey === conn.addrKey) here++;
    return here >= MAX_GROUP_PER_ADDRESS;
  }

  /** Puts a login in a group; `already` if it was there before its server linked with this one. */
  private join(conn: Conn, text: string, already = false): void {
    const game = gameKey(conn.product!);
    const key = `${game}/${text}`;
    let group = this.groups.get(key);
    if (!group) {
      const name = new Uint8Array(GROUP_LEN);
      name.set(ENCODER.encode(text).subarray(0, GROUP_LEN));
      group = {
        key,
        game,
        name,
        text,
        bssid: groupBssid(key),
        members: new Set(),
        hall: hallIndex(text),
      };
      this.groups.set(key, group);
    }
    const village = group.text === HUB_GROUP;
    // The hub first, as if it was there before anyone; it never leaves.
    if (village) this.queue(conn, connectPacket(HUB_NAME, HUB_MAC, HUB_IP));
    // PPSSPP's chat says "<name> Joined" for each peer it's told of, so in the village nobody is
    // told of those already there. A disc that reads the roster sends only to the hub and the
    // beacon there, and PPSSPP's relay mode takes datagrams from anyone. An older disc sends to each peer.
    const quiet = (to: Conn) => village && readsRoster(to.product!);
    for (const peer of group.members) {
      if (!already || !quiet(peer))
        this.queue(peer, connectPacket(this.nickname(conn), conn.macRaw!, conn.ip));
      if (!quiet(conn)) this.queue(conn, connectPacket(this.nickname(peer), peer.macRaw!, peer.ip));
    }
    // The beacon, for any packet to it (link.ts, releases.ts and the rest) to reach it.
    if (text === LINK_GROUP && WHETSTONE_PRODUCT.test(conn.product!))
      this.queue(conn, connectPacket(BEACON_NAME, BEACON_BSSID, BEACON_IP));
    // And in a hall, for its hall packets: only to a disc that hides it from the game.
    if (group.hall >= 0 && readsRoster(conn.product!))
      this.queue(conn, connectPacket(BEACON_NAME, BEACON_BSSID, BEACON_IP));
    conn.scanOwed = false; // it has gone on without it
    conn.hallState = 0;
    group.members.add(conn);
    if (group.hall >= 0) increment(this.hallHunters, game);
    this.rosters.delete(game);
    conn.group = group;
    if (village) this.reoffset(conn); // the ghosts' socket may be open already: it's known as theirs now
    conn.groupAt = this.now();
    if (conn.server === undefined)
      this.logSession(conn, () => `join ${who(conn)} ${text} (${group.members.size} in it)`);
    this.queue(conn, bssidPacket(group.bssid));
    if (conn.server === undefined) this.tell({ t: "join", id: conn.id, group: text });
  }

  /**
   * A scan's hall roster (hall.ts): every hall, as if each was there, and who
   * is in each; and what the parties out are on. PPSSPP lists each new group
   * in front, so the disc reads them in any order.
   *
   * Kept until something it's made from changes: who's in the game's groups (join, leave), what's
   * known of a hunter in one (staleRoster), who's proven (proofs), or the minutes a party is out.
   */
  private roster(game: string): Roster {
    const now = this.now();
    const made = this.rosters.get(game);
    if (made && made.proofs === this.proofs && now >= made.from && now < made.until)
      return made.roster;
    const until = this.rosterEnds(game, now);
    const roster = this.makeRoster(game);
    this.rosters.set(game, { roster, proofs: this.proofs, from: now, until });
    return roster;
  }

  /** Something the roster says of a login's hunter has changed. */
  private staleRoster(conn: Conn): void {
    if (conn.group) this.rosters.delete(conn.group.game);
  }

  /** When a game's roster made now is next out of date by the clock alone. */
  private rosterEnds(game: string, now: number): number {
    let until = Infinity;
    for (let hall = 0; hall < HALLS; hall++) {
      for (const member of this.groups.get(`${game}/${hallGroup(hall)}`)?.members ?? []) {
        // A party's minutes are counted from one of its hunters' leaving.
        const { outAt } = member;
        if (outAt !== undefined)
          until = Math.min(until, outAt + (Math.floor((now - outAt) / 60_000) + 1) * 60_000);
        // A nickname that may be shown for an earlier login's proof only.
        if (!member.hallName && !member.hunter && this.vouchedHunter(member) !== undefined)
          until = Math.min(until, this.vouches.get(member.mac!)!.at + VOUCH_MS);
      }
    }
    return until;
  }

  private makeRoster(game: string): Roster {
    const halls: RosterHunter[][] = Array.from({ length: HALLS }, () => []);
    const parties: RosterParty[][] = [];
    const groups: (Group | undefined)[] = [];
    for (let hall = 0; hall < HALLS; hall++) {
      const group = this.groups.get(`${game}/${hallGroup(hall)}`);
      groups.push(group);
      for (const member of group?.members ?? []) {
        halls[hall]!.push({
          name: member.hallName ?? nicknameName(this.nickname(member)),
          state: member.hallState,
        });
      }
      parties.push(this.partiesOut([...(group?.members ?? [])]));
    }
    const roster = rosterEntries(halls);
    // A hall the roster has no room for has nobody the disc could name.
    const listed = new Set(roster.map(([, bssid]) => bssid[1]));
    const others = [...this.groups.values()].filter(
      (g) => g.game === game && g.hall < 0 && g.text !== LINK_GROUP,
    );
    // The halls, then the roster, its header last: PPSSPP puts each new group
    // in front, so if the disc's buffer is short it loses the parties first,
    // then the other groups (both queued before these).
    const every = groups.map((group, hall): ScanEntry => {
      const text = hallGroup(hall);
      return [group?.name ?? ENCODER.encode(text), group?.bssid ?? groupBssid(`${game}/${text}`)];
    });
    return {
      halls: every,
      hunters: roster,
      parties: partyEntries(
        parties.map((out, hall) => (listed.has(hall) ? out : [])),
        partyRoom(roster.length, others.length),
      ),
    };
  }

  /**
   * A hall's hunters out on a quest, those of one taker who left together, longest out first:
   * which one, and for how long. A taker may be back early and out again with others while the
   * first ones still hunt.
   */
  private partiesOut(members: Conn[]): RosterParty[] {
    const parties: { taker: string; from: number; last: number; hunters: number[] }[] = [];
    const out = members.flatMap(({ hallState, hallTaker: taker, outAt }, slot) =>
      hallState === OUT && taker && taker !== NOBODY && outAt !== undefined
        ? [{ taker, outAt, slot }]
        : [],
    );
    for (const { taker, outAt, slot } of out.sort((a, b) => a.outAt - b.outAt)) {
      const party = parties.find((p) => p.taker === taker && outAt - p.last < LEFT_TOGETHER_MS);
      if (party) {
        party.hunters.push(slot);
        party.last = outAt;
      } else parties.push({ taker, from: outAt, last: outAt, hunters: [slot] });
    }
    return parties
      .map(({ taker, from, hunters }) => {
        const quest = hunters.map((slot) => members[slot]!.quest).find((on) => on !== undefined);
        const name = quest === undefined ? "" : (quest.name ?? questName(quest.id) ?? "");
        // A quest from a file is another hunt than the game's with its number.
        const own = quest?.name === undefined ? quest?.id : undefined;
        const monster = own === undefined ? undefined : questMonster(own);
        const stars = own === undefined ? undefined : questStars(own);
        const [map, limit] = (own === undefined ? undefined : questPlace(own)) ?? [];
        const minutes = Math.floor((this.now() - from) / 60_000);
        // The taker may be back early, or gone.
        const poster = hunters.find((slot) => members[slot]!.mac === taker);
        return { hunters, minutes, quest: name, monster, stars, map, limit, poster };
      })
      .sort((a, b) => b.minutes - a.minutes);
  }

  /** The quest a player's PACT names, for the hall's roster: read at its own server, which tells the rest. */
  private onQuest(conn: Conn, payload: Uint8Array): void {
    const owner = this.voiceOf(conn);
    const ask = readPact(payload);
    if (!owner?.group || owner.group.hall < 0 || !ask || owner.quest?.id === ask.quest) return;
    if (this.tooMuchNews(owner)) return;
    owner.quest = { id: ask.quest, name: this.options.events?.nameOf(ask.quest) };
    this.staleRoster(owner);
    this.tell({ t: "hall", ...this.loginRef(owner), quest: owner.quest });
  }

  /**
   * Counts one more thing new of a login's hunter, or of a socket that doesn't speak for one
   * (voiceOf); whether it's past HALL_NEWS_PER_SECOND.
   */
  private tooMuchNews(conn: Conn): boolean {
    const second = Math.floor(this.now() / 1000);
    if (conn.hallSecond !== second) {
      conn.hallSecond = second;
      conn.hallNews = 0;
    }
    return ++conn.hallNews! > HALL_NEWS_PER_SECOND;
  }

  /** What a hall packet from a player's PDP socket says of its hunter. */
  private hallPacket(conn: Conn, payload: Uint8Array): void {
    const news = readHallPacket(payload);
    if (!news) return;
    if ("name" in news) {
      if (sameBytes(conn.hallName, news.name)) return;
      if (this.tooMuchNews(conn)) return;
      this.tell({ t: "hall", ...this.loginRef(conn), name: news.name });
    } else if (news.state !== conn.hallState || news.taker !== conn.hallTaker) {
      if (this.tooMuchNews(conn)) return;
      this.tell({ t: "hall", ...this.loginRef(conn), state: news.state, taker: news.taker });
    }
    this.inHall(conn, news);
  }

  /** What's known of a login's hunter in its hall, from its packets or its server. */
  private inHall(conn: Conn, news: { name: Uint8Array } | { state: number; taker: string }): void {
    if ("name" in news) {
      if (sameBytes(conn.hallName, news.name)) return;
      conn.hallName = news.name;
      this.staleRoster(conn);
    } else {
      // Said again every 2 seconds, mostly the same.
      if (news.state === conn.hallState && news.taker === conn.hallTaker) return;
      this.staleRoster(conn);
      if (news.state === OUT && conn.hallState !== OUT) conn.outAt = this.now();
      // Back in the hall it isn't hunting, though it may be at the gate for the next quest.
      if (news.state !== conn.hallState) {
        conn.places = undefined;
        conn.huntingAt = undefined;
        if (news.state < AT_GATE) conn.quest = undefined;
      }
      conn.hallState = news.state;
      conn.hallTaker = news.taker;
    }
  }

  /** A hunter's place, from a game out on a quest (PLACES_MS). */
  private placed(conn: Conn): void {
    if (conn.hallState !== OUT || conn.huntingAt !== undefined) return;
    const now = this.now();
    if (!conn.places || now - conn.places.to > PLACES_GAP_MS) conn.places = { from: now, to: now };
    conn.places.to = now;
    if (now - conn.places.from < PLACES_MS) return;
    conn.huntingAt = now;
    this.tell({ t: "hunting", ...this.loginRef(conn) });
  }

  private leave(conn: Conn): void {
    const group = conn.group;
    if (!group) return;
    group.members.delete(conn);
    if (group.hall >= 0) decrement(this.hallHunters, group.game);
    this.rosters.delete(group.game);
    // Not by an older login on its MAC, nor as the link to its server is lost, where it plays on.
    const cutOff = conn.server !== undefined && !this.peers.has(conn.server);
    if (group.hall >= 0 && this.users.get(conn.mac!) === conn && !cutOff)
      this.options.quests?.end(conn.mac!);
    conn.group = undefined;
    // Out on a quest too: one whose connection drops doesn't come back to its hall or its quest.
    conn.hallState = 0;
    conn.hallTaker = undefined;
    conn.outAt = undefined;
    conn.quest = undefined;
    conn.places = undefined;
    conn.huntingAt = undefined;
    conn.pactSocket = undefined;
    for (const peer of group.members) this.queue(peer, disconnectPacket(conn.ip));
    if (group.members.size === 0) {
      this.groups.delete(group.key);
      this.options.pacts?.forget(group.key);
      this.options.souls?.forget(group.key);
    }
  }

  // aemu_postoffice's relay protocol.

  private po(conn: Conn): void {
    if (conn.mode === "init") {
      if (conn.inbuf.length < INIT_SIZE) return;
      // As the stock relay's strict mode, only a player the control server has logged in; but
      // the stock relay waits for a login that is on its way, and so do we, within the init limit.
      const wanted = macKey(conn.inbuf, 4);
      // One from an address that isn't the player's (relaysFor), such as that of another who shared the
      // MAC and logged out, waits for a login of its own.
      if (!this.loginFrom(wanted, conn.addrKey)) {
        if (this.held.has(conn)) {
          // Its datagrams reach nobody without a login, nor are they news by the time one comes.
          const kept = withoutDatagrams(conn.inbuf);
          if (!kept) return this.kick(conn, "datagram too big");
          conn.inbuf = kept;
          return;
        }
        if (conn.inbuf.length > PTP_EARLY_MAX) return this.kick(conn, "too much before login");
        if (conn.waitingFor) return;
        // A PDP socket PPSSPP opened again on the same port takes the place of a held one
        // before, which it has given up on; not one from another address, nor one still in
        // its init limit (a shared MAC: two PPSSPPs logging in at once).
        const type = initType(conn.inbuf);
        const port = initPort(conn.inbuf);
        if (isPdp(type))
          for (const old of this.waiting.get(wanted) ?? [])
            if (
              this.held.has(old) &&
              old.addrKey === conn.addrKey &&
              initType(old.inbuf) === type &&
              initPort(old.inbuf) === port
            )
              this.kick(old, "replaced");
        conn.waitingFor = wanted;
        this.awaitLogin(conn);
        return;
      }
      const init = conn.inbuf.subarray(0, INIT_SIZE);
      conn.inbuf = conn.inbuf.subarray(INIT_SIZE);
      const view = new DataView(init.buffer, init.byteOffset, INIT_SIZE);
      const type = initType(init);
      this.setMac(conn, wanted);
      conn.port = initPort(init);
      conn.dmac = macKey(init, 14);
      conn.dport = view.getUint16(22, true);
      conn.dmacNum = macNumber(init, 14);
      if (conn.initTimer !== undefined) this.clearTimer(conn.initTimer);
      conn.initTimer = undefined;
      const key = `${wanted}:${conn.port}`;
      const replaces = isPdp(type)
        ? this.pdps.get(conn.macNum)?.get(conn.port)
        : type === INIT_PTP_LISTEN
          ? this.listeners.get(key)
          : undefined;
      const kept =
        replaces !== undefined &&
        (replaces.server !== undefined
          ? this.stays(replaces, conn, true)
          : this.keeps(replaces, conn));
      if (kept && !isPdp(type)) return this.kick(conn, IN_USE);
      // Opened again, as PPSSPP does with one it has given up on.
      if (isPdp(type))
        for (const old of [...(this.rivals.get(wanted) ?? [])])
          if (old.port === conn.port && old.addrKey === conn.addrKey) this.kick(old, "replaced");
      const place = macKeyAt(conn);
      const sockets = (this.perMac.get(place) ?? 0) + 1;
      // One that takes the place of one the player already has needs no room.
      const instead = replaces !== undefined && !kept && replaces.addrKey === conn.addrKey;
      if (sockets > (this.options.limits ?? DEFAULT_LIMITS).perMac && !instead)
        return this.kick(conn, "too many sockets for one player");
      this.perMac.set(place, sockets);
      conn.counted = true;
      this.number(conn);
      // The first says PPSSPP's relay is on: without it no ghost or link packet reaches us.
      const ctl = this.loginOf(conn);
      if (ctl) ctl.noRelay = false;
      this.relayHelped.delete(wanted);
      if (ctl && ctl.relaySockets++ === 0)
        this.logSession(ctl, () => `relay ${who(ctl)}: first socket, port ${conn.port}`);
      this.noteRelay(conn);
      switch (type) {
        case INIT_PDP:
        case INIT_PDP_UNRELIABLE:
          if (kept) this.rival(conn);
          else this.seat(conn);
          break;
        case INIT_PTP_LISTEN: {
          const old = this.listeners.get(key);
          conn.since =
            old && old !== conn && old.addrKey !== undefined && old.addrKey === conn.addrKey
              ? Math.min(old.since || old.stamp, conn.stamp)
              : conn.stamp;
          this.replace(this.listeners, key, conn);
          conn.mode = "listen";
          this.tell({ t: "socket", ...this.socketOfConn(conn) });
          break;
        }
        case INIT_PTP_CONNECT:
          conn.mode = "connect";
          this.ptpConnect(conn);
          if (conn.closed) return;
          break; // bytes sent with the init count against the early limit below
        case INIT_PTP_ACCEPT:
          this.ptpAccept(conn);
          break;
        default:
          return this.kick(conn, `bad init type ${type}`);
      }
    }
    if (conn.mode === "pdp" || conn.mode === "rival") this.pdp(conn);
    else if (conn.mode === "listen")
      conn.inbuf = EMPTY; // a listener has nothing to say
    else if (conn.mode === "connect" && conn.inbuf.length > PTP_EARLY_MAX)
      return this.kick(conn, "too much before accept");
    else if (conn.mode === "ptp" && conn.peer && conn.inbuf.length) {
      // PTP data goes through as it came: the client frames its blocks.
      this.queue(conn.peer, conn.inbuf);
      conn.inbuf = EMPTY;
    }
  }

  private replace(map: Map<string, Conn>, key: string, conn: Conn): void {
    const old = map.get(key);
    map.set(key, conn);
    if (old && old !== conn) this.unseat(old);
  }

  /**
   * Another has its place. One of another server's stays known (Hub.reseat): that server closes
   * it as it hears of the other, if it does.
   */
  private unseat(old: Conn): void {
    if (old.server === undefined || old.stream) this.kick(old, "replaced");
  }

  /** Gives a PDP socket its port, in place of any that has it. */
  private seat(conn: Conn): void {
    const ports = this.portsOf(conn.macNum);
    const old = ports.get(conn.port);
    conn.since =
      old && old !== conn && old.addrKey !== undefined && old.addrKey === conn.addrKey
        ? Math.min(old.since || old.stamp, conn.stamp)
        : conn.stamp;
    ports.set(conn.port, conn);
    conn.mode = "pdp";
    // Before the old one's end, so nobody finds the player with no socket between the two.
    this.tell({ t: "socket", ...this.socketOfConn(conn) });
    if (old && old !== conn) this.unseat(old);
    this.reoffset(conn);
  }

  /**
   * A PDP socket whose port another address's keeps. It isn't dropped: the player may be the MAC's
   * real owner, whose link packets (isLinkAsk) are all that can tell, and PPSSPP would only open it
   * again. It reaches nobody else and nobody reaches it, until seatRivals finds the port is its.
   */
  private rival(conn: Conn): void {
    conn.mode = "rival";
    let rivals = this.rivals.get(conn.mac!);
    if (!rivals) this.rivals.set(conn.mac!, (rivals = new Set()));
    rivals.add(conn);
    // The home answers it.
    this.tell({ t: "socket", ...this.socketOfConn(conn) });
    const line = `relay ${conn.mac} from ${conn.addr ?? "?"}: port ${conn.port} is in use from another address`;
    this.logStranger(conn.addr, line);
  }

  private forgetRival(conn: Conn): void {
    const rivals = this.rivals.get(conn.mac!);
    if (rivals?.delete(conn) && !rivals.size) this.rivals.delete(conn.mac!);
  }

  /** Gives a MAC's rivals the ports nobody keeps from them any more. */
  private seatRivals(mac: string): void {
    for (const conn of [...(this.rivals.get(mac) ?? [])]) {
      if (conn.closed || conn.mode !== "rival" || !this.loginOf(conn)) continue;
      const there = this.pdps.get(conn.macNum)?.get(conn.port);
      if (
        there &&
        (there.server !== undefined ? this.stays(there, conn, true) : this.keeps(there, conn))
      )
        continue;
      this.forgetRival(conn);
      // Newer than the one it takes over from, on every server.
      this.tell({ t: "gone", id: conn.id });
      this.number(conn);
      this.seat(conn);
    }
  }

  /**
   * Whether a relay socket keeps its place from a new one: the two are from different addresses,
   * and there's a login at the old one's that isn't stale. So nobody who knows a player's MAC can
   * cut them off, logged in on it or not, while the player back from another address waits
   * STALE_LOGIN_MS at most. Another server's login is there until that server says otherwise.
   *
   * But a player who has proven a linked hunter (claims) takes the place of one who hasn't: whoever
   * came first on a MAC could else keep its owner out. A link is to a Discord account, which answers
   * for what's done with it, while a squatter with none has shown nothing. Between two who are
   * proven, or two who aren't, the first keeps it. Both players hear that they share the MAC.
   */
  private keeps(old: Conn, by: Conn): boolean {
    if (old === by || old.closed || old.addrKey === undefined || old.addrKey === by.addrKey)
      return false;
    const live = this.loginsAt(old).some((l) => l.server !== undefined || !this.stale(l));
    if (!live) return false;
    const [mine, theirs] = [this.loginOf(old), this.loginOf(by)];
    if (mine && theirs && mine !== theirs) for (const l of [mine, theirs]) this.sayShared(l);
    return this.claims(old) || !this.claims(by);
  }

  /** The logins on a relay socket's MAC from its own address. */
  private loginsAt({ mac, addrKey }: Conn): Conn[] {
    return [...(this.logins.get(mac!) ?? [])].filter((l) => l.addrKey === addrKey);
  }

  /** Whether a relay socket's player is a proven hunter, or was from this address not long ago. */
  private claims(socket: Conn): boolean {
    return this.loginsAt(socket).some((l) => (l.hunter ?? this.vouchedHunter(l)) !== undefined);
  }

  /** Tells a player another has their MAC, once in SHARED_MAC_EVERY_MS a login. */
  private sayShared(login: Conn): void {
    const now = this.now();
    if (login.sharedAt !== undefined && now - login.sharedAt < SHARED_MAC_EVERY_MS) return;
    login.sharedAt = now;
    this.say(login, SHARED_MAC);
  }

  private connectKey(conn: Conn): string {
    return `${conn.mac}:${conn.port}>${conn.dmac}:${conn.dport}`;
  }

  /** The port offset (ports.ts) a relay socket's player has: of a PDP one, what it's kept with. */
  private offsetFor(conn: Conn): number | undefined {
    if (conn.mode === "pdp") return conn.offset;
    return this.loginOf(conn)?.offset ?? this.offsets.get(conn.macNum)?.[0];
  }

  /** A port of `from`'s, as `to`'s PPSSPP numbers it. */
  private portFor(from: Conn, to: Conn): number {
    return translated(from.port, this.offsetFor(from), this.offsetFor(to));
  }

  /**
   * The relay socket of a MAC's that what `from` sends it is for, as `at` finds it by the MAC's port
   * offset. On a shared MAC with two offsets each has its own ports, so there may be two: the one
   * who'd keep the port were it the same (keeps), of those `from` may reach.
   */
  private pick(
    from: Conn,
    mac: number,
    at: (offset: number | undefined) => Conn | undefined,
  ): Conn | undefined {
    const offsets = this.offsets.get(mac);
    if (!offsets || offsets.length < 2) return at(offsets?.[0]);
    let best: Conn | undefined;
    for (const offset of offsets) {
      const socket = at(offset);
      // One that's there by another's offset is that game's own, on another of its ports.
      if (!socket || this.offsetFor(socket) !== offset || !this.together(from, socket)) continue;
      if (!best || !this.keeps(best, socket)) best = socket;
    }
    return best;
  }

  /** The PDP socket of a MAC's that a datagram `from` sends to `port` (in `from`'s numbering) reaches. */
  private pdpFor(from: Conn, mac: number, port: number): Conn | undefined {
    return this.pick(from, mac, (offset) =>
      this.pdps.get(mac)?.get(translated(port, from.offset, offset)),
    );
  }

  /** As pdpFor, for what players send each other (pdpAt). */
  private peerPdp(from: Conn, mac: number, port: number, payload: Uint8Array): Conn | undefined {
    return this.pick(from, mac, (offset) => this.pdpAt(from, mac, offset, port, payload));
  }

  /** As peerPdp, for a broadcast to one of a group: on a shared MAC, that login's own. */
  private memberPdp(from: Conn, member: Conn, port: number, payload: Uint8Array): Conn | undefined {
    const offsets = this.offsets.get(member.macNum);
    const offset = member.offset ?? offsets?.[0];
    const socket = this.pdpAt(from, member.macNum, offset, port, payload);
    return offsets && offsets.length > 1 && socket?.offset !== offset ? undefined : socket;
  }

  /**
   * The PDP socket a datagram reaches at a MAC, by one port offset of its. With none there, an older
   * disc's feature socket and a newer one's shared socket stand in for each other (ports.ts, bridgedPort).
   */
  private pdpAt(
    from: Conn,
    mac: number,
    offset: number | undefined,
    port: number,
    payload: Uint8Array,
  ): Conn | undefined {
    const sockets = this.pdps.get(mac);
    if (!sockets) return undefined;
    const there = sockets.get(translated(port, from.offset, offset));
    if (there) return there;
    const bridged = bridgedPort(gamePort(port, from.offset ?? 0), payload);
    return bridged === undefined ? undefined : sockets.get(relayPort(bridged, offset ?? 0));
  }

  /** The listener a PTP connect is for. */
  private listenerFor(conn: Conn): Conn | undefined {
    const mine = this.offsetFor(conn);
    return this.pick(conn, conn.dmacNum, (offset) =>
      this.listeners.get(`${conn.dmac}:${translated(conn.dport, mine, offset)}`),
    );
  }

  /** PTP's connect packet to `to`, naming `from` and its port as `to`'s PPSSPP numbers it. */
  private ptpConnectFor(from: Conn, to: Conn): Uint8Array {
    return ptpConnectPacket(from.macRaw!, this.portFor(from, to));
  }

  /**
   * The port offsets of the logins on a login's or relay socket's MAC again, from the PDP sockets
   * open now: each login's own, so nobody who knows a player's MAC can move theirs.
   */
  private reoffset({ mac, macNum }: Conn): void {
    const sockets = [...(this.pdps.get(macNum)?.values() ?? [])];
    for (const login of this.logins.get(mac!) ?? []) this.readOffset(login, sockets);
    this.useOffsets(mac!, macNum);
  }

  /**
   * One login's port offset, from its MAC's PDP sockets of its own address. Until it has had one,
   * those relayed for it from elsewhere say it: a carrier may give each connection its own address.
   */
  private readOffset(login: Conn, sockets: Conn[]): void {
    // Only a login's own server sets its offset, and tells the others (peerMessage "offset"), so
    // transient sockets seen across a partition can't leave two servers with different offsets.
    if (login.server !== undefined) return;
    const own = sockets.filter((po) => po.port !== 0 && ownAddress(po, login));
    const here = own.length > 0;
    if (!here && login.offsetHere) return; // closed for now
    // What another address's sockets said doesn't count from here on, not even to settle a tie; what
    // these said of the login before this one, or on another server, does.
    const known =
      here && !login.offsetHere ? own.find((po) => po.offsetHere)?.offset : login.offset;
    const from = here ? own : sockets.filter((po) => this.loginOf(po) === login);
    const offset = offsetOf(
      from.map((po) => po.port),
      known,
      login.group?.text === HUB_GROUP,
    );
    const turnedHere = here && !login.offsetHere;
    login.offsetHere = here;
    if (offset === undefined || (offset === login.offset && !turnedHere)) return;
    const changed = offset !== login.offset;
    login.offset = offset;
    this.tell({
      t: "offset",
      mac: login.mac!,
      id: login.id,
      offset,
      here: login.offsetHere || undefined,
    });
    if (changed) this.logSession(login, () => `offset ${who(login)}: PPSSPP port offset ${offset}`);
  }

  /** Puts a MAC's logins' port offsets to use, on its PDP sockets and for what's sent to it. */
  private useOffsets(mac: string, macNum: number): void {
    const ports = this.pdps.get(macNum);
    if (!ports) return void this.offsets.delete(macNum);
    const sockets = [...ports.values()];
    // If a login's server is an older release that never sends `offset` for sockets it only
    // mirrors, read a transient offset from its currently-open own sockets without persisting it.
    const effective = (login: Conn): number | undefined => {
      if (login.offset !== undefined || login.server === undefined) return login.offset;
      const own = sockets.filter((po) => po.port !== 0 && ownAddress(po, login));
      return own.length ? offsetOf(own.map((po) => po.port)) : undefined;
    };
    const logins = [...(this.logins.get(mac) ?? [])].sort((a, b) => (this.newer(a, b) ? 1 : -1));
    const offsetOfLogin = new Map(logins.map((l) => [l, effective(l)]));
    for (const po of sockets) {
      const login = this.loginOf(po);
      if (!login) continue; // as before: its player may log in again
      po.offset = offsetOfLogin.get(login);
      po.offsetHere = login.offsetHere && ownAddress(po, login);
    }
    const read = logins.length
      ? logins.map((login) => offsetOfLogin.get(login))
      : (this.offsets.get(macNum) ?? [offsetOf(ports.keys())]);
    const offsets = [...new Set(read)].filter((offset) => offset !== undefined);
    if (offsets.length) this.offsets.set(macNum, offsets);
    else this.offsets.delete(macNum);
  }

  private awaitListener(conn: Conn): void {
    conn.timer = this.setTimer(() => this.ptpConnect(conn), PTP_CONNECT_RETRY_MS);
  }

  private ptpConnect(conn: Conn): void {
    if (conn.closed) return;
    conn.connectAt ??= this.now();
    const left = PTP_CONNECT_LIMIT_MS - (this.now() - conn.connectAt);
    // The hub takes no PTP: nothing to wait for.
    if (conn.dmac === HUB) return this.kick(conn, "no listener");
    const listener = this.listenerFor(conn);
    // One in another group is none, as its game's peers are its group's.
    if (!listener || !this.together(conn, listener)) {
      // Like the stock relay: wait for the listener, up to the limit.
      if (left > 0) {
        this.awaitListener(conn);
        return;
      }
      return this.kick(conn, "no listener");
    }
    const before = this.connects.get(this.connectKey(conn));
    if (before && this.keeps(before, conn)) return this.kick(conn, IN_USE);
    this.replace(this.connects, this.connectKey(conn), conn);
    if (listener.server === undefined) this.queue(listener, this.ptpConnectFor(conn, listener));
    else this.connectFar(conn, listener.server, listener.addr);
    this.awaitAccept(conn, left);
  }

  private awaitAccept(conn: Conn, ms: number): void {
    conn.timer = this.setTimer(
      () => {
        if (conn.mode === "connect") this.kick(conn, "not accepted");
      },
      Math.max(ms, 0),
    );
  }

  private ptpAccept(conn: Conn): void {
    // The connect's key has the connecting end's ports, as its PPSSPP numbers them.
    const mine = this.offsetFor(conn);
    const other = this.pick(conn, conn.dmacNum, (offset) => {
      const there = (port: number) => translated(port, mine, offset);
      return this.connects.get(`${conn.dmac}:${there(conn.dport)}>${conn.mac}:${there(conn.port)}`);
    });
    // What was sent to a listener is for its own player to take up.
    const listener = this.listeners.get(`${conn.mac}:${conn.port}`);
    if (listener && this.keeps(listener, conn)) return this.kick(conn, IN_USE);
    if (!other || other.mode !== "connect" || other.peer)
      return this.kick(conn, "no connect to accept");
    this.connects.delete(this.connectKey(other));
    if (other.timer !== undefined) this.clearTimer(other.timer);
    conn.mode = "ptp";
    other.mode = "ptp";
    conn.peer = other;
    other.peer = conn;
    if (other.server === undefined) this.queue(other, this.ptpConnectFor(conn, other));
    else this.tellOne(other.server, { t: "accepted", stream: other.stream!.id, port: conn.port });
    this.queue(conn, this.ptpConnectFor(other, conn));
    // What the connecting end sent before it was accepted.
    if (other.inbuf.length) {
      this.queue(conn, other.inbuf);
      other.inbuf = EMPTY;
    }
  }

  /**
   * A PDP socket whose player hasn't logged in by the init limit is held, not dropped,
   * for as long as it's open: PPSSPP opens a relay socket again only when one is
   * dropped, each time a blocking connect on the game's thread, and after its login is
   * lost (back from Android's background) it opens one at once; dropping that would make
   * the game stutter again and again until the disc joins again. A PTP one still goes.
   */
  private hold(conn: Conn): void {
    if (!isPdp(initType(conn.inbuf))) return this.kick(conn, "not logged in");
    const key = conn.addrKey;
    const mine = [...this.waiting.get(conn.waitingFor!)!].filter((s) => this.held.has(s));
    if (mine.length >= HELD_PER_MAC) {
      // The oldest of the address with the most, so another's few don't push out the player's own.
      const at = new Map<string | undefined, Conn[]>();
      for (const s of mine) at.set(s.addrKey, [...(at.get(s.addrKey) ?? []), s]);
      const [most] = [...at.values()].sort((a, b) => b.length - a.length);
      this.kick(most![0]!, "replaced");
    }
    const here = key === undefined ? 0 : (this.heldPerIp.get(key) ?? 0);
    if (here >= HELD_PER_IP || this.held.size >= HELD_MAX) return this.kick(conn, "not logged in");
    this.held.add(conn);
    if (key !== undefined) this.heldPerIp.set(key, here + 1);
    this.po(conn); // lets go of what came before
  }

  private unhold(conn: Conn): void {
    if (!this.held.delete(conn)) return;
    if (conn.addrKey !== undefined) decrement(this.heldPerIp, conn.addrKey);
  }

  private pdp(conn: Conn): void {
    const buf = conn.inbuf;
    let at = 0;
    const login = this.loginOf(conn);
    const now = this.now();
    const spend = login && ownAddress(conn, login) ? login : conn;
    const packets = (spend.pdpPackets ??= full(PDP_PACKETS, now));
    const bytes = (spend.pdpBytes ??= full(PDP_BYTES, now));
    const from = this.ratesOf(conn);
    fill(packets, PDP_PACKETS, now);
    fill(bytes, PDP_BYTES, now);
    if (from) {
      fill(from.pdpPackets, PDP_PACKETS, now, PDP_ADDRESS_SHARE);
      fill(from.pdpBytes, PDP_BYTES, now, PDP_ADDRESS_SHARE);
    }
    /** Takes what a datagram cost, once it's known how many it went to. */
    const charge = (size: number) => {
      const copies = Math.max(1, this.copies);
      const charged = Math.min(copies, MAX_BROADCAST_CHARGE);
      this.copies = 0;
      packets.left -= charged;
      bytes.left -= charged * size;
      if (!from) return;
      from.pdpPackets.left -= copies;
      from.pdpBytes.left -= copies * size;
    };
    while (buf.length - at >= PDP_HEADER && !conn.closed) {
      const size = pdpSize(buf, at);
      if (size > PDP_BLOCK_MAX * 2) return this.kick(conn, `datagram of ${size} bytes`);
      if (buf.length - at < PDP_HEADER + size) break;
      if (
        packets.left < 1 ||
        bytes.left < 1 ||
        (from && (from.pdpPackets.left < 1 || from.pdpBytes.left < 1))
      ) {
        at += PDP_HEADER + size;
        this.totals.pdpIn++;
        this.totals.pdpLimited++;
        continue;
      }
      const dmac = macNumber(buf, at);
      const dport = buf[at + 8]! | (buf[at + 9]! << 8);
      const payload = this.vouched(conn, buf.subarray(at + PDP_HEADER, at + PDP_HEADER + size));
      at += PDP_HEADER + size;
      this.totals.pdpIn++;
      this.copies = 0;
      this.datagramFrom(conn, login, dmac, dport, payload);
      charge(PDP_HEADER + size);
    }
    conn.inbuf = at === buf.length ? EMPTY : buf.subarray(at);
  }

  /** One datagram from a PDP socket of ours, `login` its player's (loginOf). */
  private datagramFrom(
    conn: Conn,
    login: Conn | undefined,
    dmac: number,
    dport: number,
    payload: Uint8Array,
  ): void {
    if (conn.mode === "rival") {
      if (dmac !== BEACON_NUMBER || !isLinkAsk(payload)) return;
      if (this.isHome) this.toBeacon(conn, dport, payload);
      else this.forward(conn, dport, payload);
      return;
    }
    const voice = login && ownAddress(conn, login) ? login : undefined;
    // A hall's packets (hall.ts) say who its hunters are; a cheap look first, as most aren't.
    if (payload[5] === 0x10 && voice?.group && voice.group.hall >= 0)
      this.hallPacket(voice, payload);
    if (voice && payload.length === PLACE_SIZE && gamePort(dport, conn.offset ?? 0) === PLACE_PORT)
      this.placed(voice);
    if (dmac === BEACON_NUMBER) {
      // The server's own: no player has the beacon's MAC. In a hall, the game's
      // packets came to it only to be read, above; linking still goes to the linker.
      const hall = login?.group?.hall ?? -1;
      if (hall >= 0 && gamePort(dport, conn.offset ?? 0) === HALL_PORT) return;
      // Its copy of what a hunter broadcasts to the hall; the link packets' count isn't for it.
      if (isHallMove(payload)) return;
      if (isPact(payload)) this.onQuest(conn, payload);
      // A ping is of this server, and every server knows who's in the halls; the rest is the home's.
      if (isPing(payload)) this.ping(conn, dport, payload);
      else if (isRosterAsk(payload)) this.rosterAsked(conn, dport, payload);
      else if (this.isHome) this.toBeacon(conn, dport, payload);
      else this.forward(conn, dport, payload);
      return;
    }
    const kind = ghostKind(payload);
    // The hub is for v2 ghosts, and there in the village only. A released disc's broadcast sends it
    // a v1 copy too: the others have theirs. Anything else is no disc's.
    const toHub = dmac === HUB_NUMBER;
    if (toHub && kind === OPAQUE) return;
    // Where it is matters to interest, and to whether the player is away.
    const ghost = kind === V1 || kind === STATE ? readGhost(payload) : undefined;
    if (kind !== OPAQUE) this.heard(conn, payload, kind, ghost);
    if (dmac === BROADCAST_NUMBER) {
      this.totals.pdpBroadcasts++;
      this.fanOut(conn, dport, payload, kind, ghost);
    } else if (toHub) {
      if (kind === V1 || login?.group?.text !== HUB_GROUP) return;
      this.totals.pdpHub++;
      if (kind === STATE) this.alive(conn, dport);
      this.fanOut(conn, dport, payload, kind, ghost);
    } else {
      const target = this.peerPdp(conn, dmac, dport, payload);
      if (!target || !this.together(conn, target)) return;
      if (target.server !== undefined) {
        this.copies++;
        this.pass(target.server, conn, dmac, dport, payload);
      } else this.route(conn, target, payload, kind, ghost);
    }
  }

  /** What a player sent the server itself, but pings and a hall's packets; at the home server, of any server's players. */
  private toBeacon(conn: Conn, dport: number, payload: Uint8Array): void {
    // Told apart by what they hold, not their port: a player's offset may not be known yet. With no
    // event quests on the hub, types 13 and 15 are the linker's like any other.
    if (this.options.events && isEventsPacket(payload)) this.eventQuests(conn, dport, payload);
    else if (this.options.releases && isReleaseAsk(payload)) this.release(conn, dport, payload);
    else if (isPact(payload)) this.pact(conn, dport, payload);
    else if (isSoul(payload)) this.soul(conn, dport, payload);
    else if (isQuestPacket(payload)) this.quest(conn, payload);
    else if (this.options.linker) this.link(conn, dport, payload);
  }

  /** What a disc in a hall says of its quest (quest-log.ts): only for the log. */
  private quest(conn: Conn, payload: Uint8Array): void {
    const ctl = this.voiceOf(conn);
    if (!ctl?.group || ctl.group.hall < 0 || this.users.get(ctl.mac!) !== ctl) return;
    this.options.quests?.packet(ctl.mac!, who(ctl), ctl.group.text, payload);
  }

  /** ALIVE_PACKET back to a disc's PDP socket, from the hub on the port it sent to, if due. */
  private alive(conn: Conn, port: number): void {
    const every = this.options.aliveEvery;
    if (!every) return;
    if (conn.aliveIn-- > 0) return;
    conn.aliveIn = every - 1;
    this.datagram(HUB_MAC, port, conn, ALIVE_PACKET);
  }

  /** What a PDP socket's ghost packet says of it: its version, place and identity. */
  private heard(conn: Conn, payload: Uint8Array, kind: Kind, ghost: Ghost | undefined): void {
    conn.version = kind === V1 ? 1 : 2;
    if (ghost) {
      const was = away(conn);
      conn.ghost = ghost;
      // Off to a quest or back: what it was given before goes, so on its return each
      // sender's current identity comes with that sender's next state.
      if (away(conn) !== was) {
        conn.identities = undefined;
        conn.awaySent = undefined;
      }
    }
    if (kind === V1 || kind === IDENTITY) {
      // Before the returns below: the login may be newer than this socket's last identity.
      // For another server's, that server says.
      const owner = conn.server === undefined ? this.voiceOf(conn) : undefined;
      const name = owner && rosterName(ghostName(payload, kind));
      if (name && !sameBytes(owner.hallName, name) && !this.tooMuchNews(owner)) {
        this.tell({ t: "hall", ...this.loginRef(owner), name });
        owner.hallName = name;
        this.staleRoster(owner);
      }
    }
    if (kind === V1) {
      if (!conn.identity || !sameV1Name(payload, conn.identity))
        this.identify(conn, v1ToIdentity(payload));
    } else if (kind === IDENTITY) this.identify(conn, payload);
    // Every server is told, not only those with a player to send it to now.
    const { version, identity, identityGen: gen, ghostTold } = conn;
    if (conn.server !== undefined || (ghostTold?.version === version && ghostTold.gen === gen))
      return;
    // Too much: the next packet tells of this one's as well.
    if (this.tooMuchNews(this.voiceOf(conn) ?? conn)) return;
    this.tell({
      t: "ghost",
      ...{ id: conn.id, version, identity: ghostTold?.gen === gen ? undefined : identity },
    });
    conn.ghostTold = { version, gen };
  }

  /** A PDP socket's identity, a new one if it's not the one it had. */
  private identify(conn: Conn, identity: Uint8Array): void {
    if (sameBytes(conn.identity, identity)) return;
    conn.identity = identity.slice();
    conn.identityGen++;
  }

  /** To everyone else in the sender's group with the port open, once each however many share a MAC; once to each server with any, if the sender is ours. */
  private fanOut(
    conn: Conn,
    dport: number,
    payload: Uint8Array,
    kind: Kind,
    ghost: Ghost | undefined,
  ): void {
    const group = this.loginOf(conn)?.group;
    if (!group) return;
    let servers: Set<number> | undefined;
    const fan = ++this.fans;
    const converted: Converted = {};
    for (const member of group.members) {
      if (member.macNum === conn.macNum) continue;
      const target = this.memberPdp(conn, member, dport, payload);
      // On a shared MAC, the socket there may be the other player's, in another group or none.
      if (!target || target.fanned === fan || !this.isIn(target, group)) continue;
      target.fanned = fan;
      if (target.server !== undefined) {
        this.copies++;
        (servers ??= new Set()).add(target.server);
      } else this.route(conn, target, payload, kind, ghost, converted);
    }
    if (!servers || conn.server !== undefined) return;
    for (const server of servers) this.pass(server, conn, BROADCAST_NUMBER, dport, payload);
  }

  /**
   * One datagram to one PDP socket: in the version it speaks (as sent if it
   * hasn't said), as interest allows, with the sender's identity when due.
   * `converted` is shared by all the receivers of one datagram.
   */
  private route(
    from: Conn,
    to: Conn,
    payload: Uint8Array,
    kind: Kind,
    ghost: Ghost | undefined,
    converted: Converted = {},
  ): void {
    if (kind === OPAQUE) return this.deliver(from, to, payload);
    if (kind === IDENTITY) {
      // A v1 disc reads names from the state packets it's sent, and its read stops at a packet
      // of another size: only a socket that has spoken v2 is sent one.
      if (to.version !== 2 || away(to) || this.capped(from, to) || !this.identityDue(from, to)) {
        this.totals.pdpSkipped++;
        return;
      }
      return this.deliver(from, to, payload);
    }
    // Away: no identities either; back in the village, the next ones come through again.
    if (away(to)) {
      if (ghost && this.awayDue(from, to, ghost)) this.state(from, to, payload, kind, converted);
      else this.totals.pdpSkipped++;
      return;
    }
    if (this.options.interest && to.ghost && ghost && !this.interested(from, to, ghost)) {
      this.totals.pdpSkipped++;
    } else {
      this.state(from, to, payload, kind, converted);
    }
    // A v1 sender's identity, made from its name, goes with its state; a v2 sender's own are
    // seconds apart, so a player who hasn't had it yet gets the last one with a state too.
    if (to.version !== 2 || !from.identity) return;
    if (kind === STATE && to.identities?.has(from)) return;
    if (!this.capped(from, to) && this.identityDue(from, to)) this.deliver(from, to, from.identity);
  }

  /** A ghost state, in the version `to` speaks. */
  private state(from: Conn, to: Conn, payload: Uint8Array, kind: Kind, converted: Converted): void {
    if (kind === V1 && to.version === 2)
      this.deliver(from, to, (converted.payload ??= v1ToState(payload)));
    else if (kind === STATE && to.version === 1)
      this.deliver(from, to, (converted.payload ??= stateToV1(payload, from.identity)));
    else this.deliver(from, to, payload);
  }

  /**
   * Whether `to`, away from the village, should be given this state of `from`'s
   * now: when `from` changes place (or leaves or comes back, or goes offline),
   * or AWAY_EVERY_MS after the last. If so, it's noted as given.
   */
  private awayDue(from: Conn, to: Conn, ghost: Ghost): boolean {
    const now = this.now();
    const gone = !ghost.inVillage && ghost.move === MOVE_GONE;
    const sig = (ghost.inVillage ? 1 : 0) | (ghost.stage << 1) | (gone ? 1 << 9 : 0);
    to.awaySent ??= new WeakMap();
    const last = to.awaySent.get(from);
    if (last && last.sig === sig && now - last.at < AWAY_EVERY_MS) return false;
    to.awaySent.set(from, { at: now, sig });
    return true;
  }

  /** Whether `to` should be given `from`'s identity now; if so, it's noted as given. */
  private identityDue(from: Conn, to: Conn): boolean {
    const now = this.now();
    to.identities ??= new WeakMap();
    const last = to.identities.get(from);
    if (!last) {
      to.identities.set(from, { at: now, gen: from.identityGen });
      return true;
    }
    if (last.gen === from.identityGen && now - last.at < IDENTITY_EVERY_MS) return false;
    last.at = now;
    last.gen = from.identityGen;
    return true;
  }

  /** Whether `from` is past `to`'s interest cap: in its place, but not among its nearest `max`. */
  private capped(from: Conn, to: Conn): boolean {
    const interest = this.options.interest;
    const mine = to.ghost;
    const theirs = from.ghost;
    if (interest?.max === undefined || !mine || !theirs) return false;
    if (theirs.stage !== mine.stage || !theirs.inVillage || !mine.inVillage) return false;
    const now = this.now();
    if (now - to.radiusAt >= RADIUS_MS) this.radius(to, interest, now);
    const dx = theirs.x - mine.x;
    const dz = theirs.z - mine.z;
    return dx * dx + dz * dz > to.max2;
  }

  private deliver(from: Conn, to: Conn, payload: Uint8Array): void {
    if (to.closed) return;
    this.copies++;
    this.totals.pdpDelivered++;
    this.datagram(from.macRaw!, this.portFor(from, to), to, payload);
  }

  /** A datagram into `to`'s output: the receiver's header (who sent it, from which port), then the payload. */
  private datagram(mac: Uint8Array, port: number, to: Conn, payload: Uint8Array): void {
    if (to.server !== undefined) {
      const frame = { type: DELIVER, to: to.id, mac, port, payload } as const;
      return this.options.peers?.send(to.server, encodeFrame(frame));
    }
    const size = payload.length;
    const at = this.reserve(to, PDP_HEADER + size);
    const out = to.out!;
    out.set(mac, at);
    out[at + 6] = 0;
    out[at + 7] = 0;
    out[at + 8] = port & 0xff;
    out[at + 9] = port >>> 8;
    out[at + 10] = size & 0xff;
    out[at + 11] = (size >>> 8) & 0xff;
    out[at + 12] = (size >>> 16) & 0xff;
    out[at + 13] = size >>> 24;
    out.set(payload, at + PDP_HEADER);
    this.schedule(to);
  }

  /**
   * An event quest packet (events.ts): answered from the beacon, at most
   * EVENTS_PER_SECOND asked a second a player (its login, by MAC), however
   * many PDP connections it has.
   */
  private eventQuests(conn: Conn, port: number, payload: Uint8Array): void {
    const events = this.options.events;
    if (!events || conn.closed) return;
    const who = this.voiceOf(conn) ?? conn;
    const second = Math.floor(this.now() / 1000);
    if (who.eventsSecond !== second) {
      who.eventsSecond = second;
      who.eventsAsked = 0;
    }
    // Every packet counts, answered or not: each costs a lookup.
    if (who.eventsAsked! >= EVENTS_PER_SECOND) return;
    who.eventsAsked!++;
    const reply = events.answer(payload);
    if (!reply) return;
    this.datagram(BEACON_BSSID, port, conn, reply);
  }

  /**
   * A RELEASE_ASK (releases.ts): answered from the beacon when a newer
   * Whetstone is out, once a second a player at most (the disc asks a few
   * times as Online comes on).
   */
  private release(conn: Conn, port: number, payload: Uint8Array): void {
    if (conn.closed) return;
    const who = this.voiceOf(conn) ?? conn;
    const now = this.now();
    if (who.releaseAt !== undefined && now - who.releaseAt < 1000) return;
    who.releaseAt = now;
    const reply = this.options.releases!.answer(payload);
    if (reply) this.datagram(BEACON_BSSID, port, conn, reply);
  }

  /**
   * A PACT from a player's pact socket (pacts.ts): in a hall, the vote's
   * state back to it, and to every voter when it changed.
   */
  private pact(conn: Conn, port: number, payload: Uint8Array): void {
    const pacts = this.options.pacts;
    const ctl = this.voiceOf(conn);
    const group = ctl?.group;
    const ask = readPact(payload);
    if (!pacts || !ctl || !group || group.hall < 0 || !ask) return;
    const second = Math.floor(this.now() / 1000);
    if (ctl.pactsSecond !== second) {
      ctl.pactsSecond = second;
      ctl.pactsAsked = 0;
    }
    if (ctl.pactsAsked! >= PACTS_PER_SECOND) return;
    ctl.pactsAsked!++;
    ctl.pactSocket = { conn, port };
    const members = [...group.members].map((m) => ({
      mac: m.mac!,
      state: m.hallState,
      name: m.hallName ?? nicknameName(this.nickname(m)),
    }));
    const answer = pacts.ask(group.key, members, ctl.mac!, ask, questTaker(group.members));
    if (!answer) return;
    if (answer.news) {
      const names = new Map([...group.members].map((m) => [m.mac!, who(m)]));
      const news = answer.news.replace(/\b[0-9a-f]{12}\b/g, (mac) => names.get(mac) ?? mac);
      this.options.log?.(`pact ${group.text} quest ${ask.quest}: ${news}`);
    }
    for (const mac of answer.to) {
      const socket = pactSocketOf(group, mac);
      if (socket && !socket.conn.closed)
        this.datagram(BEACON_BSSID, socket.port, socket.conn, answer.packet);
    }
  }

  /**
   * A SOUL from a player's pact socket (souls.ts): in a hall, the shared
   * health back to it, and to every hunter on the quest when it changed.
   */
  private soul(conn: Conn, port: number, payload: Uint8Array): void {
    const souls = this.options.souls;
    const ctl = this.voiceOf(conn);
    const group = ctl?.group;
    const ask = readSoul(payload);
    if (!souls || !ctl || !group || group.hall < 0 || !ask) return;
    const second = Math.floor(this.now() / 1000);
    if (ctl.soulsSecond !== second) {
      ctl.soulsSecond = second;
      ctl.soulsAsked = 0;
    }
    if (ctl.soulsAsked! >= SOULS_PER_SECOND) return;
    ctl.soulsAsked!++;
    ctl.pactSocket = { conn, port };
    const answer = souls.ask(group.key, ctl.mac!, ask);
    if (!answer) return;
    for (const { mac, packet } of answer.to) {
      const socket = pactSocketOf(group, mac);
      if (socket && !socket.conn.closed)
        this.datagram(BEACON_BSSID, socket.port, socket.conn, packet);
    }
  }

  /**
   * A PING from a player's signal socket (signal.ts): its round trip kept,
   * and PINGS back at once, with its hall's other members' round trips and
   * how many hunters the halls have.
   */
  private ping(conn: Conn, port: number, payload: Uint8Array): void {
    const ctl = this.loginOf(conn);
    if (!ctl || conn.closed) return;
    const voice = this.voiceOf(conn);
    const asker = voice ?? conn;
    const now = this.now();
    const second = Math.floor(now / 1000);
    if (asker.pingSecond !== second) {
      asker.pingSecond = second;
      asker.pingsAsked = 0;
    }
    if (asker.pingsAsked! >= PINGS_PER_SECOND) return;
    asker.pingsAsked!++;
    const { stamp, ms } = readPing(payload);
    if (voice && ms !== undefined) {
      ctl.told = { ms, at: now };
      if ((ctl.group?.hall ?? -1) >= 0) this.tell({ t: "told", ...this.loginRef(ctl), ms });
    }
    const members: Told[] = [];
    const group = ctl.group;
    if (group && group.hall >= 0) {
      for (const m of group.members) {
        if (m === ctl || !m.told || !m.macRaw) continue;
        // To another server's hunter it's also the way between the two.
        const between = m.server === undefined ? 0 : (this.options.peers?.rtt(m.server) ?? 0);
        const ms = toldNow({ ...m.told, ms: m.told.ms + Math.round(between) }, now);
        members.push({ mac: m.macRaw, ms });
      }
    }
    this.datagram(BEACON_BSSID, port, conn, pingsPacket(stamp, members, this.inHalls(ctl)));
    // Now, not with the next write batch: the disc times the answer.
    this.flush(conn);
  }

  /** A ROSTER_ASK (hall.ts): who's in the halls, to a disc in one, which can't scan for it. */
  private rosterAsked(conn: Conn, port: number, payload: Uint8Array): void {
    const ctl = this.loginOf(conn);
    if (!ctl || conn.closed || (ctl.group?.hall ?? -1) < 0 || !readsRoster(ctl.product!)) return;
    const asker = this.voiceOf(conn) ?? conn;
    const second = Math.floor(this.now() / 1000);
    if (asker.rosterSecond !== second) {
      asker.rosterSecond = second;
      asker.rostersAsked = 0;
    }
    if (asker.rostersAsked! >= ROSTER_ASKS_PER_SECOND) return;
    asker.rostersAsked!++;
    const { hunters, parties } = this.roster(gameKey(ctl.product!));
    for (const part of rosterPackets(payload, [...hunters, ...parties]))
      this.datagram(BEACON_BSSID, port, conn, part);
  }

  /** The hunters in every Gathering Hall of a login's game, on any server. */
  private inHalls(ctl: Conn): number {
    return this.hallHunters.get(ctl.group?.game ?? gameKey(ctl.product!)) ?? 0;
  }

  /** A link packet from a player's PDP socket: link.ts answers from the beacon. */
  private link(conn: Conn, port: number, payload: Uint8Array): void {
    const ctl = this.loginOf(conn);
    if (isMarksAsk(payload)) {
      // The marks of the group's members asked about (all of a hall's, with no body), their
      // proven hunters looked up; in the village, only those named; nothing elsewhere.
      const group = ctl?.group;
      // At most one answer a MARKS_ASK_GAP_MS a connection: each looks its members up.
      const now = this.now();
      if (conn.marksAt !== undefined && now - conn.marksAt < MARKS_ASK_GAP_MS) return;
      const asked = askedMacs(payload);
      if (asked === null || !this.options.marks || !group || conn.closed) return;
      if (group.hall < 0 && !(group.text === HUB_GROUP && asked?.size)) return;
      conn.marksAt = now;
      const members = [];
      for (const m of group.members) {
        if (!asked || asked.has(macHex(m.macRaw!)))
          members.push({ mac: m.macRaw!, hunter: m.hunter });
      }
      this.datagram(BEACON_BSSID, port, conn, this.options.marks.packet(members));
      return;
    }
    const voice = this.voiceOf(conn);
    if (this.tooManyLinks(voice ?? conn, payload[4] === HUNT)) return;
    const answer = this.options.linker!.packet(
      { mac: conn.macRaw!, addr: conn.addr, hunter: (voice ?? conn).hunter },
      payload,
    );
    for (const reply of answer.replies) {
      if (!conn.closed) this.datagram(BEACON_BSSID, port, conn, reply);
    }
    if (!answer.hunter || !ctl) return;
    if (!voice) {
      // From another address than the login's. The proof is this socket's, and the login's only
      // while nothing says who that is: a carrier may give each connection its own address, and
      // then none ever comes from the login's.
      conn.hunter = answer.hunter;
      this.proofs++;
      const known = ctl.hunter ?? this.vouchedHunter(ctl);
      if (ctl.relayHere || (known !== undefined && known !== answer.hunter)) return;
    }
    this.prove(ctl, answer.hunter);
    // An older login on the same MAC is still open with another hunter: two PPSSPPs that share
    // a MAC, which the relay can't tell apart (the newer one takes the other's packets).
    for (const other of this.logins.get(ctl.mac!) ?? []) {
      if (other === ctl) continue;
      if (!other.hunter || other.hunter === answer.hunter) continue;
      this.sayShared(other);
      this.sayShared(ctl);
    }
  }

  /** Who a login is, at the home server: noted, and said to the others. */
  private prove(ctl: Conn, id: string | undefined): void {
    ctl.hunter = id;
    this.proofs++;
    if (id) this.vouch(ctl);
    const hunter = id ? this.hunterOf(id) : undefined;
    // Another server's login is that server's to tell of.
    if (ctl.server !== undefined) this.tellOne(ctl.server, { t: "proven", id: ctl.id, hunter });
    else if (ctl.mac) this.tell({ t: "hunter", id: ctl.id, hunter });
    if (ctl.mac) this.settlePorts(ctl.mac);
  }

  /** Who the home server says a login is. */
  private proven(ctl: Conn, hunter: PeerHunter | undefined): void {
    // Nobody any more: unlinked (forgetHunter), and its names are no longer its own.
    if (!hunter && ctl.hunter) {
      this.hunters.delete(ctl.hunter);
      this.forgetVouches(ctl.hunter);
    }
    this.proofs++;
    ctl.hunter = hunter?.id;
    if (!hunter) {
      if (ctl.mac) this.settlePorts(ctl.mac);
      return;
    }
    // Forget now and then those nobody is, nor was in the time a name is vouched for.
    if (this.hunters.size >= 1024) {
      const known = new Set([...this.vouches.values()].map((v) => v.hunter));
      for (const conn of this.all()) if (conn.hunter) known.add(conn.hunter);
      for (const id of this.hunters.keys()) if (!known.has(id)) this.hunters.delete(id);
    }
    this.hunters.set(hunter.id, hunter);
    this.vouch(ctl);
    this.settlePorts(ctl.mac!);
  }

  /** Notes who a login was proven to be (vouchedHunter). */
  private vouch(ctl: Conn): void {
    this.proofs++;
    const now = this.now();
    const vouch = { hunter: ctl.hunter!, addr: ctl.addr, at: now };
    remember(this.vouches, ctl.mac!, vouch, (v) => now - v.at >= VOUCH_MS);
  }

  /** A hunter nobody is any more isn't vouched for either, so its name and port are anyone's (claims). */
  private forgetVouches(id: string): void {
    for (const [mac, { hunter }] of this.vouches) if (hunter === id) this.vouches.delete(mac);
  }

  /** Counts a link packet against its player's LINKS_PER_SECOND, or HUNTS_PER_SECOND; whether it's past it. */
  private tooManyLinks(login: Conn, hunt: boolean): boolean {
    const second = Math.floor(this.now() / 1000);
    if (login.linksSecond !== second) {
      login.linksSecond = second;
      login.linksAsked = 0;
      login.huntsAsked = 0;
    }
    if (hunt) return ++login.huntsAsked! > HUNTS_PER_SECOND;
    return ++login.linksAsked! > LINKS_PER_SECOND;
  }

  /**
   * The login a relay socket's datagrams are relayed for: its MAC's, or on a shared MAC, for a
   * socket from another login's address (relaysFor), the newest from there. None for one from where
   * a login that ended was. What it says of its player is another matter (voiceOf).
   */
  private loginOf(socket: Conn): Conn | undefined {
    return socket.mac === undefined ? undefined : this.loginFrom(socket.mac, socket.addrKey);
  }

  private loginFrom(mac: string, addrKey: string | undefined): Conn | undefined {
    const login = this.users.get(mac);
    if (!login || this.relaysFor(addrKey, login)) return login;
    let own: Conn | undefined;
    for (const conn of this.logins.get(mac) ?? [])
      if (conn.addrKey === addrKey && (!own || this.newer(conn, own))) own = conn;
    return own;
  }

  /**
   * The login a relay socket speaks for: whose hunter, hall, quest, pact and link are as it says.
   * loginOf's, if the socket is from the login's own address; one from elsewhere may be anyone who
   * knows the MAC, so it only has its datagrams relayed.
   */
  private voiceOf(socket: Conn): Conn | undefined {
    const login = this.loginOf(socket);
    return login && ownAddress(socket, login) ? login : undefined;
  }

  /**
   * Whether a relay socket from an address may be this login's player's: from the login's own it is,
   * and with two players at one address there's no telling. From another login's on the MAC, open
   * or ended (Conn.strangers), it isn't. From any other it may be: a carrier may give each
   * connection its own address.
   */
  private relaysFor(addrKey: string | undefined, login: Conn): boolean {
    if (addrKey === undefined || addrKey === login.addrKey) return true;
    if (login.strangers?.has(addrKey)) return false;
    for (const other of this.logins.get(login.mac!) ?? [])
      if (other !== login && other.addrKey === addrKey) return false;
    return true;
  }

  /**
   * The logins a relay socket may be of: loginOf's, and on a shared MAC the others at its address,
   * which nothing tells apart.
   */
  private loginsOfSocket(socket: Conn): Conn[] {
    const login = this.loginOf(socket);
    const all = this.logins.get(socket.mac!);
    if (!login || !all || all.size < 2) return login ? [login] : [];
    return [...all].filter((l) => l === login || l.addrKey === socket.addrKey);
  }

  /** Whether a relay socket's player is in this group. */
  private isIn(socket: Conn, group: Group): boolean {
    if (this.loginOf(socket)?.group === group) return true;
    return this.loginsOfSocket(socket).some((l) => l.group === group);
  }

  /**
   * Whether two relay sockets' players may send each other anything: they're in one group, and so
   * one game. Two with no group are too, if of one game: some may send with none joined.
   */
  private together(from: Conn, to: Conn): boolean {
    const [a, b] = [this.loginOf(from), this.loginOf(to)];
    if (!a || !b) return false;
    if (a.group && a.group === b.group) return true;
    const place = (l: Conn) => l.group?.key ?? gameKey(l.product!);
    const places = new Set(this.loginsOfSocket(from).map(place));
    return this.loginsOfSocket(to).some((l) => places.has(place(l)));
  }

  /** Whether `to` should get this ghost packet of `from`'s now. */
  private interested(from: Conn, to: Conn, ghost: Ghost): boolean {
    const interest = this.options.interest!;
    const now = this.now();
    const mine = to.ghost!;
    // Another place, or leaving the village: always through, so the change is heard.
    if (ghost.stage !== mine.stage || !ghost.inVillage || !mine.inVillage) return true;
    if (now - to.radiusAt >= RADIUS_MS) this.radius(to, interest, now);
    const dx = ghost.x - mine.x;
    const dz = ghost.z - mine.z;
    if (dx * dx + dz * dz > to.max2) return false;
    const sig = ghostSignature(ghost);
    to.sentAt ??= new WeakMap();
    const last = to.sentAt.get(from);
    if (
      dx * dx + dz * dz <= to.radius2 ||
      !last ||
      last.sig !== sig ||
      now - last.at >= interest.farEveryMs
    ) {
      to.sentAt.set(from, { at: now, sig });
      return true;
    }
    return false;
  }

  /**
   * The squared distances to `to`'s nearest-th and max-th peers in its place
   * (Infinity if fewer).
   */
  private radius(to: Conn, { nearest, max }: InterestOptions, now: number): void {
    to.radiusAt = now;
    const mine = to.ghost!;
    const group = this.users.get(to.mac!)?.group;
    const d: number[] = [];
    if (group) {
      for (const member of group.members) {
        if (member.mac === to.mac) continue;
        const peer = this.pdpFor(to, member.macNum, to.port)?.ghost;
        if (!peer || peer.stage !== mine.stage || !peer.inVillage) continue;
        const dx = peer.x - mine.x;
        const dz = peer.z - mine.z;
        d.push(dx * dx + dz * dz);
      }
    }
    to.radius2 = Infinity;
    to.max2 = Infinity;
    if (d.length <= nearest && (max === undefined || d.length <= max)) return;
    d.sort((a, b) => a - b);
    if (nearest > 0 && d.length > nearest) to.radius2 = d[nearest - 1]!;
    if (max !== undefined && max > 0 && d.length > max) to.max2 = d[max - 1]!;
  }

  // Sending.

  private queue(conn: Conn, ...parts: Uint8Array[]): void {
    if (conn.closed) return;
    if (conn.server !== undefined) {
      // A mirror: its own server tells it what goes on. Only PTP goes all the way.
      for (const part of parts) conn.link.send(part);
      return;
    }
    for (const part of parts) {
      const at = this.reserve(conn, part.length);
      conn.out!.set(part, at);
    }
    this.schedule(conn);
  }

  /** Makes room for n more bytes in conn's output; where they go. */
  private reserve(conn: Conn, n: number): number {
    const at = conn.outLen;
    if (!conn.out || at + n > conn.out.length) {
      const grown = new Uint8Array(Math.max(conn.outHint, 2 * (at + n)));
      if (conn.out) grown.set(conn.out.subarray(0, at));
      conn.out = grown;
    }
    conn.outLen = at + n;
    return at;
  }

  private schedule(conn: Conn): void {
    if (this.options.flushMs <= 0) {
      this.flush(conn);
      return;
    }
    this.pending.add(conn);
    const since = this.now() - conn.flushedAt;
    // Below 0: the clock was set back.
    if (since >= 0 && since < this.options.flushMs) {
      // One timer for all: whoever joins one that's set waits for that, never over flushMs.
      this.flushTimer ??= this.setTimer(() => this.flushAll(), this.options.flushMs - since);
      return;
    }
    // Quiet until now, so nothing is won by waiting. A read's datagrams still go together.
    if (!this.soon.size) queueMicrotask(() => this.flushSoon());
    this.soon.add(conn);
  }

  private flushSoon(): void {
    const soon = [...this.soon];
    this.soon.clear();
    for (const conn of soon) {
      this.pending.delete(conn);
      this.guard(conn, () => this.flush(conn)); // each its own: the rest still go
    }
  }

  /** Sends what waits for its batch (FLUSH_MS) now. */
  flushAll(): void {
    if (this.flushTimer !== undefined) this.clearTimer(this.flushTimer);
    this.flushTimer = undefined;
    for (const conn of this.pending) this.guard(conn, () => this.flush(conn));
    this.pending.clear();
    this.soon.clear();
  }

  private flush(conn: Conn): void {
    if (!conn.outLen || conn.closed) return;
    // The link may keep what it's given until it's written, so the next
    // output gets a buffer of its own, sized from this one.
    const message = conn.out!.subarray(0, conn.outLen);
    conn.outHint = Math.max(256, Math.min(1 << 16, conn.outLen + (conn.outLen >>> 1)));
    conn.out = undefined;
    conn.outLen = 0;
    conn.flushedAt = this.now();
    conn.counters.msgsOut++;
    conn.counters.bytesOut += message.length;
    this.totals.msgsOut++;
    this.totals.bytesOut += message.length;
    try {
      conn.link.send(message);
    } catch {
      this.drop(conn, "couldn't send");
    }
  }

  // Closing.

  /**
   * A control connection's end, with what it got to (a player who never
   * joins a group, or never opens a relay socket, can't be seen); a relay
   * socket's only when it ends before its init is through, or was a PTP
   * connection that failed (logPtp). Others (a PDP socket replaced, a PTP
   * connection closing) are everyday.
   */
  private logDrop(conn: Conn, reason: string): void {
    if (conn.kind === "ctl" && conn.mac) this.totals.logouts++;
    if (!this.options.log) return;
    if (conn.kind === "po") {
      if (conn.mode === "init")
        this.logStranger(
          conn.addr,
          `relay from ${conn.addr ?? "?"} (MAC ${conn.mac ?? conn.waitingFor ?? "?"}) dropped: ${reason}`,
        );
      else this.logPtp(conn, reason);
      return;
    }
    const seconds = Math.round((this.now() - conn.openedAt) / 1000);
    if (!conn.mac) {
      this.logStranger(
        conn.addr,
        `control from ${conn.addr ?? "?"} dropped before login after ${seconds} s: ${reason}`,
      );
      return;
    }
    this.logSession(conn, () => {
      // Not by a relay socket opened well after it was last heard: the player on their way back.
      const relays = this.relaysOf(conn.mac!).filter(
        (po) => po.openedAt < conn.heardAt + QUIET_LOG_MS && ownAddress(po, conn),
      );
      const quiet = this.now() - Math.max(conn.heardAt, ...relays.map((po) => po.heardAt));
      const cutOff =
        quiet >= QUIET_LOG_MS && !reason.startsWith("silent")
          ? ` (nothing heard for ${Math.round(quiet / 1000)} s)`
          : "";
      return (
        `logout ${who(conn)} after ${seconds} s: ${reason}${cutOff}; ` +
        `group ${this.whereabouts(conn)}, relay sockets ${conn.relaySockets}, ` +
        `hunter ${conn.hunter ? conn.hunter.slice(0, 8) : "not proven"}`
      );
    });
  }

  /**
   * A PTP connection that never got through, or broke. The game holds a party together over
   * these, so the end of one is what its players see as a communication error.
   */
  private logPtp(conn: Conn, reason: string): void {
    const failed = conn.mode === "connect";
    // Either end closing an open one is how they all end; "peer closed" is the other's end again.
    const broke =
      conn.mode === "ptp" && reason !== "closed by the player" && reason !== "peer closed";
    if (!failed && !broke) return;
    const login = this.loginOf(conn);
    const now = this.now();
    // Of a login's own address only: anyone else's would use up what its player has.
    const voice = this.voiceOf(conn);
    if (voice) {
      if (voice.ptpLoggedAt !== undefined && now - voice.ptpLoggedAt < PTP_LOG_MS) return;
      voice.ptpLoggedAt = now;
    }
    const other = this.users.get(conn.dmac!);
    const ends =
      `${login ? who(login) : `${conn.mac} (not logged in)`} port ${conn.port} to ` +
      `${other ? who(other) : `${conn.dmac} (not logged in)`} port ${conn.dport}`;
    const line = failed
      ? `ptp ${ends} failed after ${now - (conn.connectAt ?? now)} ms: ${reason}`
      : `ptp ${ends} broke: ${reason}`;
    if (voice) this.logSession(voice, () => line);
    else this.logStranger(conn.addr, line);
  }

  /** The group a login ends in; with none, how far it got, to tell why a player never joined one. */
  private whereabouts(conn: Conn): string {
    if (conn.group) return conn.group.text;
    const ago = (at: number) => `${Math.round((this.now() - at) / 1000)} s before`;
    const notes = [
      conn.left ? `left ${conn.left.group} ${ago(conn.left.at)}` : "never joined",
      conn.scans
        ? `${conn.scans} ${conn.scans === 1 ? "scan" : "scans, the last"} ${ago(conn.scanAt)}`
        : "no scan",
    ];
    if (conn.strayLeaves) notes.push(`left with no group ${conn.strayLeaves}x`);
    return `none (${notes.join("; ")})`;
  }

  private kick(conn: Conn, reason: string): void {
    this.flush(conn);
    this.drop(conn, reason);
    try {
      conn.link.close(reason);
    } catch {
      // Already gone.
    }
  }

  private drop(conn: Conn, reason: string): void {
    if (conn.closed) return;
    // First what can't throw, so a throw after (Hub.failed) leaves it gone.
    conn.closed = true;
    this.removeLogin(conn);
    if (conn.server !== undefined) this.forgetMirror(conn);
    else {
      this.removeOwn(conn);
      // Before what it leads to here, so the others work that out by themselves.
      if (conn.kind === "ctl" && conn.mac)
        this.tell({
          t: "logout",
          id: conn.id,
          ...(reason === "logged in again" && { replaced: true }),
        });
      else if (isToldOf(conn)) this.tell({ t: "gone", id: conn.id });
      this.logDrop(conn, reason);
    }
    this.pending.delete(conn);
    this.soon.delete(conn);
    if (conn.addrKey !== undefined && conn.server === undefined)
      decrement(this.perIp, conn.addrKey);
    if (conn.counted && conn.mac) decrement(this.perMac, macKeyAt(conn));
    if (conn.timer !== undefined) this.clearTimer(conn.timer);
    this.unhold(conn);
    if (conn.initTimer !== undefined) this.clearTimer(conn.initTimer);
    if (conn.waitingFor) {
      const sockets = this.waiting.get(conn.waitingFor);
      sockets?.delete(conn);
      if (sockets && !sockets.size) this.waiting.delete(conn.waitingFor);
    }
    if (conn.kind === "ctl") {
      const cutOff = conn.server !== undefined && !this.peers.has(conn.server);
      this.leave(conn);
      if (conn.mac && this.users.get(conn.mac) === conn) this.handBack(conn, cutOff);
      else if (conn.mac && !cutOff) this.leaveBehind(conn, reason === "logged in again");
      if (conn.mac) {
        this.reoffset(conn);
        this.settlePorts(conn.mac);
      }
      return;
    }
    this.forgetRival(conn);
    const key = `${conn.mac}:${conn.port}`;
    const ports = this.pdps.get(conn.macNum);
    const placed = ports?.get(conn.port) === conn || this.listeners.get(key) === conn;
    if (ports?.get(conn.port) === conn) {
      ports.delete(conn.port);
      if (!ports.size) this.pdps.delete(conn.macNum);
      this.reoffset(conn);
    }
    if (this.listeners.get(key) === conn) this.listeners.delete(key);
    if (this.connects.get(this.connectKey(conn)) === conn)
      this.connects.delete(this.connectKey(conn));
    if (placed) this.reseat(conn);
    // A stock postoffice closes a PTP connection's other end with it.
    const peer = conn.peer;
    if (peer && !peer.closed) {
      peer.peer = undefined;
      this.kick(peer, "peer closed");
    }
    if (placed) this.seatRivals(conn.mac!);
  }

  /**
   * A MAC's newest login ended: the MAC goes back to the newest one still open, if any, one
   * that's alive before one gone silent. Two PPSSPPs can share a MAC (every second window's
   * is 00:02:02:02:02:02, every third's 00:03:03:03:03:03), and without this the one still
   * playing would be let open no more relay sockets: a quest it departs on would never load.
   *
   * The ended login's relay sockets aren't the other player's. Those from its address go, and
   * later ones wait for its own login (Conn.strangers). With both at one address there's no
   * telling, so those opened since it logged in go once silent (Conn.unsure).
   */
  private handBack(ended: Conn, cutOff = false): void {
    const mac = ended.mac!;
    this.users.delete(mac);
    const left = this.newestLogin(mac);
    if (!left) return;
    this.users.set(mac, left);
    if (cutOff) return;
    this.logSession(
      left,
      () =>
        `shared MAC ${who(left)}: back to ${this.newer(left, ended) ? "another" : "an older"} login, ` +
        `from ${left.addr ?? "?"}`,
    );
    const apart = ended.addrKey !== undefined && ended.addrKey !== left.addrKey;
    // Own server replicates; if the ended login was ours, also block reopened sockets locally until it replies.
    if (apart && (left.server === undefined || ended.server === undefined))
      this.addStrangers(left, ended);
    for (const socket of this.relaysOf(mac)) {
      // One may have gone with another, as the other end of its PTP connection.
      if (socket.closed || socket.addrKey !== ended.addrKey) continue;
      if (apart) this.kick(socket, "its login ended");
      else if (socket.mode !== "ptp" && socket.openedAt >= ended.openedAt) socket.unsure = true;
    }
  }

  /**
   * An older login on a MAC ended: its relay sockets go with it. When it ended because it went
   * stale and was replaced by a newer login (`replaced`, STALE_LOGIN_MS), it's the same player back
   * from another carrier address — don't mark its address a stranger, and keep sockets opened since
   * the newer login. Otherwise its address becomes a stranger and all its relay sockets go.
   */
  private leaveBehind(ended: Conn, replaced = false): void {
    const mac = ended.mac!;
    const newest = this.users.get(mac);
    if (ended.addrKey === undefined || this.loginsAt(ended).length) return;
    if (replaced) {
      if (!newest) return;
      for (const po of this.relaysOf(mac))
        if (po.addrKey === ended.addrKey && po.stamp < newest.stamp)
          this.kick(po, "its login ended");
      return;
    }
    for (const other of this.logins.get(mac) ?? [])
      if (other.server === undefined || ended.server === undefined) this.addStrangers(other, ended);
    for (const po of this.relaysOf(mac))
      if (po.addrKey === ended.addrKey) this.kick(po, "its login ended");
  }

  /** Remembers a stranger address on `login`, capped at MAX_STRANGERS; whether it was newly added. */
  private rememberStranger(login: Conn, addrKey: string): boolean {
    if (addrKey === login.addrKey) return false;
    const set = (login.strangers ??= new Set());
    const fresh = !set.has(addrKey);
    set.delete(addrKey);
    set.add(addrKey);
    while (set.size > MAX_STRANGERS) set.delete(set.values().next().value!);
    return fresh;
  }

  /** Records an ended login's address (and strangers) on a login and, if local, sends only the new ones. */
  private addStrangers(login: Conn, ended: Conn): void {
    if (ended.addrKey === undefined || ended.addrKey === login.addrKey) return;
    const added: string[] = [];
    for (const addrKey of [...(ended.strangers ?? []), ended.addrKey])
      if (this.rememberStranger(login, addrKey)) added.push(addrKey);
    if (login.server === undefined && added.length)
      this.tell({
        t: "strangers",
        id: login.id,
        strangers: added,
        offset: login.offset,
      });
  }

  /**
   * The newest login open on a MAC that isn't stale, or of only stale ones the last heard. Linked
   * to other servers simply the newest, as every server has to say the same.
   */
  private newestLogin(mac: string): Conn | undefined {
    let best: Conn | undefined;
    const logins = this.logins.get(mac) ?? [];
    if (this.options.peers) {
      for (const conn of logins) if (!best || this.newer(conn, best)) best = conn;
      return best;
    }
    // In the order they came.
    for (const conn of logins) {
      if (conn.server !== undefined) continue;
      if (!best || !this.stale(conn) || (this.stale(best) && conn.heardAt >= best.heardAt))
        best = conn;
    }
    return best;
  }

  // Handing over to another process (handover.ts).

  /**
   * Everything this hub knows, and each connection's link in the order of the state's
   * `conns`. From then on this hub knows none of them: they're the next process's.
   */
  handOver(): { state: HubState; links: Link[] } {
    this.flushAll(); // output isn't part of the state
    // Nor is what other servers were asked to measure: who waits for it goes without.
    for (const key of [...this.measuring.keys()]) this.measured(key);
    const conns = [...this.conns.values()];
    const mirrors = [...this.mirrors];
    const at = new Map([...conns, ...mirrors].map((conn, k) => [conn, k]));
    const places = (some: Iterable<Conn>) =>
      [...some].map((conn) => at.get(conn)).filter((k) => k !== undefined);
    const copy = (conn: Conn): ConnState => {
      if (conn.timer !== undefined) this.clearTimer(conn.timer);
      if (conn.initTimer !== undefined) this.clearTimer(conn.initTimer);
      const { peer, pactSocket, ...plain } = conn;
      for (const field of OWN) delete (plain as Partial<Conn>)[field];
      const pact = pactSocket && at.get(pactSocket.conn);
      return {
        ...plain,
        peer: peer && at.get(peer),
        pactSocket: pact === undefined ? undefined : { conn: pact, port: pactSocket!.port },
      };
    };
    const state: HubState = {
      conns: conns.map(copy),
      mirrors: mirrors.map(copy),
      peers: [...this.peers.keys()],
      hunters: this.hunters,
      vouches: this.vouches,
      nameTold: this.nameTold,
      rates: this.rates,
      nextId: this.nextId,
      nextStream: this.nextStream,
      groups: [...this.groups.values()].map((g) => ({ ...g, members: places(g.members) })),
      users: [...this.users].flatMap(([mac, conn]) =>
        at.has(conn) ? [[mac, at.get(conn)!] as [string, number]] : [],
      ),
      offsets: new Map([...this.offsets].map(([mac, offsets]) => [mac, offsets.at(-1)!])),
      held: places(this.held),
      connects: places(this.connects.values()),
      nextIp: this.nextIp,
      welcomed: this.welcomed,
      totals: { ...this.totals },
      loginsOf: this.loginsOf,
      relayHelped: this.relayHelped,
    };
    this.conns.clear();
    this.mirrors.clear();
    this.ownById.clear();
    this.byMac.clear();
    this.peers.clear();
    return { state, links: conns.map((conn) => conn.link) };
  }

  /**
   * Goes on from another process's hub: its state, and a link for each of its `conns`. This
   * hub is new, with nothing on it. One whose socket didn't make it is then `closed`, as ever.
   */
  takeOver(state: HubState, links: Link[]): void {
    for (const id of state.peers ?? []) this.peers.set(id, newPeer(id));
    const states = [...state.conns, ...(state.mirrors ?? [])];
    const conns = states.map(({ peer: _peer, pactSocket: _pactSocket, ...plain }, k) =>
      Object.assign(new Conn(plain.kind, links[k] ?? this.farLink(plain)), plain),
    );
    for (const conn of conns) {
      conn.cameFrom(conn.addr);
      // An older release's are the addresses themselves.
      if (conn.strangers) conn.strangers = new Set([...conn.strangers].map(addressKey));
    }
    this.nextId = state.nextId ?? 1;
    this.nextStream = state.nextStream ?? 1;
    for (const [id, hunter] of state.hunters ?? []) this.hunters.set(id, hunter);
    states.forEach(({ peer, pactSocket }, k) => {
      const conn = conns[k]!;
      if (peer !== undefined) conn.peer = conns[peer];
      if (pactSocket) conn.pactSocket = { conn: conns[pactSocket.conn]!, port: pactSocket.port };
      // One from before the servers were linked has neither.
      conn.id ||= this.nextId++;
      conn.stamp ||= conn.openedAt;
      this.lastStamp = Math.max(this.lastStamp, conn.stamp);
      if (conn.server !== undefined) {
        this.keepMirror(conn);
        return;
      }
      this.addOwn(conn);
      if (conn.addrKey !== undefined) increment(this.perIp, conn.addrKey);
      if (conn.counted && conn.mac) increment(this.perMac, macKeyAt(conn));
      if (conn.waitingFor) this.awaitLogin(conn);
      if (conn.mode === "pdp") this.portsOf(conn.macNum).set(conn.port, conn);
      if (conn.mode === "listen") this.listeners.set(`${conn.mac}:${conn.port}`, conn);
      if (conn.mode === "rival") {
        const rivals = this.rivals.get(conn.mac!) ?? new Set();
        this.rivals.set(conn.mac!, rivals.add(conn));
      }
    });
    for (const { members, ...rest } of state.groups) {
      const group: Group = { ...rest, members: new Set(members.map((k) => conns[k]!)) };
      this.groups.set(group.key, group);
      for (const member of group.members) {
        if (group.hall >= 0) increment(this.hallHunters, group.game);
        member.group = group;
        member.groupAt ||= this.now(); // an older release's state doesn't say
      }
    }
    for (const [mac, k] of state.users) this.users.set(mac, conns[k]!);
    // In the order they logged in.
    for (const conn of [...conns].sort((a, b) => a.stamp - b.stamp))
      if (conn.kind === "ctl" && conn.mac) this.addLogin(conn);
    // Now that logins are indexed, place mirrors using the same stays() rule as live traffic.
    for (const conn of [...this.mirrors]) this.place(conn);
    states.forEach((old, k) => {
      const conn = conns[k]!;
      if ("offsetHere" in old || conn.kind !== "ctl") return;
      // An older release's: what it had read settles a tie, if no more.
      if (conn.mac && this.users.get(conn.mac) === conn)
        conn.offset ??= state.offsets.get(conn.macNum);
      conn.offsetHere = conn.offset !== undefined;
    });
    for (const ports of this.pdps.values()) this.reoffset([...ports.values()][0]!);
    for (const [mac, times] of state.loginsOf ?? []) this.loginsOf.set(mac, times);
    for (const [mac, at] of state.relayHelped ?? []) this.relayHelped.set(mac, at);
    // Optional too: an older release's state has none of these.
    for (const [mac, vouch] of state.vouches ?? []) this.vouches.set(mac, vouch);
    for (const [mac, at] of state.nameTold ?? []) this.nameTold.set(mac, at);
    for (const [addrKey, rates] of state.rates ?? []) this.rates.set(addrKey, rates);
    for (const k of state.held) {
      this.held.add(conns[k]!);
      const { addrKey } = conns[k]!;
      if (addrKey !== undefined) increment(this.heldPerIp, addrKey);
    }
    for (const k of state.connects) this.connects.set(this.connectKey(conns[k]!), conns[k]!);
    this.nextIp = state.nextIp;
    for (const [mac, when] of state.welcomed) this.welcomed.set(mac, when);
    Object.assign(this.totals, state.totals);
    // The timers again, for what's left of each.
    const now = this.now();
    for (const conn of conns) {
      if (conn.kind !== "po" || conn.server !== undefined) continue;
      if (conn.mode === "init" && !this.held.has(conn))
        this.awaitInit(conn, Math.max(0, conn.openedAt + INIT_LIMIT_MS - now));
      else if (conn.mode === "connect") {
        if (this.connects.get(this.connectKey(conn)) === conn)
          this.awaitAccept(conn, conn.connectAt! + PTP_CONNECT_LIMIT_MS - now);
        else this.awaitListener(conn);
      }
    }
    // A release before handBack forgot a player whose MAC another had shared: logged in again
    // here, and the relay sockets that waited let in. Last, as those start timers of their own.
    for (const { kind, mac } of conns) {
      if (kind !== "ctl" || !mac || this.users.has(mac)) continue;
      const login = this.newestLogin(mac);
      if (!login) continue;
      this.users.set(mac, login);
      this.letIn(mac);
    }
  }

  // Linked servers (peers.ts).

  private get isHome(): boolean {
    return (this.options.peers?.self ?? HOME) === HOME;
  }

  /** Says something to every other server. */
  private tell(message: PeerMessage): void {
    if (!this.peers.size) return;
    const frame = encodeFrame({ type: CONTROL, message });
    for (const id of this.peers.keys()) this.options.peers!.send(id, frame);
  }

  private tellOne(server: number, message: PeerMessage): void {
    this.options.peers?.send(server, encodeFrame({ type: CONTROL, message }));
  }

  /** A datagram from one of our sockets, for another server to route to its own players. */
  private pass(server: number, from: Conn, dmac: number, dport: number, payload: Uint8Array): void {
    const frame = { type: DATAGRAM, from: from.id, dmac, dport, payload } as const;
    this.options.peers!.send(server, encodeFrame(frame));
  }

  /** What a player sent the beacon, to the home server, whose answers come back as DELIVER. */
  private forward(conn: Conn, dport: number, payload: Uint8Array): void {
    if (!this.peers.has(HOME)) return;
    const login = this.voiceOf(conn) ?? conn;
    const second = Math.floor(this.now() / 1000);
    if (login.forwardsSecond !== second) {
      login.forwardsSecond = second;
      login.forwards = 0;
    }
    if (login.forwards!++ < FORWARDS_PER_SECOND)
      this.pass(HOME, conn, BEACON_NUMBER, dport, payload);
  }

  private loginOfConn(conn: Conn) {
    const { id, name, product, ip, addr, stamp, hallName } = conn;
    const hunter = conn.hunter ? this.hunterOf(conn.hunter) : undefined;
    const strangers = conn.strangers?.size ? [...conn.strangers] : undefined;
    const offsetHere = conn.offsetHere || undefined;
    return {
      ...{ id, mac: conn.mac!, name: name!, product: product!, ip, addr, stamp },
      ...{ hunter, hallName, strangers, offsetHere },
    };
  }

  private socketOfConn(conn: Conn) {
    const { id, port, addr, stamp, version, identity } = conn;
    const kind: "pdp" | "listen" | "rival" =
      conn.mode === "listen" ? "listen" : conn.mode === "rival" ? "rival" : "pdp";
    // Its player's port offset as known so far, if from sockets of this address: it settles a tie.
    const login = this.voiceOf(conn);
    const offset = login?.offsetHere ? login.offset : undefined;
    const since = conn.since && conn.since !== stamp ? conn.since : undefined;
    return {
      id,
      kind,
      mac: conn.mac!,
      port,
      addr,
      stamp,
      since,
      version,
      identity,
      offset,
    } as const;
  }

  /** There's a session with a server: it's told of everyone here. */
  peerUp(id: number): void {
    this.peerDown(id);
    this.peers.set(id, newPeer(id));
    const say = (message: PeerMessage) => this.tellOne(id, message);
    const logins = [...this.conns.values()].filter((c) => c.kind === "ctl" && c.mac);
    for (const conn of logins) {
      say({ t: "login", ...this.loginOfConn(conn) });
      if (conn.offset !== undefined)
        say({
          t: "offset",
          mac: conn.mac!,
          id: conn.id,
          offset: conn.offset,
          here: conn.offsetHere || undefined,
        });
      if (conn.group) say({ t: "join", id: conn.id, group: conn.group.text, already: true });
      const { hallState: state, hallTaker: taker } = conn;
      if (!conn.group || !state || !taker) continue;
      // For how long, too: a party long in its quest isn't one just leaving for it (heldUp).
      const ago = (at?: number) => (at === undefined ? undefined : this.now() - at);
      const [ref, outFor] = [this.loginRef(conn), ago(conn.outAt)];
      say({ t: "hall", ...ref, state, taker, outFor, quest: conn.quest });
      if (conn.huntingAt !== undefined) say({ t: "hunting", ...ref, for: ago(conn.huntingAt) });
    }
    for (const conn of this.conns.values())
      if (isToldOf(conn)) say({ t: "socket", ...this.socketOfConn(conn) });
  }

  /** The session with a server is over: its players are gone, to everyone here. */
  peerDown(id: number): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    // First, so nothing that follows is said to it.
    this.peers.delete(id);
    // Nor will it answer what it was asked.
    for (const key of [...this.measuring.keys()]) if (key.startsWith(`${id}/`)) this.measured(key);
    const mirrors = [...peer.streams.values(), ...peer.conns.values()];
    for (const conn of mirrors) this.guard(undefined, () => this.drop(conn, "server unlinked"));
  }

  /** A frame from another server (peer-wire.ts). */
  peerFrame(id: number, bytes: Uint8Array): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    const frame = decodeFrame(bytes);
    switch (frame.type) {
      case CONTROL:
        return this.peerMessage(peer, frame.message);
      case PTP: {
        const far = peer.streams.get(streamKey(frame.stream, !frame.ours));
        const near = far?.peer;
        if (near?.mode === "ptp") this.queue(near, frame.data);
        return;
      }
      case DATAGRAM: {
        const from = peer.conns.get(frame.from);
        if (from?.mode === "pdp" || from?.mode === "rival")
          this.passed(from, frame.dmac, frame.dport, frame.payload);
        return;
      }
      case DELIVER: {
        const to = this.own(frame.to, "po");
        if (to?.mode === "pdp" || to?.mode === "rival")
          this.datagram(frame.mac, frame.port, to, frame.payload);
      }
    }
  }

  /** A datagram another server's player sent, to those of ours it's for. */
  private passed(from: Conn, dmac: number, dport: number, payload: Uint8Array): void {
    if (dmac === BEACON_NUMBER)
      return this.isHome && (from.mode === "pdp" || isLinkAsk(payload))
        ? this.toBeacon(from, dport, payload)
        : undefined;
    if (from.mode !== "pdp") return;
    const kind = ghostKind(payload);
    const ghost = kind === V1 || kind === STATE ? readGhost(payload) : undefined;
    if (kind !== OPAQUE) this.heard(from, payload, kind, ghost);
    if (dmac === BROADCAST_NUMBER) return this.fanOut(from, dport, payload, kind, ghost);
    const target = this.peerPdp(from, dmac, dport, payload);
    if (target && target.server === undefined && this.together(from, target))
      this.route(from, target, payload, kind, ghost);
  }

  private peerMessage(peer: Peer, message: PeerMessage): void {
    switch (message.t) {
      case "login": {
        const { mac, name, product, ip, addr, stamp, hunter, hallName, strangers, offsetHere } =
          message;
        const conn = this.mirror(peer, "ctl", { id: message.id, mac, addr, stamp });
        Object.assign(conn, { name, product, ip, hallName });
        for (const s of strangers ?? []) this.rememberStranger(conn, addressKey(s));
        if (offsetHere) conn.offsetHere = true;
        if (hunter) this.isHome ? this.takeProof(conn, hunter) : this.proven(conn, hunter);
        const login = this.users.get(mac);
        if (!login || this.newer(conn, login)) this.users.set(mac, conn);
        this.addLogin(conn);
        this.displace(conn);
        this.reoffset(conn);
        this.letIn(mac);
        this.settlePorts(mac);
        return;
      }
      case "strangers": {
        const conn = peer.conns.get(message.id);
        if (conn?.kind !== "ctl" || !conn.mac) return;
        const added = new Set<string>();
        for (const s of message.strangers) {
          const key = addressKey(s);
          this.rememberStranger(conn, key);
          added.add(key);
        }
        conn.offset = message.offset;
        // Evict any local socket from these addresses that was let in before this message arrived.
        for (const po of this.relaysOf(conn.mac))
          if (po.addrKey !== undefined && added.has(po.addrKey) && !this.loginOf(po))
            this.kick(po, "its login ended");
        this.reoffset(conn);
        return;
      }
      case "socket": {
        const { mac, addr, stamp, since, port, version, identity, offset } = message;
        const conn = this.mirror(peer, "po", { id: message.id, mac, addr, stamp });
        Object.assign(conn, { mode: message.kind, port, since: since ?? stamp, version, identity });
        if (identity) conn.identityGen = 1;
        Object.assign(conn, { offset, offsetHere: offset !== undefined });
        // Of a player whose login is here: its address was looked up twice, with two answers.
        const login = this.loginOf(conn);
        if (login?.server === undefined && login) {
          login.noRelay = false;
          login.relaySockets++;
        }
        this.noteRelay(conn);
        this.place(conn);
        return;
      }
      case "logout": {
        const conn = peer.conns.get(message.id);
        if (conn) this.drop(conn, message.replaced ? "logged in again" : "gone");
        return;
      }
      case "gone": {
        const conn = peer.conns.get(message.id);
        if (conn) this.drop(conn, "gone");
        return;
      }
      case "join": {
        const conn = peer.conns.get(message.id);
        if (conn?.kind === "ctl" && !conn.group) this.join(conn, message.group, message.already);
        return;
      }
      case "leave": {
        const conn = peer.conns.get(message.id);
        if (conn) this.leave(conn);
        return;
      }
      case "offset": {
        const { mac, offset, id, here } = message;
        if (offset === undefined) return;
        const login =
          id !== undefined
            ? peer.conns.get(id)
            : (() => {
                const there = [...(this.logins.get(mac) ?? [])].filter((l) => l.server === peer.id);
                return there.length === 1 ? there[0] : undefined;
              })();
        if (login?.kind !== "ctl" || login.mac !== mac) return;
        login.offset = offset;
        if (here) login.offsetHere = true;
        this.useOffsets(mac, macNumber(macBytes(mac)));
        return;
      }
      case "ghost": {
        const conn = peer.conns.get(message.id);
        if (!conn) return;
        conn.version = message.version;
        if (message.identity) this.identify(conn, message.identity);
        return;
      }
      case "hall": {
        const conn = this.loginAt(message);
        const { name, state, taker, outFor, quest } = message;
        if (conn && name) this.inHall(conn, { name });
        if (conn?.group && state !== undefined && taker) this.inHall(conn, { state, taker });
        // After the state, which may be the one that forgets the last quest.
        if (conn?.group && quest) {
          // The ID alone, from its server, may come after the name the home gave it.
          const name = quest.name ?? (conn.quest?.id === quest.id ? conn.quest.name : undefined);
          conn.quest = { id: quest.id, name: name ?? this.options.events?.nameOf(quest.id) };
          if (!name && conn.quest.name)
            this.tell({ t: "hall", ...this.loginRef(conn), quest: conn.quest });
          this.staleRoster(conn);
        }
        if (!conn?.group || state === undefined || !taker) return;
        if (outFor !== undefined) {
          conn.outAt = this.now() - outFor;
          this.staleRoster(conn);
        }
        return;
      }
      case "hunting": {
        const conn = this.loginAt(message);
        if (conn?.hallState === OUT) conn.huntingAt ??= this.now() - (message.for ?? 0);
        return;
      }
      case "told": {
        const conn = this.loginAt(message);
        if (conn) conn.told = { ms: message.ms, at: this.now() };
        return;
      }
      case "measure": {
        const { mac } = message;
        const conn = this.users.get(mac);
        const answer = (figures?: PingFigures) =>
          this.tellOne(peer.id, { t: "measured", mac, figures });
        if (!conn || !this.options.measure) return answer();
        this.options.measure(this.linksOf(conn)).then(answer, (error) => {
          this.failed(error, undefined, "measure");
          answer();
        });
        return;
      }
      case "measured":
        return this.measured(`${peer.id}/${message.mac}`, message.figures);
      case "hunter": {
        // The home server knows: it said so, and may have thought again since.
        const conn = peer.conns.get(message.id);
        if (conn && !this.isHome) this.proven(conn, message.hunter);
        return;
      }
      case "proven": {
        const conn = this.own(message.id, "ctl");
        if (!conn || peer.id !== HOME) return;
        this.proven(conn, message.hunter);
        this.tell({ t: "hunter", id: conn.id, hunter: message.hunter });
        return;
      }
      case "chat": {
        const conn = peer.conns.get(message.id);
        if (conn) this.chat(conn, message.text);
        return;
      }
      case "say": {
        const conn = this.own(message.id, "ctl");
        if (conn) this.say(conn, message.text);
        return;
      }
      case "connect":
        return this.connected(peer, message);
      case "accepted": {
        const far = peer.streams.get(streamKey(message.stream, true));
        const conn = far?.peer;
        if (!far || conn?.mode !== "connect") return;
        if (conn.timer !== undefined) this.clearTimer(conn.timer);
        this.connects.delete(this.connectKey(conn));
        conn.mode = "ptp";
        far.port = message.port;
        this.queue(conn, this.ptpConnectFor(far, conn));
        if (conn.inbuf.length) this.queue(far, conn.inbuf);
        conn.inbuf = EMPTY;
        return;
      }
      case "close": {
        const far = peer.streams.get(streamKey(message.stream, !message.ours));
        const conn = far?.peer;
        if (!far) return;
        if (conn?.mode !== "connect") return this.drop(far, "closed");
        // No listener there after all: wait for one, as for one that was never there.
        conn.peer = undefined;
        far.peer = undefined;
        this.drop(far, "closed");
        this.connects.delete(this.connectKey(conn));
        if (conn.timer !== undefined) this.clearTimer(conn.timer);
        this.awaitListener(conn);
        return;
      }
    }
  }

  /** A hunter an edge says its login proved to be, before this session: from this server's own word, if it still stands. */
  private takeProof(conn: Conn, { id }: PeerHunter): void {
    // Unlinked while the two had lost each other.
    if (this.options.linker?.accountOf(id) === undefined) return this.prove(conn, undefined);
    conn.hunter = id;
    this.vouch(conn);
  }

  /** A PTP connect to a listener on another server: that server is told, and `far` is its end of it. */
  private connectFar(conn: Conn, server: number, to: string | undefined): void {
    const peer = this.peers.get(server)!;
    const stream = this.nextStream++;
    const far = this.farEnd(peer, { id: stream, ours: true }, conn.dmac!, conn.dport);
    far.cameFrom(to);
    far.mode = "ptp";
    far.peer = conn;
    conn.peer = far;
    const { mac, port, dmac, dport, addr } = conn;
    this.tellOne(server, {
      ...{ t: "connect", stream, mac: mac!, port, dmac: dmac!, dport, addr },
    });
  }

  /** A connect from another server's player, to a listener here. */
  private connected(peer: Peer, message: PeerMessage & { t: "connect" }): void {
    const { stream, mac, port, dmac, dport, addr } = message;
    const to = macNumber(macBytes(dmac));
    const player = new Conn("po", this.farLink({}));
    player.cameFrom(addr);
    putMac(player, mac); // only to look with: it's none of the connections (byMac)
    Object.assign(player, { port, dmac, dport, dmacNum: to });
    const listener = this.listenerFor(player);
    const before = this.connects.get(this.connectKey(player));
    if (
      !listener ||
      listener.server !== undefined ||
      !this.together(player, listener) ||
      (before && this.keeps(before, player))
    )
      return this.tellOne(peer.id, { t: "close", stream, ours: false });
    const far = this.farEnd(peer, { id: stream, ours: false }, mac, port);
    Object.assign(far, { mode: "connect", dmac, dport, dmacNum: to });
    far.cameFrom(addr);
    this.replace(this.connects, this.connectKey(far), far);
    this.queue(listener, this.ptpConnectFor(far, listener));
  }

  private farEnd(peer: Peer, stream: { id: number; ours: boolean }, mac: string, port: number) {
    const conn = new Conn("po", this.farLink({ server: peer.id, stream }));
    Object.assign(conn, { server: peer.id, stream, port });
    this.setMac(conn, mac);
    this.keepMirror(conn);
    return conn;
  }

  /** A login or relay socket of another server's. */
  private mirror(
    peer: Peer,
    kind: "ctl" | "po",
    { id, mac, addr, stamp }: { id: number; mac: string; addr?: string; stamp: number },
  ): Conn {
    const conn = new Conn(kind, this.farLink({}));
    Object.assign(conn, { server: peer.id, id, stamp });
    conn.cameFrom(addr);
    conn.openedAt = conn.heardAt = this.now();
    this.setMac(conn, mac);
    this.lastStamp = Math.max(this.lastStamp, stamp);
    this.keepMirror(conn);
    return conn;
  }

  /** A mirror's link: to nowhere, but for a PTP connection's far end. */
  private farLink({ server, stream }: { server?: number; stream?: Conn["stream"] }): Link {
    if (server === undefined || !stream) return { send() {}, close() {} };
    const { id, ours } = stream;
    return {
      send: (data) =>
        this.options.peers?.send(server, encodeFrame({ type: PTP, stream: id, ours, data })),
      close: () => this.tellOne(server, { t: "close", stream: id, ours }),
    };
  }

  private keepMirror(conn: Conn): void {
    this.mirrors.add(conn);
    this.indexMac(conn);
    const peer = this.peers.get(conn.server!)!;
    if (conn.stream) peer.streams.set(streamKey(conn.stream.id, conn.stream.ours), conn);
    else peer.conns.set(conn.id, conn);
  }

  private forgetMirror(conn: Conn): void {
    this.mirrors.delete(conn);
    this.unindexMac(conn);
    const peer = this.peers.get(conn.server!);
    if (conn.stream) peer?.streams.delete(streamKey(conn.stream.id, conn.stream.ours));
    else peer?.conns.delete(conn.id);
  }

  /**
   * Whether `old` keeps a port from `conn` when two servers both have a socket on it. Compares a
   * single-socket lexicographic key on replicated state `(live, proven, -since, -addrKey, newer)`
   * (with `connIsNew` treating a brand-new same-address socket as inheriting `old.since`), so any
   * number of servers always agree on one winner with no cycles.
   */
  private stays(old: Conn, conn: Conn, connIsNew = false): boolean {
    if (old === conn) return true;
    if (old.addrKey === undefined || conn.addrKey === undefined)
      return !connIsNew && this.newer(old, conn);
    if (connIsNew && old.addrKey === conn.addrKey) return false;
    const loginsA = this.loginsAt(old);
    const loginsB = this.loginsAt(conn);
    const liveA = loginsA.length > 0;
    const liveB = loginsB.length > 0;
    if (liveA !== liveB) return liveA;
    if (!liveA) return !connIsNew && this.newer(old, conn);
    const provenA = loginsA.some((l) => l.hunter !== undefined);
    const provenB = loginsB.some((l) => l.hunter !== undefined);
    if (provenA !== provenB) return provenA;
    const sinceA = old.since || old.stamp;
    const sinceB = connIsNew ? this.lastStamp + 1 : conn.since || conn.stamp;
    if (sinceA !== sinceB) return sinceA < sinceB;
    if (old.addrKey !== conn.addrKey) return old.addrKey < conn.addrKey;
    return !connIsNew && this.newer(old, conn);
  }

  /** Re-checks a MAC's ports against other servers' sockets and local rivals after login/proof changes. */
  private settlePorts(mac: string): void {
    for (const c of [...this.withMac(mac)])
      if (c.server !== undefined && c.kind === "po" && !c.stream) this.place(c);
    this.seatRivals(mac);
  }

  /**
   * Another server's relay socket where the relay looks for it, in place of one that doesn't keep
   * the port from it (stays). Every server picks the same socket: the proven one, or of two with
   * equal claim, the earlier `since` (with same-address replacements inheriting `since`).
   *
   * Trade-off: while a link reconnects or proofs cross in flight, two servers can briefly see
   * different login/proof views and each unseat its own socket; reopening immediately takes the
   * port, whereas demoting to rival here would ping-pong during a partial partition.
   */
  private place(conn: Conn): void {
    const at = conn.mode === "pdp" ? this.portsOf(conn.macNum) : undefined;
    const key = `${conn.mac}:${conn.port}`;
    const old = at
      ? at.get(conn.port)
      : conn.mode === "listen"
        ? this.listeners.get(key)
        : undefined;
    if ((!at && conn.mode !== "listen") || (old && this.stays(old, conn))) return;
    if (at) at.set(conn.port, conn);
    else this.listeners.set(key, conn);
    if (at) this.reoffset(conn);
    if (old && old !== conn) this.unseat(old);
  }

  /**
   * As a relay socket goes, the best of the other servers' that it kept off its port, if any: its server
   * may never have heard of this one (the two had lost each other), so it's still in use.
   */
  private reseat(gone: Conn): void {
    let left: Conn | undefined;
    for (const c of this.withMac(gone.mac!)) {
      if (c.server === undefined || c.kind !== "po" || c.stream) continue;
      if (c.mode !== gone.mode || c.port !== gone.port) continue;
      if (!left || !this.stays(left, c)) left = c;
    }
    if (left) this.place(left);
  }

  /** A login as every server knows it, and its MAC, as a restarted server's numbers start again. */
  private loginRef(conn: Conn) {
    return { on: conn.server ?? this.options.peers?.self ?? HOME, id: conn.id, mac: conn.mac! };
  }

  /** ... and the login: not simply its MAC's, which may be a newer one on the way elsewhere. */
  private loginAt(ref: { on: number; id: number; mac: string }): Conn | undefined {
    const conn =
      ref.on === this.options.peers?.self
        ? this.own(ref.id, "ctl")
        : this.peers.get(ref.on)?.conns.get(ref.id);
    return conn?.kind === "ctl" && conn.mac === ref.mac ? conn : undefined;
  }

  /** One of this server's own connections, by its number. */
  private own(id: number, kind: "ctl" | "po"): Conn | undefined {
    const conn = this.ownById.get(id);
    return conn?.kind === kind ? conn : undefined;
  }

  // Measuring.

  /** Who's where, for the public status page: counts only, no names or addresses. `own`: on this server alone. */
  counts(own = false): Counts {
    const both = this.countsBoth();
    return own ? both.own : both.all;
  }

  /** `counts()` and `counts(true)`, in one walk. */
  countsBoth(): { all: Counts; own: Counts } {
    const all: Counts = { hunters: 0, village: 0, halls: [], training: 0 };
    const own: Counts = { hunters: 0, village: 0, halls: [], training: 0 };
    const ours = (some: Iterable<Conn>) => {
      let n = 0;
      for (const conn of some) if (conn.server === undefined) n++;
      return n;
    };
    all.hunters = this.users.size;
    own.hunters = ours(this.users.values());
    const halls = new Map<number, { all: number; own: number }>();
    for (const { text, hall, members } of this.groups.values()) {
      const here = { all: members.size, own: ours(members) };
      if (text === LINK_GROUP) {
        all.village += here.all;
        own.village += here.own;
      } else if (hall >= 0) {
        // One of each game's.
        const before = halls.get(hall);
        halls.set(hall, {
          all: here.all + (before?.all ?? 0),
          own: here.own + (before?.own ?? 0),
        });
      } else if (isTraining(text)) {
        all.training += here.all;
        own.training += here.own;
      }
    }
    for (const [hall, hunters] of [...halls].sort(([a], [b]) => a - b)) {
      all.halls.push({ hall: hall + 1, hunters: hunters.all });
      own.halls.push({ hall: hall + 1, hunters: hunters.own });
    }
    return { all, own };
  }

  /** Linked hunters proven this session, and the name of the group each is in (live.ts). */
  linkedOnline(): { hunter: string; group?: string }[] {
    const out: { hunter: string; group?: string }[] = [];
    for (const conn of this.users.values()) {
      if (!conn.hunter) continue;
      out.push({ hunter: conn.hunter, group: groupName(conn) });
    }
    return out;
  }

  /**
   * These linked hunters' logins, the name of the group each is in, and its
   * connections: the control one and its player's PDP relay sockets
   * (ping.ts). A hunter on two logins is listed twice. `far`: it plays
   * over another server, the one with its newest relay socket, or its login
   * while it has none. The two can be on different servers, the address having been looked
   * up twice with two answers, and a server it moved from may have some left.
   */
  linkedLinks(hunters: ReadonlySet<string>) {
    const out: { hunter: string; group?: string; links: Link[]; far?: FarPlayer }[] = [];
    for (const conn of this.users.values()) {
      if (!conn.hunter || !hunters.has(conn.hunter)) continue;
      let over: Conn | undefined;
      for (const socket of this.pdps.get(conn.macNum)?.values() ?? [])
        if (!over || this.newer(socket, over)) over = socket;
      const { server } = over ?? conn;
      const { hunter } = conn;
      out.push({
        ...{ hunter, group: groupName(conn), links: this.linksOf(conn) },
        ...(server === undefined ? {} : { far: { server, mac: conn.mac! } }),
      });
    }
    return out;
  }

  /**
   * What another server measures of a player; undefined if it can't, or says nothing in
   * MEASURE_MS (one that hands over to its next release meanwhile doesn't). Asked again
   * meanwhile, both have the first's answer and its deadline.
   */
  async measureFar({ server, mac }: FarPlayer): Promise<PingFigures | undefined> {
    if (!this.options.peers?.measures(server)) return undefined;
    return new Promise((resolve) => {
      const key = `${server}/${mac}`;
      const waiting = this.measuring.get(key);
      // Asked already: the one answer is for both.
      if (waiting) return void waiting.push(resolve);
      const timer = this.setTimer(() => this.measured(key), MEASURE_MS);
      this.measuring.set(key, [() => this.clearTimer(timer), resolve]);
      this.tellOne(server, { t: "measure", mac });
    });
  }

  private measured(key: string, figures?: PingFigures): void {
    const waiting = this.measuring.get(key);
    this.measuring.delete(key);
    for (const done of waiting ?? []) done(figures);
  }

  /** Everyone logged in on this server. */
  private ownUsers(): [mac: string, conn: Conn][] {
    return [...this.users].filter(([, conn]) => conn.server === undefined);
  }

  /** Everyone logged in here, for the day's totals (days.ts). */
  online(): Online[] {
    return this.ownUsers().map(([mac, conn]) => ({
      mac,
      name: fieldText(conn.name!, 0, NICKNAME_LEN),
      relay: this.hasRelay(conn),
      noRelay: conn.noRelay,
    }));
  }

  /** Everyone logged in and their connections, as linkedLinks: for latency.ts. */
  playerLinks(): { mac: string; name: string; links: Link[] }[] {
    return this.ownUsers().map(([mac, conn]) => ({
      mac,
      name: fieldText(conn.name!, 0, NICKNAME_LEN),
      links: this.linksOf(conn),
    }));
  }

  /** A login's connection and its player's PDP relay sockets. */
  private linksOf(conn: Conn): Link[] {
    return [conn.link, ...[...(this.pdps.get(conn.macNum)?.values() ?? [])].map((r) => r.link)];
  }

  /**
   * Each linked hunter logged in, the group it's in (its name, e.g. POKKE or
   * MHP2Q003, and its key: groups are per game, so two games' MHP2Q003 are
   * two groups), and how many other players are in that group, linked or not
   * (its own other logins aside), for the leaderboards (stats.ts). A hunter
   * on two logins is listed twice.
   */
  linkedPresence(): Presence[] {
    const out: Presence[] = [];
    for (const conn of this.users.values()) {
      if (!conn.hunter) continue;
      let others = 0;
      for (const m of conn.group?.members ?? []) if (m.hunter !== conn.hunter) others++;
      out.push({ hunter: conn.hunter, group: conn.group?.text, groupKey: conn.group?.key, others });
    }
    return out;
  }

  /**
   * A hunter was unlinked, or replaced by a relink (link.ts's `replaced`):
   * no connection is that hunter any more, nor vouched for as it, so its time
   * and its HUNTs stop counting. A relink's own connection is given the new ID by its answer;
   * any other login with the old one has to prove itself again, which it
   * can't with the old key.
   */
  forgetHunter(id: string): void {
    this.proofs++; // no login may be it now, but an earlier one's proof counts for a name
    this.forgetVouches(id);
    for (const conn of this.all())
      if (conn.hunter === id) {
        if (conn.kind === "ctl") this.prove(conn, undefined);
        else conn.hunter = undefined;
      }
  }

  /** The running totals and connection count, without walking the connections: the dashboard's per-second read. */
  summary() {
    return { at: this.now(), connections: this.conns.size, totals: { ...this.totals } };
  }

  /** The players on this server, for the others (servers.ts). */
  ownClients(): Record<string, ClientStats> {
    return this.clientsOf(this.conns.values());
  }

  private clientsOf(conns: Iterable<Conn>): Record<string, ClientStats> {
    const now = this.now();
    const clients: Record<string, ClientStats> = {};
    for (const conn of conns) {
      if (!conn.mac || conn.stream) continue;
      const c = (clients[conn.mac] ??= {
        msgsIn: 0,
        bytesIn: 0,
        msgsOut: 0,
        bytesOut: 0,
        conns: 0,
        logins: 0,
        relays: 0,
        loginsHour: 0,
      });
      c.conns++;
      c.msgsIn += conn.counters.msgsIn;
      c.bytesIn += conn.counters.bytesIn;
      c.msgsOut += conn.counters.msgsOut;
      c.bytesOut += conn.counters.bytesOut;
      // Of a mirror it's only when it came: its own server hears it.
      if (conn.server === undefined) c.heardAt = Math.max(c.heardAt ?? 0, conn.heardAt);
      if (conn.kind === "ctl") {
        c.logins++;
        // The newest login's, as the hub routes to it (Hub.users).
        if (this.users.get(conn.mac) === conn || c.since === undefined) {
          c.name = conn.name ? fieldText(conn.name, 0, NICKNAME_LEN) : undefined;
          c.character = conn.hallName && nameText(conn.hallName);
          c.group = conn.group?.text;
          c.since = conn.openedAt;
          c.addr = conn.addr;
          c.product = conn.product;
          c.hunter = conn.hunter !== undefined;
          c.server = conn.server;
          c.noRelay = conn.noRelay;
          if (conn.offset !== undefined) c.offset = conn.offset;
          c.loginsHour = (this.loginsOf.get(conn.mac) ?? []).filter(
            (at) => now - at < HOUR_MS,
          ).length;
        }
      } else c.relays++;
    }
    return clients;
  }

  stats() {
    return {
      at: this.now(),
      connections: this.conns.size,
      users: this.users.size,
      groups: [...this.groups.values()].map((g) => ({ name: g.key, members: g.members.size })),
      totals: { ...this.totals },
      clients: this.clientsOf(this.all()),
    };
  }
}

/**
 * Who took the hall's quest, as most of its members' state packets say (each
 * names the taker): one member's packets can be lost or stale.
 */
export function questTaker(members: Iterable<{ hallTaker?: string }>): string | undefined {
  const counts = new Map<string, number>();
  for (const { hallTaker } of members) {
    if (hallTaker && hallTaker !== NOBODY) counts.set(hallTaker, (counts.get(hallTaker) ?? 0) + 1);
  }
  let best: string | undefined;
  for (const [mac, n] of counts) if (best === undefined || n > counts.get(best)!) best = mac;
  return best;
}

/**
 * A player in /stats, by MAC: their connections' counters summed, and what
 * the dashboard flags (no relay, a shared MAC, a reconnect loop, gone quiet).
 */
export interface ClientStats extends Counters {
  /** Their PPSSPP nickname. */
  name?: string;
  /** Their hunter's name in the game, once a village or hall packet has said it. */
  character?: string;
  group?: string;
  /** All their connections. */
  conns: number;
  /** Control connections: more than one is two PPSSPPs on one MAC, or a login left open. */
  logins: number;
  /** Relay sockets. */
  relays: number;
  /** In a group with none for a while: PPSSPP's relay is off, or its port is blocked (NO_RELAY_MS). */
  noRelay?: boolean;
  /** When any of them last sent anything (hub clock); not known of a player on another server. */
  heardAt?: number;
  /** Bytes a second, as another server says of its player (servers.ts). */
  inRate?: number;
  outRate?: number;
  /** When the newest login opened (hub clock). */
  since?: number;
  addr?: string;
  product?: string;
  /** Proved to be a linked hunter (link.ts) this session. */
  hunter?: boolean;
  /** PPSSPP's port offset, read from their relay sockets (ports.ts). */
  offset?: number;
  /** The server they're on, when it's another. */
  server?: number;
  /** Logins on this MAC in the last hour (LOGINS_KEPT at most). */
  loginsHour: number;
}

/** Where a player in a group last sent a PACT or SOUL from: of those on a shared MAC, one that has. */
function pactSocketOf(group: Group, mac: string): Conn["pactSocket"] {
  for (const m of group.members) if (m.mac === mac && m.pactSocket) return m.pactSocket;
  return undefined;
}

/** Whether a relay socket is from its login's own address, as far as both are known. */
function ownAddress(socket: Conn, login: Conn): boolean {
  return (
    socket.addrKey === undefined || login.addrKey === undefined || socket.addrKey === login.addrKey
  );
}

/**
 * A port of a player's, as another's PPSSPP numbers it: less the one's port offset, plus the
 * other's (ports.ts). Unchanged while either isn't known, or they're the same.
 */
function translated(port: number, from: number | undefined, to: number | undefined): number {
  if (from === undefined || to === undefined || from === to) return port;
  return relayPort(gamePort(port, from), to);
}

/** Whether a relay socket is one the other servers know of. */
function isToldOf({ mode }: Conn): boolean {
  return mode === "pdp" || mode === "listen" || mode === "rival";
}

/** A packet by which a player proves or links their hunter (link.ts). */
function isLinkAsk(payload: Uint8Array): boolean {
  if (payload.length < 5) return false;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
  const type = payload[4];
  return view.getUint32(0, true) === LINK_MAGIC && [HELLO, PROOF, ENTER].includes(type!);
}

/** Sets a connection's MAC, in every form it's kept in; one of the hub's by Hub.setMac. */
function putMac(conn: Conn, mac: string): void {
  conn.mac = mac;
  conn.macRaw = macBytes(mac);
  conn.macNum = macNumber(conn.macRaw);
}

/** A player's MAC with the address it's at. */
function macKeyAt({ mac, addrKey }: Conn): string {
  return `${mac} ${addrKey ?? ""}`;
}

/** A bucket with all of its burst, `share` times the rate's. */
function full({ burst }: Rate, now: number, share = 1): Bucket {
  return { left: burst * share, at: now };
}

/** Brings a bucket up to date; nothing for a clock set back. */
function fill(bucket: Bucket, { perSecond, burst }: Rate, now: number, share = 1): void {
  const more = (Math.max(0, now - bucket.at) * perSecond * share) / 1000;
  bucket.left = Math.min(burst * share, bucket.left + more);
  bucket.at = now;
}

/** Takes a line from someone's room in the log; whether there was one, or it's counted as left out. */
function roomFor(log: LogRoom, rate: Rate, now: number, share = 1): boolean {
  if (take(log.room, rate, now, share)) return true;
  log.missed++;
  return false;
}

/** What the next line says of those left out before it, which are then said. */
function leftOut(log: LogRoom, whose: string): string {
  const { missed } = log;
  log.missed = 0;
  return missed ? ` (${missed} earlier lines of ${whose} left out)` : "";
}

/** Takes one from a bucket; whether there was one. */
function take(bucket: Bucket, rate: Rate, now: number, share = 1): boolean {
  fill(bucket, rate, now, share);
  if (bucket.left < 1) return false;
  bucket.left--;
  return true;
}

/**
 * Keeps a value under a player's key as the newest, and lets go of the oldest: those that `old` says
 * have had their time, and any past REMEMBERED_MAX. A Map goes by when a key was last put in, so
 * it only ever looks at the front.
 */
function remember<T>(
  map: Map<string, T>,
  key: string,
  value: T,
  old: (value: T) => boolean = () => false,
): void {
  map.delete(key);
  map.set(key, value);
  for (const [first, kept] of map) {
    if (map.size <= REMEMBERED_MAX && !old(kept)) return;
    map.delete(first);
  }
}

/** A player for the log: MAC and PPSSPP nickname. */
function who(conn: Conn): string {
  const name = conn.name ? conn.name.subarray(0, Math.max(0, conn.name.indexOf(0))) : undefined;
  const text = name ? DECODER.decode(name).replace(/[\x00-\x1f"]/g, "?") : "";
  return `${conn.mac ?? "?"} "${text}"`;
}

/**
 * A waiting PDP socket's bytes with its datagrams let go: the init, and the start of a
 * datagram still on its way, if any; undefined if one is bigger than any datagram can be.
 */
export function withoutDatagrams(buf: Uint8Array): Uint8Array | undefined {
  let at = INIT_SIZE;
  while (buf.length - at >= PDP_HEADER) {
    const size = pdpSize(buf, at);
    if (size > PDP_BLOCK_MAX * 2) return undefined;
    if (buf.length - at < PDP_HEADER + size) break;
    at += PDP_HEADER + size;
  }
  if (at === INIT_SIZE) return buf;
  if (at === buf.length) return buf.subarray(0, INIT_SIZE);
  return concat([buf.subarray(0, INIT_SIZE), buf.subarray(at)]);
}

/** A relay socket's init type and its own port, from bytes holding the init. */
function initType(buf: Uint8Array): number {
  return (buf[0] ?? 0) | ((buf[1] ?? 0) << 8) | ((buf[2] ?? 0) << 16) | ((buf[3] ?? 0) << 24);
}
function initPort(buf: Uint8Array): number {
  return (buf[12] ?? 0) | ((buf[13] ?? 0) << 8);
}
function isPdp(type: number): boolean {
  return type === INIT_PDP || type === INIT_PDP_UNRELIABLE;
}

/** The payload size in the PDP datagram header at `at`, read by hand: this runs for every datagram. */
function pdpSize(buf: Uint8Array, at: number): number {
  return (
    ((buf[at + 10] ?? 0) |
      ((buf[at + 11] ?? 0) << 8) |
      ((buf[at + 12] ?? 0) << 16) |
      ((buf[at + 13] ?? 0) << 24)) >>>
    0
  );
}

function newPeer(id: number): Peer {
  return { id, conns: new Map(), streams: new Map() };
}

function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  return a !== undefined && a.length === b.length && a.every((x, k) => x === b[k]);
}

/** Counts one more under `key`. */
function increment(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

/** Counts one fewer under `key`, forgetting it at none. */
function decrement(map: Map<string, number>, key: string): void {
  const n = (map.get(key) ?? 1) - 1;
  if (n > 0) map.set(key, n);
  else map.delete(key);
}
