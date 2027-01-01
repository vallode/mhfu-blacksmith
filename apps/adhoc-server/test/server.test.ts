import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { deserialize, serialize } from "node:v8";
import { sign } from "../src/api.js";
import { EventQuests } from "../src/events.js";
import { CTL_IDLE_MS } from "../src/hub.js";
import { STATE_VERSION } from "../src/handover.js";
import { WIRE_VERSION } from "../src/peer-wire.js";
import { ELIGIBLE, Pacts } from "../src/pacts.js";
import type { TcpInfo } from "../src/ping.js";
import { peerKey } from "../src/ping.js";
import {
  DEFAULT_RELAY_HELP,
  DEFAULT_WELCOME,
  endReason,
  KEEP_ALIVE,
  startServer,
  type Server,
} from "../src/server.js";
import { askedDays } from "../src/records-api.js";
import type { Written } from "../src/state-file.js";
import { until } from "./until.js";
import { coreOf } from "./core-of.js";

function connect(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => resolve(socket));
    socket.once("error", reject);
  });
}

/** Resolves with the first `size` bytes the socket reads. */
function read(socket: net.Socket, size: number, ms = 5000): Promise<Buffer> {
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

function mac(n: number): Buffer {
  return Buffer.of(0x02, 0, 0, 0, 0, n);
}

async function player(server: Server, n: number) {
  const { ctlPort, poPort } = server;
  const ctl = await connect(ctlPort);
  const login = Buffer.alloc(144);
  login[0] = 1;
  mac(n).copy(login, 1);
  login.write(`P${n}`, 7);
  login.write("ULES01213", 135);
  const join = Buffer.alloc(9);
  join[0] = 2;
  join.write("POKKE", 1);
  ctl.write(Buffer.concat([login, join]));
  // As PPSSPP: the relay sockets come once the control server has taken the player in.
  while (server.hub.stats().users < n) await new Promise((r) => setTimeout(r, 2));
  const po = await connect(poPort);
  const init = Buffer.alloc(24);
  mac(n).copy(init, 4);
  init.writeUInt16LE(20100, 12);
  po.write(init);
  return { ctl, po };
}

test("two stock clients over TCP: joined, told of each other, a datagram relayed", async () => {
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statsPort: 0,
    flushMs: 2,
  });
  try {
    const a = await player(server, 1);
    const joined = await read(a.ctl, 139 + 7);
    assert.equal(joined[0], 2); // the hub
    assert.equal(joined[139], 6); // BSSID
    const heard = read(a.ctl, 139);
    const b = await player(server, 2);
    assert.equal((await heard)[0], 2); // B joined
    // Wait for B's PDP socket to be open at the server.
    while (server.hub.stats().connections < 4) await new Promise((r) => setTimeout(r, 5));
    const datagram = Buffer.alloc(14 + 3);
    mac(2).copy(datagram, 0);
    datagram.writeUInt16LE(20100, 8);
    datagram.writeUInt32LE(3, 10);
    datagram.set([7, 8, 9], 14);
    // Datagrams are unreliable: B's relay socket may not be registered yet, so send until it is.
    const got = read(b.po, 17);
    const resend = setInterval(() => a.po.write(datagram), 20);
    a.po.write(datagram);
    await got.finally(() => clearInterval(resend));
    const first = await got;
    assert.deepEqual([...first.subarray(0, 6)], [...mac(1)]);
    assert.equal(first.readUInt16LE(8), 20100);
    assert.deepEqual([...first.subarray(14)], [7, 8, 9]);
    const stats = await fetch(`http://127.0.0.1:${server.statsPort}/stats`).then(
      (r) => r.json() as Promise<Record<string, unknown>>,
    );
    assert.deepEqual(stats.groups, [{ name: "MHFU/POKKE", members: 2 }]);
    // What deploy/release.sh judges a new release by.
    assert.equal(stats.stateVersion, STATE_VERSION);
    assert.ok((stats.stateReads as number[]).includes(STATE_VERSION));
    assert.equal(stats.wireVersion, WIRE_VERSION);
    assert.equal(stats.inherited, null);
    assert.ok(Math.abs(Date.now() - process.uptime() * 1000 - Number(stats.startedAt)) < 5000);
    for (const s of [a.ctl, a.po, b.ctl, b.po]) s.destroy();
  } finally {
    await server.close();
  }
});

test("the status page counts hunters by place, and says nothing else", async () => {
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statusPort: 0,
    flushMs: 0,
  });
  const players = [await player(server, 1), await player(server, 2)];
  const url = `http://127.0.0.1:${server.statusPort}`;
  const res = await fetch(`${url}/status`);
  assert.deepEqual(await res.json(), { hunters: 2, village: 2, halls: [], training: 0 });
  assert.equal((await fetch(`${url}/stats`)).status, 404);
  assert.equal((await fetch(`${url}/status`, { method: "POST" })).status, 404);
  for (const p of players) {
    p.ctl.destroy();
    p.po.destroy();
  }
  await server.close();
});

test("the status page gives the average ping of three players, not of two", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-status-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sockets: net.Socket[] = [];
  const server = await startServer({
    ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", statsPort: 0 },
    ...{ statusPort: 0, flushMs: 0, sampleMs: 10, latencyMs: 20 },
    recordsDir: dir,
    tcpInfo: async () =>
      new Map(
        sockets.map((s, i) => {
          const ms = 10 * (i + 1);
          const figures = { rtt: ms, rttVar: 1, minRtt: ms, segsOut: 10, retrans: 0 };
          return [peerKey(s.localAddress!, s.localPort!), figures];
        }),
      ),
  });
  t.after(() => server.close());
  const status = async () =>
    (await fetch(`http://127.0.0.1:${server.statusPort}/status`)).json() as Promise<{
      hunters: number;
      pingMs?: number;
      hours?: number[];
    }>;
  const pinged = () => server.monitor!.history().recent.at(-1)?.pinged;
  for (const n of [1, 2, 3]) {
    sockets.push((await player(server, n)).ctl);
    await until(`${n} measured`, () => pinged() === n);
    assert.equal((await status()).pingMs, n < 3 ? undefined : 20);
  }
  const { hours } = await status();
  assert.equal(hours!.length, 24);
  assert.equal(hours!.at(-1), 3);
  for (const s of sockets) s.destroy();
  await until("the logouts", async () => (await status()).hunters === 0);
  assert.equal((await status()).pingMs, undefined);
});

test("the leaderboards' API answers only signed, fresh requests, beside /status", async () => {
  const secret = "board secret";
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statusPort: 0,
    flushMs: 0,
    linkSecret: secret,
    boardSampleMs: 0,
  });
  const url = `http://127.0.0.1:${server.statusPort}`;
  const body = JSON.stringify({ discordId: "42", stat: "playtime", period: "all" });
  const post = (path: string, header?: string) =>
    fetch(`${url}${path}`, {
      method: "POST",
      headers: header ? { "x-link-signature": header } : {},
      body,
    });
  const t = Math.floor(Date.now() / 1000);
  assert.equal((await post("/leaderboard")).status, 401, "unsigned");
  assert.equal(
    (await post("/leaderboard", sign("wrong", t, "POST", "/leaderboard", body))).status,
    401,
  );
  assert.equal(
    (await post("/leaderboard", sign(secret, t - 120, "POST", "/leaderboard", body))).status,
    401,
    "stale",
  );
  const ok = await post("/leaderboard", sign(secret, t, "POST", "/leaderboard", body));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), {
    stat: "playtime",
    period: "all",
    hunters: 0,
    top: [],
    you: [],
    public: true,
  });
  assert.ok(server.stats);
  await server.close();
});

test("API_LOCAL: the bot's API answers the machine itself, and nobody else hears it's there", async (t) => {
  const secret = "board secret";
  const outside = Object.values(networkInterfaces())
    .flat()
    .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  if (!outside) return t.skip("no network");
  const server = await startServer({
    ...{ host: "0.0.0.0", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", statusPort: 0 },
    ...{ flushMs: 0, linkSecret: secret, boardSampleMs: 0, apiLocal: true },
  });
  t.after(() => server.close());
  const body = JSON.stringify({ discordId: "42", stat: "playtime", period: "all" });
  const header = sign(secret, Math.floor(Date.now() / 1000), "POST", "/leaderboard", body);
  const ask = async (host: string) => {
    const url = `http://${host}:${server.statusPort}`;
    const headers = { "x-link-signature": header };
    const api = await fetch(`${url}/leaderboard`, { method: "POST", headers, body });
    return [api.status, (await fetch(`${url}/status`)).status];
  };
  assert.deepEqual(await ask("127.0.0.1"), [200, 200]);
  assert.deepEqual(await ask(outside), [404, 200]);
});

test("the stats port asks for Access's token from outside only", async (t) => {
  const server = await startServer({
    ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", statsPort: 0 },
    ...{ flushMs: 0, access: { team: "t.cloudflareaccess.com", audience: "a" } },
  });
  t.after(() => server.close());
  for (const path of ["/", "/stats", "/log", "/events"]) {
    const ask = (host: string) =>
      new Promise<number>((resolve, reject) => {
        const req = http.get(
          { host: "127.0.0.1", port: server.statsPort, path, headers: { host } },
          (res) => {
            resolve(res.statusCode!);
            res.destroy();
          },
        );
        req.on("error", reject);
      });
    assert.equal(await ask("localhost"), 200, path);
    assert.equal(await ask("adhoc-dash.example.com"), 403, path);
  }
});

test("/ping answers only signed requests, with the account's online hunters", async () => {
  const secret = "ping secret";
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statusPort: 0,
    flushMs: 0,
    linkSecret: secret,
  });
  try {
    const url = `http://127.0.0.1:${server.statusPort}`;
    const body = JSON.stringify({ discordId: "42" });
    const post = (header?: string) =>
      fetch(`${url}/ping`, {
        method: "POST",
        headers: header ? { "x-link-signature": header } : {},
        body,
      });
    assert.equal((await post()).status, 401, "unsigned");
    const t = Math.floor(Date.now() / 1000);
    const ok = await post(sign(secret, t, "POST", "/ping", body));
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { linked: false, hunters: [] });
  } finally {
    await server.close();
  }
});

test("an API call that throws is a 500, counted, and the server goes on", async () => {
  const secret = "board secret";
  const lines: string[] = [];
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    statusPort: 0,
    flushMs: 0,
    linkSecret: secret,
    boardSampleMs: 0,
    log: (line) => lines.push(line),
  });
  try {
    const url = `http://127.0.0.1:${server.statusPort}`;
    const body = JSON.stringify({ discordId: "42", stat: "playtime", period: "all" });
    const stats = server.stats!;
    const ownedBoard = stats.ownedBoard.bind(stats);
    stats.ownedBoard = () => {
      throw new Error("disk I/O error");
    };
    const t = Math.floor(Date.now() / 1000);
    const failed = await fetch(`${url}/leaderboard`, {
      method: "POST",
      headers: { "x-link-signature": sign(secret, t, "POST", "/leaderboard", body) },
      body,
    });
    assert.equal(failed.status, 500);
    assert.equal(server.hub.totals.errors, 1);
    assert.ok(
      lines.some((line) => line.startsWith("http /leaderboard: error: Error: disk I/O error")),
    );
    stats.ownedBoard = ownedBoard;
    const ok = await fetch(`${url}/leaderboard`, {
      method: "POST",
      headers: { "x-link-signature": sign(secret, t, "POST", "/leaderboard", body) },
      body,
    });
    assert.equal(ok.status, 200);
    assert.equal((await fetch(`${url}/status`)).status, 200);
  } finally {
    await server.close();
  }
});

test("event quests given ready-made, with no folder, reach the hub", async () => {
  const events = new EventQuests();
  const server = await startServer({
    host: "127.0.0.1",
    ctlPort: 0,
    poPort: 0,
    statsHost: "127.0.0.1",
    flushMs: 2,
    events,
  });
  try {
    const options = coreOf(server.hub).options;
    assert.equal(options.events, events);
  } finally {
    await server.close();
  }
});

test("a plain start goes on from the saved state, and closing saves it again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-server-state-"));
  try {
    const stateFile = join(dir, "state.bin");
    const pacts = new Pacts();
    const ask = { quest: 1, flags: ELIGIBLE, kinds: 0xff, votes: 0, departure: 1 };
    pacts.ask("WHST00002/MHP2Q000", [{ mac: "020000000001", state: 5 }], "020000000001", ask);
    const written: Written = {
      version: STATE_VERSION,
      at: Date.now(),
      parts: { pacts: pacts.handOver() },
    };
    writeFileSync(stateFile, serialize(written));
    const logged: string[] = [];
    const server = await startServer({
      host: "127.0.0.1",
      ctlPort: 0,
      poPort: 0,
      statsHost: "127.0.0.1",
      flushMs: 0,
      stateFile,
      log: (line) => logged.push(line),
    });
    assert.ok(logged.includes("went on from the saved state: pacts"), logged.join("\n"));
    await server.close();
    const again = deserialize(readFileSync(stateFile)) as Written;
    assert.equal(again.version, STATE_VERSION);
    assert.equal(again.parts.pacts!.rounds.size, 1, "the round, saved as the server closed");
    assert.equal(again.parts.linker, undefined, "no linker without LINK_SECRET");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// What's kept on disk (records.ts), and what the stats port gives of it.

function recorded(dir: string, more: Partial<Parameters<typeof startServer>[0]> = {}) {
  return startServer({
    ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", statsPort: 0 },
    ...{ statusPort: 0, flushMs: 0, recordsDir: dir },
    ...more,
  });
}
const ask = (port: number, path: string) => fetch(`http://127.0.0.1:${port}${path}`);

test("the average ping: read at the first login, no oftener with a dashboard open, gone once empty", async (t) => {
  let rtt = 300;
  let reads = 0;
  let sockets: net.Socket[] = [];
  const server = await startServer({
    ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", statsPort: 0 },
    ...{ flushMs: 0, sampleMs: 10 },
    tcpInfo: async () => {
      reads++;
      const figures = { rtt, rttVar: 4, minRtt: rtt, segsOut: 10, retrans: 0 };
      return new Map(sockets.map((s) => [peerKey(s.localAddress!, s.localPort!), figures]));
    },
  });
  t.after(() => server.close());
  const recent = () => server.monitor!.history().recent;
  const last = () => recent().at(-1);
  /** Waits for `n` more samples. */
  const samples = async (n: number) => {
    const { length } = recent();
    await until("samples", () => recent().length >= length + n);
  };
  await samples(3);
  assert.equal(reads, 0, "nobody online, nothing read");

  // Read at once, though the next reading is over a minute off.
  const join = async () => {
    const ctl = await connect(server.ctlPort);
    sockets = [ctl];
    const login = Buffer.alloc(144);
    login[0] = 1;
    mac(1).copy(login, 1);
    login.write("P1", 7);
    login.write("ULES01213", 135);
    ctl.write(login);
    return ctl;
  };
  const first = await join();
  await until("the first reading", () => last()?.ping === 300);
  await samples(10);
  assert.equal(reads, 1, "not again so soon");

  // The next player in an emptied server doesn't get the last one's.
  first.destroy();
  await until("the logout", () => last()?.hunters === 0);
  assert.equal(last()!.ping, undefined);
  rtt = 20;
  const from = recent().length;
  await join();
  await until("the second reading", () => last()?.ping === 20);
  assert.ok(
    recent()
      .slice(from)
      .every((s) => s.ping === undefined || s.ping === 20),
  );
  assert.equal(reads, 2);

  // Kept and read, or fetch lets the stream go.
  const watcher = await connect(server.statsPort);
  watcher.resume().write("GET /events HTTP/1.1\r\nHost: x\r\n\r\n");
  await until("the dashboard's stream", () => watcher.bytesRead > 0);
  await samples(10);
  assert.equal(reads, 2, "a dashboard is open");
  watcher.destroy();
});

test("the log, round trips and the day's players are on disk, on the stats port and not the public one", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-records-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sockets: net.Socket[] = [];
  const tcpInfo = async () => {
    const info = new Map<string, TcpInfo>();
    for (const s of sockets)
      if (!s.destroyed)
        info.set(peerKey(s.localAddress!, s.localPort!), {
          ...{ rtt: 120, rttVar: 4, minRtt: 100, segsOut: 10, retrans: 1 },
        });
    return info;
  };
  let server = await recorded(dir, { tcpInfo, latencyMs: 20, sampleMs: 20 });
  const p1 = await player(server, 1);
  const p2 = await player(server, 2);
  sockets.push(p1.ctl, p1.po, p2.ctl, p2.po);
  const { statsPort, statusPort } = server;
  const json = async <T>(path: string) => (await ask(statsPort, path)).json() as Promise<T>;
  await until(
    "the round trips",
    async () => (await json<{ players: unknown[] }>("/latency")).players.length === 2,
  );
  assert.equal((await json<{ medianMs: number }>("/latency?days=1")).medianMs, 100);
  const ping = () => server.monitor!.history().recent.at(-1)?.ping;
  await until("the dashboard's average ping", () => ping() === 100);
  const { clients } = await json<{ clients: Record<string, { ping?: { lowMs: number } }> }>(
    "/stats",
  );
  assert.equal(clients["020000000001"]!.ping!.lowMs, 100);
  const lines = await json<{ mac: string; ip?: string; address?: string }[]>(
    "/latency?q=02:00:00:00:00:01",
  );
  assert.ok(lines.length >= 1 && lines.every((l) => l.mac === "020000000001"));
  assert.equal(lines[0]!.ip ?? lines[0]!.address, undefined);

  p2.ctl.resetAndDestroy();
  await until("the logout", () => server.book.list().some((l) => l.text.startsWith("logout")));
  const logout = await (await ask(statsPort, "/log?days=1&q=logout")).text();
  assert.match(
    logout,
    /^\S+Z logout 020000000002 "P2" .*: connection reset \(ECONNRESET\); group POKKE/,
  );
  const logins = await json<{ text: string }[]>("/log?days=1&q=login&format=json");
  assert.deepEqual(
    logins.map((l) => l.text.slice(0, 18)),
    ["login 020000000001", "login 020000000002"],
  );
  const newest = await json<{ text: string }[]>("/log?days=1&q=login&format=json&limit=1");
  assert.deepEqual(newest, logins.slice(-1));
  assert.deepEqual(await json("/log?day=2020-01-01&format=json"), []);
  assert.equal(await (await ask(statsPort, "/log?days=1&level=error")).text(), "");
  for (const bad of ["/log?days=0", "/latency?days=31", "/days?day=today"])
    assert.equal((await ask(statsPort, bad)).status, 400, bad);
  for (const path of ["/log?days=1", "/latency", "/days"])
    assert.equal((await ask(statusPort, path)).status, 404, `${path} on the public port`);

  const [today] = await json<{ day: string; players: number; logins: number }[]>("/days");
  assert.equal(today!.players, 2);
  assert.equal(today!.logins, 2);
  p1.ctl.destroy();
  p1.po.destroy();
  p2.po.destroy();
  await server.close();

  // A restart goes on from the day's file, and the log's.
  server = await recorded(dir);
  try {
    const { day } = today!;
    const again = (await (await ask(server.statsPort, `/days?day=${day}`)).json()) as {
      logins: number;
      who: Record<string, { name: string }>;
    };
    assert.equal(again.logins, 2);
    assert.equal(again.who["020000000001"]!.name, "P1");
    // A day that can't be read is left out, and doesn't fail the rest.
    const before = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
    mkdirSync(join(dir, `players-${before}.json`));
    const all = (await (await ask(server.statsPort, "/days")).json()) as { day: string }[];
    assert.deepEqual(
      all.map((d) => d.day),
      [day],
    );
    const log = await (await ask(server.statsPort, "/log?days=2&q=login")).text();
    assert.equal(log.trim().split("\n").length, 2);
  } finally {
    await server.close();
  }
});

test("linked servers count a player of both, or of several days, once", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "adhoc-unique-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const saved = (name: string, ago: number, ...macs: string[]) => {
    const dir = join(root, name);
    const day = new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    const players = Object.fromEntries(macs.map((m) => [m, {}]));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `players-${day}.json`), JSON.stringify({ day, peak: 1, players }));
    return dir;
  };
  saved("home", 3, "aa", "bb");
  saved("home", 10, "bb");
  saved("home", 22);
  saved("edge", 22);
  const home = await recorded(saved("home", 20, "aa", "cc"), {
    ...{ sampleMs: 20, linked: { self: 0, secret: "s", below: [], port: 0 } },
  });
  t.after(() => home.close());
  const below = [{ id: 0, host: "127.0.0.1", port: home.peers!.port! }];
  const edge = await recorded(saved("edge", 3, "bb", "dd"), {
    ...{ sampleMs: 20, linked: { self: 1, secret: "s", below, port: 0 } },
  });
  t.after(() => edge.close());
  const unique = async (server: Server) => {
    const stop = new AbortController();
    const res = await fetch(`http://127.0.0.1:${server.statsPort}/events`, { signal: stop.signal });
    let text = "";
    for await (const part of res.body!.pipeThrough(new TextDecoderStream())) {
      text += part;
      const hello = /event: hello\ndata: (.*)\n\n/.exec(text);
      if (!hello) continue;
      stop.abort();
      return JSON.parse(hello[1]!).live.unique;
    }
  };
  const counted = {
    all: [0, 3, 4],
    servers: { 0: [0, 2, 3], 1: [0, 2, 2] },
    returning: { came: 1, back: 1 },
  };
  for (const server of [home, edge]) {
    let last: unknown;
    const deadline = Date.now() + 15_000;
    while (!isDeepStrictEqual(last, counted) && Date.now() < deadline) {
      last = await unique(server);
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.deepEqual(last, counted);
  }
});

test("a server stopping, a player leaving and one that stopped reading are told apart in the log", async () => {
  const lines: string[] = [];
  const server = await startServer({
    ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", flushMs: 0 },
    log: (l) => lines.push(l),
  });
  const logout = (n: number) => lines.find((l) => l.startsWith(`logout 02000000000${n}`));
  const [a, b, c] = [await player(server, 1), await player(server, 2), await player(server, 3)];
  a.ctl.end();
  await until("the player's end", () => logout(1) !== undefined);
  assert.match(logout(1)!, /: closed by the player;/);
  // C reads nothing while sent more than the kernel and the server hold for them.
  c.ctl.pause();
  const hubLink = [...coreOf(server.hub).registry.conns.values()].find(
    (conn) => conn.kind === "ctl" && conn.mac?.endsWith("3"),
  )!.link;
  while (!logout(3)) {
    hubLink.send(Buffer.alloc(1 << 18));
    await new Promise((r) => setImmediate(r));
  }
  assert.match(logout(3)!, /: stopped reading;/);
  await server.close();
  assert.match(logout(2)!, /: the server stopped;/);
  for (const p of [a, b, c]) (p.ctl.destroy(), p.po.destroy());
});

test("a server that stops says what the quests under way came to", async () => {
  const lines: string[] = [];
  const server = await startServer({
    ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", flushMs: 0 },
    log: (l) => lines.push(l),
  });
  const core = coreOf(server.hub);
  const quests = core.options.quests!;
  const stats = new Uint8Array(32 + 40 * 4);
  new DataView(stats.buffer).setUint32(0, 0x32545348, true);
  new DataView(stats.buffer).setUint16(4, 2, true);
  quests.packet("020000000009", "P9", "MHP2Q000", stats);
  quests.lost("020000000009", "P9", "lost their connection");
  // Another is out on theirs, connected.
  const p = await player(server, 1);
  p.ctl.write(Buffer.concat([Buffer.of(3), Buffer.of(2), Buffer.from("MHP2Q000")]));
  const conn = [...core.registry.conns.values()].find((c) => c.kind === "ctl")!;
  await until("the hall", () => conn.group?.text === "MHP2Q000");
  Object.assign(conn, { product: "WHST00001", hallState: 5, huntingAt: Date.now() });
  quests.packet(conn.mac!, "P1", "MHP2Q000", stats);
  await server.close();
  for (const name of ["P1", "P9"])
    assert.equal(lines.filter((l) => new RegExp(`${name} done`).test(l)).length, 1);
  assert.ok(!lines.some((l) => /P1.*lost their connection/.test(l)));
  p.ctl.destroy();
  p.po.destroy();
});

test("with no folder for records, /latency and /days aren't there and /log is the memory's", async () => {
  const server = await startServer({
    ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", statsPort: 0 },
    flushMs: 0,
  });
  try {
    for (const path of ["/latency", "/days"])
      assert.equal((await ask(server.statsPort, path)).status, 404);
    assert.equal((await ask(server.statsPort, "/log?days=1")).status, 200);
  } finally {
    await server.close();
  }
});

test("/log?limit= over days on disk: the newest that match, oldest first, from as many days as it takes", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-records-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = await recorded(dir);
  try {
    const at = [2, 1].map((ago) => Date.now() - ago * 86_400_000);
    for (const [k, time] of at.entries()) {
      const lines = Array.from({ length: 5 }, (_, n) => ({
        ...{ at: time, level: n % 2 ? "warn" : "info", text: `mark ${k}${n}` },
      }));
      const file = `log-${new Date(time).toISOString().slice(0, 10)}.jsonl`;
      writeFileSync(join(dir, file), lines.map((l) => JSON.stringify(l) + "\n").join(""));
    }
    const marks = async (more: string) => {
      const answer = await ask(server.statsPort, `/log?days=3&q=mark&format=json${more}`);
      return ((await answer.json()) as { text: string }[]).map((l) => l.text.slice(5));
    };
    assert.deepEqual(await marks("&limit=2"), ["13", "14"]);
    assert.deepEqual(await marks("&limit=7"), ["03", "04", "10", "11", "12", "13", "14"]);
    assert.deepEqual(await marks("&limit=3&level=warn"), ["03", "11", "13"]);
    assert.equal((await marks("&limit=50")).length, 10);
    assert.equal((await marks("")).length, 10);
  } finally {
    await server.close();
  }
});

test("a failure reading the records fails the request alone", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-records-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = await recorded(join(dir, "records"));
  try {
    // A folder where a day's file goes can't be read as one.
    mkdirSync(join(dir, "records", "latency-2026-01-01.jsonl"));
    assert.equal((await ask(server.statsPort, "/latency?day=2026-01-01")).status, 500);
    assert.equal(server.hub.totals.errors, 1);
    assert.equal((await ask(server.statsPort, "/stats")).status, 200);
  } finally {
    await server.close();
  }
});

test("the kernel's keepalive outlasts the hub's patience, and is set on every connection", async (t) => {
  const { initialDelay, interval, count } = KEEP_ALIVE;
  assert.ok(initialDelay + interval * count > CTL_IDLE_MS);
  const set = t.mock.method(net.Socket.prototype, "setKeepAlive");
  const server = await startServer({
    ...{ host: "127.0.0.1", ctlPort: 0, poPort: 0, statsHost: "127.0.0.1", flushMs: 0 },
  });
  const p = await player(server, 1);
  try {
    await until("both connections", () => set.mock.callCount() >= 2);
    assert.deepEqual(
      set.mock.calls.map((c) => c.arguments),
      Array(2).fill([true, initialDelay, interval, count]),
    );
  } finally {
    for (const s of [p.ctl, p.po]) s.destroy();
    await server.close();
  }
});

test("why a socket ended, from its error", () => {
  const error = (code?: string) => Object.assign(new Error("odd"), { code });
  assert.equal(endReason(undefined), undefined);
  assert.equal(endReason(error("ECONNRESET")), "connection reset (ECONNRESET)");
  assert.equal(endReason(error("ETIMEDOUT")), "connection timed out (ETIMEDOUT)");
  assert.equal(endReason(error("EPIPE")), "connection error (EPIPE)");
  assert.equal(endReason(error()), "connection error (odd)");
});

test("askedDays: one day, or the last n, up to those kept", () => {
  const now = Date.UTC(2026, 11, 23);
  const days = (search: string) => askedDays(new URLSearchParams(search), now);
  assert.deepEqual(days("day=2026-12-01"), ["2026-12-01"]);
  assert.deepEqual(days("days=2"), ["2026-12-22", "2026-12-23"]);
  assert.equal(days("")!.length, 30);
  for (const bad of ["day=../x", "days=0", "days=31", "days=1.5", "days=x"])
    assert.equal(days(bad), undefined, bad);
});

test("the server's chat lines fit in one", () => {
  for (const line of [DEFAULT_WELCOME, DEFAULT_RELAY_HELP])
    assert.ok(Buffer.byteLength(line) <= 63, line);
});
