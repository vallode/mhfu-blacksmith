import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AWAY_MS,
  CTL_HALL_IDLE_MS,
  CTL_LOADING_IDLE_MS,
  CTL_QUEST_IDLE_MS,
  HALL_NEWS_PER_SECOND,
  Hub,
  LOADING_MS,
  PLACE_PORT,
  PLACE_SIZE,
  PLACES_GAP_MS,
  PLACES_MS,
  type Link,
} from "../src/hub.js";
import {
  hallIndex,
  nicknameName,
  partyEntries,
  partyRoom,
  PARTIES_PER_HALL,
  QUEST_NAME_BYTES,
  readHallPacket,
  readsRoster,
  countsEntries,
  rosterEntries,
  ROSTER_MAX,
  ROSTER_PER_HALL,
  SCAN_ROOM,
  type RosterParty,
} from "../src/hall.js";
import { EventQuests } from "../src/events.js";
import { QuestLog, REPORT, REPORT_SIZE, REPORT_VERSION, SILENT_MS } from "../src/quest-log.js";
import { identityPacket } from "../src/ghost.js";
import { PACT, PACT_SIZE, PACT_VERSION, Pacts } from "../src/pacts.js";
import { HEADER, packet } from "../src/link.js";
import { World, Clock } from "./linked.js";
import { coreOf } from "./core-of.js";
import { pactSocketOf } from "../src/hub/beacon.js";
import { REMEMBERED_MAX } from "../src/hub/constants.js";
import { questName } from "../src/labels.js";
import {
  BEACON,
  BEACON_BSSID,
  INIT_PDP,
  OPCODE_CONNECT,
  OPCODE_CONNECT_BSSID,
  OPCODE_DISCONNECT,
  OPCODE_LOGIN,
  OPCODE_PING,
  OPCODE_SCAN,
  OPCODE_SCAN_COMPLETE,
  gameKey,
  groupBssid,
  HUB_MAC,
} from "../src/protocol.js";

class FakeLink implements Link {
  ip?: string;
  got: Uint8Array[] = [];
  closedWith?: string;
  send(data: Uint8Array) {
    this.got.push(data);
  }
  close(reason: string) {
    this.closedWith = reason;
  }
  take(): Uint8Array {
    const all = Buffer.concat(this.got);
    this.got = [];
    return new Uint8Array(all);
  }
}

const mac = (n: number) => Uint8Array.of(0x02, 0, 0, 0, 0, n);
const BROADCAST = new Uint8Array(6).fill(0xff);
const utf16 = (text: string) => new Uint8Array(Buffer.from(text, "utf16le"));

function login(m: Uint8Array, name: string, product: string): Uint8Array {
  const out = new Uint8Array(144);
  out[0] = OPCODE_LOGIN;
  out.set(m, 1);
  out.set(new TextEncoder().encode(name), 7);
  out.set(new TextEncoder().encode(product), 135);
  return out;
}

function connect(group: string): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = OPCODE_CONNECT;
  out.set(new TextEncoder().encode(group), 1);
  return out;
}

function init(src: Uint8Array, port: number): Uint8Array {
  const out = new Uint8Array(24);
  const view = new DataView(out.buffer);
  view.setInt32(0, INIT_PDP, true);
  out.set(src, 4);
  view.setUint16(12, port, true);
  return out;
}

function pdp(dst: Uint8Array, dport: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(14 + payload.length);
  const view = new DataView(out.buffer);
  out.set(dst, 0);
  view.setUint16(8, dport, true);
  view.setUint32(10, payload.length, true);
  out.set(payload, 14);
  return out;
}

function player(
  hub: Hub,
  n: number,
  group: string,
  product = "WHST00002",
  nick = `P${n}`,
  ip?: string,
  port = 20000,
) {
  const ctl = new FakeLink();
  ctl.ip = ip;
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(n), nick, product));
  hub.data(ctl, connect(group));
  const po = new FakeLink();
  po.ip = ip;
  hub.open("po", po);
  hub.data(po, init(mac(n), port));
  return { ctl, po };
}

/** A hall packet's 24-byte header (as the game's), then the payload. */
function hallPacket(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(24 + body.length);
  out.set([0, 0, 0, 0, 0x01, 0x10, type, 0x02], 0);
  out[8] = body.length >> 8;
  out[9] = body.length & 0xff;
  out.set(BROADCAST, 14);
  out.set(body, 24);
  return out;
}

/** A card packet (0x64) with a hunter's name, as the EU disc sent it (74 bytes). */
function card(name: string): Uint8Array {
  const body = new Uint8Array(50);
  body[1] = 0x12;
  body.set(utf16(name), 2);
  return hallPacket(0x64, body);
}

/** A state packet (0x61, 186 bytes) ending with `state`. */
function state(value: number): Uint8Array {
  const body = new Uint8Array(162);
  body[161] = value;
  return hallPacket(0x61, body);
}

/** The scan entries in what a control link got: [name as text or hex, BSSID]. */
function scanEntries(bytes: Uint8Array): [Uint8Array, Uint8Array][] {
  const out: [Uint8Array, Uint8Array][] = [];
  for (let at = 0; at < bytes.length && bytes[at] === OPCODE_SCAN; at += 15)
    out.push([bytes.slice(at + 1, at + 9), bytes.slice(at + 9, at + 15)]);
  return out;
}

function scan(hub: Hub, product: string): Uint8Array {
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(99), "Scanner", product));
  hub.data(ctl, Uint8Array.of(OPCODE_SCAN));
  return ctl.take();
}

const text = (b: Uint8Array) => new TextDecoder().decode(b).replace(/\0+$/, "");

/** The hunters a scan's roster lists: "hall:name:state". */
function roster(bytes: Uint8Array): string[] {
  const halves = new Map<string, string[]>();
  for (const [name, bssid] of scanEntries(bytes)) {
    if (bssid[0] !== 0x06 || bssid[5] !== 0x57 || bssid[1] === 0xff || bssid[2]! >= 8) continue;
    const key = `${bssid[1]}:${bssid[2]}`;
    const parts = halves.get(key) ?? ["", "", ""];
    parts[bssid[3]!] = Buffer.from(name).toString("utf16le").replace(/\0+$/, "");
    parts[2] = String(bssid[4]);
    halves.set(key, parts);
  }
  return [...halves].map(([key, [a, b, s]]) => `${key.split(":")[0]}:${a}${b}:${s}`);
}

test("hall packets: a card's or a newcomer's name, and a state's last byte", () => {
  // The EU disc's card packet, as PPSSPP relayed it.
  const eu = Buffer.from(
    "0000000001106402003200040000ffffffffffff0000ffff001265006c006c00690073000000000000000000001c0a000000ffffffffffff0000001087450010b24500800b0000960000",
    "hex",
  );
  const news = readHallPacket(new Uint8Array(eu));
  assert.ok(news && "name" in news);
  assert.equal(Buffer.from(news.name).toString("utf16le").replace(/\0+$/, ""), "ellis");
  const hello = card("Bravo");
  hello[6] = 0x62;
  assert.deepEqual(readHallPacket(hello), { name: padded("Bravo") });
  assert.deepEqual(readHallPacket(state(5)), { state: 5, taker: "000000000000" });
  assert.deepEqual(readHallPacket(state(2)), { state: 2, taker: "000000000000" });
  // The six bytes before the state and the taker's flag: who took the quest (as the EU disc sends it).
  const taken = state(3);
  taken.set([0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0x01], taken.length - 8);
  assert.deepEqual(readHallPacket(taken), { state: 3, taker: "123456789abc" });
  taken[taken.length - 2] = 0;
  assert.deepEqual(readHallPacket(taken), { state: 3, taker: "123456789abc" }, "from a guest");
});

function padded(name: string): Uint8Array {
  const out = new Uint8Array(16);
  out.set(utf16(name));
  return out;
}

test("hall packets: anything else says nothing", () => {
  const good = card("Bravo");
  const not = (p: Uint8Array) => assert.equal(readHallPacket(p), undefined);
  not(new Uint8Array(10));
  not(Uint8Array.from(good, (b, k) => (k === 5 ? 0x11 : b))); // not the game's mark
  not(Uint8Array.from(good, (b, k) => (k === 9 ? b + 1 : b))); // its length is wrong
  not(Uint8Array.from(good, (b, k) => (k === 6 ? 0x60 : b))); // another type
  not(Uint8Array.from(good, (b, k) => (k === 25 ? 0x13 : b))); // no name there
  not(card("")); // an empty name
  not(state(5).subarray(0, 100)); // a state of another size
  // A name of eight characters is kept whole, and only that.
  const long = card("Abcdefghij");
  const news = readHallPacket(long);
  assert.ok(news && "name" in news);
  assert.equal(Buffer.from(news.name).toString("utf16le"), "Abcdefgh");
});

test("halls are MHP2Q000-MHP2Q023, and version 2 reads the roster", () => {
  assert.equal(hallIndex("MHP2Q000"), 0);
  assert.equal(hallIndex("MHP2Q023"), 23);
  assert.equal(hallIndex("MHP2Q024"), -1);
  assert.equal(hallIndex("POKKE"), -1);
  assert.equal(readsRoster("WHST00002"), true);
  assert.equal(readsRoster("WHST00003"), true);
  assert.equal(readsRoster("WHST00001"), false);
  assert.equal(readsRoster("ULES01213"), false);
  // Version 2 plays with version 1.
  assert.equal(gameKey("WHST00002"), gameKey("WHST00001"));
});

test("a nickname stands in for a name: ASCII, eight bytes at most, the rest '?'", () => {
  const nick = new Uint8Array(128);
  nick.set(new TextEncoder().encode("Ünicode Hunter"));
  // "Ü" is two UTF-8 bytes: two '?'.
  assert.equal(Buffer.from(nicknameName(nick)).toString("utf16le"), "??nicode");
  nick.fill(0);
  nick.set(new TextEncoder().encode("Ana"));
  assert.equal(Buffer.from(nicknameName(nick)).toString("utf16le"), "Ana\0\0\0\0\0");
});

test("roster entries: two a hunter, then the header, which says which halls are in use and how many are listed", () => {
  const hunter = { name: padded("Bravo"), state: 5 };
  const entries = rosterEntries([[], [hunter]]);
  assert.equal(entries.length, 3);
  assert.deepEqual([...entries[0]![1]], [0x06, 1, 0, 0, 5, 0x57]);
  assert.deepEqual([...entries[1]![1]], [0x06, 1, 0, 1, 5, 0x57]);
  assert.equal(Buffer.from(entries[0]![0]).toString("utf16le"), "Brav");
  assert.equal(Buffer.from(entries[1]![0]).toString("utf16le"), "o\0\0\0");
  assert.equal(text(entries[2]![0]), "WHSTHALL");
  assert.deepEqual([...entries[2]![1]], [0x06, 0xff, 0b10, 0, 0, 1]);
});

test("roster entries: capped by whole halls, every hall in use still in the header", () => {
  const hunter = { name: padded("Bravo"), state: 2 };
  const halls = Array.from({ length: 24 }, (_, h) =>
    Array.from({ length: h === 23 ? 1 : ROSTER_PER_HALL + 2 }, () => hunter),
  );
  // 5 hunters in hall 0, so 7 full halls (56) don't leave room for hall 8.
  halls[0] = halls[0]!.slice(0, 5);
  const entries = rosterEntries(halls);
  const listed = entries.slice(0, -1).map(([, b]) => b);
  const per = new Map<number, number>();
  for (const b of listed) if (b[3] === 0) per.set(b[1]!, (per.get(b[1]!) ?? 0) + 1);
  // Halls go in whole: none cut part way.
  for (const [hall, n] of per) assert.equal(n, hall === 0 ? 5 : hall === 23 ? 1 : ROSTER_PER_HALL);
  const total = [...per.values()].reduce((a, b) => a + b, 0);
  assert.ok(total <= ROSTER_MAX);
  assert.ok(per.has(23)); // a small hall after a skipped one still fits
  assert.ok(!per.has(8));
  const header = entries[entries.length - 1]![1];
  assert.deepEqual([...header], [0x06, 0xff, 0xff, 0xff, 0xff, total]);
  // How many are in each hall, named or not, 8 at most; not sent when all are named.
  const [[low, high], ...more] = countsEntries(halls) as [[Uint8Array, Uint8Array]];
  assert.deepEqual([...low], [0x85, ...Array<number>(7).fill(0x88)]);
  assert.deepEqual([...high], [0x06, 0xfe, 0x88, 0x88, 0x88, 0x18]);
  assert.equal(more.length, 0);
  assert.deepEqual(countsEntries(halls.slice(0, 8)), []);
  // Each BSSID once: PPSSPP keeps one group a BSSID.
  const bssids = new Set(entries.map(([, b]) => Buffer.from(b).toString("hex")));
  assert.equal(bssids.size, entries.length);
});

test("a version 2 disc in a hall is told of the beacon; version 1 and other halls' groups aren't", () => {
  const hub = new Hub({ flushMs: 0 });
  const beacons = (bytes: Uint8Array) => {
    let n = 0;
    for (let at = 0; at < bytes.length;) {
      if (bytes[at] === OPCODE_CONNECT) {
        if (bytes.subarray(at + 129, at + 135).every((b, k) => b === BEACON_BSSID[k])) n++;
        at += 139;
      } else if (bytes[at] === OPCODE_CONNECT_BSSID) at += 7;
      else throw new Error(`opcode ${bytes[at]}`);
    }
    return n;
  };
  assert.equal(beacons(player(hub, 1, "MHP2Q000").ctl.take()), 1);
  assert.equal(beacons(player(hub, 2, "MHP2Q000", "WHST00001").ctl.take()), 0);
  assert.equal(beacons(player(hub, 3, "MHP2Q024").ctl.take()), 0);
  assert.equal(beacons(player(hub, 4, "TRAINING").ctl.take()), 0);
});

test("the roster: names and states from hall packets, to the beacon or a peer", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1, "MHP2Q000");
  const b = player(hub, 2, "MHP2Q003", "WHST00001", "Nick");
  const c = player(hub, 3, "MHP2Q003");
  // Alone, A's packets go to the beacon, and nowhere else.
  hub.data(a.po, pdp(BEACON_BSSID, 20000, card("ellis")));
  hub.data(a.po, pdp(BEACON_BSSID, 20000, state(5)));
  // B, a version 1 disc, sends to its peer C: C gets it, and the roster reads it.
  hub.data(b.po, pdp(mac(3), 20000, state(3)));
  assert.equal(c.po.take().length, 14 + 186);
  assert.equal(a.po.take().length, 0);
  assert.deepEqual(roster(scan(hub, "WHST00002")), ["0:ellis:5", "3:Nick:3", "3:P3:0"]);
  // Leaving forgets the state, not the name.
  hub.data(a.ctl, Uint8Array.of(3)); // DISCONNECT
  hub.data(a.ctl, connect("MHP2Q001"));
  assert.deepEqual(roster(scan(hub, "WHST00002")), ["1:ellis:0", "3:Nick:3", "3:P3:0"]);
});

test("a version 2 scan lists every hall, the roster, and the beacon first", () => {
  const hub = new Hub({ flushMs: 0 });
  player(hub, 1, "MHP2Q005");
  player(hub, 2, "POKKE");
  const got = scan(hub, "WHST00002");
  const entries = scanEntries(got);
  assert.equal(got[got.length - 1], OPCODE_SCAN_COMPLETE);
  assert.equal(got.length, entries.length * 15 + 1);
  const names = entries.map(([n]) => text(n));
  // PPSSPP puts each in front, so the last sent is the first listed.
  assert.equal(names[names.length - 1], BEACON);
  assert.ok(names.includes("POKKE"));
  const halls = entries.filter(([n]) => /^MHP2Q0\d\d$/.test(text(n)));
  assert.equal(halls.length, 24);
  // An empty hall gets the BSSID its group would have; a hall that's there, its own.
  const key = (n: number) => `${gameKey("WHST00002")}/MHP2Q0${String(n).padStart(2, "0")}`;
  for (const [name, bssid] of halls) {
    const n = Number(text(name).slice(6));
    assert.deepEqual(bssid, groupBssid(key(n)));
  }
  // From the front of the list: the beacon, the header, the roster, the halls, the rest.
  assert.equal(names[names.length - 2], "WHSTHALL");
  assert.ok(names.indexOf("POKKE") < names.indexOf("MHP2Q000"));
  assert.ok(Math.max(...halls.map(([n]) => names.indexOf(text(n)))) < names.length - 4);
  assert.deepEqual(roster(got), ["5:P1:0"]);
});

test("a version 1 scan lists no empty halls: the groups there, the village, then the beacon", () => {
  const hub = new Hub({ flushMs: 0 });
  player(hub, 1, "MHP2Q005");
  const got = scan(hub, "WHST00001");
  assert.deepEqual(
    scanEntries(got).map(([n]) => text(n)),
    ["MHP2Q005", "POKKE", BEACON],
  );
});

/** Three hunters in a hall at 0, each saying its state and who took its quest (0: nobody). */
function party(states: [value: number, taker: number][]) {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const hunters = states.map((_, k) => player(hub, k + 1, "MHP2Q009"));
  const say = (k: number, value: number, taker: number) => {
    const p = state(value);
    if (taker) p.set(mac(taker), p.length - 8);
    hub.data(hunters[k]!.po, pdp(BEACON_BSSID, 20000, p));
  };
  states.forEach(([value, taker], k) => say(k, value, taker));
  /** On to `at`, everyone but the first pinging; then a sweep. */
  const to = (at: number) => {
    now = at;
    for (const { ctl } of hunters.slice(1)) hub.data(ctl, Uint8Array.of(OPCODE_PING));
    hub.sweep();
  };
  return { hub, hunters, say, to, lost: hunters[0]! };
}

test("sweep: a hunter gone silent as its party loads a quest is dropped soon, with its relay sockets, and the others told", () => {
  for (const value of [4, 5]) {
    const { hunters, to, lost } = party([
      [value, 2],
      [5, 2],
      [5, 2],
    ]);
    to(CTL_LOADING_IDLE_MS - 1);
    assert.equal(lost.ctl.closedWith, undefined);
    for (const { ctl } of hunters) ctl.take();
    to(CTL_LOADING_IDLE_MS);
    const why = "silent for 10 s as its party loads a quest";
    assert.equal(lost.ctl.closedWith, why);
    assert.equal(lost.po.closedWith, why);
    for (const { ctl } of hunters.slice(1)) assert.equal(ctl.take()[0], OPCODE_DISCONNECT);
  }
});

test("sweep: with nobody held up, one gone silent waits a minute in the hall and longer out on a quest", () => {
  const cases: Record<string, [limit: number, states: [number, number][]]> = {
    "in the hall": [CTL_HALL_IDLE_MS, [[2, 2], [5, 2], [5, 2]]], // prettier-ignore
    "alone on its quest": [CTL_QUEST_IDLE_MS, [[5, 1], [5, 2], [5, 2]]], // prettier-ignore
    "takers unknown": [CTL_QUEST_IDLE_MS, [[5, 0], [5, 0], [5, 0]]], // prettier-ignore
    "nobody out yet": [CTL_HALL_IDLE_MS, [[4, 2], [4, 2], [4, 2]]], // prettier-ignore
  };
  for (const [name, [limit, states]] of Object.entries(cases)) {
    const { to, lost } = party(states);
    to(limit - 1);
    assert.equal(lost.ctl.closedWith, undefined, name);
    to(limit);
    assert.equal(lost.ctl.closedWith, `silent for ${limit / 1000} s`, name);
  }
});

test("sweep: past the loading, a hunter gone silent on a quest has the quest's limit; and one whose relay still talks isn't dropped", () => {
  const states: [number, number][] = [[5, 2], [5, 2], [5, 2]]; // prettier-ignore
  const long = party(states);
  long.to(LOADING_MS - 5000);
  assert.equal(long.lost.ctl.closedWith, "silent for 55 s as its party loads a quest");

  const later = party(states);
  for (let at = 5000; at <= LOADING_MS; at += 5000) {
    later.to(at);
    later.hub.data(later.lost.ctl, Uint8Array.of(OPCODE_PING));
  }
  later.to(LOADING_MS + CTL_QUEST_IDLE_MS - 1);
  assert.equal(later.lost.ctl.closedWith, undefined);

  const talking = party(states);
  talking.to(5000);
  talking.say(0, 5, 2);
  talking.to(CTL_LOADING_IDLE_MS);
  assert.equal(talking.lost.ctl.closedWith, undefined);
  talking.to(5000 + CTL_LOADING_IDLE_MS);
  assert.match(talking.lost.ctl.closedWith!, /as its party loads/);
});

test("sweep: once a game of the party says where its hunter is in the quest, one gone silent has the quest's limit", () => {
  const states: [number, number][] = [[5, 2], [5, 2], [5, 2]]; // prettier-ignore
  const lostAfter = (send: (p: ReturnType<typeof party>, at: number) => void) => {
    const p = party(states);
    for (let at = 1000; at <= CTL_LOADING_IDLE_MS; at += 1000) {
      p.to(at);
      send(p, at);
    }
    p.to(CTL_LOADING_IDLE_MS + 1000);
    return p.lost.ctl.closedWith;
  };
  const place = (p: ReturnType<typeof party>, port = PLACE_PORT, size = PLACE_SIZE) =>
    p.hub.data(p.hunters[1]!.po, pdp(mac(3), port, new Uint8Array(size)));
  const loading = "silent for 10 s as its party loads a quest";
  // The last sweep before it is at 9 s: the quest has to be known by then.
  assert.equal(
    lostAfter((p) => place(p)),
    undefined,
  );
  assert.equal(
    lostAfter((p, at) => at < PLACES_MS && place(p)),
    loading,
    "only as the party left",
  );
  assert.equal(
    lostAfter((p, at) => (at === 1000 || at >= 8000) && place(p)),
    loading,
    "as the party left, some of them late",
  );
  assert.equal(
    lostAfter((p) => place(p, PLACE_PORT + 1)),
    loading,
    "another port",
  );
  assert.equal(
    lostAfter((p) => place(p, PLACE_PORT, PLACE_SIZE + 1)),
    loading,
    "another size",
  );

  // On a PPSSPP with a port offset, its ports are the game's and that.
  const shifted = (port: number) =>
    lostAfter((p, at) => {
      if (at === 1000)
        for (const own of [PLACE_PORT, 20100, 20109]) {
          const link = new FakeLink();
          p.hub.open("po", link);
          p.hub.data(link, init(mac(2), own + 10_000));
        }
      place(p, port);
    });
  assert.equal(shifted(PLACE_PORT + 10_000), undefined, "a port offset");
  assert.equal(shifted(PLACE_PORT), loading, "not the game's port with that offset");

  // Back in the hall, the party loads its next quest anew, one of them still at the gate.
  const again = party(states);
  for (let at = 0; at <= PLACES_MS; at += PLACES_GAP_MS) {
    again.to(at);
    place(again);
  }
  for (const k of [0, 1, 2]) again.say(k, 2, 2);
  again.say(0, 4, 2);
  for (const k of [1, 2]) again.say(k, 5, 2);
  again.to(PLACES_MS + CTL_LOADING_IDLE_MS);
  assert.match(again.lost.ctl.closedWith!, /as its party loads/);

  // And its places in that one count anew.
  const next = party(states);
  for (let at = 0; at <= PLACES_MS; at += PLACES_GAP_MS) {
    next.to(at);
    place(next);
  }
  for (const k of [0, 1, 2]) next.say(k, 2, 2);
  for (const k of [0, 1, 2]) next.say(k, 5, 2);
  for (let at = PLACES_MS + 1000; at <= 2 * PLACES_MS + 1000; at += PLACES_GAP_MS) {
    next.to(at);
    place(next);
  }
  next.to(PLACES_MS + CTL_LOADING_IDLE_MS);
  assert.equal(next.lost.ctl.closedWith, undefined);

  // One still out on the last quest its taker took says nothing of this one.
  const left = party(states);
  for (let at = 0; at <= PLACES_MS; at += PLACES_GAP_MS) {
    left.to(at);
    place(left);
  }
  for (const k of [0, 2]) {
    left.say(k, 2, 2);
    left.say(k, 5, 2);
  }
  left.to(PLACES_MS + CTL_LOADING_IDLE_MS);
  assert.match(left.lost.ctl.closedWith!, /as its party loads/);
});

test("a name is read without changing the packet, a Buffer as the sockets give", () => {
  const packet = Buffer.from(card("Bo"));
  packet.fill(0x41, 24 + 2 + 6, 24 + 2 + 16); // after the name's NUL
  const before = Buffer.from(packet);
  assert.deepEqual(readHallPacket(packet), { name: padded("Bo") });
  assert.deepEqual(packet, before);
});

test("a hall packet from another login's address on a shared MAC says nothing of this one", () => {
  const hub = new Hub({ flushMs: 0 });
  const at = (kind: "ctl" | "po", ip: string, first: Uint8Array) => {
    const link = new FakeLink();
    link.ip = ip;
    hub.open(kind, link);
    hub.data(link, first);
    return link;
  };
  at("ctl", "10.0.0.1", login(mac(1), "A", "WHST00002"));
  const a = at("po", "10.0.0.1", init(mac(1), 20000));
  const b = at("ctl", "10.0.0.2", login(mac(1), "B", "WHST00002"));
  hub.data(b, connect("MHP2Q003"));
  const own = at("po", "10.0.0.2", init(mac(1), 20001));
  hub.data(own, pdp(BROADCAST, 20000, card("Bravo")));
  hub.data(own, pdp(BROADCAST, 20000, state(2)));
  hub.data(a, pdp(BROADCAST, 20000, card("Alpha")));
  hub.data(a, pdp(BROADCAST, 20000, state(5)));
  assert.deepEqual(roster(scan(hub, "WHST00002")), ["3:Bravo:2"]);
  // Nor does its ghost's flood use up what this one may say.
  for (let k = 0; k < 50; k++) hub.data(a, pdp(HUB_MAC, 20100, identityPacket(`P${k % 2}`)));
  hub.data(own, pdp(BROADCAST, 20000, state(5)));
  assert.deepEqual(roster(scan(hub, "WHST00002")), ["3:Bravo:5"]);
});

test("places from another login's address on a shared MAC don't say this one's quest has begun", () => {
  const lost = (from: string) => {
    let now = 0;
    const hub = new Hub({ flushMs: 0, now: () => now });
    const at = (kind: "ctl" | "po", ip: string, first: Uint8Array) => {
      const link = new FakeLink();
      link.ip = ip;
      hub.open(kind, link);
      hub.data(link, first);
      return link;
    };
    const out = state(5);
    out.set(mac(2), out.length - 8);
    const silent = player(hub, 2, "MHP2Q009");
    hub.data(silent.po, pdp(BEACON_BSSID, 20000, out));
    at("ctl", "10.0.0.1", login(mac(1), "A", "WHST00002"));
    const sockets: Record<string, FakeLink> = {
      "10.0.0.1": at("po", "10.0.0.1", init(mac(1), 20000)),
    };
    const b = at("ctl", "10.0.0.2", login(mac(1), "B", "WHST00002"));
    hub.data(b, connect("MHP2Q009"));
    sockets["10.0.0.2"] = at("po", "10.0.0.2", init(mac(1), 20001));
    hub.data(sockets["10.0.0.2"], pdp(BEACON_BSSID, 20000, out));
    for (now = 1000; now <= CTL_LOADING_IDLE_MS; now += 1000) {
      hub.data(b, Uint8Array.of(OPCODE_PING));
      hub.data(sockets[from]!, pdp(mac(2), PLACE_PORT, new Uint8Array(PLACE_SIZE)));
      hub.sweep();
    }
    return silent.ctl.closedWith;
  };
  assert.equal(lost("10.0.0.2"), undefined);
  assert.equal(lost("10.0.0.1"), "silent for 10 s as its party loads a quest");
});

test("stats has the hunter's name from a hall packet", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1, "MHP2Q003");
  hub.data(a.po, pdp(BROADCAST, 20000, card("Bravo")));
  assert.equal(hub.stats().clients["020000000001"]!.character, "Bravo");
});

/** The parties entries list: "hall: places, minutes, quest", and "(monster, stars, map, limit, poster)" if there are. */
function parties(entries: [Uint8Array, Uint8Array][]): string[] {
  const found = new Map<string, Uint8Array[]>();
  for (const [name, bssid] of entries) {
    if (bssid[0] !== 0x06 || bssid[1] === 0xff || (bssid[2]! & 0xf0) !== 0x10) continue;
    assert.equal(bssid[5], 0x57);
    const key = `${bssid[1]}:${bssid[2]}`;
    const parts = found.get(key) ?? Array.from({ length: bssid[4]! }, () => new Uint8Array(0));
    parts[bssid[3]!] = name;
    found.set(key, parts);
  }
  return [...found].map(([key, parts]) => {
    const bytes = Buffer.concat(parts);
    const last = bytes.length - 1 - [...bytes].reverse().findIndex((b) => b);
    const end = bytes.subarray(0, last).indexOf(0, 2);
    const facts = [1, 2, 3, 4, 5].map((k) => bytes[end + k] ?? 0).join(", ");
    const name = bytes.subarray(2, end < 0 ? undefined : end);
    const places = [...Array(8).keys()].filter((slot) => (bytes[0]! >> slot) & 1);
    return `${key.split(":")[0]}: ${places.join("+")}, ${bytes[1]}, ${text(name)}${end < 0 ? "" : ` (${facts})`}`;
  });
}

test("party entries: a party's places, minutes and quest over as many entries as it needs", () => {
  const one = (hunters: number[], minutes: number, quest: string) =>
    partyEntries([[], [{ hunters, minutes, quest }]], 5);
  const got = one([0, 3], 12, "Reckless Bulldrome Hunter");
  assert.equal(got.length, 4);
  assert.deepEqual([...got[1]![1]], [0x06, 1, 0x10, 1, 4, 0x57]);
  assert.deepEqual(parties(got), ["1: 0+3, 12, Reckless Bulldrome Hunter"]);
  // No name, more minutes than a byte, and a clock that went back.
  assert.deepEqual(parties(one([1], 300, "")), ["1: 1, 255, "]);
  assert.deepEqual(parties(one([1], -1, "")), ["1: 1, 0, "]);
  // The longest name, cut between two characters.
  assert.equal(one([1], 1, "x".repeat(60)).length, 5);
  assert.deepEqual(parties(one([1], 1, `${"x".repeat(QUEST_NAME_BYTES - 1)}é`)), [
    `1: 1, 1, ${"x".repeat(QUEST_NAME_BYTES - 1)}`,
  ]);
  // Only hunters the roster lists, and a party of none of them isn't there.
  assert.deepEqual(parties(one([7, 8], 1, "Q")), ["1: 7, 1, Q"]);
  assert.deepEqual(one([8], 1, "Q"), []);
});

test("party entries: what's known of the quest goes after its name, in as many entries at most", () => {
  const one = (quest: string, facts: Partial<RosterParty> = {}) =>
    partyEntries([[{ hunters: [0], minutes: 1, quest, ...facts }]], 5);
  const all = { monster: 37, stars: 5, map: 11, limit: 50, poster: 0 };
  assert.deepEqual(parties(one("Absolute Power", all)), [
    "0: 0, 1, Absolute Power (37, 5, 11, 50, 1)",
  ]);
  assert.deepEqual(parties(one("Gathering", { map: 11, limit: 50 })), [
    "0: 0, 1, Gathering (0, 0, 11, 50, 0)",
  ]);
  assert.deepEqual(parties(one("Gathering", { stars: 2 })), ["0: 0, 1, Gathering (0, 2, 0, 0, 0)"]);
  assert.deepEqual(parties(one("Absolute Power")), ["0: 0, 1, Absolute Power"]);
  assert.deepEqual(parties(one("Absolute Power", { monster: 0 })), ["0: 0, 1, Absolute Power"]);
  assert.deepEqual(parties(one("", { poster: 0 })), ["0: 0, 1,  (0, 0, 0, 0, 1)"], "no name");
  // One who isn't out with them, or on the roster.
  for (const poster of [1, 8])
    assert.deepEqual(parties(one("Quest", { poster })), ["0: 0, 1, Quest"]);
  // The most a disc takes is five entries: past 32 bytes of name, the last of it stays out.
  const name = (bytes: number) => "x".repeat(bytes);
  for (const [bytes, facts] of [
    [32, "37, 5, 11, 50, 1"],
    [33, "37, 5, 11, 50, 0"],
    [QUEST_NAME_BYTES, "37, 5, 0, 0, 0"],
  ] as const) {
    assert.equal(one(name(bytes), all).length, 5);
    assert.deepEqual(parties(one(name(bytes), all)), [`0: 0, 1, ${name(bytes)} (${facts})`]);
  }
  // With nothing else known, there's nothing to send without them.
  assert.deepEqual(parties(one(name(35), { map: 11, limit: 50 })), [`0: 0, 1, ${name(35)}`]);
});

test("party entries: short of room, the parties' names go before what's known of any quest", () => {
  const known = { monster: 37, stars: 5, map: 11, limit: 50, poster: 0 };
  const party = { hunters: [0], minutes: 1, quest: "Reckless Bulldrome Hunter", ...known }; // 4, or 5
  const quest = "Reckless Bulldrome Hunter";
  const listed = (room: number) => {
    const got = partyEntries([[party, party]], room);
    assert.ok(got.length <= room);
    return parties(got).map((line) => line.slice(3));
  };
  assert.deepEqual(listed(10), Array(2).fill(`0, 1, ${quest} (37, 5, 11, 50, 1)`));
  assert.deepEqual(listed(9), [
    `0, 1, ${quest} (37, 5, 11, 50, 1)`,
    `0, 1, ${quest} (37, 5, 11, 50, 0)`,
  ]);
  assert.deepEqual(listed(4), [`0, 1, ${quest} (37, 5, 11, 50, 0)`]);
  assert.deepEqual(listed(3), []);
  // A name that fills its entries leaves no room for any of it.
  const full = { ...party, quest: "x".repeat(14) }; // 2 entries
  assert.deepEqual(parties(partyEntries([[full]], 2)), [`0: 0, 1, ${full.quest}`]);
});

test("party entries: whole parties, as many as there's room for", () => {
  const party = { hunters: [0], minutes: 1, quest: "x".repeat(20) }; // 3 entries
  const hall = Array.from({ length: PARTIES_PER_HALL + 1 }, () => party);
  assert.equal(partyEntries([hall], 100).length, 3 * PARTIES_PER_HALL);
  assert.equal(partyEntries([[party, party, { ...party, quest: "" }]], 5).length, 4);
  assert.equal(partyEntries([[party]], 2).length, 0);
  // Full halls: the roster, the halls and the beacon still leave the disc's buffer room for it all.
  const hunters = Array.from({ length: ROSTER_PER_HALL }, () => ({ name: padded("A"), state: 5 }));
  const roster = rosterEntries(Array.from({ length: 24 }, () => hunters));
  const more = partyEntries(
    Array.from({ length: 24 }, () => hall),
    partyRoom(roster.length, 0),
  );
  assert.ok(more.length);
  // ... and the beacon and the village.
  assert.ok(more.length + roster.length + 24 + 2 <= SCAN_ROOM);
});

/** A PACT for this quest, as a disc sends it to the beacon. */
function pact(quest: number): Uint8Array {
  const { out, view } = packet(PACT, PACT_SIZE);
  view.setUint16(HEADER, quest, true);
  out[HEADER + 3] = PACT_VERSION;
  return pdp(BEACON_BSSID, 20109, out);
}

/** A state packet, with who took the quest. */
function taken(value: number, taker: number): Uint8Array {
  const p = state(value);
  p.set(mac(taker), p.length - 8);
  return pdp(BEACON_BSSID, 20000, p);
}

test("a scan says which quest each party is out on, and for how long", () => {
  let now = 0;
  const events = new EventQuests([
    { id: 60100, version: 1, data: new Uint8Array(), source: "", name: "Ours" },
  ]);
  const hub = new Hub({ flushMs: 0, now: () => now, events });
  const [a, b, c, d] = [1, 2, 3, 4].map((n) => player(hub, n, "MHP2Q001"));
  const listed = () => parties(scanEntries(scan(hub, "WHST00002")));
  for (const p of [a, b]) hub.data(p!.po, taken(3, 1));
  assert.deepEqual(listed(), [], "taken, but still in the hall");
  hub.data(a!.po, taken(5, 1));
  now = 20_000;
  hub.data(b!.po, taken(5, 1));
  assert.deepEqual(listed(), ["1: 0+1, 0,  (0, 0, 0, 0, 1)"], "the quest not known yet");
  hub.data(b!.po, pact(2));
  // They're sent first, before the village: the end of the disc's list, which a full one loses.
  const names = scanEntries(scan(hub, "WHST00002")).map(([, bssid]) => bssid[2]! & 0xf0);
  assert.deepEqual([...names.slice(0, 5)], [0x10, 0x10, 0x10, 0x10, 0x10]);
  assert.equal(text(scanEntries(scan(hub, "WHST00002"))[5]![0]), "POKKE");
  now = 61_000;
  hub.data(c!.po, taken(5, 3));
  hub.data(c!.po, pact(60100));
  hub.data(d!.po, taken(5, 4));
  hub.data(d!.po, pact(60999)); // nobody's
  now = 125_000;
  assert.deepEqual(listed(), [
    "1: 0+1, 2, Reckless Bulldrome Hunter (68, 1, 21, 50, 1)",
    "1: 2, 1, Ours (0, 0, 0, 0, 3)",
    "1: 3, 1,  (0, 0, 0, 0, 4)",
  ]);
  // Back in the hall, then out on another: the last quest is forgotten.
  for (const p of [a, b]) hub.data(p!.po, taken(2, 1));
  hub.data(a!.po, taken(5, 1));
  assert.deepEqual(listed()[2], "1: 0, 0,  (0, 0, 0, 0, 1)");
  // No version 1 disc is sent any.
  assert.deepEqual(parties(scanEntries(scan(hub, "WHST00001"))), []);
});

test("the scan's room for parties goes to those of hunters it lists, and leaves the other groups theirs", () => {
  const hub = new Hub({ flushMs: 0 });
  let n = 0;
  const fill = (hall: number, count: number) =>
    Array.from({ length: count }, () => player(hub, ++n, `MHP2Q0${String(hall).padStart(2, "0")}`));
  const out = (p: ReturnType<typeof player>, id: number) => {
    hub.data(p.po, taken(5, id));
    hub.data(p.po, pact(2)); // 5 entries
  };
  for (let hall = 0; hall < 7; hall++) fill(hall, 8);
  fill(7, 7);
  // 63 in all: these 4 don't fit the roster's 64, and the last one does.
  out(fill(8, 4)[0]!, 64);
  out(fill(9, 1)[0]!, 68);
  player(hub, ++n, "POKKE");
  const all = () => scanEntries(scan(hub, "WHST00002"));
  const isCounts = ([, b]: [Uint8Array, Uint8Array]) => b[0] === 0x06 && b[1] === 0xfe;
  // The halls' totals are one more, which a disc that reads them has the room for.
  const entries = () => all().filter((e) => !isCounts(e));
  assert.equal(all().filter(isCounts).length, 1);
  assert.ok(isCounts(all()[0]!), "sent first: the one an older disc loses");
  assert.deepEqual(parties(entries()), ["9: 0, 0, Reckless Bulldrome Hunter (68, 1, 21, 50, 1)"]);
  assert.ok(entries().length <= SCAN_ROOM);
  // Two Training School rooms take what the party had.
  for (const room of ["MHP2A000", "MHP2A001"]) player(hub, ++n, room);
  assert.deepEqual(parties(entries()), []);
  assert.ok(entries().length <= SCAN_ROOM);
  // Past the disc's room, the rooms go before the village: the first sent are at the list's end.
  const names = entries().map(([name]) => text(name));
  assert.ok(names.indexOf("POKKE") > names.indexOf("MHP2A001"));
});

test("no group's BSSID is one of the roster's, whatever its name", () => {
  for (let k = 0; k < 10_000; k++) assert.notEqual(groupBssid(`WHST/X${k}`)[0], 0x06);
});

test("a taker back early and out again with others is another party than the first ones still out", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const [x, b, c] = [1, 2, 3].map((n) => player(hub, n, "MHP2Q001"));
  for (const p of [x, b]) {
    hub.data(p!.po, taken(5, 1));
    hub.data(p!.po, pact(2));
    now += 5_000;
  }
  now = 10 * 60_000;
  hub.data(x!.po, taken(2, 1));
  for (const p of [x, c]) {
    hub.data(p!.po, taken(5, 1));
    hub.data(p!.po, pact(1));
  }
  now += 60_000;
  assert.deepEqual(parties(scanEntries(scan(hub, "WHST00002"))), [
    "1: 1, 10, Reckless Bulldrome Hunter (68, 1, 21, 50, 0)",
    `1: 0+2, 1, ${questName(1)} (77, 1, 11, 50, 1)`,
  ]);
});

/** Two hunters 2 minutes into a quest, and what's said of it. */
function hunting(product?: string, ip?: string) {
  let now = 0;
  const lines: string[] = [];
  const quests = new QuestLog({ log: (line) => lines.push(line), now: () => now });
  const forgot: string[] = [];
  const pacts = new Pacts();
  pacts.forget = (key) => void forgot.push(key);
  const hub = new Hub({ flushMs: 0, now: () => now, quests, pacts });
  const hunters = [1, 2].map((n) => player(hub, n, "MHP2Q001", product, undefined, ip));
  const stats = new Uint8Array(32 + 40 * 4);
  new DataView(stats.buffer).setUint32(0, 0x32545348, true);
  new DataView(stats.buffer).setUint16(4, 2, true);
  const says = (p: ReturnType<typeof player>) => hub.data(p.po, pdp(BEACON_BSSID, 20109, stats));
  for (const p of hunters) {
    hub.data(p.po, taken(5, 1));
    hub.data(p.po, pact(2));
    says(p);
  }
  const tick = (ms: number) => {
    now += ms;
    // The other plays on.
    hub.data(hunters[1]!.ctl, Uint8Array.of(OPCODE_PING));
    says(hunters[1]!);
    hub.sweep();
    quests.sweep();
  };
  tick(LOADING_MS);
  hunters.forEach(says);
  hub.data(hunters[0]!.ctl, Uint8Array.of(OPCODE_PING));
  tick(LOADING_MS);
  return {
    ...{ hub, tick, says, forgot },
    lost: hunters[0]!,
    other: hunters[1]!,
    out: () =>
      hub
        .shownHalls()
        .get(1)
        ?.out.map((o) => [o.hunters, o.minutes, o.quest]),
    said: () => lines.splice(0).map((line) => line.slice(line.indexOf('"P') + 5).split(":")[0]!),
  };
}

test("a hunter lost in the middle of a quest is on it still once back in the hall", () => {
  const ways: Record<string, (hub: Hub, p: ReturnType<typeof player>) => void> = {
    "their connection closed": (hub, p) => hub.closed(p.ctl),
    "their disc left the group to join it again": (hub, p) =>
      hub.data(p.ctl, Uint8Array.of(OPCODE_DISCONNECT)),
  };
  for (const [name, way] of Object.entries(ways)) {
    const h = hunting();
    const was = h.out();
    assert.deepEqual(was, [[2, 2, questName(2)]]);
    h.said();
    way(h.hub, h.lost);
    assert.deepEqual(h.out(), [[1, 2, questName(2)]], name);
    const says = name.includes("closed") ? "lost their connection" : "left the hall's group";
    assert.deepEqual(h.said(), [says], name);
    h.tick(CTL_QUEST_IDLE_MS + 30_000);
    assert.deepEqual(h.said().filter((line) => line.startsWith("done")).length, 0, name);
    const back = name.includes("closed") ? player(h.hub, 1, "MHP2Q001") : h.lost;
    if (back === h.lost) h.hub.data(back.ctl, connect("MHP2Q001"));
    assert.deepEqual(h.out(), [[1, 4, questName(2)]], "or it may be home");
    h.hub.data(back.po, taken(5, 1));
    assert.deepEqual(h.out(), [[2, 4, questName(2)]], name);
    h.says(back);
    assert.deepEqual(h.said(), ["back after 2"], name);
  }
});

test("a hunter back before their last login is known to be dead is on their quest too", () => {
  // Silent for a minute, its last login goes as the new one comes; heard from just now, it stays.
  for (const silent of [true, false]) {
    const h = hunting();
    if (!silent) h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
    const back = player(h.hub, 1, "MHP2Q001");
    assert.equal(h.lost.ctl.closedWith !== undefined, silent);
    h.hub.data(back.po, taken(5, 1));
    assert.deepEqual(h.out(), [[2, 2, questName(2)]], "once");
    h.hub.closed(h.lost.ctl);
    assert.deepEqual(h.out(), [[2, 2, questName(2)]]);
    h.says(back);
    h.tick(1000);
    assert.ok(!h.said().some((line) => line.startsWith("done")));
  }
});

test("a lost hunter's quest is over when they don't come back in time, or go elsewhere", () => {
  const late = hunting();
  late.said();
  late.hub.closed(late.lost.ctl);
  late.tick(AWAY_MS - 1);
  assert.ok(!late.said().some((line) => line.startsWith("done")));
  late.tick(1);
  assert.equal(late.said().filter((line) => line.startsWith("done")).length, 1);
  player(late.hub, 1, "MHP2Q001");
  assert.equal(late.out()![0]![0], 1, "in the hall, on no quest");

  const gone = hunting();
  gone.said();
  gone.hub.closed(gone.lost.ctl);
  gone.said();
  player(gone.hub, 1, "POKKE");
  assert.match(gone.said()[0]!, /^done/);
  player(gone.hub, 1, "MHP2Q001");
  assert.equal(gone.out()![0]![0], 1);
});

test("a lost hunter back in the hall whose disc says nothing of the quest is on it no more", () => {
  const h = hunting();
  h.said();
  h.hub.closed(h.lost.ctl);
  const back = player(h.hub, 1, "MHP2Q001");
  for (let ms = 0; ms < SILENT_MS - 1000; ms += 1000) {
    h.hub.data(back.ctl, Uint8Array.of(OPCODE_PING));
    h.tick(1000);
  }
  assert.deepEqual(h.said(), ["lost their connection"]);
  h.hub.data(back.ctl, Uint8Array.of(OPCODE_PING));
  h.tick(1000);
  assert.match(h.said()[0]!, /^done/);
});

test("one whose disc leaves the group twice before it says a thing is on its quest still", () => {
  const h = hunting();
  const report = packet(REPORT, REPORT_SIZE).out;
  report.set([REPORT_VERSION], HEADER + 2);
  report.set([7], HEADER + 14);
  h.hub.data(h.lost.po, pdp(BEACON_BSSID, 20109, report));
  const weapon = () => h.hub.stats().clients["020000000001"]!.weapon?.kind;
  assert.equal(weapon(), 7);
  for (let k = 0; k < 2; k++) {
    h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_DISCONNECT));
    h.hub.data(h.lost.ctl, connect("MHP2Q001"));
  }
  assert.equal(weapon(), undefined);
  h.hub.data(h.lost.po, taken(5, 1));
  assert.deepEqual(h.out(), [[2, 2, questName(2)]]);
  assert.equal(weapon(), 7);
});

test("one who left their quest is done with it as their disc says it's in the hall", () => {
  const h = hunting();
  h.said();
  h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  h.hub.data(h.lost.ctl, connect("MHP2Q001"));
  assert.deepEqual(h.said(), ["left the hall's group"]);
  h.hub.data(h.lost.po, taken(1, 1));
  assert.match(h.said()[0]!, /^done/);
});

test("one whose quest is over is done with it though their first word is from the gate", () => {
  for (const cut of [false, true]) {
    const h = hunting();
    h.said();
    if (cut) h.hub.closed(h.lost.ctl);
    else h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_DISCONNECT));
    const back = cut ? player(h.hub, 1, "MHP2Q001") : h.lost;
    if (!cut) h.hub.data(back.ctl, connect("MHP2Q001"));
    assert.equal(h.said().length, 1);
    h.hub.data(back.po, taken(4, 1));
    assert.match(h.said()[0]!, /^done/);
    h.hub.closed(h.other.ctl);
    h.hub.data(back.po, taken(5, 1));
    assert.deepEqual(h.out(), [[1, 0, undefined]], "out on another");
  }
});

test("one with two logins is answered at the newer, not at the closed relay of the last", () => {
  const h = hunting();
  h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
  const back = player(h.hub, 1, "MHP2Q001");
  h.hub.data(back.po, pact(2));
  assert.equal(h.lost.ctl.closedWith, undefined);
  const core = coreOf(h.hub);
  const socket = pactSocketOf(
    core.groups.groups.get(core.sessions.users.get("020000000001")!.group!.key)!,
    "020000000001",
  );
  assert.equal(socket?.conn.closed, false);
});

test("the quest one is out on next isn't said to be done as the last, never known, is over", () => {
  const h = hunting();
  coreOf(h.hub).sessions.users.get("020000000001")!.quest = undefined;
  h.said();
  h.hub.closed(h.lost.ctl);
  const back = player(h.hub, 1, "MHP2Q001");
  const stats = new Uint8Array(32 + 40 * 4);
  new DataView(stats.buffer).setUint32(0, 0x32545348, true);
  new DataView(stats.buffer).setUint16(4, 3, true);
  h.hub.data(back.po, pdp(BEACON_BSSID, 20109, stats));
  h.hub.data(back.po, taken(5, 9));
  assert.equal(h.said().filter((line) => line.startsWith("done")).length, 1);
});

test("one with a lost hunter's MAC and nickname elsewhere doesn't end their quest", () => {
  for (const same of [true, false]) {
    const h = hunting(undefined, "10.0.0.1");
    h.hub.closed(h.lost.ctl);
    h.said();
    player(h.hub, 1, "MHP2Q003", "WHST00002", "P1", same ? "10.0.0.1" : "10.0.0.2", 20001);
    assert.equal(h.said().filter((line) => line.startsWith("done")).length, Number(same));
    const back = player(h.hub, 1, "MHP2Q001", "WHST00002", "P1", "10.0.0.1");
    h.hub.data(back.po, taken(5, 1));
    const { quest } = coreOf(h.hub).sessions.users.get("020000000001")!;
    assert.equal(quest?.id, same ? undefined : 2);
  }
});

test("one out on another quest stays on it as their last login goes", () => {
  const h = hunting();
  h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
  const back = player(h.hub, 1, "MHP2Q001");
  h.hub.data(back.po, taken(1, 1));
  h.hub.data(back.po, pact(3));
  h.hub.data(back.po, taken(5, 1));
  h.hub.closed(h.lost.ctl);
  h.hub.closed(h.other.ctl);
  assert.deepEqual(
    h.out()!.map(([, , quest]) => quest),
    [questName(3)],
  );
});

test("a quest the server never heard of is known once its hunter is back and says it", () => {
  const h = hunting();
  const users = coreOf(h.hub).sessions.users;
  users.get("020000000001")!.quest = undefined;
  h.hub.closed(h.lost.ctl);
  const back = player(h.hub, 1, "MHP2Q001");
  h.hub.data(back.po, pact(2));
  h.hub.data(back.po, taken(5, 1));
  assert.equal(users.get("020000000001")!.quest?.id, 2);
});

test("one whose disc left the group and is out on another quest isn't put back on the last", () => {
  const left = () => {
    const h = hunting();
    h.said();
    h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_DISCONNECT));
    h.hub.data(h.lost.ctl, connect("MHP2Q001"));
    return h;
  };
  // Another hunter's, or the same one's with its PACT heard first.
  const other = left();
  other.hub.data(other.lost.po, taken(5, 9));
  assert.deepEqual(other.out(), [
    [1, 2, questName(2)],
    [1, 0, undefined],
  ]);
  assert.match(other.said().at(-1)!, /^done/);
  const again = left();
  again.hub.data(again.lost.po, pact(3));
  again.hub.data(again.lost.po, taken(5, 1));
  assert.equal(coreOf(again.hub).sessions.users.get("020000000001")?.quest?.id, 3);
  assert.deepEqual(again.out(), [
    [1, 2, questName(2)],
    [1, 0, questName(3)],
  ]);
  assert.match(again.said().at(-1)!, /^done/);
});

test("one a linked server missed going out on another quest isn't put back on the last there", () => {
  for (const same of [true, false]) {
    const clock = new Clock();
    const world = new World(2, clock);
    const ctl = world.open("ctl", 0);
    world.data(ctl, login(mac(1), "P1", "WHST00002"));
    world.data(ctl, connect("MHP2Q001"));
    const po = world.open("po", 0);
    world.data(po, init(mac(1), 20000));
    world.data(po, taken(5, 1));
    world.data(po, pact(2));
    clock.now += 180_000;
    world.part(0, 1);
    clock.now += 60_000;
    if (!same) {
      world.data(po, taken(1, 1));
      world.data(po, taken(5, 1));
    }
    clock.now += 60_000;
    world.join(0, 1);
    assert.match(listedOn(world, 0)[0]!, same ? /5/ : /1/);
    assert.deepEqual(listedOn(world, 1), listedOn(world, 0), String(same));
  }
});

test("those kept who may be back are only so many, and one let go is done with their quest", () => {
  const h = hunting();
  h.said();
  h.hub.closed(h.lost.ctl);
  h.said();
  const { away } = coreOf(h.hub).groups;
  const [was] = away.values();
  for (let n = 0; n < REMEMBERED_MAX; n++) away.set(`other ${n}`, { ...was!, mac: `${n}` });
  h.tick(LOADING_MS);
  h.hub.closed(h.other.ctl);
  assert.equal(away.size, REMEMBERED_MAX);
  assert.ok(h.said().some((line) => line.startsWith("done")));
});

test("a hunter with two logins is one of their party, till the last is known to be dead", () => {
  const h = hunting();
  h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
  const back = player(h.hub, 1, "MHP2Q001");
  h.hub.data(back.po, taken(5, 1));
  assert.equal(h.lost.ctl.closedWith, undefined);
  assert.deepEqual(h.out(), [[2, 2, questName(2)]]);
});

test("one back in the hall doesn't end the quest of another player on their MAC", () => {
  const h = hunting(undefined, "10.0.0.1");
  h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
  const other = player(h.hub, 1, "MHP2Q001", "WHST00002", "Somebody", "10.0.0.2", 20001);
  h.hub.data(other.po, taken(5, 3));
  h.says(other);
  h.said();
  const hunters = () => h.out()!.map(([hunters]) => hunters);
  assert.deepEqual(hunters(), [2, 1]);
  h.hub.data(h.lost.po, taken(1, 1));
  assert.deepEqual(hunters(), [1, 1], "the first is in the hall");
  assert.ok(!h.said().some((line) => line.startsWith("done")));
});

test("one back after too long isn't taken for one who just left with the party", () => {
  const h = hunting();
  h.hub.closed(h.lost.ctl);
  h.tick(AWAY_MS);
  const was = h.out();
  const back = player(h.hub, 1, "MHP2Q001");
  h.hub.data(back.po, taken(5, 1));
  assert.deepEqual(h.out(), [[2, ...was![0]!.slice(1)]], "one party, out as long");
  // Silent for longer than one may be as its party loads.
  for (let ms = 0; ms < CTL_LOADING_IDLE_MS + 5000; ms += 1000) h.tick(1000);
  assert.equal(back.ctl.closedWith, undefined);
});

test("one lost whose newer login is home already is done with their quest", () => {
  for (const home of [true, false]) {
    const h = hunting();
    h.said();
    h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
    const newer = player(h.hub, 1, home ? "MHP2Q001" : "POKKE");
    if (home) h.hub.data(newer.po, taken(1, 1));
    h.said();
    h.hub.closed(h.lost.ctl);
    assert.equal(h.said().filter((line) => line.startsWith("done")).length, 1);
  }
});

test("another player on a hunter's MAC isn't put on their quest", () => {
  for (const lost of [false, true]) {
    const h = hunting();
    if (lost) h.hub.closed(h.lost.ctl);
    else h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
    const was = h.out();
    const other = player(h.hub, 1, "MHP2Q001", "WHST00002", "Somebody");
    assert.deepEqual(h.out(), was);
    if (!lost) continue;
    h.hub.closed(other.ctl);
    h.hub.data(player(h.hub, 1, "MHP2Q001").po, taken(5, 1));
    assert.equal(h.out()![0]![0], 2, "it's kept for the one it's of");
  }
});

test("one whose last two logins both went, and the first is still there, stays on their quest", () => {
  const h = hunting();
  const ping = (p: ReturnType<typeof player>) => h.hub.data(p.ctl, Uint8Array.of(OPCODE_PING));
  ping(h.lost);
  const second = player(h.hub, 1, "MHP2Q001");
  h.hub.closed(second.ctl);
  ping(h.lost);
  const third = player(h.hub, 1, "MHP2Q001");
  h.hub.closed(h.lost.ctl);
  h.says(third);
  h.said();
  for (let ms = 0; ms <= AWAY_MS; ms += 10_000) {
    ping(third);
    h.says(third);
    h.tick(10_000);
  }
  assert.ok(!h.said().some((line) => line.startsWith("done")));
});

test("a linked server that didn't see a hunter go is told they're back on their quest", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const enter = () => {
    const ctl = world.open("ctl", 0);
    world.data(ctl, login(mac(1), "P1", "WHST00002"));
    world.data(ctl, connect("MHP2Q001"));
    const po = world.open("po", 0);
    world.data(po, init(mac(1), 20000));
    return { ctl, po };
  };
  const { ctl, po } = enter();
  world.data(po, taken(5, 1));
  world.data(po, pact(2));
  clock.now += 180_000;
  const was = listedOn(world, 0);
  assert.equal(was.length, 1);
  world.part(0, 1);
  world.closed(ctl);
  world.join(0, 1);
  assert.deepEqual(listedOn(world, 1), []);
  const back = enter();
  // The same as ever, so it's no news to its own server.
  world.data(back.po, taken(5, 1));
  assert.deepEqual(listedOn(world, 0), was);
  assert.deepEqual(listedOn(world, 1), was);
});

test("a linked server that didn't see a hunter's disc leave the group is told of their quest again", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const ctl = world.open("ctl", 0);
  world.data(ctl, login(mac(1), "P1", "WHST00002"));
  world.data(ctl, connect("MHP2Q001"));
  const po = world.open("po", 0);
  world.data(po, init(mac(1), 20000));
  world.data(po, taken(5, 1));
  world.data(po, pact(2));
  clock.now += 180_000;
  const was = listedOn(world, 0);
  world.part(0, 1);
  world.data(ctl, Uint8Array.of(OPCODE_DISCONNECT));
  world.join(0, 1);
  world.data(ctl, connect("MHP2Q001"));
  world.data(po, taken(5, 1));
  assert.deepEqual(listedOn(world, 0), was);
  assert.deepEqual(listedOn(world, 1), was);
});

test("one whose server goes down is on their quest still on the one they come to", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const enter = (at: number) => {
    const ctl = world.open("ctl", at);
    world.data(ctl, login(mac(1), "P1", "WHST00002"));
    world.data(ctl, connect("MHP2Q001"));
    const po = world.open("po", at);
    world.data(po, init(mac(1), 20000));
    return po;
  };
  const po = enter(0);
  world.data(po, taken(5, 1));
  world.data(po, pact(2));
  clock.now += 180_000;
  const was = listedOn(world, 1);
  assert.equal(was.length, 1);
  world.part(0, 1);
  const back = enter(1);
  assert.deepEqual(listedOn(world, 1), [], "or it may be home");
  world.data(back, taken(5, 1));
  assert.deepEqual(listedOn(world, 1), was);
});

test("one cut off with their server isn't done with their quest in the log", () => {
  const clock = new Clock();
  const lines: string[] = [];
  const quests = new QuestLog({ log: (line) => lines.push(line), now: () => clock.now });
  const world = new World(2, clock, (server) => (server ? { quests } : {}));
  const ctl = world.open("ctl", 0);
  world.data(ctl, login(mac(1), "P1", "WHST00002"));
  world.data(ctl, connect("MHP2Q001"));
  const po = world.open("po", 0);
  world.data(po, init(mac(1), 20000));
  world.data(po, taken(5, 1));
  world.data(po, pact(2));
  const stats = new Uint8Array(32 + 40 * 4);
  new DataView(stats.buffer).setUint32(0, 0x32545348, true);
  new DataView(stats.buffer).setUint16(4, 2, true);
  clock.now += 180_000;
  quests.packet("020000000001", '020000000001 "P1"', "MHP2Q001", stats);
  world.part(0, 1);
  clock.now += SILENT_MS + 10_000;
  quests.sweep();
  world.join(0, 1);
  quests.packet("020000000001", '020000000001 "P1"', "MHP2Q001", stats);
  assert.equal(lines.length, 2, String(lines));
  assert.match(lines[0]!, /was cut off with their server$/);
  assert.match(lines[1]!, /back after 1:50$/);
});

test("an older disc's hunter back in the hall has no quest to be back on", () => {
  const h = hunting("WHST00001");
  h.said();
  h.hub.closed(h.lost.ctl);
  assert.match(h.said()[0]!, /^done/);
  player(h.hub, 1, "MHP2Q001", "WHST00001");
  assert.equal(h.out()![0]![0], 1);
});

test("one more with a hunter's MAC and name doesn't take their quest while they're there", () => {
  const h = hunting();
  h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
  const was = h.out();
  const other = player(h.hub, 1, "MHP2Q001");
  assert.deepEqual(h.out(), was);
  h.hub.data(other.po, taken(2, 1));
  h.hub.closed(h.lost.ctl);
  assert.equal(h.out()![0]![0], 1, "nor once they're gone, in the hall");
});

test("two players on one MAC are each kept on their own quest", () => {
  const h = hunting();
  h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
  // One in the village doesn't take the lost hunter's place.
  const other = player(h.hub, 1, "POKKE", "WHST00002", "Somebody");
  h.hub.closed(h.lost.ctl);
  const back = player(h.hub, 1, "MHP2Q001");
  h.hub.data(back.po, taken(5, 1));
  assert.equal(h.out()![0]![0], 2);
  // Both lost, one after the other.
  h.hub.data(other.ctl, connect("MHP2Q001"));
  h.hub.closed(other.po);
  const po = new FakeLink();
  h.hub.open("po", po);
  h.hub.data(po, init(mac(1), 20000));
  h.hub.closed(back.ctl);
  h.hub.closed(other.ctl);
  h.hub.data(player(h.hub, 1, "MHP2Q001").po, taken(5, 1));
  assert.equal(h.out()![0]![0], 2);
});

test("a hunter whose network goes quiet is said to be lost, not done", () => {
  const h = hunting();
  h.says(h.lost);
  h.tick(1500);
  h.hub.data(h.lost.ctl, Uint8Array.of(OPCODE_PING));
  h.said();
  for (let ms = 0; ms < CTL_QUEST_IDLE_MS + 5000; ms += 1000) h.tick(1000);
  assert.deepEqual(h.said(), ["lost their connection"]);
});

test("a hunter lost on the way into a quest has none to come back to", () => {
  const { hub, lost } = party([[5, 2], [5, 2]]); // prettier-ignore
  hub.closed(lost.ctl);
  player(hub, 1, "MHP2Q009");
  assert.equal(hub.shownHalls().get(9)!.out[0]!.hunters, 1);
});

test("what's kept for a hall's hunts outlasts its hunters while one may be back", () => {
  const h = hunting();
  h.hub.closed(h.lost.ctl);
  h.hub.closed(h.other.ctl);
  assert.deepEqual(h.forgot, []);
  h.tick(AWAY_MS);
  assert.deepEqual(h.forgot, [`${gameKey("WHST00002")}/MHP2Q001`]);
});

test("the public halls say each party's quest and the rank of the last one, and no names", () => {
  let now = 0;
  const events = new EventQuests([
    { id: 60100, version: 1, data: new Uint8Array(), source: "", name: "Ours" },
  ]);
  const hub = new Hub({ flushMs: 0, now: () => now, events });
  const [a, b, c] = [1, 2, 3].map((n) => player(hub, n, "MHP2Q001"));
  player(hub, 4, "POKKE");
  const hall = () => hub.shownHalls().get(1);
  assert.deepEqual([...hub.shownHalls()], [[1, { out: [] }]]);
  const go = (p: typeof a, taker: number, quest: number) => {
    hub.data(p!.po, taken(5, taker));
    hub.data(p!.po, pact(quest));
  };
  go(a, 1, 3101); // G rank
  go(b, 1, 3101);
  go(c, 3, 60100);
  now = 125_000;
  const [party, ours] = hall()!.out;
  assert.deepEqual(party, {
    ...{ hunters: 2, minutes: 2, quest: questName(3101), monster: party!.monster },
    ...{ stars: 2, rank: 3, limit: 50 },
  });
  assert.equal(ours!.quest, "Ours");
  assert.deepEqual([ours!.monster, ours!.rank, ours!.stars], [undefined, undefined, undefined]);
  // Back from it, its rank stays until they leave the hall; the latest back counts.
  for (const p of [a, b]) hub.data(p!.po, taken(2, 1));
  assert.equal(hall()!.out.length, 1);
  assert.equal(hall()!.lastRank, 3);
  now += 1000;
  go(b, 2, 2201);
  now += 1000;
  hub.data(b!.po, taken(2, 2));
  assert.equal(hall()!.lastRank, 2);
  hub.data(b!.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  assert.equal(hall()!.lastRank, 3);
  now += 1000;
  hub.data(c!.po, taken(2, 3)); // a quest of the server's own has none
  assert.equal(hall()!.lastRank, undefined);
});

test("the dashboard's players have the quest they're out on, or their party's", () => {
  let now = 0;
  const hub = new Hub({ flushMs: 0, now: () => now });
  const on = (n: number, group: string, ip: string) =>
    player(hub, n, group, "WHST00002", `P${n}`, ip);
  const [a, b, c] = [1, 2, 3].map((n) => on(n, "MHP2Q001", `10.0.0.${n}`));
  player(hub, 4, "POKKE");
  const quests = () => Object.values(hub.stats().clients).map((p) => p.quest);
  assert.deepEqual(quests(), [undefined, undefined, undefined, undefined]);
  hub.data(a!.po, taken(5, 1));
  hub.data(a!.po, pact(3101));
  hub.data(b!.po, taken(5, 1)); // their disc hasn't said which
  hub.data(c!.po, taken(5, 3)); // nor this one's, alone
  assert.deepEqual(quests(), [questName(3101), questName(3101), "", undefined]);
  // Its taker back early and out again with others: those aren't on the first quest.
  hub.data(c!.po, taken(2, 3));
  hub.data(b!.po, taken(2, 1));
  now += LOADING_MS;
  for (const p of [b, c]) hub.data(p!.po, taken(5, 1));
  assert.deepEqual(quests(), [questName(3101), "", "", undefined]);
  // A newer login on their MAC is in the village, the older one still heard.
  hub.data(a!.ctl, Uint8Array.of(0));
  hub.data(a!.po, taken(5, 1));
  on(1, "POKKE", "10.0.0.9");
  const { group, logins, quest } = hub.stats().clients["020000000001"]!;
  assert.deepEqual([group, logins, quest], ["POKKE", 2, undefined]);
});

test("a PACT outside a hall says nothing of its hunter's quest", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1, "POKKE");
  hub.data(a.po, pact(2));
  hub.data(a.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  hub.data(a.ctl, connect("MHP2Q001"));
  hub.data(a.po, taken(5, 1));
  assert.deepEqual(parties(scanEntries(scan(hub, "WHST00002"))), ["1: 0, 0,  (0, 0, 0, 0, 1)"]);
});

/** The parties a scan on this server lists. */
function listedOn(world: World, server: number): string[] {
  const scanner = world.open("ctl", server);
  world.data(scanner, login(mac(99), "Scanner", "WHST00002"));
  scanner.take();
  world.data(scanner, Uint8Array.of(OPCODE_SCAN));
  const got = parties(scanEntries(scanner.take()));
  world.closed(scanner);
  return got;
}

test("a linked server's parties are listed too, to one linked since as well", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const ctl = world.open("ctl", 1);
  world.data(ctl, login(mac(1), "P1", "WHST00002"));
  world.data(ctl, connect("MHP2Q001"));
  const po = world.open("po", 1);
  world.data(po, init(mac(1), 20000));
  world.data(po, taken(5, 1));
  world.data(po, pact(2));
  clock.now += 180_000;
  const listed = (server: number) => listedOn(world, server);
  const expected = ["1: 0, 3, Reckless Bulldrome Hunter (68, 1, 21, 50, 1)"];
  assert.deepEqual(listed(0), expected);
  assert.deepEqual(listed(1), expected);
  world.part(0, 1);
  world.join(0, 1);
  assert.deepEqual(listed(0), expected);
});

test("one of the home's own Event Quests is named on every server, as it was when the party left", () => {
  const events = new EventQuests();
  const own = (id: number, name: string) =>
    events.set([{ id, version: 1, data: new Uint8Array(), source: "", name }]);
  own(60100, "Ours");
  const world = new World(3, new Clock(), (server) => (server === 0 ? { events } : {}));
  /** A hunter on `server` out on 60100, in a hall of their own. */
  const out = (n: number, server: number) => {
    const ctl = world.open("ctl", server);
    world.data(ctl, login(mac(n), `P${n}`, "WHST00002"));
    world.data(ctl, connect(`MHP2Q00${n}`));
    const po = world.open("po", server);
    world.data(po, init(mac(n), 20000));
    world.data(po, taken(5, n));
    world.data(po, pact(60100));
  };
  const everywhere = (...expected: string[]) => {
    for (const server of [0, 1, 2])
      assert.deepEqual(listedOn(world, server).sort(), expected, `server ${server}`);
  };
  out(1, 1);
  out(2, 0);
  everywhere("1: 0, 0, Ours (0, 0, 0, 0, 1)", "2: 0, 0, Ours (0, 0, 0, 0, 1)");
  // Another quest in the folder since, a server's next release, and a link that was down.
  own(60101, "Newer");
  world.restart(1);
  world.part(1, 2);
  world.join(1, 2);
  everywhere("1: 0, 0, Ours (0, 0, 0, 0, 1)", "2: 0, 0, Ours (0, 0, 0, 0, 1)");
  // One linked to the home later has it named then.
  own(60100, "Again");
  world.part(0, 1);
  out(3, 1);
  assert.deepEqual(listedOn(world, 2).sort(), [
    "1: 0, 0, Ours (0, 0, 0, 0, 1)",
    "2: 0, 0, Ours (0, 0, 0, 0, 1)",
    "3: 0, 0,  (0, 0, 0, 0, 1)",
  ]);
  world.join(0, 1);
  everywhere(
    "1: 0, 0, Ours (0, 0, 0, 0, 1)",
    "2: 0, 0, Ours (0, 0, 0, 0, 1)",
    "3: 0, 0, Again (0, 0, 0, 0, 1)",
  );
});

test("a player who changes state or quest without end is told of to linked servers only so often", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const ctl = world.open("ctl", 0);
  world.data(ctl, login(mac(1), "P1", "WHST00002"));
  world.data(ctl, connect("MHP2Q001"));
  const po = world.open("po", 0);
  world.data(po, init(mac(1), 20000));
  world.held = true;
  for (let k = 0; k < 100; k++) {
    world.data(po, taken(k % 2 ? 5 : 2, 1));
    world.data(po, pact(1 + (k % 2)));
    // From the village too: a ghost's name, new each time.
    world.data(po, pdp(HUB_MAC, 20100, identityPacket(`P${k % 2}`)));
  }
  world.held = false;
  let frames = 0;
  while (world.carry()) frames++;
  assert.ok(frames <= HALL_NEWS_PER_SECOND, `${frames} frames`);
  // The next second's are taken again.
  clock.now += 1000;
  world.data(po, taken(5, 1));
  world.data(po, pact(2));
  assert.deepEqual(listedOn(world, 1), ["1: 0, 0, Reckless Bulldrome Hunter (68, 1, 21, 50, 1)"]);
});

test("one back on their quest is listed by their hunter's name still, and with their languages, on every server", () => {
  const enter = (world: World) => {
    const ctl = world.open("ctl", 0);
    world.data(ctl, login(mac(1), "user123", "WHST00002"));
    world.data(ctl, connect("MHP2Q001"));
    const po = world.open("po", 0);
    world.data(po, init(mac(1), 20000));
    return { ctl, po };
  };
  const listed = (world: World, server: number) => {
    const ctl = world.open("ctl", server);
    world.data(ctl, login(mac(99), "Scanner", "WHST00002"));
    ctl.take();
    world.data(ctl, Uint8Array.of(OPCODE_SCAN));
    const got = ctl.take();
    world.closed(ctl);
    return [...roster(got), ...spokenIn(scanEntries(got))];
  };
  // Their last login gone first, unseen by the other server, or only after the new one.
  for (const gone of ["first", "unseen", "after"]) {
    const clock = new Clock();
    const world = new World(2, clock);
    const { ctl, po } = enter(world);
    world.data(po, pdp(BEACON_BSSID, 20000, card("Bobby")));
    world.data(po, pdp(BEACON_BSSID, 20109, SPEAKS_JA));
    world.data(po, taken(5, 1));
    clock.now += 180_000;
    if (gone === "unseen") world.part(0, 1);
    if (gone === "after") world.data(ctl, Uint8Array.of(OPCODE_PING));
    else world.closed(ctl);
    if (gone === "unseen") world.join(0, 1);
    world.data(enter(world).po, taken(5, 1));
    if (gone === "after") world.closed(ctl);
    for (const server of [0, 1])
      assert.deepEqual(listed(world, server), ["1:Bobby:5", "1: 9"], `${gone}, ${server}`);
  }
});

test("one lost on a quest who's home by the time they're back has the languages their disc says, not the last", () => {
  const h = hunting();
  h.hub.data(h.lost.po, pdp(BEACON_BSSID, 20109, SPEAKS_JA));
  h.hub.closed(h.lost.ctl);
  const back = player(h.hub, 1, "MHP2Q001");
  h.hub.data(back.po, taken(1, 1));
  assert.deepEqual(spokenIn(scanEntries(scan(h.hub, "WHST00002"))), []);
});

/** Japanese ticked (languages.ts). */
const SPEAKS_JA = Uint8Array.of(...new TextEncoder().encode("LNG1"), 0, 1, 0, 0);
/** The halls' languages among a scan's entries: "hall: numbers". */
const spokenIn = (entries: [Uint8Array, Uint8Array][]) =>
  entries
    .filter(([, bssid]) => bssid[0] === 0x06 && bssid[2] === 0x20)
    .map(([name, bssid]) => `${bssid[1]}: ${name.filter(Boolean).join(" ")}`);

/** What a disc that gets its hunter back into a quest says on one (blob/hunt-rejoin.c). */
const ABLE = new Uint8Array(12);
ABLE.set(new TextEncoder().encode("HRJ0"));

/** The MACs of the peers a control link was told of, by their last byte; the beacon as 0. */
function peers(bytes: Uint8Array): number[] {
  const out: number[] = [];
  for (let at = 0; at < bytes.length;) {
    if (bytes[at] === OPCODE_CONNECT) {
      const m = bytes.subarray(at + 129, at + 135);
      out.push(m.every((b, k) => b === BEACON_BSSID[k]) ? 0 : m[5]!);
      at += 139;
    } else at += bytes[at] === OPCODE_CONNECT_BSSID ? 7 : bytes[at] === OPCODE_DISCONNECT ? 5 : 1e9;
  }
  return out;
}

/** The hunters listed in hall 1, by their state. */
const inHall1 = (hub: Hub) =>
  roster(scan(hub, "WHST00002"))
    .filter((r) => r.startsWith("1:"))
    .map((r) => Number(r.split(":")[2]));

test("a lost hunter's place in a full hall is held, listed too, until they're back or for AWAY_MS", () => {
  for (const back of [true, false]) {
    const h = hunting();
    h.hub.data(h.lost.po, pdp(BEACON_BSSID, 20109, ABLE));
    h.hub.data(h.lost.po, pdp(BEACON_BSSID, 20109, SPEAKS_JA));
    h.hub.closed(h.lost.ctl);
    assert.deepEqual(inHall1(h.hub), [5, 5]);
    assert.deepEqual(spokenIn(scanEntries(scan(h.hub, "WHST00002"))), ["1: 9"]);
    // There's room for two more: they're told of who's there alone, or they'd wait to hear from the lost one.
    assert.deepEqual(peers(player(h.hub, 3, "MHP2Q001").ctl.take()), [2, 0]);
    assert.deepEqual(peers(player(h.hub, 4, "MHP2Q001").ctl.take()), [2, 3, 0]);
    assert.equal(inHall1(h.hub).length, 4);
    // Four others, before the beacon that ends the list: the disc says the hall is full.
    const fifth = player(h.hub, 5, "MHP2Q001");
    assert.deepEqual(peers(fifth.ctl.take()), [2, 3, 4, 1, 0]);
    // The lost hunter comes in all the same, though the fifth hasn't left yet.
    if (back) {
      assert.deepEqual(peers(player(h.hub, 1, "MHP2Q001").ctl.take()), [2, 3, 4, 5, 0]);
      h.hub.closed(fifth.ctl);
      assert.equal(inHall1(h.hub).length, 4);
      continue;
    }
    h.hub.closed(fifth.ctl);
    h.tick(AWAY_MS - 1);
    // Only a hall's own; and the others' logins are long silent, so they're in it anew.
    assert.deepEqual(peers(player(h.hub, 6, "MHP2Q002").ctl.take()), [0]);
    assert.deepEqual(inHall1(h.hub), [5, 5]);
    h.tick(1);
    assert.deepEqual(inHall1(h.hub), [5]);
  }
});

test("a hall whose whole party was lost at once is held for them, though nobody is there", () => {
  const h = hunting();
  const more = [3, 4].map((n) => player(h.hub, n, "MHP2Q001"));
  for (const p of more) h.hub.data(p.po, taken(5, 1));
  const all = [h.lost, h.other, ...more];
  for (const p of all) h.hub.data(p.po, pdp(BEACON_BSSID, 20109, ABLE));
  for (const p of all.slice(0, 3)) h.hub.closed(p.ctl);
  assert.equal(inHall1(h.hub).length, 4);
  h.hub.closed(all[3]!.ctl);
  assert.deepEqual(inHall1(h.hub), [5, 5, 5, 5]);
  assert.deepEqual(peers(player(h.hub, 5, "MHP2Q001").ctl.take()), [1, 2, 3, 4, 0]);
});

test("no place is held for a hunter whose disc can't get back into the quest, or who wasn't on one", () => {
  for (const able of [false, true]) {
    const { hub, hunters, to } = party([[able ? 2 : 5, 1], [5, 1], [5, 1], [5, 1]]); // prettier-ignore
    if (able) hub.data(hunters[0]!.po, pdp(BEACON_BSSID, 20109, ABLE));
    else to(LOADING_MS);
    hub.closed(hunters[0]!.ctl);
    assert.deepEqual(peers(player(hub, 9, "MHP2Q009").ctl.take()), [2, 3, 4, 0]);
  }
});

test("one who's back before their last login is known to be dead is told of the hunters there alone, and keeps their place", () => {
  const h = hunting();
  const more = [3, 4].map((n) => player(h.hub, n, "MHP2Q001"));
  for (const p of more) h.hub.data(p.po, taken(5, 1));
  for (const p of [h.lost, h.other]) h.hub.data(p.po, pdp(BEACON_BSSID, 20109, ABLE));
  h.hub.closed(h.lost.ctl);
  const again = player(h.hub, 2, "MHP2Q001");
  assert.ok(!peers(again.ctl.take()).includes(1), "not of the one lost");
  h.hub.closed(h.other.ctl);
  // Lost again before their disc says it can come back: the place is theirs still.
  h.hub.data(again.po, taken(5, 1));
  h.hub.closed(again.ctl);
  assert.equal(inHall1(h.hub).length, 4);
});

test("no place is kept for one who says their quest is over", () => {
  const h = hunting();
  h.hub.data(h.lost.po, pdp(BEACON_BSSID, 20109, ABLE));
  const left = new Uint8Array(20);
  left.set(new TextEncoder().encode("HRJ1"));
  left[15] = 6;
  h.hub.data(h.lost.po, pdp(BEACON_BSSID, 20109, left));
  h.hub.closed(h.lost.ctl);
  assert.deepEqual(inHall1(h.hub), [5]);
});

test("a linked server holds the place too, linked as they were lost or after they said they can come back", () => {
  for (const late of [false, true]) {
    const world = new World(2, new Clock());
    if (late) world.part(0, 1);
    const enter = (n: number, at: number) => {
      const ctl = world.open("ctl", at);
      world.data(ctl, login(mac(n), `P${n}`, "WHST00002"));
      world.data(ctl, connect("MHP2Q001"));
      const po = world.open("po", at);
      world.data(po, init(mac(n), 20000));
      return { ctl, po };
    };
    const party = [1, 2, 3, 4].map((n) => enter(n, 0));
    for (const p of party) world.data(p.po, taken(5, 1));
    world.data(party[0]!.po, pdp(BEACON_BSSID, 20109, ABLE));
    if (late) world.join(0, 1);
    world.closed(party[0]!.ctl);
    assert.deepEqual(peers(enter(5, 1).ctl.take()).slice(0, 4).sort(), [1, 2, 3, 4], String(late));
  }
});

test("one who says it can and can't come back by turns isn't passed on each time", () => {
  const world = new World(2, new Clock());
  const ctl = world.open("ctl", 0);
  world.data(ctl, login(mac(1), "P1", "WHST00002"));
  world.data(ctl, connect("MHP2Q001"));
  const po = world.open("po", 0);
  world.data(po, init(mac(1), 20000));
  world.data(po, taken(5, 1));
  const left = new Uint8Array(20);
  left.set(new TextEncoder().encode("HRJ1"));
  left[15] = 6;
  let frames = 0;
  const hub = world.hubs[1]!;
  const peerFrame = hub.peerFrame.bind(hub);
  hub.peerFrame = (from, bytes) => (frames++, peerFrame(from, bytes));
  for (let k = 0; k < 100; k++)
    for (const word of [ABLE, left]) world.data(po, pdp(BEACON_BSSID, 20109, word));
  assert.ok(frames > 0 && frames <= HALL_NEWS_PER_SECOND, `${frames} frames`);
});
