import { DEFAULT_OFFSET, fits, relayPort, gamePort, bridgedPort, offsetOf } from "../ports.js";
import { HUB_GROUP } from "../protocol.js";
import { Conn, ownAddress, who } from "./conn.js";
import type { HubCore } from "./core.js";

/**
 * A port of a player's, as another's PPSSPP numbers it: less the one's port offset, plus the
 * other's (ports.ts). Unchanged while either isn't known, or they're the same.
 */
export function translated(port: number, from: number | undefined, to: number | undefined): number {
  if (from === undefined || to === undefined || from === to) return port;
  return relayPort(gamePort(port, from), to);
}

/**
 * Players' PPSSPP port offsets (../ports.ts), and finding the socket a datagram or PTP connect is
 * for by them.
 */
export class PortOffsets {
  /**
   * The PPSSPP port offsets of each MAC with a PDP socket open (ports.ts): its logins', each once, the
   * oldest login's first. More than one only on a shared MAC.
   */
  offsets = new Map<number, number[]>();

  constructor(private readonly hub: HubCore) {}

  /** The port offset (ports.ts) a relay socket's player has: of a PDP one, what it's kept with. */
  offsetFor(conn: Conn): number | undefined {
    if (conn.mode === "pdp") return conn.offset;
    return this.hub.sessions.loginOf(conn)?.offset ?? this.offsets.get(conn.macNum)?.[0];
  }

  /** A port of `from`'s, as `to`'s PPSSPP numbers it. */
  portFor(from: Conn, to: Conn): number {
    return translated(from.port, this.offsetFor(from), this.offsetFor(to));
  }

  /**
   * The relay socket of a MAC's that what `from` sends it is for, as `at` finds it by the MAC's port
   * offset. On a shared MAC with two offsets each has its own ports, so there may be two: the one
   * who'd keep the port were it the same (keeps), of those `from` may reach.
   */
  pick(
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
      if (!socket || this.offsetFor(socket) !== offset || !this.hub.sessions.together(from, socket))
        continue;
      if (!best || !this.hub.seats.keeps(best, socket)) best = socket;
    }
    return best;
  }

  /** The PDP socket of a MAC's that a datagram `from` sends to `port` (in `from`'s numbering) reaches. */
  pdpFor(from: Conn, mac: number, port: number): Conn | undefined {
    return this.pick(from, mac, (offset) =>
      this.hub.seats.pdps.get(mac)?.get(translated(port, from.offset, offset)),
    );
  }

  /** As pdpFor, for what players send each other (pdpAt). */
  peerPdp(from: Conn, mac: number, port: number, payload: Uint8Array): Conn | undefined {
    return this.pick(from, mac, (offset) => this.pdpAt(from, mac, offset, port, payload));
  }

  /** As peerPdp, for a broadcast to one of a group: on a shared MAC, that login's own. */
  memberPdp(from: Conn, member: Conn, port: number, payload: Uint8Array): Conn | undefined {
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
    const sockets = this.hub.seats.pdps.get(mac);
    if (!sockets) return undefined;
    const there = sockets.get(translated(port, from.offset, offset));
    if (there) return there;
    const bridged = bridgedPort(gamePort(port, from.offset ?? 0), payload);
    return bridged === undefined ? undefined : sockets.get(relayPort(bridged, offset ?? 0));
  }

  /** The listener a PTP connect is for. */
  listenerFor(conn: Conn): Conn | undefined {
    const mine = this.offsetFor(conn);
    return this.pick(conn, conn.dmacNum, (offset) =>
      this.hub.seats.listeners.get(`${conn.dmac}:${translated(conn.dport, mine, offset)}`),
    );
  }

  /**
   * The port offsets of the logins on a login's or relay socket's MAC again, from the PDP sockets
   * open now: each login's own, so nobody who knows a player's MAC can move theirs.
   */
  reoffset({ mac, macNum }: Conn): void {
    const sockets = [...(this.hub.seats.pdps.get(macNum)?.values() ?? [])];
    for (const login of this.hub.sessions.logins.get(mac!) ?? []) this.readOffset(login, sockets);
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
    // Kept as they close: an offset can't change while its player is logged in.
    login.ownZero ||= own.some((po) => fits(po.port, 0) && !fits(po.port, DEFAULT_OFFSET));
    login.nearDefault ||= sockets.some(
      (po) =>
        fits(po.port, DEFAULT_OFFSET) &&
        !fits(po.port, 0) &&
        this.hub.sessions.maybeCarriers(po, login),
    );
    if (!here && login.offsetHere) return; // closed for now
    // What another address's sockets said doesn't count from here on, not even to settle a tie; what
    // these said of the login before this one, or on another server, does.
    let known = here && !login.offsetHere ? own.find((po) => po.offsetHere)?.offset : login.offset;
    // But for the default, over 0, as said near it: a carrier's player may have the game's 10000 alone
    // here, which at the default is the hall's port at 0. Not once one of these could only be at 0.
    if (here && !known && login.nearDefault && !login.ownZero) known = DEFAULT_OFFSET;
    const from = here ? own : sockets.filter((po) => this.hub.sessions.loginOf(po) === login);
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
    this.hub.federation.tell({
      t: "offset",
      mac: login.mac!,
      id: login.id,
      offset,
      here: login.offsetHere || undefined,
    });
    if (changed)
      this.hub.journal.logSession(
        login,
        () => `offset ${who(login)}: PPSSPP port offset ${offset}`,
      );
  }

  /** Puts a MAC's logins' port offsets to use, on its PDP sockets and for what's sent to it. */
  useOffsets(mac: string, macNum: number): void {
    const ports = this.hub.seats.pdps.get(macNum);
    if (!ports) return void this.offsets.delete(macNum);
    const sockets = [...ports.values()];
    // If a login's server is an older release that never sends `offset` for sockets it only
    // mirrors, read a transient offset from its currently-open own sockets without persisting it.
    const effective = (login: Conn): number | undefined => {
      if (login.offset !== undefined || login.server === undefined) return login.offset;
      const own = sockets.filter((po) => po.port !== 0 && ownAddress(po, login));
      return own.length ? offsetOf(own.map((po) => po.port)) : undefined;
    };
    const logins = [...(this.hub.sessions.logins.get(mac) ?? [])].sort((a, b) =>
      this.hub.registry.newer(a, b) ? 1 : -1,
    );
    const offsetOfLogin = new Map(logins.map((l) => [l, effective(l)]));
    for (const po of sockets) {
      const login = this.hub.sessions.loginOf(po);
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
}
