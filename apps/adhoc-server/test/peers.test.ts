import assert from "node:assert/strict";
import { hkdfSync } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { type TestContext, test } from "node:test";
import { CONTROL, decodeFrame, encodeFrame, PTP } from "../src/peer-wire.js";
import {
  DEFAULT_PEER_PORT,
  type PeerAddress,
  type PeersOptions,
  type PeerStats,
  type PeersState,
  Peers,
  parsePeers,
  parseServerId,
  SERVER_MAX,
} from "../src/peers.js";
import { until } from "./until.js";

const HOST = "127.0.0.1";
const SECRET = "the shared secret";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Seen {
  ups: number[];
  downs: [number, string][];
  frames: { id: number; bytes: Buffer }[];
  failed: { error: unknown; where: string }[];
  logs: string[];
}

type Hooks = {
  port?: number;
  secret?: string;
  up?: (id: number) => void;
  down?: (id: number, reason: string) => void;
  frame?: (id: number, bytes: Uint8Array) => void;
  failed?: (error: unknown, where: string) => void;
  figures?: (id: number, data: unknown) => void;
  hunter?: (mac: string) => Promise<unknown>;
  log?: (line: string, level?: "warn" | "error") => void;
};

function make(t: TestContext, self: number, below: PeerAddress[] = [], hooks: Hooks = {}) {
  const seen: Seen = { ups: [], downs: [], frames: [], failed: [], logs: [] };
  const { port = 0, secret = SECRET } = hooks;
  const options: PeersOptions = {
    self,
    secret,
    below,
    host: HOST,
    port,
    up: (id) => {
      seen.ups.push(id);
      hooks.up?.(id);
    },
    down: (id, reason) => {
      seen.downs.push([id, reason]);
      hooks.down?.(id, reason);
    },
    frame: (id, bytes) => {
      seen.frames.push({ id, bytes: Buffer.from(bytes) });
      hooks.frame?.(id, bytes);
    },
    figures: hooks.figures,
    hunter: hooks.hunter,
    failed: (error, where) => {
      seen.failed.push({ error, where });
      hooks.failed?.(error, where);
    },
    log: (line, level) => {
      seen.logs.push(line);
      hooks.log?.(line, level);
    },
  };
  const peers = new Peers(options);
  let closed = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    peers.stop();
  };
  t.after(stop);
  return {
    peers,
    seen,
    stop,
    handOver(): PeersState {
      const state = peers.handOver();
      closed = true;
      return state;
    },
  };
}

function socketsOf(peers: Peers): Set<net.Socket> {
  return (peers as unknown as { sockets: Set<net.Socket> }).sockets;
}

function cut(peers: Peers): void {
  for (const socket of socketsOf(peers)) socket.destroy();
}

function keyFor(secret: string, from: number, to: number): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "", `mhfu adhoc peers ${from}>${to}`, 32));
}

function knock(port: number, identity: string, from: number, to: number) {
  return new Promise<{ socket?: tls.TLSSocket; error?: string }>((resolve) => {
    const socket = tls.connect({
      host: HOST,
      port,
      ciphers: "ECDHE-PSK-CHACHA20-POLY1305",
      minVersion: "TLSv1.2",
      maxVersion: "TLSv1.2",
      pskCallback: () => ({ psk: keyFor(SECRET, from, to), identity }),
      checkServerIdentity: () => undefined,
    });
    socket.once("secureConnect", () => resolve({ socket }));
    socket.once("error", (error) => resolve({ error: error.message }));
    socket.on("error", () => {});
  });
}

const control = (id: number) => encodeFrame({ type: CONTROL, message: { t: "logout", id } });

// Reading PEERS and SERVER_ID.

test("parsePeers reads a server with its default or explicit port", () => {
  assert.deepEqual(parsePeers("0=adhoc.example.com", 1), [
    { id: 0, host: "adhoc.example.com", port: DEFAULT_PEER_PORT },
  ]);
  assert.deepEqual(parsePeers("1=sg.example.com:27315", 2), [
    { id: 1, host: "sg.example.com", port: 27315 },
  ]);
});

test("parsePeers keeps an IPv6 address in brackets, with or without a port", () => {
  assert.deepEqual(parsePeers("0=[::1]:1234", 1), [{ id: 0, host: "::1", port: 1234 }]);
  assert.deepEqual(parsePeers("0=[2001:db8::1]", 1), [
    { id: 0, host: "2001:db8::1", port: DEFAULT_PEER_PORT },
  ]);
});

test("parsePeers trims spaces around each server and skips empty parts", () => {
  assert.deepEqual(parsePeers(" 0=one.example , 1=two.example:1234 , ", 2), [
    { id: 0, host: "one.example", port: DEFAULT_PEER_PORT },
    { id: 1, host: "two.example", port: 1234 },
  ]);
});

test("parsePeers reads empty and undefined text as no servers", () => {
  assert.deepEqual(parsePeers("", 1), []);
  assert.deepEqual(parsePeers("  ", 1), []);
  assert.deepEqual(parsePeers(undefined, 1), []);
});

test("parsePeers throws at an entry it can't read", () => {
  for (const bad of ["nonsense", "0", "0=", "0=host:port", "0::1", "0=host:1:2"])
    assert.throws(() => parsePeers(bad, 1), /PEERS: can't read/, bad);
});

test("parsePeers throws at a port 0, above 65535, or a port that isn't a number", () => {
  assert.throws(() => parsePeers("0=host:0", 1), /can't read/);
  assert.throws(() => parsePeers("0=host:65536", 1), /can't read/);
  assert.throws(() => parsePeers("0=host:abc", 1), /can't read/);
  assert.deepEqual(parsePeers("0=host:1,1=other:65535", 2), [
    { id: 0, host: "host", port: 1 },
    { id: 1, host: "other", port: 65535 },
  ]);
});

test("parsePeers requires every server to be below self", () => {
  assert.deepEqual(parsePeers("0=host", 1), [{ id: 0, host: "host", port: DEFAULT_PEER_PORT }]);
  assert.throws(() => parsePeers("1=host", 1), /isn't below/);
  assert.throws(() => parsePeers("2=host", 1), /isn't below/);
  assert.throws(() => parsePeers("0=host", 0), /isn't below/);
});

test("parsePeers throws at a server there twice", () => {
  assert.throws(() => parsePeers("0=a,0=b", 2), /there twice/);
  assert.deepEqual(parsePeers("0=a,1=b", 2), [
    { id: 0, host: "a", port: DEFAULT_PEER_PORT },
    { id: 1, host: "b", port: DEFAULT_PEER_PORT },
  ]);
});

test("parseServerId reads empty or missing text as home, and the rest as a number", () => {
  assert.equal(parseServerId(undefined), 0);
  assert.equal(parseServerId(""), 0);
  assert.equal(parseServerId("0"), 0);
  assert.equal(parseServerId("42"), 42);
  assert.equal(parseServerId(String(SERVER_MAX)), SERVER_MAX);
});

test("parseServerId throws at a negative, fractional, too big, or non-numeric id", () => {
  for (const bad of ["-1", "1.5", String(SERVER_MAX + 1), "abc", "Infinity"])
    assert.throws(() => parseServerId(bad), /SERVER_ID:/, bad);
});

// Linking two servers and passing frames.

test("two servers link, and frames go both ways", async (t) => {
  const home = make(t, 0);
  await home.peers.start();
  assert.deepEqual(home.peers.stats(), []);
  const other = make(t, 1, [{ id: 0, host: HOST, port: home.peers.port! }]);
  await other.peers.start();
  await until("linked", () => home.seen.ups.includes(1) && other.seen.ups.includes(0));

  const toHome = control(7);
  const toOther = encodeFrame({ type: PTP, stream: 3, ours: true, data: Uint8Array.of(9, 8) });
  home.peers.send(1, toOther);
  other.peers.send(0, toHome);
  home.peers.send(5, toHome); // no session with 5: dropped
  await until(
    "frames both ways",
    () => home.seen.frames.length >= 1 && other.seen.frames.length >= 1,
  );

  assert.equal(home.seen.frames[0]!.id, 1);
  assert.deepEqual(decodeFrame(home.seen.frames[0]!.bytes), decodeFrame(toHome));
  assert.equal(other.seen.frames[0]!.id, 0);
  assert.deepEqual(decodeFrame(other.seen.frames[0]!.bytes), decodeFrame(toOther));
  assert.deepEqual(home.seen.downs, []);
  assert.deepEqual(other.seen.downs, []);
});

test("three servers form a mesh: 1 dials 0, and 2 dials 0 and 1", async (t) => {
  const home = make(t, 0);
  await home.peers.start();
  const one = make(t, 1, [{ id: 0, host: HOST, port: home.peers.port! }]);
  await one.peers.start();
  const two = make(t, 2, [
    { id: 0, host: HOST, port: home.peers.port! },
    { id: 1, host: HOST, port: one.peers.port! },
  ]);
  await two.peers.start();
  await until(
    "the mesh",
    () => home.seen.ups.length === 2 && one.seen.ups.length === 2 && two.seen.ups.length === 2,
  );
  assert.deepEqual(new Set(home.seen.ups), new Set([1, 2]));
  assert.deepEqual(new Set(one.seen.ups), new Set([0, 2]));
  assert.deepEqual(new Set(two.seen.ups), new Set([0, 1]));

  const servers = [home, one, two];
  const pairs: [number, number][] = [
    [0, 1],
    [0, 2],
    [1, 2],
  ];
  let n = 0;
  for (const [a, b] of pairs) {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      servers[from]!.peers.send(to, control(++n));
    }
  }
  await until("every pair", () => servers.every((s) => s.seen.frames.length === 2));
  servers.forEach((server, id) => {
    const heard = server.seen.frames.map((f) => f.id);
    assert.deepEqual(new Set(heard), new Set([0, 1, 2].filter((other) => other !== id)));
    assert.deepEqual(server.seen.downs, []);
    assert.equal(decodeFrame(server.seen.frames[0]!.bytes).type, CONTROL);
  });
});

test("a wrong secret never links", async (t) => {
  const home = make(t, 0, [], { secret: "right" });
  await home.peers.start();
  const port = home.peers.port!;
  const wrong = make(t, 1, [{ id: 0, host: HOST, port }], { secret: "wrong" });
  await wrong.peers.start();
  const right = make(t, 2, [{ id: 0, host: HOST, port }], { secret: "right" });
  await right.peers.start();
  await until("the right one links", () => home.seen.ups.includes(2) && right.seen.ups.includes(0));
  // Enough for the wrong one to try and fail more than once.
  await sleep(300);
  assert.deepEqual(wrong.seen.ups, []);
  assert.deepEqual(home.seen.ups, [2]);
  assert.deepEqual(right.seen.ups, [0]);
  // It knows of the home, which it can't reach.
  assert.deepEqual(
    wrong.peers.stats().map((p) => [p.id, p.connected]),
    [[0, false]],
  );
  assert.deepEqual(home.seen.downs, []);
});

test("plain TCP junk to the port harms nothing, and a proper peer still links after", async (t) => {
  const home = make(t, 0);
  await home.peers.start();
  const port = home.peers.port!;
  const junk = net.connect(port, HOST);
  junk.on("error", () => {});
  await new Promise<void>((resolve) => junk.once("connect", () => resolve()));
  await new Promise<void>((resolve) =>
    junk.write(Buffer.from("this is not TLS at all\r\n\x00\xff"), () => resolve()),
  );
  junk.destroy();

  const other = make(t, 1, [{ id: 0, host: HOST, port }]);
  await other.peers.start();
  await until("linked", () => home.seen.ups.includes(1) && other.seen.ups.includes(0));

  const more = net.connect(port, HOST);
  more.on("error", () => {});
  await new Promise<void>((resolve) => more.once("connect", () => resolve()));
  await new Promise<void>((resolve) => more.write(Buffer.from("more junk"), () => resolve()));
  more.destroy();

  home.peers.send(1, control(1));
  other.peers.send(0, control(2));
  await until(
    "frames both ways",
    () => home.seen.frames.length === 1 && other.seen.frames.length === 1,
  );
  assert.deepEqual([home.seen.ups, home.seen.downs], [[1], []]);
  assert.deepEqual([other.seen.ups, other.seen.downs], [[0], []]);
});

test("an identity not above self is refused, as is one above SERVER_MAX or not a number", async (t) => {
  const target = make(t, 2);
  await target.peers.start();
  const port = target.peers.port!;

  for (const identity of ["2", "1", String(SERVER_MAX + 1), "x"]) {
    const { socket, error } = await knock(port, identity, Math.max(0, Number(identity) || 0), 2);
    assert.equal(socket, undefined, `identity ${identity}`);
    assert.equal(typeof error, "string", `identity ${identity}`);
  }
  assert.deepEqual(target.peers.stats(), []);
  assert.deepEqual(target.seen.ups, []);

  const { socket } = await knock(port, "3", 3, 2);
  assert.ok(socket, "a valid identity links");
  await until("the session", () => target.peers.stats().length === 1);
  const [{ downMs, ...stats }] = target.peers.stats() as [PeerStats];
  assert.equal(typeof downMs, "number");
  assert.deepEqual(stats, {
    ...{ id: 3, linked: false, connected: false, rttMs: undefined, older: undefined },
  });
  socket.destroy();
});

// Surviving a cut and a handover.

test("a cut connection comes back with no up or down, and reliable frames sent meanwhile arrive", async (t) => {
  const home = make(t, 0);
  await home.peers.start();
  const other = make(t, 1, [{ id: 0, host: HOST, port: home.peers.port! }]);
  await other.peers.start();
  await until("linked", () => home.seen.ups.includes(1) && other.seen.ups.includes(0));
  assert.deepEqual([home.seen.ups.length, other.seen.ups.length], [1, 1]);

  cut(home.peers);
  cut(other.peers);
  await until(
    "both sockets gone",
    () => socketsOf(home.peers).size === 0 && socketsOf(other.peers).size === 0,
  );
  const toHome = control(11);
  const toOther = encodeFrame({ type: PTP, stream: 4, ours: false, data: Uint8Array.of(1, 2) });
  other.peers.send(0, toHome);
  home.peers.send(1, toOther);

  await until(
    "frames arrive",
    () => home.seen.frames.length === 1 && other.seen.frames.length === 1,
  );
  assert.deepEqual(decodeFrame(home.seen.frames[0]!.bytes), decodeFrame(toHome));
  assert.deepEqual(decodeFrame(other.seen.frames[0]!.bytes), decodeFrame(toOther));
  assert.deepEqual(home.seen.ups, [1]);
  assert.deepEqual(other.seen.ups, [0]);
  assert.deepEqual(home.seen.downs, []);
  assert.deepEqual(other.seen.downs, []);
});

test("a handover to a new server on the same port goes on with no up or down", async (t) => {
  const home = make(t, 0);
  await home.peers.start();
  const port = home.peers.port!;
  const other = make(t, 1, [{ id: 0, host: HOST, port }]);
  await other.peers.start();
  await until("linked", () => home.seen.ups.includes(1) && other.seen.ups.includes(0));

  const state = home.handOver();
  const next = make(t, 0, [], { port });
  next.peers.takeOver(state);
  const toOther = control(21);
  const toHome = encodeFrame({ type: PTP, stream: 8, ours: true, data: Uint8Array.of(3) });
  other.peers.send(0, toOther);
  next.peers.send(1, toHome);
  await next.peers.start();
  await until("listening again", () => next.peers.port === port);

  await until(
    "frames arrive",
    () => next.seen.frames.length === 1 && other.seen.frames.length === 1,
  );
  assert.deepEqual(decodeFrame(next.seen.frames[0]!.bytes), decodeFrame(toOther));
  assert.deepEqual(decodeFrame(other.seen.frames[0]!.bytes), decodeFrame(toHome));
  assert.deepEqual(next.seen.ups, []);
  assert.deepEqual(next.seen.downs, []);
  assert.deepEqual(other.seen.ups, [0]);
  assert.deepEqual(other.seen.downs, []);
});

test("a connection still in its handshake as a server hands over goes to the new one", async (t) => {
  const home = make(t, 0);
  await home.peers.start();
  const port = home.peers.port!;
  const other = make(t, 1, [{ id: 0, host: HOST, port }]);
  await other.peers.start();
  await until("linked", () => home.seen.ups.includes(1) && other.seen.ups.includes(0));

  // The next connection has reached the old server, but its handshake hasn't begun.
  const { server } = home.peers as unknown as { server: tls.Server };
  const state = new Promise<PeersState>((resolve) => {
    server.once("connection", () => resolve(home.handOver()));
  });
  cut(other.peers);
  const next = make(t, 0, [], { port });
  next.peers.takeOver(await state);
  await next.peers.start();
  const toHome = control(31);
  other.peers.send(0, toHome);

  await until("the frame arrives", () => next.seen.frames.length + home.seen.frames.length > 0);
  assert.deepEqual(home.seen.frames, []);
  assert.deepEqual(decodeFrame(next.seen.frames[0]!.bytes), decodeFrame(toHome));
  assert.deepEqual([home.seen.ups, home.seen.downs], [[1], []]);
  assert.deepEqual([next.seen.ups, next.seen.downs], [[], []]);
  assert.deepEqual([other.seen.ups, other.seen.downs], [[0], []]);
});

test("start resolves while the port is in use, and listens once it is freed", async (t) => {
  const blocker = net.createServer();
  await new Promise<void>((resolve) => blocker.listen(0, HOST, resolve));
  const port = (blocker.address() as net.AddressInfo).port;
  const waiting = make(t, 0, [], { port });
  await waiting.peers.start();
  assert.equal(waiting.peers.port, undefined);
  assert.deepEqual(waiting.seen.logs, []);

  await new Promise<void>((resolve) => blocker.close(() => resolve()));
  await until("listening once free", () => waiting.peers.port === port);
  assert.deepEqual(waiting.seen.logs, []);
});

// Callbacks, rtt and stats.

test("a throw in a frame callback goes to failed and the link lives on", async (t) => {
  const boom = new Error("boom");
  let first = true;
  const home = make(t, 0, [], {
    frame: () => {
      if (first) {
        first = false;
        throw boom;
      }
    },
  });
  await home.peers.start();
  const other = make(t, 1, [{ id: 0, host: HOST, port: home.peers.port! }]);
  await other.peers.start();
  await until("linked", () => home.seen.ups.includes(1) && other.seen.ups.includes(0));

  other.peers.send(0, control(1));
  await until("failed", () => home.seen.failed.length === 1);
  assert.equal(home.seen.failed[0]!.error, boom);
  assert.equal(home.seen.failed[0]!.where, "peer 1 frame");
  assert.deepEqual(home.seen.downs, []);

  const second = control(2);
  const back = control(3);
  other.peers.send(0, second);
  home.peers.send(1, back);
  await until(
    "the link lives on",
    () => home.seen.frames.length === 2 && other.seen.frames.length === 1,
  );
  assert.deepEqual(decodeFrame(home.seen.frames[1]!.bytes), decodeFrame(second));
  assert.deepEqual(decodeFrame(other.seen.frames[0]!.bytes), decodeFrame(back));
  assert.deepEqual(home.seen.downs, []);
  assert.deepEqual(other.seen.downs, []);
});

test("a throw linking or unlinking goes to failed too", async (t) => {
  const boom = new Error("boom");
  const home = make(t, 0, [], {
    up: () => {
      throw boom;
    },
    down: () => {
      throw boom;
    },
  });
  await home.peers.start();
  const other = make(t, 1, [{ id: 0, host: HOST, port: home.peers.port! }]);
  await other.peers.start();
  await until("linked", () => home.seen.failed.length === 1 && other.seen.ups.includes(0));
  assert.equal(home.seen.failed[0]!.error, boom);
  assert.equal(home.seen.failed[0]!.where, "peer 1 linking");

  // A second hello is bad data: the session ends and down is called.
  other.peers.send(0, Uint8Array.of(16));
  await until("unlinked", () => home.seen.failed.length === 2);
  assert.equal(home.seen.failed[1]!.error, boom);
  assert.equal(home.seen.failed[1]!.where, "peer 1 unlinking");
  assert.equal(home.seen.downs.length, 1);
  assert.match(home.seen.downs[0]![1], /^bad data:/);
});

test("rtt becomes a number and stats lists the linked server", async (t) => {
  const home = make(t, 0);
  await home.peers.start();
  assert.equal(home.peers.rtt(1), undefined);
  const other = make(t, 1, [{ id: 0, host: HOST, port: home.peers.port! }]);
  await other.peers.start();
  await until("linked", () => home.seen.ups.includes(1) && other.seen.ups.includes(0));

  await until(
    "rtt measured",
    () => typeof home.peers.rtt(1) === "number" && typeof other.peers.rtt(0) === "number",
  );
  assert.ok(home.peers.rtt(1)! >= 0);
  assert.ok(other.peers.rtt(0)! >= 0);
  assert.equal(home.peers.rtt(2), undefined);

  const stats = home.peers.stats();
  assert.equal(stats.length, 1);
  assert.equal(stats[0]!.id, 1);
  assert.equal(stats[0]!.linked, true);
  assert.equal(stats[0]!.connected, true);
  assert.equal(typeof stats[0]!.rttMs, "number");
  assert.ok(Number.isInteger(stats[0]!.rttMs));
  assert.ok(stats[0]!.rttMs! >= 0);
});

test("figures go to every server that takes them, and are made only if one does", async (t) => {
  const got: unknown[] = [];
  const home = make(t, 0);
  let made = 0;
  home.peers.sendFigures(() => made++);
  assert.equal(made, 0);
  assert.equal(home.peers.measures(1), false);
  await home.peers.start();
  const other = make(t, 1, [{ id: 0, host: HOST, port: home.peers.port! }], {
    figures: (id, data) => got.push([id, data]),
  });
  await other.peers.start();
  await until("linked", () => home.seen.ups.includes(1) && other.seen.ups.includes(0));
  assert.equal(home.peers.measures(1), true);
  home.peers.sendFigures(() => ({ cpu: 0.5 }));
  await until("the figures", () => got.length > 0);
  assert.deepEqual(got, [[0, { cpu: 0.5 }]]);
  assert.equal(home.peers.stats()[0]!.downMs, undefined);
});

test("a server expected, or named in PEERS, is listed as down until it comes", async (t) => {
  const home = make(t, 0);
  home.peers.expect(1);
  const [stats] = home.peers.stats();
  assert.equal(stats!.connected, false);
  assert.ok(stats!.downMs! >= 0);
});

test("a player's file is asked of another server; none from one that can't say, or isn't there", async (t) => {
  const broken = new Error("no disk");
  const a = make(t, 0, [], { hunter: async (mac) => ({ of: mac }) });
  await a.peers.start();
  const b = make(t, 1, [{ id: 0, host: HOST, port: a.peers.port! }], {
    hunter: () => Promise.reject(broken),
  });
  await b.peers.start();
  await until("the link", () => a.seen.ups.length > 0 && b.seen.ups.length > 0);
  // Each ask gets its own answer.
  assert.deepEqual(await Promise.all(["m1", "m2"].map((mac) => b.peers.askHunter(0, mac))), [
    { of: "m1" },
    { of: "m2" },
  ]);
  assert.equal(await a.peers.askHunter(1, "m1"), undefined);
  assert.deepEqual(b.seen.failed, [{ error: broken, where: "peer 0 hunter" }]);
  assert.equal(await a.peers.askHunter(7, "m1"), undefined);
  // Not an ask at all, as of a later release's: a failure noted, and the link stays.
  (b.peers as unknown as { sessions: Map<number, { ask(a: unknown): boolean }> }).sessions
    .get(0)!
    .ask(null);
  await until("the failure", () => a.seen.failed.length === 1);
  assert.deepEqual(await b.peers.askHunter(0, "m3"), { of: "m3" });
});
