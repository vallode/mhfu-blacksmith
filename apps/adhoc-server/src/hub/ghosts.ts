import {
  type Kind,
  type Ghost,
  V1,
  IDENTITY,
  ghostName,
  sameV1Name,
  v1ToIdentity,
  OPAQUE,
  STATE,
  v1ToState,
  stateToV1,
  ghostSignature,
} from "../ghost.js";
import { rosterName } from "../hall.js";
import { HUB_MAC, BROADCAST_NUMBER } from "../protocol.js";
import { sameBytes } from "./bytes.js";
import { Conn, away } from "./conn.js";
import { ALIVE_PACKET } from "./constants.js";
import type { HubCore } from "./core.js";
import type { InterestOptions } from "./options.js";

/** A ghost state in the version it wasn't sent in, once a receiver has needed it (Ghosts.state). */
export interface Converted {
  payload?: Uint8Array;
}

/** How often a player's nearest-peers radius is worked out again. */
export const RADIUS_MS = 250;

/** A sender's identity goes to a player at most this often, unless it changes. */
export const IDENTITY_EVERY_MS = 2000;

/**
 * A player out of the village is sent a peer's state at most this often, unless
 * the peer changes place: the disc counts a peer online for 10 s after its last.
 */
export const AWAY_EVERY_MS = 3000;

/** A ghost state's move when Online is going off (with in_village 0), in either version. */
export const MOVE_GONE = 4;

/**
 * Datagrams between players: who gets each, village ghosts (ghost.ts) as interest and distance
 * allow and in the version each disc speaks.
 */
export class Ghosts {
  /** Counts broadcasts, so each reaches a socket once (fanOut). */
  private fans = 0;

  constructor(private readonly hub: HubCore) {}

  /** ALIVE_PACKET back to a disc's PDP socket, from the hub on the port it sent to, if due. */
  alive(conn: Conn, port: number): void {
    const every = this.hub.options.aliveEvery;
    if (!every) return;
    if (conn.aliveIn-- > 0) return;
    conn.aliveIn = every - 1;
    this.hub.outbox.datagram(HUB_MAC, port, conn, ALIVE_PACKET);
  }

  /** What a PDP socket's ghost packet says of it: its version, place and identity. */
  heard(conn: Conn, payload: Uint8Array, kind: Kind, ghost: Ghost | undefined): void {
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
      const owner = conn.server === undefined ? this.hub.sessions.voiceOf(conn) : undefined;
      const name = owner && rosterName(ghostName(payload, kind));
      if (name && !sameBytes(owner.hallName, name) && !this.hub.halls.tooMuchNews(owner)) {
        this.hub.federation.tell({ t: "hall", ...this.hub.sessions.loginRef(owner), name });
        owner.hallName = name;
        this.hub.halls.staleRoster(owner);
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
    if (this.hub.halls.tooMuchNews(this.hub.sessions.voiceOf(conn) ?? conn)) return;
    this.hub.federation.tell({
      t: "ghost",
      ...{ id: conn.id, version, identity: ghostTold?.gen === gen ? undefined : identity },
    });
    conn.ghostTold = { version, gen };
  }

  /** A PDP socket's identity, a new one if it's not the one it had. */
  identify(conn: Conn, identity: Uint8Array): void {
    if (sameBytes(conn.identity, identity)) return;
    conn.identity = identity.slice();
    conn.identityGen++;
  }

  /** To everyone else in the sender's group with the port open, once each however many share a MAC; once to each server with any, if the sender is ours. */
  fanOut(
    conn: Conn,
    dport: number,
    payload: Uint8Array,
    kind: Kind,
    ghost: Ghost | undefined,
  ): void {
    const group = this.hub.sessions.loginOf(conn)?.group;
    if (!group) return;
    let servers: Set<number> | undefined;
    const fan = ++this.fans;
    const converted: Converted = {};
    for (const member of group.members) {
      if (member.macNum === conn.macNum) continue;
      const target = this.hub.offsets.memberPdp(conn, member, dport, payload);
      // On a shared MAC, the socket there may be the other player's, in another group or none.
      if (!target || target.fanned === fan || !this.hub.sessions.isIn(target, group)) continue;
      target.fanned = fan;
      if (target.server !== undefined) {
        this.hub.relay.copies++;
        (servers ??= new Set()).add(target.server);
      } else this.route(conn, target, payload, kind, ghost, converted);
    }
    if (!servers || conn.server !== undefined) return;
    for (const server of servers)
      this.hub.federation.pass(server, conn, BROADCAST_NUMBER, dport, payload);
  }

  /**
   * One datagram to one PDP socket: in the version it speaks (as sent if it
   * hasn't said), as interest allows, with the sender's identity when due.
   * `converted` is shared by all the receivers of one datagram.
   */
  route(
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
        this.hub.totals.pdpSkipped++;
        return;
      }
      return this.deliver(from, to, payload);
    }
    // Away: no identities either; back in the village, the next ones come through again.
    if (away(to)) {
      if (ghost && this.awayDue(from, to, ghost)) this.state(from, to, payload, kind, converted);
      else this.hub.totals.pdpSkipped++;
      return;
    }
    if (this.hub.options.interest && to.ghost && ghost && !this.interested(from, to, ghost)) {
      this.hub.totals.pdpSkipped++;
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
    const now = this.hub.now();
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
    const now = this.hub.now();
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
    const interest = this.hub.options.interest;
    const mine = to.ghost;
    const theirs = from.ghost;
    if (interest?.max === undefined || !mine || !theirs) return false;
    if (theirs.stage !== mine.stage || !theirs.inVillage || !mine.inVillage) return false;
    const now = this.hub.now();
    if (now - to.radiusAt >= RADIUS_MS) this.radius(to, interest, now);
    const dx = theirs.x - mine.x;
    const dz = theirs.z - mine.z;
    return dx * dx + dz * dz > to.max2;
  }

  private deliver(from: Conn, to: Conn, payload: Uint8Array): void {
    if (to.closed) return;
    this.hub.relay.copies++;
    this.hub.totals.pdpDelivered++;
    this.hub.outbox.datagram(from.macRaw!, this.hub.offsets.portFor(from, to), to, payload);
  }

  /** Whether `to` should get this ghost packet of `from`'s now. */
  private interested(from: Conn, to: Conn, ghost: Ghost): boolean {
    const interest = this.hub.options.interest!;
    const now = this.hub.now();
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
    const group = this.hub.sessions.users.get(to.mac!)?.group;
    const d: number[] = [];
    if (group) {
      for (const member of group.members) {
        if (member.mac === to.mac) continue;
        const peer = this.hub.offsets.pdpFor(to, member.macNum, to.port)?.ghost;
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
}
