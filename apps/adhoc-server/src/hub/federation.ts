import { ghostKind, V1, STATE, readGhost, OPAQUE } from "../ghost.js";
import { addressKey } from "../link.js";
import {
  type PeerMessage,
  encodeFrame,
  CONTROL,
  DATAGRAM,
  decodeFrame,
  PTP,
  DELIVER,
} from "../peer-wire.js";
import { HOME } from "../peers.js";
import type { PingFigures, FarPlayer } from "../ping.js";
import { BROADCAST_NUMBER, macNumber, macBytes } from "../protocol.js";
import { isLinkAsk } from "./beacon.js";
import { EMPTY } from "./bytes.js";
import { Conn, isToldOf } from "./conn.js";
import { FORWARDS_PER_SECOND, BEACON_NUMBER, OUT, MEASURE_MS } from "./constants.js";
import type { HubCore } from "./core.js";
import type { Link } from "./options.js";
import { allow } from "./per-second.js";

/** Another server, and its players as this one knows them. */
export interface Peer {
  id: number;
  /** Its logins and relay sockets, by its numbers for them. */
  conns: Map<number, Conn>;
  /** The far ends of PTP connections to it, by streamKey. */
  streams: Map<string, Conn>;
}

export const streamKey = (stream: number, ours: boolean) => `${ours ? "ours" : "theirs"}:${stream}`;

export function newPeer(id: number): Peer {
  return { id, conns: new Map(), streams: new Map() };
}

/**
 * Linked servers (peers.ts): what they're told of this one's players, the mirrors kept of theirs,
 * and the frames between them (peer-wire.ts).
 */
export class Federation {
  /** The other servers there's a session with, and all their logins and relay sockets. */
  readonly peers = new Map<number, Peer>();
  /** Players other servers were asked to measure, by server and MAC, and who waits for it. */
  readonly measuring = new Map<string, ((figures?: PingFigures) => void)[]>();

  constructor(private readonly hub: HubCore) {}

  get isHome(): boolean {
    return (this.hub.options.peers?.self ?? HOME) === HOME;
  }

  /** Says something to every other server. */
  tell(message: PeerMessage): void {
    if (!this.peers.size) return;
    const frame = encodeFrame({ type: CONTROL, message });
    for (const id of this.peers.keys()) this.hub.options.peers!.send(id, frame);
  }

  tellOne(server: number, message: PeerMessage): void {
    this.hub.options.peers?.send(server, encodeFrame({ type: CONTROL, message }));
  }

  /** A datagram from one of our sockets, for another server to route to its own players. */
  pass(server: number, from: Conn, dmac: number, dport: number, payload: Uint8Array): void {
    const frame = { type: DATAGRAM, from: from.id, dmac, dport, payload } as const;
    this.hub.options.peers!.send(server, encodeFrame(frame));
  }

  /** What a player sent the beacon, to the home server, whose answers come back as DELIVER. */
  forward(conn: Conn, dport: number, payload: Uint8Array): void {
    if (!this.peers.has(HOME)) return;
    const login = this.hub.sessions.voiceOf(conn) ?? conn;
    if (allow(login, "forwards", FORWARDS_PER_SECOND, this.hub.now()))
      this.pass(HOME, conn, BEACON_NUMBER, dport, payload);
  }

  loginOfConn(conn: Conn) {
    const { id, name, product, ip, addr, stamp, hallName, languages } = conn;
    const hunter = conn.hunter ? this.hub.identities.hunterOf(conn.hunter) : undefined;
    const strangers = conn.strangers?.size ? [...conn.strangers] : undefined;
    const offsetHere = conn.offsetHere || undefined;
    return {
      ...{ id, mac: conn.mac!, name: name!, product: product!, ip, addr, stamp },
      ...{ hunter, hallName, languages, strangers, offsetHere },
    };
  }

  socketOfConn(conn: Conn) {
    const { id, port, addr, stamp, version, identity, says } = conn;
    const kind: "pdp" | "listen" | "rival" =
      conn.mode === "listen" ? "listen" : conn.mode === "rival" ? "rival" : "pdp";
    // Its player's port offset as known so far, if from sockets of this address: it settles a tie.
    const login = this.hub.sessions.voiceOf(conn);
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
      says,
    } as const;
  }

  /** What another server is told of a login's hunter in its hall, if anything is known. */
  hallOf(conn: Conn): PeerMessage[] {
    const { hallState: state, hallTaker: taker, quest, weapon, languages } = conn;
    if (!conn.group || !state || !taker) return [];
    // For how long, too: a party long in its quest isn't one just leaving for it (heldUp).
    const ago = (at?: number) => (at === undefined ? undefined : this.hub.now() - at);
    const [ref, outFor] = [this.hub.sessions.loginRef(conn), ago(conn.outAt)];
    const said: PeerMessage[] = [
      { t: "hall", ...ref, state, taker, outFor, quest, weapon, languages },
    ];
    if (conn.huntingAt !== undefined)
      said.push({ t: "hunting", ...ref, for: ago(conn.huntingAt), rejoins: conn.rejoins });
    return said;
  }

  /** There's a session with a server: it's told of everyone here. */
  peerUp(id: number): void {
    this.peerDown(id);
    this.peers.set(id, newPeer(id));
    const say = (message: PeerMessage) => this.tellOne(id, message);
    const logins = [...this.hub.registry.conns.values()].filter((c) => c.kind === "ctl" && c.mac);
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
      this.hallOf(conn).forEach(say);
    }
    for (const conn of this.hub.registry.conns.values())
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
    for (const conn of mirrors)
      this.hub.guard(undefined, () => this.hub.drop(conn, "server unlinked"));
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
        if (near?.mode === "ptp") this.hub.outbox.queue(near, frame.data);
        return;
      }
      case DATAGRAM: {
        const from = peer.conns.get(frame.from);
        if (from?.mode === "pdp" || from?.mode === "rival")
          this.passed(from, frame.dmac, frame.dport, frame.payload);
        return;
      }
      case DELIVER: {
        const to = this.hub.registry.own(frame.to, "po");
        if (to?.mode === "pdp" || to?.mode === "rival")
          this.hub.outbox.datagram(frame.mac, frame.port, to, frame.payload);
      }
    }
  }

  /** A datagram another server's player sent, to those of ours it's for. */
  private passed(from: Conn, dmac: number, dport: number, payload: Uint8Array): void {
    if (dmac === BEACON_NUMBER)
      return this.isHome && (from.mode === "pdp" || isLinkAsk(payload))
        ? this.hub.beacon.toBeacon(from, dport, payload)
        : undefined;
    if (from.mode !== "pdp") return;
    const kind = ghostKind(payload);
    const ghost = kind === V1 || kind === STATE ? readGhost(payload) : undefined;
    if (kind !== OPAQUE) this.hub.ghosts.heard(from, payload, kind, ghost);
    if (dmac === BROADCAST_NUMBER) return this.hub.ghosts.fanOut(from, dport, payload, kind, ghost);
    const target = this.hub.offsets.peerPdp(from, dmac, dport, payload);
    if (target && target.server === undefined && this.hub.sessions.together(from, target))
      this.hub.ghosts.route(from, target, payload, kind, ghost);
  }

  private peerMessage(peer: Peer, message: PeerMessage): void {
    switch (message.t) {
      case "login": {
        const { mac, name, product, ip, addr, stamp, hunter, strangers, offsetHere } = message;
        const { hallName, languages } = message;
        const conn = this.mirror(peer, "ctl", { id: message.id, mac, addr, stamp });
        Object.assign(conn, { name, product, ip, hallName, languages });
        for (const s of strangers ?? []) this.hub.sessions.rememberStranger(conn, addressKey(s));
        if (offsetHere) conn.offsetHere = true;
        if (hunter)
          this.isHome
            ? this.hub.identities.takeProof(conn, hunter)
            : this.hub.identities.proven(conn, hunter);
        const login = this.hub.sessions.users.get(mac);
        if (!login || this.hub.registry.newer(conn, login)) this.hub.sessions.users.set(mac, conn);
        this.hub.sessions.addLogin(conn);
        this.hub.sessions.displace(conn);
        this.hub.offsets.reoffset(conn);
        this.hub.relay.letIn(mac);
        this.hub.seats.settlePorts(mac);
        return;
      }
      case "strangers": {
        const conn = peer.conns.get(message.id);
        if (conn?.kind !== "ctl" || !conn.mac) return;
        const added = new Set<string>();
        for (const s of message.strangers) {
          const key = addressKey(s);
          this.hub.sessions.rememberStranger(conn, key);
          added.add(key);
        }
        conn.offset = message.offset;
        // Evict any local socket from these addresses that was let in before this message arrived.
        for (const po of this.hub.registry.relaysOf(conn.mac))
          if (po.addrKey !== undefined && added.has(po.addrKey) && !this.hub.sessions.loginOf(po))
            this.hub.kick(po, "its login ended");
        this.hub.offsets.reoffset(conn);
        return;
      }
      case "socket": {
        const { mac, addr, stamp, since, port, version, identity, offset, says } = message;
        const conn = this.mirror(peer, "po", { id: message.id, mac, addr, stamp });
        Object.assign(conn, {
          mode: message.kind,
          port,
          since: since ?? stamp,
          version,
          identity,
          says,
        });
        if (identity) conn.identityGen = 1;
        Object.assign(conn, { offset, offsetHere: offset !== undefined });
        // Of a player whose login is here: its address was looked up twice, with two answers.
        const login = this.hub.sessions.loginOf(conn);
        if (login?.server === undefined && login) {
          login.noRelay = false;
          login.relaySockets++;
        }
        this.hub.sessions.noteRelay(conn);
        this.hub.seats.place(conn);
        return;
      }
      case "says": {
        const { id, state, taker, group } = message;
        const conn = peer.conns.get(id);
        if (conn) conn.says = { state, taker, group };
        return;
      }
      case "logout": {
        const conn = peer.conns.get(message.id);
        if (conn) this.hub.drop(conn, message.replaced ? "logged in again" : "gone");
        return;
      }
      case "gone": {
        const conn = peer.conns.get(message.id);
        if (conn) this.hub.drop(conn, "gone");
        return;
      }
      case "join": {
        const conn = peer.conns.get(message.id);
        if (conn?.kind === "ctl" && !conn.group)
          this.hub.groups.join(conn, message.group, message.already);
        return;
      }
      case "leave": {
        const conn = peer.conns.get(message.id);
        if (conn) this.hub.groups.leave(conn, true);
        return;
      }
      case "offset": {
        const { mac, offset, id, here } = message;
        if (offset === undefined) return;
        const login =
          id !== undefined
            ? peer.conns.get(id)
            : (() => {
                const there = [...(this.hub.sessions.logins.get(mac) ?? [])].filter(
                  (l) => l.server === peer.id,
                );
                return there.length === 1 ? there[0] : undefined;
              })();
        if (login?.kind !== "ctl" || login.mac !== mac) return;
        login.offset = offset;
        if (here) login.offsetHere = true;
        this.hub.offsets.useOffsets(mac, macNumber(macBytes(mac)));
        return;
      }
      case "ghost": {
        const conn = peer.conns.get(message.id);
        if (!conn) return;
        conn.version = message.version;
        if (message.identity) this.hub.ghosts.identify(conn, message.identity);
        return;
      }
      case "hall": {
        const conn = this.hub.sessions.loginAt(message);
        const { name, state, taker, outFor, quest } = message;
        if (conn && name) this.hub.halls.inHall(conn, { name });
        if (conn && message.languages !== undefined) this.hub.halls.speaks(conn, message.languages);
        if (conn?.group && state !== undefined && taker)
          this.hub.halls.inHall(conn, { state, taker, outFor });
        // After the state, which may be the one that forgets the last quest.
        if (conn?.group && message.weapon) conn.weapon = message.weapon;
        if (conn?.group && quest) {
          // The ID alone, from its server, may come after the name the home gave it.
          const name = quest.name ?? (conn.quest?.id === quest.id ? conn.quest.name : undefined);
          conn.quest = { id: quest.id, name: name ?? this.hub.options.events?.nameOf(quest.id) };
          if (!name && conn.quest.name)
            this.tell({ t: "hall", ...this.hub.sessions.loginRef(conn), quest: conn.quest });
          this.hub.halls.staleRoster(conn);
        }
        if (!conn?.group || state === undefined || !taker) return;
        if (outFor !== undefined) {
          conn.outAt = this.hub.now() - outFor;
          this.hub.halls.staleRoster(conn);
        }
        return;
      }
      case "hunting": {
        const conn = this.hub.sessions.loginAt(message);
        if (conn?.hallState === OUT) conn.huntingAt ??= this.hub.now() - (message.for ?? 0);
        if (conn && message.rejoins !== undefined) conn.rejoins = message.rejoins;
        return;
      }
      case "told": {
        const conn = this.hub.sessions.loginAt(message);
        if (conn) conn.told = { ms: message.ms, at: this.hub.now() };
        return;
      }
      case "measure": {
        const { mac } = message;
        const conn = this.hub.sessions.users.get(mac);
        const answer = (figures?: PingFigures) =>
          this.tellOne(peer.id, { t: "measured", mac, figures });
        if (!conn || !this.hub.options.measure) return answer();
        this.hub.options.measure(this.hub.sessions.linksOf(conn)).then(answer, (error) => {
          this.hub.failed(error, undefined, "measure");
          answer();
        });
        return;
      }
      case "measured":
        return this.measured(`${peer.id}/${message.mac}`, message.figures);
      case "hunter": {
        // The home server knows: it said so, and may have thought again since.
        const conn = peer.conns.get(message.id);
        if (conn && !this.isHome) this.hub.identities.proven(conn, message.hunter);
        return;
      }
      case "proven": {
        const conn = this.hub.registry.own(message.id, "ctl");
        if (!conn || peer.id !== HOME) return;
        this.hub.identities.proven(conn, message.hunter);
        this.tell({ t: "hunter", id: conn.id, hunter: message.hunter });
        return;
      }
      case "chat": {
        const conn = peer.conns.get(message.id);
        if (conn) this.hub.chat.toGroup(conn, message.text);
        return;
      }
      case "say": {
        const conn = this.hub.registry.own(message.id, "ctl");
        if (conn) this.hub.chat.say(conn, message.text);
        return;
      }
      case "connect":
        return this.hub.ptp.connected(peer, message);
      case "accepted": {
        const far = peer.streams.get(streamKey(message.stream, true));
        const conn = far?.peer;
        if (!far || conn?.mode !== "connect") return;
        if (conn.timer !== undefined) this.hub.clearTimer(conn.timer);
        this.hub.ptp.connects.delete(this.hub.ptp.connectKey(conn));
        conn.mode = "ptp";
        far.port = message.port;
        this.hub.outbox.queue(conn, this.hub.ptp.ptpConnectFor(far, conn));
        if (conn.inbuf.length) this.hub.outbox.queue(far, conn.inbuf);
        conn.inbuf = EMPTY;
        return;
      }
      case "close": {
        const far = peer.streams.get(streamKey(message.stream, !message.ours));
        const conn = far?.peer;
        if (!far) return;
        if (conn?.mode !== "connect") return this.hub.drop(far, "closed");
        // No listener there after all: wait for one, as for one that was never there.
        conn.peer = undefined;
        far.peer = undefined;
        this.hub.drop(far, "closed");
        this.hub.ptp.connects.delete(this.hub.ptp.connectKey(conn));
        if (conn.timer !== undefined) this.hub.clearTimer(conn.timer);
        this.hub.ptp.awaitListener(conn);
        return;
      }
    }
  }

  farEnd(peer: Peer, stream: { id: number; ours: boolean }, mac: string, port: number) {
    const conn = new Conn("po", this.farLink({ server: peer.id, stream }));
    Object.assign(conn, { server: peer.id, stream, port });
    this.hub.registry.setMac(conn, mac);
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
    conn.openedAt = conn.heardAt = this.hub.now();
    this.hub.registry.setMac(conn, mac);
    this.hub.registry.lastStamp = Math.max(this.hub.registry.lastStamp, stamp);
    this.keepMirror(conn);
    return conn;
  }

  /** A mirror's link: to nowhere, but for a PTP connection's far end. */
  farLink({ server, stream }: { server?: number; stream?: Conn["stream"] }): Link {
    if (server === undefined || !stream) return { send() {}, close() {} };
    const { id, ours } = stream;
    return {
      send: (data) =>
        this.hub.options.peers?.send(server, encodeFrame({ type: PTP, stream: id, ours, data })),
      close: () => this.tellOne(server, { t: "close", stream: id, ours }),
    };
  }

  keepMirror(conn: Conn): void {
    this.hub.registry.mirrors.add(conn);
    this.hub.registry.indexMac(conn);
    const peer = this.peers.get(conn.server!)!;
    if (conn.stream) peer.streams.set(streamKey(conn.stream.id, conn.stream.ours), conn);
    else peer.conns.set(conn.id, conn);
  }

  forgetMirror(conn: Conn): void {
    this.hub.registry.mirrors.delete(conn);
    this.hub.registry.unindexMac(conn);
    const peer = this.peers.get(conn.server!);
    if (conn.stream) peer?.streams.delete(streamKey(conn.stream.id, conn.stream.ours));
    else peer?.conns.delete(conn.id);
  }

  /**
   * What another server measures of a player; undefined if it can't, or says nothing in
   * MEASURE_MS (one that hands over to its next release meanwhile doesn't). Asked again
   * meanwhile, both have the first's answer and its deadline.
   */
  async measureFar({ server, mac }: FarPlayer): Promise<PingFigures | undefined> {
    if (!this.hub.options.peers?.measures(server)) return undefined;
    return new Promise((resolve) => {
      const key = `${server}/${mac}`;
      const waiting = this.measuring.get(key);
      // Asked already: the one answer is for both.
      if (waiting) return void waiting.push(resolve);
      const timer = this.hub.setTimer(() => this.measured(key), MEASURE_MS);
      this.measuring.set(key, [() => this.hub.clearTimer(timer), resolve]);
      this.tellOne(server, { t: "measure", mac });
    });
  }

  measured(key: string, figures?: PingFigures): void {
    const waiting = this.measuring.get(key);
    this.measuring.delete(key);
    for (const done of waiting ?? []) done(figures);
  }
}
