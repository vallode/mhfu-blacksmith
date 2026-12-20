import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deserialize, serialize } from "node:v8";
import { sign } from "../src/api.js";
import { EventQuests } from "../src/events.js";
import type { HubOptions } from "../src/hub.js";
import { STATE_VERSION } from "../src/handover.js";
import { ELIGIBLE, Pacts } from "../src/pacts.js";
import { startServer, type Server } from "../src/server.js";
import type { Written } from "../src/state-file.js";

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
      (r) => r.json() as Promise<{ groups: unknown }>,
    );
    assert.deepEqual(stats.groups, [{ name: "MHFU/POKKE", members: 2 }]);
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
  assert.deepEqual(await res.json(), { hunters: 2, village: 2, halls: [] });
  assert.equal((await fetch(`${url}/stats`)).status, 404);
  assert.equal((await fetch(`${url}/status`, { method: "POST" })).status, 404);
  for (const p of players) {
    p.ctl.destroy();
    p.po.destroy();
  }
  await server.close();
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
  const url = `http://127.0.0.1:${server.statusPort}`;
  const body = JSON.stringify({ discordId: "42", stat: "playtime", period: "all" });
  const stats = server.stats!;
  const board = stats.board.bind(stats);
  stats.board = () => {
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
  stats.board = board;
  const ok = await fetch(`${url}/leaderboard`, {
    method: "POST",
    headers: { "x-link-signature": sign(secret, t, "POST", "/leaderboard", body) },
    body,
  });
  assert.equal(ok.status, 200);
  assert.equal((await fetch(`${url}/status`)).status, 200);
  await server.close();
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
    const options = (server.hub as unknown as { options: HubOptions }).options;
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
