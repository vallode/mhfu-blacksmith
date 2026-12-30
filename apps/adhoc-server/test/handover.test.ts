import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { type TestContext, test } from "node:test";
import { deserialize, serialize } from "node:v8";
import { build } from "esbuild";
import { BUNDLE } from "../scripts/build.js";
import { ghostPacket, statePacket } from "../src/ghost.js";
import { type PartStates, type Parts, STATE_VERSION, type ServerState } from "../src/handover.js";
import { Hub, type Link } from "../src/hub.js";
import { Linker, MemoryStore, packet } from "../src/link.js";
import { Days } from "../src/days.js";
import { Latency } from "../src/latency.js";
import { Monitor } from "../src/monitor.js";
import { PACT, PACT_SIZE, PACT_VERSION, Pacts } from "../src/pacts.js";
import { BEACON_BSSID, HUB_MAC } from "../src/protocol.js";
import { Records } from "../src/records.js";
import { Releases } from "../src/releases.js";
import { LogBook } from "../src/logbook.js";
import { QuestLog } from "../src/quest-log.js";
import { SOUL, SOUL_SIZE, SOUL_VERSION, Souls } from "../src/souls.js";
import { StatsStore, Tracker } from "../src/stats.js";
import { until } from "./until.js";
import { coreOf } from "./core-of.js";

// Packets, as PPSSPP sends them.

const mac = (n: number) => Uint8Array.of(0x02, 0, 0, 0, 0, n);
const ascii = (text: string) => new TextEncoder().encode(text);

function login(n: number, product: string): Uint8Array {
  const out = new Uint8Array(144);
  out[0] = 1;
  out.set(mac(n), 1);
  out.set(ascii(`P${n}`), 7);
  out.set(ascii(product), 135);
  return out;
}

function group(name: string): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = 2;
  out.set(ascii(name), 1);
  return out;
}

function init(type: number, n: number, port: number, to = 0, toPort = 0): Uint8Array {
  const out = new Uint8Array(24);
  const view = new DataView(out.buffer);
  view.setInt32(0, type, true);
  out.set(mac(n), 4);
  view.setUint16(12, port, true);
  if (to) out.set(mac(to), 14);
  view.setUint16(22, toPort, true);
  return out;
}

function pdp(to: Uint8Array, port: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(14 + payload.length);
  const view = new DataView(out.buffer);
  out.set(to);
  view.setUint16(8, port, true);
  view.setUint32(10, payload.length, true);
  out.set(payload, 14);
  return out;
}

function pact(quest: number, votes: number): Uint8Array {
  const { out, view } = packet(PACT, PACT_SIZE);
  view.setUint16(8, quest, true);
  out[10] = 1;
  out[11] = PACT_VERSION;
  view.setUint32(12, 3, true);
  out[16] = votes;
  return out;
}

function soul(seed: number, sum: number): Uint8Array {
  const { out, view } = packet(SOUL, SOUL_SIZE);
  view.setUint32(8, seed, true);
  view.setInt32(12, sum, true);
  out[16] = SOUL_VERSION;
  return out;
}

/** A state as the next process gets it: copied, as Node's IPC does. */
const copy = <T>(state: T): T => deserialize(serialize(state)) as T;

// The hub.

/** A seeded PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  return { next, int, pick: <T>(items: readonly T[]): T => items[int(items.length)]! };
}

class Sink implements Link {
  ip = "10.0.0.1";
  got: Uint8Array[] = [];
  closedWith?: string;
  send(data: Uint8Array) {
    this.got.push(data.slice());
  }
  close(reason: string) {
    this.closedWith = reason;
  }
}

/** A hub that can be handed over to a new one at any moment, with its time in hand. */
class World {
  now = 1_000_000;
  timers = new Map<number, { at: number; fn: () => void }>();
  private ids = 0;
  private seeds = 1;
  hub: Hub;
  pacts!: Pacts;
  souls!: Souls;

  constructor() {
    this.hub = this.fresh();
  }

  private fresh(): Hub {
    this.pacts = new Pacts({ now: () => this.now, random: () => this.seeds++ });
    this.souls = new Souls();
    return new Hub({
      flushMs: 0,
      aliveEvery: 4,
      welcome: "Welcome!",
      pacts: this.pacts,
      souls: this.souls,
      now: () => this.now,
      setTimer: (fn, ms) => {
        this.timers.set(++this.ids, { at: this.now + ms, fn });
        return this.ids;
      },
      clearTimer: (id) => void this.timers.delete(id as number),
    });
  }

  pass(ms: number) {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.timers]
        .filter(([, t]) => t.at <= end)
        .sort(([, a], [, b]) => a.at - b.at);
      if (!due.length) break;
      const [id, { at, fn }] = due[0]!;
      this.timers.delete(id);
      this.now = at;
      fn();
    }
    this.now = end;
    this.hub.sweep();
  }

  handOver() {
    const old = this.hub;
    const { state, links } = old.handOver();
    const pacts = copy(this.pacts.handOver());
    const souls = copy(this.souls.handOver());
    assert.equal(this.timers.size, 0, "the old hub left a timer running");
    this.hub = this.fresh();
    this.hub.takeOver(copy(state), links);
    this.pacts.takeOver(pacts);
    this.souls.takeOver(souls);
    assert.equal(old.stats().connections, 0);
  }

  /** What the hub keeps, by size. */
  held() {
    const core = coreOf(this.hub);
    return {
      conns: core.registry.conns.size,
      users: core.sessions.users.size,
      groups: core.groups.groups.size,
      pdps: core.seats.pdps.size,
      offsets: core.offsets.offsets.size,
      listeners: core.seats.listeners.size,
      connects: core.ptp.connects.size,
      waiting: core.relay.waiting.size,
      held: core.relay.held.size,
      perIp: core.registry.perIp.size,
      heldPerIp: core.relay.heldPerIp.size,
      perMac: core.registry.perMac.size,
      welcomed: core.chat.welcomed.size,
    };
  }
}

/** What a server's /status says of who's where; the day's hours aside. */
async function places(server: { status: () => Promise<object> }) {
  const { hours: _hours, ...rest } = (await server.status()) as { hours?: number[] };
  return rest;
}

test("a hub handed over again and again answers as one that never was, byte for byte", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed * 7919);
    const steady = new World();
    const moving = new World();
    /** The same connection on each. */
    type Pair = { n: number; kind: "ctl" | "po"; a: Sink; b: Sink };
    const pairs: Pair[] = [];
    const open = (kind: "ctl" | "po", n: number) => {
      const pair = { n, kind, a: new Sink(), b: new Sink() };
      steady.hub.open(kind, pair.a);
      moving.hub.open(kind, pair.b);
      pairs.push(pair);
      return pair;
    };
    const say = (pair: Pair, bytes: Uint8Array) => {
      // Cut anywhere, so a handover can fall inside a packet.
      const cut = r.int(bytes.length + 1);
      for (const [k, part] of [bytes.subarray(0, cut), bytes.subarray(cut)].entries()) {
        if (k && r.next() < 0.1) moving.handOver();
        steady.hub.data(pair.a, part);
        moving.hub.data(pair.b, part);
      }
    };
    // Ghosts in one version a run: a hub handed over gives each player the others' identities
    // again, which are only sent between versions here.
    const v1 = seed % 2 === 0;
    for (let step = 0; step < 400; step++) {
      const n = 1 + r.int(6);
      const to = 1 + r.int(6);
      const mine = pairs.filter((p) => p.n === n && !p.a.closedWith);
      const ctl = mine.find((p) => p.kind === "ctl");
      const po = mine.filter((p) => p.kind === "po");
      switch (r.int(9)) {
        case 0:
          if (ctl) say(ctl, r.pick([Uint8Array.of(0), Uint8Array.of(3), Uint8Array.of(4)]));
          else {
            const fresh = open("ctl", n);
            say(fresh, login(n, "WHST00002"));
            say(fresh, group(r.pick(["POKKE", "MHP2Q003"])));
          }
          break;
        case 1:
          if (ctl) say(ctl, group(r.pick(["POKKE", "MHP2Q003"])));
          break;
        case 2: // with a login or before one
          say(open("po", n), init(r.int(5), n, 20100 + r.int(3), to, 20100 + r.int(3)));
          break;
        case 3:
          if (r.next() < 0.2)
            open("po", n); // and never an init
          else if (ctl) say(ctl, Uint8Array.of(7, ...ascii("hello".padEnd(64, "\0"))));
          break;
        case 4:
        case 5:
          for (const p of po)
            say(
              p,
              r.pick([
                pdp(mac(to), 20100 + r.int(3), Uint8Array.of(r.int(256), step & 255)),
                v1
                  ? pdp(new Uint8Array(6).fill(0xff), 20100, ghostPacket(step, 1, 2, 5, 5))
                  : pdp(HUB_MAC, 20100, statePacket(step, 1, 2, 5, 5)),
                pdp(BEACON_BSSID, 20105, pact(77, r.int(8) | (r.next() < 0.2 ? 0x80 : 0))),
                pdp(BEACON_BSSID, 20105, soul(5, -r.int(9000))),
              ]),
            );
          break;
        case 6:
          if (mine.length && r.next() < 0.5) {
            const gone = r.pick(mine);
            steady.hub.closed(gone.a);
            moving.hub.closed(gone.b);
            gone.a.closedWith = gone.b.closedWith = "gone";
          }
          break;
        case 7: {
          // Retries and limits are all whole quarters of a second.
          const ms = r.pick([250, 250, 1000, 5000, 70_000]);
          steady.pass(ms);
          moving.pass(ms);
          break;
        }
        default:
          moving.handOver();
      }
      for (const [k, { a, b, kind }] of pairs.entries()) {
        const at = `seed ${seed}, step ${step}, ${kind} ${k}`;
        assert.deepEqual(Buffer.concat(b.got), Buffer.concat(a.got), at);
        assert.equal(b.closedWith, a.closedWith, at);
        a.got = [];
        b.got = [];
      }
    }
    assert.deepEqual(moving.held(), steady.held(), `seed ${seed}`);
    assert.deepEqual(moving.hub.stats(), steady.hub.stats(), `seed ${seed}`);
  }
});

test("a connection lost in the handover leaves its group, and the others hear of it", () => {
  const world = new World();
  const [a, b] = [1, 2].map((n) => {
    const ctl = new Sink();
    world.hub.open("ctl", ctl);
    world.hub.data(ctl, login(n, "ULES01213"));
    world.hub.data(ctl, group("POKKE"));
    return ctl;
  });
  world.handOver();
  a!.got = [];
  world.hub.closed(b!, "lost in the handover");
  assert.equal(a!.got[0]![0], 3); // DISCONNECT
  assert.equal(world.hub.counts().village, 1);
});

// What else is kept in memory.

test("a link asked for before the handover is made after it, and wrong tries still count", () => {
  const store = new MemoryStore();
  const old = new Linker({ store });
  const asked = old.start("42", "Ruto", "token")!;
  const enter = (buttons: number[]) => {
    const { out } = packet(6, 8 + 8 + 16 + 20);
    out.set(buttons, 8);
    return out;
  };
  const from = { mac: mac(1) };
  const wrong = asked.buttons.map((b) => (b === 4 ? 5 : 4));
  assert.equal(old.packet(from, enter(wrong)).replies[0]![8], 4);
  const next = new Linker({ store });
  next.takeOver(copy(old.handOver()));
  // Another wrong sequence: the same one again so soon would be the game's copy of it.
  const another = wrong.map((b, k) => (k ? b : 6));
  assert.equal(next.packet(from, enter(another)).replies[0]![8], 3);
  assert.ok(next.packet(from, enter(asked.buttons)).hunter);
  assert.equal(store.byDiscord("42").length, 1);
});

test("a hunter's session and time with others go on over a handover", () => {
  const stats = new StatsStore(":memory:");
  let now = Date.UTC(2026, 11, 16, 12);
  const A = "a".repeat(32);
  const here = [{ hunter: A, group: "MHP2Q003", others: 1 }];
  const old = new Tracker(stats, () => now);
  old.sample(here);
  const state = copy(old.handOver());
  assert.deepEqual([...state.last], [A]);
  const next = new Tracker(stats, () => now);
  next.takeOver(state);
  now += 60_000;
  next.sample(here);
  assert.deepEqual(next.handOver(), state, "the run with others began where it did");
  stats.close();
});

test("the dashboard's samples and the minute under way go on over a handover", () => {
  let at = Date.UTC(2026, 11, 16, 12);
  let msgsIn = 0;
  const reading = (cpuMicros: number) => () => ({
    ...{ at, hunters: 2, village: 2, halls: 0, connections: 4, bytesIn: 0, bytesOut: 0 },
    ...{ msgsIn, pdpIn: 0, refused: 0, cpuMicros, rss: 1 },
  });
  const idle = { setInterval: () => 0, clearInterval: () => {} };
  const second = (m: Monitor) => ((at += 1000), (msgsIn += 10), m.tick());
  const old = new Monitor({ ...idle, read: reading(9_000_000) });
  old.start();
  for (let k = 0; k < 30; k++) second(old);
  const minutes: number[] = [];
  const next = new Monitor({ ...idle, read: reading(0), onMinute: (m) => minutes.push(m.msgsIn) });
  next.takeOver(copy(old.handOver()));
  next.start();
  const first = second(next)!;
  assert.equal(first.msgsIn, 10);
  assert.equal(first.cpu, 0, "another process's CPU time isn't counted against this one");
  for (let k = 0; k < 30; k++) second(next);
  assert.deepEqual(minutes, [10], "one minute, whole");
  assert.equal(next.history().recent.length, 61);
});

/**
 * A state as a release of STATE_VERSION wrote it, when the version was new. If this fails,
 * the deploy of this change would drop everyone: make what's read allow for the old state,
 * or raise STATE_VERSION, which restarts plainly instead, and write the new version's:
 * WRITE_STATE=1 pnpm --filter adhoc-server exec tsx --test test/handover.test.ts
 */
test("this release goes on from the state of the first of its version", (t) => {
  const path = join(import.meta.dirname, `handover-state-${STATE_VERSION}.bin`);
  type Written = { state: ServerState; parts: Required<PartStates> };
  const stats = new StatsStore(":memory:");
  const A = "a".repeat(32);
  const recordsDir = mkdtempSync(join(tmpdir(), "adhoc-records-"));
  t.after(() => rmSync(recordsDir, { recursive: true, force: true }));
  /** A server's, around `world`'s. Typed so a part added to the server is missed here. */
  const partsOf = (world: World) =>
    ({
      pacts: world.pacts,
      souls: world.souls,
      quests: new QuestLog(),
      linker: new Linker({ store: new MemoryStore(), now: () => world.now }),
      tracker: new Tracker(stats, () => world.now),
      monitor: new Monitor({
        setInterval: () => 0,
        clearInterval: () => {},
        read: () => ({
          ...{ at: world.now, hunters: 2, village: 0, halls: 2, connections: 4, msgsIn: 0 },
          ...{ bytesIn: 0, bytesOut: 0, pdpIn: 0, refused: 0, cpuMicros: 0, rss: 1 },
        }),
      }),
      releases: new Releases(),
      log: new LogBook(),
      days: new Days({ save: () => {} }),
      latency: new Latency(),
      records: new Records({ dir: recordsDir, held: true }),
      // Sessions with the other servers: test/peer-session.test.ts and test/peers.test.ts.
      peers: undefined,
      servers: undefined,
      alerts: undefined,
    }) satisfies Parts;
  if (process.env.WRITE_STATE) {
    const world = new World();
    for (const n of [1, 2]) {
      const ctl = new Sink();
      world.hub.open("ctl", ctl);
      world.hub.data(ctl, login(n, "WHST00002"));
      world.hub.data(ctl, group("MHP2Q003"));
      const po = new Sink();
      world.hub.open("po", po);
      world.hub.data(po, init(0, n, 20100));
      world.hub.data(po, pdp(BEACON_BSSID, 20105, pact(77, 1)));
      world.hub.data(po, pdp(BEACON_BSSID, 20105, soul(5, -100 * n)));
      world.hub.data(po, pdp(HUB_MAC, 20100, statePacket(1, 1, 2, 5, 5)));
    }
    const parts = partsOf(world);
    const { buttons } = parts.linker.start("42", "Ruto", "token")!;
    const { out } = packet(6, 8 + 8 + 16 + 20);
    out.set(
      buttons.map((b) => (b === 4 ? 5 : 4)),
      8,
    );
    parts.linker.packet({ mac: mac(1) }, out);
    parts.tracker.sample([{ hunter: A, group: "MHP2Q003", others: 1 }]);
    parts.monitor.start();
    for (let k = 0; k < 90; k++) {
      world.now += 1000;
      parts.monitor.tick();
    }
    parts.releases.set("2026.12.17");
    const written: Written = {
      parts: Object.fromEntries(
        Object.entries(parts).map(([name, part]) => [name, part?.handOver()]),
      ) as unknown as Written["parts"],
      state: { hub: world.hub.handOver().state, at: world.now },
    };
    writeFileSync(path, serialize(written));
  }
  const { state, parts: from } = deserialize(readFileSync(path)) as Written;
  const links = state.hub.conns.map(() => new Sink());
  const next = new World();
  next.hub.takeOver(state.hub, links);
  next.now = state.at;
  const parts = partsOf(next);
  // One the state has nothing of came later: server.ts leaves it as it starts.
  for (const [name, part] of Object.entries(parts))
    if (from[name as keyof PartStates]) part?.takeOver(from[name as keyof PartStates] as never);
  assert.equal(parts.linker.handOver().waiting.size, 1);
  assert.equal(parts.linker.handOver().wrong.size, 2); // by player and by address
  assert.deepEqual([...parts.tracker.handOver().last], [A]);
  assert.equal(parts.tracker.handOver().withOthers.size, 1);
  assert.equal(parts.monitor.history().recent.length, 90);
  assert.equal(parts.monitor.history().minutes.length, 2);
  assert.equal(parts.releases.newest, "2026.12.17");
  assert.deepEqual(next.hub.counts(), {
    hunters: 2,
    village: 0,
    halls: [{ hall: 4, hunters: 2 }],
    training: 0,
  });
  // Still there, or the sweep takes them for gone.
  for (const [k, conn] of state.hub.conns.entries())
    if (conn.kind === "ctl") next.hub.data(links[k]!, Uint8Array.of(0));
  next.pass(1000);
  const po = links[state.hub.conns.findIndex((c) => c.kind === "po")]!;
  next.hub.data(po, pdp(mac(2), 20100, Uint8Array.of(1, 2, 3)));
  // Another quest's: the vote in this state is from before a round had its `departures`.
  next.hub.data(po, pdp(BEACON_BSSID, 20105, pact(78, 1)));
  next.hub.data(po, pdp(BEACON_BSSID, 20105, soul(5, -300)));
  assert.equal(next.hub.totals.errors, 0);
  assert.equal(links.filter((l) => l.got.length).length, 2, "each player's relay socket heard");
  for (const link of links) next.hub.closed(link);
  assert.equal(next.hub.stats().connections, 0);
  stats.close();
});

// The real thing: releases, processes and sockets, as on the server.

/** The releases of a server in a temporary directory, laid out as deploy/receive.sh does. */
async function releases(t: TestContext) {
  // Short: a Unix socket's path has room for about 100 characters.
  const root = mkdtempSync(join(process.platform === "win32" ? tmpdir() : "/tmp", "adhoc-"));
  t.after(() => {
    try {
      process.kill(Number(readFileSync(join(root, "run", "server.pid"), "utf8")), "SIGKILL");
    } catch {
      // None was started, or it has ended.
    }
    rmSync(root, { recursive: true, force: true });
  });
  // As a release is bundled, so its dashboard has its look.
  const { outputFiles } = await build({ ...BUNDLE, write: false });
  const bundle = outputFiles[0]!.text;
  const add = (name: string, text = bundle) => {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, "server.mjs"), text);
  };
  const use = (name: string) => {
    symlinkSync(join(root, name), join(root, "current.new"));
    renameSync(join(root, "current.new"), join(root, "current"));
  };
  for (const dir of ["run", "state"]) mkdirSync(join(root, dir));
  return { root, bundle, add, use };
}

/**
 * Ports for servers that have to know theirs before they start. Below what systems give out by
 * themselves (from 32768 on Linux, 49152 on macOS and Windows): one of those, free when picked, can
 * be another test's by the time the server listens, as its own or as a connection's near end.
 */
const PORTS = { from: 10_000, to: 32_000 };
// Somewhere of its own, for another run of this file at the same time.
let nextPort = randomInt(PORTS.from, PORTS.to);

/** A port nothing listens on, and never the same one twice. */
async function freePort(): Promise<number> {
  for (let tries = 0; tries < 100; tries++) {
    const port = nextPort++;
    if (nextPort === PORTS.to) nextPort = PORTS.from;
    const server = net.createServer().listen(port, "127.0.0.1");
    try {
      await once(server, "listening");
    } catch {
      continue; // Something else's.
    }
    server.close();
    await once(server, "close");
    return port;
  }
  throw new Error("no free port");
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

async function start(t: TestContext, more: NodeJS.ProcessEnv = {}) {
  const files = await releases(t);
  const { root } = files;
  const [ctl, po, stats, status] = [
    await freePort(),
    await freePort(),
    await freePort(),
    await freePort(),
  ];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: "",
    HOST: "127.0.0.1",
    CTL_PORT: `${ctl}`,
    PO_PORT: `${po}`,
    STATS_PORT: `${stats}`,
    STATUS_PORT: `${status}`,
    RUNTIME_DIRECTORY: join(root, "run"),
    STATE_DIRECTORY: join(root, "state"),
    LINK_SECRET: "secret",
    MAX_PER_IP: "4000",
    RELEASES_URL: "",
    ...more,
  };
  const path = join(root, "current", "server.mjs");
  const pid = () => Number(readFileSync(join(root, "run", "server.pid"), "utf8"));
  // A connection of its own each time: a kept one would be the server before's.
  const get = async (port: number, what: string, signal?: AbortSignal) => {
    const request = http.get(`http://127.0.0.1:${port}/${what}`, { agent: false, signal });
    const [response] = (await once(request, "response")) as [http.IncomingMessage];
    return (await json(response)) as Record<string, unknown>;
  };
  return {
    ...files,
    ports: { ctl, po, stats, status },
    pid,
    stats: () => get(stats, "stats"),
    records: (what: string) => get(stats, what),
    status: () => get(status, "status"),
    /** Starts the current release; resolves with the process. */
    async run() {
      const first = spawn(process.execPath, [path], {
        env,
        stdio: ["ignore", "ignore", "pipe"],
      });
      let said = "";
      first.stderr.on("data", (part: Buffer) => {
        said += part;
        process.stderr.write(part);
      });
      let ended: string | undefined;
      // Whatever has the server's port may take a request and never answer it.
      const asking = new AbortController();
      // Not "exit": what it said last may come after that.
      first.on("close", (code, signal) => {
        ended = `${signal ?? code}`;
        asking.abort();
      });
      await until("the server to start", () => {
        if (ended !== undefined) throw new Error(`the server exited with ${ended}:\n${said}`);
        return get(stats, "stats", asking.signal).then(
          () => true,
          () => false,
        );
      });
      return first;
    },
    /** `systemctl reload`, asked by the release `by`: its exit code and what it said. */
    async reload(more: NodeJS.ProcessEnv = {}, by = "current") {
      const asking = join(root, by, "server.mjs");
      const child = spawn(process.execPath, [asking, "reload"], { env: { ...env, ...more } });
      let text = "";
      child.stdout.on("data", (part) => (text += part));
      const [code] = (await once(child, "exit")) as [number];
      return { code, text };
    },
  };
}

/** A player whose connections count what they send and get. */
async function player(ports: { ctl: number; po: number }, n: number) {
  const connect = async (port: number) => {
    const socket = net.connect(port, "127.0.0.1");
    await once(socket, "connect");
    return socket;
  };
  const p = {
    ctl: await connect(ports.ctl),
    po: undefined as unknown as net.Socket,
    closed: 0,
    got: [] as number[],
    news: 0,
  };
  p.ctl.write(Buffer.concat([login(n, "WHST00002"), group("POKKE")]));
  p.po = await connect(ports.po);
  p.po.write(init(0, n, 20100));
  for (const socket of [p.ctl, p.po]) {
    socket.on("error", () => {});
    socket.on("close", () => p.closed++);
  }
  p.ctl.on("data", (part: Buffer) => (p.news += part.length));
  let rest = Buffer.alloc(0);
  p.po.on("data", (part: Buffer) => {
    rest = Buffer.concat([rest, part]);
    while (rest.length >= 18) {
      p.got.push(rest.readUInt32LE(14));
      rest = rest.subarray(18);
    }
  });
  return p;
}

test(
  "releases follow each other under players who lose nothing",
  { timeout: 60_000 },
  async (t) => {
    const server = await start(t);
    for (const name of ["a1", "b2", "c3"]) server.add(name);
    server.use("a1");
    const first = await server.run();
    const ended = once(first, "exit");
    const pids = [server.pid()];
    assert.equal(pids[0], first.pid);

    const [a, b] = [await player(server.ports, 1), await player(server.ports, 2)];
    // A first one through says both relay sockets are in: from then on each counted one has to come.
    const datagram = (count: number) => {
      const payload = new Uint8Array(4);
      new DataView(payload.buffer).setUint32(0, count, true);
      return pdp(mac(2), 20100, payload);
    };
    await until("the relay", () => (a.po.write(datagram(0)), b.got.length > 0));
    const since = b.got.length;
    let count = 0;
    const sending = setInterval(() => {
      for (let k = 0; k < 5; k++) a.po.write(datagram(++count));
    }, 1);
    t.after(() => clearInterval(sending));
    const others: net.Socket[] = [];
    const knocking = setInterval(() => {
      // New connections all the while: none may be refused.
      const socket = net.connect(server.ports.ctl, "127.0.0.1");
      socket.on("error", (error) => (refused = error));
      others.push(socket);
    }, 5);
    let refused: Error | undefined;
    t.after(() => clearInterval(knocking));
    // Whoever asks meanwhile hears of both players, or has to ask again: never of an empty server.
    // Cap in-flight probes so a slow handover pause doesn't pile up past STATUS_PER_IP from localhost.
    const asked: Promise<unknown>[] = [];
    let askingNow = 0;
    const asking = setInterval(() => {
      if (askingNow >= 4) return;
      askingNow++;
      asked.push(
        server
          .status()
          .then(
            ({ hunters }) => hunters,
            () => "again",
          )
          .finally(() => askingNow--),
      );
    }, 5);
    t.after(() => clearInterval(asking));

    for (const name of ["b2", "c3"]) {
      server.use(name);
      const reply = await server.reload({ WELCOME: "" });
      assert.deepEqual([reply.code, reply.text.trim()], [0, "handed over"]);
      const { release, inherited } = await server.stats();
      assert.equal(release, name);
      assert.ok((inherited as { logins: number }).logins >= 1, "it says it took over");
      pids.push(server.pid());
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(new Set(pids).size, 3);
    assert.equal((await ended)[0], 0);
    await until("the second to end", () => !alive(pids[1]!));

    clearInterval(sending);
    clearInterval(knocking);
    clearInterval(asking);
    const heard = await Promise.all(asked);
    assert.deepEqual(new Set(heard.filter((h) => h !== "again")), new Set([2]));
    assert.ok(heard.filter((h) => h === "again").length < heard.length / 10);
    await until("every datagram", () => b.got.at(-1) === count);
    assert.deepEqual(
      b.got.slice(since).filter((k) => k > 0),
      Array.from({ length: count }, (_, k) => k + 1),
    );
    assert.equal(refused, undefined);
    assert.equal(others.filter((s) => s.destroyed).length, 0);
    assert.equal(a.closed + b.closed, 0);
    assert.deepEqual(await places(server), { hunters: 2, village: 2, halls: [], training: 0 });

    // One log, whole: each release's lines, and each player's one login.
    const log = (await server.records("log?days=2&format=json")) as unknown as { text: string }[];
    const said = (start: string) => log.filter(({ text }) => text.startsWith(start)).length;
    assert.deepEqual([said("login "), said("join "), said("took over from ")], [2, 2, 2]);
    const totals = (await server.records("days?days=1")) as unknown as Record<string, number>[];
    assert.equal(totals[0]!.players, 2);
    assert.equal(totals[0]!.logins, 2);

    // The group is the same one: B leaving is news to A.
    const news = a.news;
    b.ctl.destroy();
    await until("A to hear of B leaving", () => a.news === news + 5);
    for (const socket of [a.ctl, a.po, b.po, ...others]) socket.destroy();
  },
);

test(
  "linked servers are each handed over in the middle of a hunt, and no player hears of it",
  { timeout: 60_000 },
  async (t) => {
    const peerPort = await freePort();
    const linked = { PEER_SECRET: "shared", PEER_PORT: `${peerPort}` };
    const home = await start(t, linked);
    const edge = await start(t, {
      ...linked,
      SERVER_ID: "1",
      PEERS: `0=127.0.0.1:${peerPort}`,
      PEER_PORT: `${await freePort()}`,
    });
    for (const server of [home, edge]) {
      for (const name of ["a1", "b2"]) server.add(name);
      server.use("a1");
      await server.run();
    }
    const [a, b] = [await player(home.ports, 1), await player(edge.ports, 2)];
    const both = { hunters: 2, village: 2, halls: [], training: 0 };
    for (const server of [home, edge])
      await until("both to know both", async () => (await server.status()).hunters === 2);
    assert.deepEqual([await places(home), await places(edge)], [both, both]);

    // A PTP connection between the two, as a party on a quest has: nothing in it may be lost.
    const socket = async (port: number, first: Uint8Array) => {
      const s = net.connect(port, "127.0.0.1");
      s.on("error", () => {});
      await once(s, "connect");
      s.write(first);
      return s;
    };
    const listener = await socket(edge.ports.po, init(1, 2, 5000));
    const near = await socket(home.ports.po, init(2, 1, 5001, 2, 5000));
    await once(listener, "data");
    const far = await socket(edge.ports.po, init(3, 2, 5000, 1, 5001));
    await once(near, "data");
    let ptp = Buffer.alloc(0);
    far.on("data", (part: Buffer) => (ptp = Buffer.concat([ptp, part])));

    let count = 0;
    let gap = 0;
    let last = Date.now();
    b.po.on("data", () => {
      gap = Math.max(gap, Date.now() - last);
      last = Date.now();
    });
    const sending = setInterval(() => {
      const number = Buffer.alloc(4);
      number.writeUInt32LE(++count);
      near.write(number);
      a.po.write(pdp(mac(2), 20100, number));
    }, 5);
    t.after(() => clearInterval(sending));
    await until("datagrams across", () => b.got.length > 20);
    const news = [a.news, b.news];
    for (const server of [home, edge]) {
      server.use("b2");
      const before = b.got.length;
      const reply = await server.reload();
      assert.deepEqual([reply.code, reply.text.trim()], [0, "handed over"]);
      await until("datagrams again", () => b.got.length > before + 100);
      assert.deepEqual([await places(home), await places(edge)], [both, both]);
    }
    // Each server's figures are at the other, as they were before and with its players' own.
    type Client = { server?: number; heardAt?: number; bytesIn: number };
    for (const [server, far] of [
      [home, "020000000002"],
      [edge, "020000000001"],
    ] as const)
      await until("the other server's figures", async () => {
        const { clients } = (await server.stats()) as { clients: Record<string, Client> };
        const c = clients[far]!;
        return c.server !== undefined && Date.now() - (c.heardAt ?? 0) < 8000 && c.bytesIn > 0;
      });
    const kept = readFileSync(join(home.root, "state", "history-1.jsonl"), "utf8");
    assert.ok(kept.split("\n").every((line) => !line || JSON.parse(line).ownHunters <= 1));

    clearInterval(sending);
    await until("all of the PTP connection's", () => ptp.length >= 10 + count * 4);
    const numbers = Array.from({ length: count }, (_, k) => ptp.readUInt32LE(10 + k * 4));
    assert.deepEqual(
      numbers,
      Array.from({ length: count }, (_, k) => k + 1),
    );
    assert.deepEqual([a.news, b.news], news);
    assert.equal(a.closed + b.closed, 0);
    t.diagnostic(`the longest pause was ${gap} ms`);
    assert.ok(gap < 3000, `a pause of ${gap} ms`);

    // And they are still linked: one leaving is news to the other.
    b.ctl.destroy();
    await until("A to hear of B leaving", () => a.news === news[0]! + 5);
    for (const s of [a.ctl, a.po, b.po, listener, near, far]) s.destroy();
  },
);

test("a release that doesn't start changes nothing", { timeout: 60_000 }, async (t) => {
  const server = await start(t);
  server.add("a1");
  server.add("bad", 'throw new Error("a broken release");');
  server.use("a1");
  const process1 = await server.run();
  const a = await player(server.ports, 1);
  await until("the player", async () => (await server.status()).village === 1);
  server.use("bad");
  // The bad one can't ask for itself, so ask with the good one.
  const reply = await server.reload({}, "a1");
  assert.equal(reply.code, 1);
  assert.match(reply.text, /still running a1: .*exited with 1/);
  assert.equal(server.pid(), process1.pid);
  assert.equal((await server.status()).village, 1);
  assert.equal(a.closed, 0);
  // And the next one that does is taken.
  server.use("a1");
  assert.equal((await server.reload()).code, 0);
  assert.equal(a.closed, 0);
  a.ctl.destroy();
  a.po.destroy();
});

test(
  "a release that can't read the state has the service start again",
  { timeout: 60_000 },
  async (t) => {
    const server = await start(t);
    server.add("a1");
    const line = /READS = \[STATE_VERSION\]/;
    assert.match(server.bundle, line);
    server.add("b2", server.bundle.replace(line, "READS = [99]"));
    server.use("a1");
    const running = await server.run();
    const ended = once(running, "exit");
    server.use("b2");
    const reply = await server.reload();
    assert.equal(reply.code, 0);
    assert.match(reply.text, /^restarting/);
    assert.equal((await ended)[0], 1, "systemd restarts what fails");
  },
);

test(
  "a player who has stopped reading is let go, and the others stay",
  { timeout: 60_000 },
  async (t) => {
    const server = await start(t);
    server.add("a1");
    server.use("a1");
    await server.run();
    const [a, b] = [await player(server.ports, 1), await player(server.ports, 2)];
    await until("both", async () => (await server.stats()).connections === 4);
    b.po.pause();
    // Past what the kernel holds for B, and short of the 1 MB the server does.
    const big = pdp(mac(2), 20100, new Uint8Array(2000));
    let waits = false;
    while (!waits) {
      for (let k = 0; k < 20; k++) a.po.write(big);
      await new Promise((resolve) => setTimeout(resolve, 5));
      const { clients } = (await server.stats()) as {
        clients: Record<string, { bytesOut: number }>;
      };
      waits = clients["020000000002"]!.bytesOut > b.po.bytesRead + (6 << 20);
      if ((await server.stats()).connections === 3) break; // dropped for it already: as good
    }
    const { code } = await server.reload();
    assert.equal(code, 0);
    assert.equal(a.closed, 0);
    assert.equal((await server.status()).hunters, 2);
    assert.equal((await server.stats()).connections, 3);
    for (const socket of [a.ctl, a.po, b.ctl, b.po]) socket.destroy();
  },
);
