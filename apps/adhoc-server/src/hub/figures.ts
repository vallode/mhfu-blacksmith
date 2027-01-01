import type { Online } from "../days.js";
import { isTraining, nameText } from "../hall.js";
import type { FarPlayer, PingFigures } from "../ping.js";
import { fieldText, NICKNAME_LEN } from "../protocol.js";
import type { HeldWeapon } from "../quest-log.js";
import type { Presence } from "../stats.js";
import { type Counters, Conn, groupName } from "./conn.js";
import { LINK_GROUP } from "./constants.js";
import type { HubCore } from "./core.js";
import type { Link } from "./options.js";

/** Who's where (Hub.counts). */
export interface Counts {
  hunters: number;
  village: number;
  /** Each hall with a group, by its number from 1. */
  halls: { hall: number; hunters: number }[];
  training: number;
}

/**
 * A player in /stats, by MAC: their connections' counters summed, and what
 * the dashboard flags (no relay, a shared MAC, a connection that keeps dropping, gone quiet).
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
  /** How many of their logins were cut off in the last hour (sessions.ts's wasCutOff; LOGINS_KEPT at most). */
  dropsHour: number;
  /** The quest they're out on from a hall, by name; "" when it isn't known which. */
  quest?: string;
  /** What they hunt with, once their disc has said (quest-log.ts). */
  weapon?: HeldWeapon;
  /** Their round trip as last read, once a minute (server/pings.ts). */
  ping?: PingFigures;
}

/**
 * The hub's figures: who's where, for /status, /stats, the dashboard, the leaderboards and the logs.
 */
export class Figures {
  constructor(private readonly hub: HubCore) {}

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
    all.hunters = this.hub.sessions.users.size;
    own.hunters = ours(this.hub.sessions.users.values());
    const halls = new Map<number, { all: number; own: number }>();
    for (const { text, hall, members } of this.hub.groups.groups.values()) {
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
    for (const conn of this.hub.sessions.users.values()) {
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
    for (const conn of this.hub.sessions.users.values()) {
      if (!conn.hunter || !hunters.has(conn.hunter)) continue;
      let over: Conn | undefined;
      for (const socket of this.hub.seats.pdps.get(conn.macNum)?.values() ?? [])
        if (!over || this.hub.registry.newer(socket, over)) over = socket;
      const { server } = over ?? conn;
      const { hunter } = conn;
      out.push({
        ...{ hunter, group: groupName(conn), links: this.hub.sessions.linksOf(conn) },
        ...(server === undefined ? {} : { far: { server, mac: conn.mac! } }),
      });
    }
    return out;
  }

  /** Everyone logged in here, for the day's totals (days.ts). */
  online(): Online[] {
    return this.hub.sessions.ownUsers().map(([mac, conn]) => ({
      mac,
      name: fieldText(conn.name!, 0, NICKNAME_LEN),
      relay: this.hub.sessions.hasRelay(conn),
      noRelay: conn.noRelay,
    }));
  }

  /** Everyone logged in and their connections, as linkedLinks: for latency.ts. */
  playerLinks(): { mac: string; name: string; links: Link[] }[] {
    return this.hub.sessions.ownUsers().map(([mac, conn]) => ({
      mac,
      name: fieldText(conn.name!, 0, NICKNAME_LEN),
      links: this.hub.sessions.linksOf(conn),
    }));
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
    for (const conn of this.hub.sessions.users.values()) {
      if (!conn.hunter) continue;
      let others = 0;
      for (const m of conn.group?.members ?? []) if (m.hunter !== conn.hunter) others++;
      out.push({ hunter: conn.hunter, group: conn.group?.text, groupKey: conn.group?.key, others });
    }
    return out;
  }

  /** The running totals and connection count, without walking the connections: the dashboard's per-second read. */
  summary() {
    return {
      at: this.hub.now(),
      connections: this.hub.registry.conns.size,
      totals: { ...this.hub.totals },
    };
  }

  /** The players on this server, for the others (servers.ts). */
  ownClients(): Record<string, ClientStats> {
    return this.clientsOf(this.hub.registry.conns.values());
  }

  private clientsOf(conns: Iterable<Conn>): Record<string, ClientStats> {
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
        dropsHour: 0,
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
        // The newest login's, as the hub routes to it (Sessions.users).
        if (this.hub.sessions.users.get(conn.mac) === conn || c.since === undefined) {
          c.name = conn.name ? fieldText(conn.name, 0, NICKNAME_LEN) : undefined;
          c.character = conn.hallName && nameText(conn.hallName);
          c.group = conn.group?.text;
          const quest = this.hub.halls.questOf(conn);
          if (quest === undefined) delete c.quest;
          else c.quest = quest;
          c.weapon = quest === undefined ? undefined : conn.weapon;
          c.since = conn.openedAt;
          c.addr = conn.addr;
          c.product = conn.product;
          c.hunter = conn.hunter !== undefined;
          c.server = conn.server;
          c.noRelay = conn.noRelay;
          if (conn.offset !== undefined) c.offset = conn.offset;
          const { sessions } = this.hub;
          c.loginsHour = sessions.inLastHour(sessions.loginsOf, conn.mac);
          c.dropsHour = sessions.inLastHour(sessions.dropsOf, conn.mac);
        }
      } else c.relays++;
    }
    return clients;
  }

  stats() {
    return {
      at: this.hub.now(),
      connections: this.hub.registry.conns.size,
      users: this.hub.sessions.users.size,
      groups: [...this.hub.groups.groups.values()].map((g) => ({
        name: g.key,
        members: g.members.size,
      })),
      totals: { ...this.hub.totals },
      clients: this.clientsOf(this.hub.registry.all()),
    };
  }
}
