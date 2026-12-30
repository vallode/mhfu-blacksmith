import { HOME } from "../peers.js";
import { Conn, putMac } from "./conn.js";
import { CROWD } from "./constants.js";
import type { HubCore } from "./core.js";
import type { Link } from "./options.js";

/**
 * Every connection the hub knows, this server's and the mirrors of the others' (federation.ts), and
 * the ways to find one: by its link, its number or its MAC.
 */
export class Connections {
  conns = new Map<Link, Conn>();
  /** Those of `conns` with a number, by it. Changed with `conns` only: addOwn, removeOwn, number. */
  readonly ownById = new Map<number, Conn>();
  /**
   * Everything in `conns` and `mirrors` that has a MAC, by it. Changed with those only: addOwn,
   * removeOwn, keepMirror, forgetMirror, setMac.
   */
  readonly byMac = new Map<string, Set<Conn>>();
  perIp = new Map<string, number>();
  /** Relay sockets by MAC and address (macKeyAt), so one address can't use up another's. */
  perMac = new Map<string, number>();
  readonly mirrors = new Set<Conn>();
  nextId = 1;
  lastStamp = 0;

  constructor(private readonly hub: HubCore) {}

  addOwn(conn: Conn): void {
    this.conns.set(conn.link, conn);
    if (conn.id) this.ownById.set(conn.id, conn);
    this.indexMac(conn);
  }

  removeOwn(conn: Conn): void {
    this.conns.delete(conn.link);
    if (this.ownById.get(conn.id) === conn) this.ownById.delete(conn.id);
    this.unindexMac(conn);
  }

  /** Gives a connection its MAC, and finds it by it from then on (withMac). */
  setMac(conn: Conn, mac: string): void {
    this.unindexMac(conn);
    putMac(conn, mac);
    this.indexMac(conn);
  }

  indexMac(conn: Conn): void {
    if (!conn.mac) return;
    const there = this.byMac.get(conn.mac);
    if (there) there.add(conn);
    else this.byMac.set(conn.mac, new Set([conn]));
  }

  unindexMac(conn: Conn): void {
    if (!conn.mac) return;
    const there = this.byMac.get(conn.mac);
    if (there?.delete(conn) && !there.size) this.byMac.delete(conn.mac);
  }

  /** The connections with this MAC, the other servers' too. */
  withMac(mac: string): Iterable<Conn> {
    return this.byMac.get(mac) ?? [];
  }

  relaysOf(mac: string): Conn[] {
    return [...this.withMac(mac)].filter((c) => c.kind === "po" && c.server === undefined);
  }

  /** Gives a login or relay socket of this server's its number and stamp. */
  number(conn: Conn): void {
    // takeOver has numbered one that was still waiting for its login.
    if (this.ownById.get(conn.id) === conn) this.ownById.delete(conn.id);
    conn.id = this.nextId++;
    this.ownById.set(conn.id, conn);
    // Later than any stamp seen, another server's too, whose clock may be ahead.
    conn.stamp = this.lastStamp = Math.max(this.hub.now(), this.lastStamp + 0.001);
  }

  /** Whether `a` came after `b`: every server says the same of any two. */
  newer(a: Conn, b: Conn): boolean {
    if (a.stamp !== b.stamp) return a.stamp > b.stamp;
    const self = this.hub.options.peers?.self ?? HOME;
    const [on, other] = [a.server ?? self, b.server ?? self];
    return on === other ? a.id > b.id : on > other;
  }

  /**
   * With the server full, frees a place for a newcomer whose address has `here` connections: one of
   * the address with the most, if that has more than CROWD and twice the newcomer's. So a few
   * addresses can't keep everyone else out. The oldest that hasn't said who it is goes, as a real
   * player's does so at once; with none, the address's newest. Whether there's a place now.
   */
  makeRoom(here: number): boolean {
    let crowd: string | undefined;
    let most = Math.max(CROWD, 2 * (here + 1));
    for (const [addrKey, n] of this.perIp)
      if (n > most) {
        most = n;
        crowd = addrKey;
      }
    if (crowd === undefined) return false;
    let goes: Conn | undefined;
    for (const conn of this.conns.values()) {
      if (conn.addrKey !== crowd) continue;
      goes = conn;
      if (!conn.mac) break;
    }
    if (!goes) return false;
    this.hub.kick(goes, "the server is full, and its address has the most connections");
    return true;
  }

  /** Every connection, the other servers' too. */
  *all(): Generator<Conn> {
    yield* this.conns.values();
    yield* this.mirrors;
  }

  /** One of this server's own connections, by its number. */
  own(id: number, kind: "ctl" | "po"): Conn | undefined {
    const conn = this.ownById.get(id);
    return conn?.kind === kind ? conn : undefined;
  }
}
