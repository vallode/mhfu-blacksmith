/**
 * The conversation between two linked servers, whatever connection carries it at the moment.
 * A connection that drops (or a server handing over to its next release) isn't the end of it:
 * each side keeps the frames that have to arrive (peer-wire.ts, isReliable) until the other has
 * said it has them, and on the next connection sends again what's missing. The hub hears nothing
 * of that but a pause. Datagrams in between are lost.
 *
 * It ends, and the hub drops the other server's players (`down`), when no connection comes for
 * RESUME_MS, when more than KEPT_MAX waits, or when the other side turns out to have lost it (it
 * restarted). The next connection then starts a new one (`up`), each side telling the other all
 * it has.
 *
 * On the wire, each frame has its length before it (u32). Besides peer-wire.ts's there are:
 *   HELLO  first on a connection, both ways (JSON, Hello)
 *   ACK    how many reliable frames have come (u32)
 *   PING   a time of the sender's (f64), sent back as a PONG
 *   FIGURES  what a server says of itself for the others' dashboards (servers.ts, JSON). Sent only
 *          to one whose HELLO says it reads them, so a release from before them never gets one
 *   ASK    asks for a player's part of their file (hunter-file.ts, JSON: a number and the MAC), for a
 *          dashboard. Like its ANSWER, only between releases that do, and lost if it can't go now
 *
 * Whether to go on is worked out by each side from the two HELLOs alone, by the same rule, so
 * they always agree. A session's name (epoch) is new with each one: a side that never heard the
 * other's HELLO still has the old name, and the next connection finds they differ.
 */

import { randomUUID } from "node:crypto";
import { WIRE_VERSION, isReliable } from "./peer-wire.js";

const HELLO = 16;
const ACK = 17;
const PING = 18;
const PONG = 19;
const FIGURES = 20;
const ASK = 21;
const ANSWER = 22;
/**
 * What this release takes that not all of WIRE_VERSION do, in its HELLO: older ones pass over the
 * field, so something new that may go unsaid needs no new version, which would part the servers
 * during a deploy.
 */
const READS = ["figures", "measure", "hunter"] as const;
export type Reads = (typeof READS)[number];

/** A session with no connection for this long is over. Under the minute a game waits for a silent hunter. */
export const RESUME_MS = 20_000;
/** Reliable bytes kept for the other side, at most. */
export const KEPT_MAX = 8 << 20;
/** A connection is over when nothing has come for this long; a PING goes each PING_MS. */
export const SILENT_MS = 5000;
export const PING_MS = 1000;
/** A datagram isn't sent past this many bytes waiting to go out: late ones are worse than none. */
const LOOSE_MAX = 512 << 10;
/** A frame's largest size: a sign the two don't understand each other, not a limit to meet. */
const FRAME_MAX = 4 << 20;
/** No bytes waiting for a frame: shared, never written to. */
const EMPTY = new Uint8Array(0);

/** One connection, as a session uses it. */
export interface Transport {
  send(data: Uint8Array): void;
  /** Bytes waiting to go out. */
  buffered(): number;
  close(): void;
}

export interface SessionOptions {
  /** This server's number, and the other's. */
  self: number;
  peer: number;
  /** A new session: tell the other side everything. */
  up(): void;
  /** The session is over: all the other side told is void. */
  down(reason: string): void;
  /** One of the other side's frames (peer-wire.ts), in order. */
  frame(bytes: Uint8Array): void;
  /** What the other side says of itself (FIGURES). */
  figures?(data: unknown): void;
  /** The other side asks for a player's file, or answers. */
  asked?(ask: HunterAsk): void;
  answered?(answer: HunterAnswer): void;
  log?: (line: string, level?: "warn" | "error") => void;
  now?: () => number;
}

/** `n` tells an ask's answer from others'. */
export interface HunterAsk {
  n: number;
  mac: string;
}
export interface HunterAnswer {
  n: number;
  /** A HunterPart; none if it has none. */
  part?: unknown;
}

interface Hello {
  version: number;
  from: number;
  to: number;
  /** The session it's in, and the other side's name for it; empty for none. */
  epoch: string;
  peerEpoch: string;
  /** Reliable frames it has had, and how many of its own it no longer keeps. */
  got: number;
  base: number;
  /** Its name for a new session, should there be one. */
  next: string;
  /** What it takes besides (READS); an older release says nothing. */
  reads?: readonly string[];
}

/** A session for the next process (handover.ts). */
export interface SessionState {
  live: boolean;
  epoch: string;
  peerEpoch: string;
  got: number;
  base: number;
  kept: Uint8Array[];
  rtt?: number;
  /** Since when there has been no connection; an older release doesn't say. */
  downAt?: number;
}

export class PeerSession {
  private transport?: Transport;
  /** Its HELLO went out on this connection, and the other's has come. */
  private sent?: Hello;
  private greeted = false;
  private inbuf: Uint8Array = EMPTY;
  /** Whether the hub has been told `up`. */
  private live = false;
  private epoch = "";
  private peerEpoch = "";
  private got = 0;
  /** How many of ours the other side has said it has; `kept` are those after. */
  private base = 0;
  private kept: Uint8Array[] = [];
  /** The first unacked frame in `kept`; acked frames before it are dropped lazily. */
  private keptHead = 0;
  private keptBytes = 0;
  private lostAt: number;
  /** Since when the other side can't be heard; undefined while it can. */
  private downAt?: number;
  private reads: readonly string[] = [];
  private heardAt = 0;
  private pingAt = -Infinity;
  private acked = 0;
  private rttMs?: number;
  /** The mismatch last logged: it's the same at each try. */
  private mismatch?: string;
  private readonly now: () => number;

  constructor(private readonly options: SessionOptions) {
    this.now = options.now ?? Date.now;
    this.lostAt = this.downAt = this.now();
  }

  /** How long there has been no connection (ms); undefined while there is. */
  get downMs(): number | undefined {
    return this.downAt === undefined ? undefined : this.now() - this.downAt;
  }

  /** Whether the other side takes this (READS); undefined while not connected. */
  takes(what: Reads): boolean | undefined {
    return this.greeted ? this.reads.includes(what) : undefined;
  }

  /** Whether it takes figures. */
  get readsFigures(): boolean | undefined {
    return this.takes("figures");
  }

  /** The other side can hear us now. */
  get connected(): boolean {
    return this.greeted;
  }

  /** The hub has the other side's players. */
  get isLive(): boolean {
    return this.live;
  }

  /** The round trip to the other server (ms), smoothed. */
  get rtt(): number | undefined {
    return this.rttMs;
  }

  /** As the discs smooth theirs (signal-bars.c): one slow answer mustn't change the bars of every hunter across the link. */
  private measured(ms: number): void {
    this.rttMs = this.rttMs === undefined ? ms : (this.rttMs * 3 + ms) / 4;
  }

  /** A new connection to the other server, in place of any before. */
  attach(transport: Transport): void {
    this.detach();
    this.transport = transport;
    this.heardAt = this.now();
    this.sent = {
      version: WIRE_VERSION,
      from: this.options.self,
      to: this.options.peer,
      epoch: this.live ? this.epoch : "",
      peerEpoch: this.live ? this.peerEpoch : "",
      got: this.got,
      base: this.base,
      next: randomUUID(),
      reads: READS,
    };
    this.write(HELLO, Buffer.from(JSON.stringify(this.sent)));
  }

  /** The connection has gone, or this one has (`transport`), if it's still the one in use. */
  detach(transport = this.transport): void {
    if (!this.transport || transport !== this.transport) return;
    this.transport = undefined;
    this.sent = undefined;
    if (this.greeted) this.downAt = this.now();
    this.greeted = false;
    this.inbuf = EMPTY;
    this.lostAt = this.now();
    transport.close();
  }

  /** What the connection read; the frames in it go to `frame`. */
  received(transport: Transport, data: Uint8Array): void {
    if (transport !== this.transport) return;
    this.heardAt = this.now();
    // A view of the transport's chunk when nothing is left over; concat only the middle of a frame.
    let buf = this.inbuf.length
      ? Buffer.concat([this.inbuf, data])
      : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    try {
      while (buf.length >= 4) {
        const size = buf.readUInt32LE(0);
        if (size < 1 || size > FRAME_MAX) throw new Error(`a frame of ${size} bytes`);
        if (buf.length < 4 + size) break;
        const frame = buf.subarray(4, 4 + size);
        buf = buf.subarray(4 + size);
        this.take(frame);
        // It may have ended the connection.
        if (transport !== this.transport) return;
      }
    } catch (error) {
      // One side doesn't understand the other: from the start again, on the next connection.
      this.end(`bad data: ${(error as Error).message}`);
      return;
    }
    // Don't keep a zero-length view of a big chunk alive.
    this.inbuf = buf.length ? buf : EMPTY;
  }

  /** Sends a frame of peer-wire.ts's: kept until it has arrived, or gone if it can't go now. */
  send(frame: Uint8Array): void {
    if (!this.live) return;
    if (!isReliable(frame[0]!)) {
      if (this.greeted && this.transport!.buffered() < LOOSE_MAX) this.writeFrame(frame);
      return;
    }
    this.kept.push(frame);
    this.keptBytes += frame.length;
    if (this.keptBytes > KEPT_MAX) return this.end("too much waiting for the other server");
    if (this.greeted) this.writeFrame(frame);
  }

  /** Sends figures (`encodeFigures`), if the other side takes them and isn't behind; they're never kept. */
  sendFigures(frame: Uint8Array): void {
    if (this.readsFigures && this.transport!.buffered() < LOOSE_MAX) this.writeFrame(frame);
  }

  /** Asks for a player's file; whether it could. */
  ask(ask: HunterAsk): boolean {
    return this.sendHunter(ASK, ask);
  }

  answer(answer: HunterAnswer): boolean {
    return this.sendHunter(ANSWER, answer);
  }

  private sendHunter(type: number, data: HunterAsk | HunterAnswer): boolean {
    if (!this.takes("hunter") || this.transport!.buffered() >= LOOSE_MAX) return false;
    this.write(type, Buffer.from(JSON.stringify(data)));
    return true;
  }

  /** Every so often (a few times a second): pings, acks, and gives up on what's gone. */
  tick(): void {
    const now = this.now();
    if (!this.transport) {
      if (this.live && now - this.lostAt >= RESUME_MS)
        this.end(`no connection for ${Math.round((now - this.lostAt) / 1000)} s`);
      return;
    }
    if (now - this.heardAt >= SILENT_MS) {
      this.options.log?.(
        `peer ${this.options.peer}: silent for ${SILENT_MS / 1000} s, connecting again`,
        "warn",
      );
      return this.detach();
    }
    if (!this.greeted) return;
    this.ack();
    if (now - this.pingAt < PING_MS) return;
    this.pingAt = now;
    const time = Buffer.alloc(8);
    time.writeDoubleLE(now);
    this.write(PING, time);
  }

  /** Everything the next process needs to go on; this one's connection ends. */
  handOver(): SessionState {
    this.detach();
    const { live, epoch, peerEpoch, got, base, rttMs: rtt, downAt } = this;
    // Only the frames not yet acked go on; anything before keptHead is gone.
    const kept = this.kept.slice(this.keptHead);
    this.live = false; // from here on it's the next one's
    this.kept = [];
    this.keptHead = 0;
    this.keptBytes = 0;
    return { live, epoch, peerEpoch, got, base, kept, rtt, downAt };
  }

  takeOver(state: SessionState): void {
    this.live = state.live;
    this.epoch = state.epoch;
    this.peerEpoch = state.peerEpoch;
    this.got = state.got;
    this.acked = state.got;
    this.base = state.base;
    this.kept = state.kept;
    this.keptHead = 0;
    this.keptBytes = state.kept.reduce((n, frame) => n + frame.length, 0);
    this.rttMs = state.rtt;
    this.lostAt = this.now();
    this.downAt = state.downAt ?? this.now();
  }

  /** Ends the session, and its connection. */
  end(reason: string): void {
    this.detach();
    this.over(reason);
  }

  private over(reason: string): void {
    const was = this.live;
    this.live = false;
    this.epoch = "";
    this.peerEpoch = "";
    this.got = 0;
    this.acked = 0;
    this.base = 0;
    this.kept = [];
    this.keptHead = 0;
    this.keptBytes = 0;
    if (was) this.options.down(reason);
  }

  private take(frame: Buffer): void {
    const type = frame[0]!;
    if (type === HELLO) return this.greet(JSON.parse(frame.toString("utf8", 1)) as Hello);
    if (!this.greeted) throw new Error(`frame type ${type} before a hello`);
    switch (type) {
      case ACK: {
        const n = frame.readUInt32LE(1) - this.base;
        if (n < 0 || n > this.kept.length - this.keptHead)
          throw new Error("an ack for what wasn't sent");
        this.letGo(n);
        return;
      }
      case PING:
        return this.write(PONG, frame.subarray(1));
      case PONG:
        this.measured(Math.max(0, this.now() - frame.readDoubleLE(1)));
        return;
      case FIGURES:
        this.options.figures?.(JSON.parse(frame.toString("utf8", 1)));
        return;
      case ASK:
        this.options.asked?.(JSON.parse(frame.toString("utf8", 1)) as HunterAsk);
        return;
      case ANSWER:
        this.options.answered?.(JSON.parse(frame.toString("utf8", 1)) as HunterAnswer);
        return;
      default:
        // Counted first: should handling it end up handing over, it isn't sent again.
        if (isReliable(type)) this.got++;
        this.options.frame(frame);
    }
  }

  private greet(theirs: Hello): void {
    const ours = this.sent!;
    if (this.greeted) throw new Error("a second hello");
    if (theirs.version !== WIRE_VERSION || theirs.from !== ours.to || theirs.to !== ours.from) {
      const mismatch =
        `it's server ${theirs.from} for ${theirs.to}, version ${theirs.version}; ` +
        `this is ${ours.from}, version ${WIRE_VERSION}`;
      if (mismatch !== this.mismatch)
        this.options.log?.(`peer ${ours.to}: can't link: ${mismatch}`, "error");
      this.mismatch = mismatch;
      return this.end("the servers don't match");
    }
    this.reads = Array.isArray(theirs.reads) ? theirs.reads : [];
    // The same on both sides: see the top. Each has the other's name for the session, and still
    // keeps all the other has yet to get.
    const same =
      ours.epoch !== "" &&
      theirs.epoch !== "" &&
      ours.epoch === theirs.peerEpoch &&
      theirs.epoch === ours.peerEpoch &&
      theirs.got >= ours.base &&
      ours.got >= theirs.base;
    if (same) {
      // Frames may have been added since our HELLO: they come after those it spoke of.
      this.letGo(theirs.got - this.base);
      this.connectedNow();
      for (let i = this.keptHead; i < this.kept.length; i++) this.writeFrame(this.kept[i]!);
      return;
    }
    const { transport } = this;
    this.over("the other server started again");
    // The hub may have ended it from there.
    if (transport !== this.transport) return;
    this.epoch = ours.next;
    this.peerEpoch = theirs.next;
    this.connectedNow();
    this.live = true;
    this.options.up();
  }

  private connectedNow(): void {
    this.greeted = true;
    this.downAt = undefined;
  }

  /** The other side has this many more of ours. */
  private letGo(n: number): void {
    if (n <= 0) return;
    const end = Math.min(this.keptHead + n, this.kept.length);
    for (let i = this.keptHead; i < end; i++) this.keptBytes -= this.kept[i]!.length;
    this.keptHead = end;
    this.base += n;
    if (this.keptHead >= this.kept.length) {
      this.kept.length = 0;
      this.keptHead = 0;
    } else if (this.keptHead >= 64 && this.keptHead * 2 >= this.kept.length) {
      this.kept = this.kept.slice(this.keptHead);
      this.keptHead = 0;
    }
  }

  private ack(): void {
    if (this.acked === this.got) return;
    this.acked = this.got;
    const count = Buffer.alloc(4);
    count.writeUInt32LE(this.got);
    this.write(ACK, count);
  }

  private write(type: number, data: Uint8Array): void {
    // Length and type together, then the payload as its own chunk: a corked transport writes both in one go.
    const head = Buffer.allocUnsafe(5);
    head.writeUInt32LE(1 + data.length, 0);
    head[4] = type;
    const transport = this.transport!;
    transport.send(head);
    if (data.length) transport.send(data);
  }

  private writeFrame(frame: Uint8Array): void {
    // Length header and frame as separate chunks, avoiding a copy per frame on a corked socket.
    const header = Buffer.allocUnsafe(4);
    header.writeUInt32LE(frame.length, 0);
    const transport = this.transport!;
    transport.send(header);
    transport.send(frame);
  }
}

/** Figures as a frame, for `sendFigures`: made once for all the servers it goes to. */
export function encodeFigures(data: unknown): Uint8Array {
  const text = JSON.stringify(data);
  const out = Buffer.allocUnsafe(1 + Buffer.byteLength(text));
  out[0] = FIGURES;
  out.write(text, 1);
  return out;
}
