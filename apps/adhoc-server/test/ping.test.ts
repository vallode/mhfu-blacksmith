import assert from "node:assert/strict";
import { test } from "node:test";
import {
  averagePing,
  handlePing,
  parseSs,
  peerKey,
  publicPing,
  summarise,
  type HunterPeers,
  type PingParts,
  type TcpInfo,
} from "../src/ping.js";

/** `ss -tinH state established ...` as iproute2 6.15 prints it, two connections and one without details. */
const SS = [
  "0      0      [::ffff:10.0.0.1]:27312 [::ffff:203.0.113.5]:51234",
  "\t cubic wscale:6,7 rto:392 rtt:166.334/8.837 ato:40 mss:1448 pmtu:1500 rcvmss:1448 advmss:1448 cwnd:10 bytes_sent:3993 bytes_acked:3921 bytes_received:3806 segs_out:18 segs_in:21 data_segs_out:12 data_segs_in:11 send 696430bps lastsnd:8 lastrcv:8 lastack:8 pacing_rate 1392856bps delivery_rate 209688bps delivered:12 app_limited busy:1188ms retrans:0/3 unacked:1 rcv_space:14480 rcv_ssthresh:50176 minrtt:165.33 snd_wnd:131072 rcv_wnd:61952",
  "0      0      [2001:db8::1]:27313 [2001:db8::abcd]:40000",
  "\t cubic rto:204 rtt:3.5/1.25 mss:1428 segs_out:400",
  "0      0      [::ffff:10.0.0.1]:27313 [::ffff:203.0.113.5]:51240",
  "\t cubic wscale:6,7 mss:1448",
  "",
].join("\n");

test("peerKey: Node's and ss's spellings of a far end meet; IPv4 on a dual-stack socket as IPv4", () => {
  assert.equal(peerKey("::ffff:203.0.113.5", 51234), "203.0.113.5|51234");
  assert.equal(peerKey("[::ffff:203.0.113.5]", 51234), "203.0.113.5|51234");
  assert.equal(peerKey("203.0.113.5", 51234), "203.0.113.5|51234");
  assert.equal(peerKey("2001:DB8::ABCD", 40000), "2001:db8::abcd|40000");
  assert.equal(peerKey("[2001:db8::abcd]", 40000), "2001:db8::abcd|40000");
});

test("parseSs: each connection's round trip, its variation, lowest, segments and resends, by far end", () => {
  const info = parseSs(SS);
  assert.deepEqual(info.get("203.0.113.5|51234"), {
    rtt: 166.334,
    rttVar: 8.837,
    minRtt: 165.33,
    segsOut: 18,
    retrans: 3,
  });
  // No minrtt nor retrans: left out, and none sent again.
  assert.deepEqual(info.get("2001:db8::abcd|40000"), {
    rtt: 3.5,
    rttVar: 1.25,
    minRtt: undefined,
    segsOut: 400,
    retrans: 0,
  });
  // A connection with no rtt yet isn't listed.
  assert.equal(info.has("203.0.113.5|51240"), false);
  assert.equal(info.size, 2);
});

test("parseSs: nothing from empty output, a details line with no connection, or a line with no port", () => {
  assert.equal(parseSs("").size, 0);
  assert.equal(parseSs("\t rtt:1/1 segs_out:1\n").size, 0, "details first");
  assert.equal(parseSs("0 0 a b\n\t rtt:1/1\n").size, 0, "no port on the far end");
});

const tcp = (rtt: number, segsOut: number, extra: Partial<TcpInfo> = {}): TcpInfo => ({
  rtt,
  rttVar: rtt / 10,
  segsOut,
  retrans: 0,
  ...extra,
});

test("summarise: the busiest connection's round trip, the lowest of any, and the share sent again", () => {
  const info = new Map([
    [peerKey("1.2.3.4", 1), tcp(200, 10, { minRtt: 150, retrans: 1 })],
    [peerKey("1.2.3.4", 2), tcp(180, 90, { minRtt: 170, retrans: 1 })],
    [peerKey("9.9.9.9", 3), tcp(1, 1000)], // someone else's
  ]);
  const peers = [
    { address: "::ffff:1.2.3.4", port: 1 },
    { address: "1.2.3.4", port: 2 },
    { address: "1.2.3.4", port: 4 }, // not known to ss
  ];
  assert.deepEqual(summarise(peers, info), { ms: 180, jitterMs: 18, lowMs: 150, resent: 0.02 });
});

test("summarise: the lowest falls back on the round trip without minrtt; nothing sent, nothing resent", () => {
  const info = new Map([[peerKey("1.2.3.4", 1), tcp(123.456, 0)]]);
  assert.deepEqual(summarise([{ address: "1.2.3.4", port: 1 }], info), {
    ms: 123.5,
    jitterMs: 12.3,
    lowMs: 123.5,
    resent: 0,
  });
});

test("summarise: undefined when ss knows none of its connections", () => {
  assert.equal(summarise([{ address: "1.2.3.4", port: 1 }], new Map()), undefined);
  assert.equal(summarise([], new Map([[peerKey("1.2.3.4", 1), tcp(1, 1)]])), undefined);
});

const ALICE = "a1".repeat(16);
const BOB = "b2".repeat(16);

function parts(online: HunterPeers[], info = new Map<string, TcpInfo>()) {
  const calls = { online: 0, tcpInfo: 0, asked: [] as string[][] };
  const p: PingParts = {
    hunters: (discordId) =>
      discordId === "42"
        ? [
            { id: ALICE, saveName: "Alice" },
            { id: BOB, saveName: "Bob" },
          ]
        : [],
    online: (hunters) => {
      calls.online++;
      calls.asked.push([...hunters].sort());
      return online.filter((o) => hunters.has(o.hunter));
    },
    tcpInfo: async () => {
      calls.tcpInfo++;
      return info;
    },
    measureFar: async ({ server, mac }) =>
      server === 1 && mac === "a" ? { ms: 30, jitterMs: 2, lowMs: 3, resent: 0 } : undefined,
  };
  return { p, calls };
}

test("averagePing: each player once, by its lowest round trip; those ss doesn't know left out", () => {
  const info = new Map([
    [peerKey("1.2.3.4", 1), tcp(500, 10)],
    [peerKey("1.2.3.4", 2), tcp(100, 90, { minRtt: 60 })],
    [peerKey("5.6.7.8", 3), tcp(50, 1)],
  ]);
  const at = (address: string, ...ports: number[]) => ({
    peers: ports.map((port) => ({ address, port })),
  });
  assert.deepEqual(averagePing([at("1.2.3.4", 1, 2), at("5.6.7.8", 3), at("9.9.9.9", 4)], info), {
    ms: 55,
    players: 2,
  });
  assert.equal(averagePing([at("9.9.9.9", 4)], info), undefined);
  assert.equal(averagePing([], info), undefined);
});

test("handlePing: refuses a body that isn't a JSON object, and a bad discordId", async () => {
  const { p } = parts([]);
  for (const body of ["nope", "null", "3"])
    assert.deepEqual(await handlePing(p, body), { status: 400, json: { error: "not JSON" } });
  for (const discordId of [undefined, 42, "abc", "1".repeat(25)])
    assert.deepEqual(await handlePing(p, JSON.stringify({ discordId })), {
      status: 400,
      json: { error: "discordId" },
    });
});

test("handlePing: an account with no hunter is unlinked, and nothing is looked up", async () => {
  const { p, calls } = parts([]);
  assert.deepEqual(await handlePing(p, JSON.stringify({ discordId: "7" })), {
    status: 200,
    json: { linked: false, hunters: [] },
  });
  assert.deepEqual(calls, { online: 0, tcpInfo: 0, asked: [] });
});

test("handlePing: a linked account none of whose hunters is online doesn't run ss", async () => {
  const { p, calls } = parts([]);
  assert.deepEqual(await handlePing(p, JSON.stringify({ discordId: "42" })), {
    status: 200,
    json: { linked: true, hunters: [] },
  });
  assert.deepEqual(calls.asked, [[ALICE, BOB]]);
  assert.equal(calls.tcpInfo, 0);
});

test("handlePing: each online login with where it is and its figures, or none where ss doesn't know it", async () => {
  const info = new Map([[peerKey("1.2.3.4", 5), tcp(170, 50, { minRtt: 160 })]]);
  const { p, calls } = parts(
    [
      { hunter: ALICE, group: "MHP2Q003", peers: [{ address: "1.2.3.4", port: 5 }] },
      { hunter: BOB, group: "POKKE", peers: [{ address: "5.6.7.8", port: 9 }] },
      { hunter: BOB, group: "MHP2A005", peers: [] },
      { hunter: BOB, group: "MHP2A024", peers: [] }, // past the last training room
      { hunter: BOB, peers: [] }, // logged in, in no group
    ],
    info,
  );
  assert.deepEqual(await handlePing(p, JSON.stringify({ discordId: "42" })), {
    status: 200,
    json: {
      linked: true,
      hunters: [
        { name: "Alice", village: false, hall: 4, ms: 170, jitterMs: 17, lowMs: 160, resent: 0 },
        { name: "Bob", village: true },
        { name: "Bob", village: false, training: true },
        { name: "Bob", village: false },
        { name: "Bob", village: false },
      ],
    },
  });
  assert.equal(calls.tcpInfo, 1);
});

test("handlePing: a hunter who plays over another server has that server's figures, or none without its answer", async () => {
  const { p, calls } = parts([
    { hunter: ALICE, group: "POKKE", peers: [], far: { server: 1, mac: "a" } },
    { hunter: BOB, group: "POKKE", peers: [], far: { server: 2, mac: "b" } },
  ]);
  const { json } = await handlePing(p, JSON.stringify({ discordId: "42" }));
  assert.deepEqual(json, {
    linked: true,
    hunters: [
      { name: "Alice", village: true, ms: 30, jitterMs: 2, lowMs: 3, resent: 0 },
      { name: "Bob", village: true },
    ],
  });
  assert.equal(calls.tcpInfo, 0, "nobody here to measure");
});

test("the public average weighs each server by its players, and needs three of them", () => {
  assert.equal(publicPing([], 9), undefined);
  assert.equal(publicPing([{ ms: 20, players: 2 }], 9), undefined);
  assert.equal(publicPing([{ ms: 20, players: 3 }], 3), 20);
  assert.equal(publicPing([{ ms: 20, players: 3 }], 2), undefined, "one has left since");
  const two = [
    { ms: 20.4, players: 1 },
    { ms: 50, players: 2 },
  ];
  assert.equal(publicPing(two, 3), 40);
});
