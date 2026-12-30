import { addressKey } from "../link.js";
import type { PeerHunter } from "../peer-wire.js";
import { Conn, type Group, macKeyAt } from "./conn.js";
import { INIT_LIMIT_MS, PTP_CONNECT_LIMIT_MS } from "./constants.js";
import type { HubCore } from "./core.js";
import { newPeer } from "./federation.js";
import type { Vouch } from "./identities.js";
import { increment } from "./maps.js";
import type { Link } from "./options.js";
import type { AddressRates } from "./throttle.js";

/**
 * What of a Conn means something only in its own process, so the next one isn't told
 * (Hub.handOver): its link and timers, its output (sent first), its group (which lists its
 * members), what it was last given of each sender, which is only sent again, and whether it may
 * go by its name, worked out again. Any other field goes along by itself; one added to Conn that
 * can't be copied has to be named here.
 */
export const OWN = [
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
export type ConnState = Omit<Conn, (typeof OWN)[number] | "peer" | "pactSocket" | "cameFrom"> & {
  peer?: number;
  pactSocket?: { conn: number; port: number };
};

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
  totals: HubCore["totals"];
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

/**
 * Handing the hub's state to another process, and going on from one (../handover.ts).
 */
export class Handover {
  constructor(private readonly hub: HubCore) {}

  /**
   * Everything this hub knows, and each connection's link in the order of the state's
   * `conns`. From then on this hub knows none of them: they're the next process's.
   */
  handOver(): { state: HubState; links: Link[] } {
    this.hub.outbox.flushAll(); // output isn't part of the state
    // Nor is what other servers were asked to measure: who waits for it goes without.
    for (const key of [...this.hub.federation.measuring.keys()]) this.hub.federation.measured(key);
    const conns = [...this.hub.registry.conns.values()];
    const mirrors = [...this.hub.registry.mirrors];
    const at = new Map([...conns, ...mirrors].map((conn, k) => [conn, k]));
    const places = (some: Iterable<Conn>) =>
      [...some].map((conn) => at.get(conn)).filter((k) => k !== undefined);
    const copy = (conn: Conn): ConnState => {
      if (conn.timer !== undefined) this.hub.clearTimer(conn.timer);
      if (conn.initTimer !== undefined) this.hub.clearTimer(conn.initTimer);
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
      peers: [...this.hub.federation.peers.keys()],
      hunters: this.hub.identities.hunters,
      vouches: this.hub.identities.vouches,
      nameTold: this.hub.identities.nameTold,
      rates: this.hub.throttle.rates,
      nextId: this.hub.registry.nextId,
      nextStream: this.hub.ptp.nextStream,
      groups: [...this.hub.groups.groups.values()].map((g) => ({
        ...g,
        members: places(g.members),
      })),
      users: [...this.hub.sessions.users].flatMap(([mac, conn]) =>
        at.has(conn) ? [[mac, at.get(conn)!] as [string, number]] : [],
      ),
      offsets: new Map(
        [...this.hub.offsets.offsets].map(([mac, offsets]) => [mac, offsets.at(-1)!]),
      ),
      held: places(this.hub.relay.held),
      connects: places(this.hub.ptp.connects.values()),
      nextIp: this.hub.sessions.nextIp,
      welcomed: this.hub.chat.welcomed,
      totals: { ...this.hub.totals },
      loginsOf: this.hub.sessions.loginsOf,
      relayHelped: this.hub.chat.relayHelped,
    };
    this.hub.registry.conns.clear();
    this.hub.registry.mirrors.clear();
    this.hub.registry.ownById.clear();
    this.hub.registry.byMac.clear();
    this.hub.federation.peers.clear();
    return { state, links: conns.map((conn) => conn.link) };
  }

  /**
   * Goes on from another process's hub: its state, and a link for each of its `conns`. This
   * hub is new, with nothing on it. One whose socket didn't make it is then `closed`, as ever.
   */
  takeOver(state: HubState, links: Link[]): void {
    for (const id of state.peers ?? []) this.hub.federation.peers.set(id, newPeer(id));
    const states = [...state.conns, ...(state.mirrors ?? [])];
    const conns = states.map(({ peer: _peer, pactSocket: _pactSocket, ...plain }, k) =>
      Object.assign(new Conn(plain.kind, links[k] ?? this.hub.federation.farLink(plain)), plain),
    );
    for (const conn of conns) {
      conn.cameFrom(conn.addr);
      // An older release's are the addresses themselves.
      if (conn.strangers) conn.strangers = new Set([...conn.strangers].map(addressKey));
    }
    this.hub.registry.nextId = state.nextId ?? 1;
    this.hub.ptp.nextStream = state.nextStream ?? 1;
    for (const [id, hunter] of state.hunters ?? []) this.hub.identities.hunters.set(id, hunter);
    states.forEach(({ peer, pactSocket }, k) => {
      const conn = conns[k]!;
      if (peer !== undefined) conn.peer = conns[peer];
      if (pactSocket) conn.pactSocket = { conn: conns[pactSocket.conn]!, port: pactSocket.port };
      // One from before the servers were linked has neither.
      conn.id ||= this.hub.registry.nextId++;
      conn.stamp ||= conn.openedAt;
      this.hub.registry.lastStamp = Math.max(this.hub.registry.lastStamp, conn.stamp);
      if (conn.server !== undefined) {
        this.hub.federation.keepMirror(conn);
        return;
      }
      this.hub.registry.addOwn(conn);
      if (conn.addrKey !== undefined) increment(this.hub.registry.perIp, conn.addrKey);
      if (conn.counted && conn.mac) increment(this.hub.registry.perMac, macKeyAt(conn));
      if (conn.waitingFor) this.hub.relay.awaitLogin(conn);
      if (conn.mode === "pdp") this.hub.seats.portsOf(conn.macNum).set(conn.port, conn);
      if (conn.mode === "listen") this.hub.seats.listeners.set(`${conn.mac}:${conn.port}`, conn);
      if (conn.mode === "rival") {
        const rivals = this.hub.seats.rivals.get(conn.mac!) ?? new Set();
        this.hub.seats.rivals.set(conn.mac!, rivals.add(conn));
      }
    });
    for (const { members, ...rest } of state.groups) {
      const group: Group = { ...rest, members: new Set(members.map((k) => conns[k]!)) };
      this.hub.groups.groups.set(group.key, group);
      for (const member of group.members) {
        if (group.hall >= 0) increment(this.hub.halls.hallHunters, group.game);
        member.group = group;
        member.groupAt ||= this.hub.now(); // an older release's state doesn't say
      }
    }
    for (const [mac, k] of state.users) this.hub.sessions.users.set(mac, conns[k]!);
    // In the order they logged in.
    for (const conn of [...conns].sort((a, b) => a.stamp - b.stamp))
      if (conn.kind === "ctl" && conn.mac) this.hub.sessions.addLogin(conn);
    // Now that logins are indexed, place mirrors using the same stays() rule as live traffic.
    for (const conn of [...this.hub.registry.mirrors]) this.hub.seats.place(conn);
    states.forEach((old, k) => {
      const conn = conns[k]!;
      if ("offsetHere" in old || conn.kind !== "ctl") return;
      // An older release's: what it had read settles a tie, if no more.
      if (conn.mac && this.hub.sessions.users.get(conn.mac) === conn)
        conn.offset ??= state.offsets.get(conn.macNum);
      conn.offsetHere = conn.offset !== undefined;
    });
    for (const ports of this.hub.seats.pdps.values())
      this.hub.offsets.reoffset([...ports.values()][0]!);
    for (const [mac, times] of state.loginsOf ?? []) this.hub.sessions.loginsOf.set(mac, times);
    for (const [mac, at] of state.relayHelped ?? []) this.hub.chat.relayHelped.set(mac, at);
    // Optional too: an older release's state has none of these.
    for (const [mac, vouch] of state.vouches ?? []) this.hub.identities.vouches.set(mac, vouch);
    for (const [mac, at] of state.nameTold ?? []) this.hub.identities.nameTold.set(mac, at);
    for (const [addrKey, rates] of state.rates ?? []) this.hub.throttle.rates.set(addrKey, rates);
    for (const k of state.held) {
      this.hub.relay.held.add(conns[k]!);
      const { addrKey } = conns[k]!;
      if (addrKey !== undefined) increment(this.hub.relay.heldPerIp, addrKey);
    }
    for (const k of state.connects)
      this.hub.ptp.connects.set(this.hub.ptp.connectKey(conns[k]!), conns[k]!);
    this.hub.sessions.nextIp = state.nextIp;
    for (const [mac, when] of state.welcomed) this.hub.chat.welcomed.set(mac, when);
    Object.assign(this.hub.totals, state.totals);
    // The timers again, for what's left of each.
    const now = this.hub.now();
    for (const conn of conns) {
      if (conn.kind !== "po" || conn.server !== undefined) continue;
      if (conn.mode === "init" && !this.hub.relay.held.has(conn))
        this.hub.relay.awaitInit(conn, Math.max(0, conn.openedAt + INIT_LIMIT_MS - now));
      else if (conn.mode === "connect") {
        if (this.hub.ptp.connects.get(this.hub.ptp.connectKey(conn)) === conn)
          this.hub.ptp.awaitAccept(conn, conn.connectAt! + PTP_CONNECT_LIMIT_MS - now);
        else this.hub.ptp.awaitListener(conn);
      }
    }
    // A release before handBack forgot a player whose MAC another had shared: logged in again
    // here, and the relay sockets that waited let in. Last, as those start timers of their own.
    for (const { kind, mac } of conns) {
      if (kind !== "ctl" || !mac || this.hub.sessions.users.has(mac)) continue;
      const login = this.hub.sessions.newestLogin(mac);
      if (!login) continue;
      this.hub.sessions.users.set(mac, login);
      this.hub.relay.letIn(mac);
    }
  }
}
