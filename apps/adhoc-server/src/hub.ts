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
 *
 * This file is what server.ts sees: connections opening, reading and closing, and the sweep. The rest is
 * in hub/, in parts that share a core (hub/core.ts): control.ts and relay.ts read the two protocols;
 * connections.ts, sessions.ts, groups.ts, seats.ts, port-offsets.ts and ptp.ts keep who and what is
 * connected; identities.ts and halls.ts what's known of the hunters; ghosts.ts and beacon.ts route
 * datagrams, outbox.ts and chat.ts send; throttle.ts and journal.ts bound what anyone may cause;
 * federation.ts is the other servers, handover-state.ts the next process, figures.ts the counts.
 */
import type { Online } from "./days.js";
import { Conn } from "./hub/conn.js";
import {
  DEFAULT_LIMITS,
  INIT_LIMIT_MS,
  LOGIN_LIMIT_MS,
  CTL_IDLE_MS,
  OUT,
  CTL_QUEST_IDLE_MS,
  CTL_HALL_IDLE_MS,
  HELD_IDLE_MS,
  CTL_LOADING_IDLE_MS,
} from "./hub/constants.js";
import { HubCore } from "./hub/core.js";
import type { Counts, ClientStats } from "./hub/figures.js";
import type { HubState } from "./hub/handover-state.js";
import { increment } from "./hub/maps.js";
import type { HubOptions, Link } from "./hub/options.js";
import { addressKey } from "./link.js";
import type { FarPlayer, PingFigures } from "./ping.js";
import { CHECK_BYTE, concat } from "./protocol.js";
import type { Presence } from "./stats.js";

export { type Link, type HubOptions, type InterestOptions, type PeerPort } from "./hub/options.js";
export {
  AWAY_MS,
  MEASURE_MS,
  PLACE_PORT,
  PLACE_SIZE,
  CTL_HALL_IDLE_MS,
  CTL_LOADING_IDLE_MS,
  CTL_QUEST_IDLE_MS,
  HALL_NEWS_PER_SECOND,
  LOADING_MS,
  PLACES_GAP_MS,
  PLACES_MS,
  HUNTS_PER_SECOND,
  IN_USE,
  JOINS,
  JOINS_PER_ADDRESS,
  LOGINS_PER_ADDRESS,
  LOG_ADDRESS_LINES,
  LOG_ADDRESS_SHARE,
  LOG_LINES,
  LOG_STRANGER_LINES,
  MAX_BROADCAST_CHARGE,
  MAX_GROUP_PER_ADDRESS,
  MAX_STRANGERS,
  NO_RELAY_MS,
  PDP_ADDRESS_SHARE,
  PDP_BYTES,
  PDP_PACKETS,
  REMEMBERED_MAX,
  ALIVE_PACKET,
  LOGIN_LIMIT_MS,
  SCANS_PER_SECOND,
  LINKS_PER_SECOND,
  PACTS_PER_SECOND,
  SOULS_PER_SECOND,
  CTL_IDLE_MS,
  ALIVE_EVERY,
  DEFAULT_LIMITS,
  type Limits,
} from "./hub/constants.js";
export { withoutDatagrams } from "./hub/bytes.js";
export { questTaker } from "./hub/halls.js";
export { type ClientStats, type Counts } from "./hub/figures.js";
export { type HubState } from "./hub/handover-state.js";
export { type Counters } from "./hub/conn.js";
export { type Rate } from "./hub/rate.js";

export class Hub {
  private readonly core: HubCore;

  constructor(options: HubOptions) {
    this.core = new HubCore(options);
  }

  /** What the totals were as this hub took over from another; undefined if it started from nothing. */
  get inherited(): HubCore["inherited"] {
    return this.core.inherited;
  }

  get totals(): HubCore["totals"] {
    return this.core.totals;
  }

  open(kind: "ctl" | "po", link: Link): void {
    const limits = this.core.options.limits ?? DEFAULT_LIMITS;
    const addr = link.ip;
    const here = addr === undefined ? 0 : (this.core.registry.perIp.get(addressKey(addr)) ?? 0);
    if (
      here >= limits.perIp ||
      // The check takes nobody's place.
      (this.core.registry.conns.size >= limits.conns &&
        !link.own &&
        !this.core.registry.makeRoom(here))
    ) {
      this.core.totals.refused++;
      this.core.journal.logStranger(
        addr,
        `refused ${kind} from ${addr ?? "?"}: too many connections`,
      );
      try {
        link.close("too many connections");
      } catch {
        // Already gone.
      }
      return;
    }
    const conn = new Conn(kind, link);
    conn.openedAt = this.core.now();
    conn.heardAt = conn.openedAt;
    conn.cameFrom(addr);
    if (conn.addrKey !== undefined) increment(this.core.registry.perIp, conn.addrKey);
    this.core.registry.addOwn(conn);
    if (kind === "po") this.core.relay.awaitInit(conn, INIT_LIMIT_MS);
  }

  data(link: Link, data: Uint8Array): void {
    const conn = this.core.registry.conns.get(link);
    if (!conn || conn.closed) return;
    if (link.own && data[0] === CHECK_BYTE && !conn.mac && !conn.inbuf.length) {
      this.core.guard(conn, () => {
        link.send(Uint8Array.of(CHECK_BYTE));
        this.core.kick(conn, "checked");
      });
      return;
    }
    conn.heardAt = this.core.now();
    conn.counters.msgsIn++;
    conn.counters.bytesIn += data.length;
    this.core.totals.msgsIn++;
    this.core.totals.bytesIn += data.length;
    conn.inbuf = conn.inbuf.length ? concat([conn.inbuf, data]) : data;
    this.core.guard(conn, () =>
      conn.kind === "ctl" ? this.core.control.ctl(conn) : this.core.relay.po(conn),
    );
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
    const now = this.core.now();
    this.core.guard(undefined, () => this.core.groups.sweepAway(now));
    for (const conn of this.core.registry.conns.values()) {
      if (conn.kind === "ctl" && !conn.mac) {
        if (now - conn.openedAt >= LOGIN_LIMIT_MS)
          this.core.guard(conn, () => this.core.kick(conn, "no login"));
        continue;
      }
      if (
        conn.kind === "ctl" &&
        this.core.sessions.stale(conn) &&
        this.core.sessions.outdated(conn)
      ) {
        this.core.guard(conn, () => this.core.kick(conn, "logged in again"));
        continue;
      }
      if (conn.scanOwed) this.core.guard(conn, () => this.core.control.scan(conn));
      const limit =
        conn.kind === "ctl"
          ? (conn.group?.hall ?? -1) < 0
            ? CTL_IDLE_MS
            : conn.hallState === OUT
              ? CTL_QUEST_IDLE_MS
              : CTL_HALL_IDLE_MS
          : this.core.relay.held.has(conn) ||
              conn.unsure ||
              conn.mode === "rival" ||
              (conn.mode !== "init" && !this.core.sessions.users.has(conn.mac!))
            ? HELD_IDLE_MS
            : Infinity;
      const quiet = now - conn.heardAt;
      if (quiet >= limit)
        this.core.guard(conn, () =>
          this.core.kick(conn, `silent for ${Math.round(quiet / 1000)} s`),
        );
      else if (quiet >= CTL_LOADING_IDLE_MS && this.core.halls.heldUp(conn, now))
        this.core.guard(conn, () => this.core.control.dropLoading(conn, quiet));
      else if (conn.group) this.core.guard(conn, () => this.core.control.checkRelay(conn, now));
    }
    // Those whose ports' holders have gone stale meanwhile.
    for (const mac of [...this.core.seats.rivals.keys()])
      this.core.guard(undefined, () => this.core.seats.seatRivals(mac));
  }

  /** The other end closed it, or server.ts did (`reason`, such as an idle timeout). */
  closed(link: Link, reason = "closed by the player"): void {
    const conn = this.core.registry.conns.get(link);
    if (conn) this.core.guard(conn, () => this.core.drop(conn, reason));
  }

  /**
   * A throw caught where it would otherwise end the process, and with it every
   * player's session (systemd starts another, but halls and quests are over):
   * counted (`errors`) and logged with its stack, and the connection it came
   * from, if any, dropped, as what the hub knows of it may be half changed.
   * Everyone else goes on. server.ts's API calls come here too, as `where`.
   */
  failed(error: unknown, conn?: Conn, where?: string): void {
    this.core.failed(error, conn, where);
  }

  /** Sends what waits for its batch (FLUSH_MS) now. */
  flushAll(): void {
    this.core.outbox.flushAll();
  }

  /**
   * Everything this hub knows, and each connection's link in the order of the state's
   * `conns`. From then on this hub knows none of them: they're the next process's.
   */
  handOver(): { state: HubState; links: Link[] } {
    return this.core.handover.handOver();
  }

  /**
   * Goes on from another process's hub: its state, and a link for each of its `conns`. This
   * hub is new, with nothing on it. One whose socket didn't make it is then `closed`, as ever.
   */
  takeOver(state: HubState, links: Link[]): void {
    this.core.handover.takeOver(state, links);
  }

  /** There's a session with a server: it's told of everyone here. */
  peerUp(id: number): void {
    this.core.federation.peerUp(id);
  }

  /** The session with a server is over: its players are gone, to everyone here. */
  peerDown(id: number): void {
    this.core.federation.peerDown(id);
  }

  /** A frame from another server (peer-wire.ts). */
  peerFrame(id: number, bytes: Uint8Array): void {
    this.core.federation.peerFrame(id, bytes);
  }

  /** Who's where, for the public status page: counts only, no names or addresses. `own`: on this server alone. */
  counts(own = false): Counts {
    return this.core.figures.counts(own);
  }

  /** The quests the halls are out on, for the public status page (Halls.shown). */
  shownHalls() {
    return this.core.halls.shown();
  }

  /** `counts()` and `counts(true)`, in one walk. */
  countsBoth(): { all: Counts; own: Counts } {
    return this.core.figures.countsBoth();
  }

  /** Linked hunters proven this session, and the name of the group each is in (live.ts). */
  linkedOnline(): { hunter: string; group?: string }[] {
    return this.core.figures.linkedOnline();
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
    return this.core.figures.linkedLinks(hunters);
  }

  /**
   * What another server measures of a player; undefined if it can't, or says nothing in
   * MEASURE_MS (one that hands over to its next release meanwhile doesn't). Asked again
   * meanwhile, both have the first's answer and its deadline.
   */
  measureFar(player: FarPlayer): Promise<PingFigures | undefined> {
    return this.core.federation.measureFar(player);
  }

  /** Everyone logged in here, for the day's totals (days.ts). */
  online(): Online[] {
    return this.core.figures.online();
  }

  /** Everyone logged in and their connections, as linkedLinks: for latency.ts. */
  playerLinks(): { mac: string; name: string; links: Link[] }[] {
    return this.core.figures.playerLinks();
  }

  /**
   * Each linked hunter logged in, the group it's in (its name, e.g. POKKE or
   * MHP2Q003, and its key: groups are per game, so two games' MHP2Q003 are
   * two groups), and how many other players are in that group, linked or not
   * (its own other logins aside), for the leaderboards (stats.ts). A hunter
   * on two logins is listed twice.
   */
  linkedPresence(): Presence[] {
    return this.core.figures.linkedPresence();
  }

  /**
   * A hunter was unlinked, or replaced by a relink (link.ts's `replaced`):
   * no connection is that hunter any more, nor vouched for as it, so its time
   * and its HUNTs stop counting. A relink's own connection is given the new ID by its answer;
   * any other login with the old one has to prove itself again, which it
   * can't with the old key.
   */
  forgetHunter(id: string): void {
    this.core.identities.forgetHunter(id);
  }

  /** The running totals and connection count, without walking the connections: the dashboard's per-second read. */
  summary() {
    return this.core.figures.summary();
  }

  /** The players on this server, for the others (servers.ts). */
  ownClients(): Record<string, ClientStats> {
    return this.core.figures.ownClients();
  }

  stats() {
    return this.core.figures.stats();
  }
}
