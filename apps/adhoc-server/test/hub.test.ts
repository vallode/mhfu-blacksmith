import assert from "node:assert/strict";
import { test } from "node:test";
import { Hub, type Link } from "../src/hub.js";
import { ghostPacket } from "../src/ghost.js";
import {
  INIT_PDP,
  INIT_PTP_ACCEPT,
  INIT_PTP_CONNECT,
  INIT_PTP_LISTEN,
  OPCODE_CHAT,
  OPCODE_CONNECT,
  OPCODE_CONNECT_BSSID,
  OPCODE_DISCONNECT,
  OPCODE_LOGIN,
  OPCODE_SCAN,
  OPCODE_SCAN_COMPLETE,
  BEACON,
  BEACON_BSSID,
} from "../src/protocol.js";

class FakeLink implements Link {
  got: Uint8Array[] = [];
  closedWith?: string;
  send(data: Uint8Array) {
    this.got.push(data);
  }
  close(reason: string) {
    this.closedWith = reason;
  }
  take(): Uint8Array {
    const all = Buffer.concat(this.got);
    this.got = [];
    return new Uint8Array(all);
  }
}

function mac(n: number): Uint8Array {
  return Uint8Array.of(0x02, 0, 0, 0, 0, n);
}

function login(m: Uint8Array, name: string, product = "ULES01213"): Uint8Array {
  const out = new Uint8Array(144);
  out[0] = OPCODE_LOGIN;
  out.set(m, 1);
  out.set(new TextEncoder().encode(name), 7);
  out.set(new TextEncoder().encode(product), 135);
  return out;
}

function connect(group: string): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = OPCODE_CONNECT;
  out.set(new TextEncoder().encode(group), 1);
  return out;
}

function init(
  type: number,
  src: Uint8Array,
  sport: number,
  dst: Uint8Array = new Uint8Array(6),
  dport = 0,
): Uint8Array {
  const out = new Uint8Array(24);
  const view = new DataView(out.buffer);
  view.setInt32(0, type, true);
  out.set(src, 4);
  view.setUint16(12, sport, true);
  out.set(dst, 14);
  view.setUint16(22, dport, true);
  return out;
}

function pdp(dst: Uint8Array, dport: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(14 + payload.length);
  const view = new DataView(out.buffer);
  out.set(dst, 0);
  view.setUint16(8, dport, true);
  view.setUint32(10, payload.length, true);
  out.set(payload, 14);
  return out;
}

/** Datagrams in what a PDP link got: [sender MAC's last byte, sender port, payload]. */
function datagrams(bytes: Uint8Array): [number, number, Uint8Array][] {
  const out: [number, number, Uint8Array][] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let at = 0; at < bytes.length;) {
    const size = view.getUint32(at + 10, true);
    out.push([bytes[at + 5], view.getUint16(at + 8, true), bytes.slice(at + 14, at + 14 + size)]);
    at += 14 + size;
  }
  return out;
}

const BROADCAST = new Uint8Array(6).fill(0xff);

/** Control logins for these players, as a PPSSPP does before it opens relay sockets. */
function logIn(hub: Hub, ...ns: number[]): FakeLink[] {
  return ns.map((n) => {
    const ctl = new FakeLink();
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(n), `P${n}`));
    return ctl;
  });
}

function player(hub: Hub, n: number, group = "POKKE", port = 20100, product = "ULES01213") {
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(n), `P${n}`, product));
  hub.data(ctl, connect(group));
  const po = new FakeLink();
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(n), port));
  return { ctl, po };
}

test("players in a group are told of each other, with the group's BSSID last", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1);
  const first = a.ctl.take();
  assert.equal(first[0], OPCODE_CONNECT_BSSID);
  assert.equal(first.length, 7);
  const b = player(hub, 2);
  const toA = a.ctl.take();
  assert.equal(toA[0], OPCODE_CONNECT);
  assert.equal(toA[1 + 128 + 5], 2); // B's MAC
  assert.equal(new TextDecoder().decode(toA.subarray(1, 3)), "P2");
  const toB = b.ctl.take();
  assert.equal(toB[0], OPCODE_CONNECT);
  assert.equal(toB[1 + 128 + 5], 1);
  assert.equal(toB[139], OPCODE_CONNECT_BSSID);
  assert.deepEqual(toB.subarray(140, 146), first.subarray(1, 7));
  // B leaves: A hears B's IP go.
  hub.data(b.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  const gone = a.ctl.take();
  assert.equal(gone[0], OPCODE_DISCONNECT);
  assert.deepEqual(gone.subarray(1, 5), toA.subarray(135, 139));
});

test("a scan lists the game's groups only, then completes", () => {
  const hub = new Hub({ flushMs: 0 });
  player(hub, 1, "HALL01");
  player(hub, 2, "OTHER", 20100, "ULUS10000");
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(9), "Scanner", "ULJM05500")); // MHFU's JP code: the same game
  hub.data(ctl, Uint8Array.of(OPCODE_SCAN));
  const got = ctl.take();
  assert.equal(got[0], OPCODE_SCAN);
  assert.equal(new TextDecoder().decode(got.subarray(1, 7)), "HALL01");
  assert.equal(got[15], OPCODE_SCAN_COMPLETE);
  assert.equal(got.length, 16);
});

test("a Whetstone disc's scan ends with the beacon, and nobody can join it", () => {
  const hub = new Hub({ flushMs: 0 });
  player(hub, 1, "POKKE", 20100, "WHST00001");
  player(hub, 2, "HALL01"); // MHFU's EU code: another game
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(9), "Scanner", "WHST00001"));
  hub.data(ctl, Uint8Array.of(OPCODE_SCAN));
  const got = ctl.take();
  const name = (at: number) =>
    new TextDecoder().decode(got.subarray(at, at + 8)).replace(/\0+$/, "");
  assert.equal(got.length, 15 * 2 + 1);
  assert.equal(name(1), "POKKE");
  assert.equal(got[15], OPCODE_SCAN);
  assert.equal(name(16), BEACON);
  assert.deepEqual(got.subarray(24, 30), BEACON_BSSID);
  assert.equal(got[30], OPCODE_SCAN_COMPLETE);
  hub.data(ctl, connect(BEACON));
  assert.equal(ctl.closedWith, "the beacon isn't a group");
});

test("a group of the same name in another game is another group", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1);
  const b = player(hub, 2, "POKKE", 20100, "ULUS10000");
  // Each hears only its own BSSID: neither is told of the other.
  assert.equal(a.ctl.take().length, 7);
  assert.equal(b.ctl.take().length, 7);
  assert.equal(hub.stats().groups.length, 2);
});

test("a broadcast goes once to everyone else in the group with the port open", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1);
  const b = player(hub, 2);
  const c = player(hub, 3);
  const other = player(hub, 4, "ELSE");
  hub.data(a.po, pdp(BROADCAST, 20100, Uint8Array.of(1, 2, 3)));
  for (const p of [b, c])
    assert.deepEqual(datagrams(p.po.take()), [[1, 20100, Uint8Array.of(1, 2, 3)]]);
  assert.equal(a.po.take().length, 0);
  assert.equal(other.po.take().length, 0);
  assert.equal(hub.totals.pdpIn, 1);
  assert.equal(hub.totals.pdpDelivered, 2);
});

test("a datagram split across messages still arrives whole, and unicast reaches its MAC", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1);
  const b = player(hub, 2);
  const bytes = pdp(mac(2), 20100, Uint8Array.of(9, 8, 7, 6));
  hub.data(a.po, bytes.subarray(0, 5));
  assert.equal(b.po.got.length, 0);
  hub.data(a.po, bytes.subarray(5));
  assert.deepEqual(datagrams(b.po.take()), [[1, 20100, Uint8Array.of(9, 8, 7, 6)]]);
});

test("batching sends what a connection gets in a flush as one message", () => {
  const timers: (() => void)[] = [];
  const hub = new Hub({ flushMs: 16, setTimer: (fn) => timers.push(fn), clearTimer: () => {} });
  const a = player(hub, 1);
  const b = player(hub, 2);
  timers.splice(0).forEach((fn) => fn());
  b.po.take();
  for (let k = 0; k < 3; k++) hub.data(a.po, pdp(BROADCAST, 20100, Uint8Array.of(k)));
  assert.equal(b.po.got.length, 0);
  timers.splice(0).forEach((fn) => fn());
  assert.equal(b.po.got.length, 1);
  assert.equal(datagrams(b.po.take()).length, 3);
});

test("a flush bigger than the output buffer arrives whole and in order", () => {
  const timers: (() => void)[] = [];
  const hub = new Hub({ flushMs: 10, setTimer: (fn) => timers.push(fn), clearTimer: () => {} });
  const a = player(hub, 1);
  const b = player(hub, 2);
  timers.splice(0).forEach((fn) => fn());
  b.po.take();
  // 300 datagrams of 200 bytes in one read, past the first buffer's size.
  const parts = [];
  for (let k = 0; k < 300; k++) parts.push(pdp(mac(2), 20100, new Uint8Array(200).fill(k & 0xff)));
  hub.data(a.po, Buffer.concat(parts));
  timers.splice(0).forEach((fn) => fn());
  assert.equal(b.po.got.length, 1);
  const got = datagrams(b.po.take());
  assert.equal(got.length, 300);
  got.forEach(([from, port, payload], k) => {
    assert.equal(from, 1);
    assert.equal(port, 20100);
    assert.equal(payload.length, 200);
    assert.ok(payload.every((x) => x === (k & 0xff)));
  });
});

test("PTP: connect reaches the listener, accept pairs them, data goes both ways", () => {
  const hub = new Hub({ flushMs: 0 });
  logIn(hub, 1, 2);
  const listen = new FakeLink();
  hub.open("po", listen);
  hub.data(listen, init(INIT_PTP_LISTEN, mac(1), 30));
  const conn = new FakeLink();
  hub.open("po", conn);
  hub.data(conn, init(INIT_PTP_CONNECT, mac(2), 4000, mac(1), 30));
  const request = listen.take();
  assert.equal(request.length, 10);
  assert.equal(request[5], 2);
  assert.equal(new DataView(request.buffer).getUint16(8, true), 4000);
  const accept = new FakeLink();
  hub.open("po", accept);
  hub.data(accept, init(INIT_PTP_ACCEPT, mac(1), 30, mac(2), 4000));
  assert.equal(conn.take()[5], 1);
  assert.equal(accept.take()[5], 2);
  hub.data(conn, Uint8Array.of(4, 0, 0, 0, 1, 2, 3, 4));
  assert.deepEqual(accept.take(), Uint8Array.of(4, 0, 0, 0, 1, 2, 3, 4));
  hub.data(accept, Uint8Array.of(1, 0, 0, 0, 9));
  assert.deepEqual(conn.take(), Uint8Array.of(1, 0, 0, 0, 9));
  hub.closed(accept);
  assert.equal(conn.closedWith, "peer closed");
});

test("PTP connect with no listener waits, then gives up", () => {
  const timers: (() => void)[] = [];
  let now = 0;
  const hub = new Hub({
    flushMs: 0,
    now: () => now,
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {},
  });
  logIn(hub, 2);
  const conn = new FakeLink();
  hub.open("po", conn);
  hub.data(conn, init(INIT_PTP_CONNECT, mac(2), 4000, mac(1), 30));
  // As the stock relay: it tries every 250 ms for 5 s.
  while (now < 4750) {
    now += 250;
    timers.shift()!();
    assert.equal(conn.closedWith, undefined);
  }
  now += 250;
  timers.shift()!();
  assert.equal(conn.closedWith, "no listener");
});

test("interest: far ghosts come through only every so often, or when they change", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, interest: { nearest: 1, farEveryMs: 500 }, now: () => now });
  const me = player(hub, 1);
  const near = player(hub, 2);
  const far = player(hub, 3);
  const say = (p: { po: FakeLink }, x: number, move = 2) =>
    hub.data(p.po, pdp(BROADCAST, 20100, ghostPacket(now, 0x8b, move, x, 0)));
  say(me, 0);
  say(near, 100);
  say(far, 5000);
  me.po.take();
  now = 300; // past the radius refresh
  say(near, 110);
  say(far, 5010);
  const got = datagrams(me.po.take()).map(([from]) => from);
  assert.deepEqual(got, [2]); // the far one was sent at 0, so not again before 500
  now = 350;
  say(far, 5020, 3); // starts running: through at once
  assert.deepEqual(
    datagrams(me.po.take()).map(([from]) => from),
    [3],
  );
  now = 900;
  say(far, 5030, 3);
  assert.deepEqual(
    datagrams(me.po.take()).map(([from]) => from),
    [3],
  );
});

test("bad logins and protocol errors close the connection", () => {
  const hub = new Hub({ flushMs: 0 });
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, connect("POKKE"));
  assert.equal(ctl.closedWith, "not logged in");
  const bad = new FakeLink();
  hub.open("ctl", bad);
  hub.data(bad, login(mac(1), "X", "ules01213"));
  assert.equal(bad.closedWith, "bad login");
});

test("chat: text ends at its first NUL, one message a second, a slow-down line from Server", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const a = player(hub, 1);
  const b = player(hub, 2);
  a.ctl.take();
  b.ctl.take();
  const chatIn = (bytes: number[]) => {
    const out = new Uint8Array(65);
    out[0] = OPCODE_CHAT;
    out.set(bytes, 1);
    return out;
  };
  hub.data(a.ctl, chatIn([0x68, 0x69, 0, 0x5a, 0x5a]));
  const got = b.ctl.take();
  assert.equal(got.length, 1 + 64 + 128);
  assert.deepEqual([...got.subarray(1, 6)], [0x68, 0x69, 0, 0, 0]); // nothing after the NUL
  assert.equal(new TextDecoder().decode(got.subarray(65, 67)), "P1");
  // Too soon: the sender hears from Server, the group hears nothing.
  now = 400;
  hub.data(a.ctl, chatIn([0x78]));
  assert.equal(b.ctl.take().length, 0);
  const slow = a.ctl.take();
  assert.equal(slow[0], OPCODE_CHAT);
  assert.equal(new TextDecoder().decode(slow.subarray(65, 71)), "Server");
  // The rejected one didn't restart the clock.
  now = 1000;
  hub.data(a.ctl, chatIn([0x79]));
  assert.equal(b.ctl.take()[1], 0x79);
  // Outside a group chat goes nowhere.
  const c = new FakeLink();
  hub.open("ctl", c);
  hub.data(c, login(mac(9), "P9"));
  c.take();
  hub.data(c, chatIn([0x7a]));
  assert.equal(c.take().length, 0);
});

test("a relay socket waits for its player's login, and is dropped if none comes", () => {
  const timers: (() => void)[] = [];
  const hub = new Hub({ flushMs: 0, setTimer: (fn) => timers.push(fn), clearTimer: () => {} });
  logIn(hub, 2);
  const early = new FakeLink();
  hub.open("po", early);
  hub.data(early, init(INIT_PDP, mac(1), 20100));
  assert.equal(early.closedWith, undefined);
  const bp = new FakeLink();
  hub.open("po", bp);
  hub.data(bp, init(INIT_PDP, mac(2), 20100));
  logIn(hub, 1); // the login that was on its way
  assert.equal(early.closedWith, undefined);
  hub.data(bp, pdp(mac(1), 20100, Uint8Array.of(2)));
  assert.deepEqual(
    datagrams(early.take()).map((d) => [...d[2]]),
    [[2]],
  );
  // A player that never logs in loses its socket when the init limit passes.
  const stranger = new FakeLink();
  hub.open("po", stranger);
  hub.data(stranger, init(INIT_PDP, mac(9), 20100));
  for (const fire of timers.splice(0)) fire();
  assert.equal(stranger.closedWith, "not logged in");
});

test("one player may hold 20 relay sockets, and closing one makes room", () => {
  const hub = new Hub({ flushMs: 0 });
  logIn(hub, 1);
  const open = (port: number) => {
    const link = new FakeLink();
    hub.open("po", link);
    hub.data(link, init(INIT_PDP, mac(1), port));
    return link;
  };
  const links = Array.from({ length: 20 }, (_, k) => open(20100 + k));
  assert.ok(links.every((l) => l.closedWith === undefined));
  assert.equal(open(30000).closedWith, "too many sockets for one player");
  hub.closed(links[0]);
  assert.equal(open(30001).closedWith, undefined);
});

test("connections are limited in all and per address, and a closed one frees its place", () => {
  const hub = new Hub({ flushMs: 0, limits: { conns: 5, perIp: 2, perMac: 20 } });
  const at = (ip: string) => {
    const link = new FakeLink() as FakeLink & { ip?: string };
    link.ip = ip;
    hub.open("ctl", link);
    return link;
  };
  const a1 = at("1.1.1.1");
  const a2 = at("1.1.1.1");
  assert.equal(at("1.1.1.1").closedWith, "too many connections");
  assert.equal(a1.closedWith, undefined);
  hub.closed(a1);
  assert.equal(at("1.1.1.1").closedWith, undefined);
  at("2.2.2.2");
  at("3.3.3.3");
  assert.equal(at("4.4.4.4").closedWith, undefined); // the fifth
  assert.equal(at("5.5.5.5").closedWith, "too many connections");
  assert.equal(hub.stats().connections, 5);
  assert.equal(hub.totals.refused, 2);
  void a2;
});

test("bytes sent with a PTP connect's init count against the early limit", () => {
  const hub = new Hub({ flushMs: 0 });
  logIn(hub, 2);
  const conn = new FakeLink();
  hub.open("po", conn);
  const early = new Uint8Array(200_000);
  hub.data(conn, new Uint8Array([...init(INIT_PTP_CONNECT, mac(2), 4000, mac(1), 30), ...early]));
  assert.equal(conn.closedWith, "too much before accept");
});

test("a socket that replaces one of the player's own needs no room at the cap", () => {
  const hub = new Hub({ flushMs: 0 });
  logIn(hub, 1);
  const open = (type: number, port: number) => {
    const link = new FakeLink();
    hub.open("po", link);
    hub.data(link, init(type, mac(1), port));
    return link;
  };
  const links = Array.from({ length: 20 }, (_, k) => open(INIT_PDP, 20100 + k));
  const again = open(INIT_PDP, 20105);
  assert.equal(again.closedWith, undefined);
  assert.equal(links[5].closedWith, "replaced");
  const listener = open(INIT_PTP_LISTEN, 30);
  assert.equal(listener.closedWith, "too many sockets for one player"); // a new one still needs room
});

test("counts: the village and each hall, by number, across disc versions", () => {
  const hub = new Hub({ flushMs: 0 });
  player(hub, 1);
  player(hub, 2, "MHP2Q000");
  player(hub, 3, "MHP2Q000", 20100, "WHST00001");
  player(hub, 4, "MHP2Q002", 20100, "WHST00001");
  player(hub, 5, "ELSEWHER");
  player(hub, 6, "MHP2Q024"); // past the last hall
  assert.deepEqual(hub.counts(), {
    hunters: 6,
    village: 1,
    halls: [
      { hall: 1, hunters: 2 },
      { hall: 3, hunters: 1 },
    ],
  });
});

test("welcome: a chat line from Server to a Whetstone disc as it logs in, once a day", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now, welcome: "Hello there" });
  const logIn = (n: number, product: string) => {
    const ctl = new FakeLink();
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(n), `P${n}`, product));
    return ctl.take();
  };
  const first = logIn(1, "WHST00001");
  assert.equal(first[0], OPCODE_CHAT);
  assert.equal(first.length, 1 + 64 + 128);
  assert.equal(new TextDecoder().decode(first.subarray(1, 12)), "Hello there");
  assert.equal(first[12], 0);
  assert.equal(new TextDecoder().decode(first.subarray(65, 71)), "Server");
  // Not again the same day, even on a new login; again a day later.
  now = 60_000;
  assert.equal(logIn(1, "WHST00001").length, 0);
  now = 24 * 60 * 60 * 1000;
  assert.equal(logIn(1, "WHST00001")[0], OPCODE_CHAT);
  // Vanilla discs aren't Whetstone's to greet.
  assert.equal(logIn(2, "ULES01213").length, 0);
});

test("welcome: none when it isn't set, and a long line is cut at 63 bytes", () => {
  const quiet = new Hub({ flushMs: 0 });
  const ctl = new FakeLink();
  quiet.open("ctl", ctl);
  quiet.data(ctl, login(mac(1), "P1", "WHST00001"));
  assert.equal(ctl.take().length, 0);
  const hub = new Hub({ flushMs: 0, welcome: "x".repeat(100) });
  const long = new FakeLink();
  hub.open("ctl", long);
  hub.data(long, login(mac(1), "P1", "WHST00001"));
  const got = long.take();
  assert.equal(got.subarray(1, 65).indexOf(0), 63);
});
