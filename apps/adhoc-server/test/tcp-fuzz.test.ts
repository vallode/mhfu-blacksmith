import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { startServer, type Server } from "../src/server.js";

/** The real TCP layer, driven by sockets that misbehave the way a network does. */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
    bytes: (n: number) => Buffer.from(Array.from({ length: n }, () => Math.floor(next() * 256))),
  };
}
type Rng = ReturnType<typeof rng>;

function connect(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => resolve(socket));
    socket.once("error", reject);
  });
}

const mac = (n: number) => Buffer.of(0x02, 0, 0, 0, n >> 8, n & 0xff);

function login(m: Buffer, name: string, product = "ULES01213"): Buffer {
  const out = Buffer.alloc(144);
  out[0] = 1;
  m.copy(out, 1);
  out.write(name, 7);
  out.write(product, 135);
  return out;
}
function join(group: string): Buffer {
  const out = Buffer.alloc(9);
  out[0] = 2;
  out.write(group, 1);
  return out;
}
function init(type: number, src: Buffer, sport: number, dst = Buffer.alloc(6), dport = 0): Buffer {
  const out = Buffer.alloc(24);
  out.writeInt32LE(type, 0);
  src.copy(out, 4);
  out.writeUInt16LE(sport, 12);
  dst.copy(out, 14);
  out.writeUInt16LE(dport, 22);
  return out;
}
function pdp(dst: Buffer, dport: number, payload: Buffer): Buffer {
  const out = Buffer.alloc(14 + payload.length);
  dst.copy(out, 0);
  out.writeUInt16LE(dport, 8);
  out.writeUInt32LE(payload.length, 10);
  payload.copy(out, 14);
  return out;
}

function start(extra: Partial<Parameters<typeof startServer>[0]> = {}): Promise<Server> {
  return startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    flushMs: 2,
    ...extra,
  });
}

/** Resolves with the first `size` bytes the socket reads. */
function read(socket: net.Socket, size: number, ms = 3000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let got = Buffer.alloc(0);
    const timer = setTimeout(() => reject(new Error(`read ${size}: got ${got.length}`)), ms);
    const on = (chunk: Buffer) => {
      got = Buffer.concat([got, chunk]);
      if (got.length >= size) {
        clearTimeout(timer);
        socket.off("data", on);
        resolve(got.subarray(0, size));
      }
    };
    socket.on("data", on);
  });
}

/** Two honest players relaying a datagram: what must still work after the abuse. */
async function healthy(server: Server, base: number) {
  const ids = [base, base + 1];
  const ctls: net.Socket[] = [];
  const pos: net.Socket[] = [];
  for (const n of ids) {
    const ctl = await connect(server.ctlPort);
    ctl.write(Buffer.concat([login(mac(n), `H${n}`, "ULES01213"), join("HEALTH")]));
    ctls.push(ctl);
  }
  await sleep(50);
  for (const n of ids) {
    const po = await connect(server.poPort);
    po.write(init(0, mac(n), 20100));
    pos.push(po);
  }
  await sleep(50);
  // Datagrams are unreliable: the receiver's socket may not be registered yet, so send until it is.
  const got = read(pos[1], 14 + 2);
  const datagram = pdp(mac(ids[1]), 20100, Buffer.from([7, 8]));
  const resend = setInterval(() => pos[0].write(datagram), 20);
  pos[0].write(datagram);
  const data = await got.finally(() => clearInterval(resend));
  assert.deepEqual([...data.subarray(14)], [7, 8]);
  for (const s of [...ctls, ...pos]) s.destroy();
}

/** What one hostile socket does, by a roll of the dice. */
async function misbehave(port: number, kind: "ctl" | "po", r: Rng, n: number): Promise<net.Socket> {
  const socket = await connect(port);
  socket.on("error", () => {});
  const valid: Buffer[] =
    kind === "ctl"
      ? [login(mac(n), `F${n}`), join("FUZZ"), Buffer.of(0), Buffer.of(4)]
      : [
          init(r.int(5), mac(n), 20100 + r.int(2), mac(n + 1), 20100),
          pdp(mac(n + 1), 20100, r.bytes(r.int(60))),
        ];
  const steps = 1 + r.int(8);
  void (async () => {
    for (let k = 0; k < steps && !socket.destroyed; k++) {
      let chunk: Buffer;
      switch (r.int(4)) {
        case 0:
          chunk = r.bytes(r.int(500));
          break;
        case 1:
          chunk = Buffer.from(r.pick(valid));
          if (chunk.length) chunk[r.int(chunk.length)] ^= 1 << r.int(8);
          break;
        case 2:
          chunk = Buffer.from(r.pick(valid)).subarray(0, r.int(30)); // a piece
          break;
        default:
          chunk = Buffer.from(r.pick(valid));
      }
      socket.write(chunk);
      await sleep(r.pick([0, 1, 5, 30]));
    }
    switch (r.int(4)) {
      case 0:
        socket.destroy(); // a FIN
        break;
      case 1:
        socket.resetAndDestroy(); // an RST
        break;
      case 2:
        socket.end(); // half-closed: it still reads
        break;
      default: // leave it open, silent
    }
  })();
  return socket;
}

test("tcp fuzz: hostile sockets leave no process error, no leftovers, and the server still serves", async () => {
  const errors: unknown[] = [];
  const onError = (e: unknown) => errors.push(e);
  process.on("uncaughtException", onError);
  process.on("unhandledRejection", onError);
  const server = await start({ limits: { conns: 400, perIp: 400, perMac: 20 } });
  try {
    for (const seed of [1, 2, 3]) {
      const r = rng(seed * 7919);
      const sockets: net.Socket[] = [];
      for (let k = 0; k < 120; k++) {
        const kind = r.next() < 0.5 ? "ctl" : "po";
        sockets.push(
          await misbehave(kind === "ctl" ? server.ctlPort : server.poPort, kind, r, 1 + r.int(12)),
        );
      }
      await sleep(600);
      await healthy(server, 100 + seed * 2);
      for (const s of sockets) s.destroy();
      // The server's own idle and init timers are not waited for: closing is enough.
      for (let k = 0; k < 100 && server.hub.stats().connections > 0; k++) await sleep(30);
      const stats = server.hub.stats();
      assert.equal(stats.connections, 0, `seed ${seed}: connections left`);
      assert.equal(stats.users, 0, `seed ${seed}: users left`);
      assert.deepEqual(stats.groups, [], `seed ${seed}: groups left`);
    }
    assert.deepEqual(errors, []);
  } finally {
    process.off("uncaughtException", onError);
    process.off("unhandledRejection", onError);
    await server.close();
  }
});

test("tcp: the per-address and total limits close the extra sockets, and a closed one makes room", async () => {
  const server = await start({ limits: { conns: 8, perIp: 5, perMac: 20 } });
  try {
    const sockets: net.Socket[] = [];
    const closed = new Set<net.Socket>();
    for (let k = 0; k < 8; k++) {
      const s = await connect(server.ctlPort);
      s.on("close", () => closed.add(s));
      s.on("error", () => {});
      sockets.push(s);
    }
    await sleep(150);
    assert.equal(closed.size, 3, "5 stay, 3 are refused");
    assert.equal(server.hub.stats().connections, 5);
    assert.equal(server.hub.totals.refused, 3);
    const kept = sockets.find((s) => !closed.has(s))!;
    kept.destroy();
    await sleep(100);
    const again = await connect(server.ctlPort);
    again.on("error", () => {});
    await sleep(100);
    assert.equal(again.destroyed, false);
    assert.equal(server.hub.stats().connections, 5);
    for (const s of sockets) s.destroy();
    again.destroy();
  } finally {
    await server.close();
  }
});

test("tcp: a relay socket is closed unless its player has logged in on the control port", async () => {
  const server = await start();
  try {
    const stranger = await connect(server.poPort);
    stranger.on("error", () => {});
    const gone = new Promise((r) => stranger.once("close", r));
    stranger.write(init(0, mac(1), 20100));
    await Promise.race([
      gone,
      sleep(1000).then(() => assert.fail("a stranger's relay socket stayed open")),
    ]);
    const ctl = await connect(server.ctlPort);
    ctl.write(login(mac(1), "P1"));
    await sleep(50);
    const known = await connect(server.poPort);
    known.on("error", () => {});
    known.write(init(0, mac(1), 20100));
    await sleep(150);
    assert.equal(known.destroyed, false);
    ctl.destroy();
    known.destroy();
  } finally {
    await server.close();
  }
});

test("tcp: a player who never reads is cut off, not buffered without end", async () => {
  const server = await start();
  const errors: unknown[] = [];
  const onError = (e: unknown) => errors.push(e);
  process.on("uncaughtException", onError);
  try {
    const open = async (n: number) => {
      const ctl = await connect(server.ctlPort);
      ctl.write(Buffer.concat([login(mac(n), `S${n}`), join("SLOW")]));
      return ctl;
    };
    const [a, b] = [await open(1), await open(2)];
    await sleep(50);
    const pa = await connect(server.poPort);
    const pb = await connect(server.poPort);
    pa.write(init(0, mac(1), 20100));
    pb.write(init(0, mac(2), 20100));
    await sleep(50);
    pb.pause(); // b stops reading
    pb.on("error", () => {});
    // A paused client never sees the close, so look at what the server holds.
    const held = () => server.hub.stats().connections;
    assert.equal(held(), 4);
    const flood = pdp(mac(2), 20100, Buffer.alloc(8000, 1));
    const deadline = Date.now() + 15_000;
    let sent = 0;
    while (held() === 4 && Date.now() < deadline && !pa.destroyed) {
      for (let k = 0; k < 200; k++) pa.write(flood);
      sent += 200 * flood.length;
      await sleep(5);
    }
    const cutOff = held() < 4;
    assert.ok(cutOff, `the player who stopped reading was never cut off (${sent} bytes sent)`);
    await healthy(server, 300);
    for (const s of [a, b, pa]) s.destroy();
    assert.deepEqual(errors, []);
  } finally {
    process.off("uncaughtException", onError);
    await server.close();
  }
});
