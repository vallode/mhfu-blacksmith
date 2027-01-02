/**
 * A connection as the hub knows it, the group it's in, and what can be told of it alone.
 */
import type { HeldWeapon } from "../quest-log.js";
import type { Ghost } from "../ghost.js";
import { addressKey } from "../link.js";
import type { QuestOn } from "../peer-wire.js";
import { macBytes, macNumber } from "../protocol.js";
import { EMPTY, DECODER } from "./bytes.js";
import { CHAT_BURST } from "./constants.js";
import type { Link } from "./options.js";
import type { Tallies } from "./per-second.js";
import type { Bucket } from "./rate.js";

/** "rival": a PDP socket kept off its port by one from another address (Seats.keeps). */
export type PoMode = "init" | "pdp" | "rival" | "listen" | "connect" | "ptp";

export interface Counters {
  msgsIn: number;
  bytesIn: number;
  msgsOut: number;
  bytesOut: number;
}

export interface Group {
  key: string;
  game: string;
  name: Uint8Array;
  text: string;
  bssid: Uint8Array;
  members: Set<Conn>;
  /** The Gathering Hall it is, 0-23, or -1 (hall.ts). */
  hall: number;
}

/** What's known of a hunter out on a quest. */
export type Hunt = Pick<
  Conn,
  "hallTaker" | "outAt" | "quest" | "weapon" | "lastQuest" | "huntingAt" | "hallName" | "languages"
>;

export class Conn {
  inbuf: Uint8Array = EMPTY;
  /** When the hub last answered this connection's MARKS_ASK (marks.ts). */
  marksAt?: number;
  /**
   * What counts against its per-second limits (per-second.ts). On a login: its player's. On a socket
   * that speaks for no login (Sessions.voiceOf), and for scans: its own.
   */
  tallies?: Tallies;
  /** On a login: when the hub last answered its player's RELEASE_ASK (releases.ts). */
  releaseAt?: number;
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
   * another address than its login's (Sessions.voiceOf): the one proven over it.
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
  /** ... and whether it was read from PDP sockets of the login's own address, so nobody else's count any more (PortOffsets.readOffset). */
  offsetHere = false;
  /**
   * On a login, for PortOffsets.readOffset: it has had a PDP socket of its own address that could only
   * be at offset 0, and one at what may be a carrier's other address that could only be at the default.
   */
  ownZero = false;
  nearDefault = false;
  /** On a login: when a PTP failure of its player's was last logged (Journal.logPtp). */
  ptpLoggedAt?: number;
  /** Its scans, and when it last asked for one, for the log. */
  scans = 0;
  scanAt = 0;
  /** It asked for more, and is owed one answer at the next sweep. */
  scanOwed = false;
  /** When it joined the group it's in. */
  groupAt = 0;
  /** The group it last left and when, for the log. */
  left?: { group: string; at: number };
  /** Leaves it sent with no group to leave, for the log. */
  strayLeaves = 0;
  /** In a group with no relay socket for NO_RELAY_MS (Control.checkRelay), until it opens one. */
  noRelay = false;
  /**
   * On a login given its MAC back (Sessions.handBack): the addresses (addrKey) of the logins that shared it
   * and ended. A relay socket from one isn't this player's.
   */
  strangers?: Set<string>;
  /** On a login: a relay socket has come from its own address, so one from elsewhere can't say who it is (Beacon.link). */
  relayHere = false;
  /** On a login: when it was last told SHARED_MAC. */
  sharedAt?: number;
  /** The last broadcast it was a target of (Ghosts.fanOut). */
  fanned = 0;
  /** On a relay socket: it may be an ended login's on its MAC, so it goes once silent (Sessions.handBack). */
  unsure = false;
  /** On a login: its hunter's name, from its hall (hall.ts) or village (ghost.ts) packets: UTF-16, 8 characters. */
  hallName?: Uint8Array;
  /** On a login: the languages its hunter's player speaks, a bit each, from its hall (languages.ts). */
  languages?: number;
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
  /** What it hunts with on it, as its disc's REPORT says (quest-log.ts). */
  weapon?: HeldWeapon;
  /** The last one it came back to this hall from, and when (hub clock), for /status (Halls.shown). */
  lastQuest?: QuestOn & { at: number };
  /** The quest its hunter was lost on, which it's on if that's what its disc says first (Groups.welcomeBack). */
  onItIf?: Hunt;
  /** Since then, its game's current run of places, and when that showed it's in the quest (PLACES_MS). */
  places?: { from: number; to: number };
  huntingAt?: number;
  /** Its disc gets a hunter who lost connection back into their quest (Halls.canRejoin). */
  rejoins?: boolean;
  /** Its pact socket (pacts.ts): the relay socket its last PACT came from, and that socket's port. */
  pactSocket?: { conn: Conn; port: number };
  // po
  mode: PoMode = "init";
  port = 0;
  /**
   * On a PDP socket from another address than its login's: what its hall packets say of a hunter
   * (hallState, hallTaker) in which hall (Group.key), which is only for the pact vote (Sessions.inVote).
   */
  says?: { state: number; taker: string; group: string };
  /** When this socket's address has held its port since (inherited on same-address replacement, Seats.stays). */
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
  /** The last name its player's own packets gave, and whether it may go by it (Identities.mayShow). */
  named?: {
    name: string;
    allowed: boolean;
    /** For a protected name: whose login that was for, and Identities.proofs then. None: anyone's name. */
    proven?: { owner?: Conn; proofs: number };
  };
  // Linked servers.
  /** The server it's on, for a mirror of another's; undefined for this one's own. */
  server?: number;
  /** A login's or relay socket's number, by its own server. */
  id = 0;
  /** When it came, for which of two on one MAC (or port) is newer, the same on every server (Connections.lastStamp). */
  stamp = 0;
  /** On the far end of a PTP connection to another server: its number, and whether this server gave it. */
  stream?: { id: number; ours: boolean };

  constructor(
    readonly kind: "ctl" | "po",
    readonly link: Link,
  ) {}

  cameFrom(addr: string | undefined): void {
    this.addr = addr;
    this.addrKey = addr === undefined ? undefined : addressKey(addr);
  }
}

/** The name of the group a login is in (POKKE, MHP2Q003), without its game's part of the key. */
export function groupName(conn: Conn): string | undefined {
  const key = conn.group?.key;
  return key?.slice(key.indexOf("/") + 1);
}

/** A PDP socket whose own last ghost state says it's out of the village: on a quest. */
export function away(conn: Conn): boolean {
  return conn.ghost !== undefined && !conn.ghost.inVillage;
}

/** Whether a relay socket is from its login's own address, as far as both are known. */
export function ownAddress(socket: Conn, login: Conn): boolean {
  return (
    socket.addrKey === undefined || login.addrKey === undefined || socket.addrKey === login.addrKey
  );
}

/**
 * Whether two connections' addresses are of one IPv4 /24: what a carrier that gives each connection
 * its own mostly takes them from.
 */
export function nearby(a: Conn, b: Conn): boolean {
  const net = ({ addrKey }: Conn) => /^(\d+\.\d+\.\d+)\.\d+$/.exec(addrKey ?? "")?.[1];
  return net(a) !== undefined && net(a) === net(b);
}

/** Whether a relay socket is one the other servers know of. */
export function isToldOf({ mode }: Conn): boolean {
  return mode === "pdp" || mode === "listen" || mode === "rival";
}

/** Sets a connection's MAC, in every form it's kept in; one of the hub's by Connections.setMac. */
export function putMac(conn: Conn, mac: string): void {
  conn.mac = mac;
  conn.macRaw = macBytes(mac);
  conn.macNum = macNumber(conn.macRaw);
}

/** A player's MAC with the address it's at. */
export function macKeyAt({ mac, addrKey }: Conn): string {
  return `${mac} ${addrKey ?? ""}`;
}

/** A player for the log: MAC and PPSSPP nickname. */
export function who(conn: Conn): string {
  const name = conn.name ? conn.name.subarray(0, Math.max(0, conn.name.indexOf(0))) : undefined;
  const text = name ? DECODER.decode(name).replace(/[\x00-\x1f"]/g, "?") : "";
  return `${conn.mac ?? "?"} "${text}"`;
}
