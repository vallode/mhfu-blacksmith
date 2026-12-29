import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALIVE_PACKET,
  Hub,
  type Link,
  withoutDatagrams,
  LOGIN_LIMIT_MS,
  SCANS_PER_SECOND,
} from "../src/hub.js";
import {
  ghostPacket,
  identityPacket,
  statePacket,
  stateToV1,
  v1ToIdentity,
  v1ToState,
} from "../src/ghost.js";
import {
  HUB_IP,
  HUB_MAC,
  INIT_PDP,
  INIT_PTP_ACCEPT,
  INIT_PTP_CONNECT,
  INIT_PTP_LISTEN,
  OPCODE_CHAT,
  OPCODE_CONNECT,
  OPCODE_CONNECT_BSSID,
  OPCODE_DISCONNECT,
  OPCODE_LOGIN,
  OPCODE_PING,
  OPCODE_SCAN,
  OPCODE_SCAN_COMPLETE,
  BEACON,
  BEACON_BSSID,
} from "../src/protocol.js";
import { Names } from "../src/names.js";
import type { Linker } from "../src/link.js";
import { Clock, type Sink, World } from "./linked.js";

class FakeLink implements Link {
  ip?: string;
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
  const a = player(hub, 1, "HALL01");
  const first = a.ctl.take();
  assert.equal(first[0], OPCODE_CONNECT_BSSID);
  assert.equal(first.length, 7);
  const b = player(hub, 2, "HALL01");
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

test("a Whetstone disc's scan lists the village's group once, with nobody in it too, and joining makes it", () => {
  const hub = new Hub({ flushMs: 0 });
  /** What a scan lists: each group's name, and its BSSID. */
  const scan = (link: FakeLink) => {
    link.take();
    hub.data(link, Uint8Array.of(OPCODE_SCAN));
    const got = link.take();
    const listed: [string, Uint8Array][] = [];
    for (let at = 0; got[at] === OPCODE_SCAN; at += 15)
      listed.push([
        new TextDecoder().decode(got.subarray(at + 1, at + 9)).replace(/\0+$/, ""),
        got.slice(at + 9, at + 15),
      ]);
    return listed;
  };
  const names = (link: FakeLink) => scan(link).map(([name]) => name);
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(9), "Scanner", "WHST00002"));
  const village = scan(ctl).filter(([name]) => name === "POKKE");
  assert.equal(village.length, 1);
  assert.equal(hub.stats().groups.length, 0, "listed, not made");

  // Someone in it: still once, and the same group.
  const other = player(hub, 1, "POKKE", 20100, "WHST00002");
  assert.deepEqual(
    scan(ctl).filter(([name]) => name === "POKKE"),
    village,
  );
  // Its last hunter leaves between the scan and the join: a rescan lists it still, and the join makes it.
  hub.data(other.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  assert.equal(names(ctl).filter((name) => name === "POKKE").length, 1);
  hub.data(ctl, connect("POKKE"));
  assert.equal(ctl.closedWith, undefined);
  assert.deepEqual(ctl.take().slice(-6), village[0]![1], "the BSSID the scan gave");

  // Another game's scan has no village.
  const stock = new FakeLink();
  hub.open("ctl", stock);
  hub.data(stock, login(mac(8), "Stock", "ULES01213"));
  assert.deepEqual(names(stock), []);
});

test("a group of the same name in another game is another group", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1, "HALL01");
  const b = player(hub, 2, "HALL01", 20100, "ULUS10000");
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

/** Two players in a group, all they were sent on the way taken, with a clock and timers by hand. */
async function batched(flushMs: number) {
  let now = 1000;
  const timers: (() => void)[] = [];
  const waits: number[] = [];
  const setTimer = (fn: () => void, ms: number) => {
    waits.push(ms);
    return timers.push(fn);
  };
  const hub = new Hub({ flushMs, now: () => now, setTimer, clearTimer: () => {} });
  const a = player(hub, 1);
  const b = player(hub, 2);
  await Promise.resolve();
  const fire = () => timers.splice(0).forEach((fn) => fn());
  fire();
  b.po.take();
  const send = (...ks: number[]) =>
    hub.data(a.po, Buffer.concat(ks.map((k) => pdp(mac(2), 20100, Uint8Array.of(k)))));
  return { hub, a, b, waits, send, fire, timers, move: (ms: number) => (now += ms) };
}

test("batching: a quiet connection gets a read's datagrams at once, in one message, with no timer", async () => {
  const { b, send, timers, move } = await batched(10);
  move(10);
  send(1, 2);
  assert.equal(b.po.got.length, 0, "not before the read is through");
  await Promise.resolve();
  assert.equal(b.po.got.length, 1);
  assert.equal(datagrams(b.po.take()).length, 2);
  assert.equal(timers.length, 0);
});

test("batching: what follows within flushMs waits and goes together, then it's quiet again", async () => {
  const { b, send, fire, timers, waits, move } = await batched(10);
  move(10);
  send(1);
  await Promise.resolve();
  b.po.take();
  move(9);
  send(2);
  send(3);
  await Promise.resolve();
  assert.equal(b.po.got.length, 0);
  assert.equal(timers.length, 1);
  assert.equal(waits.at(-1), 1, "what's left of the 10 ms since the last write");
  fire();
  assert.equal(b.po.got.length, 1);
  assert.deepEqual(
    datagrams(b.po.take()).map(([, , p]) => p[0]),
    [2, 3],
  );
  // Counted from that write.
  move(9);
  send(4);
  await Promise.resolve();
  assert.equal(b.po.got.length, 0);
  fire();
  b.po.take();
  move(10);
  send(5);
  await Promise.resolve();
  assert.equal(b.po.got.length, 1);
});

test("batching: a timer that's late doesn't hold up or repeat what goes at once", async () => {
  const { b, send, fire, move } = await batched(10);
  move(10);
  send(1);
  await Promise.resolve();
  b.po.take();
  move(1);
  send(2);
  move(20);
  send(3);
  await Promise.resolve();
  assert.deepEqual(
    datagrams(b.po.take()).map(([, , p]) => p[0]),
    [2, 3],
  );
  fire();
  assert.equal(b.po.got.length, 0);
});

for (const how of ["at once", "by the timer"])
  test(`batching: one connection's failure while sending ${how} doesn't keep the others' from them`, async () => {
    const { hub, a, b, move, fire } = await batched(10);
    const c = player(hub, 3);
    const all = (k: number) => hub.data(a.po, pdp(BROADCAST, 20100, Uint8Array.of(k)));
    await Promise.resolve();
    fire();
    move(10);
    if (how === "by the timer") {
      all(1);
      await Promise.resolve();
      move(1);
    }
    b.po.take();
    c.po.take();
    const fails = () => {
      throw new Error("broken");
    };
    // Sending to b fails, and then dropping it does.
    b.po.send = fails;
    (hub as unknown as { reoffset: () => void }).reoffset = fails;
    all(2);
    await Promise.resolve();
    fire();
    assert.deepEqual(
      datagrams(c.po.take()).map(([, , p]) => p[0]),
      [2],
    );
  });

test("batching: a clock set back doesn't make a connection wait", async () => {
  const { b, send, move } = await batched(10);
  move(-5000);
  send(1);
  await Promise.resolve();
  assert.equal(b.po.got.length, 1);
});

test("batching: what would go at once goes before a handover, and nothing to one closed meanwhile", async () => {
  const first = await batched(10);
  first.move(10);
  first.send(1);
  first.hub.handOver();
  assert.equal(first.b.po.got.length, 1);
  await Promise.resolve();
  assert.equal(first.b.po.got.length, 1, "once");

  const second = await batched(10);
  second.move(10);
  second.send(1);
  second.hub.closed(second.b.po, "closed by the player");
  const { length } = second.b.po.got;
  await Promise.resolve();
  assert.equal(second.b.po.got.length, length);
});

test("a flush bigger than the output buffer arrives whole and in order", async () => {
  const { a, hub, b, move } = await batched(10);
  move(10);
  // 300 datagrams of 200 bytes in one read, past the first buffer's size.
  const parts = [];
  for (let k = 0; k < 300; k++) parts.push(pdp(mac(2), 20100, new Uint8Array(200).fill(k & 0xff)));
  hub.data(a.po, Buffer.concat(parts));
  await Promise.resolve();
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

test("chat: text ends at its first NUL, a burst of five then one a second, a slow-down line from Server", () => {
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
  // Four more at once: all through, the burst is five.
  for (let k = 0; k < 4; k++) hub.data(a.ctl, chatIn([0x61 + k]));
  assert.equal(b.ctl.take().length, 4 * (1 + 64 + 128));
  assert.equal(a.ctl.take().length, 0);
  // A sixth too soon: the sender hears from Server, the group hears nothing.
  now = 400;
  hub.data(a.ctl, chatIn([0x78]));
  assert.equal(b.ctl.take().length, 0);
  const slow = a.ctl.take();
  assert.equal(slow[0], OPCODE_CHAT);
  assert.equal(new TextDecoder().decode(slow.subarray(65, 71)), "Server");
  // A second after the first spend, one more; the rejected one cost nothing.
  now = 1000;
  hub.data(a.ctl, chatIn([0x79]));
  assert.equal(b.ctl.take()[1], 0x79);
  hub.data(a.ctl, chatIn([0x7a]));
  assert.equal(b.ctl.take().length, 0);
  a.ctl.take();
  // Refills by whole seconds, from where the last refill left off.
  now = 3500;
  for (let k = 0; k < 3; k++) hub.data(a.ctl, chatIn([0x30 + k]));
  assert.equal(b.ctl.take().length, 2 * (1 + 64 + 128));
  assert.equal(a.ctl.take().length, 1 + 64 + 128);
  now = 4000;
  hub.data(a.ctl, chatIn([0x40]));
  assert.equal(b.ctl.take()[1], 0x40);
  // Never more than five banked, however long the wait.
  now = 60000;
  for (let k = 0; k < 6; k++) hub.data(a.ctl, chatIn([0x50 + k]));
  assert.equal(b.ctl.take().length, 5 * (1 + 64 + 128));
  assert.equal(a.ctl.take().length, 1 + 64 + 128);
  // Outside a group chat goes nowhere.
  const c = new FakeLink();
  hub.open("ctl", c);
  hub.data(c, login(mac(9), "P9"));
  c.take();
  hub.data(c, chatIn([0x7a]));
  assert.equal(c.take().length, 0);
});

test("a relay socket waits for its player's login for as long as it's open", () => {
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  const hub = new Hub({
    flushMs: 0,
    setTimer: (fn, ms) => (timers.set(++next, { fn, ms }), next),
    clearTimer: (h) => timers.delete(h as number),
  });
  const fire = (upTo: number) => {
    for (const [h, t] of [...timers]) {
      if (t.ms > upTo) continue;
      timers.delete(h);
      t.fn();
    }
  };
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
  // A socket that never sends its init goes when the init limit passes.
  const mute = new FakeLink();
  hub.open("po", mute);
  // A PDP socket whose player hasn't logged in by the init limit is held for as long as
  // it's open (PPSSPP would only open another, a stutter each time); a PTP one goes.
  const stranger = new FakeLink();
  hub.open("po", stranger);
  hub.data(stranger, init(INIT_PDP, mac(9), 20100));
  hub.data(stranger, pdp(mac(2), 20100, Uint8Array.of(1))); // more bytes: still the one wait
  const ptp = new FakeLink();
  hub.open("po", ptp);
  hub.data(ptp, init(INIT_PTP_CONNECT, mac(8), 20100, mac(1), 20100));
  fire(5000);
  assert.equal(mute.closedWith, "no init");
  assert.equal(ptp.closedWith, "not logged in");
  assert.equal(stranger.closedWith, undefined);
  assert.equal(timers.size, 0);
  // Held, its datagrams are let go: by the time a login comes they aren't news.
  const big = pdp(mac(2), 20100, new Uint8Array(1000));
  for (let i = 0; i < 200; i++) hub.data(stranger, big);
  assert.equal(stranger.closedWith, undefined);
  logIn(hub, 9);
  assert.equal(bp.take().length, 0); // nothing held came through
  hub.data(stranger, pdp(mac(2), 20100, Uint8Array.of(3))); // promoted: it's sent now
  assert.deepEqual(
    datagrams(bp.take()).map((d) => [...d[2]]),
    [[3]],
  );
  // Before the init limit, a PTP socket's early bytes still have their limit.
  const ptp2 = new FakeLink();
  hub.open("po", ptp2);
  hub.data(ptp2, init(INIT_PTP_CONNECT, mac(8), 20100, mac(1), 20100));
  for (let i = 0; i < 70; i++) hub.data(ptp2, new Uint8Array(1000));
  assert.equal(ptp2.closedWith, "too much before login");
  fire(5000);
  assert.equal(timers.size, 0);
});

test("held relay sockets: the same port from the same address replaces a held one, and a player may hold 8", () => {
  const timers: (() => void)[] = [];
  const hub = new Hub({
    flushMs: 0,
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {},
  });
  const open = (n: number, port: number, ip = "1.2.3.4", type = INIT_PDP) => {
    const link = new FakeLink();
    link.ip = ip;
    hub.open("po", link);
    hub.data(link, init(type, mac(n), port));
    return link;
  };
  const settle = () => timers.splice(0).forEach((fn) => fn());
  // Within its init limit, one isn't replaced: two PPSSPPs that share a MAC, logging in at once.
  const sharedA = open(9, 20100);
  const sharedB = open(9, 20100);
  assert.ok([sharedA, sharedB].every((l) => l.closedWith === undefined));
  settle();
  // Held, one is: PPSSPP opened it again, having given up on it; from another address it isn't.
  const again = open(9, 20100);
  assert.equal(sharedA.closedWith, "replaced");
  assert.equal(sharedB.closedWith, "replaced");
  const elsewhere = open(9, 20100, "5.6.7.8");
  assert.equal(again.closedWith, undefined);
  // PTP sockets on one port may wait for different peers, and go at the init limit.
  const ptp1 = open(9, 4000, "1.2.3.4", INIT_PTP_CONNECT);
  const ptp2 = open(9, 4000, "1.2.3.4", INIT_PTP_CONNECT);
  assert.ok([ptp1, ptp2].every((l) => l.closedWith === undefined));
  settle();
  assert.equal(ptp1.closedWith, "not logged in");
  assert.equal(ptp2.closedWith, "not logged in");
  // Up to 8 held for one MAC, then the newest takes the oldest's place; other MACs aren't counted.
  const more = [];
  for (let port = 20101; port < 20107; port++) more.push(open(9, port));
  const stranger = open(10, 20100);
  settle();
  assert.ok([again, elsewhere, ...more, stranger].every((l) => l.closedWith === undefined));
  const ninth = open(9, 20107);
  settle();
  assert.equal(again.closedWith, "replaced");
  assert.ok([elsewhere, ...more, ninth, stranger].every((l) => l.closedWith === undefined));
  // The login takes them all.
  logIn(hub, 9);
  assert.ok([elsewhere, ...more, ninth].every((l) => l.closedWith === undefined));
});

test("held relay sockets: 64 an address and 1000 in all, each swept after 3 minutes of silence", () => {
  let now = 0;
  const timers: (() => void)[] = [];
  const hub = new Hub({
    flushMs: 0,
    now: () => now,
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {},
  });
  const settle = () => timers.splice(0).forEach((fn) => fn());
  let n = 0;
  const open = (ip: string) => {
    const link = new FakeLink();
    link.ip = ip;
    hub.open("po", link);
    hub.data(link, init(INIT_PDP, mac(1000 + n++), 20100)); // a MAC each
    return link;
  };
  const here = Array.from({ length: 65 }, () => open("1.2.3.4"));
  settle();
  assert.equal(here.filter((l) => l.closedWith === undefined).length, 64);
  assert.equal(here[64].closedWith, "not logged in");
  const many: FakeLink[] = [];
  for (let k = 0; many.length < 940; k++) many.push(open(`10.0.${k >> 6}.${k & 63}`));
  settle();
  assert.equal(many.filter((l) => l.closedWith === undefined).length, 936); // 64 + 936 = 1000
  // Silence: one that keeps sending stays; the others go 3 minutes after they last sent.
  const talker = here[0];
  now = 100_000;
  hub.data(talker, pdp(mac(2), 20100, Uint8Array.of(1)));
  now = 179_999;
  hub.sweep();
  assert.equal(here[1].closedWith, undefined);
  now = 180_000;
  hub.sweep();
  assert.equal(here[1].closedWith, "silent for 180 s");
  assert.equal(talker.closedWith, undefined);
  // A waiting one, within its init limit, isn't swept; a logged-in relay socket never is.
  const fresh = open("1.2.3.4");
  now = 1_000_000;
  hub.sweep();
  assert.equal(talker.closedWith, "silent for 900 s");
  assert.equal(fresh.closedWith, undefined);
  settle();
  assert.equal(fresh.closedWith, undefined); // room again: held
});

test("sweep: a control connection goes after 3 minutes of silence, 1 in a hall; what's sent to it doesn't count", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const [village, hall] = logIn(hub, 1, 2);
  hub.data(village, connect("POKKE"));
  hub.data(hall, connect("MHP2Q000"));
  now = 59_999;
  const [third] = logIn(hub, 3);
  hub.data(third, connect("MHP2Q000")); // news to the hall's player meanwhile
  assert.ok(hall.take().length > 0);
  hub.sweep();
  assert.equal(hall.closedWith, undefined);
  now = 60_000;
  hub.sweep();
  assert.equal(hall.closedWith, "silent for 60 s");
  now = 179_999;
  hub.sweep();
  assert.equal(village.closedWith, undefined);
  now = 180_000;
  hub.sweep();
  assert.equal(village.closedWith, "silent for 180 s");
});

test("sweep: a relay socket left behind by its player's login goes once it's silent too", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const lost = player(hub, 1);
  const here = player(hub, 2);
  now = 100_000;
  hub.data(here.ctl, Uint8Array.of(OPCODE_PING));
  now = 180_000;
  hub.sweep(); // the lost player's login goes, and with it what kept the socket
  hub.sweep();
  assert.equal(lost.ctl.closedWith, "silent for 180 s");
  assert.equal(lost.po.closedWith, "silent for 180 s");
  assert.equal(here.po.closedWith, undefined); // as quiet, but still logged in
});

test("withoutDatagrams: keeps the init and a datagram on its way, copying only when it lets one go", () => {
  const head = init(INIT_PDP, mac(1), 20100);
  const whole = pdp(mac(2), 20100, Uint8Array.of(1, 2, 3));
  const part = whole.subarray(0, 5);
  const one = new Uint8Array([...head, ...part]);
  assert.equal(withoutDatagrams(one), one); // nothing whole: the same bytes
  const two = new Uint8Array([...head, ...whole]);
  const cut = withoutDatagrams(two)!;
  assert.equal(cut.buffer, two.buffer); // only the init: a view
  assert.deepEqual([...cut], [...head]);
  assert.deepEqual(
    [...withoutDatagrams(new Uint8Array([...head, ...whole, ...part]))!],
    [...head, ...part],
  );
});

test("a shared MAC goes back to the newest login still open when a newer one ends", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, log: (line) => lines.push(line) });
  // Light is in a hall with a friend; two strangers log in on Light's MAC and go.
  const light = player(hub, 1, "MHP2Q015");
  const friend = player(hub, 2, "MHP2Q015");
  const [second, third] = logIn(hub, 1, 1);
  hub.closed(third);
  assert.ok(lines.some((l) => l.includes("back to an older login")));
  assert.equal(hub.stats().clients["020000000001"]!.group, undefined); // the second's: no group
  hub.closed(second);
  assert.equal(hub.stats().users, 2);
  assert.equal(hub.stats().clients["020000000001"]!.group, "MHP2Q015");
  // The quest's departure opens new sockets: Light's are let in, and reach the friend.
  const socket = new FakeLink();
  hub.open("po", socket);
  hub.data(socket, init(INIT_PDP, mac(1), 20001));
  const there = new FakeLink();
  hub.open("po", there);
  hub.data(there, init(INIT_PDP, mac(2), 20001));
  hub.data(socket, pdp(mac(2), 20001, Uint8Array.of(7)));
  assert.deepEqual(datagrams(there.take()), [[1, 20001, Uint8Array.of(7)]]);
  const listen = new FakeLink();
  hub.open("po", listen);
  hub.data(listen, init(INIT_PTP_LISTEN, mac(1), 4000));
  const ptp = new FakeLink();
  hub.open("po", ptp);
  hub.data(ptp, init(INIT_PTP_CONNECT, mac(2), 4001, mac(1), 4000));
  assert.ok(listen.take().length > 0);
  // With the last login gone, so is the player.
  hub.closed(light.ctl);
  assert.equal(hub.stats().users, 1);
  assert.equal(friend.ctl.closedWith, undefined);
});

test("a player an older release forgot over a shared MAC is logged in again by the handover", () => {
  const before = new Hub({ flushMs: 0 });
  const [older] = logIn(before, 1);
  player(before, 1, "MHP2Q015");
  const { state, links } = before.handOver();
  assert.equal(state.users.length, 1);
  state.users = [];
  const hub = new Hub({ flushMs: 0 });
  hub.takeOver(state, links);
  assert.equal(hub.stats().users, 1);
  assert.equal(hub.stats().clients["020000000001"]!.group, "MHP2Q015"); // the newest
  const socket = new FakeLink();
  hub.open("po", socket);
  hub.data(socket, init(INIT_PTP_LISTEN, mac(1), 4000));
  assert.equal(hub.stats().clients["020000000001"]!.relays, 2);
  assert.equal(older.closedWith, undefined);
});

test("relay sockets held or waiting for a forgotten player are let in by the handover", () => {
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const options = {
    flushMs: 0,
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      const timer = { at: now + ms, fn };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer: unknown) => {
      const at = timers.indexOf(timer as (typeof timers)[number]);
      if (at >= 0) timers.splice(at, 1);
    },
  };
  const run = (to: number) => {
    now = to;
    for (const timer of timers.filter((t) => t.at <= now)) {
      options.clearTimer(timer);
      timer.fn();
    }
  };
  const before = new Hub(options);
  // A state as the older release leaves it: the login open, its MAC forgotten, sockets waiting.
  const held = from(before, "po", "10.0.0.1", init(INIT_PDP, mac(1), 20001));
  run(5000);
  const listen = from(before, "po", "10.0.0.1", init(INIT_PTP_LISTEN, mac(1), 4000));
  const { state, links } = before.handOver();
  const other = new Hub(options);
  const ctl = from(other, "ctl", "10.0.0.1", login(mac(1), "A"));
  const loggedIn = other.handOver();
  state.conns.push(...loggedIn.state.conns);
  links.push(...loggedIn.links);
  const hub = new Hub(options);
  hub.takeOver(state, links);
  run(11_000);
  assert.equal(listen.closedWith, undefined);
  // The held one only listens, and is reached all the same.
  const friend = player(hub, 2, "MHP2Q015", 20001);
  hub.data(friend.po, pdp(mac(1), 20001, Uint8Array.of(7)));
  assert.deepEqual(datagrams(held.take()), [[2, 20001, Uint8Array.of(7)]]);
  for (; now < 300_000; now += 2000) {
    hub.data(ctl, Uint8Array.of(OPCODE_PING));
    hub.sweep();
  }
  assert.equal(held.closedWith, undefined); // no longer held
});

/** A login or relay socket from an address of its own, for players that share a MAC. */
function from(hub: Hub, kind: "ctl" | "po", ip: string, first: Uint8Array): FakeLink {
  const link = new FakeLink();
  link.ip = ip;
  hub.open(kind, link);
  hub.data(link, first);
  return link;
}

test("a shared MAC handed back leaves the other player's relay sockets behind", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = from(hub, "ctl", "10.0.0.1", login(mac(1), "A"));
  const b = from(hub, "ctl", "10.0.0.2", login(mac(1), "B"));
  const theirs = from(hub, "po", "10.0.0.2", init(INIT_PDP, mac(1), 20100));
  const mine = from(hub, "po", "10.0.0.1", init(INIT_PDP, mac(1), 20001));
  hub.closed(b);
  assert.equal(theirs.closedWith, "its login ended");
  assert.equal(mine.closedWith, undefined);
  // B's PPSSPP opens it again: held for B's own login, not let in as A's.
  const again = from(hub, "po", "10.0.0.2", init(INIT_PDP, mac(1), 20100));
  assert.equal(hub.stats().clients["020000000001"]!.relays, 1);
  // One from an address nobody left from is A's: a carrier may give each connection its own.
  from(hub, "po", "10.0.0.3", init(INIT_PDP, mac(1), 20109));
  assert.equal(hub.stats().clients["020000000001"]!.relays, 2);
  // B logs in again: its socket is let in.
  from(hub, "ctl", "10.0.0.2", login(mac(1), "B"));
  assert.equal(hub.stats().clients["020000000001"]!.relays, 3);
  assert.equal(again.closedWith, undefined);
  assert.equal(a.closedWith, undefined);
});

test("on a shared MAC, each player's packets name only their own login", () => {
  const hub = new Hub({ flushMs: 0 });
  const client = () => hub.stats().clients["020000000001"]!;
  const says = (link: FakeLink, name: string) =>
    hub.data(link, pdp(HUB_MAC, 20100, identityPacket(name)));
  from(hub, "ctl", "10.0.0.1", login(mac(1), "A"));
  const a = from(hub, "po", "10.0.0.1", init(INIT_PDP, mac(1), 20100));
  says(a, "Ann");
  assert.equal(client().character, "Ann");
  const b = from(hub, "ctl", "10.0.0.2", login(mac(1), "B"));
  says(a, "Ann");
  assert.equal(client().name, "B");
  assert.equal(client().character, undefined);
  // From B's address, or one no login has (a carrier's): B's.
  says(from(hub, "po", "10.0.0.2", init(INIT_PDP, mac(1), 20101)), "Bo");
  assert.equal(client().character, "Bo");
  says(from(hub, "po", "10.0.0.3", init(INIT_PDP, mac(1), 20102)), "Bob");
  assert.equal(client().character, "Bob");
  // B gone, A has the MAC back, and its packets count again.
  hub.closed(b);
  says(a, "Anna");
  assert.equal(client().name, "A");
  assert.equal(client().character, "Anna");
});

test("relay sockets that may be the ended login's, from the same address, go once silent 3 minutes", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const a = from(hub, "ctl", "10.0.0.1", login(mac(1), "A"));
  const early = from(hub, "po", "10.0.0.1", init(INIT_PDP, mac(1), 20001));
  now = 1000;
  const b = from(hub, "ctl", "10.0.0.1", login(mac(1), "B"));
  const dead = from(hub, "po", "10.0.0.1", init(INIT_PDP, mac(1), 20100));
  const talking = from(hub, "po", "10.0.0.1", init(INIT_PDP, mac(1), 20109));
  hub.closed(b);
  for (; now < 200_000; now += 2000) {
    hub.data(a, Uint8Array.of(OPCODE_PING));
    hub.data(talking, pdp(mac(9), 20109, Uint8Array.of(1)));
    hub.sweep();
  }
  assert.match(dead.closedWith!, /^silent for/);
  assert.equal(early.closedWith, undefined); // from before B: A's
  assert.equal(talking.closedWith, undefined);
});

test("a shared MAC goes back to a login that's alive before a newer one gone silent", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const a = player(hub, 1, "MHP2Q015");
  const [lost] = logIn(hub, 1);
  now = 9000;
  hub.data(a.ctl, Uint8Array.of(OPCODE_PING));
  const [back] = logIn(hub, 1); // within 10 s, so the lost one stays open
  assert.equal(lost.closedWith, undefined);
  now = 12_000;
  hub.data(a.ctl, Uint8Array.of(OPCODE_PING));
  hub.closed(back);
  assert.equal(hub.stats().clients["020000000001"]!.group, "MHP2Q015");
});

test("an older login on a shared MAC that ends leaves the newer one its MAC", () => {
  const hub = new Hub({ flushMs: 0 });
  const [older] = logIn(hub, 1);
  player(hub, 1, "MHP2Q015");
  hub.closed(older);
  assert.equal(hub.stats().users, 1);
  assert.equal(hub.stats().clients["020000000001"]!.group, "MHP2Q015");
});

test("a login on a MAC whose older login has been silent 10 s takes its place; a live one is a shared MAC", () => {
  let now = 0;
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, now: () => now, log: (l) => lines.push(l) });
  const [old] = logIn(hub, 1);
  now = 9_999;
  const live = logIn(hub, 1)[0];
  assert.equal(old.closedWith, undefined);
  assert.ok(lines.some((l) => l.includes("still open: a shared MAC?")));
  lines.length = 0;
  now = 19_998;
  logIn(hub, 1);
  assert.equal(old.closedWith, "logged in again");
  assert.equal(live.closedWith, undefined); // heard at 9 999: not yet 10 s
  assert.ok(lines.some((l) => l.includes("still open: a shared MAC?")));
  // Alone and silent, it's the same PPSSPP back: nothing shared.
  lines.length = 0;
  now = 40_000;
  logIn(hub, 1);
  assert.equal(live.closedWith, "logged in again");
  assert.deepEqual(
    lines.filter((l) => /shared/i.test(l)),
    [],
  );
  assert.equal(hub.stats().users, 1);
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
    const link = new FakeLink();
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

test("counts: the village, each hall by number and the Training School, across disc versions", () => {
  const hub = new Hub({ flushMs: 0 });
  player(hub, 1);
  player(hub, 2, "MHP2Q000");
  player(hub, 3, "MHP2Q000", 20100, "WHST00001");
  player(hub, 4, "MHP2Q002", 20100, "WHST00001");
  player(hub, 5, "ELSEWHER");
  player(hub, 6, "MHP2Q024"); // past the last hall
  player(hub, 7, "MHP2A000");
  player(hub, 8, "MHP2A023", 20100, "WHST00001");
  player(hub, 9, "MHP2A024"); // past the last training room
  assert.deepEqual(hub.counts(), {
    hunters: 9,
    village: 1,
    halls: [
      { hall: 1, hunters: 2 },
      { hall: 3, hunters: 1 },
    ],
    training: 2,
  });
});

// The hub, and ghost versions.

/** The hub as adhocctl announces it: opcode, nickname[128], MAC, IP 10.255.255.254. */
const HUB_CONNECT = (() => {
  const out = new Uint8Array(139);
  out[0] = OPCODE_CONNECT;
  out.set(new TextEncoder().encode("Whetstone"), 1);
  out.set([0x02, 0x57, 0x48, 0x53, 0x54, 0x00], 129);
  out.set([0x0a, 0xff, 0xff, 0xfe], 135);
  return out;
})();

/** The CONNECTs in what a control link got, as their MACs' last bytes (the hub as "hub"). */
function connects(bytes: Uint8Array): (number | "hub")[] {
  const out: (number | "hub")[] = [];
  for (let at = 0; at < bytes.length;) {
    if (bytes[at] === OPCODE_CONNECT) {
      const isHub = bytes.subarray(at, at + 139).every((b, k) => b === HUB_CONNECT[k]);
      out.push(isHub ? "hub" : bytes[at + 134]);
      at += 139;
    } else if (bytes[at] === OPCODE_CONNECT_BSSID) at += 7;
    else if (bytes[at] === OPCODE_DISCONNECT) at += 5;
    else throw new Error(`opcode ${bytes[at]}`);
  }
  return out;
}

test("the hub is announced in POKKE, first, to the first joiner and later ones, and never leaves", () => {
  const hub = new Hub({ flushMs: 0 });
  assert.deepEqual([...HUB_MAC], [0x02, 0x57, 0x48, 0x53, 0x54, 0x00]);
  assert.equal(HUB_IP, 0x0afffffe);
  const a = player(hub, 1);
  const toA = a.ctl.take();
  assert.deepEqual(toA.subarray(0, 139), HUB_CONNECT);
  assert.equal(toA[139], OPCODE_CONNECT_BSSID);
  assert.equal(toA.length, 139 + 7);
  const b = player(hub, 2);
  assert.deepEqual(connects(a.ctl.take()), [2]); // A isn't told of the hub again
  assert.deepEqual(connects(b.ctl.take()), ["hub", 1]);
  // B leaves: A hears B go, and only B.
  hub.data(b.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  const gone = a.ctl.take();
  assert.equal(gone.length, 5);
  assert.notDeepEqual([...gone.subarray(1, 5)], [0x0a, 0xff, 0xff, 0xfe]);
  // Everyone leaves, the group goes; the next to come is told of the hub again.
  hub.closed(a.ctl);
  const c = player(hub, 3);
  assert.deepEqual(connects(c.ctl.take()), ["hub"]);
  // Not a user: nor in the stats, the status counts or the group's members.
  assert.equal(hub.stats().users, 2);
  assert.deepEqual(hub.stats().groups, [{ name: "MHFU/POKKE", members: 1 }]);
  assert.equal(hub.counts().village, 1);
  // Other groups, and POKKE in another game, have no hub... only the name counts.
  const hall = player(hub, 4, "HALL01");
  assert.deepEqual(connects(hall.ctl.take()), []);
  const other = player(hub, 5, "POKKE", 20100, "WHST00001");
  // A Whetstone disc is told of the beacon too (its MAC ends 0xD8), after the hub.
  assert.deepEqual(connects(other.ctl.take()), ["hub", 0xd8]);
  const near = player(hub, 6, "POKKEX");
  assert.deepEqual(connects(near.ctl.take()), []);
});

test("a disc that sends to the hub isn't told who was in the village first, only who comes after", () => {
  const hub = new Hub({ flushMs: 0 });
  const [v1, v2] = ["WHST00001", "WHST00002"];
  const a = player(hub, 1, "POKKE", 20100, v2);
  const b = player(hub, 2, "POKKE", 20100, v2);
  assert.deepEqual(connects(b.ctl.take()), ["hub", 0xd8]);
  assert.deepEqual(connects(a.ctl.take()), ["hub", 0xd8, 2]);
  // What each sends to the hub still reaches the other.
  hub.data(a.po, pdp(HUB_MAC, 20100, Uint8Array.of(1)));
  hub.data(b.po, pdp(HUB_MAC, 20100, Uint8Array.of(2)));
  assert.deepEqual(datagrams(b.po.take()), [[1, 20100, Uint8Array.of(1)]]);
  assert.deepEqual(datagrams(a.po.take()), [[2, 20100, Uint8Array.of(2)]]);
  // An older disc sends to each peer, so it's told of them all.
  const old = player(hub, 3, "POKKE", 20100, v1);
  assert.deepEqual(connects(old.ctl.take()), ["hub", 1, 2, 0xd8]);
  assert.deepEqual(connects(b.ctl.take()), [3]);
  // In a hall the game itself needs its peers.
  player(hub, 4, "MHP2Q000", 20100, v2);
  const d = player(hub, 5, "MHP2Q000", 20100, v2);
  assert.deepEqual(connects(d.ctl.take()), [4, 0xd8]);
});

test("nobody can log in as the hub, and a PTP connect to it fails at once", () => {
  const hub = new Hub({ flushMs: 0, setTimer: () => 0, clearTimer: () => {} });
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(HUB_MAC, "Impostor"));
  assert.equal(ctl.closedWith, "bad login");
  // Nor as the beacon, whose packets discs take as the server's (link answers, marks, event quests).
  const beacon = new FakeLink();
  hub.open("ctl", beacon);
  hub.data(beacon, login(BEACON_BSSID, "Impostor", "WHST00001"));
  assert.equal(beacon.closedWith, "bad login");
  logIn(hub, 1);
  const conn = new FakeLink();
  hub.open("po", conn);
  hub.data(conn, init(INIT_PTP_CONNECT, mac(1), 4000, HUB_MAC, 20100));
  assert.equal(conn.closedWith, "no listener");
  // To a player's MAC it waits, as before.
  const wait = new FakeLink();
  hub.open("po", wait);
  hub.data(wait, init(INIT_PTP_CONNECT, mac(1), 4001, mac(2), 20100));
  assert.equal(wait.closedWith, undefined);
});

test("logins are never given the hub's IP, nor a network or broadcast address", () => {
  const hub = new Hub({ flushMs: 0 });
  (hub as unknown as { nextIp: number }).nextIp = 0xfffffe;
  const a = player(hub, 1, "HALL01");
  const b = player(hub, 2, "HALL01");
  const ip = a.ctl.take(); // A hears B join: B's IP
  void ip;
  const toB = b.ctl.take();
  // B hears of A: A's IP is the first allowed after 10.255.255.254, wrapping past 255 and 0.
  assert.deepEqual([...toB.subarray(135, 139)], [0x0a, 0, 0, 1]);
  hub.data(b.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  assert.deepEqual([...a.ctl.take().subarray(1, 5)], [0x0a, 0, 0, 2]);
});

test("a datagram to the hub, on any port, goes to the rest of the group, as a broadcast does", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1, "POKKE", 3000);
  const b = player(hub, 2, "POKKE", 3000);
  const c = player(hub, 3, "POKKE", 3000);
  const d = player(hub, 4, "POKKE", 20100); // another port
  const other = player(hub, 5, "ELSE", 3000);
  hub.data(a.po, pdp(HUB_MAC, 3000, Uint8Array.of(1, 2, 3)));
  for (const p of [b, c])
    assert.deepEqual(datagrams(p.po.take()), [[1, 3000, Uint8Array.of(1, 2, 3)]]);
  for (const p of [a, d, other]) assert.equal(p.po.take().length, 0);
  assert.equal(hub.totals.pdpHub, 1);
  assert.equal(hub.totals.pdpDelivered, 2);
  // Outside POKKE the hub isn't there: nothing goes anywhere.
  const e = player(hub, 6, "ELSE", 3000);
  hub.data(e.po, pdp(HUB_MAC, 3000, Uint8Array.of(4)));
  assert.equal(other.po.take().length, 0);
  // Nor from a socket whose player is in no group.
  logIn(hub, 7);
  const lone = new FakeLink();
  hub.open("po", lone);
  hub.data(lone, init(INIT_PDP, mac(7), 3000));
  hub.data(lone, pdp(HUB_MAC, 3000, Uint8Array.of(5)));
  hub.data(lone, pdp(BROADCAST, 3000, Uint8Array.of(6)));
  for (const p of [a, b, c]) assert.equal(p.po.take().length, 0);
  assert.equal(hub.totals.pdpHub, 1);
});

test("alive: every aliveEvery-th v2 state to the hub is answered from the hub, the first at once, and nothing else is", () => {
  const hub = new Hub({ flushMs: 0, aliveEvery: 3 });
  const a = player(hub, 1);
  const alive = [[0, 20100, ALIVE_PACKET]];
  const state = (port = 20100) => hub.data(a.po, pdp(HUB_MAC, port, statePacket(1, 0x8b, 1, 0, 0)));
  state(); // the first, at once
  assert.deepEqual(datagrams(a.po.take()), alive);
  state();
  state();
  assert.equal(a.po.take().length, 0);
  state(); // the third after
  assert.deepEqual(datagrams(a.po.take()), alive);
  // From the hub's MAC, on the port the state went to.
  state(3000);
  state(3000);
  assert.equal(a.po.take().length, 0);
  state(3000);
  const [[last, port]] = datagrams(a.po.take());
  assert.equal(last, 0);
  assert.equal(port, 3000);
  // An identity, a v1 copy and an opaque datagram to the hub get no answer.
  hub.data(a.po, pdp(HUB_MAC, 20100, identityPacket("A")));
  hub.data(a.po, pdp(HUB_MAC, 20100, ghostPacket(1, 0x8b, 1, 0, 0, "A")));
  hub.data(a.po, pdp(HUB_MAC, 20100, Uint8Array.of(1, 2, 3)));
  assert.equal(a.po.take().length, 0);
  // Nor does a state broadcast or sent to a peer, rather than to the hub.
  const b = player(hub, 2);
  hub.data(a.po, pdp(BROADCAST, 20100, statePacket(2, 0x8b, 1, 0, 0)));
  hub.data(a.po, pdp(mac(2), 20100, statePacket(3, 0x8b, 1, 0, 0)));
  assert.equal(a.po.take().length, 0);
  b.po.take();
  // None of those counted: still three states to the next answer.
  state();
  state();
  assert.equal(a.po.take().length, 0);
  state();
  assert.deepEqual(datagrams(a.po.take()), alive);
  // Nor a state to the hub outside POKKE, where there is no hub.
  const other = player(hub, 3, "ELSE");
  hub.data(other.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  assert.equal(other.po.take().length, 0);
});

test("alive: off unless aliveEvery is set", () => {
  for (const aliveEvery of [undefined, 0]) {
    const hub = new Hub({ flushMs: 0, aliveEvery });
    const a = player(hub, 1);
    hub.data(a.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
    assert.equal(a.po.take().length, 0);
  }
});

test("a released disc's broadcast copy to the hub is dropped; its copies to peers go as before", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1);
  const b = player(hub, 2);
  const c = player(hub, 3);
  const packet = ghostPacket(1, 0x8b, 2, 5, 5, "Ana");
  // As PPSSPP sends a broadcast: a copy to each friend, the hub among them.
  for (const to of [mac(2), mac(3), HUB_MAC]) hub.data(a.po, pdp(to, 20100, packet));
  for (const p of [b, c]) assert.deepEqual(datagrams(p.po.take()), [[1, 20100, packet]]);
  assert.equal(hub.totals.pdpHub, 0);
  // A real broadcast is fanned out as ever.
  hub.data(a.po, pdp(BROADCAST, 20100, packet));
  for (const p of [b, c]) assert.deepEqual(datagrams(p.po.take()), [[1, 20100, packet]]);
});

/** Three players in POKKE: a released disc, a newer one, and one that has sent nothing. */
function mixed(hub: Hub) {
  const v1 = player(hub, 1);
  const v2 = player(hub, 2);
  const quiet = player(hub, 3);
  const all = [v1, v2, quiet];
  const take = () =>
    all.map((p) => datagrams(p.po.take()).map(([from, , payload]) => [from, payload]));
  return { v1, v2, quiet, take };
}

test("versions: each player gets its own version, or what was sent if it hasn't said", () => {
  const now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const { v1, v2, quiet, take } = mixed(hub);
  // The v2 player's state, before anyone has a version: as sent.
  const state = statePacket(0x1234, 0x8b, 2, 1, 2, { dx: 127, speed: 16 });
  hub.data(v2.po, pdp(HUB_MAC, 20100, state));
  assert.deepEqual(take(), [[[2, state]], [], [[2, state]]]);
  // The v1 player, a copy per peer: the v2 player gets v2 and the name as an identity.
  const v1Packet = ghostPacket(7, 0x8b, 3, 4, 5, "Ana");
  for (const to of [mac(2), mac(3), HUB_MAC]) hub.data(v1.po, pdp(to, 20100, v1Packet));
  assert.deepEqual(take(), [
    [],
    [
      [1, v1ToState(v1Packet)],
      [1, v1ToIdentity(v1Packet)],
    ],
    [[1, v1Packet]],
  ]);
  // The v2 player's identity: to neither the v1 player nor the quiet one, which hasn't said v2.
  const id = identityPacket("Bo", new Uint8Array(72).fill(9));
  hub.data(v2.po, pdp(HUB_MAC, 20100, id));
  assert.deepEqual(take(), [[], [], []]);
  // Its state now reaches the v1 player as v1, named from that identity; the quiet one as sent.
  hub.data(v2.po, pdp(HUB_MAC, 20100, state));
  assert.deepEqual(take(), [[[2, stateToV1(state, id)]], [], [[2, state]]]);
  assert.equal(new TextDecoder("utf-16le").decode(stateToV1(state, id).subarray(36, 40)), "Bo");
  // A socket's version is what it sent last: the v1 player turns v2, and gets the identity it
  // hasn't had with the next state.
  hub.data(v1.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  take();
  hub.data(v2.po, pdp(HUB_MAC, 20100, state));
  assert.deepEqual(take(), [
    [
      [2, state],
      [2, id],
    ],
    [],
    [[2, state]],
  ]);
  void quiet;
});

test("a v2 sender's last identity comes with the first state a v2 player is sent, once", () => {
  let now = 0;
  const hub = new Hub({
    flushMs: 0,
    interest: { nearest: 1, farEveryMs: 500, max: 1 },
    now: () => now,
  });
  const me = player(hub, 1);
  const a = player(hub, 2);
  const b = player(hub, 3);
  const got = () => datagrams(me.po.take()).map(([from, , p]) => [from, p.length]);
  // Before I've said v2: states as sent, no identity.
  const idA = identityPacket("A");
  hub.data(a.po, pdp(HUB_MAC, 20100, idA));
  hub.data(a.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 10, 0)));
  assert.deepEqual(got(), [[2, 24]]);
  hub.data(me.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  // b, elsewhere for now, has no identity yet: its state comes alone.
  hub.data(b.po, pdp(HUB_MAC, 20100, statePacket(1, 0x2e, 1, 20, 0)));
  assert.deepEqual(got(), [[3, 24]]);
  // a's next state brings the identity I missed; the one after doesn't.
  now = 100;
  hub.data(a.po, pdp(HUB_MAC, 20100, statePacket(2, 0x8b, 1, 10, 0)));
  assert.deepEqual(
    datagrams(me.po.take()).map(([from, , p]) => [from, p]),
    [
      [2, statePacket(2, 0x8b, 1, 10, 0)],
      [2, idA],
    ],
  );
  now = 200;
  hub.data(a.po, pdp(HUB_MAC, 20100, statePacket(3, 0x8b, 1, 10, 0)));
  assert.deepEqual(got(), [[2, 24]]);
  // b comes here, past the cap (a is the nearest one): its states and identity don't come,
  // nor the identity with a state.
  now = 500; // past the radius refresh
  hub.data(b.po, pdp(HUB_MAC, 20100, statePacket(2, 0x8b, 2, 20, 0)));
  hub.data(b.po, pdp(HUB_MAC, 20100, identityPacket("B")));
  hub.data(b.po, pdp(HUB_MAC, 20100, statePacket(3, 0x8b, 2, 20, 0)));
  assert.deepEqual(got(), []);
  // b comes nearer than a: its state, and then its identity.
  now = 800;
  hub.data(b.po, pdp(HUB_MAC, 20100, statePacket(4, 0x8b, 2, 5, 0)));
  assert.deepEqual(got(), [
    [3, 24],
    [3, 96],
  ]);
});

test("identities: the first time, at once on a change, otherwise at most every 2 s", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const { v1, v2, quiet, take } = mixed(hub);
  // The quiet one says v2 first; the v2 player's state, with no identity yet, comes alone.
  hub.data(quiet.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  take();
  hub.data(v2.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  assert.deepEqual(
    take()[2].map(([, p]) => (p as Uint8Array).length),
    [24],
  );
  const id = (name: string) => identityPacket(name);
  const send = (name: string) => hub.data(v2.po, pdp(HUB_MAC, 20100, id(name)));
  send("Bo"); // first
  assert.deepEqual(take()[2], [[2, id("Bo")]]);
  // Had it: the next state comes alone.
  hub.data(v2.po, pdp(HUB_MAC, 20100, statePacket(2, 0x8b, 1, 0, 0)));
  assert.equal(take()[2].length, 1);
  now = 500;
  send("Bo"); // the same, too soon
  assert.deepEqual(take()[2], []);
  now = 600;
  send("Cy"); // changed
  assert.deepEqual(take()[2], [[2, id("Cy")]]);
  now = 2599;
  send("Cy");
  assert.deepEqual(take()[2], []);
  now = 2600;
  send("Cy"); // 2 s since the last one given
  assert.deepEqual(take()[2], [[2, id("Cy")]]);
  // The equipment is part of it.
  now = 2700;
  hub.data(v2.po, pdp(HUB_MAC, 20100, identityPacket("Cy", new Uint8Array(72).fill(1))));
  assert.equal(take()[2].length, 1);

  // A v1 player's identity, made from its name, goes with its state by the same rules.
  const v1Says = (name: string) =>
    hub.data(v1.po, pdp(mac(2), 20100, ghostPacket(now, 0x8b, 1, 0, 0, name)));
  const kinds = () => take()[1].map(([, payload]) => (payload as Uint8Array).length);
  now = 10_000;
  v1Says("Ana");
  assert.deepEqual(kinds(), [24, 96]);
  now = 10_100;
  v1Says("Ana");
  assert.deepEqual(kinds(), [24]);
  now = 10_200;
  v1Says("Anb");
  assert.deepEqual(kinds(), [24, 96]);
  now = 12_200;
  v1Says("Anb");
  assert.deepEqual(kinds(), [24, 96]);
  now = 12_300;
  v1Says("Anb");
  assert.deepEqual(kinds(), [24]);
  void quiet;
});

test("away on a quest: a peer's state only when it changes place, or every 3 s; no identities", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const me = player(hub, 1);
  const peer = player(hub, 2);
  const from = () => datagrams(me.po.take()).map(([n, , data]) => [n, data.length]);
  const say = (x: number, stage = 0x8b, inVillage = true) =>
    hub.data(peer.po, pdp(HUB_MAC, 20100, statePacket(now, stage, 2, x, 0, { inVillage })));
  hub.data(peer.po, pdp(HUB_MAC, 20100, identityPacket("Peer")));
  // In the village: every state, and the identity.
  hub.data(me.po, pdp(HUB_MAC, 20100, statePacket(now, 0x8b, 1, 0, 0)));
  say(10);
  say(20);
  assert.deepEqual(from(), [
    [2, 24],
    [2, 96],
    [2, 24],
  ]);
  // On a quest: the first, then nothing until 3 s on.
  hub.data(me.po, pdp(HUB_MAC, 20100, statePacket(now, 0x8b, 1, 0, 0, { inVillage: false })));
  say(30);
  now = 100;
  say(40);
  hub.data(peer.po, pdp(HUB_MAC, 20100, identityPacket("Peer2")));
  now = 2900;
  say(50);
  assert.deepEqual(from(), [[2, 24]]);
  now = 3000;
  say(60);
  assert.deepEqual(from(), [[2, 24]]);
  // A change of place comes through at once, and so does leaving the village.
  now = 3100;
  say(70, 0x2e);
  now = 3200;
  say(80, 0x2e, false);
  now = 3300;
  say(90, 0x2e, false);
  assert.deepEqual(from(), [
    [2, 24],
    [2, 24],
  ]);
  // Back in the village: everything again, and the identity that changed meanwhile, at once.
  hub.data(me.po, pdp(HUB_MAC, 20100, statePacket(now, 0x8b, 1, 0, 0)));
  say(100);
  say(110);
  const back = datagrams(me.po.take());
  assert.deepEqual(
    back.map(([n, , data]) => [n, data.length]),
    [
      [2, 24],
      [2, 96],
      [2, 24],
    ],
  );
  assert.deepEqual([...back[1]![2]], [...identityPacket("Peer2")]);
  // Off again at once: the last trip's timings don't hold the first state back.
  hub.data(me.po, pdp(HUB_MAC, 20100, statePacket(now, 0x8b, 1, 0, 0, { inVillage: false })));
  say(120);
  assert.deepEqual(from(), [[2, 24]]);
});

test("away: a peer going offline comes through at once, even in the same place", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const me = player(hub, 1);
  const peer = player(hub, 2);
  hub.data(me.po, pdp(HUB_MAC, 20100, statePacket(now, 0x8b, 1, 0, 0, { inVillage: false })));
  const say = (move: number) =>
    hub.data(
      peer.po,
      pdp(HUB_MAC, 20100, statePacket(now, 0x8b, move, 0, 0, { inVillage: false })),
    );
  say(1);
  now = 1000;
  say(1);
  now = 1100;
  say(4); // Online going off
  assert.deepEqual(
    datagrams(me.po.take()).map(([, , data]) => data[8]),
    [1, 4],
  );
});

test("interest works on v2 state, and identities pass it unless capped", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, interest: { nearest: 1, farEveryMs: 500 }, now: () => now });
  const me = player(hub, 1);
  const near = player(hub, 2);
  const far = player(hub, 3);
  const say = (p: { po: FakeLink }, x: number, move = 2) =>
    hub.data(p.po, pdp(HUB_MAC, 20100, statePacket(now, 0x8b, move, x, 0)));
  say(me, 0);
  say(near, 100);
  say(far, 5000);
  me.po.take();
  now = 300;
  say(near, 110);
  say(far, 5010);
  assert.deepEqual(
    datagrams(me.po.take()).map(([from]) => from),
    [2],
  );
  // No cap: a far peer's identity, and its change, come through at once.
  hub.data(far.po, pdp(HUB_MAC, 20100, identityPacket("Far")));
  assert.deepEqual(
    datagrams(me.po.take()).map(([from]) => from),
    [3],
  );
  hub.data(far.po, pdp(HUB_MAC, 20100, identityPacket("Far2")));
  assert.deepEqual(
    datagrams(me.po.take()).map(([from]) => from),
    [3],
  );
});

test("INTEREST_MAX: nothing at all from past the nearest N, but leaving the place goes through", () => {
  let now = 0;
  const hub = new Hub({
    flushMs: 0,
    interest: { nearest: 1, farEveryMs: 500, max: 2 },
    now: () => now,
  });
  const me = player(hub, 1);
  const a = player(hub, 2);
  const b = player(hub, 3);
  const c = player(hub, 4);
  const v1 = player(hub, 5); // a released disc, past the cap too
  const say = (p: { po: FakeLink }, x: number, { move = 2, stage = 0x8b, inVillage = true } = {}) =>
    hub.data(p.po, pdp(HUB_MAC, 20100, statePacket(now, stage, move, x, 0, { inVillage })));
  const v1Say = (x: number) =>
    hub.data(v1.po, pdp(mac(1), 20100, ghostPacket(now, 0x8b, 2, x, 0, "Old")));
  const from = () => datagrams(me.po.take()).map(([n]) => n);
  // I've said v2 (an identity) but have no place yet: everything comes, state and identity.
  hub.data(me.po, pdp(HUB_MAC, 20100, identityPacket("Me")));
  say(c, 30);
  hub.data(c.po, pdp(HUB_MAC, 20100, identityPacket("C0")));
  assert.deepEqual(from(), [4, 4]);
  say(me, 0);
  // An identity from one with no place yet comes too, and not again with its state.
  hub.data(a.po, pdp(HUB_MAC, 20100, identityPacket("A")));
  assert.deepEqual(from(), [2]);
  say(a, 10);
  say(b, 20);
  say(c, 30);
  v1Say(40);
  me.po.take();
  now = 300; // past the radius refresh
  say(a, 10);
  say(b, 20);
  say(c, 30, { move: 3 }); // even a change of what it does
  v1Say(40);
  assert.deepEqual(from(), [2]); // b was sent at 0, so not before 500; c and the v1 one never
  now = 900;
  say(a, 10);
  say(b, 20);
  say(c, 30);
  v1Say(40);
  assert.deepEqual(from(), [2, 3]);
  // Their identities don't come either; b's does.
  hub.data(c.po, pdp(HUB_MAC, 20100, identityPacket("C")));
  hub.data(b.po, pdp(HUB_MAC, 20100, identityPacket("B")));
  assert.deepEqual(from(), [3]);
  // c changes place, then leaves the village: both go through, so it can be forgotten.
  say(c, 30, { stage: 0x2e });
  assert.deepEqual(from(), [4]);
  say(c, 30, { inVillage: false });
  assert.deepEqual(from(), [4]);
  // Its identity comes again now (changed), out of the place.
  hub.data(c.po, pdp(HUB_MAC, 20100, identityPacket("C1")));
  assert.deepEqual(from(), [4]);
  // Out of the place, they no longer count: with b gone too, the v1 one is within the cap.
  say(b, 20, { stage: 0x2e });
  assert.deepEqual(from(), [3]);
  now = 1300;
  v1Say(40);
  assert.deepEqual(from(), [5]);
});

test("malformed or short ghost packets go through untouched, as opaque datagrams", () => {
  const now = 0;
  const hub = new Hub({
    flushMs: 0,
    interest: { nearest: 1, farEveryMs: 500, max: 1 },
    now: () => now,
  });
  const { v1, v2, quiet } = mixed(hub);
  hub.data(v1.po, pdp(mac(2), 20100, ghostPacket(1, 0x8b, 1, 0, 0, "Ana")));
  hub.data(v2.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  for (const p of [v1, v2, quiet]) p.po.take();
  const cut = (p: Uint8Array, n: number) => {
    const out = new Uint8Array(n);
    out.set(p.subarray(0, Math.min(n, p.length)));
    return out;
  };
  const bad = [
    cut(statePacket(1, 0x8b, 1, 0, 0), 23),
    cut(statePacket(1, 0x8b, 1, 0, 0), 25),
    cut(statePacket(1, 0x8b, 1, 0, 0), 4),
    cut(identityPacket("X"), 95),
    cut(identityPacket("X"), 97),
    cut(ghostPacket(1, 0x8b, 1, 0, 0), 55),
    cut(ghostPacket(1, 0x8b, 1, 0, 0), 24), // v1's magic, v2's size
    new Uint8Array(24),
    new Uint8Array(96),
    new Uint8Array(56),
    new Uint8Array(0),
  ];
  for (const payload of bad) {
    // To the hub, from the v1 player (which stays v1), and to a MAC.
    hub.data(v1.po, pdp(HUB_MAC, 20100, payload));
    hub.data(v1.po, pdp(mac(2), 20100, payload));
    assert.deepEqual(datagrams(v2.po.take()), [
      [1, 20100, payload],
      [1, 20100, payload],
    ]);
    assert.deepEqual(datagrams(quiet.po.take()), [[1, 20100, payload]]);
  }
  // The v1 player is still v1: v2 state reaches it translated.
  const state = statePacket(2, 0x8b, 1, 0, 0);
  hub.data(v2.po, pdp(HUB_MAC, 20100, state));
  assert.deepEqual(datagrams(v1.po.take()), [[2, 20100, stateToV1(state)]]);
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

// The log.

test("log: a refused connection names its kind and address", () => {
  const lines: string[] = [];
  const hub = new Hub({
    flushMs: 0,
    limits: { conns: 1, perIp: 100, perMac: 20 },
    log: (l) => lines.push(l),
  });
  hub.open("ctl", new FakeLink());
  hub.open("ctl", new FakeLink());
  assert.ok(lines.some((l) => l === "refused ctl from ?: too many connections"));

  // The per-address limit is a refusal of its own.
  const byIp: string[] = [];
  const perIp = new Hub({
    flushMs: 0,
    limits: { conns: 100, perIp: 1, perMac: 20 },
    log: (l) => byIp.push(l),
  });
  const at = (ip: string) => {
    const link = new FakeLink();
    link.ip = ip;
    perIp.open("ctl", link);
  };
  at("1.1.1.1");
  at("1.1.1.1");
  assert.ok(byIp.some((l) => l === "refused ctl from 1.1.1.1: too many connections"));
});

test("log: a login, and one that leaves another on its MAC open", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, log: (l) => lines.push(l) });
  const first = new FakeLink();
  hub.open("ctl", first);
  hub.data(first, login(mac(1), "P1"));
  assert.ok(lines.some((l) => l === 'login 020000000001 "P1" ULES01213 from ?'));

  const second = new FakeLink();
  hub.open("ctl", second);
  hub.data(second, login(mac(1), "P2"));
  assert.ok(
    lines.some(
      (l) =>
        l ===
        'login 020000000001 "P2" ULES01213 from ? (another login on this MAC is still open: a shared MAC?)',
    ),
  );
});

test("log: a group joined, with its member count", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, log: (l) => lines.push(l) });
  player(hub, 1, "HALL01");
  assert.ok(lines.some((l) => l === 'join 020000000001 "P1" HALL01 (1 in it)'));
  player(hub, 2, "HALL01");
  assert.ok(lines.some((l) => l === 'join 020000000002 "P2" HALL01 (2 in it)'));
});

test("log: only a player's first relay socket is noted", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, log: (l) => lines.push(l) });
  logIn(hub, 1);
  const first = new FakeLink();
  hub.open("po", first);
  hub.data(first, init(INIT_PDP, mac(1), 20100));
  const relay = lines.filter((l) => l.startsWith("relay "));
  assert.equal(relay.length, 1);
  assert.equal(relay[0], 'relay 020000000001 "P1": first socket, port 20100');

  const second = new FakeLink();
  hub.open("po", second);
  hub.data(second, init(INIT_PDP, mac(1), 20101));
  assert.equal(lines.filter((l) => l.startsWith("relay ")).length, 1);
});

test("log: a relay socket dropped before its init is through says why", () => {
  const timers: (() => void)[] = [];
  const lines: string[] = [];
  const hub = new Hub({
    flushMs: 0,
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {},
    log: (l) => lines.push(l),
  });
  const quiet = new FakeLink();
  hub.open("po", quiet); // never sends its init
  const early = new FakeLink();
  hub.open("po", early);
  hub.data(early, init(INIT_PDP, mac(9), 20100)); // its player never logs in: it waits
  timers.splice(0).forEach((fn) => fn());
  assert.equal(quiet.closedWith, "no init");
  assert.equal(early.closedWith, undefined);
  // One that says it's bigger than any datagram can be still goes.
  hub.data(
    early,
    Uint8Array.of(...pdp(mac(1), 20100, Uint8Array.of(1)).subarray(0, 10), 0xff, 0xff, 0xff, 0x7f),
  );
  for (let i = 0; i < 70; i++) hub.data(early, new Uint8Array(1000));
  assert.equal(early.closedWith, "datagram too big");
  assert.ok(lines.some((l) => l === "relay from ? (MAC ?) dropped: no init"));
  assert.ok(lines.some((l) => l === "relay from ? (MAC 020000000009) dropped: datagram too big"));
});

test("log: a PDP socket replaced by a new one on its port says nothing", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, log: (l) => lines.push(l) });
  logIn(hub, 1);
  const first = new FakeLink();
  hub.open("po", first);
  hub.data(first, init(INIT_PDP, mac(1), 20100));
  lines.length = 0;
  const again = new FakeLink();
  hub.open("po", again);
  hub.data(again, init(INIT_PDP, mac(1), 20100));
  assert.equal(first.closedWith, "replaced");
  assert.equal(again.closedWith, undefined);
  assert.deepEqual(lines, []);
});

test("log: a control connection dropped before login says where and why", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, now: () => 0, log: (l) => lines.push(l) });
  const ctl = new FakeLink();
  ctl.ip = "1.2.3.4";
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(1), "X", "ules01213")); // a lowercase product: bad login
  assert.equal(ctl.closedWith, "bad login");
  assert.ok(
    lines.some((l) => l === "control from 1.2.3.4 dropped before login after 0 s: bad login"),
  );
});

test("log: a logout says its group, relay sockets, hunter and the reason given", () => {
  const lines: string[] = [];
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now, log: (l) => lines.push(l) });
  const p = player(hub, 1, "HALL01");
  now = 60_000;
  hub.closed(p.ctl, "silent for 60 s");
  assert.ok(
    lines.some(
      (l) =>
        l ===
        'logout 020000000001 "P1" after 60 s: silent for 60 s; group HALL01, relay sockets 1, hunter not proven',
    ),
  );
});

test("log: a logout says how long nothing had been heard, unless that's its reason", () => {
  const ends = (heard: { ctl?: number; po?: number }, reason: string) => {
    const lines: string[] = [];
    let now = 0;
    const hub = new Hub({ flushMs: 0, now: () => now, log: (l) => lines.push(l) });
    const p = player(hub, 1, "HALL01");
    for (const [link, at] of [[p.ctl, heard.ctl] as const, [p.po, heard.po] as const])
      if (at !== undefined) {
        now = at;
        hub.data(link, link === p.ctl ? Uint8Array.of(OPCODE_PING) : new Uint8Array(0));
      }
    now = 60_000;
    hub.closed(p.ctl, reason);
    return /after 60 s: (.*?);/.exec(lines.find((l) => l.startsWith("logout"))!)![1];
  };
  assert.equal(ends({}, "reset"), "reset (nothing heard for 60 s)");
  assert.equal(ends({ ctl: 40_000 }, "reset"), "reset (nothing heard for 20 s)");
  assert.equal(ends({ ctl: 40_000, po: 50_000 }, "reset"), "reset (nothing heard for 10 s)");
  assert.equal(ends({ ctl: 55_000 }, "reset"), "reset (nothing heard for 5 s)");
  assert.equal(ends({ ctl: 55_001 }, "reset"), "reset");
  assert.equal(ends({}, "silent for 60 s"), "silent for 60 s");
});

test("log: a relay socket opened since a player was last heard isn't them heard", () => {
  const lines: string[] = [];
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now, log: (l) => lines.push(l) });
  const p = player(hub, 1, "HALL01");
  now = 50_000;
  const po = new FakeLink();
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(1), 20101));
  hub.closed(p.ctl, "logged in again");
  assert.match(
    lines.find((l) => l.startsWith("logout"))!,
    /logged in again \(nothing heard for 50 s\)/,
  );
});

test("log: a hub with no log runs every logged path all the same", () => {
  const hub = new Hub({ flushMs: 0, limits: { conns: 3, perIp: 100, perMac: 20 } });
  const p = player(hub, 1);
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, connect("POKKE")); // not logged in
  assert.equal(ctl.closedWith, "not logged in");
  hub.closed(p.ctl, "silent for 60 s");
  assert.equal(hub.stats().users, 0);
});

// PPSSPP's port offset (ports.ts): each player's own is added to every port on the relay.

/** A player in `group` with PDP sockets open on these relay ports; their links by port. */
function offsetPlayer(hub: Hub, n: number, group: string, ports: number[]) {
  const first = player(hub, n, group, ports[0]);
  const po = new Map([[ports[0]!, first.po]]);
  for (const port of ports.slice(1)) {
    const link = new FakeLink();
    hub.open("po", link);
    hub.data(link, init(INIT_PDP, mac(n), port));
    po.set(port, link);
  }
  return { ctl: first.ctl, po };
}

test("port offsets: a datagram reaches a player whose offset differs, from its port", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = offsetPlayer(hub, 1, "MHP2Q001", [20000, 20102]); // offset 0
  const b = offsetPlayer(hub, 2, "MHP2Q001", [30000, 30102]); // offset 10000
  hub.data(a.po.get(20102)!, pdp(mac(2), 20102, Uint8Array.of(1, 2, 3)));
  assert.deepEqual(datagrams(b.po.get(30102)!.take()), [[1, 30102, Uint8Array.of(1, 2, 3)]]);
  hub.data(b.po.get(30102)!, pdp(mac(1), 30102, Uint8Array.of(4)));
  assert.deepEqual(datagrams(a.po.get(20102)!.take()), [[2, 20102, Uint8Array.of(4)]]);
});

test("port offsets: a broadcast reaches every member on its own offset", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = offsetPlayer(hub, 1, "MHP2Q001", [20000, 20102]);
  const b = offsetPlayer(hub, 2, "MHP2Q001", [30000, 30102]);
  const c = offsetPlayer(hub, 3, "MHP2Q001", [20000, 20102]);
  hub.data(b.po.get(30000)!, pdp(BROADCAST, 30000, Uint8Array.of(7)));
  assert.deepEqual(datagrams(a.po.get(20000)!.take()), [[2, 20000, Uint8Array.of(7)]]);
  assert.deepEqual(datagrams(c.po.get(20000)!.take()), [[2, 20000, Uint8Array.of(7)]]);
});

test("port offsets: a player whose offset isn't known sends and gets ports as they are", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = offsetPlayer(hub, 1, "MHP2Q001", [0]); // port 0 alone: not known
  const b = offsetPlayer(hub, 2, "MHP2Q001", [30100, 30102]); // 10000
  hub.data(a.po.get(0)!, pdp(mac(2), 30102, Uint8Array.of(5)));
  assert.deepEqual(datagrams(b.po.get(30102)!.take()), [[1, 0, Uint8Array.of(5)]]);
  hub.data(b.po.get(30102)!, pdp(mac(1), 0, Uint8Array.of(6)));
  assert.deepEqual(datagrams(a.po.get(0)!.take()), [[2, 30102, Uint8Array.of(6)]]);
});

test("port offsets: an offset that wraps past 65535 reaches one that doesn't", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = offsetPlayer(hub, 1, "POKKE", [20100, 20102]); // 0
  const b = offsetPlayer(hub, 2, "POKKE", [14564, 14566]); // 60000: 20100 and 20102, wrapped
  hub.data(a.po.get(20102)!, pdp(mac(2), 20102, Uint8Array.of(1)));
  assert.deepEqual(datagrams(b.po.get(14566)!.take()), [[1, 14566, Uint8Array.of(1)]]);
  hub.data(b.po.get(14566)!, pdp(mac(1), 14566, Uint8Array.of(2)));
  assert.deepEqual(datagrams(a.po.get(20102)!.take()), [[2, 20102, Uint8Array.of(2)]]);
});

for (const offset of [100, 500, 1234, 10500, 60000]) {
  test(`port offsets: in the village, one socket and a state to the hub are enough to tell ${offset}`, () => {
    const port = (20100 + offset) % 0x10000;
    const hub = new Hub({ flushMs: 0 });
    const a = offsetPlayer(hub, 1, "POKKE", [20100]);
    const b = offsetPlayer(hub, 2, "POKKE", [port]);
    hub.data(b.po.get(port)!, pdp(HUB_MAC, port, statePacket(1, 0x8b, 1, 0, 0)));
    assert.equal(datagrams(a.po.get(20100)!.take())[0]![1], 20100);
    hub.data(a.po.get(20100)!, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
    assert.equal(datagrams(b.po.get(port)!.take())[0]![1], port);
  });
}

test("port offsets: two PPSSPPs on one MAC say theirs once each, not with every state", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, log: (l) => lines.push(l) });
  const a = offsetPlayer(hub, 1, "POKKE", [20100, 20600]);
  for (let k = 1; k <= 10; k++)
    for (const port of [20100, 20600])
      hub.data(a.po.get(port)!, pdp(HUB_MAC, port, statePacket(k, 0x8b, 1, 0, 0)));
  assert.ok(lines.filter((l) => l.startsWith("offset ")).length <= 3);
});

test("port offsets: on a shared MAC, an older PPSSPP's state doesn't say the newer login's", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, log: (l) => lines.push(l) });
  const state = (port: number) => pdp(HUB_MAC, port, statePacket(1, 0x8b, 1, 0, 0));
  const a = from(hub, "ctl", "10.0.0.1", login(mac(1), "A"));
  hub.data(a, connect("POKKE"));
  const b = from(hub, "ctl", "10.0.0.2", login(mac(1), "B"));
  hub.data(b, connect("POKKE"));
  const newer = from(hub, "po", "10.0.0.2", init(INIT_PDP, mac(1), 20600));
  hub.data(newer, state(20600));
  const said = () => lines.filter((l) => l.startsWith("offset ")).at(-1)!;
  assert.match(said(), /offset 500$/);
  const older = from(hub, "po", "10.0.0.1", init(INIT_PDP, mac(1), 20100));
  hub.data(older, state(20100));
  assert.match(said(), /offset 500$/);
});

test("port offsets: the offset is forgotten with its sockets, and logged when found", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, log: (l) => lines.push(l) });
  const a = offsetPlayer(hub, 1, "MHP2Q001", [20000, 20102]);
  assert.deepEqual(
    lines.filter((l) => l.startsWith("offset ")),
    ['offset 020000000001 "P1": PPSSPP port offset 0'],
  );
  hub.closed(a.po.get(20000)!);
  hub.closed(a.po.get(20102)!);
  // Opened again at 10000 (a restart with the setting changed): B at 0 still reaches it.
  const again = new FakeLink();
  hub.open("po", again);
  hub.data(again, init(INIT_PDP, mac(1), 30102));
  const b = offsetPlayer(hub, 2, "MHP2Q001", [20000, 20102]);
  hub.data(b.po.get(20102)!, pdp(mac(1), 20102, Uint8Array.of(8)));
  assert.deepEqual(datagrams(again.take()), [[2, 30102, Uint8Array.of(8)]]);
  assert.equal(lines.filter((l) => l.startsWith("offset ")).length, 3);
});

test("port offsets: one that's known stands when the ports left open fit a rounder one too", () => {
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, log: (l) => lines.push(l) });
  const a = offsetPlayer(hub, 1, "MHP2Q001", [10000, 20109]);
  // Offset 10000: the game's own 10000 is 20000 here, the hall's port at 0.
  const b = offsetPlayer(hub, 2, "MHP2Q001", [30109, 20000]);
  const reaches = (to: FakeLink, byte: number) => {
    hub.data(a.po.get(10000)!, pdp(mac(2), 10000, Uint8Array.of(byte)));
    assert.deepEqual(datagrams(to.take()), [[1, 20000, Uint8Array.of(byte)]]);
  };
  hub.closed(b.po.get(30109)!);
  reaches(b.po.get(20000)!, 1);
  // And with every socket closed in between.
  hub.closed(b.po.get(20000)!);
  const again = new FakeLink();
  hub.open("po", again);
  hub.data(again, init(INIT_PDP, mac(2), 20000));
  reaches(again, 2);
  assert.ok(!lines.some((l) => l.startsWith(`offset 020000000002`) && l.endsWith("offset 0")));
});

test("port offsets: more ports outvote a first reading that was wrong", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = offsetPlayer(hub, 1, "MHP2Q001", [10000, 20109]);
  const b = offsetPlayer(hub, 2, "MHP2Q001", [20000, 30109]); // read as 0, then 10000
  hub.data(a.po.get(10000)!, pdp(mac(2), 10000, Uint8Array.of(3)));
  assert.deepEqual(datagrams(b.po.get(20000)!.take()), [[1, 20000, Uint8Array.of(3)]]);
});

/** A hub that logs, with players 1 and 2 logged in and a PTP connect from 2 to 1's listener. */
function ptpLogged() {
  const lines: string[] = [];
  const clock = { now: 0 };
  const hub = new Hub({
    flushMs: 0,
    now: () => clock.now,
    setTimer: () => 0,
    clearTimer: () => {},
    log: (l) => lines.push(l),
  });
  logIn(hub, 1, 2);
  const open = (bytes: Uint8Array) => {
    const link = new FakeLink();
    hub.open("po", link);
    hub.data(link, bytes);
    return link;
  };
  open(init(INIT_PTP_LISTEN, mac(1), 30));
  const connect = () => open(init(INIT_PTP_CONNECT, mac(2), 4000, mac(1), 30));
  const accept = () => open(init(INIT_PTP_ACCEPT, mac(1), 30, mac(2), 4000));
  const ptp = () => lines.filter((l) => l.startsWith("ptp "));
  return { hub, clock, connect, accept, ptp };
}

test("log: a PTP connect that never got through, at most one a player every 5 s", () => {
  const { hub, clock, connect, ptp } = ptpLogged();
  const first = connect();
  clock.now = 1200;
  hub.closed(first);
  assert.equal(ptp().length, 1);
  assert.match(
    ptp()[0]!,
    /^ptp 020000000002 ".*" port 4000 to 020000000001 ".*" port 30 failed after 1200 ms: closed by the player$/,
  );
  hub.closed(connect());
  assert.equal(ptp().length, 1);
  clock.now += 5000;
  hub.closed(connect());
  assert.equal(ptp().length, 2);
});

test("log: a PTP connection that broke is logged once, with a player gone too; one that closed isn't", () => {
  const { hub, clock, connect, accept, ptp } = ptpLogged();
  connect();
  hub.closed(accept());
  assert.deepEqual(ptp(), []);
  connect();
  hub.closed(accept(), "connection reset (ECONNRESET)");
  assert.equal(ptp().length, 1);
  assert.match(ptp()[0]!, /^ptp 020000000001 .* to 020000000002 .* broke: connection reset/);
  // Both logins gone: named by their MACs.
  clock.now += 5000;
  connect();
  const last = accept();
  for (const login of [...hub["users"].values()]) hub.closed(login.link);
  hub.closed(last, "connection timed out (ETIMEDOUT)");
  assert.match(
    ptp()[1]!,
    /^ptp 020000000001 \(not logged in\) port 30 to 020000000002 \(not logged in\) port 4000 broke: connection timed out/,
  );
});

test("port offsets: a hall packet to the beacon is the roster's at any offset, not the linker's", () => {
  let linked = 0;
  const linker = {
    packet: () => {
      linked++;
      return { replies: [] };
    },
  } as unknown as ConstructorParameters<typeof Hub>[0]["linker"];
  const hub = new Hub({ flushMs: 0, linker });
  const a = offsetPlayer(hub, 1, "MHP2Q001", [30000, 30100]);
  hub.data(a.po.get(30000)!, pdp(BEACON_BSSID, 30000, Uint8Array.of(0, 0, 0, 0, 1, 0x10, 0, 2)));
  assert.equal(linked, 0);
  // Another port to the beacon is still the linker's.
  hub.data(a.po.get(30100)!, pdp(BEACON_BSSID, 30100, Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8)));
  assert.equal(linked, 1);
});

// Whetstone's shared socket (ports.ts, SHARED_PORT): a disc from before it and one after see each other.

const magic = (text: string) => {
  const out = new Uint8Array(12);
  out.set(new TextEncoder().encode(text));
  return out;
};

test("shared socket: a newer disc's broadcast reaches an older one's feature socket, by its word", () => {
  const hub = new Hub({ flushMs: 0 });
  const newer = offsetPlayer(hub, 1, "HALL01", [20100, 20109]);
  const older = offsetPlayer(hub, 2, "HALL01", [30100, 30102, 30106, 30107]); // offset 10000
  const same = offsetPlayer(hub, 3, "HALL01", [20100, 20109]);
  const look = magic("WRD1");
  hub.data(newer.po.get(20109)!, pdp(BROADCAST, 20109, look));
  assert.deepEqual(datagrams(older.po.get(30102)!.take()), [[1, 30109, look]]);
  assert.equal(older.po.get(30106)!.take().length, 0);
  assert.deepEqual(
    datagrams(same.po.get(20109)!.take()),
    [[1, 20109, look]],
    "a newer one as before",
  );
  const gear = magic("HEQ1");
  hub.data(newer.po.get(20109)!, pdp(BROADCAST, 20109, gear));
  assert.deepEqual(datagrams(older.po.get(30106)!.take()), [[1, 30109, gear]]);
  const stats = magic("HST1");
  hub.data(newer.po.get(20109)!, pdp(mac(2), 20109, stats));
  assert.deepEqual(datagrams(older.po.get(30107)!.take()), [[1, 30109, stats]], "to its MAC too");
  hub.data(newer.po.get(20109)!, pdp(BROADCAST, 20109, magic("ZZZZ")));
  for (const port of [30100, 30102, 30106, 30107])
    assert.equal(older.po.get(port)!.take().length, 0);
});

test("shared socket: an older disc's feature packets reach a newer one's shared socket", () => {
  const hub = new Hub({ flushMs: 0 });
  const older = offsetPlayer(hub, 1, "HALL01", [20100, 20102, 20106]);
  const newer = offsetPlayer(hub, 2, "HALL01", [30100, 30109]); // offset 10000
  const look = magic("WRD1");
  hub.data(older.po.get(20102)!, pdp(BROADCAST, 20102, look));
  assert.deepEqual(datagrams(newer.po.get(30109)!.take()), [[1, 30102, look]]);
  const answer = magic("HEQA");
  hub.data(older.po.get(20106)!, pdp(mac(2), 20106, answer));
  assert.deepEqual(datagrams(newer.po.get(30109)!.take()), [[1, 30106, answer]]);
  // Hunter marks' port, which players don't send each other on: nothing stands in for it.
  hub.data(older.po.get(20100)!, pdp(mac(2), 20103, look));
  assert.equal(newer.po.get(30109)!.take().length, 0);
});

test("port offsets: PTP connect, accept and data across offsets", () => {
  const hub = new Hub({ flushMs: 0 });
  offsetPlayer(hub, 1, "MHP2Q001", [20000, 20102]); // 0
  offsetPlayer(hub, 2, "MHP2Q001", [30000, 30102]); // 10000
  const listen = new FakeLink();
  hub.open("po", listen);
  hub.data(listen, init(INIT_PTP_LISTEN, mac(1), 30));
  const conn = new FakeLink();
  hub.open("po", conn);
  // B's PPSSPP adds its 10000 to both: its port 4000 and the listener's 30.
  hub.data(conn, init(INIT_PTP_CONNECT, mac(2), 14000, mac(1), 10030));
  const request = listen.take();
  assert.equal(request[5], 2);
  assert.equal(new DataView(request.buffer).getUint16(8, true), 4000);
  const accept = new FakeLink();
  hub.open("po", accept);
  hub.data(accept, init(INIT_PTP_ACCEPT, mac(1), 30, mac(2), 4000));
  const toConn = conn.take();
  assert.equal(toConn[5], 1);
  assert.equal(new DataView(toConn.buffer).getUint16(8, true), 10030);
  assert.equal(accept.take()[5], 2);
  hub.data(conn, Uint8Array.of(4, 0, 0, 0, 1, 2, 3, 4));
  assert.deepEqual(accept.take(), Uint8Array.of(4, 0, 0, 0, 1, 2, 3, 4));
  hub.closed(conn);
  assert.equal(accept.closedWith, "peer closed");
});

test("port offsets: PTP on one offset still pairs while the connecting end's isn't known", () => {
  const hub = new Hub({ flushMs: 0 });
  logIn(hub, 2);
  offsetPlayer(hub, 1, "MHP2Q001", [30000, 30102]); // 10000; 2 has no PDP socket yet
  const listen = new FakeLink();
  hub.open("po", listen);
  hub.data(listen, init(INIT_PTP_LISTEN, mac(1), 10030));
  const conn = new FakeLink();
  hub.open("po", conn);
  hub.data(conn, init(INIT_PTP_CONNECT, mac(2), 14000, mac(1), 10030));
  assert.equal(new DataView(listen.take().buffer).getUint16(8, true), 14000);
  const accept = new FakeLink();
  hub.open("po", accept);
  hub.data(accept, init(INIT_PTP_ACCEPT, mac(1), 10030, mac(2), 14000));
  assert.equal(accept.closedWith, undefined);
  assert.equal(conn.take()[5], 1);
});

test("stats: each player's logins, relay sockets, recent logins, offset and when last heard", () => {
  let now = 1_000;
  const hub = new Hub({ flushMs: 0, now: () => now });
  // Player 1 logs in, drops and comes back three times in the hour; player 2 has no relay.
  for (let k = 0; k < 3; k++) {
    const [ctl] = logIn(hub, 1);
    now += 60_000;
    if (k < 2) hub.closed(ctl!);
  }
  const po = new FakeLink();
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(1), 30100));
  now += 1_000;
  logIn(hub, 2);
  now += 20_000;
  const { clients, totals } = hub.stats();
  const one = clients["020000000001"]!;
  assert.equal(one.logins, 1);
  assert.equal(one.relays, 1);
  assert.equal(one.loginsHour, 3);
  assert.equal(one.since, 121_000);
  assert.equal(one.heardAt, 181_000);
  const two = clients["020000000002"]!;
  assert.equal(two.relays, 0);
  assert.equal(two.loginsHour, 1);
  assert.equal(two.hunter, false);
  assert.equal(totals.logins, 4);
  assert.equal(totals.logouts, 2);
  // An hour on, the old logins no longer count.
  now += 3_600_000;
  assert.equal(hub.stats().clients["020000000001"]!.loginsHour, 0);
});

test("stats: two open logins on one MAC show as two, the newest's name and place", () => {
  const hub = new Hub({ flushMs: 0 });
  logIn(hub, 1);
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(1), "Second"));
  hub.data(ctl, connect("POKKE"));
  const one = hub.stats().clients["020000000001"]!;
  assert.equal(one.logins, 2);
  assert.equal(one.name, "Second");
  assert.equal(one.group, "POKKE");
});

test("stats: the hunter's name, from village packets, and again after a new login", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1);
  const character = () => hub.stats().clients["020000000001"]!.character;
  assert.equal(character(), undefined);
  hub.data(a.po, pdp(HUB_MAC, 20100, identityPacket("Ellis")));
  assert.equal(character(), "Ellis");
  // No name in it, or none at all: the last stands.
  hub.data(a.po, pdp(HUB_MAC, 20100, identityPacket("")));
  hub.data(a.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  assert.equal(character(), "Ellis");
  // The same socket says the same name after a new login.
  hub.data(a.po, pdp(HUB_MAC, 20100, identityPacket("Ellis")));
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(1), "Second"));
  assert.equal(character(), undefined);
  hub.data(a.po, pdp(HUB_MAC, 20100, identityPacket("Ellis")));
  assert.equal(character(), "Ellis");
  // A released disc's packet, another character.
  hub.data(a.po, pdp(BROADCAST, 20100, ghostPacket(1, 0x8b, 1, 0, 0, "Bo")));
  assert.equal(character(), "Bo");
});

test("a caught error is logged at level error", () => {
  const lines: [string, string | undefined][] = [];
  const hub = new Hub({ flushMs: 0, log: (l, level) => lines.push([l, level]) });
  hub.failed(new Error("boom"), undefined, "http /x");
  assert.equal(hub.totals.errors, 1);
  assert.equal(lines[0]![1], "error");
  assert.match(lines[0]![0], /^http \/x: error: Error: boom/);
});

// Players with no relay (Hub.checkRelay).

/** What Server said to a control connection since the last call. */
function serverSaid(link: FakeLink): string[] {
  const bytes = Buffer.from(link.take());
  const out: string[] = [];
  for (let at = 0; (at = bytes.indexOf("Server\0", at)) >= 0; at += 7)
    out.push(bytes.toString("latin1", at - 64, at).replace(/\0+$/, ""));
  return out;
}

/** A hub on a clock, swept each second as server.ts does. */
function sweptHub(more: Partial<ConstructorParameters<typeof Hub>[0]> = {}) {
  let now = 1_000_000;
  const lines: string[] = [];
  const hub = new Hub({
    ...{ flushMs: 0, now: () => now, log: (l: string) => lines.push(l), relayHelp: "Relay?" },
    ...more,
  });
  const pass = (seconds: number, ...alive: FakeLink[]) => {
    for (let k = 0; k < seconds; k++) {
      now += 1000;
      for (const link of alive) hub.data(link, Uint8Array.of(OPCODE_PING));
      hub.sweep();
    }
  };
  const enter = (n: number, group?: string, product = "WHST00002") => {
    const ctl = new FakeLink();
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(n), `P${n}`, product));
    if (group) hub.data(ctl, connect(group));
    return ctl;
  };
  const relay = (n: number) => {
    const po = new FakeLink();
    hub.open("po", po);
    hub.data(po, init(INIT_PDP, mac(n), 20100));
    return po;
  };
  const warned = () => lines.filter((l) => l.startsWith("no relay "));
  return { hub, pass, enter, relay, lines, warned, now: () => now };
}

test("no relay: said and logged once, 10 s after joining, and flagged until a relay socket opens", () => {
  const h = sweptHub();
  const ctl = h.enter(1, "POKKE");
  h.pass(9, ctl);
  assert.deepEqual(serverSaid(ctl), []);
  assert.deepEqual(h.warned(), []);
  assert.equal(h.hub.stats().clients["020000000001"]!.noRelay, false);
  assert.equal(h.hub.online()[0]!.noRelay, false);
  h.pass(1, ctl);
  assert.deepEqual(serverSaid(ctl), ["Relay?"]);
  assert.equal(h.warned().length, 1);
  assert.match(h.warned()[0]!, /^no relay 020000000001 "P1": 10 s in POKKE /);
  assert.equal(h.hub.stats().clients["020000000001"]!.noRelay, true);
  assert.deepEqual(h.hub.online(), [
    { mac: "020000000001", name: "P1", relay: false, noRelay: true },
  ]);
  h.pass(60, ctl);
  assert.deepEqual(serverSaid(ctl), []);
  assert.equal(h.warned().length, 1);
  h.relay(1);
  assert.equal(h.hub.stats().clients["020000000001"]!.noRelay, false);
  assert.deepEqual(h.hub.online(), [
    { mac: "020000000001", name: "P1", relay: true, noRelay: false },
  ]);
});

test("no relay: not for a player with a relay socket, or one who closed it, or in no group", () => {
  const h = sweptHub();
  const [a, b, c] = [h.enter(1, "POKKE"), h.enter(2, "POKKE"), h.enter(3)];
  h.relay(1);
  h.hub.closed(h.relay(2));
  h.pass(30, a, b, c);
  assert.deepEqual(h.warned(), []);
  assert.deepEqual(serverSaid(c), []);
  // Logged in long ago, but the 10 s are from joining.
  h.hub.data(c, connect("POKKE"));
  h.pass(9, c);
  assert.deepEqual(h.warned(), []);
  h.pass(1, c);
  assert.equal(h.warned().length, 1);
});

test("no relay: a relay socket left from the login before counts", () => {
  const h = sweptHub();
  const first = h.enter(1, "POKKE");
  h.relay(1);
  h.hub.closed(first);
  const again = h.enter(1, "POKKE");
  h.pass(20, again);
  assert.deepEqual(h.warned(), []);
});

test("no relay: logged each login but said at most once an hour, and again after the relay worked", () => {
  const h = sweptHub();
  const visit = () => {
    const ctl = h.enter(1, "POKKE");
    h.pass(10, ctl);
    const said = serverSaid(ctl).length;
    h.hub.data(ctl, Uint8Array.of(OPCODE_DISCONNECT));
    h.hub.closed(ctl);
    return said;
  };
  assert.deepEqual([visit(), visit()], [1, 0]);
  assert.equal(h.warned().length, 2);
  h.pass(3580);
  assert.equal(visit(), 1, "an hour on");
  const ctl = h.enter(1, "POKKE");
  const po = h.relay(1);
  h.hub.closed(po);
  h.hub.closed(ctl);
  assert.equal(visit(), 1, "it worked in between: news again");
});

test("no relay: a disc that isn't Whetstone's, or no line set, is logged only", () => {
  const stock = sweptHub();
  const ctl = stock.enter(1, "POKKE", "ULES01213");
  stock.pass(10, ctl);
  assert.equal(stock.warned().length, 1);
  assert.deepEqual(serverSaid(ctl), []);
  const quiet = sweptHub({ relayHelp: undefined, log: undefined });
  const other = quiet.enter(1, "POKKE");
  quiet.pass(10, other);
  assert.equal(quiet.hub.online()[0]!.noRelay, true);
  assert.deepEqual(serverSaid(other), []);
});

test("no relay: players told over an hour ago are forgotten once there are many", () => {
  const h = sweptHub({ limits: { conns: 1e6, perIp: 1e6, perMac: 20 } });
  const crowd = (from: number, n: number) => {
    for (let k = from; k < from + n; k++) {
      const ctl = new FakeLink();
      h.hub.open("ctl", ctl);
      h.hub.data(ctl, login(Uint8Array.of(2, 1, 0, 0, k >> 8, k & 255), "X", "WHST00002"));
      h.hub.data(ctl, connect("POKKE"));
    }
  };
  crowd(0, 1024);
  h.pass(10);
  h.pass(3600); // they've gone quiet and been dropped meanwhile
  crowd(2000, 1);
  h.pass(10);
  assert.equal(h.hub.handOver().state.relayHelped!.size, 1);
});

test("no relay: the next process doesn't say it again, and counts from joining where the state says", () => {
  const h = sweptHub();
  h.enter(1, "POKKE");
  h.pass(10);
  h.enter(2, "POKKE");
  h.pass(5);
  const { state } = h.hub.handOver();
  // Player 2's join time is one an older release's state lacks.
  const older = state.conns.find((c) => c.mac === "020000000002")!;
  delete (older as { groupAt?: number }).groupAt;
  const lines: string[] = [];
  let now = h.now();
  const hub = new Hub({
    ...{ flushMs: 0, now: () => now, log: (l: string) => lines.push(l), relayHelp: "Relay?" },
  });
  const links = state.conns.map(() => new FakeLink());
  hub.takeOver(state, links);
  now += 9000;
  hub.sweep();
  assert.deepEqual(lines, []);
  now += 1000;
  hub.sweep();
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^no relay 020000000002/);
  assert.deepEqual(
    links.map((l) => serverSaid(l).length),
    [0, 1],
  );
});

test("a leave with no group is let be, as the stock relay's server does, and the login goes on", () => {
  const h = sweptHub();
  const ctl = h.enter(1, "POKKE");
  h.hub.data(ctl, Uint8Array.of(OPCODE_DISCONNECT, OPCODE_DISCONNECT));
  assert.equal(ctl.closedWith, undefined);
  assert.equal(h.hub.counts().hunters, 1);
  h.hub.data(ctl, connect("MHP2Q000"));
  assert.deepEqual(h.hub.counts().halls, [{ hall: 1, hunters: 1 }]);
});

test("log: a logout in no group says how far the player got", () => {
  const h = sweptHub();
  const end = (...steps: Uint8Array[]) => {
    const ctl = h.enter(1);
    for (const step of steps) {
      h.hub.data(ctl, step);
      h.pass(2, ctl);
    }
    h.hub.closed(ctl);
    return /group (.*), relay sockets/.exec(h.lines.at(-1)!)![1];
  };
  const [scan, leave] = [Uint8Array.of(OPCODE_SCAN), Uint8Array.of(OPCODE_DISCONNECT)];
  assert.equal(end(), "none (never joined; no scan)");
  assert.equal(end(scan), "none (never joined; 1 scan 2 s before)");
  assert.equal(end(scan, scan), "none (never joined; 2 scans, the last 2 s before)");
  assert.equal(
    end(scan, connect("POKKE"), leave, leave),
    "none (left POKKE 4 s before; 1 scan 8 s before; left with no group 1x)",
  );
  assert.equal(end(connect("POKKE")), "POKKE");
});

test("each login is counted for the day, by MAC and nickname", () => {
  const logins: string[][] = [];
  const hub = new Hub({ flushMs: 0, days: { login: (...who) => logins.push(who) } });
  logIn(hub, 1, 2);
  assert.deepEqual(logins, [
    ["020000000001", "P1"],
    ["020000000002", "P2"],
  ]);
});

/** How many scans' ends are in what a control link got: groups and names have no byte 5 here. */
const scansDone = (link: FakeLink) => link.take().filter((b) => b === OPCODE_SCAN_COMPLETE).length;

test("scans past SCANS_PER_SECOND are answered once between them, at the next sweep", () => {
  let now = 1000;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const [ctl] = logIn(hub, 1);
  hub.data(ctl, new Uint8Array(1000).fill(OPCODE_SCAN));
  assert.equal(scansDone(ctl), SCANS_PER_SECOND);
  assert.equal(ctl.closedWith, undefined);
  hub.sweep();
  assert.equal(scansDone(ctl), 1, "the one owed");
  hub.sweep();
  assert.equal(scansDone(ctl), 0, "only once");
  // The next second is its own, and another player's scans never count.
  now = 2000;
  hub.data(ctl, Uint8Array.of(OPCODE_SCAN));
  assert.equal(scansDone(ctl), 1);
  hub.sweep();
  assert.equal(scansDone(ctl), 0, "within the limit: none owed");
  hub.data(ctl, new Uint8Array(10).fill(OPCODE_SCAN));
  const [other] = logIn(hub, 2);
  hub.data(other, Uint8Array.of(OPCODE_SCAN));
  assert.equal(scansDone(other), 1);
});

test("a scan owed is let go once its player joins a group", () => {
  const hub = new Hub({ flushMs: 0, now: () => 1000 });
  const [ctl] = logIn(hub, 1);
  hub.data(ctl, new Uint8Array(SCANS_PER_SECOND + 1).fill(OPCODE_SCAN));
  hub.data(ctl, connect("HALL01"));
  ctl.take();
  hub.sweep();
  assert.equal(ctl.take().length, 0);
});

test("a scan owed is answered by the process that takes over", () => {
  const now = () => 1000;
  const old = new Hub({ flushMs: 0, now });
  const [ctl] = logIn(old, 1);
  old.data(ctl, new Uint8Array(SCANS_PER_SECOND + 1).fill(OPCODE_SCAN));
  ctl.take();
  const { state, links } = old.handOver();
  const next = new Hub({ flushMs: 0, now });
  next.takeOver(structuredClone(state), links);
  next.sweep();
  assert.equal(scansDone(ctl), 1);
});

test("sweep: a control connection that doesn't log in goes after LOGIN_LIMIT_MS, whatever it sends", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const open = () => {
    const link = new FakeLink();
    hub.open("ctl", link);
    return link;
  };
  const silent = open();
  const slow = open();
  const player = open();
  const packet = login(mac(1), "P1");
  now = LOGIN_LIMIT_MS - 1;
  hub.data(slow, packet.subarray(0, 50)); // the start of a login: still no login
  hub.data(player, packet);
  hub.sweep();
  assert.ok([silent, slow, player].every((l) => l.closedWith === undefined));
  now = LOGIN_LIMIT_MS;
  hub.sweep();
  assert.equal(silent.closedWith, "no login");
  assert.equal(slow.closedWith, "no login");
  assert.equal(player.closedWith, undefined);
});

test("an IPv6 /64 is one address to the connection limit, across a handover too", () => {
  const limits = { conns: 100, perIp: 2, perMac: 20 };
  const at = (hub: Hub, ip: string) => {
    const link = new FakeLink();
    link.ip = ip;
    hub.open("ctl", link);
    return link;
  };
  const refused = (link: FakeLink) => link.closedWith === "too many connections";
  const hub = new Hub({ flushMs: 0, limits });
  const first = at(hub, "2001:db8:1:2::1");
  assert.equal(refused(at(hub, "2001:db8:1:2:aaaa:bbbb:cccc:dddd")), false);
  assert.equal(refused(at(hub, "2001:db8:1:2::3")), true);
  assert.equal(refused(at(hub, "2001:db8:1:3::1")), false, "another /64");
  hub.closed(first);
  assert.equal(refused(at(hub, "2001:db8:1:2::4")), false, "a closed one frees its place");
  // IPv4 on a dual-stack socket is told apart by its whole address.
  for (const ip of ["::ffff:1.1.1.1", "::ffff:1.1.1.1", "::ffff:1.1.1.2"])
    assert.equal(refused(at(hub, ip)), false);
  assert.equal(refused(at(hub, "::ffff:1.1.1.1")), true);

  const { state, links } = hub.handOver();
  const next = new Hub({ flushMs: 0, limits });
  next.takeOver(structuredClone(state), links);
  assert.equal(refused(at(next, "2001:db8:1:2::5")), true);
  next.closed(links[0]!); // one of its two
  assert.equal(refused(at(next, "2001:db8:1:2::5")), false);
});

test("an IPv6 /64 is one address to the limit on held sockets, across a handover too", () => {
  const timers: (() => void)[] = [];
  const setTimer = (fn: () => void) => timers.push(fn);
  const make = () => new Hub({ flushMs: 0, now: () => 0, setTimer, clearTimer() {} });
  const hub = make();
  /** A relay socket with no login, past its init limit: held, or dropped. */
  const hold = (on: Hub, n: number, ip: string) => {
    const link = from(on, "po", ip, init(INIT_PDP, mac(n), 20100));
    timers.pop()!();
    return link;
  };
  const first = hold(hub, 1, "2001:db8:1:2::1");
  for (let n = 2; n <= 64; n++)
    assert.equal(hold(hub, n, `2001:db8:1:2::${n.toString(16)}`).closedWith, undefined);
  assert.equal(hold(hub, 65, "2001:db8:1:2::ffff").closedWith, "not logged in");
  assert.equal(hold(hub, 66, "2001:db8:1:3::1").closedWith, undefined, "another /64");
  hub.closed(first);
  assert.equal(hold(hub, 67, "2001:db8:1:2::ffff").closedWith, undefined);

  const { state, links } = hub.handOver();
  const next = make();
  next.takeOver(structuredClone(state), links);
  assert.equal(hold(next, 68, "2001:db8:1:2::ffff").closedWith, "not logged in");
});

// What the hub keeps so as not to look it up again: indexes, rosters, names.

interface Inside {
  conns: Map<Link, Kept>;
  mirrors: Set<Kept>;
  ownById: Map<number, Kept>;
  byMac: Map<string, Set<Kept>>;
  users: Map<string, Kept>;
  groups: Map<string, { game: string; hall: number; members: Set<Kept> }>;
  hallHunters: Map<string, number>;
  options: { names?: Names };
  roster(game: string): unknown;
  makeRoster(game: string): unknown;
  loginOf(conn: Kept): Kept | undefined;
  mayUse(conn: Kept, name: string): boolean;
  mayShow(conn: Kept, owner: Kept | undefined, name: string): boolean;
  prove(conn: Kept, id: string | undefined): void;
}
interface Kept {
  id: number;
  kind: "ctl" | "po";
  mac?: string;
  mode: string;
  server?: number;
}
const inside = (hub: Hub) => hub as unknown as Inside;

/** Holds everything the hub keeps to what a walk over all its connections and groups says. */
function checkKept(hub: Hub, names: string[] = []) {
  const h = inside(hub);
  const own = [...h.conns.values()];
  assert.deepEqual(new Set(h.ownById.values()), new Set(own.filter((c) => c.id)), "ownById");
  for (const [id, conn] of h.ownById) assert.equal(conn.id, id);
  const all = [...own, ...h.mirrors].filter((c) => c.mac);
  let indexed = 0;
  for (const [mac, conns] of h.byMac) {
    assert.ok(conns.size, "no empty set is kept");
    for (const conn of conns) assert.equal(conn.mac, mac);
    indexed += conns.size;
  }
  assert.equal(indexed, all.length, "byMac");
  for (const conn of all) assert.ok(h.byMac.get(conn.mac!)?.has(conn));

  const halls = new Map<string, number>();
  for (const { game, hall, members } of h.groups.values())
    if (hall >= 0) halls.set(game, (halls.get(game) ?? 0) + members.size);
  assert.deepEqual(h.hallHunters, halls);
  for (const game of ["WHST00001", "MHFU"])
    assert.deepEqual(h.roster(game), h.makeRoster(game), `${game}'s roster`);

  for (const name of names) {
    for (const conn of all) {
      if (conn.kind !== "po") continue;
      const owner = h.loginOf(conn);
      const allowed = owner ? h.mayUse(owner, name) : h.options.names!.allows(name, undefined);
      for (let k = 0; k < 2; k++) assert.equal(h.mayShow(conn, owner, name), allowed, name);
    }
  }
  assert.deepEqual(hub.countsBoth(), { all: hub.counts(), own: hub.counts(true) });
}

test("what the hub keeps by number and MAC follows a shared MAC, a displaced login, closes and a handover", () => {
  let now = 0;
  const options = { flushMs: 0, now: () => now };
  const hub = new Hub(options);
  const open = (on: Hub, kind: "ctl" | "po", first?: Uint8Array) => {
    const link = new FakeLink();
    on.open(kind, link);
    if (first) on.data(link, first);
    checkKept(on);
    return link;
  };
  const macs = (on: Hub) => [...inside(on).byMac].map(([mac, conns]) => [mac, conns.size]);
  open(hub, "ctl"); // never logs in: in neither
  open(hub, "po", init(INIT_PDP, mac(7), 20100)); // waits for a login: likewise
  assert.deepEqual([macs(hub), inside(hub).ownById.size], [[], 0]);

  const first = open(hub, "ctl", login(mac(1), "A"));
  const relay = open(hub, "po", init(INIT_PDP, mac(1), 20100));
  open(hub, "ctl", login(mac(1), "B"));
  assert.deepEqual(macs(hub), [["020000000001", 3]], "a shared MAC keeps both logins");
  now = 60_000;
  open(hub, "ctl", login(mac(1), "C"));
  assert.equal(first.closedWith, "logged in again");
  assert.deepEqual(macs(hub), [["020000000001", 2]]);
  // On the same port: the old socket goes.
  open(hub, "po", init(INIT_PDP, mac(1), 20100));
  assert.equal(relay.closedWith, "replaced");
  open(hub, "ctl", login(mac(7), "D")); // lets in the one that waited
  assert.deepEqual(macs(hub).at(-1), ["020000000007", 2]);

  const { state, links } = hub.handOver();
  assert.deepEqual([macs(hub), inside(hub).ownById.size], [[], 0]);
  const next = new Hub(options);
  next.takeOver(structuredClone(state), links);
  checkKept(next);
  assert.deepEqual(macs(next), [
    ["020000000007", 2],
    ["020000000001", 2],
  ]);
  for (const link of links) {
    next.closed(link);
    checkKept(next);
  }
  assert.deepEqual([macs(next), inside(next).ownById.size], [[], 0]);
});

test("the roster is made once, and again for each thing it says that changes", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const h = inside(hub);
  const a = player(hub, 1, "MHP2Q000", 20000, "WHST00002");
  const other = player(hub, 2, "MHP2Q000", 20000); // MHFU's: another game
  let made = h.roster("WHST00001");
  const same = (why: string) => assert.equal(h.roster("WHST00001"), made, why);
  const changed = (why: string) => {
    const next = h.roster("WHST00001");
    assert.notEqual(next, made, why);
    assert.deepEqual(next, h.makeRoster("WHST00001"), why);
    made = next;
  };
  const say = (type: number, size: number, at: number, bytes: Uint8Array) => {
    const p = new Uint8Array(24 + size);
    p.set([1, 0x10, type, 2, size >> 8, size & 0xff], 4);
    p[25] = type === 0x64 ? 0x12 : 0;
    p.set(bytes, at);
    hub.data(a.po, pdp(BEACON_BSSID, 20000, p));
  };
  const card = (name: string) => say(0x64, 50, 26, Buffer.from(name, "utf16le"));
  const state = (n: number) => say(0x61, 162, 178, Uint8Array.of(...mac(1), 1, n));

  same("nothing happened");
  hub.data(other.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  same("another game's hall");
  card("Bravo");
  changed("a name");
  card("Bravo");
  same("the same name");
  state(5);
  changed("out on a quest");
  state(5);
  same("still out");
  now = 59_999;
  same("not a minute yet");
  now = 60_000;
  changed("a minute out");
  now = 59_999;
  changed("the clock set back");
  state(2);
  changed("back");
  const b = player(hub, 3, "POKKE", 20000, "WHST00002");
  changed("someone in the village: a group more");
  hub.data(b.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  changed("... who leaves");
  hub.data(b.ctl, connect("MHP2Q003"));
  changed("... for a hall");
  assert.equal(h.hallHunters.get("WHST00001"), 2);
  hub.closed(b.ctl);
  changed("... and is gone");
  assert.equal(h.hallHunters.get("WHST00001"), 1);
  hub.closed(a.ctl);
  assert.equal(h.hallHunters.size, 0);
});

/** A hub with "Vallode" protected, the accounts of its linked hunters, and how often names were looked up. */
function namedHub() {
  const accounts = new Map([
    ["owner", "1"],
    ["someone", "2"],
  ]);
  const asked = { names: 0, accounts: 0 };
  class Counted extends Names {
    override allows(name: string, discordId: string | undefined) {
      asked.names++;
      return super.allows(name, discordId);
    }
  }
  const linker = {
    discordName: () => undefined,
    accountOf: (id: string) => (asked.accounts++, accounts.get(id)),
  } as unknown as Linker;
  const names = new Counted([{ name: "Vallode", discordId: "1" }]);
  let now = 0;
  const hub = new Hub({ flushMs: 0, names, linker, now: () => now });
  const pass = (ms: number) => (now += ms);
  return { hub, asked, accounts, pass };
}

test("a name sent again and again is looked up once, until who its player is changes", () => {
  const { hub, asked, accounts } = namedHub();
  const a = player(hub, 1);
  const b = player(hub, 2);
  hub.data(b.po, pdp(BROADCAST, 20100, ghostPacket(1, 1, 1, 0, 0)));
  /** What B is shown for A's name, and whether that was looked up. */
  const shown = (name: string) => {
    b.po.take();
    asked.names = asked.accounts = 0;
    hub.data(a.po, pdp(BROADCAST, 20100, ghostPacket(1, 1, 1, 0, 0, name)));
    const [[, , got]] = datagrams(b.po.take());
    const text = Buffer.from(got.slice(36, 56)).toString("utf16le").replace(/\0+$/, "");
    return [text, asked.names + asked.accounts > 0];
  };
  const login = () => inside(hub).users.get("020000000001")!;
  assert.deepEqual(shown("Alice"), ["Alice", true]);
  assert.deepEqual(shown("Alice"), ["Alice", false]);
  assert.deepEqual(shown("Vallode"), ["Hunter", true], "another name");
  assert.deepEqual(shown("Vallode"), ["Hunter", false]);
  inside(hub).prove(login(), "owner");
  assert.deepEqual(shown("Vallode"), ["Vallode", true], "proven");
  assert.deepEqual(shown("Vallode"), ["Vallode", false]);
  accounts.delete("owner");
  hub.forgetHunter("owner");
  assert.deepEqual(shown("Vallode"), ["Hunter", true], "unlinked");
  inside(hub).prove(login(), "someone");
  assert.deepEqual(shown("Vallode"), ["Hunter", true], "another's proof");
  assert.deepEqual(shown("Vallode"), ["Hunter", false]);
  // A free name is anyone's, whoever its player is: no need to look again.
  shown("Alice");
  inside(hub).prove(login(), "someone");
  assert.deepEqual(shown("Alice"), ["Alice", false]);
});

test("a name allowed for an earlier login's proof isn't kept past it, nor in the roster", () => {
  const { hub, pass } = namedHub();
  const h = inside(hub);
  const enter = () => {
    const [ctl, po] = [new FakeLink(), new FakeLink()];
    ctl.ip = po.ip = "1.1.1.1";
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(1), "Vallode", "WHST00002"));
    hub.data(ctl, connect("MHP2Q000"));
    hub.open("po", po);
    hub.data(po, init(INIT_PDP, mac(1), 20100));
    return ctl;
  };
  const first = enter();
  h.prove(h.users.get("020000000001")!, "owner");
  hub.closed(first);
  enter();
  const socket = [...h.conns.values()].find((c) => c.mode === "pdp" && h.loginOf(c))!;
  const mine = () => h.mayShow(socket, h.loginOf(socket), "Vallode");
  checkKept(hub, ["Vallode"]);
  assert.equal(mine(), true);
  const roster = h.roster("WHST00001");
  pass(6 * 60 * 60 * 1000 - 1);
  assert.equal(mine(), true);
  assert.equal(h.roster("WHST00001"), roster);
  pass(1);
  assert.equal(mine(), false);
  assert.notDeepEqual(h.roster("WHST00001"), roster);
  checkKept(hub, ["Vallode"]);
});

test("a name kept for a MAC's login isn't the next login's, though nobody proved anything between", () => {
  const { hub } = namedHub();
  const h = inside(hub);
  const at = (ip: string, kind: "ctl" | "po", first: Uint8Array) => {
    const link = new FakeLink();
    link.ip = ip;
    hub.open(kind, link);
    hub.data(link, first);
  };
  at("1.1.1.1", "ctl", login(mac(1), "A"));
  h.prove(h.users.get("020000000001")!, "owner");
  // From neither login's address, so it's the MAC's newest login's.
  at("3.3.3.3", "po", init(INIT_PDP, mac(1), 20100));
  const socket = [...h.conns.values()].find((c) => c.kind === "po")!;
  const allowed = () => h.mayShow(socket, h.loginOf(socket), "Vallode");
  assert.equal(allowed(), true);
  at("2.2.2.2", "ctl", login(mac(1), "B"));
  assert.equal(allowed(), false);
});

test("a broadcast converted for one disc of the other ghost version is the same for the next", () => {
  const hub = new Hub({ flushMs: 0 });
  const [a, b, c, d] = [1, 2, 3, 4].map((n) => player(hub, n));
  const v1 = ghostPacket(5, 1, 2, 3, 4, "Al");
  const v2 = statePacket(6, 1, 2, 3, 4);
  for (const p of [b, c]) hub.data(p!.po, pdp(BROADCAST, 20100, v2));
  hub.data(d!.po, pdp(BROADCAST, 20100, ghostPacket(1, 1, 1, 0, 0)));
  const states = (link: FakeLink, size: number) =>
    datagrams(link.take())
      .map(([, , p]) => p)
      .filter((p) => p.length === size);
  for (const p of [a, b, c, d]) p!.po.take();
  hub.data(a!.po, pdp(BROADCAST, 20100, v1));
  assert.deepEqual(states(b!.po, 24), [v1ToState(v1)]);
  assert.deepEqual(states(c!.po, 24), [v1ToState(v1)]);
  assert.deepEqual(states(d!.po, 56), [v1]);
  // The other way, and each packet is its own.
  hub.data(b!.po, pdp(BROADCAST, 20100, v2));
  assert.deepEqual(states(a!.po, 56), [stateToV1(v2)]);
  assert.deepEqual(states(d!.po, 56), [stateToV1(v2)]);
  assert.deepEqual(states(c!.po, 24), [v2]);
});

test("what linked hubs keep is what a walk says, whatever their players do", () => {
  for (let seed = 1; seed <= 6; seed++) {
    let x = seed;
    const pick = (n: number) => {
      x = (Math.imul(x, 1103515245) + 12345) >>> 0;
      return (x >>> 8) % n;
    };
    const accounts = new Map([
      ["owner", "1"],
      ["someone", "2"],
    ]);
    const linker = {
      discordName: () => undefined,
      accountOf: (id: string) => accounts.get(id),
      packet: () => ({ replies: [] }),
    } as unknown as Linker;
    const names = new Names([{ name: "Vallode", discordId: "1" }]);
    const world = new World(2, new Clock(), (self) => ({
      names,
      linker: self === 0 ? linker : undefined,
    }));
    const open: { link: Sink; n: number; kind: "ctl" | "po" }[] = [];
    let linked = true;
    const steps: (() => void)[] = [
      () => {
        const n = 1 + pick(5);
        const link = world.open("ctl", pick(2), `1.1.1.${1 + pick(2)}`);
        const nick = pick(2) ? "Vallode" : `P${n}`;
        world.data(link, login(mac(n), nick, pick(4) ? "WHST00002" : "ULES01213"));
        open.push({ link, n, kind: "ctl" });
      },
      () => {
        const n = 1 + pick(5);
        const link = world.open("po", pick(2), `1.1.1.${1 + pick(2)}`);
        const type = pick(5) ? INIT_PDP : INIT_PTP_LISTEN;
        world.data(link, init(type, mac(n), 20000 + pick(2)));
        open.push({ link, n, kind: "po" });
      },
      () => {
        const ctl = open.filter((o) => o.kind === "ctl")[pick(4)];
        const group = ["MHP2Q000", "MHP2Q001", "MHP2Q023", "POKKE", "MHP2A000"][pick(5)]!;
        if (!ctl) return;
        world.data(ctl.link, Uint8Array.of(OPCODE_DISCONNECT));
        world.data(ctl.link, connect(group));
      },
      () => {
        const po = open.filter((o) => o.kind === "po")[pick(4)];
        if (!po) return;
        const p = new Uint8Array(186);
        p.set([1, 0x10, 0x61, 2, 0, 162], 4);
        p.set([...mac(1 + pick(5)), 0, 2 + pick(4)], 178);
        world.data(po.link, pdp(BEACON_BSSID, 20000, p));
        if (pick(2)) world.data(po.link, pdp(BROADCAST, 20000, identityPacket("Bravo")));
      },
      () => {
        if (open.length) world.closed(open.splice(pick(open.length), 1)[0]!.link);
      },
      () => {
        const home = inside(world.hubs[0]!);
        const login = [...home.users.values()][pick(5)];
        if (login) home.prove(login, ["owner", "someone", undefined][pick(3)]);
        world.settle();
      },
      () => {
        // Unlinked, then linked again under the same ID for the steps to come.
        accounts.delete("owner");
        world.hubs[0]!.forgetHunter("owner");
        world.settle();
        for (const hub of world.hubs) checkKept(hub, ["Vallode"]);
        accounts.set("owner", "1");
        world.hubs[0]!.forgetHunter("owner");
      },
      () => world.pass(1000 * (1 + pick(90))),
      () => pick(3) || world.restart(pick(2)),
      () => {
        if (pick(3)) return;
        if (linked) world.part(0, 1);
        else world.join(0, 1);
        linked = !linked;
      },
    ];
    // Logins, sockets and joins most often, so there's something to keep.
    for (let k = 0; k < 400; k++) {
      steps[pick(2) ? pick(4) : pick(steps.length)]!();
      for (const hub of world.hubs) checkKept(hub, ["Vallode", "Server", "Bravo"]);
    }
    for (const { link } of open) world.closed(link);
    for (const hub of world.hubs) {
      checkKept(hub);
      const { byMac, ownById, hallHunters } = inside(hub);
      assert.deepEqual([byMac.size, ownById.size, hallHunters.size], [0, 0, 0]);
    }
    assert.deepEqual(world.errors, []);
  }
});
