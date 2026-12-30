import { Conn } from "./conn.js";
import type { HubCore } from "./core.js";
import { remember } from "./maps.js";

/**
 * How long a port is its player's to come back to after their socket goes (Seats.leftAt): a dropped
 * PPSSPP is back in seconds. Another address may use it meanwhile, as the player may be back from
 * elsewhere, but gives it up to the one that had it.
 */
export const RETURN_MS = 60_000;

/** Who had a port when its last socket went. */
interface Left {
  addrKey: string;
  /** Since when they had it. */
  since: number;
  at: number;
}

/**
 * Which relay socket has each port of a MAC: who keeps it when two want it, on this server or
 * across linked ones, and who waits for it (rivals).
 */
export class Seats {
  /** PDP sockets by MAC, then port: the relay's lookup for every datagram. */
  pdps = new Map<number, Map<number, Conn>>();
  listeners = new Map<string, Conn>();
  /** PDP sockets kept off their port by another address's (keeps), by MAC. */
  rivals = new Map<string, Set<Conn>>();
  /** Who left each port last, by MAC and port, for RETURN_MS. */
  private readonly left = new Map<string, Left>();

  constructor(private readonly hub: HubCore) {}

  /** A player's PDP sockets by port, to add one to. */
  portsOf(macNum: number): Map<number, Conn> {
    let ports = this.pdps.get(macNum);
    if (!ports) this.pdps.set(macNum, (ports = new Map()));
    return ports;
  }

  /**
   * A socket that had its port is gone. A fresh note of another address's stays: whoever had the port only
   * since that player left isn't who it's kept for.
   */
  leftAt({ mac, port, addrKey, since, stamp }: Conn): void {
    if (addrKey === undefined) return;
    const key = `${mac}:${port}`;
    const at = this.hub.now();
    const before = this.left.get(key);
    const fresh = before !== undefined && at - before.at < RETURN_MS;
    if (fresh && before.addrKey !== addrKey) return;
    const from = since || stamp;
    remember(
      this.left,
      key,
      { addrKey, since: fresh ? Math.min(before.since, from) : from, at },
      (l) => at - l.at >= RETURN_MS,
    );
  }

  /**
   * Since when a socket's address had its port before, if its player is back within RETURN_MS: logged in
   * there too, as one of a carrier's other addresses has no claim against the login's own.
   */
  returning(conn: Conn): number | undefined {
    const left = this.left.get(`${conn.mac}:${conn.port}`);
    if (!left || left.addrKey !== conn.addrKey || this.hub.now() - left.at >= RETURN_MS)
      return undefined;
    return this.hub.sessions.loginsAt(conn).length ? left.since : undefined;
  }

  /** Since when a socket taking its port has had it: as long as the one of its address it replaces, or as before it left. */
  sinceOf(conn: Conn, old: Conn | undefined): number {
    const same = old && old !== conn && old.addrKey !== undefined && old.addrKey === conn.addrKey;
    return Math.min(
      conn.stamp,
      same ? old.since || old.stamp : Infinity,
      this.returning(conn) ?? Infinity,
    );
  }

  replace(map: Map<string, Conn>, key: string, conn: Conn): void {
    const old = map.get(key);
    map.set(key, conn);
    if (old && old !== conn) this.unseat(old);
  }

  /**
   * Another has its place. One of another server's stays known (Seats.reseat): that server closes
   * it as it hears of the other, if it does.
   */
  private unseat(old: Conn): void {
    if (old.server === undefined || old.stream) this.hub.kick(old, "replaced");
  }

  /** Gives a PDP socket its port, in place of any that has it. */
  seat(conn: Conn): void {
    const ports = this.portsOf(conn.macNum);
    const old = ports.get(conn.port);
    conn.since = this.sinceOf(conn, old);
    ports.set(conn.port, conn);
    conn.mode = "pdp";
    // Before the old one's end, so nobody finds the player with no socket between the two.
    this.hub.federation.tell({ t: "socket", ...this.hub.federation.socketOfConn(conn) });
    if (old && old !== conn) this.unseat(old);
    this.hub.offsets.reoffset(conn);
  }

  /**
   * A PDP socket whose port another address's keeps. It isn't dropped: the player may be the MAC's
   * real owner, whose link packets (isLinkAsk) are all that can tell, and PPSSPP would only open it
   * again. It reaches nobody else and nobody reaches it, until seatRivals finds the port is its.
   */
  rival(conn: Conn): void {
    conn.mode = "rival";
    let rivals = this.rivals.get(conn.mac!);
    if (!rivals) this.rivals.set(conn.mac!, (rivals = new Set()));
    rivals.add(conn);
    // The home answers it.
    this.hub.federation.tell({ t: "socket", ...this.hub.federation.socketOfConn(conn) });
    const line = `relay ${conn.mac} from ${conn.addr ?? "?"}: port ${conn.port} is in use from another address`;
    this.hub.journal.logStranger(conn.addr, line);
  }

  forgetRival(conn: Conn): void {
    const rivals = this.rivals.get(conn.mac!);
    if (rivals?.delete(conn) && !rivals.size) this.rivals.delete(conn.mac!);
  }

  /** Gives a MAC's rivals the ports nobody keeps from them any more. */
  seatRivals(mac: string): void {
    for (const conn of [...(this.rivals.get(mac) ?? [])]) {
      if (conn.closed || conn.mode !== "rival" || !this.hub.sessions.loginOf(conn)) continue;
      const there = this.pdps.get(conn.macNum)?.get(conn.port);
      if (
        there &&
        (there.server !== undefined ? this.stays(there, conn, true) : this.keeps(there, conn))
      )
        continue;
      this.forgetRival(conn);
      // Newer than the one it takes over from, on every server.
      this.hub.federation.tell({ t: "gone", id: conn.id });
      this.hub.registry.number(conn);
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
   * proven, or two who aren't, the first keeps it, and the first is also one who had it before and
   * is back (returning): else a stranger could wait on a player's MAC for their connection to drop,
   * and have their port for good. Both players hear that they share the MAC.
   */
  keeps(old: Conn, by: Conn): boolean {
    if (old === by || old.closed || old.addrKey === undefined || old.addrKey === by.addrKey)
      return false;
    const live = this.hub.sessions
      .loginsAt(old)
      .some((l) => l.server !== undefined || !this.hub.sessions.stale(l));
    if (!live) return false;
    const [mine, theirs] = [this.hub.sessions.loginOf(old), this.hub.sessions.loginOf(by)];
    if (mine && theirs && mine !== theirs)
      for (const l of [mine, theirs]) this.hub.chat.sayShared(l);
    if (this.hub.identities.claims(old)) return true;
    const since = this.returning(by);
    if (since !== undefined && since < (old.since || old.stamp)) return false;
    return !this.hub.identities.claims(by);
  }

  /**
   * Whether `old` keeps a port from `conn` when two servers both have a socket on it. Compares a
   * single-socket lexicographic key on replicated state `(live, proven, -since, -addrKey, newer)`
   * (with `connIsNew` treating a brand-new same-address socket as inheriting `old.since`), so any
   * number of servers always agree on one winner with no cycles.
   */
  stays(old: Conn, conn: Conn, connIsNew = false): boolean {
    if (old === conn) return true;
    if (old.addrKey === undefined || conn.addrKey === undefined)
      return !connIsNew && this.hub.registry.newer(old, conn);
    if (connIsNew && old.addrKey === conn.addrKey) return false;
    const loginsA = this.hub.sessions.loginsAt(old);
    const loginsB = this.hub.sessions.loginsAt(conn);
    const liveA = loginsA.length > 0;
    const liveB = loginsB.length > 0;
    if (liveA !== liveB) return liveA;
    if (!liveA) return !connIsNew && this.hub.registry.newer(old, conn);
    const provenA = loginsA.some((l) => l.hunter !== undefined);
    const provenB = loginsB.some((l) => l.hunter !== undefined);
    if (provenA !== provenB) return provenA;
    const sinceA = old.since || old.stamp;
    const sinceB = connIsNew
      ? (this.returning(conn) ?? this.hub.registry.lastStamp + 1)
      : conn.since || conn.stamp;
    if (sinceA !== sinceB) return sinceA < sinceB;
    if (old.addrKey !== conn.addrKey) return old.addrKey < conn.addrKey;
    return !connIsNew && this.hub.registry.newer(old, conn);
  }

  /** Re-checks a MAC's ports against other servers' sockets and local rivals after login/proof changes. */
  settlePorts(mac: string): void {
    for (const c of [...this.hub.registry.withMac(mac)])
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
  place(conn: Conn): void {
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
    if (at) this.hub.offsets.reoffset(conn);
    if (old && old !== conn) this.unseat(old);
  }

  /**
   * As a relay socket goes, the best of the other servers' that it kept off its port, if any: its server
   * may never have heard of this one (the two had lost each other), so it's still in use.
   */
  reseat(gone: Conn): void {
    let left: Conn | undefined;
    for (const c of this.hub.registry.withMac(gone.mac!)) {
      if (c.server === undefined || c.kind !== "po" || c.stream) continue;
      if (c.mode !== gone.mode || c.port !== gone.port) continue;
      if (!left || !this.stays(left, c)) left = c;
    }
    if (left) this.place(left);
  }
}
