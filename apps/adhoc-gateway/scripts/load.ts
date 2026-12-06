/**
 * Synthetic village ghosts against a gateway: each client logs in, joins
 * POKKE, opens PDP port 20100 and sends Whetstone's 56-byte ghost packet as
 * the blob does (every other frame while it moves, twice a second standing).
 * Reports what the clients sent and got, the delay, and the gateway's own
 * counters over the same window.
 *
 *   pnpm --filter adhoc-gateway load --clients 64 --seconds 20
 *   ... --unicast       send a copy to each peer, as a stock PPSSPP does
 *   ... --moving 0.5    the share of clients that move (default 1)
 *   ... --groups 5      spread the clients over POKKE0..POKKE4
 *   ... --url ws://127.0.0.1:8787
 */

import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { ghostPacket } from "../src/ghost.js";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "ws://127.0.0.1:8787" },
    clients: { type: "string", default: "16" },
    seconds: { type: "string", default: "15" },
    warmup: { type: "string", default: "3" },
    moving: { type: "string", default: "1" },
    unicast: { type: "boolean", default: false },
    game: { type: "string", default: "ULES01213" },
    group: { type: "string", default: "POKKE" },
    groups: { type: "string", default: "1" },
    json: { type: "boolean", default: false },
  },
});

const N = Number(values.clients);
const SECONDS = Number(values.seconds);
const WARMUP = Number(values.warmup);
const MOVE_MS = 1000 / 15; // every other frame at 30 fps
const STAND_MS = 500;
const PORT = 20100;
const http = values.url!.replace(/^ws/, "http");

interface Client {
  n: number;
  mac: Uint8Array;
  peers: Set<string>;
  sentMsgs: number;
  sentBytes: number;
  gotMsgs: number;
  gotBytes: number;
  gotDatagrams: number;
  delays: number[];
  po?: WebSocket;
}

function mac(n: number): Uint8Array {
  return Uint8Array.of(0x02, 0x57, 0x48, 0x53, n >> 8, n & 0xff);
}

function login(m: Uint8Array, name: string): Uint8Array {
  const out = new Uint8Array(144);
  out[0] = 1;
  out.set(m, 1);
  out.set(new TextEncoder().encode(name), 7);
  out.set(new TextEncoder().encode(values.game!), 135);
  return out;
}

function connect(group: string): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = 2;
  out.set(new TextEncoder().encode(group), 1);
  return out;
}

function initPdp(m: Uint8Array): Uint8Array {
  const out = new Uint8Array(24);
  out.set(m, 4);
  new DataView(out.buffer).setUint16(12, PORT, true);
  return out;
}

function pdp(dst: Uint8Array, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(14 + payload.length);
  out.set(dst, 0);
  const view = new DataView(out.buffer);
  view.setUint16(8, PORT, true);
  view.setUint32(10, payload.length, true);
  out.set(payload, 14);
  return out;
}

function open(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error(`can't open ${url}`));
  });
}

let measuring = false;
const clients: Client[] = [];
const BROADCAST = new Uint8Array(6).fill(0xff);

async function start(n: number): Promise<Client> {
  const c: Client = {
    n,
    mac: mac(n),
    peers: new Set(),
    sentMsgs: 0,
    sentBytes: 0,
    gotMsgs: 0,
    gotBytes: 0,
    gotDatagrams: 0,
    delays: [],
  };
  const q = `?game=${values.game}`;
  const ctl = await open(`${values.url}/v1/ctl${q}`);
  ctl.onmessage = (e) => {
    // Track peers for --unicast: CONNECT packets are 139 bytes, DISCONNECT 5, BSSID 7.
    const b = new Uint8Array(e.data as ArrayBuffer);
    for (let at = 0; at < b.length;) {
      const op = b[at];
      if (op === 2) {
        c.peers.add(Buffer.from(b.subarray(at + 129, at + 135)).toString("hex"));
        at += 139;
      } else if (op === 3) at += 5;
      else if (op === 6) at += 7;
      else break;
    }
  };
  ctl.send(login(c.mac, `Load ${n}`));
  const groups = Number(values.groups);
  ctl.send(connect(groups > 1 ? `${values.group}${n % groups}` : values.group!));
  const po = await open(`${values.url}/v1/po${q}`);
  po.send(initPdp(c.mac));
  po.onmessage = (e) => {
    const b = new Uint8Array(e.data as ArrayBuffer);
    const now = Date.now() >>> 0;
    if (measuring) {
      c.gotMsgs++;
      c.gotBytes += b.length;
    }
    const view = new DataView(b.buffer, b.byteOffset, b.length);
    for (let at = 0; at + 14 <= b.length;) {
      const size = view.getUint32(at + 10, true);
      if (measuring) {
        c.gotDatagrams++;
        if (size === 56) c.delays.push((now - view.getUint32(at + 14 + 4, true)) >>> 0);
      }
      at += 14 + size;
    }
  };
  c.po = po;
  return c;
}

function send(c: Client, x: number, z: number, move: number) {
  // The packet's seq is the send time, so a receiver can tell the delay.
  const payload = ghostPacket(Date.now(), 0x8b, move, x, z, `Load ${c.n}`);
  const targets = values.unicast
    ? [...c.peers].map((h) => Uint8Array.from(Buffer.from(h, "hex")))
    : [BROADCAST];
  for (const t of targets) {
    const msg = pdp(t, payload);
    c.po!.send(msg);
    if (measuring) {
      c.sentMsgs++;
      c.sentBytes += msg.length;
    }
  }
}

/** The gateway's counters; undefined if it doesn't answer in 10 s (it's overloaded). */
function stats(): Promise<{ totals: Record<string, number> } | undefined> {
  return fetch(`${http}/v1/stats?game=${values.game}`, { signal: AbortSignal.timeout(10000) })
    .then((r) => r.json() as never)
    .catch(() => undefined);
}

function workerdCpu(): number | undefined {
  try {
    const out = execFileSync("ps", ["-A", "-o", "%cpu=,comm="], { encoding: "utf8" });
    return out
      .split("\n")
      .filter((l) => l.includes("workerd"))
      .reduce((sum, l) => sum + parseFloat(l), 0);
  } catch {
    return undefined;
  }
}

function pct(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

async function main() {
  for (let n = 1; n <= N; n++) clients.push(await start(n));
  const movers = Math.round(N * Number(values.moving));
  const timers = clients.map((c, k) => {
    const moving = k < movers;
    let x = (k % 8) * 300;
    let z = Math.floor(k / 8) * 300;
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
  const cpus: number[] = [];
  const t0 = Date.now();
  while (Date.now() - t0 < SECONDS * 1000) {
    await new Promise((r) => setTimeout(r, 1000));
    const cpu = workerdCpu();
    if (cpu !== undefined) cpus.push(cpu);
  }
  measuring = false;
  const elapsed = (Date.now() - t0) / 1000;
  const after = await stats();
  timers.forEach(clearInterval);
  const sum = (f: (c: Client) => number) => clients.reduce((s, c) => s + f(c), 0);
  const delays = clients.flatMap((c) => c.delays);
  const gw =
    before && after
      ? Object.fromEntries(
          Object.keys(after.totals).map((k) => [k, (after.totals[k] - before.totals[k]) / elapsed]),
        )
      : "no answer: overloaded";
  const report = {
    clients: N,
    moving: movers,
    mode: values.unicast ? "unicast (stock)" : "broadcast (fan-out)",
    perClient: {
      upMsgsPerSec: sum((c) => c.sentMsgs) / N / elapsed,
      upBytesPerSec: sum((c) => c.sentBytes) / N / elapsed,
      downMsgsPerSec: sum((c) => c.gotMsgs) / N / elapsed,
      downBytesPerSec: sum((c) => c.gotBytes) / N / elapsed,
      downDatagramsPerSec: sum((c) => c.gotDatagrams) / N / elapsed,
    },
    gateway: gw,
    delayMs: { p50: pct(delays, 50), p99: pct(delays, 99), max: pct(delays, 100) },
    workerdCpuPercent: cpus.length ? cpus.reduce((a, b) => a + b, 0) / cpus.length : undefined,
  };
  console.log(values.json ? JSON.stringify(report) : report);
  for (const c of clients) c.po?.close();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
