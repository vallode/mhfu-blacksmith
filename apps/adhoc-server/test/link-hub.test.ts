import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HUNTS_PER_SECOND,
  Hub,
  LINKS_PER_SECOND,
  PACTS_PER_SECOND,
  SOULS_PER_SECOND,
  questTaker,
  type Link,
} from "../src/hub.js";
import { NONE, PING, PINGS, PINGS_PER_SECOND, PING_SIZE, STALE_MS } from "../src/signal.js";
import { FULL, SOUL, SOUL_SIZE, SOUL_STATE, SOUL_VERSION, Souls } from "../src/souls.js";
import {
  INIT_PDP,
  NICKNAME_LEN,
  OPCODE_CHAT,
  OPCODE_CONNECT,
  OPCODE_DISCONNECT,
  OPCODE_LOGIN,
  BEACON_BSSID,
  fieldText,
} from "../src/protocol.js";
import { siphash24 } from "../src/siphash.js";
import { HUNT_ACK, HuntLog, huntPacket } from "../src/hunts.js";
import { StatsStore } from "../src/stats.js";
import { hallGroup, ROSTER, ROSTER_ASK, ROSTER_ASK_SIZE } from "../src/hall.js";
import { identityPacket, statePacket } from "../src/ghost.js";
import { Names } from "../src/names.js";
import {
  EVENTS_ASK,
  EVENTS_GET,
  EVENTS_LIST,
  EVENTS_PART,
  EVENTS_PER_SECOND,
  EVENTS_PORT,
  EventQuests,
  questVersion,
} from "../src/events.js";
import { questFile } from "./quest-file.js";
import { Releases } from "../src/releases.js";
import { readRelease, releaseAsk } from "./release-packets.js";
import {
  ELIGIBLE,
  PACT,
  PACT_PORT,
  PACT_SIZE,
  PACT_STATE,
  PACT_VERSION,
  Pacts,
  VOTING,
} from "../src/pacts.js";
import {
  EARLY_TESTER,
  MARKS,
  MARKS_ASK,
  MARKS_ASK_GAP_MS,
  MARKS_PORT,
  Marks,
} from "../src/marks.js";
import {
  Linker,
  MemoryStore,
  LINK_PORT,
  LINK_MAGIC,
  HEADER,
  HELLO,
  PROOF,
  CHALLENGE,
  FALLBACK_NAME,
  FORGET,
  ENTER,
  ID_LEN,
  NAME_CHARS,
  type HunterRow,
} from "../src/link.js";
import { SHARED_PORT } from "../src/ports.js";
import { huntRecord } from "./hunt-record.js";
import { coreOf } from "./core-of.js";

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

function mac(n: number): Uint8Array {
  return Uint8Array.of(0x02, 0, 0, 0, 0, n);
}

function login(m: Uint8Array, name: string, product = "ULES01213"): Uint8Array {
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

function init(type: number, src: Uint8Array, sport: number): Uint8Array {
  const out = new Uint8Array(24);
  const view = new DataView(out.buffer);
  view.setInt32(0, type, true);
  out.set(src, 4);
  view.setUint16(12, sport, true);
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

interface Datagram {
  mac: Uint8Array;
  port: number;
  payload: Uint8Array;
}

function datagrams(bytes: Uint8Array): Datagram[] {
  const out: Datagram[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let at = 0; at < bytes.length;) {
    const size = view.getUint32(at + 10, true);
    out.push({
      mac: bytes.slice(at, at + 6),
      port: view.getUint16(at + 8, true),
      payload: bytes.slice(at + 14, at + 14 + size),
    });
    at += 14 + size;
  }
  return out;
}

function player(hub: Hub, n: number, group = "POKKE", port = LINK_PORT, product?: string) {
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(n), `P${n}`, product));
  hub.data(ctl, connect(group));
  const po = new FakeLink();
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(n), port));
  return { ctl, po };
}

function bytesOf(text: string): Uint8Array {
  return Uint8Array.from(Buffer.from(text, "hex"));
}

function linkPacket(type: number, size: number): Uint8Array {
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, LINK_MAGIC, true);
  out[4] = type;
  return out;
}

function hello(id: Uint8Array): Uint8Array {
  const out = linkPacket(HELLO, HEADER + ID_LEN + NAME_CHARS * 2);
  out.set(id, HEADER);
  return out;
}

function proof(id: Uint8Array, tag: Uint8Array): Uint8Array {
  const out = linkPacket(PROOF, HEADER + ID_LEN + 8);
  out.set(id, HEADER);
  out.set(tag, HEADER + ID_LEN);
  return out;
}

function makeLinker() {
  const store = new MemoryStore();
  const linker = new Linker({
    store,
    now: () => 1000,
    random: (n) => new Uint8Array(n).fill(0x20),
  });
  return { store, linker };
}

function row(id: string, key: Uint8Array, discordName: string): HunterRow {
  return { id, key, discordId: "1", saveName: "Save", discordName, linkedAt: 0, lastSeen: 0 };
}

/** HELLO and a PROOF for a stored hunter, from this PDP socket's MAC. */
function prove(
  hub: Hub,
  po: FakeLink,
  from: Uint8Array,
  idHex: string,
  key: Uint8Array,
  port = LINK_PORT,
): Datagram[] {
  const id = bytesOf(idHex);
  hub.data(po, pdp(BEACON_BSSID, port, hello(id)));
  const challenge = datagrams(po.take())[0];
  assert.ok(challenge);
  assert.equal(challenge!.payload[4], CHALLENGE);
  const nonce = challenge!.payload.subarray(HEADER, HEADER + 16);
  const message = new Uint8Array(16 + 6);
  message.set(nonce);
  message.set(from, 16);
  hub.data(po, pdp(BEACON_BSSID, port, proof(id, siphash24(key, message))));
  return datagrams(po.take());
}

test("a datagram to the beacon on the link port is answered by the beacon, never relayed", () => {
  const { linker } = makeLinker();
  const hub = new Hub({ flushMs: 0, linker });
  const a = player(hub, 1);
  const b = player(hub, 2);
  a.ctl.take();
  b.ctl.take();

  const id = Uint8Array.from({ length: ID_LEN }, (_, k) => 0x11 + k);
  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, hello(id)));

  const got = datagrams(a.po.take());
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.mac, BEACON_BSSID);
  assert.equal(got[0]!.port, LINK_PORT);
  assert.equal(got[0]!.payload[4], FORGET); // the server doesn't know this hunter
  assert.equal(b.po.take().length, 0);
});

test("with no linker, a datagram to the beacon goes nowhere", () => {
  const hub = new Hub({ flushMs: 0 });
  const a = player(hub, 1);
  const b = player(hub, 2);
  const id = Uint8Array.from({ length: ID_LEN }, (_, k) => 0x11 + k);
  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, hello(id)));
  assert.equal(a.po.take().length, 0);
  assert.equal(b.po.take().length, 0);
});

test("a datagram to the beacon on PPSSPP's offset port is answered on that port", () => {
  // PPSSPP adds its port offset (10000 by default) to the port on the relay.
  const { store, linker } = makeLinker();
  store.put(row("11".repeat(ID_LEN), new Uint8Array(16), "Disc"));
  const hub = new Hub({ flushMs: 0, linker });
  const a = player(hub, 1, "POKKE", LINK_PORT + 10000);
  const b = player(hub, 2, "POKKE", LINK_PORT + 10000);
  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT + 10000, hello(bytesOf("11".repeat(ID_LEN)))));
  const got = datagrams(a.po.take());
  assert.equal(got.length, 1);
  assert.equal(got[0]!.payload[4], CHALLENGE);
  assert.equal(got[0]!.port, LINK_PORT + 10000);
  assert.equal(b.po.take().length, 0);
});

test("two control logins on one MAC with different hunters both hear from Server", () => {
  const { store, linker } = makeLinker();
  const h1 = "a1".repeat(16);
  const h2 = "b2".repeat(16);
  const key1 = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  const key2 = Uint8Array.from({ length: 16 }, (_, k) => k + 101);
  store.put(row(h1, key1, "Alice"));
  store.put(row(h2, key2, "Bob"));
  const hub = new Hub({ flushMs: 0, linker });

  const ctlA = new FakeLink();
  hub.open("ctl", ctlA);
  hub.data(ctlA, login(mac(1), "P1"));
  const poA = new FakeLink();
  hub.open("po", poA);
  hub.data(poA, init(INIT_PDP, mac(1), LINK_PORT));
  prove(hub, poA, mac(1), h1, key1);

  // A second PPSSPP logs in on the same MAC; its PDP socket replaces the first.
  const ctlB = new FakeLink();
  hub.open("ctl", ctlB);
  hub.data(ctlB, login(mac(1), "P2"));
  const poB = new FakeLink();
  hub.open("po", poB);
  hub.data(poB, init(INIT_PDP, mac(1), LINK_PORT));
  ctlA.take();
  ctlB.take();

  prove(hub, poB, mac(1), h2, key2);

  for (const ctl of [ctlA, ctlB]) {
    const got = ctl.take();
    assert.equal(got[0], OPCODE_CHAT);
    assert.equal(new TextDecoder().decode(got.subarray(65, 71)), "Server");
  }
});

test("a login given its shared MAC back isn't taken for the other player's hunter", () => {
  const { store, linker } = makeLinker();
  const hunter = "b2".repeat(16);
  const key = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put(row(hunter, key, "Bob"));
  const hub = new Hub({ flushMs: 0, linker });
  const open = (kind: "ctl" | "po", ip: string, first: Uint8Array) => {
    const link = new FakeLink();
    link.ip = ip;
    hub.open(kind, link);
    hub.data(link, first);
    return link;
  };
  open("ctl", "10.0.0.1", login(mac(1), "Alice"));
  const bob = open("ctl", "10.0.0.2", login(mac(1), "Bob"));
  const before = open("po", "10.0.0.2", init(INIT_PDP, mac(1), LINK_PORT));
  hub.closed(bob);
  const after = open("po", "10.0.0.2", init(INIT_PDP, mac(1), LINK_PORT));
  for (const socket of [before, after]) {
    hub.data(socket, pdp(BEACON_BSSID, LINK_PORT, hello(bytesOf(hunter))));
    assert.equal(socket.take().length, 0);
  }
  // Alice's own socket is answered, and proves who she is.
  const hers = open("po", "10.0.0.1", init(INIT_PDP, mac(1), LINK_PORT));
  prove(hub, hers, mac(1), hunter, key);
  assert.equal(hub.linkedPresence().length, 1);
});

test("two control logins on one MAC proving the same hunter hear no warning", () => {
  const { store, linker } = makeLinker();
  const h1 = "a1".repeat(16);
  const key1 = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put(row(h1, key1, "Alice"));
  const hub = new Hub({ flushMs: 0, linker });

  const ctlA = new FakeLink();
  hub.open("ctl", ctlA);
  hub.data(ctlA, login(mac(1), "P1"));
  const poA = new FakeLink();
  hub.open("po", poA);
  hub.data(poA, init(INIT_PDP, mac(1), LINK_PORT));
  prove(hub, poA, mac(1), h1, key1);

  const ctlB = new FakeLink();
  hub.open("ctl", ctlB);
  hub.data(ctlB, login(mac(1), "P2"));
  const poB = new FakeLink();
  hub.open("po", poB);
  hub.data(poB, init(INIT_PDP, mac(1), LINK_PORT));
  ctlA.take();
  ctlB.take();

  prove(hub, poB, mac(1), h1, key1);
  assert.equal(ctlA.take().length, 0);
  assert.equal(ctlB.take().length, 0);
});

/** Whether the control bytes a player got announce the beacon as a peer: a CONNECT with its MAC. */
function beaconAnnounced(ctl: FakeLink): boolean {
  const bytes = Buffer.from(ctl.take());
  const at = bytes.indexOf(Buffer.from(BEACON_BSSID));
  return at >= 129 && bytes[at - 129] === OPCODE_CONNECT;
}

test("a Whetstone player joining the village group is told of the beacon, for any packet to it", () => {
  const { linker } = makeLinker();
  const announced = (
    options: { linker?: Linker; releases?: Releases },
    group: string,
    product: string,
  ) => {
    const hub = new Hub({ flushMs: 0, ...options });
    const ctl = new FakeLink();
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(1), "P1", product));
    hub.data(ctl, connect(group));
    return beaconAnnounced(ctl);
  };
  assert.equal(announced({ linker }, "POKKE", "WHST00001"), true);
  assert.equal(announced({}, "POKKE", "WHST00001"), true, "without linking too");
  // Not to another group (a Gathering Hall's) or another game.
  assert.equal(announced({ linker }, "HALL01", "WHST00001"), false);
  assert.equal(announced({ linker }, "POKKE", "ULES01213"), false);
});

test("linkedOnline: proven hunters and the group each is in, no one else", () => {
  const { store, linker } = makeLinker();
  const id = "c3".repeat(ID_LEN);
  const key = Uint8Array.from({ length: 16 }, (_, k) => k + 7);
  store.put(row(id, key, "Alice"));
  const hub = new Hub({ flushMs: 0, linker });
  const a = player(hub, 1, "MHP2Q003");
  player(hub, 2);
  assert.deepEqual(hub.linkedOnline(), []);
  prove(hub, a.po, mac(1), id, key);
  assert.deepEqual(hub.linkedOnline(), [{ hunter: id, group: "MHP2Q003" }]);
  hub.closed(a.ctl);
  assert.deepEqual(hub.linkedOnline(), []);
});

test("linkedLinks: the asked-for proven hunters' logins, each with its control and relay links", () => {
  const { store, linker } = makeLinker();
  const id = "c3".repeat(ID_LEN);
  const other = "d4".repeat(ID_LEN);
  const key = Uint8Array.from({ length: 16 }, (_, k) => k + 7);
  const otherKey = Uint8Array.from({ length: 16 }, (_, k) => k + 9);
  store.put(row(id, key, "Alice"));
  store.put(row(other, otherKey, "Bob"));
  const hub = new Hub({ flushMs: 0, linker });
  const a = player(hub, 1, "MHP2Q003");
  const b = player(hub, 2);
  player(hub, 3); // unproven
  assert.deepEqual(hub.linkedLinks(new Set([id])), [], "not proven yet");
  prove(hub, a.po, mac(1), id, key);
  prove(hub, b.po, mac(2), other, otherKey);
  assert.deepEqual(hub.linkedLinks(new Set([id])), [
    { hunter: id, group: "MHP2Q003", links: [a.ctl, a.po] },
  ]);
  assert.deepEqual(hub.linkedLinks(new Set()), [], "none asked for");
  hub.closed(a.po);
  assert.deepEqual(
    hub.linkedLinks(new Set([id])),
    [{ hunter: id, group: "MHP2Q003", links: [a.ctl] }],
    "its relay socket gone",
  );
  hub.closed(a.ctl);
  assert.deepEqual(hub.linkedLinks(new Set([id])), []);
});

test("a HUNT is answered only once the connection's hunter is proven, and only for that hunter", () => {
  const stats = new StatsStore(":memory:");
  const hunts = new HuntLog({ stats, now: () => 30 * 24 * 3600 * 1000 });
  const store = new MemoryStore();
  const linker = new Linker({
    store,
    now: () => 1000,
    random: (n) => new Uint8Array(n).fill(0x20),
    other: (from, payload) => hunts.packet(from, payload),
  });
  const h1 = "a1".repeat(16);
  const key1 = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put(row(h1, key1, "Alice"));
  const hub = new Hub({ flushMs: 0, linker });
  const a = player(hub, 1);
  const b = player(hub, 2);
  b.po.take();
  const hunt = (hunter: string) => huntPacket(huntRecord({ hunter }));

  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, hunt(h1)));
  assert.equal(datagrams(a.po.take()).length, 0, "not proven yet");

  prove(hub, a.po, mac(1), h1, key1);
  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, hunt("b2".repeat(16))));
  assert.equal(datagrams(a.po.take()).length, 0, "another hunter's");

  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, hunt(h1)));
  const got = datagrams(a.po.take());
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.mac, BEACON_BSSID);
  assert.equal(got[0]!.payload[4], HUNT_ACK);
  assert.equal(stats.hunts(h1).length, 1);
  assert.equal(b.po.take().length, 0, "never relayed");
});

test("linkedPresence: each proven hunter logged in, with its group", () => {
  const { store, linker } = makeLinker();
  const h1 = "a1".repeat(16);
  const key1 = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put(row(h1, key1, "Alice"));
  const hub = new Hub({ flushMs: 0, linker });
  const a = player(hub, 1);
  player(hub, 2); // not linked, in the same group
  assert.deepEqual(hub.linkedPresence(), []);
  prove(hub, a.po, mac(1), h1, key1);
  assert.deepEqual(hub.linkedPresence(), [
    { hunter: h1, group: "POKKE", groupKey: "MHFU/POKKE", others: 1 },
  ]);
  // The same hunter on a second login: not another player.
  const c = player(hub, 3);
  prove(hub, c.po, mac(3), h1, key1);
  assert.deepEqual(hub.linkedPresence(), [
    { hunter: h1, group: "POKKE", groupKey: "MHFU/POKKE", others: 1 },
    { hunter: h1, group: "POKKE", groupKey: "MHFU/POKKE", others: 1 },
  ]);
  hub.closed(c.ctl);
  hub.closed(a.ctl);
  assert.deepEqual(hub.linkedPresence(), []);
});

/** A hub, linker and hunt log wired as server.ts wires them. */
function wired() {
  const stats = new StatsStore(":memory:");
  const store = new MemoryStore();
  const hunts = new HuntLog({
    stats,
    now: () => 30 * 24 * 3600 * 1000,
    known: (id) => !!store.get(id),
  });
  const linker = new Linker({
    store,
    now: () => 1000,
    random: (n) => new Uint8Array(n).fill(0x20),
    other: (from, payload) => hunts.packet(from, payload),
    replaced: (from, to) => {
      stats.replace(from, to);
      hub.forgetHunter(from);
    },
  });
  const hub = new Hub({ flushMs: 0, linker });
  return { stats, store, linker, hub };
}

const huntOf = (hunter: string, seq: number) => huntPacket(huntRecord({ hunter, seq }));

function enter(buttons: number[], was: Uint8Array, saveName: string): Uint8Array {
  const out = linkPacket(ENTER, HEADER + 8 + ID_LEN + NAME_CHARS * 2);
  out.set(buttons, HEADER);
  out.set(was, HEADER + 8);
  for (let k = 0; k < saveName.length; k++)
    out[HEADER + 8 + ID_LEN + 2 * k] = saveName.charCodeAt(k);
  return out;
}

test("unlinked while online: the login stops counting and its HUNTs go unanswered", () => {
  const { stats, store, linker, hub } = wired();
  const h1 = "a1".repeat(16);
  const key1 = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put(row(h1, key1, "Alice"));
  const a = player(hub, 1);
  prove(hub, a.po, mac(1), h1, key1);
  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, huntOf(h1, 1)));
  assert.equal(datagrams(a.po.take()).length, 1, "answered while linked");
  assert.equal(hub.linkedPresence().length, 1);

  assert.equal(linker.unlink("1", h1), true);
  assert.deepEqual(hub.linkedPresence(), [], "no longer tracked");
  assert.equal(stats.hunts(h1).length, 0, "its rows went with it");
  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, huntOf(h1, 2)));
  assert.equal(datagrams(a.po.take()).length, 0, "not answered");
  assert.equal(stats.hunts(h1).length, 0, "nor stored");
});

test("relinked while online: the relinking login is the new hunter, another login with the old ID is no one", () => {
  const { stats, store, linker, hub } = wired();
  const h1 = "a1".repeat(16);
  const key1 = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put(row(h1, key1, "Alice"));
  const a = player(hub, 1);
  const c = player(hub, 3);
  prove(hub, a.po, mac(1), h1, key1);
  prove(hub, c.po, mac(3), h1, key1);
  a.ctl.take();
  c.ctl.take();
  assert.equal(hub.linkedPresence().length, 2);

  const started = linker.start("1", "Alice", "token")!;
  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, enter(started.buttons, bytesOf(h1), "Save")));
  const newId = "20".repeat(16);
  assert.ok(store.get(newId));
  assert.equal(store.get(h1), undefined);
  assert.deepEqual(hub.linkedPresence(), [
    { hunter: newId, group: "POKKE", groupKey: "MHFU/POKKE", others: 1 },
  ]);

  // The old ID's HUNT from the other login: unanswered, not stored under either ID.
  hub.data(c.po, pdp(BEACON_BSSID, LINK_PORT, huntOf(h1, 5)));
  assert.equal(datagrams(c.po.take()).length, 0);
  assert.equal(stats.hunts(h1).length + stats.hunts(newId).length, 0);
  // The relinked login's, under its new ID, is.
  a.po.take();
  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, huntOf(newId, 6)));
  assert.equal(datagrams(a.po.take()).length, 1);
  assert.equal(stats.hunts(newId).length, 1);
});

test("linkedPresence: the group's key tells two games' same-named groups apart", () => {
  const { store, hub } = makeLinker2();
  const h1 = "a1".repeat(16);
  const h2 = "b2".repeat(16);
  const key = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put(row(h1, key, "Alice"));
  store.put(row(h2, key, "Bob"));
  const a = player(hub, 1, "MHP2Q003");
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(2), "P2", "ULES00851"));
  hub.data(ctl, connect("MHP2Q003"));
  const po = new FakeLink();
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(2), LINK_PORT));
  prove(hub, a.po, mac(1), h1, key);
  prove(hub, po, mac(2), h2, key);
  const got = hub.linkedPresence();
  assert.equal(got.length, 2);
  const keys = new Set(got.map((p) => p.groupKey));
  assert.equal(keys.size, 2, `two groups: ${[...keys].join(", ")}`);
  assert.ok(got.every((p) => p.group === "MHP2Q003" && p.others === 0));
});

function makeLinker2() {
  const { store, linker } = makeLinker();
  return { store, hub: new Hub({ flushMs: 0, linker }) };
}

test("a Wardrobe look on port 20102 goes to the others in the hall; its copy to the beacon is never answered", () => {
  // blob/wardrobe.c: 'WRD1', an 8-byte hunter ID, the look's 6 bytes and 2 zeros, broadcast.
  const look = new Uint8Array(20);
  look.set([0x57, 0x52, 0x44, 0x31]);
  look.set([1, 2, 3, 4, 5, 6, 7, 8], 4);
  const port = 20102 + 10000; // PPSSPP's offset port on the relay
  const { linker } = makeLinker();
  const hub = new Hub({ flushMs: 0, linker });
  const a = player(hub, 1, "HALL0001", port);
  const b = player(hub, 2, "HALL0001", port);
  hub.data(a.po, pdp(new Uint8Array(6).fill(0xff), port, look));
  assert.deepEqual(
    datagrams(b.po.take()).map((d) => [d.port, [...d.payload]]),
    [[port, [...look]]],
  );
  hub.data(a.po, pdp(BEACON_BSSID, port, look));
  assert.equal(a.po.take().length, 0);
  assert.equal(b.po.take().length, 0);
});

/** A MARKS_ASK: no body (a hall's whole), or naming these MACs (the village's). */
function marksAsk(...macs: Uint8Array[]): Uint8Array {
  if (!macs.length) return linkPacket(MARKS_ASK, HEADER);
  const out = linkPacket(MARKS_ASK, HEADER + 4 + macs.length * 6);
  out[HEADER] = macs.length;
  macs.forEach((m, k) => out.set(m, HEADER + 4 + k * 6));
  return out;
}

/** A hub with marks, as server.ts wires it, and two proven hunters' rows; `tick` moves its clock past the asks' gap. */
function withMarks(earlyTesterUntil?: number) {
  const { store, linker } = makeLinker();
  const marks = new Marks({ links: store, store, earlyTesterUntil });
  let clock = 1_000_000;
  const tick = (ms = MARKS_ASK_GAP_MS) => void (clock += ms);
  const hub = new Hub({ flushMs: 0, linker, marks, now: () => clock });
  const keys = [1, 2].map((n) => Uint8Array.from({ length: 16 }, (_, k) => k + n));
  store.put(row("a1".repeat(16), keys[0]!, "Alice"));
  store.put({ ...row("b2".repeat(16), keys[1]!, "Bob"), discordId: "2", linkedAt: 5000 });
  return { store, hub, keys, tick };
}

test("a MARKS_ASK in a hall is answered from the beacon with the hall's marks, the asker's too", () => {
  const { hub, keys } = withMarks(2000); // Alice linked at 0, Bob at 5000: only Alice is early
  const port = MARKS_PORT + 10000;
  const hall = hallGroup(3);
  const a = player(hub, 1, hall, port);
  const b = player(hub, 2, hall, port);
  const c = player(hub, 3, hall, port); // not linked
  player(hub, 4, hallGroup(4), port); // another hall
  prove(hub, a.po, mac(1), "a1".repeat(16), keys[0]!);
  prove(hub, b.po, mac(2), "b2".repeat(16), keys[1]!);
  for (const p of [a, b, c]) p.po.take();

  hub.data(c.po, pdp(BEACON_BSSID, port, marksAsk()));
  const got = datagrams(c.po.take());
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.mac, BEACON_BSSID);
  assert.equal(got[0]!.port, port);
  const packet = got[0]!.payload;
  assert.equal(packet[4], MARKS);
  assert.equal(packet[HEADER], 1, "Alice only: Bob linked too late, the others aren't linked");
  assert.deepEqual([...packet.subarray(HEADER + 4, HEADER + 10)], [...mac(1)]);
  assert.equal(packet[HEADER + 10], EARLY_TESTER);
  assert.equal(a.po.take().length + b.po.take().length, 0, "never relayed");

  hub.data(a.po, pdp(BEACON_BSSID, port, marksAsk()));
  assert.equal(datagrams(a.po.take())[0]!.payload[HEADER], 1, "the asker sees its own");
});

test("a MARKS_ASK in the village is answered for the MACs it names in the village, and only with a body", () => {
  const { hub, keys, tick } = withMarks();
  const port = MARKS_PORT + 10000;
  const a = player(hub, 1, "POKKE", port);
  const b = player(hub, 2, "POKKE", port);
  const c = player(hub, 3, "POKKE", port); // not linked
  const d = player(hub, 4, hallGroup(0), port); // linked, in a hall
  prove(hub, a.po, mac(1), "a1".repeat(16), keys[0]!);
  prove(hub, b.po, mac(2), "b2".repeat(16), keys[1]!);
  for (const p of [a, b, c, d]) p.po.take();
  const answer = (...macs: Uint8Array[]) => {
    tick();
    hub.data(c.po, pdp(BEACON_BSSID, port, marksAsk(...macs)));
    return datagrams(c.po.take());
  };

  assert.equal(answer().length, 0, "no body: the village isn't listed whole");
  tick();
  hub.data(c.po, pdp(BEACON_BSSID, port, linkPacket(MARKS_ASK, HEADER + 4)));
  assert.equal(datagrams(c.po.take()).length, 0, "a body naming none: nor is it answered");
  const got = answer(mac(2), mac(3), mac(4), mac(9));
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.mac, BEACON_BSSID);
  const packet = got[0]!.payload;
  assert.equal(packet[4], MARKS);
  assert.equal(
    packet[HEADER],
    1,
    "Bob only: Alice wasn't named, the hall's and unknown MACs aren't here",
  );
  assert.deepEqual([...packet.subarray(HEADER + 4, HEADER + 10)], [...mac(2)]);
  assert.equal(packet[HEADER + 10], EARLY_TESTER);
  assert.equal(answer(mac(1), mac(2))[0]!.payload[HEADER], 2);
});

test("a MARKS_ASK whose body doesn't read goes unanswered", () => {
  const { hub, tick } = withMarks();
  const port = MARKS_PORT + 10000;
  const a = player(hub, 1, hallGroup(0), port);
  a.po.take();
  const send = (payload: Uint8Array) => {
    tick();
    hub.data(a.po, pdp(BEACON_BSSID, port, payload));
    return datagrams(a.po.take()).length;
  };
  const short = marksAsk(mac(1)).subarray(0, HEADER + 4 + 3);
  assert.equal(send(short), 0, "a MAC cut short");
  assert.equal(send(linkPacket(MARKS_ASK, HEADER + 2)), 0, "no room for the count");
  const many = linkPacket(MARKS_ASK, HEADER + 4 + 17 * 6);
  many[HEADER] = 17;
  assert.equal(send(many), 0, "more than MARKS_MAX");
  assert.equal(send(marksAsk(mac(1))), 1, "a good one still is");
});

test("a MARKS_ASK in a hall that names MACs is answered for those only", () => {
  const { hub, keys, tick } = withMarks();
  const port = MARKS_PORT + 10000;
  const a = player(hub, 1, hallGroup(2), port);
  const b = player(hub, 2, hallGroup(2), port);
  prove(hub, a.po, mac(1), "a1".repeat(16), keys[0]!);
  prove(hub, b.po, mac(2), "b2".repeat(16), keys[1]!);
  a.po.take();
  tick();
  hub.data(a.po, pdp(BEACON_BSSID, port, marksAsk(mac(2))));
  const packet = datagrams(a.po.take())[0]!.payload;
  assert.equal(packet[HEADER], 1);
  assert.deepEqual([...packet.subarray(HEADER + 4, HEADER + 10)], [...mac(2)]);
});

test("a MARKS_ASK elsewhere, or with no marks, goes unanswered", () => {
  const { hub } = withMarks();
  const a = player(hub, 1, "OTHER", MARKS_PORT);
  hub.data(a.po, pdp(BEACON_BSSID, MARKS_PORT, marksAsk(mac(1))));
  assert.equal(a.po.take().length, 0, "a group that's neither the village nor a hall");

  const { linker } = makeLinker();
  const bare = new Hub({ flushMs: 0, linker });
  const b = player(bare, 1, hallGroup(0), MARKS_PORT);
  bare.data(b.po, pdp(BEACON_BSSID, MARKS_PORT, marksAsk()));
  assert.equal(b.po.take().length, 0, "no marks on the hub");
});

test("a hunter proven only in the village has no mark in a hall until it proves itself there", () => {
  // The hall is a login of its own, after the village's (blob/hunter-marks.c proves again).
  const { hub, keys, tick } = withMarks();
  const id = "a1".repeat(16);
  const village = player(hub, 1, "POKKE");
  prove(hub, village.po, mac(1), id, keys[0]!);
  hub.closed(village.ctl);
  hub.closed(village.po);

  const port = MARKS_PORT + 10000;
  const a = player(hub, 1, hallGroup(0), port);
  const count = () => {
    tick();
    hub.data(a.po, pdp(BEACON_BSSID, port, marksAsk()));
    return datagrams(a.po.take()).at(-1)!.payload[HEADER];
  };
  a.po.take();
  assert.equal(count(), 0);
  // HELLO and PROOF on the marks socket's port, answered on it.
  const known = prove(hub, a.po, mac(1), id, keys[0]!, port);
  assert.equal(known[0]!.port, port);
  assert.equal(count(), 1);
});

test("a connection's MARKS_ASKs are answered at most once a MARKS_ASK_GAP_MS; another's aren't held up", () => {
  const { hub, tick } = withMarks();
  const port = MARKS_PORT + 10000;
  const a = player(hub, 1, hallGroup(0), port);
  const b = player(hub, 2, hallGroup(0), port);
  a.po.take();
  b.po.take();
  const answers = (p: typeof a) => {
    hub.data(p.po, pdp(BEACON_BSSID, port, marksAsk()));
    return datagrams(p.po.take()).length;
  };
  assert.equal(answers(a), 1);
  assert.equal(answers(a), 0, "again at once");
  tick(MARKS_ASK_GAP_MS - 1);
  assert.equal(answers(a), 0, "just inside the gap");
  assert.equal(answers(b), 1, "another connection");
  tick(1);
  assert.equal(answers(a), 1, "once the gap is up");
});

function eventsHub(withLinker = false) {
  let clock = 5_000_000;
  const data = questFile(60100, 1500);
  const events = new EventQuests([
    { id: 60100, version: questVersion(data), data, source: "a.mib" },
  ]);
  const hub = new Hub({
    flushMs: 0,
    events,
    linker: withLinker ? makeLinker().linker : undefined,
    now: () => clock,
  });
  return { hub, data, tick: (ms: number) => void (clock += ms) };
}

const eventsGet = (id: number, part: number) => {
  const out = linkPacket(EVENTS_GET, HEADER + 4);
  const view = new DataView(out.buffer);
  view.setUint16(HEADER, id, true);
  view.setUint16(HEADER + 2, part, true);
  return out;
};

test("event quest packets are answered from the beacon wherever they come from, linked or not", () => {
  for (const withLinker of [false, true]) {
    const { hub, data } = eventsHub(withLinker);
    const port = EVENTS_PORT + 10000;
    for (const [n, group] of [
      [1, "POKKE"],
      [2, hallGroup(3)],
    ] as const) {
      const a = player(hub, n, group, port);
      a.po.take();
      hub.data(a.po, pdp(BEACON_BSSID, port, linkPacket(EVENTS_ASK, HEADER)));
      const [list] = datagrams(a.po.take());
      assert.deepEqual(list!.mac, BEACON_BSSID);
      assert.equal(list!.port, port);
      assert.equal(list!.payload[4], EVENTS_LIST);
      assert.equal(list!.payload[HEADER], 1);
      hub.data(a.po, pdp(BEACON_BSSID, port, eventsGet(60100, 1)));
      const [part] = datagrams(a.po.take());
      assert.equal(part!.payload[4], EVENTS_PART);
      assert.deepEqual(part!.payload.subarray(HEADER + 8), data.subarray(1024));
    }
  }
});

test("a GET for nothing, or with no event quests on the hub, goes unanswered", () => {
  const { hub } = eventsHub();
  const a = player(hub, 1, "POKKE", EVENTS_PORT);
  a.po.take();
  hub.data(a.po, pdp(BEACON_BSSID, EVENTS_PORT, eventsGet(60999, 0)));
  assert.equal(a.po.take().length, 0);
  const bare = new Hub({ flushMs: 0 });
  const b = player(bare, 1, "POKKE", EVENTS_PORT);
  b.po.take();
  bare.data(b.po, pdp(BEACON_BSSID, EVENTS_PORT, linkPacket(EVENTS_ASK, HEADER)));
  assert.equal(b.po.take().length, 0);
});

test("with no event quests on the hub, types 13 and 15 go to the linker like any other", () => {
  const heard: number[] = [];
  const linker = new Linker({
    store: new MemoryStore(),
    now: () => 1000,
    random: (n) => new Uint8Array(n).fill(0x20),
    other: (_from, payload) => (heard.push(payload[4]!), { replies: [] }),
  });
  const hub = new Hub({ flushMs: 0, linker });
  const a = player(hub, 1, "POKKE", EVENTS_PORT);
  a.po.take();
  hub.data(a.po, pdp(BEACON_BSSID, EVENTS_PORT, linkPacket(EVENTS_ASK, HEADER)));
  hub.data(a.po, pdp(BEACON_BSSID, EVENTS_PORT, eventsGet(60100, 0)));
  assert.deepEqual(heard, [EVENTS_ASK, EVENTS_GET]);
});

test("a player's PDP connections share its EVENTS_PER_SECOND", () => {
  const { hub } = eventsHub();
  const a = player(hub, 1, "POKKE", EVENTS_PORT);
  const second = new FakeLink();
  hub.open("po", second);
  hub.data(second, init(INIT_PDP, mac(1), EVENTS_PORT + 1));
  a.po.take();
  second.take();
  for (let k = 0; k < EVENTS_PER_SECOND; k++) {
    hub.data(k % 2 ? second : a.po, pdp(BEACON_BSSID, EVENTS_PORT, eventsGet(60100, 0)));
  }
  assert.equal(datagrams(a.po.take()).length + datagrams(second.take()).length, EVENTS_PER_SECOND);
  hub.data(second, pdp(BEACON_BSSID, EVENTS_PORT, eventsGet(60100, 0)));
  assert.equal(second.take().length, 0, "the player's asks are used up, on any connection");
});

test("a GET that goes unanswered still counts against EVENTS_PER_SECOND", () => {
  const { hub } = eventsHub();
  const a = player(hub, 1, "POKKE", EVENTS_PORT);
  a.po.take();
  for (let k = 0; k < EVENTS_PER_SECOND; k++) {
    hub.data(a.po, pdp(BEACON_BSSID, EVENTS_PORT, eventsGet(60999, 0)));
  }
  hub.data(a.po, pdp(BEACON_BSSID, EVENTS_PORT, eventsGet(60100, 0)));
  assert.equal(a.po.take().length, 0, "the second's asks are used up");
});

test("a connection gets at most EVENTS_PER_SECOND asks answered a second; another isn't held up", () => {
  const { hub, tick } = eventsHub();
  const a = player(hub, 1, "POKKE", EVENTS_PORT);
  const b = player(hub, 2, "POKKE", EVENTS_PORT);
  a.po.take();
  b.po.take();
  for (let k = 0; k < EVENTS_PER_SECOND + 5; k++) {
    hub.data(a.po, pdp(BEACON_BSSID, EVENTS_PORT, eventsGet(60100, 0)));
  }
  assert.equal(datagrams(a.po.take()).length, EVENTS_PER_SECOND);
  hub.data(b.po, pdp(BEACON_BSSID, EVENTS_PORT, eventsGet(60100, 0)));
  assert.equal(datagrams(b.po.take()).length, 1);
  tick(1000);
  hub.data(a.po, pdp(BEACON_BSSID, EVENTS_PORT, eventsGet(60100, 0)));
  assert.equal(datagrams(a.po.take()).length, 1, "the next second");
});

function pactPacket(votes = 0): Uint8Array {
  const out = linkPacket(PACT, PACT_SIZE);
  const view = new DataView(out.buffer);
  view.setUint16(HEADER, 1234, true);
  out[HEADER + 2] = ELIGIBLE;
  out[HEADER + 3] = PACT_VERSION;
  view.setUint32(HEADER + 4, 0xff, true);
  out[HEADER + 8] = votes;
  return out;
}

test("a PACT in a hall is answered from the beacon, and a change goes to every voter on their own port", () => {
  const hub = new Hub({ flushMs: 0, pacts: new Pacts({ random: () => 77 }) });
  const hall = hallGroup(2);
  const a = player(hub, 1, hall, PACT_PORT + 100);
  const b = player(hub, 2, hall, PACT_PORT + 200);
  player(hub, 3, hallGroup(3), PACT_PORT); // another hall: not waited for
  for (const p of [a, b]) p.po.take();

  hub.data(a.po, pdp(BEACON_BSSID, PACT_PORT + 100, pactPacket()));
  const first = datagrams(a.po.take());
  assert.equal(first.length, 1);
  assert.deepEqual(first[0]!.mac, BEACON_BSSID);
  assert.equal(first[0]!.port, PACT_PORT + 100);
  assert.equal(first[0]!.payload[4], PACT_STATE);
  assert.equal(b.po.take().length, 0, "B hasn't asked: no socket known, and never relayed");

  hub.data(b.po, pdp(BEACON_BSSID, PACT_PORT + 200, pactPacket()));
  for (const [p, port] of [
    [a, PACT_PORT + 100],
    [b, PACT_PORT + 200],
  ] as const) {
    const got = datagrams(p.po.take());
    assert.equal(got.length, 1);
    assert.equal(got[0]!.port, port);
    assert.equal(got[0]!.payload[HEADER + 2], VOTING);
    // Each voter's name: its PPSSPP nickname, as no hall packet gave one.
    const names = [0, 1].map((k) => {
      const at = HEADER + 16 + k * 24 + 8;
      return Buffer.from(got[0]!.payload.subarray(at, at + 16))
        .toString("utf16le")
        .replace(/\0+$/, "");
    });
    assert.deepEqual(names, ["P1", "P2"]);
  }
});

test("a PACT outside a hall, from a player not logged in, or with no pacts on the hub, goes unanswered", () => {
  const hub = new Hub({ flushMs: 0, pacts: new Pacts() });
  const a = player(hub, 1, "POKKE", PACT_PORT);
  a.po.take();
  hub.data(a.po, pdp(BEACON_BSSID, PACT_PORT, pactPacket()));
  assert.equal(a.po.take().length, 0, "the village");

  const stray = new FakeLink();
  hub.open("po", stray);
  hub.data(stray, init(INIT_PDP, mac(9), PACT_PORT));
  hub.data(stray, pdp(BEACON_BSSID, PACT_PORT, pactPacket()));
  assert.equal(stray.take().length, 0, "no login");

  const bare = new Hub({ flushMs: 0 });
  const b = player(bare, 1, hallGroup(0), PACT_PORT);
  b.po.take();
  bare.data(b.po, pdp(BEACON_BSSID, PACT_PORT, pactPacket()));
  assert.equal(b.po.take().length, 0, "no pacts on the hub");

  const c = player(hub, 2, hallGroup(0), PACT_PORT);
  c.po.take();
  const bad = pactPacket();
  bad[HEADER + 3] = PACT_VERSION + 1;
  hub.data(c.po, pdp(BEACON_BSSID, PACT_PORT, bad));
  assert.equal(c.po.take().length, 0, "a PACT it can't read");
});

test("the last hunter leaving a hall forgets its round", () => {
  const pacts = new Pacts();
  const hub = new Hub({ flushMs: 0, pacts });
  const a = player(hub, 1, hallGroup(1), PACT_PORT);
  hub.data(a.po, pdp(BEACON_BSSID, PACT_PORT, pactPacket()));
  assert.equal(pacts.size, 1);
  hub.closed(a.ctl);
  assert.equal(pacts.size, 0);
});

test("a player's PACTs are answered at most PACTS_PER_SECOND a second", () => {
  let clock = 5000;
  const hub = new Hub({ flushMs: 0, pacts: new Pacts(), now: () => clock });
  const a = player(hub, 1, hallGroup(1), PACT_PORT);
  a.po.take();
  for (let k = 0; k <= PACTS_PER_SECOND; k++)
    hub.data(a.po, pdp(BEACON_BSSID, PACT_PORT, pactPacket(k & 7)));
  assert.equal(datagrams(a.po.take()).length, PACTS_PER_SECOND);
  clock += 1000;
  hub.data(a.po, pdp(BEACON_BSSID, PACT_PORT, pactPacket()));
  assert.equal(datagrams(a.po.take()).length, 1, "the next second");
});

test("the quest's taker is the one most members' state packets name, ignoring none and zeros", () => {
  const B = "020000000002";
  const C = "020000000003";
  assert.equal(questTaker([{ hallTaker: B }, { hallTaker: B }, { hallTaker: C }]), B);
  assert.equal(
    questTaker([{}, { hallTaker: "000000000000" }, { hallTaker: C }]),
    C,
    "one is enough",
  );
  assert.equal(questTaker([{}, { hallTaker: "000000000000" }]), undefined);
});

function soulPacket(sum: number, seed = 99): Uint8Array {
  const out = linkPacket(SOUL, SOUL_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(HEADER, seed, true);
  view.setInt32(HEADER + 4, sum, true);
  out[HEADER + 8] = SOUL_VERSION;
  return out;
}

test("a SOUL in a hall is answered from the beacon, and a change goes to every hunter on their own port", () => {
  const souls = new Souls();
  const hub = new Hub({ flushMs: 0, souls });
  const hall = hallGroup(2);
  const a = player(hub, 1, hall, PACT_PORT + 100);
  const b = player(hub, 2, hall, PACT_PORT + 200);
  for (const p of [a, b]) p.po.take();
  hub.data(b.po, pdp(BEACON_BSSID, PACT_PORT + 200, soulPacket(0)));
  assert.equal(datagrams(b.po.take()).length, 1);
  hub.data(a.po, pdp(BEACON_BSSID, PACT_PORT + 100, soulPacket(0)));
  for (const p of [a, b]) p.po.take();
  hub.data(a.po, pdp(BEACON_BSSID, PACT_PORT + 100, soulPacket(-FULL / 4)));
  for (const [p, port] of [
    [a, PACT_PORT + 100],
    [b, PACT_PORT + 200],
  ] as const) {
    const got = datagrams(p.po.take());
    assert.equal(got.length, 1);
    assert.deepEqual(got[0]!.mac, BEACON_BSSID);
    assert.equal(got[0]!.port, port);
    assert.equal(got[0]!.payload[4], SOUL_STATE);
    assert.equal(new DataView(got[0]!.payload.buffer).getInt32(HEADER + 4, true), (FULL * 3) / 4);
  }
  hub.closed(a.ctl);
  hub.closed(b.ctl);
  assert.equal(souls.size, 0, "the hall gone: its quest with it");
});

test("a SOUL outside a hall, or with no souls on the hub, goes unanswered; at most SOULS_PER_SECOND a second", () => {
  let clock = 5000;
  const hub = new Hub({ flushMs: 0, souls: new Souls(), now: () => clock });
  const v = player(hub, 1, "POKKE", PACT_PORT);
  v.po.take();
  hub.data(v.po, pdp(BEACON_BSSID, PACT_PORT, soulPacket(0)));
  assert.equal(v.po.take().length, 0, "the village");
  const bare = new Hub({ flushMs: 0 });
  const b = player(bare, 1, hallGroup(0), PACT_PORT);
  b.po.take();
  bare.data(b.po, pdp(BEACON_BSSID, PACT_PORT, soulPacket(0)));
  assert.equal(b.po.take().length, 0, "no souls on the hub");
  const a = player(hub, 2, hallGroup(1), PACT_PORT);
  a.po.take();
  for (let k = 0; k < SOULS_PER_SECOND + 5; k++)
    hub.data(a.po, pdp(BEACON_BSSID, PACT_PORT, soulPacket(0)));
  assert.equal(datagrams(a.po.take()).length, SOULS_PER_SECOND);
  clock += 1000;
  hub.data(a.po, pdp(BEACON_BSSID, PACT_PORT, soulPacket(0)));
  assert.equal(datagrams(a.po.take()).length, 1, "the next second");
});

test("a RELEASE_ASK is answered from the beacon, linked or not, once a second a player", () => {
  for (const withLinker of [false, true]) {
    let clock = 5_000_000;
    const releases = new Releases();
    releases.set("2026.12.20");
    const hub = new Hub({
      flushMs: 0,
      releases,
      linker: withLinker ? makeLinker().linker : undefined,
      now: () => clock,
    });
    const port = 20100 + 10000;
    const a = player(hub, 1, "POKKE", port);
    a.po.take();
    hub.data(a.po, pdp(BEACON_BSSID, port, releaseAsk("2026.12.16")));
    const [answer] = datagrams(a.po.take());
    assert.deepEqual(answer!.mac, BEACON_BSSID);
    assert.equal(answer!.port, port);
    assert.equal(readRelease(answer!.payload), "2026.12.20");
    hub.data(a.po, pdp(BEACON_BSSID, port, releaseAsk("2026.12.16")));
    assert.equal(a.po.take().length, 0, "again at once");
    clock += 1000;
    hub.data(a.po, pdp(BEACON_BSSID, port, releaseAsk("2026.12.20")));
    assert.equal(a.po.take().length, 0, "up to date");
  }
  const bare = new Hub({ flushMs: 0 });
  const b = player(bare, 1, "POKKE", 20100);
  b.po.take();
  bare.data(b.po, pdp(BEACON_BSSID, 20100, releaseAsk("2026.12.16")));
  assert.equal(b.po.take().length, 0, "no releases on the hub");
});

const SIGNAL_PORT = 20108;

function pingPacket(stamp: number, ms = NONE): Uint8Array {
  const out = linkPacket(PING, PING_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(HEADER, stamp, true);
  view.setUint16(HEADER + 4, ms, true);
  return out;
}

/** A PINGS's stamp and its members, MACs as hex. */
function readPings(payload: Uint8Array): { stamp: number; members: [string, number][] } {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
  const members: [string, number][] = [];
  for (let k = 0; k < payload[HEADER + 4]!; k++) {
    const at = HEADER + 8 + k * 8;
    members.push([
      Buffer.from(payload.subarray(at, at + 6)).toString("hex"),
      view.getUint16(at + 6, true),
    ]);
  }
  return { stamp: view.getUint32(HEADER, true), members };
}

/** The one PINGS a player's relay socket got, from the beacon on its own port. */
function onePings(po: FakeLink, port: number) {
  const got = datagrams(po.take());
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.mac, BEACON_BSSID);
  assert.equal(got[0]!.port, port);
  assert.equal(got[0]!.payload[4], PINGS);
  return readPings(got[0]!.payload);
}

test("a PING is echoed at once from the beacon, with the hall's others' round trips; NONE once stale", () => {
  let clock = 10_000;
  // Write batches that never go out by themselves: the PINGS must not wait for one.
  const hub = new Hub({ flushMs: 50, now: () => clock, setTimer: () => 0, clearTimer: () => {} });
  const hall = hallGroup(4);
  const a = player(hub, 1, hall, SIGNAL_PORT);
  const b = player(hub, 2, hall, SIGNAL_PORT + 10000);
  const c = player(hub, 3, hall, SIGNAL_PORT);
  for (const p of [a, b, c]) p.po.take();
  const hexOf = (n: number) => Buffer.from(mac(n)).toString("hex");

  // Nobody has told a round trip yet: none listed, and the first PING tells none either.
  hub.data(a.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(0xdeadbeef)));
  assert.deepEqual(onePings(a.po, SIGNAL_PORT), { stamp: 0xdeadbeef, members: [] });

  hub.data(b.po, pdp(BEACON_BSSID, SIGNAL_PORT + 10000, pingPacket(7, 182)));
  assert.deepEqual(onePings(b.po, SIGNAL_PORT + 10000), { stamp: 7, members: [] }, "not its own");
  hub.data(c.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(8, 40)));
  assert.deepEqual(onePings(c.po, SIGNAL_PORT).members, [[hexOf(2), 182]]);

  clock += 1000;
  hub.data(a.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(9, 75)));
  assert.deepEqual(onePings(a.po, SIGNAL_PORT).members, [
    [hexOf(2), 182],
    [hexOf(3), 40],
  ]);

  // b tells nothing more: past STALE_MS it's NONE, while c's newer one stands.
  clock += STALE_MS;
  hub.data(c.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(10, 41)));
  onePings(c.po, SIGNAL_PORT);
  hub.data(a.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(11, 76)));
  assert.deepEqual(onePings(a.po, SIGNAL_PORT).members, [
    [hexOf(2), NONE],
    [hexOf(3), 41],
  ]);

  // A member gone from the hall isn't listed.
  hub.closed(b.ctl);
  hub.data(a.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(12, 76)));
  assert.deepEqual(onePings(a.po, SIGNAL_PORT).members, [[hexOf(3), 41]]);
});

test("a PING in the village is echoed with nobody listed; one with no login goes unanswered", () => {
  const hub = new Hub({ flushMs: 0 });
  const v = player(hub, 1, "POKKE", SIGNAL_PORT);
  const w = player(hub, 2, "POKKE", SIGNAL_PORT);
  for (const p of [v, w]) p.po.take();
  hub.data(w.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(1, 90)));
  w.po.take();
  hub.data(v.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(2, 80)));
  assert.deepEqual(
    onePings(v.po, SIGNAL_PORT),
    { stamp: 2, members: [] },
    "the village lists nobody",
  );

  hub.closed(v.ctl);
  hub.data(v.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(3, 80)));
  assert.equal(v.po.take().length, 0, "logged out");
});

test("a PINGS says how many hunters the asker's game has in the halls, in the village or a hall", () => {
  const hub = new Hub({ flushMs: 0 });
  const inHalls = (p: { po: FakeLink }) => {
    p.po.take();
    hub.data(p.po, pdp(BEACON_BSSID, 20100, pingPacket(1)));
    const [{ payload }] = datagrams(p.po.take()) as [Datagram];
    assert.equal(payload[HEADER + 5], 1, "the number is there");
    return new DataView(payload.buffer, payload.byteOffset).getUint16(HEADER + 6, true);
  };
  const v = player(hub, 1, "POKKE", 20100);
  player(hub, 2, "POKKE", 20100);
  assert.equal(inHalls(v), 0, "the village's aren't in a hall");
  const h = player(hub, 3, hallGroup(0), 20100);
  player(hub, 4, hallGroup(0), 20100);
  const last = player(hub, 5, hallGroup(23), 20100);
  player(hub, 6, "MHP2Q024", 20100); // no such hall
  assert.equal(inHalls(v), 3);
  assert.equal(inHalls(h), 3, "itself too");
  hub.closed(last.ctl);
  assert.equal(inHalls(v), 2);

  // Another game's halls are its own.
  const other = new FakeLink();
  hub.open("ctl", other);
  hub.data(other, login(mac(7), "P7", "WHST00002"));
  hub.data(other, connect(hallGroup(1)));
  assert.equal(inHalls(v), 2);
});

test("at most PINGS_PER_SECOND PINGs a login are answered a second", () => {
  let clock = 3000;
  const hub = new Hub({ flushMs: 0, now: () => clock });
  const p = player(hub, 1, hallGroup(0), SIGNAL_PORT);
  p.po.take();
  for (let k = 0; k < PINGS_PER_SECOND + 2; k++)
    hub.data(p.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(k, 50)));
  assert.equal(datagrams(p.po.take()).length, PINGS_PER_SECOND);
  clock += 1000;
  hub.data(p.po, pdp(BEACON_BSSID, SIGNAL_PORT, pingPacket(99, 50)));
  assert.equal(datagrams(p.po.take()).length, 1, "the next second");
});

// A bug's throw on the way in (Hub.failed): counted, logged, and only its own connection dropped.

test("a throw while a packet is handled drops that connection alone, and is counted and logged", () => {
  const { store, linker } = makeLinker();
  const lines: string[] = [];
  const hub = new Hub({ flushMs: 0, linker, log: (line) => lines.push(line) });
  const a = player(hub, 1);
  const b = player(hub, 2);
  a.ctl.take();
  b.ctl.take();
  const get = store.get.bind(store);
  store.get = () => {
    throw new Error("database is locked");
  };
  const id = Uint8Array.from({ length: ID_LEN }, (_, k) => 0x11 + k);
  assert.doesNotThrow(() => hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, hello(id))));
  assert.equal(hub.totals.errors, 1);
  assert.equal(a.po.closedWith, "server error");
  assert.ok(
    lines.some((line) => /^error from po 020000000001: Error: database is locked\n/.test(line)),
  );
  assert.equal(a.ctl.closedWith, undefined, "the player's other connections go on");

  store.get = get;
  hub.data(b.po, pdp(BEACON_BSSID, LINK_PORT, hello(id)));
  assert.equal(datagrams(b.po.take())[0]!.payload[4], FORGET, "the others are still answered");
  assert.equal(hub.totals.errors, 1);
});

test("a control connection whose drop throws too is still let go of", () => {
  const lines: string[] = [];
  const hub = new Hub({
    flushMs: 0,
    log: (line) => {
      if (line.startsWith("login ") || line.startsWith("logout ")) throw new Error(`log: ${line}`);
      lines.push(line);
    },
  });
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  assert.doesNotThrow(() => hub.data(ctl, login(mac(1), "P1")));
  assert.equal(hub.totals.errors, 1);
  assert.equal(ctl.closedWith, "server error");
  assert.equal(hub.stats().connections, 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^error from ctl 020000000001: Error: log: login /);
  // What comes after it is ignored, as from any closed connection.
  assert.doesNotThrow(() => hub.data(ctl, connect("POKKE")));
  assert.equal(hub.totals.errors, 1);
});

test("a throw as a connection closes, or is swept, is caught", () => {
  let now = 0;
  const lines: string[] = [];
  const hub = new Hub({
    flushMs: 0,
    now: () => now,
    log: (line) => {
      if (line.startsWith("logout ")) throw new Error("log failed");
      lines.push(line);
    },
  });
  const a = player(hub, 1);
  const b = player(hub, 2);
  assert.doesNotThrow(() => hub.closed(a.ctl));
  assert.equal(hub.totals.errors, 1);
  now += 10 * 60_000;
  assert.doesNotThrow(() => hub.sweep());
  assert.equal(hub.totals.errors, 2);
  assert.equal(b.ctl.closedWith, "server error");
  assert.equal(lines.filter((line) => line.startsWith("error from ctl")).length, 2);
});

test("a throw in a timer's callback is caught and counted", () => {
  const timers: (() => void)[] = [];
  const lines: string[] = [];
  const hub = new Hub({
    flushMs: 0,
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {},
    log: (line) => {
      if (line.startsWith("relay from ")) throw new Error("log failed");
      lines.push(line);
    },
  });
  const po = new FakeLink();
  hub.open("po", po); // no init: its timer kicks it
  assert.equal(timers.length, 1);
  assert.doesNotThrow(() => timers[0]!());
  assert.equal(hub.totals.errors, 1);
  assert.match(lines[0]!, /^error: Error: log failed/);
});

function chatIn(text: string): Uint8Array {
  const out = new Uint8Array(65);
  out[0] = OPCODE_CHAT;
  out.set(new TextEncoder().encode(text).subarray(0, 63), 1);
  return out;
}

function chatTextOf(packet: Uint8Array): { sender: string; text: string } {
  assert.equal(packet[0], OPCODE_CHAT);
  assert.equal(packet.length, 1 + 64 + NICKNAME_LEN);
  return {
    sender: fieldText(packet, 65, NICKNAME_LEN),
    text: fieldText(packet, 1, 64),
  };
}

test("chat: linked hunters show their Discord name in brackets across groups, unlinked hunters do not", () => {
  const { store, linker, hub } = wired();
  const h1 = "a1".repeat(16);
  const key1 = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put(row(h1, key1, "Alice"));
  const a = player(hub, 1, "POKKE");
  const b = player(hub, 2, "POKKE");
  a.ctl.take();
  b.ctl.take();

  // Before proving, P1 chats without brackets.
  hub.data(a.ctl, chatIn("before"));
  assert.deepEqual(chatTextOf(b.ctl.take()), { sender: "P1", text: "before" });

  // Once proven in POKKE, P1 gets [Alice]; unlinked P2 stays plain.
  prove(hub, a.po, mac(1), h1, key1);
  hub.data(a.ctl, chatIn("in village"));
  assert.deepEqual(chatTextOf(b.ctl.take()), { sender: "P1", text: "[Alice] in village" });
  hub.data(b.ctl, chatIn("hi"));
  assert.deepEqual(chatTextOf(a.ctl.take()), { sender: "P2", text: "hi" });

  // Moving to a Gathering Hall keeps the proven hunter and the brackets.
  hub.data(a.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  hub.data(a.ctl, connect("MHP2Q000"));
  hub.data(b.ctl, Uint8Array.of(OPCODE_DISCONNECT));
  hub.data(b.ctl, connect("MHP2Q000"));
  a.ctl.take();
  b.ctl.take();
  hub.data(a.ctl, chatIn("in hall"));
  assert.deepEqual(chatTextOf(b.ctl.take()), { sender: "P1", text: "[Alice] in hall" });

  // Unlinking while online drops the brackets at once.
  assert.equal(linker.unlink("1", h1), true);
  hub.data(a.ctl, chatIn("unlinked"));
  assert.deepEqual(chatTextOf(b.ctl.take()), { sender: "P1", text: "unlinked" });
});

test("chat: linking or relinking in-session updates the bracketed Discord name", () => {
  const { linker, hub } = wired();
  const a = player(hub, 1, "POKKE");
  const b = player(hub, 2, "POKKE");
  a.ctl.take();
  b.ctl.take();

  const first = linker.start("1", "Alice", "tok1")!;
  hub.data(
    a.po,
    pdp(BEACON_BSSID, LINK_PORT, enter(first.buttons, new Uint8Array(ID_LEN), "Save")),
  );
  hub.data(a.ctl, chatIn("linked"));
  assert.deepEqual(chatTextOf(b.ctl.take()), { sender: "P1", text: "[Alice] linked" });

  const second = linker.start("2", "Bob", "tok2")!;
  hub.data(
    a.po,
    pdp(BEACON_BSSID, LINK_PORT, enter(second.buttons, bytesOf("20".repeat(16)), "Save")),
  );
  hub.data(a.ctl, chatIn("moved"));
  assert.deepEqual(chatTextOf(b.ctl.take()), { sender: "P1", text: "[Bob] moved" });
});

test("chat: fallback Discord name is not shown in brackets, and long UTF-8 messages truncate cleanly", () => {
  const { store, hub } = wired();
  const hFallback = "f1".repeat(16);
  const hLong = "e1".repeat(16);
  const key = Uint8Array.from({ length: 16 }, (_, k) => k + 3);
  store.put(row(hFallback, key, FALLBACK_NAME));
  store.put(row(hLong, key, "Alice"));

  const fallback = player(hub, 1, "POKKE");
  const observer = player(hub, 2, "POKKE");
  prove(hub, fallback.po, mac(1), hFallback, key);
  observer.ctl.take();
  hub.data(fallback.ctl, chatIn("hello"));
  assert.deepEqual(chatTextOf(observer.ctl.take()), { sender: "P1", text: "hello" });

  // 54 ASCII bytes + "é" (2 bytes) = 56 bytes; with "[Alice] " (8 bytes) = 64 > 63,
  // so "é" must be dropped whole rather than leaving an invalid half-character.
  const longText = "A".repeat(54) + "é";
  const a = player(hub, 3, "POKKE");
  prove(hub, a.po, mac(3), hLong, key);
  observer.ctl.take();

  hub.data(a.ctl, chatIn(longText));
  const got = observer.ctl.take();
  assert.equal(got[64], 0);
  const { sender, text } = chatTextOf(got);
  assert.equal(sender, "P3");
  assert.equal(text, "[Alice] " + "A".repeat(54));
  assert.ok(!text.includes("\ufffd"));
});

/** The names' tests: a hub that knows Vallode as account 1's, and a hunter of theirs, h1. */
function namedHub(clock = { at: 1_000_000 }) {
  const { store, linker } = makeLinker();
  const h1 = "a1".repeat(16);
  const key1 = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put({ ...row(h1, key1, "Vallode"), discordId: "1" });
  const h2 = "b2".repeat(16);
  const key2 = Uint8Array.from({ length: 16 }, (_, k) => k + 50);
  // Someone else who called themselves Vallode on Discord before linking.
  store.put({ ...row(h2, key2, "Vallode"), discordId: "2" });
  const names = new Names([{ name: "Vallode", discordId: "1" }]);
  const hub = new Hub({ flushMs: 0, linker, names, now: () => clock.at });
  return { hub, clock, h1, key1, h2, key2 };
}

/** The names in the village identities and hall cards a PDP socket was sent. */
function namesSent(bytes: Uint8Array): string[] {
  const at = (p: Uint8Array) => (p.length === 96 ? 4 : p[5] === 0x10 && p[6] === 0x64 ? 26 : -1);
  return datagrams(bytes)
    .filter((d) => at(d.payload) >= 0)
    .map((d) =>
      Buffer.from(d.payload.slice(at(d.payload), at(d.payload) + 16))
        .toString("utf16le")
        .replace(/\0+$/, ""),
    );
}

/** A hall card (0x64) with a hunter's name. */
function hallCard(name: string): Uint8Array {
  const out = new Uint8Array(74);
  out.set([0, 0, 0, 0, 1, 0x10, 0x64, 2, 0, 50]);
  out[25] = 0x12;
  out.set(new Uint8Array(Buffer.from(name, "utf16le")), 26);
  return out;
}

const ALL_OF_THEM = new Uint8Array(6).fill(0xff);

/** A player from address `ip`, in `group`. */
function from(hub: Hub, n: number, group: string, ip: string, nick: string, port = LINK_PORT) {
  const ctl = new FakeLink();
  ctl.ip = ip;
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(n), nick));
  hub.data(ctl, connect(group));
  const po = new FakeLink();
  po.ip = ip;
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(n), port));
  return { ctl, po };
}

test("names: in the village, a protected name shows as Hunter until its owner proves it", () => {
  const { hub, h1, key1, h2, key2 } = namedHub();
  const a = player(hub, 1);
  const b = player(hub, 2);
  hub.data(b.po, pdp(ALL_OF_THEM, LINK_PORT, statePacket(1, 1, 1, 0, 0)));
  const identity = () => {
    hub.data(a.po, pdp(ALL_OF_THEM, LINK_PORT, identityPacket("VaIlode")));
    return namesSent(b.po.take());
  };
  a.po.take();
  b.po.take();
  assert.deepEqual(identity(), ["Hunter"]);
  prove(hub, a.po, mac(1), h2, key2);
  assert.deepEqual(identity(), [], "another account's hunter changes nothing");
  prove(hub, a.po, mac(1), h1, key1);
  assert.deepEqual(identity(), ["VaIlode"], "their own, sent at once as it changed");
});

test("names: a hall's cards are renamed, and an owner just proven at the address is known at once", () => {
  const { hub, h1, key1 } = namedHub();
  const b = from(hub, 2, "MHP2Q000", "9.9.9.9", "B");
  const card = (po: FakeLink) => {
    b.po.take();
    hub.data(po, pdp(ALL_OF_THEM, LINK_PORT, hallCard("Vallode")));
    return namesSent(b.po.take());
  };
  const village = from(hub, 1, "POKKE", "1.1.1.1", "A");
  prove(hub, village.po, mac(1), h1, key1);
  hub.closed(village.po);
  hub.closed(village.ctl);
  // The hall is a new login, which gives its name before it can prove itself.
  const hall = from(hub, 1, "MHP2Q000", "1.1.1.1", "A");
  assert.deepEqual(card(hall.po), ["Vallode"]);
  hub.closed(hall.po);
  hub.closed(hall.ctl);
  // Another address with the owner's MAC has no such credit.
  const copy = from(hub, 1, "MHP2Q000", "6.6.6.6", "A");
  assert.deepEqual(card(copy.po), ["Hunter"]);
});

test("names: a quest's host passes on the real owner's name, and nobody else's", () => {
  const { hub, h1, key1 } = namedHub();
  const host = from(hub, 1, "MHP2Q000", "1.1.1.1", "A");
  const owner = from(hub, 2, "MHP2Q000", "2.2.2.2", "B");
  from(hub, 3, "MHP2Q000", "3.3.3.3", "C");
  from(hub, 4, "MHP2Q001", "4.4.4.4", "D");
  const told = (of: number) => {
    const p = new Uint8Array(58);
    p.set([0, 0, 0, 0, 1, 0x10, 0x66, 8, 0, 34]);
    p.set(mac(of), 26);
    p[35] = 0x12;
    p.set(new Uint8Array(Buffer.from("Vallode", "utf16le")), 36);
    owner.po.take();
    hub.data(host.po, pdp(ALL_OF_THEM, LINK_PORT, p));
    const got = datagrams(owner.po.take())[0]!.payload;
    return Buffer.from(got.slice(36, 56)).toString("utf16le").replace(/\0+$/, "");
  };
  assert.equal(told(2), "Hunter", "not proven yet");
  prove(hub, owner.po, mac(2), h1, key1);
  assert.equal(told(2), "Vallode");
  assert.equal(told(3), "Hunter");
  assert.equal(told(1), "Hunter", "the host's own");
  assert.equal(told(4), "Hunter", "someone in another hall");
  assert.equal(told(9), "Hunter", "nobody online");
});

test("names: on a shared MAC, the name is only its owner's, whichever of them logged in last", () => {
  for (const ownerFirst of [true, false]) {
    const { hub, h1, key1 } = namedHub();
    const b = from(hub, 2, "MHP2Q000", "9.9.9.9", "B");
    // A port each, or the second's socket would take the place of the first's.
    const join = (ip: string, port: number) => from(hub, 1, "MHP2Q000", ip, "A", port);
    const first = join(ownerFirst ? "1.1.1.1" : "6.6.6.6", LINK_PORT);
    const second = join(ownerFirst ? "6.6.6.6" : "1.1.1.1", SHARED_PORT);
    const [owner, other] = ownerFirst ? [first, second] : [second, first];
    prove(hub, owner.po, mac(1), h1, key1);
    const card = (po: FakeLink) => {
      b.po.take();
      hub.data(po, pdp(ALL_OF_THEM, LINK_PORT, hallCard("Vallode")));
      return namesSent(b.po.take());
    };
    assert.deepEqual(card(owner.po), ["Vallode"], `owner first: ${ownerFirst}`);
    assert.deepEqual(card(other.po), ["Hunter"], `owner first: ${ownerFirst}`);
  }
});

test("names: that credit ends: after VOUCH_MS, and once the hunter is unlinked", () => {
  for (const end of ["time", "unlink"]) {
    const { hub, clock, h1, key1 } = namedHub();
    const b = from(hub, 2, "MHP2Q000", "9.9.9.9", "B");
    const village = from(hub, 1, "POKKE", "1.1.1.1", "A");
    prove(hub, village.po, mac(1), h1, key1);
    hub.closed(village.po);
    hub.closed(village.ctl);
    if (end === "time") clock.at += 6 * 60 * 60 * 1000;
    else coreOf(hub).options.linker!.unlink("1", h1);
    const hall = from(hub, 1, "MHP2Q000", "1.1.1.1", "A");
    b.po.take();
    hub.data(hall.po, pdp(ALL_OF_THEM, LINK_PORT, hallCard("Vallode")));
    assert.deepEqual(namesSent(b.po.take()), ["Hunter"], end);
  }
});

test("names: chat has no protected nickname, tag or typed tag but the owner's", () => {
  const { hub, h1, key1, h2, key2 } = namedHub();
  const b = player(hub, 2, "POKKE");
  const fake = from(hub, 3, "POKKE", "3.3.3.3", "Server");
  const owner = from(hub, 1, "POKKE", "1.1.1.1", "Vallode");
  const said = (who: { ctl: FakeLink }, words: string) => {
    b.ctl.take();
    hub.data(who.ctl, chatIn(words));
    return chatTextOf(b.ctl.take());
  };
  assert.deepEqual(said(fake, "[Vallode] hi"), { sender: "Hunter", text: "(Vallode) hi" });
  prove(hub, fake.po, mac(3), h2, key2);
  assert.deepEqual(said(fake, "hi"), { sender: "Hunter", text: "hi" }, "no [Vallode] tag");
  assert.deepEqual(said(owner, "hi"), { sender: "Hunter", text: "hi" }, "not proven yet");
  prove(hub, owner.po, mac(1), h1, key1);
  assert.deepEqual(said(owner, "hi"), { sender: "Vallode", text: "[Vallode] hi" });
});

test("names: a player shown as Hunter is told so, once, after an owner would have proven it", () => {
  const { hub, clock } = namedHub();
  const a = player(hub, 1);
  const told = () => {
    a.ctl.take();
    hub.data(a.po, pdp(ALL_OF_THEM, LINK_PORT, identityPacket("Vallode")));
    return a.ctl.take().length > 0;
  };
  assert.equal(told(), false);
  clock.at += 30_000;
  assert.equal(told(), true);
  clock.at += 1000;
  assert.equal(told(), false);
});

/** A MAC two players share, each at an address and with a linked hunter of their own. */
function sharing() {
  const { store, linker } = makeLinker();
  const people = {
    alice: { ip: "10.0.0.1", hunter: "a1".repeat(16), key: new Uint8Array(16).fill(1) },
    bob: { ip: "10.0.0.2", hunter: "b2".repeat(16), key: new Uint8Array(16).fill(2) },
  };
  store.put(row(people.alice.hunter, people.alice.key, "Alice"));
  store.put(row(people.bob.hunter, people.bob.key, "Bob"));
  const hub = new Hub({ flushMs: 0, linker });
  const open = (kind: "ctl" | "po", ip: string, first: Uint8Array) => {
    const link = new FakeLink();
    link.ip = ip;
    hub.open(kind, link);
    hub.data(link, first);
    return link;
  };
  const logIn = (who: keyof typeof people, group: string) => {
    const ctl = open("ctl", people[who].ip, login(mac(1), who));
    hub.data(ctl, connect(group));
    return ctl;
  };
  return { hub, people, open, logIn };
}

test("on a shared MAC, a hunter proven from the older login's address is that login's, not the newer's", () => {
  const { hub, people, open, logIn } = sharing();
  const { alice, bob } = people;
  logIn("bob", "POKKE");
  const his = open("po", bob.ip, init(INIT_PDP, mac(1), LINK_PORT));
  const hers = logIn("alice", hallGroup(0));
  assert.equal(prove(hub, his, mac(1), bob.hunter, bob.key).length, 1, "still answered");
  assert.deepEqual(hub.linkedOnline(), [], "Alice isn't Bob");
  // Alice proves her own; Bob again after her changes nothing of hers.
  const socket = open("po", alice.ip, init(INIT_PDP, mac(1), SHARED_PORT));
  prove(hub, socket, mac(1), alice.hunter, alice.key);
  prove(hub, his, mac(1), bob.hunter, bob.key);
  assert.deepEqual(hub.linkedOnline(), [{ hunter: alice.hunter, group: hallGroup(0) }]);
  // Alice gone, Bob has the MAC back, and is who he proved to be.
  hub.closed(hers);
  assert.deepEqual(hub.linkedOnline(), [{ hunter: bob.hunter, group: "POKKE" }]);
});

test("on a shared MAC, both hear of it whichever of them proves their hunter last", () => {
  const { hub, people, open, logIn } = sharing();
  const { alice, bob } = people;
  const his = logIn("bob", "POKKE");
  const hisSocket = open("po", bob.ip, init(INIT_PDP, mac(1), LINK_PORT));
  const hers = logIn("alice", "HALL01");
  const herSocket = open("po", alice.ip, init(INIT_PDP, mac(1), SHARED_PORT));
  prove(hub, herSocket, mac(1), alice.hunter, alice.key);
  his.take();
  hers.take();
  prove(hub, hisSocket, mac(1), bob.hunter, bob.key);
  for (const ctl of [his, hers]) assert.equal(ctl.take()[0], OPCODE_CHAT);
});

test("on a shared MAC, a socket from an address no login has proves the newest login's hunter", () => {
  // A carrier may give each connection an address of its own.
  const { hub, people, open, logIn } = sharing();
  logIn("bob", "POKKE");
  logIn("alice", hallGroup(0));
  const socket = open("po", "10.0.0.3", init(INIT_PDP, mac(1), LINK_PORT));
  prove(hub, socket, mac(1), people.alice.hunter, people.alice.key);
  assert.deepEqual(hub.linkedOnline(), [{ hunter: people.alice.hunter, group: hallGroup(0) }]);
});

test("a player's link packets past LINKS_PER_SECOND get no answer and no line in the log", () => {
  let now = 1000;
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  const linker = new Linker({ store: new MemoryStore(), now: () => now, log });
  const hub = new Hub({ flushMs: 0, linker, now: () => now });
  const a = player(hub, 1);
  const b = player(hub, 2);
  // A second socket of A's shares its count.
  const more = new FakeLink();
  hub.open("po", more);
  hub.data(more, init(INIT_PDP, mac(1), LINK_PORT + 1));
  const packet = pdp(BEACON_BSSID, LINK_PORT, hello(new Uint8Array(ID_LEN).fill(9)));
  for (let k = 0; k < 50; k++) for (const po of [a.po, more]) hub.data(po, packet);
  assert.equal(datagrams(a.po.take()).length + datagrams(more.take()).length, LINKS_PER_SECOND);
  assert.equal(lines.length, LINKS_PER_SECOND);
  assert.equal(a.po.closedWith, undefined);
  hub.data(b.po, packet);
  assert.equal(datagrams(b.po.take()).length, 1, "another player has their own");
  now += 1000;
  hub.data(a.po, packet);
  assert.equal(datagrams(a.po.take()).length, 1, "the next second is a new one");
});

test("where a hunter in a hall walks (MOV1) doesn't use up their link packets", () => {
  const linker = new Linker({ store: new MemoryStore(), now: () => 1000 });
  const hub = new Hub({ flushMs: 0, linker, now: () => 1000 });
  const a = player(hub, 1);
  const move = new Uint8Array(20);
  move.set(new TextEncoder().encode("MOV1"));
  for (let k = 0; k < 15; k++) hub.data(a.po, pdp(BEACON_BSSID, SHARED_PORT, move));
  assert.equal(a.po.take().length, 0);
  hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, hello(new Uint8Array(ID_LEN).fill(9))));
  assert.equal(datagrams(a.po.take()).length, 1);
});

test("HUNTs have a count of their own, HUNTS_PER_SECOND, which other link packets don't use up", () => {
  const { store, linker } = wired();
  const hunter = "a1".repeat(16);
  const key = new Uint8Array(16).fill(1);
  store.put(row(hunter, key, "Alice"));
  const hub = new Hub({ flushMs: 0, linker, now: () => 1000 });
  const a = player(hub, 1);
  prove(hub, a.po, mac(1), hunter, key);
  const hi = pdp(BEACON_BSSID, LINK_PORT, hello(bytesOf(hunter)));
  for (let k = 0; k < LINKS_PER_SECOND; k++) hub.data(a.po, hi);
  a.po.take();
  hub.data(a.po, hi);
  assert.equal(a.po.take().length, 0, "past its limit");
  for (let k = 0; k < HUNTS_PER_SECOND + 5; k++)
    hub.data(a.po, pdp(BEACON_BSSID, LINK_PORT, huntOf(hunter, k + 1)));
  const acks = datagrams(a.po.take());
  assert.equal(acks.length, HUNTS_PER_SECOND);
  assert.ok(acks.every((d) => d.payload[4] === HUNT_ACK));
});

test("a ROSTER_ASK in a hall is answered with who's in every hall, two a second; elsewhere it isn't", () => {
  let clock = 10_000;
  const hub = new Hub({ now: () => clock, flushMs: 0 });
  const SHARED = 20109;
  const disc = (n: number, group: string, product = "WHST00002") =>
    player(hub, n, group, SHARED, product);
  const a = disc(1, hallGroup(4));
  disc(2, hallGroup(4));
  const many = Array.from({ length: 40 }, (_, n) => disc(10 + n, hallGroup(10 + (n >> 3))));
  const village = disc(90, "POKKE");
  for (const p of [a, ...many, village]) p.po.take();
  const ask = linkPacket(ROSTER_ASK, ROSTER_ASK_SIZE);
  ask[HEADER] = 9;
  const send = (p: typeof a) => {
    hub.data(p.po, pdp(BEACON_BSSID, SHARED, ask));
    return datagrams(p.po.take());
  };

  const got = send(a);
  // 42 hunters' two entries and the header: 85, in parts of 72.
  assert.deepEqual(
    got.map((d) => [...d.payload.subarray(4, HEADER + 4)]),
    [
      [ROSTER, 0, 0, 0, 9, 0, 2, 72],
      [ROSTER, 0, 0, 0, 9, 1, 2, 13],
    ],
  );
  for (const d of got) {
    assert.deepEqual(d.mac, BEACON_BSSID);
    assert.equal(d.port, SHARED);
    assert.equal(d.payload.length, HEADER + 4 + d.payload[HEADER + 3]! * 14);
  }
  // The first hunter in hall 4, then the header: halls 4 and 10 to 14, 42 hunters.
  assert.deepEqual([...got[0]!.payload.subarray(HEADER + 12, HEADER + 18)], [6, 4, 0, 0, 0, 0x57]);
  const last = got[1]!.payload.subarray(-14);
  assert.equal(Buffer.from(last.subarray(0, 8)).toString(), "WHSTHALL");
  assert.deepEqual([...last.subarray(8)], [6, 0xff, 0x10, 0x7c, 0, 42]);

  assert.equal(send(a).length, 2);
  assert.equal(send(a).length, 0, "a third in the second");
  clock += 1000;
  assert.equal(send(a).length, 2);
  // Past the 64 it names, how many are in each hall comes after them.
  for (let n = 0; n < 24; n++) disc(100 + n, hallGroup(15 + (n >> 3)));
  clock += 1000;
  a.po.take();
  const counts = send(a).at(-1)!.payload.subarray(-14);
  assert.deepEqual([...counts], [0, 0, 2, 0, 0, 0x88, 0x88, 0x88, 6, 0xfe, 0x88, 0, 0, 0]);
  assert.equal(send(village).length, 0, "the village scans");
  hub.data(a.po, pdp(BEACON_BSSID, SHARED, ask.subarray(0, ROSTER_ASK_SIZE - 1)));
  assert.equal(a.po.take().length, 0, "too short");
});

test("on a shared MAC, a ROSTER_ASK is answered for the login at its own address", () => {
  const hub = new Hub({ flushMs: 0 });
  const disc = (ip: string, group: string) => {
    const link = (kind: "ctl" | "po", ...sent: Uint8Array[]) => {
      const l = new FakeLink();
      l.ip = ip;
      hub.open(kind, l);
      for (const s of sent) hub.data(l, s);
      return l;
    };
    link("ctl", login(mac(1), ip, "WHST00002"), connect(group));
    return link("po", init(INIT_PDP, mac(1), 20109));
  };
  const ask = pdp(BEACON_BSSID, 20109, linkPacket(ROSTER_ASK, ROSTER_ASK_SIZE));
  const inHall = disc("10.0.0.1", hallGroup(4));
  hub.data(inHall, ask);
  assert.equal(datagrams(inHall.take()).length, 1);
  // The newer login on the MAC, in the village.
  disc("10.0.0.2", "POKKE");
  // The newer login's socket took the port: the first player's PPSSPP opens it again.
  const again = new FakeLink();
  again.ip = "10.0.0.1";
  hub.open("po", again);
  hub.data(again, init(INIT_PDP, mac(1), 20109));
  again.take();
  hub.data(again, ask);
  assert.equal(datagrams(again.take()).length, 1);
});
