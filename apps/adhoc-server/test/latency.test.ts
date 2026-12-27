import assert from "node:assert/strict";
import { test } from "node:test";
import { Latency, type LatencyLine, LatencySummary } from "../src/latency.js";
import type { TcpInfo } from "../src/ping.js";

const info = (more: Partial<TcpInfo> = {}): TcpInfo => ({
  ...{ rtt: 200, rttVar: 10, minRtt: 180, segsOut: 100, retrans: 5 },
  ...more,
});
const peers = [
  { address: "::ffff:1.2.3.4", port: 5 },
  { address: "1.2.3.4", port: 6 },
];
const a = { mac: "a", name: "A", peers };

test("a line a player: the busiest connection's round trip, and the segments since the last line", () => {
  const latency = new Latency();
  const first = new Map([
    ["1.2.3.4|5", info()],
    ["1.2.3.4|6", info({ rtt: 210, minRtt: 170, segsOut: 300, retrans: 1 })],
  ]);
  const base = { mac: "a", name: "A", ms: 210, jitterMs: 10, lowMs: 170 };
  assert.deepEqual(latency.sample(1, [a], first), [{ at: 1, ...base, sent: 400, again: 6 }]);
  const second = new Map([
    ["1.2.3.4|5", info({ segsOut: 110, retrans: 7 })],
    ["1.2.3.4|6", info({ rtt: 210, minRtt: 170, segsOut: 350, retrans: 1 })],
  ]);
  assert.deepEqual(latency.sample(2, [a], second), [{ at: 2, ...base, sent: 60, again: 2 }]);
});

test("a player the kernel doesn't know has no line, and one unknown connection isn't counted", () => {
  const latency = new Latency();
  assert.deepEqual(latency.sample(1, [a], new Map()), []);
  const [line] = latency.sample(1, [a], new Map([["1.2.3.4|5", info()]]));
  assert.equal(line!.sent, 100);
});

test("a new connection from the same far end is counted whole", () => {
  for (const next of [
    { segsOut: 40, retrans: 6 },
    { segsOut: 140, retrans: 2 },
  ]) {
    const latency = new Latency();
    latency.sample(1, [a], new Map([["1.2.3.4|5", info()]]));
    const [line] = latency.sample(2, [a], new Map([["1.2.3.4|5", info(next)]]));
    assert.deepEqual([line!.sent, line!.again], [next.segsOut, next.retrans]);
  }
});

test("the next process counts from the last one's sample", () => {
  const old = new Latency();
  old.sample(1, [a], new Map([["1.2.3.4|5", info()]]));
  const next = new Latency();
  next.takeOver(structuredClone(old.handOver()));
  const [line] = next.sample(2, [a], new Map([["1.2.3.4|5", info({ segsOut: 120 })]]));
  assert.deepEqual([line!.sent, line!.again], [20, 0]);
});

test("the summary: each player's median ping, lowest and resends; everyone's median counts each once", () => {
  const line = (mac: string, ms: number, more: Partial<LatencyLine> = {}): LatencyLine => ({
    ...{ at: 1, mac, name: mac.toUpperCase(), ms, jitterMs: 1, lowMs: ms - 5, sent: 50, again: 1 },
    ...more,
  });
  const summary = new LatencySummary();
  for (const ms of [300, 100, 200, 220, 240]) summary.add(line("a", ms));
  summary.add(line("b", 30, { sent: 0, again: 0 }));
  summary.add(line("c", 90, { name: "Old" }));
  summary.add(line("c", 80, { name: "New" }));
  const { medianMs, players } = summary.result();
  assert.equal(medianMs, 85);
  assert.deepEqual(players[0], {
    ...{
      mac: "a",
      name: "A",
      minutes: 5,
      medianMs: 215,
      confirmedMs: 220,
      lowMs: 95,
      resent: 0.02,
    },
  });
  assert.equal(players.find((p) => p.mac === "b")!.resent, 0);
  assert.equal(players.find((p) => p.mac === "c")!.name, "New");
  assert.deepEqual(new LatencySummary().result(), { medianMs: 0, players: [] });
});
