/**
 * The gateway's core: one game's ad hoc server and relay, over connections
 * that each carry one of PPSSPP's streams (see protocol.ts). It knows nothing
 * of WebSockets or Durable Objects: gateway.ts feeds it messages, and the
 * tests feed it bytes.
 *
 * What it adds to a stock PRO server + aemu_postoffice pair:
 * - Fan-out: a PDP datagram sent to the broadcast MAC (ff:ff:ff:ff:ff:ff)
 *   goes to everyone else in the sender's group who has that port open. A
 *   stock PPSSPP sends a broadcast as one datagram per peer; the fork's
 *   WebSocket transport sends it once.
 * - Interest (optional): Whetstone's village ghost packets go to each player
 *   at full rate only from its nearest peers; the rest at most every so often.
 * - Batching (optional): what a connection is sent within flushMs goes out as
 *   one message.
 */

import {
  BROADCAST,
  CTL_C2S_SIZE,
  GROUP_LEN,
  INIT_PDP,
  INIT_PDP_UNRELIABLE,
  INIT_PTP_ACCEPT,
  INIT_PTP_CONNECT,
  INIT_PTP_LISTEN,
  INIT_SIZE,
  NICKNAME_LEN,
  OPCODE_CHAT,
  OPCODE_CONNECT,
  OPCODE_DISCONNECT,
  OPCODE_LOGIN,
  OPCODE_PING,
  OPCODE_SCAN,
  OPCODE_SCAN_COMPLETE,
  PDP_BLOCK_MAX,
  PDP_HEADER,
  bssidPacket,
  chatPacket,
  concat,
  connectPacket,
  disconnectPacket,
  fieldText,
  groupBssid,
  macBytes,
  macKey,
  pdpHeader,
  ptpConnectPacket,
  scanPacket,
} from "./protocol.js";
import { type Ghost, readGhost, ghostSignature } from "./ghost.js";

/** One connection's transport, as the hub sees it. */
export interface Link {
  send(data: Uint8Array): void;
  close(code: number, reason: string): void;
  /** Keeps what the hub needs to rebuild this connection after the object sleeps. */
  save(state: Saved): void;
}

export type Saved =
  | { kind: "ctl"; mac?: string; name?: string; product?: string; ip?: number; group?: string }
  | {
      kind: "po";
      mode: PoMode;
      mac?: string;
      port?: number;
      dmac?: string;
      dport?: number;
    };

type PoMode = "init" | "pdp" | "listen" | "connect" | "ptp";

export interface HubOptions {
  /** Batch what a connection is sent for this long (0: send each at once). */
  flushMs: number;
  /** Village ghost interest management; off when undefined. */
  interest?: InterestOptions;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface InterestOptions {
  /** Each player gets every packet of its nearest this many peers in the same place. */
  nearest: number;
  /** ... and of the others one every this many ms, or when they change what they do. */
  farEveryMs: number;
}

export interface Counters {
  msgsIn: number;
  bytesIn: number;
  msgsOut: number;
  bytesOut: number;
}

interface Group {
  name: Uint8Array;
  text: string;
  bssid: Uint8Array;
  members: Set<Conn>;
}

const EMPTY = new Uint8Array(0);
const PTP_CONNECT_RETRIES = 8;
const PTP_CONNECT_RETRY_MS = 250;
const PTP_ACCEPT_WAIT_MS = 20000;
/** How often a player's nearest-peers radius is worked out again. */
const RADIUS_MS = 250;

class Conn {
  inbuf: Uint8Array = EMPTY;
  out: Uint8Array[] = [];
  outBytes = 0;
  counters: Counters = { msgsIn: 0, bytesIn: 0, msgsOut: 0, bytesOut: 0 };
  closed = false;
  // ctl
  mac?: string;
  macRaw?: Uint8Array;
  name?: Uint8Array;
  product?: string;
  ip = 0;
  group?: Group;
  // po
  mode: PoMode = "init";
  port = 0;
  dmac?: string;
  dport = 0;
  peer?: Conn;
  retries = 0;
  timer?: unknown;
  ghost?: Ghost;
  radius2 = Infinity;
  radiusAt = -Infinity;
  sentAt?: Map<Conn, { at: number; sig: number }>;

  constructor(
    readonly kind: "ctl" | "po",
    readonly link: Link,
  ) {}
}

export class Hub {
  private conns = new Map<Link, Conn>();
  private users = new Map<string, Conn>();
  private groups = new Map<string, Group>();
  private pdps = new Map<string, Conn>();
  private listeners = new Map<string, Conn>();
  private connects = new Map<string, Conn>();
  private pending = new Set<Conn>();
  private flushTimer: unknown;
  private nextIp = 1;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  readonly totals = {
    msgsIn: 0,
    bytesIn: 0,
    msgsOut: 0,
    bytesOut: 0,
    pdpIn: 0,
    pdpBroadcasts: 0,
    pdpDelivered: 0,
    pdpSkipped: 0,
  };

  constructor(private readonly options: HubOptions) {
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer =
      options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  open(kind: "ctl" | "po", link: Link): void {
    const conn = new Conn(kind, link);
    this.conns.set(link, conn);
    link.save(kind === "ctl" ? { kind } : { kind, mode: "init" });
  }

  /** Rebuilds a connection the object had before it slept. */
  restore(link: Link, saved: Saved): void {
    const conn = new Conn(saved.kind, link);
    this.conns.set(link, conn);
    if (saved.kind === "ctl") {
      if (!saved.mac || !saved.name || !saved.product) return;
      this.login(conn, saved.mac, hexBytes(saved.name), saved.product, saved.ip);
      if (saved.group) this.join(conn, saved.group, false);
      return;
    }
    conn.mode = saved.mode;
    if (saved.mode === "init" || !saved.mac) return;
    conn.mac = saved.mac;
    conn.macRaw = macBytes(saved.mac);
    conn.port = saved.port ?? 0;
    conn.dmac = saved.dmac;
    conn.dport = saved.dport ?? 0;
    const key = `${conn.mac}:${conn.port}`;
    if (conn.mode === "pdp") this.pdps.set(key, conn);
    else if (conn.mode === "listen") this.listeners.set(key, conn);
    else if (conn.mode === "connect") this.connects.set(this.connectKey(conn), conn);
    else if (conn.mode === "ptp") {
      // Either end of a pair: find the other by its keys.
      for (const other of this.conns.values()) {
        if (
          other !== conn &&
          other.mode === "ptp" &&
          other.mac === conn.dmac &&
          other.port === conn.dport &&
          other.dmac === conn.mac &&
          other.dport === conn.port
        ) {
          conn.peer = other;
          other.peer = conn;
        }
      }
    }
  }

  data(link: Link, data: Uint8Array): void {
    const conn = this.conns.get(link);
    if (!conn || conn.closed) return;
    conn.counters.msgsIn++;
    conn.counters.bytesIn += data.length;
    this.totals.msgsIn++;
    this.totals.bytesIn += data.length;
    conn.inbuf = conn.inbuf.length ? concat([conn.inbuf, data]) : data;
    if (conn.kind === "ctl") this.ctl(conn);
    else this.po(conn);
  }

  /** The other end closed it. */
  closed(link: Link): void {
    const conn = this.conns.get(link);
    if (conn) this.drop(conn);
  }

  // The PRO ad hoc control protocol.

  private ctl(conn: Conn): void {
    while (conn.inbuf.length && !conn.closed) {
      const op = conn.inbuf[0];
      const size = CTL_C2S_SIZE[op];
      if (size === undefined) return this.kick(conn, `unknown opcode ${op}`);
      if (conn.inbuf.length < size) return;
      const packet = conn.inbuf.subarray(0, size);
      conn.inbuf = conn.inbuf.subarray(size);
      if (!conn.mac && op !== OPCODE_LOGIN) return this.kick(conn, "not logged in");
      switch (op) {
        case OPCODE_PING:
          break;
        case OPCODE_LOGIN: {
          const mac = macKey(packet, 1);
          const name = packet.slice(1 + 6, 1 + 6 + NICKNAME_LEN);
          name[NICKNAME_LEN - 1] = 0;
          const product = new TextDecoder().decode(packet.subarray(1 + 6 + NICKNAME_LEN));
          if (
            conn.mac ||
            !/^[A-Z0-9]{9}$/.test(product) ||
            mac === BROADCAST ||
            mac === "000000000000" ||
            name[0] === 0
          ) {
            return this.kick(conn, "bad login");
          }
          this.login(conn, mac, name, product);
          this.saveCtl(conn);
          break;
        }
        case OPCODE_CONNECT: {
          const group = packet.subarray(1, 1 + GROUP_LEN);
          let k = 0;
          for (; k < GROUP_LEN && group[k] !== 0; k++) {
            const c = group[k];
            const ok =
              (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
            if (!ok) return this.kick(conn, "bad group name");
          }
          if (conn.group) return this.kick(conn, "already in a group");
          this.join(conn, fieldText(packet, 1, GROUP_LEN), true);
          this.saveCtl(conn);
          break;
        }
        case OPCODE_DISCONNECT:
          if (!conn.group) return this.kick(conn, "not in a group");
          this.leave(conn);
          this.saveCtl(conn);
          break;
        case OPCODE_SCAN:
          if (conn.group) return this.kick(conn, "scan in a group");
          for (const group of this.groups.values())
            this.queue(conn, scanPacket(group.name, group.bssid));
          this.queue(conn, Uint8Array.of(OPCODE_SCAN_COMPLETE));
          break;
        case OPCODE_CHAT:
          if (conn.group) {
            const message = packet.slice(1, 65);
            message[63] = 0;
            for (const peer of conn.group.members) {
              if (peer !== conn) this.queue(peer, chatPacket(message, conn.name!));
            }
          }
          break;
      }
    }
  }

  private login(conn: Conn, mac: string, name: Uint8Array, product: string, ip?: number): void {
    conn.mac = mac;
    conn.macRaw = macBytes(mac);
    conn.name = name;
    conn.product = product;
    conn.ip = ip ?? 0x0a000000 | this.nextIp++;
    this.nextIp = Math.max(this.nextIp, (conn.ip & 0xffffff) + 1);
    // A stock server keeps both and warns; the newer login is the one that's reachable.
    this.users.set(mac, conn);
  }

  private join(conn: Conn, text: string, announce: boolean): void {
    let group = this.groups.get(text);
    if (!group) {
      const name = new Uint8Array(GROUP_LEN);
      name.set(new TextEncoder().encode(text).subarray(0, GROUP_LEN));
      group = { name, text, bssid: groupBssid(text), members: new Set() };
      this.groups.set(text, group);
    }
    if (announce) {
      for (const peer of group.members) {
        this.queue(peer, connectPacket(conn.name!, conn.macRaw!, conn.ip));
        this.queue(conn, connectPacket(peer.name!, peer.macRaw!, peer.ip));
      }
    }
    group.members.add(conn);
    conn.group = group;
    if (announce) this.queue(conn, bssidPacket(group.bssid));
  }

  private leave(conn: Conn): void {
    const group = conn.group;
    if (!group) return;
    group.members.delete(conn);
    conn.group = undefined;
    for (const peer of group.members) this.queue(peer, disconnectPacket(conn.ip));
    if (group.members.size === 0) this.groups.delete(group.text);
  }

  private saveCtl(conn: Conn): void {
    conn.link.save({
      kind: "ctl",
      mac: conn.mac,
      name: conn.name && bytesHex(conn.name.subarray(0, conn.name.indexOf(0) + 1 || undefined)),
      product: conn.product,
      ip: conn.ip,
      group: conn.group?.text,
    });
  }

  // aemu_postoffice's relay protocol.

  private po(conn: Conn): void {
    if (conn.mode === "init") {
      if (conn.inbuf.length < INIT_SIZE) return;
      const init = conn.inbuf.subarray(0, INIT_SIZE);
      conn.inbuf = conn.inbuf.subarray(INIT_SIZE);
      const view = new DataView(init.buffer, init.byteOffset, INIT_SIZE);
      const type = view.getInt32(0, true);
      conn.mac = macKey(init, 4);
      conn.macRaw = macBytes(conn.mac);
      conn.port = view.getUint16(12, true);
      conn.dmac = macKey(init, 14);
      conn.dport = view.getUint16(22, true);
      const key = `${conn.mac}:${conn.port}`;
      switch (type) {
        case INIT_PDP:
        case INIT_PDP_UNRELIABLE:
          this.replace(this.pdps, key, conn);
          conn.mode = "pdp";
          break;
        case INIT_PTP_LISTEN:
          this.replace(this.listeners, key, conn);
          conn.mode = "listen";
          break;
        case INIT_PTP_CONNECT:
          conn.mode = "connect";
          this.ptpConnect(conn);
          return;
        case INIT_PTP_ACCEPT:
          this.ptpAccept(conn);
          break;
        default:
          return this.kick(conn, `bad init type ${type}`);
      }
      this.savePo(conn);
    }
    if (conn.mode === "pdp") this.pdp(conn);
    else if (conn.mode === "ptp" && conn.peer && conn.inbuf.length) {
      // PTP data goes through as it came: the client frames its blocks.
      this.queue(conn.peer, conn.inbuf);
      conn.inbuf = EMPTY;
    }
  }

  private replace(map: Map<string, Conn>, key: string, conn: Conn): void {
    const old = map.get(key);
    map.set(key, conn);
    if (old && old !== conn) this.kick(old, "replaced");
  }

  private connectKey(conn: Conn): string {
    return `${conn.mac}:${conn.port}>${conn.dmac}:${conn.dport}`;
  }

  private ptpConnect(conn: Conn): void {
    if (conn.closed) return;
    const listener = this.listeners.get(`${conn.dmac}:${conn.dport}`);
    if (!listener) {
      // A stock server waits up to 2 s for the listener.
      if (conn.retries++ < PTP_CONNECT_RETRIES) {
        conn.timer = this.setTimer(() => this.ptpConnect(conn), PTP_CONNECT_RETRY_MS);
        return;
      }
      return this.kick(conn, "no listener");
    }
    this.replace(this.connects, this.connectKey(conn), conn);
    this.savePo(conn);
    this.queue(listener, ptpConnectPacket(conn.macRaw!, conn.port));
    conn.timer = this.setTimer(() => {
      if (conn.mode === "connect") this.kick(conn, "not accepted");
    }, PTP_ACCEPT_WAIT_MS);
  }

  private ptpAccept(conn: Conn): void {
    const key = `${conn.dmac}:${conn.dport}>${conn.mac}:${conn.port}`;
    const other = this.connects.get(key);
    if (!other || other.mode !== "connect") return this.kick(conn, "no connect to accept");
    this.connects.delete(key);
    if (other.timer !== undefined) this.clearTimer(other.timer);
    conn.mode = "ptp";
    other.mode = "ptp";
    conn.peer = other;
    other.peer = conn;
    this.queue(other, ptpConnectPacket(conn.macRaw!, conn.port));
    this.queue(conn, ptpConnectPacket(other.macRaw!, other.port));
    this.savePo(other);
    // What the connecting end sent before it was accepted.
    if (other.inbuf.length) {
      this.queue(conn, other.inbuf);
      other.inbuf = EMPTY;
    }
  }

  private savePo(conn: Conn): void {
    conn.link.save({
      kind: "po",
      mode: conn.mode,
      mac: conn.mac,
      port: conn.port,
      dmac: conn.dmac,
      dport: conn.dport,
    });
  }

  private pdp(conn: Conn): void {
    while (conn.inbuf.length >= PDP_HEADER && !conn.closed) {
      const view = new DataView(conn.inbuf.buffer, conn.inbuf.byteOffset, PDP_HEADER);
      const size = view.getUint32(10, true);
      if (size > PDP_BLOCK_MAX * 2) return this.kick(conn, `datagram of ${size} bytes`);
      if (conn.inbuf.length < PDP_HEADER + size) return;
      const dmac = macKey(conn.inbuf, 0);
      const dport = view.getUint16(8, true);
      const payload = conn.inbuf.subarray(PDP_HEADER, PDP_HEADER + size);
      conn.inbuf = conn.inbuf.subarray(PDP_HEADER + size);
      this.totals.pdpIn++;
      const ghost = this.options.interest ? readGhost(payload) : undefined;
      if (ghost) conn.ghost = ghost;
      if (dmac === BROADCAST) {
        this.totals.pdpBroadcasts++;
        const group = this.users.get(conn.mac!)?.group;
        if (!group) continue;
        for (const member of group.members) {
          if (member.mac === conn.mac) continue;
          const target = this.pdps.get(`${member.mac}:${dport}`);
          if (target) this.deliver(conn, target, payload, ghost);
        }
      } else {
        const target = this.pdps.get(`${dmac}:${dport}`);
        if (target) this.deliver(conn, target, payload, ghost);
      }
    }
  }

  private deliver(from: Conn, to: Conn, payload: Uint8Array, ghost: Ghost | undefined): void {
    if (ghost && to.ghost && !this.interested(from, to, ghost)) {
      this.totals.pdpSkipped++;
      return;
    }
    this.totals.pdpDelivered++;
    this.queue(to, pdpHeader(from.macRaw!, from.port, payload.length), payload);
  }

  /** Whether `to` should get this ghost packet of `from`'s now. */
  private interested(from: Conn, to: Conn, ghost: Ghost): boolean {
    const interest = this.options.interest!;
    const now = this.now();
    const mine = to.ghost!;
    if (ghost.stage !== mine.stage || !ghost.inVillage || !mine.inVillage) return true;
    if (now - to.radiusAt >= RADIUS_MS) this.radius(to, interest.nearest, now);
    const dx = ghost.x - mine.x;
    const dz = ghost.z - mine.z;
    const sig = ghostSignature(ghost);
    to.sentAt ??= new Map();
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

  /** The squared distance to `to`'s nearest-th peer in its place (Infinity if fewer). */
  private radius(to: Conn, nearest: number, now: number): void {
    to.radiusAt = now;
    const mine = to.ghost!;
    const group = this.users.get(to.mac!)?.group;
    const d: number[] = [];
    if (group) {
      for (const member of group.members) {
        if (member.mac === to.mac) continue;
        const peer = this.pdps.get(`${member.mac}:${to.port}`)?.ghost;
        if (!peer || peer.stage !== mine.stage || !peer.inVillage) continue;
        const dx = peer.x - mine.x;
        const dz = peer.z - mine.z;
        d.push(dx * dx + dz * dz);
      }
    }
    if (d.length <= nearest) {
      to.radius2 = Infinity;
      return;
    }
    d.sort((a, b) => a - b);
    to.radius2 = d[nearest - 1];
  }

  // Sending.

  private queue(conn: Conn, ...parts: Uint8Array[]): void {
    if (conn.closed) return;
    for (const part of parts) {
      conn.out.push(part);
      conn.outBytes += part.length;
    }
    if (this.options.flushMs <= 0) {
      this.flush(conn);
      return;
    }
    this.pending.add(conn);
    this.flushTimer ??= this.setTimer(() => this.flushAll(), this.options.flushMs);
  }

  private flushAll(): void {
    this.flushTimer = undefined;
    for (const conn of this.pending) this.flush(conn);
    this.pending.clear();
  }

  private flush(conn: Conn): void {
    if (!conn.out.length || conn.closed) return;
    const message = concat(conn.out, conn.outBytes);
    conn.out = [];
    conn.outBytes = 0;
    conn.counters.msgsOut++;
    conn.counters.bytesOut += message.length;
    this.totals.msgsOut++;
    this.totals.bytesOut += message.length;
    try {
      conn.link.send(message);
    } catch {
      this.drop(conn);
    }
  }

  // Closing.

  private kick(conn: Conn, reason: string): void {
    this.flush(conn);
    this.drop(conn);
    try {
      conn.link.close(1008, reason.slice(0, 120));
    } catch {
      // Already gone.
    }
  }

  private drop(conn: Conn): void {
    if (conn.closed) return;
    conn.closed = true;
    this.conns.delete(conn.link);
    this.pending.delete(conn);
    if (conn.timer !== undefined) this.clearTimer(conn.timer);
    if (conn.kind === "ctl") {
      this.leave(conn);
      if (conn.mac && this.users.get(conn.mac) === conn) this.users.delete(conn.mac);
      return;
    }
    const key = `${conn.mac}:${conn.port}`;
    if (this.pdps.get(key) === conn) this.pdps.delete(key);
    if (this.listeners.get(key) === conn) this.listeners.delete(key);
    if (this.connects.get(this.connectKey(conn)) === conn)
      this.connects.delete(this.connectKey(conn));
    // A stock postoffice closes a PTP connection's other end with it.
    const peer = conn.peer;
    if (peer && !peer.closed) {
      peer.peer = undefined;
      this.kick(peer, "peer closed");
    }
  }

  // Measuring.

  stats() {
    const clients: Record<string, Counters & { name?: string; group?: string; conns: number }> = {};
    for (const conn of this.conns.values()) {
      if (!conn.mac) continue;
      const c = (clients[conn.mac] ??= {
        msgsIn: 0,
        bytesIn: 0,
        msgsOut: 0,
        bytesOut: 0,
        conns: 0,
      });
      c.conns++;
      c.msgsIn += conn.counters.msgsIn;
      c.bytesIn += conn.counters.bytesIn;
      c.msgsOut += conn.counters.msgsOut;
      c.bytesOut += conn.counters.bytesOut;
      if (conn.kind === "ctl") {
        c.name = conn.name ? fieldText(conn.name, 0, NICKNAME_LEN) : undefined;
        c.group = conn.group?.text;
      }
    }
    return {
      at: this.now(),
      connections: this.conns.size,
      users: this.users.size,
      groups: [...this.groups.values()].map((g) => ({ name: g.text, members: g.members.size })),
      totals: { ...this.totals },
      clients,
    };
  }
}

function bytesHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(NICKNAME_LEN);
  for (let k = 0; k * 2 < hex.length && k < NICKNAME_LEN; k++)
    out[k] = parseInt(hex.slice(k * 2, k * 2 + 2), 16);
  return out;
}
