/**
 * What the hub is given: its options, and the ways out to sockets and other servers.
 */
import type { Days } from "../days.js";
import type { EventQuests } from "../events.js";
import type { Linker } from "../link.js";
import type { Marks } from "../marks.js";
import type { Names } from "../names.js";
import type { Pacts } from "../pacts.js";
import type { PingFigures } from "../ping.js";
import type { QuestLog } from "../quest-log.js";
import type { Releases } from "../releases.js";
import type { Souls } from "../souls.js";
import type { Limits } from "./constants.js";

/** One connection's transport, as the hub sees it. */
export interface Link {
  /** Where it came from, for the per-address limit. */
  ip?: string;
  /** From this machine itself: the server's own check of its ports. */
  own?: boolean;
  send(data: Uint8Array): void;
  close(reason: string): void;
}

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
