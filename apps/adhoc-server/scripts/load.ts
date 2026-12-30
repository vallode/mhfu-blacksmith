/**
 * Synthetic village ghosts against the server, sent as a stock PPSSPP sends
 * them: each client logs in, joins POKKE, opens PDP port 20100 and sends
 * Whetstone's 56-byte ghost packet to each peer in turn (every other frame
 * while it moves, twice a second standing). Reports what the clients sent and
 * got, the delay, and the server's own counters and CPU over the same window.
 *
 *   pnpm --filter adhoc-server load --clients 64 --seconds 20
 *   ... --moving 0.5    the share of clients that move (default 1)
 *   ... --groups 5      spread the clients over POKKE0..POKKE4
 *   ... --first 1001    number the clients from 1001: a client's MAC comes from its number,
 *                       so runs at once (as on linked servers) need their own
 *   ... --host 127.0.0.1 --stats-port 8888
 *   ... --stats-host 127.0.0.1 --stats-port 18888   the stats through an SSH tunnel
 *   ... --game WHST00001   the product; not WHST00002, which POKKE doesn't tell of
 *                       everyone, so its clients would send to only some
 *   ... --batched       a client's copies for a tick in one write
 *
 * Each datagram goes out in its own write, with Nagle off, as PPSSPP sends
 * them; that costs the server a read for nearly every one. --batched is the
 * cheap case, one write a tick.
 */

import net from "node:net";
import { parseArgs } from "node:util";
import { ghostPacket } from "../src/ghost.js";
import { readsRoster } from "../src/hall.js";
import { MAX_GROUP_PER_ADDRESS } from "../src/hub.js";
import {
  CTL_S2C_SIZE,
  HUB_GROUP,
  OPCODE_CONNECT,
  OPCODE_CONNECT_BSSID,
  OPCODE_DISCONNECT,
} from "../src/protocol.js";

const { values } = parseArgs({
  options: {
    host: { type: "string", default: "127.0.0.1" },
    "ctl-port": { type: "string", default: "27312" },
    "po-port": { type: "string", default: "27313" },
    "stats-port": { type: "string", default: "8888" },
    "stats-host": { type: "string" },
    batched: { type: "boolean", default: false },
    clients: { type: "string", default: "16" },
    first: { type: "string", default: "1" },
    seconds: { type: "string", default: "15" },
    warmup: { type: "string", default: "3" },
    moving: { type: "string", default: "1" },
    game: { type: "string", default: "ULES01213" },
    group: { type: "string", default: "POKKE" },
    groups: { type: "string" },
    json: { type: "boolean", default: false },
  },
});

const N = Number(values.clients);
const FIRST = Number(values.first);
if (!Number.isInteger(FIRST) || FIRST < 1 || FIRST + N - 1 > 0xffff) {
  console.error("--first: clients are numbered from 1 to 65535");
  process.exit(1);
}
const GROUPS =
  values.groups !== undefined
    ? Number(values.groups)
    : Math.max(1, Math.ceil(N / MAX_GROUP_PER_ADDRESS));
if (Math.ceil(N / GROUPS) > MAX_GROUP_PER_ADDRESS) {
  console.error(
    `at most ${MAX_GROUP_PER_ADDRESS} clients per group from one address: pass --groups ${Math.ceil(N / MAX_GROUP_PER_ADDRESS)} or more`,
  );
  process.exit(1);
}
if (readsRoster(values.game!) && values.group === HUB_GROUP && GROUPS <= 1) {
  console.error(`${values.game} isn't told of everyone in ${HUB_GROUP}: use another --game`);
  process.exit(1);
}

const SECONDS = Number(values.seconds);
const WARMUP = Number(values.warmup);
const MOVE_MS = 1000 / 15; // every other frame at 30 fps
const STAND_MS = 500;
const PORT = 20100;
const HOST = values.host!;

interface Client {
  n: number;
  mac: Buffer;
  peers: Map<string, Buffer>;
  sentDatagrams: number;
  sentBytes: number;
  gotDatagrams: number;
  gotBytes: number;
  delays: number[];
  ctl: net.Socket;
  po: net.Socket;
  /** A socket of its closed before the run ended: the server dropped it, or went. */
  lost: boolean;
}

function mac(n: number): Buffer {
  // Not the hub's prefix (HUB_MAC), which a large number would run into.
  return Buffer.of(0x02, 0x57, 0x48, 0x4c, n >> 8, n & 0xff);
}

function connect(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, HOST, () => resolve(socket));
    socket.setNoDelay(true);
    socket.once("error", reject);
  });
}

let measuring = false;

async function start(n: number): Promise<Client> {
  const ctl = await connect(Number(values["ctl-port"]));
  const po = await connect(Number(values["po-port"]));
  const c: Client = {
    n,
    mac: mac(n),
    peers: new Map(),
    sentDatagrams: 0,
    sentBytes: 0,
    gotDatagrams: 0,
    gotBytes: 0,
    delays: [],
    ctl,
    po,
    lost: false,
  };
  const lose = () => {
    c.lost = true;
  };
  ctl.once("close", lose);
  po.once("close", lose);
  // The control stream: CONNECT adds a peer, DISCONNECT drops one by IP.
  const ips = new Map<number, string>();
  let cbuf = Buffer.alloc(0);
  let joined!: () => void;
  let dropped!: (err: Error) => void;
  const bssid = new Promise<void>((resolve, reject) => {
    joined = resolve;
    dropped = reject;
  });
  ctl.once("close", () => dropped(new Error(`client ${n} closed before joining a group`)));
  ctl.on("data", (chunk: Buffer) => {
    cbuf = Buffer.concat([cbuf, chunk]);
    for (;;) {
      const op = cbuf[0];
      if (op === undefined) break;
      const size = CTL_S2C_SIZE[op];
      if (size === undefined) {
        const err = new Error(`client ${n} got unknown opcode ${op}`);
        dropped(err); // says nothing once it has joined
        console.error(err.message);
        ctl.destroy(); // the stream can't be read past it
        break;
      }
      if (cbuf.length < size) break;
      if (op === OPCODE_CONNECT) {
        const m = Buffer.from(cbuf.subarray(129, 135));
        ips.set(cbuf.readUInt32BE(135), m.toString("hex"));
        c.peers.set(m.toString("hex"), m);
      } else if (op === OPCODE_DISCONNECT) {
        const key = ips.get(cbuf.readUInt32BE(1));
        if (key) c.peers.delete(key);
      } else if (op === OPCODE_CONNECT_BSSID) {
        joined(); // the group's BSSID: the player is in
      }
      cbuf = cbuf.subarray(size);
    }
  });
  const login = Buffer.alloc(144);
  login[0] = 1;
  c.mac.copy(login, 1);
  login.write(`Load ${n}`, 7);
  login.write(values.game!, 135);
  const join = Buffer.alloc(9);
  join[0] = 2;
  join.write(GROUPS > 1 ? `${values.group}${n % GROUPS}` : values.group!, 1);
  ctl.write(Buffer.concat([login, join]));
  const ping = setInterval(() => ctl.write(Buffer.of(0)), 5000); // PING, as PPSSPP does
  ctl.once("close", () => clearInterval(ping));

  // As PPSSPP: relay sockets open once the control server has taken the player in.
  await Promise.race([
    bssid,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`client ${n} timed out waiting to join`)), 5000),
    ),
  ]);
  const init = Buffer.alloc(24);
  c.mac.copy(init, 4);
  init.writeUInt16LE(PORT, 12);
  po.write(init);
  let pbuf = Buffer.alloc(0);
  po.on("data", (chunk: Buffer<ArrayBuffer>) => {
    const now = Date.now() >>> 0;
    pbuf = pbuf.length ? Buffer.concat([pbuf, chunk]) : chunk;
    while (pbuf.length >= 14) {
      const size = pbuf.readUInt32LE(10);
      if (pbuf.length < 14 + size) break;
      if (measuring) {
        c.gotDatagrams++;
        c.gotBytes += 14 + size;
        if (size === 56) c.delays.push((now - pbuf.readUInt32LE(14 + 4)) >>> 0);
      }
      pbuf = pbuf.subarray(14 + size);
    }
  });
  return c;
}

function send(c: Client, x: number, z: number, move: number) {
  // The packet's seq is the send time, so a receiver can tell the delay.
  const payload = ghostPacket(Date.now(), 0x8b, move, x, z, `Load ${c.n}`);
  const parts: Uint8Array[] = [];
  for (const peer of c.peers.values()) {
    const head = Buffer.alloc(14);
    peer.copy(head, 0);
    head.writeUInt16LE(PORT, 8);
    head.writeUInt32LE(payload.length, 10);
    parts.push(head, payload);
  }
  if (!parts.length) return;
  let bytes = 0;
  if (values.batched) {
    const message = Buffer.concat(parts);
    c.po.write(message);
    bytes = message.length;
  } else {
    for (let k = 0; k < parts.length; k += 2) {
      const datagram = Buffer.concat([parts[k]!, parts[k + 1]!]);
      c.po.write(datagram);
      bytes += datagram.length;
    }
  }
  if (measuring) {
    c.sentDatagrams += parts.length / 2;
    c.sentBytes += bytes;
  }
}

interface Stats {
  totals: Record<string, number>;
  cpu: { user: number; system: number };
  rss: number;
}

function stats(): Promise<Stats | undefined> {
  return fetch(`http://${values["stats-host"] ?? HOST}:${values["stats-port"]}/stats`, {
    signal: AbortSignal.timeout(10000),
  })
    .then((r) => r.json() as Promise<Stats>)
    .catch(() => undefined);
}

function pct(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
}

async function main() {
  const clients: Client[] = [];
  for (let n = FIRST; n < FIRST + N; n++) clients.push(await start(n));
  const movers = Math.round(N * Number(values.moving));
  const timers = clients.map((c, k) => {
    const moving = k < movers;
    let x = (k % 8) * 300;
    const z = Math.floor(k / 8) * 300;
    return setInterval(
      () => {
        if (moving) x += 5.5;
        send(c, x, z, moving ? 2 : 1);
      },
      moving ? MOVE_MS : STAND_MS,
    );
  });
  await new Promise((r) => setTimeout(r, WARMUP * 1000));
  const before = await stats();
  measuring = true;
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  measuring = false;
  const elapsed = (Date.now() - t0) / 1000;
  const after = await stats();
  timers.forEach(clearInterval);
  const sum = (f: (c: Client) => number) => clients.reduce((s, c) => s + f(c), 0);
  const delays = clients.flatMap((c) => c.delays);
  const server =
    before && after
      ? {
          perSec: Object.fromEntries(
            Object.keys(after.totals).map((k) => [
              k,
              Math.round((after.totals[k]! - before.totals[k]!) / elapsed),
            ]),
          ),
          cpuPercent:
            (after.cpu.user + after.cpu.system - before.cpu.user - before.cpu.system) /
            1e4 /
            elapsed,
          rssMB: after.rss / 2 ** 20,
        }
      : "no answer: overloaded";
  const lost = clients.filter((c) => c.lost).length;
  const report = {
    clients: N,
    lost,
    moving: movers,
    peersEach: clients[0]?.peers.size,
    perClient: {
      upDatagramsPerSec: sum((c) => c.sentDatagrams) / N / elapsed,
      upBytesPerSec: sum((c) => c.sentBytes) / N / elapsed,
      downDatagramsPerSec: sum((c) => c.gotDatagrams) / N / elapsed,
      downBytesPerSec: sum((c) => c.gotBytes) / N / elapsed,
    },
    server,
    delayMs: { p50: pct(delays, 50), p99: pct(delays, 99), max: pct(delays, 100) },
  };
  console.log(values.json ? JSON.stringify(report) : report);
  process.exit(lost ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
