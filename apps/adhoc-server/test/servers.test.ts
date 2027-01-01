import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { formatLine } from "../src/history.js";
import type { ClientStats } from "../src/hub.js";
import type { Sample } from "../src/monitor.js";
import type { PeerStats } from "../src/peers.js";
import { dayOf } from "../src/records.js";
import {
  DAY_OLD_MS,
  DEFAULT_SERVER_NAMES,
  FRESH_MS,
  KNOWN_MS,
  parseServerNames,
  PlayerReport,
  SeenReport,
  Servers,
} from "../src/servers.js";
import type { DayOn } from "../src/unique.js";

const names = parseServerNames(DEFAULT_SERVER_NAMES);
const T = Math.floor(1_800_000_000_000 / 60_000) * 60_000;

function sample(at: number, more: Partial<Sample> = {}): Sample {
  return {
    ...{ at, hunters: 3, village: 1, halls: 2, ownHunters: 2, ownVillage: 1, ownHalls: 1 },
    ...{ connections: 6, msgsIn: 1, bytesIn: 2, bytesOut: 3, pdpIn: 1, refused: 0, cpu: 0.1 },
    ...{ rss: 1e8, lag: 1, errors: 0, logins: 0, logouts: 0, ping: 40, pinged: 2, ...more },
  };
}
const figures = (at: number, more: object = {}) => ({
  ...{ release: "abc", startedAt: T - 5000, sample: sample(at), links: [], ...more },
});
const peer = (id: number, more: Partial<PeerStats> = {}): PeerStats => ({
  ...{ id, linked: true, connected: true, ...more },
});
const own = { release: "abc", startedAt: T };

function dirOf(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "adhoc-servers-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("SERVER_NAMES: a short name, and a whole one or the same", () => {
  assert.deepEqual(
    parseServerNames(" 0=EU Germany , ,2=US"),
    [
      [0, { short: "EU", name: "Germany" }],
      [2, { short: "US", name: "US" }],
    ].reduce((m, [k, v]) => m.set(k as number, v as never), new Map()),
  );
  assert.throws(() => parseServerNames("EU"), /SERVER_NAMES/);
  assert.deepEqual(
    [...parseServerNames("0=EU Germany @Europe/Berlin,1=SG @Asia/Singapore").values()],
    [
      { short: "EU", name: "Germany", zone: "Europe/Berlin" },
      { short: "SG", name: "SG", zone: "Asia/Singapore" },
    ],
  );
  assert.throws(() => parseServerNames("0=EU Germany @Mars/Base"), /no time zone "Mars\/Base"/);
  for (const text of ["0=EU Germany@Europe/Berlin", "0=EU Germany @ Europe/Berlin"])
    assert.throws(() => parseServerNames(text), /can't read/);
});

test("a server is fresh, silent, older or down, and has figures only while fresh", () => {
  let now = T;
  const servers = new Servers({ self: 0, names, now: () => now });
  const one = (p: PeerStats) => servers.view([p], own)[1]!;
  assert.equal(one(peer(1)).fresh, false);
  servers.take(1, figures(now));
  assert.deepEqual(
    servers.view([peer(1, { rttMs: 170 })], own).map((v) => [v.short, v.self, v.fresh, v.rttMs]),
    [
      ["EU", true, true, undefined],
      ["SG", undefined, true, 170],
    ],
  );
  assert.equal(one(peer(1)).release, "abc");
  assert.equal(one(peer(1, { connected: false, downMs: 5 })).fresh, false);
  assert.equal(one(peer(1, { connected: false, downMs: 5 })).release, undefined);
  now += FRESH_MS;
  assert.equal(one(peer(1)).fresh, false);
  assert.equal(one(peer(7, { older: true })).short, "#7");
  assert.equal(one(peer(7, { older: true })).older, true);
  // Gone for good.
  assert.equal(servers.view([peer(1, { connected: false, downMs: KNOWN_MS })], own).length, 1);
});

test("the other servers' average pings, while they're linked, known and fresh", () => {
  let now = T;
  const servers = new Servers({ self: 0, names, now: () => now });
  const peers = [peer(1), peer(2), peer(3), peer(4)];
  assert.deepEqual(servers.pings(peers), []);
  servers.take(1, figures(now));
  servers.take(2, figures(now, { sample: sample(now, { ping: undefined, pinged: undefined }) }));
  servers.take(3, figures(now, { sample: sample(now, { pinged: undefined }) }));
  assert.deepEqual(servers.pings(peers), [{ ms: 40, players: 2 }]);
  assert.deepEqual(servers.pings([peer(1, { linked: false })]), []);
  now += FRESH_MS;
  assert.deepEqual(servers.pings(peers), []);
});

test("what isn't figures is let go", () => {
  const servers = new Servers({ self: 0, names, now: () => T });
  for (const bad of [undefined, null, 3, {}, { sample: { at: 1 } }, { sample: "x" }])
    servers.take(1, bad);
  assert.deepEqual(servers.history(), []);
});

test("links between two others are known from them, and down if either says so", () => {
  const servers = new Servers({ self: 0, names, now: () => T });
  const peers = [peer(1), peer(2)];
  assert.deepEqual(
    servers.links(peers).map((l) => servers.linkName(l)),
    ["EU–SG", "EU–US"],
  );
  servers.take(1, figures(T, { links: [peer(0), peer(2, { rttMs: 210 }), peer(5)] }));
  assert.deepEqual(servers.links(peers)[2], {
    ...{ a: 1, b: 2, connected: true, rttMs: 210, downMs: undefined },
  });
  servers.take(2, figures(T, { links: [peer(1, { connected: false, downMs: 9 })] }));
  assert.equal(servers.links(peers).length, 3);
  assert.equal(servers.links(peers)[2]!.connected, false);
});

test("a mirrored player's own figures come from its server, and are absent without", () => {
  let now = T;
  const servers = new Servers({ self: 0, names, now: () => now });
  const client = (more: Partial<ClientStats>): ClientStats => ({
    ...{ msgsIn: 0, bytesIn: 0, msgsOut: 0, bytesOut: 0, conns: 2, logins: 1, relays: 1 },
    ...{ loginsHour: 1, dropsHour: 1, ...more },
  });
  const all = () => ({
    aa: client({ since: 5, heardAt: 6 }),
    bb: client({ since: 5, server: 1 }),
    cc: client({ since: 5, server: 2 }),
  });
  let clients = all();
  servers.complete(clients);
  assert.deepEqual(clients.aa, all().aa);
  assert.equal(clients.bb.since, undefined);

  const more = {
    ping: { ms: 50, jitterMs: 2, lowMs: 41, resent: 0 },
  };
  // The other server's own table, its clock an hour ahead.
  const theirs = PlayerReportOf({
    bb: client({ bytesIn: 1000, conns: 4, loginsHour: 2, dropsHour: 3, ...more }),
  });
  servers.take(1, figures(now, { players: theirs(now + 3_600_000, { heard: 200, since: 9000 }) }));
  now += 1000;
  servers.take(1, figures(now)); // without players: the last ones stand
  clients = all();
  servers.complete(clients);
  assert.equal(clients.bb.heardAt, T - 200);
  assert.equal(clients.bb.since, T - 9000);
  assert.equal(clients.bb.bytesIn, 1000);
  assert.equal(clients.bb.conns, 4);
  assert.equal(clients.bb.loginsHour, 3);
  assert.equal(clients.bb.dropsHour, 4);
  assert.deepEqual(clients.bb.ping, more.ping);
  assert.equal(clients.cc.heardAt, undefined);

  now += FRESH_MS;
  clients = all();
  servers.complete(clients);
  assert.equal(clients.bb.heardAt, undefined);
});

/** A report of these players, last heard and online since so long before it's taken. */
function PlayerReportOf(players: Record<string, ClientStats>) {
  return (at: number, { heard, since }: { heard: number; since: number }) => {
    for (const c of Object.values(players))
      Object.assign(c, { heardAt: at - heard, since: at - since });
    return new PlayerReport(() => players).take(at);
  };
}

test("a report comes every 5 s, with rates since the one before", () => {
  const c = { bytesIn: 1000, bytesOut: 50, conns: 1, loginsHour: 1 } as ClientStats;
  const report = new PlayerReport(() => ({ aa: c }));
  assert.equal(report.take(T)!.aa!.inRate, 0);
  assert.equal(report.take(T + 4999), undefined);
  Object.assign(c, { bytesIn: 6000, bytesOut: 10 });
  const next = report.take(T + 5000)!.aa!;
  assert.deepEqual([next.inRate, next.outRate], [1000, 0]);
});

test("another server's minutes are in a file of its own, and a cold start knows it by that", async (t) => {
  const historyFile = join(dirOf(t), "history.jsonl");
  let now = T;
  const make = () => new Servers({ self: 0, names, historyFile, now: () => now });
  const first = make();
  const heard: number[] = [];
  first.subscribe((id) => heard.push(id));
  for (; now < T + 90_000; now += 1000) first.take(1, figures(now));
  first.take(1, figures(now - 5000)); // out of order
  assert.equal(heard.length, 90);
  await first.stop();
  first.take(1, figures(now + 1000));
  const lines = readFileSync(historyFile.replace(".jsonl", "-1.jsonl"), "utf8").trim().split("\n");
  assert.deepEqual(
    lines.map((l) => [JSON.parse(l).at, JSON.parse(l).ownHunters, JSON.parse(l).ping]),
    [
      [T, 2, 40],
      [T + 60_000, 2, 40],
    ],
  );
  writeFileSync(historyFile, "");
  writeFileSync(historyFile.replace(".jsonl", "-x.jsonl"), "");
  const second = make();
  assert.deepEqual(second.known(), [1]);
  assert.equal(second.history()[0]!.minutes.length, 2);
  assert.equal(second.view([peer(1)], own)[1]!.fresh, false);
  now += KNOWN_MS;
  assert.deepEqual(second.known(), []);
});

test("a peer first heard opens its history without blocking take, keeping samples meanwhile", async (t) => {
  const dir = dirOf(t);
  const historyFile = join(dir, "history.jsonl");
  const peerFile = join(dir, "history-1.jsonl");
  let now = T;
  const servers = new Servers({ self: 0, names, historyFile, now: () => now });
  const oldAt = T - 120_000;
  writeFileSync(peerFile, formatLine(sample(oldAt)));
  // First frame: history-1.jsonl was not there when Servers started, so take() opens it.
  servers.take(1, figures(now));
  assert.equal(servers.history().length, 1, "history() works while opening");
  assert.equal(servers.history()[0]!.id, 1);
  now += 60_000;
  servers.take(1, figures(now));
  await servers.stop();
  const lines = readFileSync(peerFile, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line).at as number);
  assert.deepEqual(
    lines.map((at) => at),
    [oldAt, T, T + 60_000],
  );
});

test("a handover goes on with the samples, and only the next process writes", async (t) => {
  const historyFile = join(dirOf(t), "history.jsonl");
  let now = Date.now();
  const options = { self: 0, names, historyFile, now: () => now };
  const old = new Servers(options);
  old.take(1, figures(now));
  await old.close();
  const next = new Servers({ ...options, resume: true });
  const state = structuredClone(old.handOver());
  next.takeOver(state);
  assert.equal(next.view([peer(1)], own)[1]!.fresh, true);
  assert.deepEqual(next.known(), [1]);
  now += 60_000;
  old.take(1, figures(now));
  next.take(1, figures(now));
  await next.close();
  assert.equal(old.history()[0]!.recent.length, 1);
  assert.equal(next.history()[0]!.recent.length, 2);
  assert.deepEqual(readdirSync(join(historyFile, "..")), ["history-1.jsonl"]);
  assert.equal(
    readFileSync(join(historyFile, "../history-1.jsonl"), "utf8").trim().split("\n").length,
    1,
  );
});

test("who was on another server is known while it's linked and says so, over a handover too", () => {
  let now = T;
  const make = () => new Servers({ self: 0, names, now: () => now });
  const own = () => ["aa"];
  const all = (from: Servers, p = peer(1)) =>
    [...from.playersOf([p], own)].map(([id, of]) => [id, of("d1"), of("d2")]);
  const mine = [0, ["aa"], ["aa"]];
  const servers = make();
  // Linked, and hasn't said: it can't be left out of all of them unseen.
  assert.deepEqual(all(servers), [mine, [1, undefined, undefined]]);
  servers.take(1, figures(now));
  assert.deepEqual(all(servers), [mine, [1, undefined, undefined]]);
  servers.take(1, figures(now, { seen: { day: "d1", macs: ["bb"] } }));
  for (const bad of [3, null, { day: 1, macs: [] }, { macs: [] }])
    servers.take(1, figures((now += 1000), { seen: bad }));
  servers.take(1, figures((now += 1000), { seen: { day: "d2", macs: [] } }));
  assert.deepEqual(all(servers), [mine, [1, ["bb"], []]]);
  // Its link is down: what it said stands a while, and then it can't be said.
  const down = peer(1, { connected: false, downMs: 5 });
  assert.deepEqual(all(servers, down), [mine, [1, ["bb"], []]]);
  now += DAY_OLD_MS;
  assert.deepEqual(all(servers, down), [mine, [1, undefined, undefined]]);
  assert.deepEqual(all(servers, { ...down, downMs: KNOWN_MS }), [mine]);
  now -= DAY_OLD_MS;

  const next = make();
  next.takeOver(structuredClone(servers.handOver()));
  assert.deepEqual(all(next), [mine, [1, ["bb"], []]]);
  // A day it no longer says.
  now = T + DAY_OLD_MS;
  next.take(1, figures(now));
  assert.deepEqual(all(next), [mine, [1, undefined, []]]);
  next.take(1, figures(now, { seen: { day: "d2", macs: ["cc"] } }));
  assert.deepEqual(all(next), [mine, [1, undefined, ["cc"]]]);
  // It can't say any more: too many.
  next.take(1, figures(now, { seen: { day: "d2", macs: null } }));
  assert.deepEqual(all(next), [mine, [1, undefined, undefined]]);
});

test("a server gone for good still tells who isn't new, while a day of it is kept", () => {
  const DAY = 86_400_000;
  let now = T;
  const servers = new Servers({ self: 0, names, now: () => now });
  const own = () => ({ macs: ["aa"], stayed: [] });
  const today = dayOf(T);
  servers.take(1, figures(now, { seen: { day: today, macs: ["bb"], stayed: ["bb"] } }));
  const said = (peers: PeerStats[], day = today) => servers.daysOf(peers, own).map((of) => of(day));
  const on = (day?: DayOn) => day && [day.macs, day.stayed];
  assert.deepEqual(said([peer(1)]).map(on), [
    [["aa"], []],
    [["bb"], ["bb"]],
  ]);
  // Back for a moment after a while away: what it said before still stands once it's gone.
  servers.take(1, figures((now += DAY_OLD_MS)));
  assert.equal(said([peer(1)])[1], undefined);
  now += 7 * DAY;
  const down = peer(1, { connected: false, downMs: KNOWN_MS - 1 });
  assert.equal(said([down])[1], undefined, "it may be back, with more to say");
  for (const peers of [[{ ...down, downMs: KNOWN_MS }], []]) {
    assert.deepEqual(on(said(peers)[1]), [["bb"], ["bb"]]);
    assert.deepEqual(said(peers, dayOf(T + DAY))[1], { macs: [] }, "nobody since");
    assert.equal(said(peers, dayOf(T - DAY))[1], undefined, "it never said");
  }
  now = T + 30 * DAY;
  assert.equal(said([]).length, 1);
});

test("a report of who was on: today every other time, and the days before it in turn", () => {
  const report = new SeenReport((day) =>
    day.endsWith("-14") ? undefined : { macs: [day], stayed: [] },
  );
  const days = Array.from({ length: 60 }, () => report.take(T));
  assert.deepEqual(days[0], { day: "2027-01-15", macs: ["2027-01-15"], stayed: [] });
  assert.ok(days.every((d, k) => k % 2 || d.day === "2027-01-15"));
  assert.deepEqual(days[1], { day: "2027-01-14", macs: null }, "it can't say");
  assert.deepEqual([days[3]!.day, days[57]!.day], ["2027-01-13", "2026-12-17"]);
  assert.equal(new Set(days.map((d) => d.day)).size, 30);
  // The next day, just begun, is next or the one after.
  const next = [report.take(T + 86_400_000), report.take(T + 86_400_000)];
  assert.ok(next.some((d) => d.day === "2027-01-16"));
});
