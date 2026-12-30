/**
 * Soak test: a running server under steady, churning load for a long time,
 * to see what short tests can't: memory or sockets that don't come back,
 * groups and users that never go, CPU that creeps up.
 *
 *   pnpm --filter adhoc-server soak --seconds 1800 --players 60
 *
 * against a server started apart (so its memory is its own):
 *
 *   HOST=127.0.0.1 CTL_PORT=17312 PO_PORT=17313 STATS_PORT=18888 \
 *     MAX_PER_IP=1000 pnpm --filter adhoc-server start
 *
 * Each virtual player joins a group, plays (ghost-sized datagrams to its
 * peers, a PTP pair now and then), then leaves one of five ways: politely,
 * by closing, by a reset, by going silent with its sockets open, or by
 * dropping only some of its sockets. A few hostile sockets (no init, no
 * login, garbage) come and go beside them. Every 10 s it prints what the
 * server holds beside what the players hold; at the end it stops everyone
 * and checks the server returns to nothing.
 */
import http from "node:http";
import net from "node:net";
import { parseArgs } from "node:util";
import { ghostPacket } from "../src/ghost.js";

const { values } = parseArgs({
  options: {
    host: { type: "string", default: "127.0.0.1" },
    "ctl-port": { type: "string", default: "17312" },
    "po-port": { type: "string", default: "17313" },
    "stats-port": { type: "string", default: "18888" },
    seconds: { type: "string", default: "600" },
    players: { type: "string", default: "60" },
    groups: { type: "string", default: "6" },
    seed: { type: "string", default: "1" },
    "sample-seconds": { type: "string", default: "10" },
  },
});
const HOST = values.host!;
const CTL = Number(values["ctl-port"]);
const PO = Number(values["po-port"]);
const STATS = Number(values["stats-port"]);
const SECONDS = Number(values.seconds);
const PLAYERS = Number(values.players);
const GROUPS = Number(values.groups);
const SAMPLE_MS = Number(values["sample-seconds"]) * 1000;

let seed = Number(values.seed) >>> 0;
const rand = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (n: number) => Math.floor(rand() * n);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const elapsed = () => (Date.now() - t0) / 1000;
let stopping = false;

/** Every socket we hold, for the count beside the server's. */
const open = new Set<net.Socket>();
const counts = {
  joins: 0,
  leaves: { clean: 0, fin: 0, rst: 0, silent: 0, partial: 0 },
  ptpPairs: 0,
  datagramsSent: 0,
  datagramsGot: 0,
  hostile: 0,
  /** Closed by the server while its player was still playing. */
  unexpectedCloses: 0,
  connectErrors: 0,
};

function connect(port: number): Promise<net.Socket | undefined> {
  return new Promise((resolve) => {
    const socket = net.connect(port, HOST, () => {
      open.add(socket);
      socket.on("close", () => open.delete(socket));
      resolve(socket);
    });
    socket.setNoDelay(true);
    socket.on("error", () => {});
    socket.once("error", () => {
      counts.connectErrors++;
      resolve(undefined);
    });
  });
}

const macOf = (n: number) =>
  Buffer.of(0x02, 0, n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
function login(mac: Buffer, name: string): Buffer {
  const out = Buffer.alloc(144);
  out[0] = 1;
  mac.copy(out, 1);
  out.write(name, 7);
  out.write("ULES01213", 135);
  return out;
}
function join(group: string): Buffer {
  const out = Buffer.alloc(9);
  out[0] = 2;
  out.write(group, 1);
  return out;
}
function init(
  type: number,
  src: Buffer,
  sport: number,
  dst: Uint8Array = Buffer.alloc(6),
  dport = 0,
): Buffer {
  const out = Buffer.alloc(24);
  out.writeInt32LE(type, 0);
  src.copy(out, 4);
  out.writeUInt16LE(sport, 12);
  out.set(dst, 14);
  out.writeUInt16LE(dport, 22);
  return out;
}
function pdp(dst: Uint8Array, dport: number, payload: Buffer): Buffer {
  const out = Buffer.alloc(14 + payload.length);
  out.set(dst, 0);
  out.writeUInt16LE(dport, 8);
  out.writeUInt32LE(payload.length, 10);
  payload.copy(out, 14);
  return out;
}
function block(text: string): Buffer {
  const out = Buffer.alloc(4 + text.length);
  out.writeUInt32LE(text.length, 0);
  out.write(text, 4);
  return out;
}

interface Session {
  mac: Buffer;
  group: number;
  /** Cleared when the player is leaving: the server closing then is expected. */
  playing: boolean;
  ctl?: net.Socket;
  pdp?: net.Socket;
  listen?: net.Socket;
  extra: net.Socket[];
}
/** Who is playing, by group. */
const roster: Session[][] = Array.from({ length: GROUPS }, () => []);

function watch(session: Session, socket: net.Socket) {
  socket.on("close", () => {
    if (session.playing && !stopping) counts.unexpectedCloses++;
  });
}

/** One visit: join, play, leave. */
async function visit(id: number, cycle: number) {
  const group = id % GROUPS;
  // Mostly the same player returning, now and then a new one.
  const mac = macOf(rand() < 0.3 ? id + 100_000 * (cycle + 1) : id + 1);
  const session: Session = { mac, group, playing: true, extra: [] };
  const ctl = await connect(CTL);
  if (!ctl) return;
  session.ctl = ctl;
  watch(session, ctl);
  ctl.write(Buffer.concat([login(mac, `S${id}`), join(`SOAK${group}`)]));
  await sleep(60 + int(80));
  const sock = await connect(PO);
  if (!sock) return void destroyAll(session);
  session.pdp = sock;
  watch(session, sock);
  sock.write(init(0, mac, 20100));
  sock.on("data", (d: Buffer) => {
    counts.datagramsGot += Math.floor(d.length / 70);
  });
  if (rand() < 0.5) {
    const listen = await connect(PO);
    if (listen) {
      session.listen = listen;
      watch(session, listen);
      listen.write(init(1, mac, 30));
      listen.on("data", (d: Buffer) => {
        // A peer wants to connect: accept it, as PPSSPP does.
        for (let at = 0; at + 10 <= d.length; at += 10) {
          const peerMac = Buffer.from(d.subarray(at, at + 6));
          const peerPort = d.readUInt16LE(at + 8);
          void (async () => {
            const accept = await connect(PO);
            if (!accept) return;
            session.extra.push(accept);
            accept.write(init(3, mac, 30, peerMac, peerPort));
            accept.on("data", () => {});
            accept.write(block("accepted"));
            await sleep(300 + int(1500));
            if (rand() < 0.5) accept.end();
          })();
        }
      });
    }
  }
  roster[group]!.push(session);
  counts.joins++;

  const stay = (5 + int(55)) * 1000;
  const until = Date.now() + stay;
  const ghost = Buffer.from(ghostPacket(0, 1, 2, rand() * 50, rand() * 50));
  let seq = 0;
  while (Date.now() < until && !stopping && !sock.destroyed) {
    const peers = roster[group]!.filter((p) => p !== session && p.playing && p.pdp);
    if (peers.length) {
      const peer = peers[int(peers.length)]!;
      ghost.writeUInt32LE(seq++, 4);
      sock.write(pdp(peer.mac, 20100, ghost));
      counts.datagramsSent++;
    }
    // Now and then, connect a PTP pair to a peer that is listening.
    if (rand() < 0.01) {
      const peer = peers.find((p) => p.listen);
      if (peer) {
        const conn = await connect(PO);
        if (conn) {
          session.extra.push(conn);
          conn.write(init(2, mac, 4000 + int(1000), peer.mac, 30));
          conn.on("data", () => {});
          conn.write(block("hello"));
          counts.ptpPairs++;
          setTimeout(() => conn.destroy(), 2000 + int(3000));
        }
      }
    }
    await sleep(66);
  }
  session.playing = false;
  roster[group]!.splice(roster[group]!.indexOf(session), 1);
  await leave(session);
}

function destroyAll(session: Session) {
  session.playing = false;
  for (const s of [session.ctl, session.pdp, session.listen, ...session.extra]) s?.destroy();
}

async function leave(session: Session) {
  const all = [session.ctl, session.pdp, session.listen, ...session.extra].filter(
    (s): s is net.Socket => !!s,
  );
  switch (int(5)) {
    case 0: // politely: leave the group, then close
      counts.leaves.clean++;
      session.ctl?.write(Buffer.of(3));
      await sleep(50);
      for (const s of all) s.end();
      await sleep(200);
      for (const s of all) s.destroy();
      break;
    case 1:
      counts.leaves.fin++;
      for (const s of all) s.destroy();
      break;
    case 2:
      counts.leaves.rst++;
      for (const s of all) s.resetAndDestroy();
      break;
    case 3: // goes quiet with everything still open: the server isn't told
      counts.leaves.silent++;
      for (const s of all) s.on("data", () => {});
      setTimeout(() => all.forEach((s) => s.destroy()), 90_000 + int(60_000)).unref();
      break;
    default: // the control socket goes, the relay sockets stay a while
      counts.leaves.partial++;
      session.ctl?.destroy();
      setTimeout(() => all.forEach((s) => s.destroy()), 5000 + int(20_000)).unref();
  }
}

async function player(id: number) {
  await sleep(int(5000));
  for (let cycle = 0; !stopping; cycle++) {
    await visit(id, cycle);
    await sleep(int(5000));
  }
}

/** Sockets that should never make it far. */
async function hostile() {
  while (!stopping) {
    counts.hostile++;
    switch (int(4)) {
      case 0: {
        // A relay socket that never sends its init (the server drops it at 5 s).
        const s = await connect(PO);
        if (s) setTimeout(() => s.destroy(), 20_000).unref();
        break;
      }
      case 1: {
        // A control socket that never logs in (dropped at 60 s).
        const s = await connect(CTL);
        if (s) setTimeout(() => s.destroy(), 90_000).unref();
        break;
      }
      case 2: {
        const s = await connect(int(2) ? CTL : PO);
        if (s) {
          const junk = Buffer.alloc(1 + int(600));
          for (let k = 0; k < junk.length; k++) junk[k] = int(256);
          s.write(junk);
          setTimeout(() => s.destroy(), 1000).unref();
        }
        break;
      }
      default: {
        // A relay socket for a player who isn't logged in.
        const s = await connect(PO);
        s?.write(init(0, macOf(900_000 + int(1000)), 20100));
        if (s) setTimeout(() => s.destroy(), 2000).unref();
      }
    }
    await sleep(500 + int(2500));
  }
}

interface Stats {
  connections: number;
  users: number;
  groups: unknown[];
  totals: { refused?: number };
  cpu: { user: number; system: number };
  rss: number;
}

function stats(): Promise<Stats | undefined> {
  return new Promise((resolve) => {
    const req = http.get({ host: HOST, port: STATS, path: "/stats", timeout: 3000 }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(body) as Stats);
        } catch {
          resolve(undefined);
        }
      });
    });
    req.on("error", () => resolve(undefined));
    req.on("timeout", () => req.destroy());
  });
}

const samples: { t: number; rss: number; conns: number; users: number; cpu: number }[] = [];
let lastCpu = 0;
let lastAt = Date.now();
let maxConns = 0;

async function sample() {
  const s = await stats();
  if (!s) {
    console.log(`${elapsed().toFixed(0).padStart(5)}s  server: no answer`);
    return;
  }
  const cpuUs = s.cpu.user + s.cpu.system;
  const now = Date.now();
  const cpu = lastCpu ? ((cpuUs - lastCpu) / 1000 / (now - lastAt)) * 100 : 0;
  lastCpu = cpuUs;
  lastAt = now;
  maxConns = Math.max(maxConns, s.connections);
  samples.push({ t: elapsed(), rss: s.rss, conns: s.connections, users: s.users, cpu });
  console.log(
    `${elapsed().toFixed(0).padStart(5)}s  held: ours ${String(open.size).padStart(4)} server ${String(s.connections).padStart(4)}` +
      `  users ${String(s.users).padStart(3)}  groups ${String(s.groups.length).padStart(2)}` +
      `  rss ${(s.rss / 1048576).toFixed(0).padStart(4)} MB  cpu ${cpu.toFixed(1).padStart(5)}%` +
      `  refused ${s.totals.refused ?? 0}  unexpected closes ${counts.unexpectedCloses}`,
  );
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

console.log(
  `soak: ${PLAYERS} players in ${GROUPS} groups for ${SECONDS} s against ${HOST} ${CTL}/${PO}, stats ${STATS}`,
);
const first = await stats();
if (!first) {
  console.error("no stats from the server: start it first (see the top of this file)");
  process.exit(2);
}
console.log(
  `baseline: ${first.connections} connections, ${first.users} users, rss ${(first.rss / 1048576).toFixed(0)} MB`,
);
const baseline = first.connections;

const loops = [
  ...Array.from({ length: PLAYERS }, (_, id) => player(id)),
  ...Array.from({ length: Math.max(1, Math.round(PLAYERS / 15)) }, () => hostile()),
];
const sampler = setInterval(() => void sample(), SAMPLE_MS);
await sleep(SECONDS * 1000);
stopping = true;
clearInterval(sampler);
await sample();

// Everyone leaves; the server must come back to what it held at the start.
console.log("stopping players; waiting for the server to empty");
for (const s of open) s.destroy();
const stopAt = elapsed();
let end: Stats | undefined;
for (let k = 0; k < 180; k++) {
  await sleep(1000);
  for (const s of open) s.destroy();
  end = await stats();
  if (end && end.connections <= baseline && end.groups.length === 0 && end.users === 0) break;
}
await Promise.allSettled(loops.map((l) => Promise.race([l, sleep(100)])));

const rss = samples.map((s) => s.rss);
const quarter = Math.max(1, Math.floor(rss.length / 4));
const early = median(rss.slice(0, quarter));
const late = median(rss.slice(-quarter));
const emptied = !!end && end.connections <= baseline && end.groups.length === 0 && end.users === 0;
console.log("\n--- soak summary ---");
console.log(`ran ${SECONDS} s, ${samples.length} samples, peak ${maxConns} connections`);
console.log(
  `joins ${counts.joins}; leaves ${JSON.stringify(counts.leaves)}; ptp pairs ${counts.ptpPairs}; hostile ${counts.hostile}`,
);
console.log(`datagrams sent ${counts.datagramsSent}, received ${counts.datagramsGot}`);
console.log(
  `rss: early ${(early / 1048576).toFixed(0)} MB, late ${(late / 1048576).toFixed(0)} MB, ` +
    `growth ${early ? (((late - early) / early) * 100).toFixed(1) : "?"}%`,
);
console.log(
  `cpu: median ${median(samples.map((s) => s.cpu)).toFixed(1)}%, max ${Math.max(0, ...samples.map((s) => s.cpu)).toFixed(1)}%`,
);
console.log(
  `after stopping: ${end ? `${end.connections} connections, ${end.users} users, ${end.groups.length} groups` : "server gone"}` +
    ` (${emptied ? `empty ${(elapsed() - stopAt).toFixed(0)} s after` : "NOT empty after 180 s"})`,
);
console.log(`unexpected closes ${counts.unexpectedCloses}, connect errors ${counts.connectErrors}`);
const failed = !emptied || (early > 0 && late > early * 1.5) || !end;
console.log(failed ? "RESULT: attention needed" : "RESULT: ok");
process.exit(failed ? 1 : 0);
