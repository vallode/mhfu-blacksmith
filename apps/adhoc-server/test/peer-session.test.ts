import assert from "node:assert/strict";
import { test } from "node:test";
import {
  encodeFigures,
  KEPT_MAX,
  PING_MS,
  PeerSession,
  RESUME_MS,
  SILENT_MS,
  type SessionOptions,
  type Transport,
} from "../src/peer-session.js";
import { CONTROL, DATAGRAM, PTP, WIRE_VERSION, isReliable } from "../src/peer-wire.js";

// Frames from peer-session.ts that aren't exported.
const HELLO = 16;
const ACK = 17;
const PING = 18;
const PONG = 19;
const FRAME_MAX = 4 << 20;
const LOOSE_MAX = 512 << 10;

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

/** Reads the fields some tests look at, as the test is allowed to peek. */
function inside(session: PeerSession) {
  return session as unknown as {
    kept: Uint8Array[];
    keptHead: number;
    keptBytes: number;
    base: number;
    got: number;
    epoch: string;
    peerEpoch: string;
  };
}

function keptCount(session: PeerSession): number {
  const s = inside(session);
  return s.kept.length - s.keptHead;
}

class FakeTransport implements Transport {
  /** Bytes queued to go to the other side. */
  out: Uint8Array[] = [];
  outBytes = 0;
  closed = false;
  /** Every frame passed to send, for checking what went out. */
  sent: Uint8Array[] = [];
  /** The exact buffers passed to send, before copying, for checking zero-copy writes. */
  raw: Uint8Array[] = [];

  send(data: Uint8Array): void {
    if (this.closed) return;
    this.raw.push(data);
    const copy = Buffer.from(data);
    this.sent.push(copy);
    this.out.push(copy);
    this.outBytes += copy.length;
  }

  buffered(): number {
    return this.outBytes;
  }

  close(): void {
    this.closed = true;
    this.out = [];
    this.outBytes = 0;
  }
}

/** A pair of transports carrying one connection, with its bytes moved only when pumped. */
class Connection {
  readonly ends: [FakeTransport, FakeTransport] = [new FakeTransport(), new FakeTransport()];

  /** Moves up to `max` bytes sent by side `from` to the other session. */
  pumpOne(from: 0 | 1, sessions: readonly [PeerSession, PeerSession], max = Infinity): number {
    const src = this.ends[from];
    const dst = this.ends[from === 0 ? 1 : 0];
    const target = sessions[from === 0 ? 1 : 0];
    if (src.closed || dst.closed) {
      src.out = [];
      src.outBytes = 0;
      return 0;
    }
    let moved = 0;
    while (moved < max && src.out.length > 0) {
      const chunk = src.out[0]!;
      const take = Math.min(chunk.length, max - moved);
      const part = chunk.subarray(0, take);
      if (take === chunk.length) src.out.shift();
      else src.out[0] = chunk.subarray(take);
      src.outBytes -= take;
      moved += take;
      target.received(dst, part);
      if (src.closed || dst.closed) {
        src.out = [];
        src.outBytes = 0;
        break;
      }
    }
    return moved;
  }

  /** Moves everything queued both ways until nothing is left. */
  drain(sessions: readonly [PeerSession, PeerSession]): void {
    for (;;) {
      const a = this.pumpOne(0, sessions);
      const b = this.pumpOne(1, sessions);
      if (!a && !b) break;
    }
  }

  /** Loses both directions, as a cut does. */
  cut(): void {
    for (const end of this.ends) end.close();
  }
}

interface Side {
  self: number;
  peer: number;
  options: SessionOptions;
  session: PeerSession;
  ups: number;
  downs: string[];
  events: string[];
  frames: Uint8Array[];
  logs: { line: string; level?: "warn" | "error" }[];
}

function side(self: number, peer: number, clock: () => number, logged = true): Side {
  const s: Side = {
    self,
    peer,
    ups: 0,
    downs: [],
    events: [],
    frames: [],
    logs: [],
    options: undefined as unknown as SessionOptions,
    session: undefined as unknown as PeerSession,
  };
  s.options = {
    self,
    peer,
    now: clock,
    up: () => {
      s.ups++;
      s.events.push("up");
    },
    down: (reason) => {
      s.downs.push(reason);
      s.events.push("down");
    },
    frame: (bytes) => s.frames.push(Uint8Array.from(bytes)),
    ...(logged
      ? {
          log: (line: string, level?: "warn" | "error") => {
            s.logs.push({ line, level });
          },
        }
      : {}),
  };
  s.session = new PeerSession(s.options);
  return s;
}

/** Two sessions sharing a fake clock and connections the test drives. */
class Rig {
  s0: Side;
  s1: Side;
  private time = 1_000_000;
  private conn?: Connection;

  constructor(logged = true) {
    this.s0 = side(0, 1, () => this.time, logged);
    this.s1 = side(1, 0, () => this.time, logged);
  }

  get now(): number {
    return this.time;
  }

  get clock(): () => number {
    return () => this.time;
  }

  advance(ms: number): void {
    this.time += ms;
  }

  get connection(): Connection | undefined {
    return this.conn;
  }

  sessions(): readonly [PeerSession, PeerSession] {
    return [this.s0.session, this.s1.session];
  }

  connect(): Connection {
    const c = new Connection();
    this.conn = c;
    this.s0.session.attach(c.ends[0]);
    this.s1.session.attach(c.ends[1]);
    return c;
  }

  cut(): void {
    const c = this.conn;
    if (!c) return;
    this.conn = undefined;
    c.cut();
    this.s0.session.detach(c.ends[0]);
    this.s1.session.detach(c.ends[1]);
  }

  pump(from: 0 | 1, max = Infinity): number {
    return this.conn ? this.conn.pumpOne(from, this.sessions(), max) : 0;
  }

  drain(): void {
    this.conn?.drain(this.sessions());
  }

  feed(which: 0 | 1, bytes: Uint8Array): void {
    const c = this.conn;
    if (!c) throw new Error("no connection to feed");
    (which === 0 ? this.s0 : this.s1).session.received(c.ends[which], bytes);
  }
}

function sentTypes(t: FakeTransport): number[] {
  const all = Buffer.concat(t.sent);
  const types: number[] = [];
  let at = 0;
  while (at + 4 <= all.length) {
    const size = all.readUInt32LE(at);
    at += 4;
    if (at + size > all.length) break;
    types.push(all[at]!);
    at += size;
  }
  return types;
}

const control = (text: string) => Uint8Array.from([CONTROL, ...Buffer.from(text)]);
const ptp = (text: string) => Uint8Array.from([PTP, ...Buffer.from(text)]);
const datagram = (text: string) => Uint8Array.from([DATAGRAM, ...Buffer.from(text)]);

/** A frame as it goes on the wire: length first, then its bytes. */
function framed(type: number, payload: Uint8Array = new Uint8Array(0)): Buffer {
  const frame = Buffer.concat([Buffer.of(type), payload]);
  const header = Buffer.alloc(4);
  header.writeUInt32LE(frame.length);
  return Buffer.concat([header, frame]);
}

function sizeHeader(size: number): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt32LE(size);
  return header;
}

function helloFrame(overrides: Record<string, unknown> = {}): Buffer {
  const hello = {
    version: WIRE_VERSION,
    from: 1,
    to: 0,
    epoch: "",
    peerEpoch: "",
    got: 0,
    base: 0,
    next: "peer-next",
    ...overrides,
  };
  return framed(HELLO, Buffer.from(JSON.stringify(hello)));
}

function ackFrame(n: number): Buffer {
  const count = Buffer.alloc(4);
  count.writeUInt32LE(n);
  return framed(ACK, count);
}

function pongFrame(at: number): Buffer {
  const time = Buffer.alloc(8);
  time.writeDoubleLE(at);
  return framed(PONG, time);
}

/** A small seeded PRNG (mulberry32): a failing run replays from its seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    bytes: (n: number) => Uint8Array.from({ length: n }, () => Math.floor(next() * 256)),
  };
}
type Rng = ReturnType<typeof rng>;

function randomFrame(type: number, side: number, seq: number, random: Rng): Uint8Array {
  const out = new Uint8Array(6 + random.int(40));
  out[0] = type;
  out[1] = side;
  new DataView(out.buffer).setUint32(2, seq, true);
  out.set(random.bytes(out.length - 6), 6);
  return out;
}

test("the first connection brings both sides up only after the hellos have crossed", () => {
  const r = new Rig();
  r.s0.session.send(control("before a connection"));
  r.s1.session.send(datagram("before a connection"));
  r.connect();
  assert.equal(r.s0.session.connected, false);
  assert.equal(r.s1.session.isLive, false);
  r.advance(100);
  r.s0.session.tick();
  assert.deepEqual(sentTypes(r.connection!.ends[0]), [HELLO]);
  r.drain();
  assert.equal(r.s0.session.connected, true);
  assert.equal(r.s0.session.isLive, true);
  assert.equal(r.s1.session.connected, true);
  assert.equal(r.s1.session.isLive, true);
  assert.equal(r.s0.ups, 1);
  assert.equal(r.s1.ups, 1);
  assert.deepEqual(r.s0.downs, []);
  assert.deepEqual(r.s1.downs, []);
  assert.deepEqual(r.s0.frames, []);
  assert.deepEqual(r.s1.frames, []);
});

test("reliable frames arrive in order even when they are fed through the transport in pieces", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const sent = [control("one"), ptp("two"), control("three")];
  for (const frame of sent) r.s0.session.send(frame);
  while (r.pump(0, 3) > 0) {}
  assert.deepEqual(r.s1.frames.map(hex), sent.map(hex));
  const back = ptp("back");
  r.s1.session.send(back);
  while (r.pump(1, 2) > 0) {}
  assert.deepEqual(r.s0.frames.map(hex), [hex(back)]);
});

test("a cut with reliable frames in flight loses none and repeats none after reconnect", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const from0 = [control("a"), ptp("b")];
  const from1 = [control("x"), ptp("y")];
  for (const frame of from0) r.s0.session.send(frame);
  for (const frame of from1) r.s1.session.send(frame);
  // Only one direction makes it before the cut; the other is lost in flight.
  while (r.pump(0) > 0) {}
  assert.deepEqual(r.s1.frames.map(hex), from0.map(hex));
  r.cut();
  assert.deepEqual(r.s0.downs, []);
  assert.deepEqual(r.s1.downs, []);
  r.connect();
  r.drain();
  assert.deepEqual(r.s1.frames.map(hex), from0.map(hex));
  assert.deepEqual(r.s0.frames.map(hex), from1.map(hex));
  assert.equal(r.s0.ups, 1);
  assert.equal(r.s1.ups, 1);
  assert.deepEqual(r.s0.downs, []);
  assert.deepEqual(r.s1.downs, []);
});

test("loose frames are delivered when connected and lost while disconnected, never kept", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const now = datagram("now");
  r.s0.session.send(now);
  r.drain();
  assert.deepEqual(r.s1.frames.map(hex), [hex(now)]);
  assert.equal(inside(r.s1.session).got, 0);
  r.s1.frames.length = 0;
  r.cut();
  r.s0.session.send(datagram("while disconnected"));
  r.connect();
  r.s0.session.send(datagram("before hello"));
  r.drain();
  assert.deepEqual(r.s1.frames, []);
  assert.equal(keptCount(r.s0.session), 0);
});

test("a loose frame waiting behind too many bytes is dropped", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const big = new Uint8Array(LOOSE_MAX);
  big[0] = DATAGRAM;
  big[1] = 7;
  const dropped = datagram("dropped");
  r.s0.session.send(big);
  assert.ok(r.connection!.ends[0].buffered() >= LOOSE_MAX);
  r.s0.session.send(dropped);
  r.drain();
  assert.equal(r.s1.frames.length, 1);
  assert.equal(r.s1.frames[0]!.length, LOOSE_MAX);
  assert.equal(r.s1.frames[0]![0], DATAGRAM);
  assert.equal(r.s1.frames[0]![1], 7);
});

test("RESUME_MS with no connection brings both sides down and the next connection up again", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  r.cut();
  r.advance(RESUME_MS - 1);
  r.s0.session.tick();
  r.s1.session.tick();
  assert.deepEqual(r.s0.downs, []);
  assert.deepEqual(r.s1.downs, []);
  r.advance(1);
  r.s0.session.tick();
  r.s1.session.tick();
  assert.deepEqual(r.s0.downs, ["no connection for 20 s"]);
  assert.deepEqual(r.s1.downs, ["no connection for 20 s"]);
  assert.equal(r.s0.session.isLive, false);
  assert.equal(r.s1.session.isLive, false);
  const quiet = side(0, 1, r.clock);
  quiet.session.tick();
  r.advance(RESUME_MS);
  quiet.session.tick();
  assert.deepEqual(quiet.downs, []);
  r.connect();
  r.drain();
  assert.equal(r.s0.ups, 2);
  assert.equal(r.s1.ups, 2);
  assert.equal(r.s0.session.isLive, true);
  assert.equal(r.s1.session.isLive, true);
});

test("SILENT_MS closes the transport without ending the session", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const c = r.connection!;
  r.advance(SILENT_MS - 1);
  r.s0.session.tick();
  assert.equal(c.ends[0].closed, false);
  assert.equal(r.s0.session.connected, true);
  assert.equal(r.s0.logs.length, 0);
  r.advance(1);
  r.s0.session.tick();
  assert.equal(c.ends[0].closed, true);
  assert.equal(r.s0.session.connected, false);
  assert.equal(r.s0.session.isLive, true);
  assert.deepEqual(r.s0.downs, []);
  assert.equal(r.s0.logs.length, 1);
  assert.equal(r.s0.logs[0]!.level, "warn");
  assert.match(r.s0.logs[0]!.line, /silent for 5 s/);
  r.cut();
  r.connect();
  r.drain();
  assert.equal(r.s0.session.isLive, true);
  assert.equal(r.s1.session.isLive, true);
  assert.equal(r.s0.ups, 1);
  assert.deepEqual(r.s0.downs, []);
});

test("a restarted server brings the other side down and then up", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  r.cut();
  r.s1 = side(1, 0, r.clock);
  r.connect();
  r.drain();
  assert.deepEqual(r.s0.events, ["up", "down", "up"]);
  assert.deepEqual(r.s0.downs, ["the other server started again"]);
  assert.deepEqual(r.s1.events, ["up"]);
  assert.equal(r.s0.session.isLive, true);
  assert.equal(r.s1.session.isLive, true);
});

test("one side that missed the other's hello starts a new session on reconnect", () => {
  const r = new Rig();
  r.connect();
  while (r.pump(0) > 0) {}
  assert.equal(r.s1.session.isLive, true);
  assert.equal(r.s0.session.isLive, false);
  assert.deepEqual(r.s1.events, ["up"]);
  r.cut();
  r.connect();
  r.drain();
  assert.deepEqual(r.s0.events, ["up"]);
  assert.deepEqual(r.s1.events, ["up", "down", "up"]);
  assert.equal(r.s0.session.isLive, true);
  assert.equal(r.s1.session.isLive, true);
});

test("exceeding KEPT_MAX ends the session", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  r.cut();
  const megabyte = new Uint8Array(1 << 20);
  megabyte[0] = CONTROL;
  for (let i = 0; i < KEPT_MAX / megabyte.length; i++) r.s0.session.send(megabyte);
  assert.equal(r.s0.session.isLive, true);
  assert.deepEqual(r.s0.downs, []);
  r.s0.session.send(control("over"));
  assert.equal(r.s0.session.isLive, false);
  assert.deepEqual(r.s0.downs, ["too much waiting for the other server"]);
  assert.equal(keptCount(r.s0.session), 0);
  r.s0.session.send(control("after"));
  assert.equal(keptCount(r.s0.session), 0);
});

test("ping goes out each PING_MS and pongs set rtt, smoothed", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const c = r.connection!;
  r.s0.session.tick();
  assert.deepEqual(sentTypes(c.ends[0]), [HELLO, PING]);
  r.pump(0);
  r.advance(250);
  r.pump(1);
  assert.equal(r.s0.session.rtt, 250);
  r.advance(100);
  const before = c.ends[0].sent.length;
  r.s0.session.tick();
  assert.equal(c.ends[0].sent.length, before);
  r.advance(PING_MS - 350);
  r.s0.session.tick();
  assert.deepEqual(sentTypes(c.ends[0]).slice(-1), [PING]);
  r.pump(0);
  r.advance(50);
  r.pump(1);
  assert.equal(r.s0.session.rtt, 200, "(250 × 3 + 50) / 4");
  r.feed(0, pongFrame(r.now + 100));
  assert.equal(r.s0.session.rtt, 150, "a clock set back counts as 0");
});

test("acks let kept frames go as the other side receives them", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const c = r.connection!;
  const frames = [control("one"), ptp("two"), control("three")];
  for (const frame of frames) r.s0.session.send(frame);
  assert.equal(keptCount(r.s0.session), 3);
  r.pump(0, 4 + frames[0]!.length);
  assert.equal(inside(r.s1.session).got, 1);
  assert.equal(keptCount(r.s0.session), 3);
  r.s1.session.tick();
  assert.deepEqual(sentTypes(c.ends[1]).slice(-2), [ACK, PING]);
  r.pump(1);
  assert.equal(inside(r.s0.session).base, 1);
  assert.equal(keptCount(r.s0.session), 2);
  const sent = c.ends[1].sent.length;
  r.s1.session.tick();
  assert.equal(c.ends[1].sent.length, sent);
  r.pump(0);
  r.s1.session.tick();
  assert.deepEqual(sentTypes(c.ends[1]).slice(-1), [ACK]);
  r.pump(1);
  assert.equal(inside(r.s0.session).base, 3);
  assert.equal(keptCount(r.s0.session), 0);
  assert.deepEqual(r.s1.frames.map(hex), frames.map(hex));
});

test("handOver to a new session mid-traffic loses no reliable frame and calls no up or down", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const a = control("a");
  const b = control("b");
  const c = ptp("c");
  const x = control("x");
  const y = ptp("y");
  for (const frame of [a, b, c]) r.s1.session.send(frame);
  for (const frame of [x, y]) r.s0.session.send(frame);
  r.pump(1, 4 + a.length);
  r.pump(0, 4 + x.length);
  assert.deepEqual(r.s0.frames.map(hex), [hex(a)]);
  assert.deepEqual(r.s1.frames.map(hex), [hex(x)]);
  const events0 = [...r.s0.events];
  const events1 = [...r.s1.events];
  const old = r.connection!;
  const state = r.s0.session.handOver();
  assert.equal(r.s0.session.isLive, false);
  assert.equal(r.s0.ups, 1);
  assert.deepEqual(r.s0.downs, []);
  assert.equal(old.ends[0].closed, true);
  const next = new PeerSession(r.s0.options);
  next.takeOver(state);
  r.s0.session = next;
  r.cut();
  r.connect();
  r.drain();
  assert.deepEqual(r.s0.frames.map(hex), [a, b, c].map(hex));
  assert.deepEqual(r.s1.frames.map(hex), [x, y].map(hex));
  assert.deepEqual(r.s0.events, events0);
  assert.deepEqual(r.s1.events, events1);
  assert.equal(r.s0.session.isLive, true);
});

test("attaching a new transport replaces the old one and ignores its late bytes", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const old = r.connection!;
  r.connect();
  assert.equal(old.ends[0].closed, true);
  assert.equal(old.ends[1].closed, true);
  const current = r.connection!;
  r.drain();
  r.s0.session.received(old.ends[0], framed(CONTROL, Buffer.from("late")));
  r.s0.session.received(old.ends[0], sizeHeader(0));
  assert.equal(r.s0.session.isLive, true);
  assert.equal(r.s0.session.connected, true);
  assert.deepEqual(r.s0.downs, []);
  assert.deepEqual(r.s0.frames, []);
  r.s0.session.detach(old.ends[0]);
  assert.equal(current.ends[0].closed, false);
  assert.equal(r.s0.session.connected, true);
  const fresh = new PeerSession(r.s0.options);
  fresh.detach();
  assert.equal(fresh.connected, false);
  assert.equal(fresh.isLive, false);
});

test("a hello with the wrong version, from or to ends the session and logs once", () => {
  const cases: [string, Record<string, unknown>][] = [
    ["version", { version: WIRE_VERSION + 1 }],
    ["from", { from: 2 }],
    ["to", { to: 2 }],
  ];
  for (const [what, overrides] of cases) {
    const r = new Rig();
    r.connect();
    const c = r.connection!;
    r.feed(0, helloFrame(overrides));
    assert.equal(c.ends[0].closed, true, what);
    assert.equal(r.s0.session.connected, false, what);
    assert.equal(r.s0.session.isLive, false, what);
    assert.equal(r.s0.ups, 0, what);
    assert.deepEqual(r.s0.downs, [], what);
    assert.equal(r.s0.logs.length, 1, what);
    assert.equal(r.s0.logs[0]!.level, "error", what);
    assert.match(r.s0.logs[0]!.line, /can't link/, what);
    r.connect();
    const again = r.connection!;
    r.feed(0, helloFrame(overrides));
    assert.equal(again.ends[0].closed, true, what);
    assert.equal(r.s0.ups, 0, what);
    assert.equal(r.s0.logs.length, 1, what);
  }
});

test("a session with no log still ends on a mismatched hello", () => {
  const r = new Rig(false);
  r.connect();
  r.feed(0, helloFrame({ version: WIRE_VERSION + 1 }));
  assert.equal(r.s0.session.connected, false);
  assert.equal(r.s0.ups, 0);
});

test("a session with no log still closes a silent transport", () => {
  const r = new Rig(false);
  r.connect();
  r.drain();
  r.advance(SILENT_MS);
  r.s0.session.tick();
  assert.equal(r.s0.session.connected, false);
  assert.equal(r.s0.session.isLive, true);
});

test("an empty or oversized frame ends the session", () => {
  for (const size of [0, FRAME_MAX + 1]) {
    const r = new Rig();
    r.connect();
    r.drain();
    r.feed(0, sizeHeader(size));
    assert.equal(r.s0.session.isLive, false);
    assert.equal(r.s0.downs.length, 1);
    assert.match(r.s0.downs[0]!, /^bad data: a frame of /);
    assert.equal(r.connection!.ends[0].closed, true);
  }
});

test("a frame before the hello ends the session", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  r.cut();
  r.connect();
  assert.equal(r.s0.session.isLive, true);
  r.feed(0, framed(CONTROL, Buffer.from("early")));
  assert.equal(r.s0.session.isLive, false);
  assert.deepEqual(r.s0.downs, ["bad data: frame type 0 before a hello"]);
});

test("a second hello ends the session", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  r.feed(0, helloFrame());
  assert.equal(r.s0.session.isLive, false);
  assert.deepEqual(r.s0.downs, ["bad data: a second hello"]);
});

test("an ack beyond what was sent ends the session", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  r.feed(0, ackFrame(1));
  assert.equal(r.s0.session.isLive, false);
  assert.deepEqual(r.s0.downs, ["bad data: an ack for what wasn't sent"]);
});

test("an ack below the base ends the session", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  r.s0.session.send(control("kept"));
  r.pump(0);
  r.s1.session.tick();
  r.pump(1);
  assert.equal(inside(r.s0.session).base, 1);
  r.feed(0, ackFrame(0));
  assert.equal(r.s0.session.isLive, false);
  assert.deepEqual(r.s0.downs, ["bad data: an ack for what wasn't sent"]);
});

test("a hello whose counts do not match the kept frames starts a new session", () => {
  const cases: [string, Record<string, unknown>][] = [
    ["behind", { got: 0, base: 0 }],
    ["ahead", { got: 1, base: 1 }],
  ];
  for (const [what, counts] of cases) {
    const r = new Rig();
    r.connect();
    r.drain();
    r.s0.session.send(control("kept"));
    r.pump(0);
    r.s1.session.tick();
    r.pump(1);
    assert.equal(inside(r.s0.session).base, 1, what);
    assert.equal(inside(r.s0.session).got, 0, what);
    const epoch = inside(r.s0.session).epoch;
    const peerEpoch = inside(r.s0.session).peerEpoch;
    r.connect();
    r.feed(0, helloFrame({ epoch: peerEpoch, peerEpoch: epoch, ...counts }));
    assert.deepEqual(r.s0.events, ["up", "down", "up"], what);
    assert.deepEqual(r.s0.downs, ["the other server started again"], what);
  }
});

test("a hello with the wrong peer epochs starts a new session", () => {
  for (const what of ["peerEpoch", "epoch"]) {
    const r = new Rig();
    r.connect();
    r.drain();
    const epoch = inside(r.s0.session).epoch;
    const peerEpoch = inside(r.s0.session).peerEpoch;
    r.connect();
    const wrong =
      what === "peerEpoch"
        ? { epoch: peerEpoch, peerEpoch: "not-the-epoch", got: 1 }
        : { epoch, peerEpoch: epoch, got: 1 };
    r.feed(0, helloFrame(wrong));
    assert.deepEqual(r.s0.events, ["up", "down", "up"], what);
    assert.deepEqual(r.s0.downs, ["the other server started again"], what);
  }
});

test("if the down handler ends the session, the new hello starts no new session", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  r.cut();
  r.s1 = side(1, 0, r.clock);
  const down = r.s0.options.down;
  r.s0.options.down = (reason) => {
    down(reason);
    r.s0.session.end("ended from the down handler");
  };
  r.connect();
  r.drain();
  assert.deepEqual(r.s0.events, ["up", "down"]);
  assert.equal(r.s0.ups, 1);
  assert.equal(r.s0.session.isLive, false);
  assert.equal(r.s0.session.connected, false);
});

test("random sends, pumps, cuts, reconnects and handovers keep reliable frames once in order", () => {
  for (let seed = 0; seed < 200; seed++) {
    const random = rng(seed);
    const r = new Rig();
    const sent: [Uint8Array[], Uint8Array[]] = [[], []];
    const seq = [0, 0];
    const sendReliable = (which: 0 | 1) => {
      const type = random.next() < 0.5 ? CONTROL : PTP;
      const n = seq[which]!;
      seq[which] = n + 1;
      const frame = randomFrame(type, which, n, random);
      sent[which]!.push(frame);
      (which === 0 ? r.s0.session : r.s1.session).send(frame);
    };
    const sendLoose = (which: 0 | 1) => {
      const n = seq[which]!;
      seq[which] = n + 1;
      const frame = randomFrame(DATAGRAM, which, n, random);
      (which === 0 ? r.s0.session : r.s1.session).send(frame);
    };
    r.connect();
    r.drain();
    assert.equal(r.s0.session.isLive, true, `seed ${seed}`);
    assert.equal(r.s1.session.isLive, true, `seed ${seed}`);
    for (let step = 0; step < 70; step++) {
      r.advance(random.int(20));
      const op = random.int(100);
      if (op < 30) sendReliable(random.int(2) as 0 | 1);
      else if (op < 40) sendLoose(random.int(2) as 0 | 1);
      else if (op < 62) r.pump(random.int(2) as 0 | 1, random.int(40) + 1);
      else if (op < 70) r.cut();
      else if (op < 80) {
        r.cut();
        r.connect();
      } else if (op < 88) {
        const old = random.int(2) === 0 ? r.s0 : r.s1;
        const next = new PeerSession(old.options);
        next.takeOver(old.session.handOver());
        old.session = next;
        r.cut();
      } else if (op < 95) {
        r.s0.session.tick();
        r.s1.session.tick();
      } else {
        r.pump(random.int(2) as 0 | 1, random.int(100) + 1);
      }
    }
    if (!r.connection) r.connect();
    r.drain();
    assert.deepEqual(
      r.s0.frames.filter((frame) => isReliable(frame[0]!)).map(hex),
      sent[1]!.map(hex),
      `seed ${seed}: side 0`,
    );
    assert.deepEqual(
      r.s1.frames.filter((frame) => isReliable(frame[0]!)).map(hex),
      sent[0]!.map(hex),
      `seed ${seed}: side 1`,
    );
    assert.equal(r.s0.ups, 1, `seed ${seed}: side 0 ups`);
    assert.equal(r.s1.ups, 1, `seed ${seed}: side 1 ups`);
    assert.deepEqual(r.s0.downs, [], `seed ${seed}: side 0 downs`);
    assert.deepEqual(r.s1.downs, [], `seed ${seed}: side 1 downs`);
  }
});

test("figures cross a link, not to a release from before them, and are never kept", () => {
  const r = new Rig();
  const got: unknown[] = [];
  r.s1.options.figures = (data) => got.push(data);
  const figures = encodeFigures({ cpu: 0.5 });
  r.s0.session.sendFigures(figures); // no connection
  assert.equal(r.s0.session.readsFigures, undefined);
  r.connect();
  r.s0.session.sendFigures(figures); // no hello yet
  r.drain();
  assert.equal(r.s0.session.readsFigures, true);
  assert.equal(r.s0.session.takes("measure"), true);
  r.s0.session.sendFigures(figures);
  r.drain();
  assert.deepEqual(got, [{ cpu: 0.5 }]);
  // Behind: later ones say more.
  r.connection!.ends[0].outBytes = 1 << 20;
  r.s0.session.sendFigures(figures);
  r.connection!.ends[0].outBytes = 0;
  r.drain();
  assert.equal(got.length, 1);

  // The older release's hello says nothing of what it reads: it links all the same.
  const old = new Rig();
  old.connect();
  old.feed(0, helloFrame());
  assert.equal(old.s0.session.isLive, true);
  assert.equal(old.s0.session.readsFigures, false);
  assert.equal(old.s0.session.takes("measure"), false);
  const before = old.connection!.ends[0].sent.length;
  old.s0.session.sendFigures(figures);
  assert.equal(old.connection!.ends[0].sent.length, before);
});

test("a player's file is asked for and answered, but not of a release from before it", () => {
  const r = new Rig();
  const got: unknown[] = [];
  r.s1.options.asked = (ask) => got.push(ask);
  r.s0.options.answered = (answer) => got.push(answer);
  assert.equal(r.s0.session.ask({ n: 1, mac: "aa" }), false); // no connection
  r.connect();
  r.drain();
  assert.equal(r.s0.session.ask({ n: 2, mac: "aa" }), true);
  assert.equal(r.s1.session.answer({ n: 2, part: { days: [] } }), true);
  r.drain();
  assert.deepEqual(got, [
    { n: 2, mac: "aa" },
    { n: 2, part: { days: [] } },
  ]);
  const old = new Rig();
  old.connect();
  old.feed(0, helloFrame());
  assert.equal(old.s0.session.ask({ n: 1, mac: "aa" }), false);
});

test("how long there has been no connection goes on over failed tries and a handover", () => {
  const r = new Rig();
  r.advance(1000);
  assert.equal(r.s0.session.downMs, 1000);
  r.connect();
  r.drain();
  assert.equal(r.s0.session.downMs, undefined);
  r.cut();
  r.advance(3000);
  // One that connects and says nothing is no connection.
  r.connect();
  r.cut();
  r.advance(1000);
  assert.equal(r.s0.session.downMs, 4000);
  const state = r.s0.session.handOver();
  const next = new PeerSession(r.s0.options);
  next.takeOver(state);
  r.advance(500);
  assert.equal(next.downMs, 4500);
  // An older release doesn't say since when.
  next.takeOver({ ...state, downAt: undefined });
  assert.equal(next.downMs, 0);
});

test("acked frames leave by a head index, compacting only when large or empty", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const frames = Array.from({ length: 70 }, (_, i) => control(`f${i}`));
  for (const frame of frames) r.s0.session.send(frame);
  const s = inside(r.s0.session);
  assert.equal(keptCount(r.s0.session), 70);
  assert.equal(s.keptHead, 0);
  for (let n = 1; n <= 63; n++) {
    r.feed(0, ackFrame(n));
    assert.equal(s.keptHead, n);
    assert.equal(s.kept.length, 70);
    assert.equal(keptCount(r.s0.session), 70 - n);
  }
  // At 64 with half or more behind it, it compacts.
  r.feed(0, ackFrame(64));
  assert.equal(s.keptHead, 0);
  assert.equal(s.kept.length, 6);
  assert.deepEqual(s.kept.map(hex), frames.slice(64).map(hex));
  r.feed(0, ackFrame(70));
  assert.equal(s.kept.length, 0);
  assert.equal(s.keptHead, 0);
  assert.equal(keptCount(r.s0.session), 0);
  assert.equal(s.keptBytes, 0);
});

test("handOver keeps only frames after keptHead; reconnect resends just those", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const frames = [control("a"), ptp("b"), control("c"), ptp("d")];
  for (const frame of frames) r.s0.session.send(frame);
  r.pump(0, 4 + frames[0]!.length);
  assert.equal(inside(r.s1.session).got, 1);
  r.feed(0, ackFrame(1));
  assert.equal(inside(r.s0.session).keptHead, 1);
  const state = r.s0.session.handOver();
  assert.deepEqual(state.kept.map(hex), frames.slice(1).map(hex));
  const next = new PeerSession(r.s0.options);
  next.takeOver(state);
  assert.equal(inside(next).keptHead, 0);
  assert.equal(keptCount(next), 3);
  assert.equal(
    inside(next).keptBytes,
    frames.slice(1).reduce((n, frame) => n + frame.length, 0),
  );
  r.s0.session = next;
  r.s1.frames.length = 0;
  r.cut();
  r.connect();
  r.drain();
  assert.deepEqual(r.s1.frames.map(hex), frames.slice(1).map(hex));
});

test("an ack beyond the unacked frames is rejected even with acked frames still in the array", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  for (const text of ["a", "b", "c", "d"]) r.s0.session.send(control(text));
  r.feed(0, ackFrame(2));
  assert.equal(inside(r.s0.session).keptHead, 2);
  assert.equal(inside(r.s0.session).kept.length, 4);
  r.feed(0, ackFrame(5));
  assert.equal(r.s0.session.isLive, false);
  assert.deepEqual(r.s0.downs, ["bad data: an ack for what wasn't sent"]);
});

test("received frames are zero-copy views of the incoming bytes", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  let seen: Uint8Array | undefined;
  r.s0.options.frame = (bytes) => {
    seen = bytes;
  };
  const wire = framed(CONTROL, Buffer.from("view"));
  const holder = new Uint8Array(wire.length + 10);
  holder.set(wire, 5);
  const chunk = holder.subarray(5, 5 + wire.length);
  r.s0.session.received(r.connection!.ends[0], chunk);
  assert.ok(seen);
  assert.equal(seen.buffer, holder.buffer);
  assert.equal(seen.byteOffset, 5 + 4);
  assert.equal(Buffer.from(seen).toString("hex"), wire.subarray(4).toString("hex"));
});

test("sending a frame writes its length header and payload as separate chunks without copying", () => {
  const r = new Rig();
  r.connect();
  r.drain();
  const transport = r.connection!.ends[0];
  transport.raw.length = 0;
  const frame = control("zero copy");
  r.s0.session.send(frame);
  assert.equal(transport.raw.length, 2);
  assert.equal(transport.raw[0]!.length, 4);
  assert.equal(Buffer.from(transport.raw[0]!).readUInt32LE(0), frame.length);
  assert.equal(transport.raw[1], frame);
  assert.equal(inside(r.s0.session).keptBytes, frame.length);
});
