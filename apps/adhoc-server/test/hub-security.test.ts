import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HUNTS_PER_SECOND,
  Hub,
  type HubOptions,
  IN_USE,
  JOINS,
  JOINS_PER_ADDRESS,
  LOGINS_PER_ADDRESS,
  LOG_ADDRESS_LINES,
  LOG_ADDRESS_SHARE,
  LOG_LINES,
  LOG_STRANGER_LINES,
  MAX_BROADCAST_CHARGE,
  MAX_GROUP_PER_ADDRESS,
  MAX_STRANGERS,
  NO_RELAY_MS,
  PDP_ADDRESS_SHARE,
  PDP_BYTES,
  PDP_PACKETS,
  REMEMBERED_MAX,
  type Link,
} from "../src/hub.js";
import {
  BEACON_BSSID,
  HUB_MAC,
  INIT_PDP,
  INIT_PTP_ACCEPT,
  INIT_PTP_CONNECT,
  INIT_PTP_LISTEN,
  NICKNAME_LEN,
  OPCODE_CONNECT,
  OPCODE_DISCONNECT,
  OPCODE_LOGIN,
  macKey,
} from "../src/protocol.js";
import { identityPacket, statePacket } from "../src/ghost.js";
import { Names } from "../src/names.js";
import {
  CHALLENGE,
  ENTER,
  ENTER_SIZE,
  HEADER,
  HELLO,
  ID_LEN,
  LINK_PORT,
  Linker,
  MemoryStore,
  PROOF,
  packet,
} from "../src/link.js";
import { siphash24 } from "../src/siphash.js";
import { PACT, PACT_PORT, PACT_SIZE, PACT_STATE, PACT_VERSION, Pacts } from "../src/pacts.js";
import { SOUL, SOUL_SIZE, SOUL_VERSION, Souls } from "../src/souls.js";
import { HST2, QuestLog } from "../src/quest-log.js";
import { CONTROL, encodeFrame } from "../src/peer-wire.js";
import { HOME } from "../src/peers.js";
import { HUNT, HUNT_SIZE, STORED, ackPacket } from "../src/hunts.js";
import { Clock, World } from "./linked.js";
import type { Conn } from "../src/hub/conn.js";
import { CROWD } from "../src/hub/constants.js";
import { RETURN_MS } from "../src/hub/seats.js";
import { coreOf } from "./core-of.js";

// Helpers.

const STALE_LOGIN_MS = 10_000;
const HOUR_MS = 60 * 60 * 1000;
const VOUCH_MS = 6 * HOUR_MS;
const WELCOME_MS = 24 * HOUR_MS;
const NAME_TAKEN_MS = 30_000;
const BROADCAST_MAC = new Uint8Array(6).fill(0xff);

class ManualClock {
  now = 1_000_000;
  readonly timers = new Map<number, { at: number; fn: () => void }>();
  private next = 0;

  setTimer = (fn: () => void, ms: number): number => {
    const id = ++this.next;
    this.timers.set(id, { at: this.now + Math.max(0, ms), fn });
    return id;
  };

  clearTimer = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };

  /** Advances the clock without running timers. */
  tick(ms: number): void {
    this.now += ms;
  }

  /** Advances the clock and runs each timer that comes due. */
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.timers]
        .filter(([, t]) => t.at <= end)
        .sort(([, a], [, b]) => a.at - b.at)[0];
      if (!due) break;
      this.timers.delete(due[0]);
      this.now = Math.max(this.now, due[1].at);
      due[1].fn();
    }
    this.now = end;
  }

  options(extra: Partial<HubOptions> = {}): HubOptions {
    return {
      flushMs: 0,
      now: () => this.now,
      setTimer: this.setTimer,
      clearTimer: this.clearTimer,
      ...extra,
    };
  }
}

class FakeLink implements Link {
  got: Uint8Array[] = [];
  closedWith?: string;

  constructor(public ip?: string) {}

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

class NullLink implements Link {
  closedWith?: string;
  sends = 0;

  constructor(public ip?: string) {}

  send(_data: Uint8Array) {
    this.sends++;
  }

  close(reason: string) {
    this.closedWith = reason;
  }
}

class CountLink implements Link {
  closedWith?: string;
  sends = 0;

  constructor(public ip?: string) {}

  send(_data: Uint8Array) {
    this.sends++;
  }

  close(reason: string) {
    this.closedWith = reason;
  }
}

function mac(n: number): Uint8Array {
  return Uint8Array.of(0x02, 0, 0, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
}

const keyOf = (n: number) => macKey(mac(n));

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function login(m: Uint8Array, name: string, product = "ULES01213"): Uint8Array {
  const out = new Uint8Array(144);
  out[0] = OPCODE_LOGIN;
  out.set(m, 1);
  out.set(ascii(name), 7);
  out.set(ascii(product), 135);
  return out;
}

function connect(group: string): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = OPCODE_CONNECT;
  out.set(ascii(group), 1);
  return out;
}

function init(
  type: number,
  src: Uint8Array,
  sport: number,
  dst: Uint8Array = new Uint8Array(6),
  dport = 0,
): Uint8Array {
  const out = new Uint8Array(24);
  const view = new DataView(out.buffer);
  view.setInt32(0, type, true);
  out.set(src, 4);
  view.setUint16(12, sport, true);
  out.set(dst, 14);
  view.setUint16(22, dport, true);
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
  mac: string;
  port: number;
  payload: Uint8Array;
}

function datagrams(bytes: Uint8Array): Datagram[] {
  const out: Datagram[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let at = 0; at + 14 <= bytes.length;) {
    const size = view.getUint32(at + 10, true);
    out.push({
      mac: macKey(bytes, at),
      port: view.getUint16(at + 8, true),
      payload: bytes.slice(at + 14, at + 14 + size),
    });
    at += 14 + size;
  }
  return out;
}

/** Server chat lines in what a control link got since the last call. */
function serverSaid(link: FakeLink): string[] {
  const bytes = Buffer.from(link.take());
  const out: string[] = [];
  for (let at = 0; (at = bytes.indexOf("Server\0", at)) >= 0; at += 7)
    out.push(bytes.toString("latin1", at - 64, at).replace(/\0+$/, ""));
  return out;
}

function packetName(payload: Uint8Array, at: number, chars: number): string {
  return Buffer.from(payload.subarray(at, at + chars * 2))
    .toString("utf16le")
    .replace(/\0+$/, "");
}

function uniqueGroup(n: number): string {
  return `G${n.toString(36).padStart(7, "0").toUpperCase()}`;
}

function loginCtl(
  hub: Hub,
  n: number,
  ip?: string,
  group?: string,
  product = "ULES01213",
  name = `P${n}`,
): FakeLink {
  const ctl = new FakeLink(ip);
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(n), name, product));
  if (group !== undefined) hub.data(ctl, connect(group));
  return ctl;
}

function pdpLink(hub: Hub, n: number, ip: string | undefined, port = 20100): FakeLink {
  const po = new FakeLink(ip);
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(n), port));
  return po;
}

function player(
  hub: Hub,
  n: number,
  {
    ip,
    group,
    port = 20100,
    product = "ULES01213",
    name = `P${n}`,
  }: { ip?: string; group?: string; port?: number; product?: string; name?: string } = {},
) {
  const ctl = loginCtl(hub, n, ip, group, product, name);
  const po = pdpLink(hub, n, ip, port);
  return { ctl, po };
}

function countPlayer(hub: Hub, n: number, ip?: string, product = "ULES01213"): CountLink {
  const ctl = new FakeLink(ip);
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(n), `P${n}`, product));
  const po = new CountLink(ip);
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(n), 20100));
  return po;
}

function countGroupPlayer(hub: Hub, n: number, group: string): CountLink {
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(n), `P${n}`));
  hub.data(ctl, connect(group));
  const po = new CountLink();
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(n), 20100));
  return po;
}

/** One login, then closed, for the LRU tests. */
function oneLogin(hub: Hub, n: number, product = "ULES01213"): NullLink {
  const link = new NullLink();
  hub.open("ctl", link);
  hub.data(link, login(mac(n), "P", product));
  hub.closed(link);
  return link;
}

function connOf(hub: Hub, link: Link): Conn {
  return coreOf(hub).registry.conns.get(link)!;
}

function makeLinker(clock: ManualClock, discordId = "1", discordName = "Alice") {
  const store = new MemoryStore();
  const hunter = "a1".repeat(16);
  const key = Uint8Array.from({ length: 16 }, (_, k) => k + 1);
  store.put({
    id: hunter,
    key,
    discordId,
    saveName: "Save",
    discordName,
    linkedAt: 0,
    lastSeen: 0,
  });
  const linker = new Linker({
    store,
    now: () => clock.now,
    random: (n) => new Uint8Array(n).fill(0x20),
  });
  return { store, linker, hunter, key };
}

function prove(
  hub: Hub,
  po: FakeLink,
  from: Uint8Array,
  idHex: string,
  key: Uint8Array,
  port = LINK_PORT,
): Datagram[] {
  const id = Uint8Array.from(Buffer.from(idHex, "hex"));
  const hello = packet(HELLO, HEADER + ID_LEN + 10 * 2).out;
  hello.set(id, HEADER);
  hub.data(po, pdp(BEACON_BSSID, port, hello));
  const challenge = datagrams(po.take())[0];
  assert.ok(challenge);
  assert.equal(challenge.payload[4], CHALLENGE);
  const nonce = challenge.payload.subarray(HEADER, HEADER + 16);
  const proofPacket = packet(PROOF, HEADER + ID_LEN + 8).out;
  proofPacket.set(id, HEADER);
  const message = new Uint8Array(16 + 6);
  message.set(nonce);
  message.set(from, 16);
  proofPacket.set(siphash24(key, message), HEADER + ID_LEN);
  hub.data(po, pdp(BEACON_BSSID, port, proofPacket));
  return datagrams(po.take());
}

function pactPacket(quest: number, votes: number): Uint8Array {
  const { out, view } = packet(PACT, PACT_SIZE);
  view.setUint16(HEADER, quest, true);
  out[HEADER + 3] = PACT_VERSION;
  view.setUint32(HEADER + 4, 3, true);
  out[HEADER + 8] = votes;
  return out;
}

function soulPacket(seed: number, sum: number): Uint8Array {
  const { out, view } = packet(SOUL, SOUL_SIZE);
  view.setUint32(HEADER, seed, true);
  view.setInt32(HEADER + 4, sum, true);
  out[HEADER + 8] = SOUL_VERSION;
  return out;
}

function questStatsPacket(): Uint8Array {
  const out = new Uint8Array(32 + 40 * 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, HST2, true);
  view.setUint16(4, 3103, true);
  view.setUint32(32, 30 * 30, true);
  return out;
}

function hallPacket(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(24 + body.length);
  out.set([0, 0, 0, 0, 0x01, 0x10, type, 0x02], 0);
  out[8] = body.length >> 8;
  out[9] = body.length & 0xff;
  out.set(BROADCAST_MAC, 14);
  out.set(body, 24);
  return out;
}

function hallCard(name: string): Uint8Array {
  const body = new Uint8Array(50);
  body[1] = 0x12;
  body.set(new Uint8Array(Buffer.from(name, "utf16le")), 2);
  return hallPacket(0x64, body);
}

function hallState(value: number): Uint8Array {
  const body = new Uint8Array(162);
  body[161] = value;
  return hallPacket(0x61, body);
}

// 1. Relay MAC hijacking, socket eviction and protected names.

test("speaksFor: a relay socket from the login's address or from no address speaks for it", () => {
  const hub = new Hub(new ManualClock().options());
  loginCtl(hub, 1, "10.0.0.1", "POKKE");
  const b = player(hub, 2, { ip: "10.0.0.2", group: "POKKE" });

  // Same address.
  const aPo = pdpLink(hub, 1, "10.0.0.1", 20100);
  assert.equal(aPo.closedWith, undefined);
  hub.data(aPo, pdp(mac(2), 20100, Uint8Array.of(1)));
  assert.deepEqual(
    datagrams(b.po.take()).map((d) => [...d.payload]),
    [[1]],
  );

  // No address.
  loginCtl(hub, 3, "10.0.0.1", "POKKE");
  const cPo = pdpLink(hub, 3, undefined, 20100);
  assert.equal(cPo.closedWith, undefined);
  hub.data(cPo, pdp(mac(2), 20100, Uint8Array.of(2)));
  assert.deepEqual(
    datagrams(b.po.take()).map((d) => [...d.payload]),
    [[2]],
  );
});

test("speaksFor: an address of a login that ended on a shared MAC doesn't speak for the remaining login", () => {
  const hub = new Hub(new ManualClock().options());
  const a = loginCtl(hub, 1, "10.0.0.1", "POKKE");
  const b = loginCtl(hub, 1, "10.0.0.2");
  hub.closed(b);
  assert.equal(connOf(hub, a).relayHere, false);

  const c = player(hub, 2, { ip: "10.0.0.3", group: "POKKE" });
  const po = new FakeLink("10.0.0.2");
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(1), 20100));
  assert.equal(po.closedWith, undefined, "it waits for a login of its own");
  hub.data(po, pdp(BROADCAST_MAC, 20100, Uint8Array.of(9)));
  assert.equal(c.po.take().length, 0);
  assert.equal(hub.stats().clients[keyOf(1)]!.relays, 0);
});

test("on a shared MAC, another open login's address doesn't speak for the first login", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const b = loginCtl(hub, 1, "10.0.0.2");
  const a = loginCtl(hub, 1, "10.0.0.1", "MHP2Q000");
  const aLogin = connOf(hub, a);
  assert.equal(aLogin.relayHere, false);

  const bPo = pdpLink(hub, 1, "10.0.0.2", 20105);
  assert.equal(connOf(hub, bPo).mac, keyOf(1));
  hub.data(bPo, pdp(BROADCAST_MAC, 20000, hallCard("Spoof")));
  assert.equal(aLogin.hallName, undefined);
  assert.equal(hub.stats().clients[keyOf(1)]!.character, undefined);
  assert.equal(connOf(hub, b).relayHere, true);
});

test("carrier NAT: a relay socket from another address works after the player's own opens too, beside it", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const a = loginCtl(hub, 1, "10.0.0.1");
  loginCtl(hub, 2, "10.0.0.3");

  const listener = new FakeLink("10.0.0.3");
  hub.open("po", listener);
  hub.data(listener, init(INIT_PTP_LISTEN, mac(2), 4000));
  assert.equal(listener.closedWith, undefined);

  // Another address speaks for the login before its own relay socket opens.
  const early = pdpLink(hub, 1, "10.0.0.2", 20100);
  assert.equal(early.closedWith, undefined);
  assert.equal(connOf(hub, early).mac, keyOf(1));

  // A paired PTP connection from the other address.
  const ptp = new FakeLink("10.0.0.2");
  hub.open("po", ptp);
  hub.data(ptp, init(INIT_PTP_CONNECT, mac(1), 4001, mac(2), 4000));
  assert.equal(listener.take().length, 10);
  const accept = new FakeLink("10.0.0.3");
  hub.open("po", accept);
  hub.data(accept, init(INIT_PTP_ACCEPT, mac(2), 4000, mac(1), 4001));
  assert.equal(connOf(hub, ptp).mode, "ptp");
  assert.equal(connOf(hub, accept).mode, "ptp");
  assert.ok(ptp.take().length > 0);
  assert.ok(accept.take().length > 0);

  // The player's own relay socket opens.
  const own = pdpLink(hub, 1, "10.0.0.1", 20102);
  assert.equal(own.closedWith, undefined);
  assert.equal(connOf(hub, a).relayHere, true);
  assert.equal(early.closedWith, undefined, "nothing from the player's own address wants its port");
  assert.equal(ptp.closedWith, undefined, "paired PTP is kept");

  // The paired PTP connection still relays.
  hub.data(ptp, Uint8Array.of(4, 0, 0, 0, 1, 2));
  assert.deepEqual(accept.take(), Uint8Array.of(4, 0, 0, 0, 1, 2));

  // A new socket from the other address is let in as well.
  const late = pdpLink(hub, 1, "10.0.0.2", 20103);
  assert.equal(late.closedWith, undefined);
  assert.equal(connOf(hub, late).mode, "pdp");
});

test("port takeover: refused (PDP: kept waiting) while the old address's login is live; stale login allows replacement for PDP and PTP", () => {
  const shared = () => {
    const clock = new ManualClock();
    const hub = new Hub(clock.options());
    loginCtl(hub, 1, "10.0.0.1");
    loginCtl(hub, 1, "10.0.0.2");
    return { clock, hub };
  };

  // PDP socket.
  {
    const { clock, hub } = shared();
    const old = pdpLink(hub, 1, "10.0.0.1", 20100);
    assert.equal(old.closedWith, undefined);
    const rival = pdpLink(hub, 1, "10.0.0.2", 20100);
    assert.equal(rival.closedWith, undefined);
    assert.equal(connOf(hub, rival).mode, "rival");
    assert.equal(old.closedWith, undefined);
    clock.tick(STALE_LOGIN_MS);
    const takeover = pdpLink(hub, 1, "10.0.0.2", 20100);
    assert.equal(takeover.closedWith, undefined);
    assert.equal(old.closedWith, "replaced");
  }

  // PTP listener.
  {
    const { clock, hub } = shared();
    const old = new FakeLink("10.0.0.1");
    hub.open("po", old);
    hub.data(old, init(INIT_PTP_LISTEN, mac(1), 4000));
    assert.equal(old.closedWith, undefined);
    const rival = new FakeLink("10.0.0.2");
    hub.open("po", rival);
    hub.data(rival, init(INIT_PTP_LISTEN, mac(1), 4000));
    assert.equal(rival.closedWith, IN_USE);
    assert.equal(old.closedWith, undefined);
    clock.tick(STALE_LOGIN_MS);
    const takeover = new FakeLink("10.0.0.2");
    hub.open("po", takeover);
    hub.data(takeover, init(INIT_PTP_LISTEN, mac(1), 4000));
    assert.equal(takeover.closedWith, undefined);
    assert.equal(old.closedWith, "replaced");
    assert.equal(connOf(hub, takeover).mode, "listen");
  }

  // PTP connect.
  {
    const { clock, hub } = shared();
    loginCtl(hub, 2, "10.0.0.3");
    const listener = new FakeLink("10.0.0.3");
    hub.open("po", listener);
    hub.data(listener, init(INIT_PTP_LISTEN, mac(2), 30));
    const old = new FakeLink("10.0.0.1");
    hub.open("po", old);
    hub.data(old, init(INIT_PTP_CONNECT, mac(1), 4000, mac(2), 30));
    assert.equal(listener.take().length, 10);
    const rival = new FakeLink("10.0.0.2");
    hub.open("po", rival);
    hub.data(rival, init(INIT_PTP_CONNECT, mac(1), 4000, mac(2), 30));
    assert.equal(rival.closedWith, IN_USE);
    assert.equal(old.closedWith, undefined);
    clock.tick(STALE_LOGIN_MS);
    const takeover = new FakeLink("10.0.0.2");
    hub.open("po", takeover);
    hub.data(takeover, init(INIT_PTP_CONNECT, mac(1), 4000, mac(2), 30));
    assert.equal(takeover.closedWith, undefined);
    assert.equal(old.closedWith, "replaced");
    assert.equal(listener.take().length, 10);
    assert.equal(connOf(hub, takeover).mode, "connect");
  }

  // PTP accept.
  {
    const { clock, hub } = shared();
    loginCtl(hub, 2, "10.0.0.3");
    const listener = new FakeLink("10.0.0.1");
    hub.open("po", listener);
    hub.data(listener, init(INIT_PTP_LISTEN, mac(1), 4000));
    assert.equal(listener.closedWith, undefined);
    const connect = new FakeLink("10.0.0.3");
    hub.open("po", connect);
    hub.data(connect, init(INIT_PTP_CONNECT, mac(2), 5000, mac(1), 4000));
    assert.equal(listener.take().length, 10);
    const rival = new FakeLink("10.0.0.2");
    hub.open("po", rival);
    hub.data(rival, init(INIT_PTP_ACCEPT, mac(1), 4000, mac(2), 5000));
    assert.equal(rival.closedWith, IN_USE);
    assert.equal(connect.closedWith, undefined);
    clock.tick(STALE_LOGIN_MS);
    const takeover = new FakeLink("10.0.0.2");
    hub.open("po", takeover);
    hub.data(takeover, init(INIT_PTP_ACCEPT, mac(1), 4000, mac(2), 5000));
    assert.equal(takeover.closedWith, undefined);
    assert.equal(connOf(hub, connect).mode, "ptp");
    assert.equal(connOf(hub, takeover).mode, "ptp");
  }
});

test("port takeover: another address succeeds once the old login is closed", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  loginCtl(hub, 1, "10.0.0.2");
  const a = loginCtl(hub, 1, "10.0.0.1");

  const oldPdp = pdpLink(hub, 1, "10.0.0.1", 20100);
  const oldListen = new FakeLink("10.0.0.1");
  hub.open("po", oldListen);
  hub.data(oldListen, init(INIT_PTP_LISTEN, mac(1), 4000));
  hub.closed(a);
  assert.equal(oldPdp.closedWith, "its login ended");
  assert.equal(oldListen.closedWith, "its login ended");

  const nextPdp = pdpLink(hub, 1, "10.0.0.2", 20100);
  assert.equal(nextPdp.closedWith, undefined);
  assert.equal(connOf(hub, nextPdp).mode, "pdp");
  const nextListen = new FakeLink("10.0.0.2");
  hub.open("po", nextListen);
  hub.data(nextListen, init(INIT_PTP_LISTEN, mac(1), 4000));
  assert.equal(nextListen.closedWith, undefined);
  assert.equal(connOf(hub, nextListen).mode, "listen");
});

test("on a shared MAC, a login's relay packets cannot spoof pact, soul, link, hall or quest for the login on another address", () => {
  const clock = new ManualClock();
  const pacts = new Pacts({ now: () => clock.now });
  const souls = new Souls();
  const quests = new QuestLog({ now: () => clock.now });
  const store = new MemoryStore();
  const linker = new Linker({
    store,
    now: () => clock.now,
    random: (n) => new Uint8Array(n).fill(0x33),
  });
  const hub = new Hub(clock.options({ pacts, souls, quests, linker }));

  const b = loginCtl(hub, 1, "10.0.0.2");
  const a = loginCtl(hub, 1, "10.0.0.1", "MHP2Q000");
  const bPo = pdpLink(hub, 1, "10.0.0.2", 20105);
  const aPo = pdpLink(hub, 1, "10.0.0.1", 20100);
  const aLogin = connOf(hub, a);
  assert.equal(connOf(hub, bPo).mac, keyOf(1));
  assert.equal(connOf(hub, aPo).mac, keyOf(1));
  assert.equal(aLogin.relayHere, true);

  // Pact and Soul: the attacker is not in a hall, so nothing is asked of either.
  hub.data(bPo, pdp(BEACON_BSSID, PACT_PORT, pactPacket(77, 1)));
  assert.equal(pacts.size, 0);
  hub.data(bPo, pdp(BEACON_BSSID, PACT_PORT, soulPacket(5, -100)));
  assert.equal(souls.size, 0);
  // Quest log.
  hub.data(bPo, pdp(BEACON_BSSID, PACT_PORT, questStatsPacket()));
  assert.equal(quests.size, 0);
  // Hall name and state.
  hub.data(bPo, pdp(BROADCAST_MAC, 20000, hallCard("Spoof")));
  hub.data(bPo, pdp(BROADCAST_MAC, 20000, hallState(5)));
  assert.equal(aLogin.hallName, undefined);
  assert.equal(aLogin.hallState, 0);
  // Link: the ENTER packet proves the attacker's own login, never the other address's.
  const started = linker.start("42", "Discord", "token")!;
  const entering = packet(ENTER, ENTER_SIZE).out;
  entering.set(started.buttons, HEADER);
  hub.data(bPo, pdp(BEACON_BSSID, LINK_PORT, entering));
  assert.ok(connOf(hub, b).hunter);
  assert.equal(aLogin.hunter, undefined);
  assert.deepEqual(hub.linkedPresence(), []);
});

test("protected names: a vouched MAC at address A may use the name; address B cannot use A's vouch", () => {
  const clock = new ManualClock();
  const { linker, hunter, key } = makeLinker(clock);
  const names = new Names([{ name: "Vallode", discordId: "1" }]);
  const hub = new Hub(clock.options({ names, linker }));

  const a1Ctl = loginCtl(hub, 1, "10.0.0.1", "POKKE");
  const a1Po = pdpLink(hub, 1, "10.0.0.1", 20100);
  prove(hub, a1Po, mac(1), hunter, key);
  assert.equal(connOf(hub, a1Ctl).hunter, hunter);
  hub.closed(a1Po);
  hub.closed(a1Ctl);

  const spectator = player(hub, 3, { ip: "10.0.0.3", group: "POKKE" });
  hub.data(spectator.po, pdp(BROADCAST_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  spectator.po.take();

  // Same MAC and address, unproven login: the vouch allows the name.
  const a2Ctl = loginCtl(hub, 1, "10.0.0.1", "POKKE");
  const a2Po = pdpLink(hub, 1, "10.0.0.1", 20100);
  assert.equal(connOf(hub, a2Ctl).hunter, undefined);
  hub.data(a2Po, pdp(BROADCAST_MAC, 20100, identityPacket("Vallode")));
  let got = datagrams(spectator.po.take());
  assert.equal(got.length, 1);
  assert.equal(packetName(got[0]!.payload, 4, 10), "Vallode");

  // Same MAC at another address: A's vouch is not theirs.
  const bCtl = loginCtl(hub, 1, "10.0.0.2", "POKKE");
  const bPo = pdpLink(hub, 1, "10.0.0.2", 20001);
  assert.equal(connOf(hub, bCtl).hunter, undefined);
  hub.data(bPo, pdp(BROADCAST_MAC, 20100, identityPacket("Vallode")));
  got = datagrams(spectator.po.take());
  assert.equal(got.length, 1);
  assert.equal(packetName(got[0]!.payload, 4, 10), "Hunter");
});

test("per-MAC socket cap is scoped per MAC and address, so another IP cannot use up a player's slots", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options({ limits: { conns: 100, perIp: 100, perMac: 2 } }));
  loginCtl(hub, 1, "10.0.0.1");
  loginCtl(hub, 1, "10.0.0.2");

  // The attacker at 10.0.0.2 fills only its own (mac, address) slots.
  const attacker1 = pdpLink(hub, 1, "10.0.0.2", 20200);
  const attacker2 = pdpLink(hub, 1, "10.0.0.2", 20201);
  assert.equal(attacker1.closedWith, undefined);
  assert.equal(attacker2.closedWith, undefined);
  const attacker3 = pdpLink(hub, 1, "10.0.0.2", 20202);
  assert.equal(attacker3.closedWith, "too many sockets for one player");

  // The victim at 10.0.0.1 still has its own full cap.
  const victim1 = pdpLink(hub, 1, "10.0.0.1", 20300);
  const victim2 = pdpLink(hub, 1, "10.0.0.1", 20301);
  assert.equal(victim1.closedWith, undefined);
  assert.equal(victim2.closedWith, undefined);
  const victim3 = pdpLink(hub, 1, "10.0.0.1", 20302);
  assert.equal(victim3.closedWith, "too many sockets for one player");
});

test("held relay sockets evict the oldest socket of the address holding the most", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const open = (port: number, ip: string) => {
    const link = new FakeLink(ip);
    hub.open("po", link);
    hub.data(link, init(INIT_PDP, mac(9), port));
    return link;
  };
  const holdAll = () => {
    for (const [id, timer] of [...clock.timers]) {
      clock.timers.delete(id);
      timer.fn();
    }
  };
  // Two sockets from the second address come first, then six from the first.
  const few = [open(20200, "2.2.2.2"), open(20201, "2.2.2.2")];
  const many = Array.from({ length: 6 }, (_, k) => open(20100 + k, "1.1.1.1"));
  holdAll();
  assert.ok([...few, ...many].every((l) => l.closedWith === undefined));

  const ninth = open(20100, "3.3.3.3");
  holdAll();
  assert.equal(many[0]!.closedWith, "replaced");
  assert.ok([...few, ...many.slice(1), ninth].every((l) => l.closedWith === undefined));
});

// 2. PDP amplification and group isolation.

test("unicast PDP is allowed within a group or the same game ungrouped, and blocked across groups or games", () => {
  const hub = new Hub(new ManualClock().options());
  const g1 = player(hub, 1, { ip: "10.0.0.1", group: "POKKE" });
  const g2 = player(hub, 2, { ip: "10.0.0.2", group: "POKKE" });
  const other1 = player(hub, 3, { ip: "10.0.0.3", group: "HALL01" });
  const other2 = player(hub, 4, { ip: "10.0.0.4", group: "HALL01" });
  const loose1 = player(hub, 5, { ip: "10.0.0.5" });
  const loose2 = player(hub, 6, { ip: "10.0.0.6" });
  const otherGame = player(hub, 7, { ip: "10.0.0.7", product: "ULUS10000" });
  for (const p of [g1, g2, other1, other2, loose1, loose2, otherGame]) p.po.take();

  const send = (from: FakeLink, toMac: Uint8Array, payload: Uint8Array) =>
    hub.data(from, pdp(toMac, 20100, payload));

  // Same group.
  send(g1.po, mac(2), Uint8Array.of(1));
  assert.deepEqual(
    datagrams(g2.po.take()).map((d) => [...d.payload]),
    [[1]],
  );
  // Same-game ungrouped.
  send(loose1.po, mac(6), Uint8Array.of(2));
  assert.deepEqual(
    datagrams(loose2.po.take()).map((d) => [...d.payload]),
    [[2]],
  );
  // Different groups.
  send(other1.po, mac(2), Uint8Array.of(3));
  assert.equal(g2.po.take().length, 0);
  send(g1.po, mac(4), Uint8Array.of(3));
  assert.equal(other2.po.take().length, 0);
  // Grouped to ungrouped.
  send(g1.po, mac(6), Uint8Array.of(4));
  assert.equal(loose2.po.take().length, 0);
  send(loose1.po, mac(2), Uint8Array.of(4));
  assert.equal(g2.po.take().length, 0);
  // Ungrouped players of different games.
  send(loose1.po, mac(7), Uint8Array.of(5));
  assert.equal(otherGame.po.take().length, 0);
  send(otherGame.po, mac(6), Uint8Array.of(5));
  assert.equal(loose2.po.take().length, 0);
});

test("PTP is allowed in one group or the same game ungrouped, and denied across groups", () => {
  const attempt = (
    groupA: string | undefined,
    groupB: string | undefined,
  ): { allowed: boolean; closed?: string } => {
    const clock = new ManualClock();
    const hub = new Hub(clock.options());
    loginCtl(hub, 1, "10.0.0.1", groupA);
    loginCtl(hub, 2, "10.0.0.2", groupB);
    const listener = new FakeLink("10.0.0.2");
    hub.open("po", listener);
    hub.data(listener, init(INIT_PTP_LISTEN, mac(2), 30));
    const conn = new FakeLink("10.0.0.1");
    hub.open("po", conn);
    hub.data(conn, init(INIT_PTP_CONNECT, mac(1), 4000, mac(2), 30));
    if (conn.closedWith === undefined && listener.got.length > 0) return { allowed: true };
    clock.advance(5000);
    return { allowed: false, closed: conn.closedWith };
  };
  assert.deepEqual(attempt("POKKE", "POKKE"), { allowed: true });
  assert.deepEqual(attempt(undefined, undefined), { allowed: true });
  assert.deepEqual(attempt("POKKE", "HALL01"), { allowed: false, closed: "no listener" });
});

test("HUB_NUMBER accepts ghost state and identity packets, and drops opaque payloads", () => {
  const hub = new Hub(new ManualClock().options());
  const a = player(hub, 1, { ip: "10.0.0.1", group: "POKKE" });
  const b = player(hub, 2, { ip: "10.0.0.2", group: "POKKE" });
  a.po.take();
  b.po.take();

  // Make B speak v2 so identities reach it.
  hub.data(b.po, pdp(BROADCAST_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  a.po.take();
  b.po.take();

  const state = statePacket(2, 0x8b, 2, 4, 4);
  hub.data(a.po, pdp(HUB_MAC, 20100, state));
  assert.deepEqual(
    datagrams(b.po.take()).map((d) => [...d.payload]),
    [[...state]],
  );
  assert.equal(hub.totals.pdpHub, 1);

  const identity = identityPacket("Ana");
  hub.data(a.po, pdp(HUB_MAC, 20100, identity));
  assert.deepEqual(
    datagrams(b.po.take()).map((d) => [...d.payload]),
    [[...identity]],
  );
  assert.equal(hub.totals.pdpHub, 2);

  hub.data(a.po, pdp(HUB_MAC, 20100, Uint8Array.of(1, 2, 3)));
  assert.equal(b.po.take().length, 0);
  assert.equal(hub.totals.pdpHub, 2);
});

test("PDP per-player packet rate limit: burst delivered, excess dropped, tokens refill with the clock", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const src = countPlayer(hub, 1);
  const dst = countPlayer(hub, 2);
  const small = Uint8Array.of(1);
  const send = () => hub.data(src, pdp(mac(2), 20100, small));

  for (let k = 0; k < PDP_PACKETS.burst; k++) send();
  assert.equal(dst.sends, PDP_PACKETS.burst);
  assert.equal(hub.totals.pdpLimited, 0);

  for (let k = 0; k < 5; k++) send();
  assert.equal(dst.sends, PDP_PACKETS.burst);
  assert.equal(hub.totals.pdpLimited, 5);

  clock.tick(1000);
  for (let k = 0; k < PDP_PACKETS.perSecond; k++) send();
  assert.equal(dst.sends, PDP_PACKETS.burst + PDP_PACKETS.perSecond);
  send();
  assert.equal(hub.totals.pdpLimited, 6);
  assert.equal(dst.sends, PDP_PACKETS.burst + PDP_PACKETS.perSecond);
});

test("PDP per-player byte rate limit: large payloads are dropped past the byte burst and refill with the clock", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const src = countPlayer(hub, 1);
  const dst = countPlayer(hub, 2);
  const payload = new Uint8Array(10_000);
  const cost = 14 + payload.length;
  const send = () => hub.data(src, pdp(mac(2), 20100, payload));

  // A datagram is let through while any tokens are left, so the last one overshoots.
  const fit = Math.ceil(PDP_BYTES.burst / cost);
  for (let k = 0; k < fit; k++) send();
  assert.equal(dst.sends, fit);
  assert.equal(hub.totals.pdpLimited, 0);
  send();
  assert.equal(dst.sends, fit);
  assert.equal(hub.totals.pdpLimited, 1);

  clock.tick(1000);
  const left = Math.min(PDP_BYTES.burst, PDP_BYTES.burst - fit * cost + PDP_BYTES.perSecond);
  const refill = Math.ceil(left / cost);
  for (let k = 0; k < refill; k++) send();
  assert.equal(dst.sends, fit + refill);
  assert.equal(hub.totals.pdpLimited, 1);
  send();
  assert.equal(dst.sends, fit + refill);
  assert.equal(hub.totals.pdpLimited, 2);
});

test("PDP broadcast delivery counts every copy, up to MAX_BROADCAST_CHARGE, against the sender's packet limit", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const src = countGroupPlayer(hub, 1, "POKKE");
  const b = countGroupPlayer(hub, 2, "POKKE");
  const c = countGroupPlayer(hub, 3, "POKKE");
  const payload = Uint8Array.of(1);
  const broadcasts = PDP_PACKETS.burst / 2;
  for (let k = 0; k < broadcasts; k++) hub.data(src, pdp(BROADCAST_MAC, 20100, payload));
  assert.equal(b.sends, broadcasts);
  assert.equal(c.sends, broadcasts);
  assert.equal(hub.totals.pdpLimited, 0);

  hub.data(src, pdp(BROADCAST_MAC, 20100, payload));
  assert.equal(b.sends, broadcasts);
  assert.equal(c.sends, broadcasts);
  assert.equal(hub.totals.pdpLimited, 1);
});

test("PDP per-address limit (PDP_ADDRESS_SHARE) caps the bytes of several MACs sharing one IP", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const target = countPlayer(hub, 999, "2.2.2.2");
  const payload = new Uint8Array(10_000);
  const cost = 14 + payload.length;
  const share = PDP_BYTES.burst * PDP_ADDRESS_SHARE;
  const perSender = Math.floor(PDP_BYTES.burst / cost);
  const fullSenders = Math.floor(share / (perSender * cost));
  const remaining = share - fullSenders * perSender * cost;
  const partial = Math.ceil(remaining / cost);
  const expected = fullSenders * perSender + partial;

  const senders: CountLink[] = [];
  for (let k = 0; k <= fullSenders; k++) senders.push(countPlayer(hub, 100 + k, "1.1.1.1"));
  for (let k = 0; k < fullSenders; k++) {
    const po = senders[k]!;
    for (let j = 0; j < perSender; j++) hub.data(po, pdp(mac(999), 20100, payload));
  }
  const last = senders[fullSenders]!;
  for (let k = 0; k < partial; k++) hub.data(last, pdp(mac(999), 20100, payload));
  assert.equal(target.sends, expected);
  assert.equal(hub.totals.pdpLimited, 0);
  hub.data(last, pdp(mac(999), 20100, payload));
  assert.equal(target.sends, expected);
  assert.equal(hub.totals.pdpLimited, 1);

  // Another address has its own share.
  const elsewhere = countPlayer(hub, 500, "3.3.3.3");
  hub.data(elsewhere, pdp(mac(999), 20100, payload));
  assert.equal(target.sends, expected + 1);
  assert.equal(hub.totals.pdpLimited, 1);
});

// 3. OPCODE_CONNECT / OPCODE_DISCONNECT and log rate limits.

test("JOINS per-connection bucket drops a connection past its burst and refills with the clock", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  let groups = 0;
  const join = (ctl: FakeLink) => {
    hub.data(ctl, connect(uniqueGroup(groups++)));
    if (ctl.closedWith === undefined) hub.data(ctl, Uint8Array.of(OPCODE_DISCONNECT));
  };

  const exhausted = loginCtl(hub, 1, "1.1.1.1");
  for (let k = 0; k < JOINS.burst; k++) join(exhausted);
  assert.equal(exhausted.closedWith, undefined);
  hub.data(exhausted, connect(uniqueGroup(groups++)));
  assert.equal(exhausted.closedWith, "joining groups too often");

  const refilling = loginCtl(hub, 2, "2.2.2.2");
  for (let k = 0; k < JOINS.burst - 1; k++) join(refilling);
  assert.equal(refilling.closedWith, undefined);
  clock.tick(1000);
  join(refilling);
  join(refilling);
  assert.equal(refilling.closedWith, undefined);
  hub.data(refilling, connect(uniqueGroup(groups++)));
  assert.equal(refilling.closedWith, "joining groups too often");
});

test("JOINS_PER_ADDRESS limits joins across all connections from one address", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const full = Math.floor(JOINS_PER_ADDRESS.burst / JOINS.burst);
  const rest = JOINS_PER_ADDRESS.burst % JOINS.burst;
  const conns: FakeLink[] = [];
  for (let k = 0; k <= full; k++) conns.push(loginCtl(hub, 100 + k, "5.5.5.5"));
  let groups = 0;
  const join = (ctl: FakeLink) => {
    hub.data(ctl, connect(uniqueGroup(groups++)));
    hub.data(ctl, Uint8Array.of(OPCODE_DISCONNECT));
  };
  for (let k = 0; k < full; k++) {
    for (let j = 0; j < JOINS.burst; j++) join(conns[k]!);
  }
  const last = conns.at(-1)!;
  for (let j = 0; j < rest; j++) join(last);
  assert.ok(conns.every((ctl) => ctl.closedWith === undefined));
  hub.data(last, connect(uniqueGroup(groups++)));
  assert.equal(last.closedWith, "joining groups too often");
});

test("LOG_LINES suppresses excess login/join/logout lines and reports the omitted count on the next line", () => {
  const clock = new ManualClock();
  const lines: string[] = [];
  const hub = new Hub(clock.options({ log: (line) => lines.push(line) }));
  const cycle = () => {
    const ctl = new FakeLink();
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(1), "P"));
    hub.closed(ctl);
  };
  for (let k = 0; k < 25; k++) cycle();
  assert.equal(lines.length, LOG_LINES.burst);
  assert.equal(lines.filter((line) => line.includes("left out")).length, 0);

  clock.tick(10_000);
  const before = lines.length;
  const ctl = new FakeLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(1), "P"));
  assert.equal(lines.length, before + 1);
  assert.match(lines.at(-1)!, / \(30 earlier lines of this MAC's left out\)$/);
});

// 4. Login churn LRU caps and per-IP login rate limit.

test("LOGINS_PER_ADDRESS drops logins from one address past its burst; another address is unaffected", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  for (let k = 0; k < LOGINS_PER_ADDRESS.burst; k++) {
    const ctl = new FakeLink("1.1.1.1");
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(k + 1), "P"));
    assert.equal(ctl.closedWith, undefined, `login ${k}`);
    hub.closed(ctl);
  }
  const over = new FakeLink("1.1.1.1");
  hub.open("ctl", over);
  hub.data(over, login(mac(9999), "P"));
  assert.equal(over.closedWith, "logging in too often");

  const other = new FakeLink("2.2.2.2");
  hub.open("ctl", other);
  hub.data(other, login(mac(9998), "P"));
  assert.equal(other.closedWith, undefined);
});

test("LRU: loginsOf keeps REMEMBERED_MAX and evicts the oldest and expired entries", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  for (let n = 0; n < REMEMBERED_MAX + 5; n++) oneLogin(hub, n);
  const map = coreOf(hub).sessions.loginsOf;
  assert.equal(map.size, REMEMBERED_MAX);
  assert.equal(map.has(keyOf(0)), false);
  assert.equal(map.has(keyOf(4)), false);
  assert.equal(map.has(keyOf(5)), true);
  assert.equal(map.has(keyOf(REMEMBERED_MAX + 4)), true);

  clock.tick(HOUR_MS);
  oneLogin(hub, 9999);
  assert.equal(map.size, 1);
  assert.ok(map.has(keyOf(9999)));
});

test("LRU: welcomed keeps REMEMBERED_MAX and evicts the oldest and expired entries", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options({ welcome: "Hello" }));
  for (let n = 0; n < REMEMBERED_MAX + 5; n++) oneLogin(hub, n, "WHST00002");
  const map = coreOf(hub).chat.welcomed;
  assert.equal(map.size, REMEMBERED_MAX);
  assert.equal(map.has(keyOf(0)), false);
  assert.equal(map.has(keyOf(REMEMBERED_MAX + 4)), true);

  clock.tick(WELCOME_MS);
  const fresh = new NullLink();
  hub.open("ctl", fresh);
  hub.data(fresh, login(mac(9999), "P", "WHST00002"));
  assert.equal(fresh.sends, 1);
  assert.equal(map.size, 1);
  assert.ok(map.has(keyOf(9999)));
});

test("LRU: relayHelped keeps REMEMBERED_MAX and evicts the oldest and expired entries", () => {
  const clock = new ManualClock();
  const hub = new Hub(
    clock.options({
      relayHelp: "Relay?",
      limits: { conns: 20_000, perIp: 20_000, perMac: 20_000 },
    }),
  );
  const count = REMEMBERED_MAX + 5;
  for (let n = 0; n < count; n++) {
    const ctl = new NullLink();
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(n), "P", "WHST00002"));
    hub.data(ctl, connect(uniqueGroup(n)));
  }
  clock.tick(NO_RELAY_MS);
  hub.sweep();
  const map = coreOf(hub).chat.relayHelped;
  assert.equal(map.size, REMEMBERED_MAX);
  assert.equal(map.has(keyOf(0)), false);
  assert.equal(map.has(keyOf(count - 1)), true);

  clock.tick(HOUR_MS);
  const fresh = new NullLink();
  hub.open("ctl", fresh);
  hub.data(fresh, login(mac(9999), "P", "WHST00002"));
  hub.data(fresh, connect(uniqueGroup(9999)));
  clock.tick(NO_RELAY_MS);
  hub.sweep();
  assert.equal(map.size, 1);
  assert.ok(map.has(keyOf(9999)));
});

test("LRU: nameTold keeps REMEMBERED_MAX and evicts the oldest and expired entries", () => {
  const clock = new ManualClock();
  const names = new Names([{ name: "Vallode", discordId: "1" }]);
  const hub = new Hub(
    clock.options({ names, limits: { conns: 20_000, perIp: 20_000, perMac: 20_000 } }),
  );
  const count = REMEMBERED_MAX + 5;
  const sockets: NullLink[] = [];
  for (let n = 0; n < count; n++) {
    const ctl = new NullLink();
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(n), "P"));
    hub.data(ctl, connect(uniqueGroup(n)));
    const po = new NullLink();
    hub.open("po", po);
    hub.data(po, init(INIT_PDP, mac(n), 20100));
    sockets.push(po);
  }
  clock.tick(NAME_TAKEN_MS);
  for (const po of sockets) hub.data(po, pdp(BROADCAST_MAC, 20100, identityPacket("Vallode")));
  const map = coreOf(hub).identities.nameTold;
  assert.equal(map.size, REMEMBERED_MAX);
  assert.equal(map.has(keyOf(0)), false);
  assert.equal(map.has(keyOf(count - 1)), true);

  clock.tick(HOUR_MS);
  const ctl = new NullLink();
  hub.open("ctl", ctl);
  hub.data(ctl, login(mac(9999), "P"));
  hub.data(ctl, connect(uniqueGroup(9999)));
  const po = new NullLink();
  hub.open("po", po);
  hub.data(po, init(INIT_PDP, mac(9999), 20100));
  clock.tick(NAME_TAKEN_MS);
  hub.data(po, pdp(BROADCAST_MAC, 20100, identityPacket("Vallode")));
  assert.equal(map.size, 1);
  assert.ok(map.has(keyOf(9999)));
});

test("LRU: vouches keeps REMEMBERED_MAX and evicts the oldest and expired entries", () => {
  const clock = new ManualClock();
  const { linker } = makeLinker(clock);
  const hub = new Hub(
    clock.options({
      linker,
      peers: {
        self: HOME,
        rtt: () => undefined,
        measures: () => false,
        send: () => {},
      },
    }),
  );
  hub.peerUp(1);
  const hunter = "a1".repeat(16);
  const loginFrame = (n: number) =>
    encodeFrame({
      type: CONTROL,
      message: {
        t: "login",
        id: n + 1,
        mac: keyOf(n),
        name: new Uint8Array(NICKNAME_LEN),
        product: "ULES01213",
        ip: 0x0a000001,
        addr: "10.0.0.1",
        stamp: n + 1,
        hunter: { id: hunter },
      },
    });
  const count = REMEMBERED_MAX + 5;
  for (let n = 0; n < count; n++) hub.peerFrame(1, loginFrame(n));
  const map = coreOf(hub).identities.vouches;
  assert.equal(map.size, REMEMBERED_MAX);
  assert.equal(map.has(keyOf(0)), false);
  assert.equal(map.has(keyOf(count - 1)), true);

  clock.tick(VOUCH_MS);
  hub.peerFrame(1, loginFrame(9000));
  assert.equal(map.size, 1);
  assert.ok(map.has(keyOf(9000)));
});

// 5. HUNTS_PER_SECOND.

test("HUNTS_PER_SECOND allows 20 hunt packets a second, drops the next, and allows again after a second", () => {
  assert.equal(HUNTS_PER_SECOND, 20);
  const clock = new ManualClock();
  let answered = 0;
  const linker = new Linker({
    store: new MemoryStore(),
    now: () => clock.now,
    random: (n) => new Uint8Array(n).fill(0x20),
    other: (_from, payload) => {
      if (payload[4] !== HUNT) return { replies: [] };
      answered++;
      const seq = new DataView(payload.buffer, payload.byteOffset, payload.length).getUint32(
        HEADER,
        true,
      );
      return { replies: [ackPacket(seq, STORED)] };
    },
  });
  const hub = new Hub(clock.options({ linker }));
  loginCtl(hub, 1, "10.0.0.1");
  const po = pdpLink(hub, 1, "10.0.0.1", 20100);
  po.take();
  const huntOf = (seq: number) => {
    const out = packet(HUNT, HUNT_SIZE).out;
    new DataView(out.buffer).setUint32(HEADER, seq, true);
    return out;
  };
  for (let k = 0; k < HUNTS_PER_SECOND; k++)
    hub.data(po, pdp(BEACON_BSSID, LINK_PORT, huntOf(k + 1)));
  assert.equal(datagrams(po.take()).length, HUNTS_PER_SECOND);
  assert.equal(answered, HUNTS_PER_SECOND);

  hub.data(po, pdp(BEACON_BSSID, LINK_PORT, huntOf(99)));
  assert.equal(datagrams(po.take()).length, 0);
  assert.equal(answered, HUNTS_PER_SECOND);

  clock.tick(1000);
  hub.data(po, pdp(BEACON_BSSID, LINK_PORT, huntOf(100)));
  assert.equal(datagrams(po.take()).length, 1);
  assert.equal(answered, HUNTS_PER_SECOND + 1);
});

// 6. Hub handover and lifecycle.

test("handover keeps vouches: a vouch from before takeover still lets the MAC use the protected name", () => {
  const clock = new ManualClock();
  const { linker, hunter, key } = makeLinker(clock);
  const names = new Names([{ name: "Vallode", discordId: "1" }]);
  const hub = new Hub(clock.options({ names, linker }));
  const ctl = loginCtl(hub, 1, "10.0.0.1", "POKKE");
  const po = pdpLink(hub, 1, "10.0.0.1", 20100);
  prove(hub, po, mac(1), hunter, key);
  hub.closed(po);
  hub.closed(ctl);
  const { state, links } = hub.handOver();
  assert.equal(links.length, 0);
  assert.ok(state.vouches?.has(keyOf(1)));

  const next = new Hub(clock.options({ names, linker }));
  next.takeOver(structuredClone(state), links);
  const spectator = player(next, 3, { ip: "10.0.0.3", group: "POKKE" });
  next.data(spectator.po, pdp(BROADCAST_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  spectator.po.take();
  const again = player(next, 1, { ip: "10.0.0.1", group: "POKKE" });
  assert.equal(connOf(next, again.ctl).hunter, undefined);
  next.data(again.po, pdp(BROADCAST_MAC, 20100, identityPacket("Vallode")));
  const got = datagrams(spectator.po.take());
  assert.equal(got.length, 1);
  assert.equal(packetName(got[0]!.payload, 4, 10), "Vallode");
});

test("handover keeps nameTold: a protected-name notice is not repeated after takeover", () => {
  const clock = new ManualClock();
  const names = new Names([{ name: "Vallode", discordId: "1" }]);
  const lines: string[] = [];
  const hub = new Hub(clock.options({ names, log: (line) => lines.push(line) }));
  const ctl = loginCtl(hub, 1, "10.0.0.1", "POKKE");
  const po = pdpLink(hub, 1, "10.0.0.1", 20100);
  ctl.take();
  po.take();
  clock.tick(NAME_TAKEN_MS);
  hub.data(po, pdp(BROADCAST_MAC, 20100, identityPacket("Vallode")));
  assert.ok(lines.some((line) => line.startsWith("name 020000000001")));
  assert.equal(serverSaid(ctl).length, 1);
  lines.length = 0;

  const { state, links } = hub.handOver();
  assert.equal(state.nameTold?.get(keyOf(1)), clock.now);
  const next = new Hub(clock.options({ names, log: (line) => lines.push(line) }));
  next.takeOver(structuredClone(state), links);
  assert.equal(links.length, 2);
  next.data(links[1]!, pdp(BROADCAST_MAC, 20100, identityPacket("Vallode")));
  assert.equal(lines.filter((line) => line.startsWith("name ")).length, 0);
  assert.deepEqual(serverSaid(ctl), []);
});

test("takeOver handles a legacy state without vouches, nameTold or rates", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  player(hub, 1, { ip: "10.0.0.1", group: "POKKE" });
  const { state, links } = hub.handOver();
  const legacy = structuredClone(state);
  delete legacy.vouches;
  delete legacy.nameTold;
  delete legacy.rates;

  const next = new Hub(clock.options());
  assert.doesNotThrow(() => next.takeOver(legacy, links));
  assert.equal(next.stats().users, 1);
  assert.deepEqual(next.counts().village, 1);
  const after = next.handOver().state;
  assert.equal(after.vouches?.size, 0);
  assert.equal(after.nameTold?.size, 0);
  assert.equal(after.rates?.size, 0);
});

test("handOver cancels active measuring timers and resolves pending measurements to undefined", async () => {
  const clock = new ManualClock();
  const frames: Uint8Array[] = [];
  const hub = new Hub(
    clock.options({
      peers: {
        self: 1,
        rtt: () => undefined,
        measures: () => true,
        send: (_id, frame) => frames.push(frame),
      },
    }),
  );
  const first = hub.measureFar({ server: 1, mac: keyOf(1) });
  const second = hub.measureFar({ server: 1, mac: keyOf(1) });
  assert.equal(clock.timers.size, 1);
  assert.equal(frames.length, 1);

  hub.handOver();
  assert.equal(clock.timers.size, 0);
  assert.deepEqual(await Promise.all([first, second]), [undefined, undefined]);
});

test("flushAll and drop clear pending/soon buffers and timers cleanly", async () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options({ flushMs: 10 }));
  loginCtl(hub, 1, "10.0.0.1");
  const aPo = pdpLink(hub, 1, "10.0.0.1", 20100);
  loginCtl(hub, 2, "10.0.0.2");
  const bPo = pdpLink(hub, 2, "10.0.0.2", 20100);
  // Warm up B's flush time, then drain.
  hub.data(aPo, pdp(mac(2), 20100, Uint8Array.of(1)));
  hub.flushAll();
  aPo.take();
  bPo.take();
  const { outbox } = coreOf(hub);
  assert.equal(outbox.pending.size, 0);
  assert.equal(outbox.soon.size, 0);
  assert.equal(outbox.flushTimer, undefined);

  clock.tick(1);
  hub.data(aPo, pdp(mac(2), 20100, Uint8Array.of(7)));
  assert.equal(outbox.pending.size, 1);
  assert.equal(outbox.soon.size, 0);
  assert.ok(clock.timers.size >= 1);
  assert.ok(outbox.flushTimer !== undefined);

  hub.flushAll();
  assert.equal(clock.timers.size, 0);
  assert.equal(outbox.pending.size, 0);
  assert.equal(outbox.soon.size, 0);
  assert.equal(outbox.flushTimer, undefined);
  assert.deepEqual(
    datagrams(bPo.take()).map((d) => [...d.payload]),
    [[7]],
  );

  clock.tick(20);
  hub.data(aPo, pdp(mac(2), 20100, Uint8Array.of(8)));
  assert.equal(outbox.pending.size, 1);
  assert.equal(outbox.soon.size, 1);
  hub.closed(bPo);
  assert.equal(outbox.pending.size, 0);
  assert.equal(outbox.soon.size, 0);
  hub.flushAll();
  assert.equal(bPo.take().length, 0);
  await Promise.resolve();
  assert.equal(bPo.take().length, 0);
  assert.equal(hub.totals.errors, 0);
});

// 7. What the independent review of hub.ts found.

/** The address of whoever knows the victim's MAC, the victim's, and one that's neither's. */
const THIEF = "10.6.6.6";
const HOME_IP = "10.0.0.1";
const ELSEWHERE = "10.0.0.77";
const PING_BYTE = Uint8Array.of(0);
const SHARED = "Another PPSSPP here has your MAC: change it in Networking";

const bytesGot = (link: FakeLink) => datagrams(link.take()).map((d) => [...d.payload]);
const broadcast = (hub: Hub, from: Link, payload: Uint8Array, port = 20100) =>
  hub.data(from, pdp(BROADCAST_MAC, port, payload));

/** A squatter on MAC 1 with port 20100 open, before its owner logs in, and a friend in the group. */
function squatted(extra: Partial<HubOptions> = {}) {
  const clock = new ManualClock();
  const made = makeLinker(clock);
  const hub = new Hub(clock.options({ linker: made.linker, ...extra }));
  const friend = player(hub, 2, { ip: "10.0.0.2", group: "POKKE" });
  const thief = player(hub, 1, { ip: THIEF, group: "POKKE" });
  const ctl = loginCtl(hub, 1, HOME_IP, "POKKE");
  thief.ctl.take();
  ctl.take();
  friend.po.take();
  return { clock, hub, friend, thief, ctl, ...made };
}

test("finding 1: a player whose port a squatter has can still prove who they are, and gets it", () => {
  const { hub, friend, thief, ctl, hunter, key } = squatted();
  const po = pdpLink(hub, 1, HOME_IP);
  assert.equal(po.closedWith, undefined);
  assert.equal(connOf(hub, po).mode, "rival");
  assert.equal(thief.po.closedWith, undefined);
  assert.deepEqual(serverSaid(ctl), [SHARED], "both hear of it");
  assert.deepEqual(serverSaid(thief.ctl), [SHARED]);

  prove(hub, po, mac(1), hunter, key);
  assert.equal(connOf(hub, ctl).hunter, hunter);
  assert.equal(thief.po.closedWith, "replaced");
  assert.equal(connOf(hub, po).mode, "pdp");
  assert.equal(coreOf(hub).seats.rivals.size, 0);
  hub.data(friend.po, pdp(mac(1), 20100, Uint8Array.of(5)));
  assert.deepEqual(bytesGot(po), [[5]]);
  friend.po.take();
  broadcast(hub, po, Uint8Array.of(6));
  assert.deepEqual(bytesGot(friend.po), [[6]]);

  // The squatter is the one kept waiting now.
  const again = pdpLink(hub, 1, THIEF);
  assert.equal(connOf(hub, again).mode, "rival");
  assert.equal(po.closedWith, undefined);
});

test("finding 1: a player proven at the address before has the port at once, PDP and PTP; once the vouch is over, not", () => {
  for (const [waited, takes] of [
    [VOUCH_MS - 1, true],
    [VOUCH_MS, false],
  ] as const) {
    const { clock, hub, linker, hunter, key } = squatted();
    const fresh = new Hub(clock.options({ linker }));
    const before = player(fresh, 1, { ip: HOME_IP });
    prove(fresh, before.po, mac(1), hunter, key);
    fresh.closed(before.po);
    fresh.closed(before.ctl);
    clock.tick(waited);
    const thief = player(fresh, 1, { ip: THIEF });
    const listen = new FakeLink(THIEF);
    fresh.open("po", listen);
    fresh.data(listen, init(INIT_PTP_LISTEN, mac(1), 4000));
    const back = player(fresh, 1, { ip: HOME_IP });
    const own = new FakeLink(HOME_IP);
    fresh.open("po", own);
    fresh.data(own, init(INIT_PTP_LISTEN, mac(1), 4000));
    assert.equal(connOf(fresh, back.po).mode, takes ? "pdp" : "rival");
    assert.equal(thief.po.closedWith, takes ? "replaced" : undefined);
    assert.equal(listen.closedWith, takes ? "replaced" : undefined);
    assert.equal(own.closedWith, takes ? undefined : IN_USE);
    assert.equal(hub.totals.errors, 0);
  }
});

test("finding 1: a proof doesn't take a port from a player who is proven too", () => {
  const { hub, store, thief, hunter, key } = squatted();
  const other = "b2".repeat(16);
  store.put({ ...store.get(hunter)!, id: other, discordId: "2" });
  prove(hub, thief.po, mac(1), other, key);
  const po = pdpLink(hub, 1, HOME_IP);
  prove(hub, po, mac(1), hunter, key);
  assert.equal(thief.po.closedWith, undefined);
  assert.equal(connOf(hub, po).mode, "rival");
});

test("finding 1: a rival that never proves itself reaches nobody, isn't reached, and is limited", () => {
  const pacts = new Pacts({ now: () => 0 });
  const souls = new Souls();
  const { clock, hub, friend, thief } = squatted({
    ...{ pacts, souls },
    limits: { conns: 100, perIp: 100, perMac: 3 },
  });
  // The other way round here: the thief has the port, so the owner's is the rival.
  const rival = pdpLink(hub, 1, HOME_IP);
  const seen = hub.totals.pdpDelivered;
  broadcast(hub, rival, Uint8Array.of(1));
  hub.data(rival, pdp(mac(2), 20100, Uint8Array.of(1)));
  hub.data(rival, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
  hub.data(rival, pdp(BEACON_BSSID, 20100, pactPacket(1, 1)));
  hub.data(rival, pdp(BEACON_BSSID, 20100, soulPacket(5, -1)));
  hub.data(friend.po, pdp(mac(1), 20100, Uint8Array.of(9)));
  assert.equal(friend.po.take().length, 0);
  assert.equal(rival.take().length, 0);
  assert.deepEqual(bytesGot(thief.po), [[9]], "the one with the port is reached as before");
  assert.equal(hub.totals.pdpDelivered, seen + 1);
  assert.deepEqual([pacts.size, souls.size], [0, 0]);

  // Opened again on the port, the older goes; and they're counted with the address's others.
  const again = pdpLink(hub, 1, HOME_IP);
  assert.equal(rival.closedWith, "replaced");
  for (const port of [20101, 20102]) pdpLink(hub, 1, HOME_IP, port);
  pdpLink(hub, 1, THIEF, 20103);
  const over = pdpLink(hub, 1, HOME_IP, 20103);
  assert.equal(over.closedWith, "too many sockets for one player");
  assert.equal(coreOf(hub).seats.rivals.get(keyOf(1))!.size, 1);

  // Silent, it goes, though both players are there.
  for (let at = 0; at < 180_000; at += 5000) {
    clock.tick(5000);
    for (const link of [...coreOf(hub).registry.conns.keys()] as FakeLink[])
      if (link !== again && connOf(hub, link).mode === "init" && !link.closedWith)
        hub.data(link, PING_BYTE);
    hub.sweep();
  }
  assert.equal(again.closedWith, "silent for 180 s");
  assert.equal(thief.po.closedWith, undefined);
  assert.equal(coreOf(hub).seats.rivals.size, 0);
});

test("finding 1: a rival gets the port as the other's socket or login ends, or goes stale", () => {
  for (const end of ["socket", "login", "stale"]) {
    const { clock, hub, thief, ctl } = squatted();
    const po = pdpLink(hub, 1, HOME_IP);
    assert.equal(connOf(hub, po).mode, "rival");
    if (end === "socket") hub.closed(thief.po);
    else if (end === "login") hub.closed(thief.ctl);
    else {
      clock.tick(STALE_LOGIN_MS);
      hub.data(ctl, PING_BYTE);
      hub.sweep();
    }
    assert.equal(connOf(hub, po).mode, "pdp", end);
  }
});

test("finding 1: a rival is still one to the next process, and proves itself there", () => {
  const { clock, hub, ctl, thief, linker, hunter, key } = squatted();
  const po = pdpLink(hub, 1, HOME_IP);
  const { state, links } = hub.handOver();
  const next = new Hub(clock.options({ linker }));
  next.takeOver(structuredClone(state), links);
  prove(next, po, mac(1), hunter, key);
  assert.equal(connOf(next, ctl).hunter, hunter);
  assert.equal(connOf(next, po).mode, "pdp");
  assert.equal(thief.po.closedWith, "replaced");
});

test("finding 1: on a server that isn't the home, the home answers a rival, and it gets the port everywhere", () => {
  for (const at of [0, 1]) {
    const clock = new Clock();
    const { linker, hunter, key } = makeLinker(clock as unknown as ManualClock);
    const world = new World(2, clock, (server) => (server ? {} : { linker }));
    const enter = (server: number, ip: string) => {
      const ctl = world.open("ctl", server, ip);
      world.data(ctl, login(mac(1), "P"));
      world.data(ctl, connect("POKKE"));
      const po = world.open("po", server, ip);
      world.data(po, init(INIT_PDP, mac(1), 20100));
      return { ctl, po };
    };
    const thief = enter(at, THIEF);
    const own = enter(1, HOME_IP);
    assert.equal(own.po.closedWith, undefined);
    assert.equal(connOf(world.hubs[1]!, own.po).mode, "rival");
    const hub = world.hubs[1]!;
    const through = { data: (_: Link, bytes: Uint8Array) => world.data(own.po, bytes) };
    prove(through as Hub, own.po as unknown as FakeLink, mac(1), hunter, key);
    assert.equal(connOf(hub, own.po).mode, "pdp");
    assert.equal(thief.po.closedWith, "replaced", `the squatter on server ${at}`);
    assert.deepEqual(world.errors, []);
    for (const link of [thief.ctl, own.ctl, own.po]) world.closed(link);
    for (const h of world.hubs) assert.equal(h.stats().users, 0);
    for (const h of world.hubs) assert.equal(coreOf(h).registry.mirrors.size, 0);
  }
});

test("finding 1: a player on a shared MAC with no relay is told so, whatever the other player has", () => {
  const { clock, hub, thief, ctl } = squatted({ relayHelp: "Relay?" });
  clock.tick(NO_RELAY_MS);
  hub.data(thief.ctl, PING_BYTE);
  hub.sweep();
  assert.equal(connOf(hub, ctl).noRelay, true);
  assert.equal(connOf(hub, thief.ctl).noRelay, false);
});

test("an older login that ends takes all its relay sockets along, even those opened after the newer came", () => {
  const { clock, hub, thief, ctl } = squatted({ relayHelp: "Relay?" });
  clock.tick(1);
  const since = pdpLink(hub, 1, THIEF, 20105);
  hub.closed(thief.ctl);
  assert.equal(thief.po.closedWith, "its login ended");
  assert.equal(since.closedWith, "its login ended");
  assert.equal(ctl.closedWith, undefined);
});

test("finding 2: a socket gets one copy of a broadcast, however many logins its MAC has", () => {
  const hub = new Hub(new ManualClock().options());
  const src = countGroupPlayer(hub, 1, "POKKE");
  const target = countGroupPlayer(hub, 2, "POKKE");
  for (let k = 0; k < 250; k++) loginCtl(hub, 2, undefined, "POKKE");
  for (let k = 1; k <= 3; k++) {
    broadcast(hub, src, Uint8Array.of(k));
    assert.equal(target.sends, k);
  }
});

test("finding 2: a crowd doesn't use up a player's own limit, but its address pays for every copy", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const crowd = 48;
  for (let k = 0; k < crowd; k++) countGroupPlayer(hub, 100 + k, "POKKE");
  const one = Uint8Array.of(1);

  // With no address to charge, only the player's own.
  const alone = countGroupPlayer(hub, 1, "POKKE");
  const fits = PDP_PACKETS.burst / MAX_BROADCAST_CHARGE;
  for (let k = 0; k < fits; k++) broadcast(hub, alone, one);
  assert.equal(hub.totals.pdpLimited, 0);
  assert.equal(hub.totals.pdpDelivered, fits * crowd);
  broadcast(hub, alone, one);
  assert.equal(hub.totals.pdpLimited, 1);

  const before = hub.totals.pdpDelivered;
  const senders = Array.from({ length: 5 }, (_, k) => {
    const { ctl, po } = player(hub, 10 + k, { ip: "1.1.1.1" });
    hub.data(ctl, connect("POKKE"));
    return po;
  });
  for (const po of senders) for (let k = 0; k < fits; k++) broadcast(hub, po, one);
  const most = PDP_PACKETS.burst * PDP_ADDRESS_SHARE;
  const got = hub.totals.pdpDelivered - before;
  assert.ok(got >= most && got < most + crowd + 6, `${got} of ${most}`);
  assert.ok(hub.totals.pdpLimited > 1);
});

test("finding 2: MAX_GROUP_PER_ADDRESS players of one address fit in a group; others still do, and elsewhere", () => {
  const hub = new Hub(new ManualClock().options());
  const at = (n: number, ip: string | undefined, group: string) => loginCtl(hub, n, ip, group);
  const here = Array.from({ length: MAX_GROUP_PER_ADDRESS }, (_, k) => at(k + 1, THIEF, "POKKE"));
  assert.ok(here.every((l) => l.closedWith === undefined));
  // One MAC many times over is no way round it.
  for (const n of [1, 500])
    assert.equal(
      at(n, THIEF, "POKKE").closedWith,
      "too many players from one address in the group",
    );
  assert.equal(at(501, THIEF, "MHP2Q000").closedWith, undefined, "another group");
  assert.equal(at(502, HOME_IP, "POKKE").closedWith, undefined, "another address");
  assert.equal(at(503, undefined, "POKKE").closedWith, undefined, "no address");
  hub.closed(here[0]!);
  assert.equal(at(504, THIEF, "POKKE").closedWith, undefined, "one left");
});

test("finding 2: a released disc moving in a village of 300 loses nothing", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const src = countPlayer(hub, 1, HOME_IP);
  const target = countPlayer(hub, 2, "10.0.0.2");
  const state = new Uint8Array(56);
  const seconds = 20; // past what a burst covers
  for (let k = 0; k < 15 * seconds; k++) {
    for (let peer = 0; peer < 300; peer++) hub.data(src, pdp(mac(2), 20100, state));
    clock.tick(1000 / 15);
  }
  assert.equal(hub.totals.pdpLimited, 0);
  assert.equal(target.sends, 300 * 15 * seconds);
});

test("finding 3: connections with no player yet can't fill the log, from one address or many", () => {
  const ways: Record<string, (hub: Hub, ip: string) => void> = {
    garbage: (hub, ip) => {
      const link = new NullLink(ip);
      hub.open("ctl", link);
      hub.data(link, Uint8Array.of(0xee));
    },
    "bad login": (hub, ip) => {
      const link = new NullLink(ip);
      hub.open("ctl", link);
      hub.data(link, login(mac(1), "P", "nonsense!"));
    },
    "bad init": (hub, ip) => {
      const link = new NullLink(ip);
      hub.open("po", link);
      hub.data(link, init(99, mac(1), 1));
    },
    refused: (hub, ip) => hub.open("po", new NullLink(ip)),
  };
  for (const [way, run] of Object.entries(ways)) {
    for (const many of [false, true]) {
      const clock = new ManualClock();
      const lines: string[] = [];
      const limits = { conns: way === "refused" ? 1 : 100, perIp: 100, perMac: 20 };
      const hub = new Hub(clock.options({ log: (line) => lines.push(line), limits }));
      loginCtl(hub, 1);
      if (way === "bad init") pdpLink(hub, 1, undefined); // its first is said apart
      lines.length = 0;
      const ip = (k: number) => (many ? `10.${k >> 8}.${k & 255}.1` : THIEF);
      run(hub, ip(0));
      assert.equal(lines.length, 1, `${way}: the first is said at once`);
      for (let k = 1; k < 5000; k++) run(hub, ip(k));
      const room = many ? LOG_STRANGER_LINES.burst : LOG_ADDRESS_LINES.burst;
      assert.equal(lines.length, room, `${way}, many: ${many}`);
      assert.ok(lines.every((l) => !l.includes("left out")));
      // The next says how many weren't.
      clock.tick(10_000);
      run(hub, ip(0));
      assert.equal(lines.length, room + 1);
      const whose = many ? "all addresses'" : "this address's";
      assert.ok(
        lines.at(-1)!.endsWith(` (${5000 - room} earlier lines of ${whose} left out)`),
        lines.at(-1),
      );
      run(hub, ip(1));
      assert.doesNotMatch(lines.slice(room + 1).join(), /left out/, "said once");
    }
  }
});

test("finding 3: logging in too often doesn't fill the log either", () => {
  const lines: string[] = [];
  const hub = new Hub(new ManualClock().options({ log: (line) => lines.push(line) }));
  const tries = LOGINS_PER_ADDRESS.burst + 5000;
  for (let k = 0; k < tries; k++) {
    const link = new NullLink(THIEF);
    hub.open("ctl", link);
    hub.data(link, login(mac(1), "P"));
    hub.closed(link);
  }
  const often = lines.filter((l) => l.includes("logging in too often"));
  assert.equal(often.length, LOG_ADDRESS_LINES.burst);
  assert.equal(lines.length, LOG_ADDRESS_LINES.burst + LOG_LINES.burst);
});

test("finding 4: a login elsewhere on a player's MAC can't take the place of their PTP connect", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const enter = (n: number, server: number, ip: string) => {
    const ctl = world.open("ctl", server, ip);
    world.data(ctl, login(mac(n), `P${n}`));
    world.data(ctl, connect("MHP2Q000"));
    return ctl;
  };
  const relay = (server: number, ip: string, first: Uint8Array) => {
    const po = world.open("po", server, ip);
    world.data(po, first);
    return po;
  };
  const owner = enter(1, 0, HOME_IP);
  enter(2, 0, "10.0.0.2");
  const listener = relay(0, "10.0.0.2", init(INIT_PTP_LISTEN, mac(2), 30));
  const call = init(INIT_PTP_CONNECT, mac(1), 4000, mac(2), 30);
  const pending = relay(0, HOME_IP, call);
  assert.equal(listener.take().length, 10);
  enter(1, 1, THIEF);
  const rival = relay(1, THIEF, call);
  assert.equal(pending.closedWith, undefined);
  assert.equal(listener.take().length, 0, "the listener hears nothing of it");
  // It's still the owner's that is accepted.
  const accept = relay(0, "10.0.0.2", init(INIT_PTP_ACCEPT, mac(2), 30, mac(1), 4000));
  pending.take();
  accept.take();
  world.data(accept, Uint8Array.of(7, 7));
  assert.deepEqual([...pending.take()], [7, 7]);
  assert.equal(rival.take().length, 0);
  // With nobody's in the way, one from another server goes through as ever.
  for (const link of [pending, accept, owner]) world.closed(link);
  world.pass(300);
  assert.equal(listener.take().length, 10);
  assert.deepEqual(world.errors, []);
});

test("finding 5: a player back at another address on another server has their port in STALE_LOGIN_MS, not minutes", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const enter = (server: number, ip: string) => {
    const ctl = world.open("ctl", server, ip);
    world.data(ctl, login(mac(1), "P"));
    const po = world.open("po", server, ip);
    world.data(po, init(INIT_PDP, mac(1), 20100));
    return { ctl, po };
  };
  const old = enter(0, HOME_IP);
  world.pass(4000); // cut off, and back 4 s later
  const back = enter(1, ELSEWHERE);
  const mode = () => connOf(world.hubs[1]!, back.po).mode;
  const wait = (seconds: number) => {
    for (let k = 0; k < seconds; k++) {
      world.data(back.ctl, PING_BYTE);
      world.pass(1000);
    }
  };
  wait(5);
  assert.equal(old.ctl.closedWith, undefined, "not stale yet");
  assert.equal(mode(), "rival");
  wait(1);
  assert.equal(old.ctl.closedWith, "logged in again");
  assert.equal(mode(), "pdp");
  assert.equal(back.po.closedWith, undefined);
  // One with nothing newer on its MAC has its three minutes.
  const alone = world.open("ctl", 0, HOME_IP);
  world.data(alone, login(mac(2), "Q"));
  wait(20);
  assert.equal(alone.closedWith, undefined);
});

test("finding 6: a stranger's socket waiting for a player's login has its datagrams relayed, and says nothing for them", () => {
  const clock = new ManualClock();
  const { linker, hunter, key } = makeLinker(clock);
  const heard: (string | undefined)[] = [];
  const linkerSeen = Object.assign(Object.create(linker) as Linker, {
    packet: (from: { hunter?: string }, payload: Uint8Array) => {
      heard.push(from.hunter);
      return linker.packet(from as never, payload);
    },
  });
  const pacts = new Pacts({ now: () => clock.now });
  const souls = new Souls();
  const quests = new QuestLog({ now: () => clock.now });
  const names = new Names([{ name: "Vallode", discordId: "1" }]);
  const hub = new Hub(clock.options({ linker: linkerSeen, pacts, souls, quests, names }));
  const friend = player(hub, 2, { ip: "10.0.0.2", group: "MHP2Q000" });
  const early = pdpLink(hub, 1, THIEF, 20109);
  assert.equal(connOf(hub, early).mode, "init");
  const ctl = loginCtl(hub, 1, HOME_IP, "MHP2Q000");
  const victim = connOf(hub, ctl);
  assert.equal(connOf(hub, early).mode, "pdp", "let in, as a carrier's would be");

  const spoof = () => {
    broadcast(hub, early, hallCard("Spoof"), 20000);
    broadcast(hub, early, hallState(5), 20000);
    broadcast(hub, early, identityPacket("Spoof"), 20100);
    hub.data(early, pdp(BEACON_BSSID, PACT_PORT, pactPacket(77, 1)));
    hub.data(early, pdp(BEACON_BSSID, PACT_PORT, soulPacket(5, -100)));
    hub.data(early, pdp(BEACON_BSSID, PACT_PORT, questStatsPacket()));
    assert.equal(victim.hallName, undefined);
    assert.equal(victim.hallState, 0);
    assert.deepEqual([pacts.size, souls.size, quests.size], [0, 0, 0]);
  };
  spoof();
  // With the victim's relay open and their hunter proven, still nothing, nor a hunt of theirs.
  const own = pdpLink(hub, 1, HOME_IP, 20100);
  prove(hub, own, mac(1), hunter, key);
  spoof();
  hub.data(early, pdp(BEACON_BSSID, LINK_PORT, packet(HUNT, HUNT_SIZE).out));
  assert.equal(heard.at(-1), undefined, "not as the victim's hunter");
  hub.data(own, pdp(BEACON_BSSID, LINK_PORT, packet(HUNT, HUNT_SIZE).out));
  assert.equal(heard.at(-1), hunter);

  // The victim's protected name isn't the stranger's either.
  const nameSeen = (po: FakeLink) => {
    friend.po.take();
    broadcast(hub, po, hallCard("Vallode"));
    return packetName(datagrams(friend.po.take())[0]!.payload, 26, 10);
  };
  assert.equal(nameSeen(early), "Hunter");
  assert.equal(nameSeen(own), "Vallode");
  // What it sends other players goes through.
  hub.data(early, pdp(mac(2), 20100, Uint8Array.of(3)));
  assert.deepEqual(bytesGot(friend.po), [[3]]);
});

test("finding 6: a stranger's proof isn't put on a login that has said who it is, or could", () => {
  const { hub, store, hunter, key } = squatted();
  const theirs = "b2".repeat(16);
  store.put({ ...store.get(hunter)!, id: theirs, discordId: "2" });
  const ctl = loginCtl(hub, 5, HOME_IP, "POKKE");
  const stranger = pdpLink(hub, 5, ELSEWHERE, 20109);
  const own = pdpLink(hub, 5, HOME_IP, 20100);
  prove(hub, stranger, mac(5), theirs, key);
  assert.equal(connOf(hub, ctl).hunter, undefined, "their own relay is there to prove it");
  prove(hub, own, mac(5), hunter, key);
  prove(hub, stranger, mac(5), theirs, key);
  assert.equal(connOf(hub, ctl).hunter, hunter);
  // Nor on the next login from the address, before its relay is open.
  for (const link of [own, ctl]) hub.closed(link);
  const next = loginCtl(hub, 5, HOME_IP, "POKKE");
  prove(hub, stranger, mac(5), theirs, key);
  assert.equal(connOf(hub, next).hunter, undefined);
});

test("finding 7: a carrier's sockets from two addresses all work, and the login's own has a port they both want", () => {
  const hub = new Hub(new ManualClock().options());
  const friend = player(hub, 2, { ip: "10.0.0.2", group: "POKKE", port: 20001 });
  loginCtl(hub, 1, HOME_IP, "POKKE");
  const works = (po: FakeLink, port: number, does = true) => {
    friend.po.take();
    hub.data(po, pdp(mac(2), 20001, Uint8Array.of(1)));
    assert.equal(friend.po.take().length > 0, does, `sends from ${port}`);
    po.take();
    hub.data(friend.po, pdp(mac(1), port, Uint8Array.of(2)));
    assert.deepEqual(bytesGot(po), does ? [[2]] : [], `is reached on ${port}`);
  };
  const other = pdpLink(hub, 1, ELSEWHERE, 20109);
  works(other, 20109);
  const own = pdpLink(hub, 1, HOME_IP, 20001);
  works(own, 20001);
  works(other, 20109);
  assert.equal(other.closedWith, undefined);
  // Closed and opened again there, it isn't left waiting.
  hub.closed(other);
  const again = pdpLink(hub, 1, ELSEWHERE, 20109);
  works(again, 20109);
  // The login's own address wants the port.
  const mine = pdpLink(hub, 1, HOME_IP, 20109);
  assert.equal(again.closedWith, "replaced");
  works(mine, 20109);
  // And keeps it, until it's done with it.
  const late = pdpLink(hub, 1, ELSEWHERE, 20109);
  works(late, 20109, false);
  works(mine, 20109);
  hub.closed(mine);
  works(late, 20109);
});

test("return: a player whose connection drops has their port back from a stranger who waited for it", () => {
  for (const [servers, theirs] of [
    [1, 0],
    [2, 1],
  ] as const) {
    const clock = new Clock();
    const world = new World(servers, clock);
    const enter = (server: number, n: number, ip: string) => {
      const ctl = world.open("ctl", server, ip);
      world.data(ctl, login(mac(n), `P${n}`));
      world.data(ctl, connect("POKKE"));
      const po = world.open("po", server, ip);
      world.data(po, init(INIT_PDP, mac(n), 20100));
      world.settle();
      return { ctl, po };
    };
    type Player = ReturnType<typeof enter>;
    const friend = enter(0, 2, "10.0.0.2");
    const reaches = (to: Player) => {
      to.po.take();
      world.data(friend.po, pdp(mac(1), 20100, Uint8Array.of(7)));
      world.settle();
      return datagrams(to.po.take()).length > 0;
    };
    const drops = ({ ctl, po }: Player) => {
      for (const link of [ctl, po]) world.closed(link);
      world.settle();
    };
    const victim = enter(0, 1, HOME_IP);
    clock.pass(100);
    const thief = enter(theirs, 1, THIEF);
    assert.ok(reaches(victim) && !reaches(thief), `${servers}`);
    // Again and again, as the stranger opens theirs again each time.
    let back = victim;
    for (let k = 0; k < 3; k++) {
      drops(back);
      const waiting = k ? enter(theirs, 1, THIEF) : thief;
      clock.pass(5000);
      back = enter(0, 1, HOME_IP);
      assert.ok(reaches(back), `${servers} servers, time ${k}`);
      assert.ok(!reaches(waiting));
    }
    // Gone for longer, whoever has it since keeps it.
    drops(back);
    const later = enter(theirs, 1, THIEF);
    clock.pass(RETURN_MS);
    world.data(later.ctl, Uint8Array.of(0)); // a ping: it's still there
    assert.ok(reaches(later));
    const late = enter(0, 1, HOME_IP);
    assert.ok(reaches(later) && !reaches(late), `${servers} servers, late`);
    assert.deepEqual(world.errors, []);
  }
});

test("full: a newcomer has the place of one of a crowded address's, that hasn't logged in if any", () => {
  const limits = { conns: 2 * CROWD, perIp: 2 * CROWD, perMac: 20 };
  const hub = new Hub(new ManualClock().options({ limits }));
  const open = (ip: string) => {
    const link = new NullLink(ip);
    hub.open("ctl", link);
    return link;
  };
  const first = loginCtl(hub, 1, THIEF);
  const crowd = Array.from({ length: 2 * CROWD - 1 }, () => open(THIEF));
  assert.equal(hub.stats().connections, limits.conns);
  assert.match(open(THIEF).closedWith!, /too many connections/);
  // Everyone else comes in, one for one, until the crowd is none.
  const others = Array.from({ length: CROWD }, (_, k) => open(`10.1.0.${k}`));
  assert.ok(others.every((o) => o.closedWith === undefined));
  assert.equal(crowd.filter((c) => c.closedWith !== undefined).length, CROWD);
  assert.ok(crowd[0]!.closedWith !== undefined && crowd.at(-1)!.closedWith === undefined);
  assert.equal(first.closedWith, undefined);
  assert.match(open("10.2.0.1").closedWith!, /too many connections/);
  assert.equal(hub.stats().connections, limits.conns);
});

test("minor: an address in use isn't forgotten, and its limits with it, however many others come", () => {
  const hub = new Hub(new ManualClock().options());
  const tryLogin = (ip: string) => {
    const link = new NullLink(ip);
    hub.open("ctl", link);
    hub.data(link, login(mac(1), "P"));
    hub.closed(link);
    return link.closedWith;
  };
  const limited = "2001:db8:ffff::1";
  for (let k = 0; k < LOGINS_PER_ADDRESS.burst; k++) assert.equal(tryLogin(limited), undefined);
  for (let k = 0; k < REMEMBERED_MAX + 10; k++) {
    tryLogin(`2001:db8:${k.toString(16)}::1`);
    if (k % 1000 === 0) assert.equal(tryLogin(limited), "logging in too often");
  }
  assert.equal(tryLogin(limited), "logging in too often");
  assert.equal(coreOf(hub).throttle.rates.size, REMEMBERED_MAX);
});

// 8. Port offsets are each login's own.

/** Players on linked servers (or one), with PDP sockets open on whatever ports they like. */
function offsetWorld(servers: number) {
  const world = new World(servers, new Clock());
  const enter = (server: number, n: number, ip: string, group = "POKKE") => {
    const ctl = world.open("ctl", server, ip);
    world.data(ctl, login(mac(n), `P${n}`));
    world.data(ctl, connect(group));
    return ctl;
  };
  const socket = (server: number, n: number, ip: string, port: number) => {
    const po = world.open("po", server, ip);
    world.data(po, init(INIT_PDP, mac(n), port));
    return po;
  };
  type Socket = ReturnType<typeof socket>;
  const got = (po: Socket) => datagrams(po.take()).map((d) => [d.mac, d.port, d.payload[0]]);
  /** A datagram from one's socket to a player's port, as the sender numbers it, or to its group. */
  const send = (po: Socket, to: number | "all", port: number, byte: number) =>
    world.data(po, pdp(to === "all" ? BROADCAST_MAC : mac(to), port, Uint8Array.of(byte)));
  const offsetOn = (server: number, n: number) =>
    world.hubs[server]!.stats().clients[keyOf(n)]?.offset;
  return { world, enter, socket, got, send, offsetOn };
}

const SHIFT = 7000;
const FEATURE_PORTS = [10000, 20000, 20001, 20100, 20102, 20109];

test("port offsets: a stranger with no login can't move a player's, on one server or two", () => {
  // Which server the player and the stranger are on; the friend is on the first.
  for (const [servers, home, away] of [
    [1, 0, 0],
    [2, 0, 1],
    [2, 1, 0],
    [2, 1, 1],
  ] as const) {
    for (const first of [false, true]) {
      const said = `player on ${home}, stranger on ${away} of ${servers}, first: ${first}`;
      const { world, enter, socket, got, send, offsetOn } = offsetWorld(servers);
      enter(0, 2, "10.0.0.2");
      const friend = socket(0, 2, "10.0.0.2", 20100);
      const strangers = () => FEATURE_PORTS.map((port) => socket(away, 1, THIEF, port + SHIFT));
      // Waiting for the player's login, so they're let in before the player's own.
      if (first) strangers();
      enter(home, 1, HOME_IP);
      const own = [20000, 20100, 20102].map((port) => socket(home, 1, HOME_IP, port));
      if (!first) strangers();
      const flows = () => {
        for (const hub of world.hubs.keys()) assert.equal(offsetOn(hub, 1), 0, said);
        for (const to of [1, "all"] as const) {
          send(friend, to, 20100, 7);
          assert.deepEqual(got(own[1]!), [[keyOf(2), 20100, 7]], said);
        }
        for (const to of [2, "all"] as const) {
          send(own[1]!, to, 20100, 8);
          assert.deepEqual(got(friend), [[keyOf(1), 20100, 8]], said);
        }
      };
      flows();
      // Nor with fewer of the player's own open, nor for the next release, nor a server back again.
      world.closed(own[0]!);
      world.closed(own[2]!);
      flows();
      world.restart(home);
      flows();
      if (servers > 1) {
        world.part(0, 1);
        world.join(0, 1);
        flows();
      }
      // With all closed it's what it was, whatever the stranger still has open.
      world.closed(own[1]!);
      own[1] = socket(home, 1, HOME_IP, 20100);
      flows();
      assert.deepEqual(world.errors, []);
    }
  }
});

test("port offsets: what a stranger's sockets said first doesn't settle a tie among the player's own", () => {
  const { enter, socket, offsetOn } = offsetWorld(1);
  // 20102 alone could be the ghosts' at 2.
  for (const port of [20000, 20001, 20100, 20109]) socket(0, 1, THIEF, port + 2);
  enter(0, 1, HOME_IP);
  assert.equal(offsetOn(0, 1), 2);
  socket(0, 1, HOME_IP, 20102);
  assert.equal(offsetOn(0, 1), 0);
});

test("port offsets: a carrier's player with no socket from the login's address still has theirs read", () => {
  for (const [servers, at] of [
    [1, 0],
    [2, 0],
    [2, 1],
  ] as const) {
    const { world, enter, socket, got, send, offsetOn } = offsetWorld(servers);
    enter(0, 2, "10.0.0.2");
    const friend = socket(0, 2, "10.0.0.2", 20100);
    enter(at, 1, HOME_IP);
    const po = [ELSEWHERE, "10.0.0.78", "10.0.0.79"].map((ip, k) =>
      socket(at, 1, ip, [30000, 30001, 30100][k]!),
    )[2]!;
    for (const hub of world.hubs.keys()) assert.equal(offsetOn(hub, 1), 10000);
    send(friend, 1, 20100, 1);
    assert.deepEqual(got(po), [[keyOf(2), 30100, 1]]);
    send(po, 2, 30100, 2);
    assert.deepEqual(got(friend), [[keyOf(1), 20100, 2]]);
  }
});

test("port offsets: two logins on a shared MAC each keep their own", () => {
  // Two servers' `offset` messages name only the MAC, so with both players on the other one, too.
  for (const [servers, a, b] of [
    [1, 0, 0],
    [2, 0, 1],
    [2, 1, 1],
  ] as const) {
    for (const together of [false, true]) {
      const said = `on ${a} and ${b} of ${servers}, one group: ${together}`;
      const { world, enter, socket, got, send } = offsetWorld(servers);
      const elsewhere = together ? "POKKE" : "MHP2Q001";
      enter(0, 2, "10.0.0.2");
      const friend = socket(0, 2, "10.0.0.2", 20100);
      enter(0, 3, "10.0.0.3", elsewhere);
      const other = socket(0, 3, "10.0.0.3", 20100);
      const ctls = [enter(a, 1, HOME_IP), enter(b, 1, ELSEWHERE, elsewhere)];
      const mine = [20000, 20100].map((port) => socket(a, 1, HOME_IP, port))[1]!;
      const theirs = [30000, 30001, 30100, 30102].map((port) => socket(b, 1, ELSEWHERE, port))[2]!;
      const offsets = () => ctls.map((c) => connOf(world.hubs[c.server]!, c).offset);
      const apart = () => {
        assert.deepEqual(offsets(), [0, 10000], said);
        send(friend, "all", 20100, 1);
        assert.deepEqual(got(mine), [[keyOf(2), 20100, 1]], said);
        assert.deepEqual(got(theirs), together ? [[keyOf(2), 30100, 1]] : [], said);
        // To the MAC: whoever is with the sender, and of two the first there, neither being proven.
        send(friend, 1, 20100, 2);
        assert.deepEqual(got(mine), [[keyOf(2), 20100, 2]], said);
        assert.deepEqual(got(theirs), [], said);
        if (!together) {
          send(other, 1, 20100, 3);
          assert.deepEqual(got(theirs), [[keyOf(3), 30100, 3]], said);
          assert.deepEqual(got(mine), [], said);
        }
        send(mine, 2, 20100, 4);
        assert.deepEqual(got(friend), [[keyOf(1), 20100, 4]], said);
        got(other);
        send(theirs, 3, 30100, 5);
        assert.deepEqual(got(other), [[keyOf(1), 20100, 5]], said);
      };
      apart();
      world.restart(b);
      apart();
      if (servers > 1) {
        world.part(0, 1);
        world.join(0, 1);
        apart();
      }
      // One gone, the other's stands.
      world.closed(ctls[1]!);
      assert.equal(connOf(world.hubs[a]!, ctls[0]!).offset, 0, said);
      send(friend, 1, 20100, 6);
      assert.deepEqual(got(mine), [[keyOf(2), 20100, 6]], said);
      assert.deepEqual(world.errors, []);
    }
  }
});

test("port offsets: PTP goes to the right one of two players on a shared MAC", () => {
  for (const servers of [1, 2]) {
    const { world, enter, socket } = offsetWorld(servers);
    const far = servers - 1;
    enter(0, 2, "10.0.0.2");
    socket(0, 2, "10.0.0.2", 20100);
    enter(far, 1, HOME_IP, "MHP2Q001");
    socket(far, 1, HOME_IP, 20100);
    enter(far, 1, ELSEWHERE);
    for (const port of [30000, 30001, 30100]) socket(far, 1, ELSEWHERE, port);
    const ptp = (server: number, ip: string, bytes: Uint8Array) => {
      const po = world.open("po", server, ip);
      world.data(po, bytes);
      return po;
    };
    // Both listen on the game's port 30; the friend's connect is for the one in its group.
    const wrong = ptp(far, HOME_IP, init(INIT_PTP_LISTEN, mac(1), 30));
    const right = ptp(far, ELSEWHERE, init(INIT_PTP_LISTEN, mac(1), 10030));
    const from = ptp(0, "10.0.0.2", init(INIT_PTP_CONNECT, mac(2), 4000, mac(1), 30));
    assert.equal(wrong.take().length, 0);
    const asked = right.take();
    assert.equal(asked.length, 10);
    assert.equal(asked[8]! | (asked[9]! << 8), 14000);
    const accept = ptp(far, ELSEWHERE, init(INIT_PTP_ACCEPT, mac(1), 10030, mac(2), 14000));
    assert.equal(accept.closedWith, undefined);
    assert.equal(from.take().length, 10);
    accept.take();
    world.data(from, Uint8Array.of(1, 2, 3));
    assert.deepEqual([...accept.take()], [1, 2, 3]);
  }
});

// 9. An unlinked hunter's vouch, and the log.

test("forgetHunter: an unlinked hunter isn't vouched for, so its port and name are anyone's", () => {
  const names = new Names([{ name: "Boss", discordId: "1" }]);
  const { hub, friend, thief, ctl, hunter, key } = squatted({ names });
  const claims = (link: Link) => coreOf(hub).identities.claims(connOf(hub, link));
  /** The name the friend sees on an identity packet with a protected one. */
  const shownAs = (from: FakeLink) => {
    hub.data(friend.po, pdp(HUB_MAC, 20100, statePacket(1, 0x8b, 1, 0, 0)));
    friend.po.take();
    hub.data(from, pdp(mac(2), 20100, identityPacket("Boss")));
    return packetName(datagrams(friend.po.take()).at(-1)!.payload, 4, 10);
  };
  const po = pdpLink(hub, 1, HOME_IP);
  prove(hub, po, mac(1), hunter, key);
  assert.equal(thief.po.closedWith, "replaced");
  assert.ok(claims(po));
  // Logged out: only the vouch says who it was.
  hub.closed(po);
  hub.closed(ctl);
  const back = player(hub, 1, { ip: HOME_IP, group: "POKKE" });
  assert.ok(claims(back.po));
  assert.equal(shownAs(back.po), "Boss");
  assert.equal(coreOf(hub).identities.vouches.size, 1);
  hub.forgetHunter("b2".repeat(16));
  assert.ok(claims(back.po), "another hunter's");
  hub.forgetHunter(hunter);
  assert.equal(coreOf(hub).identities.vouches.size, 0);
  assert.equal(claims(back.po), false);
  assert.equal(shownAs(back.po), "Hunter");
});

test("forgetHunter: the other servers don't vouch for it either", () => {
  const clock = new Clock();
  const { linker, hunter, key } = makeLinker(clock as unknown as ManualClock);
  const world = new World(2, clock, (server) => (server ? {} : { linker }));
  const ctl = world.open("ctl", 1, HOME_IP);
  world.data(ctl, login(mac(1), "P"));
  const po = world.open("po", 1, HOME_IP);
  world.data(po, init(INIT_PDP, mac(1), 20100));
  const through = { data: (_: Link, bytes: Uint8Array) => world.data(po, bytes) };
  prove(through as Hub, po as unknown as FakeLink, mac(1), hunter, key);
  for (const hub of world.hubs) assert.equal(coreOf(hub).identities.vouches.size, 1);
  world.hubs[0]!.forgetHunter(hunter);
  world.settle();
  for (const hub of world.hubs) assert.equal(coreOf(hub).identities.vouches.size, 0);
});

test("log: one address can't fill it with MACs it makes up, logged in or out, or PTP that fails", () => {
  const MINUTE = 60_000;
  const lines: string[] = [];
  const clock = new ManualClock();
  const hub = new Hub(clock.options({ log: (line) => lines.push(line) }));
  const said = (start: string) => lines.filter((l) => l.startsWith(start)).length;
  const connectPtp = (n: number, ip: string) => {
    const po = new NullLink(ip);
    hub.open("po", po);
    hub.data(po, init(INIT_PTP_CONNECT, mac(n), 4000, mac(1), 30));
    return po;
  };
  const macs = 3000;
  for (let n = 10; n < 10 + macs; n++) {
    const ctl = loginCtl(hub, n, THIEF);
    // One that fails with its login there, and one after.
    hub.closed(connectPtp(n, THIEF));
    const late = connectPtp(n, THIEF);
    hub.closed(ctl);
    hub.closed(late);
    clock.advance(MINUTE / macs);
  }
  const room = ({ perSecond, burst }: typeof LOG_LINES, share = 1) =>
    share * (burst + (perSecond * MINUTE) / 1000);
  const players = room(LOG_LINES, LOG_ADDRESS_SHARE);
  const strangers = room(LOG_ADDRESS_LINES);
  assert.ok(said("ptp ") > 0 && said("login ") > 0 && said("logout ") > 0);
  const loggedOut = lines.filter((l) => /^ptp \w+ \(not logged in\)/.test(l)).length;
  assert.ok(loggedOut > 0 && loggedOut <= strangers, `${loggedOut} with no login`);
  assert.ok(lines.length <= players + strangers + 1, `${lines.length} lines`);
  assert.ok(lines.some((l) => /\d+ earlier lines of this address's left out/.test(l)));

  // Another address has its own room.
  lines.length = 0;
  loginCtl(hub, 5, ELSEWHERE);
  assert.equal(said("login "), 1);
});

test("log: a stranger's failed PTP on a player's MAC doesn't keep the player's own out of it", () => {
  const lines: string[] = [];
  const hub = new Hub(new ManualClock().options({ log: (line) => lines.push(line) }));
  player(hub, 1, { ip: HOME_IP });
  player(hub, 2, { ip: "10.0.0.2" });
  const fails = (ip: string) => {
    const po = new NullLink(ip);
    hub.open("po", po);
    hub.data(po, init(INIT_PTP_CONNECT, mac(1), 4000, mac(2), 30));
    hub.closed(po);
    return lines.filter((l) => l.startsWith("ptp ")).length;
  };
  for (let k = 0; k < 100; k++) fails(THIEF);
  assert.equal(fails(THIEF), LOG_ADDRESS_LINES.burst);
  assert.equal(fails(HOME_IP), LOG_ADDRESS_LINES.burst + 1);
});

test("linked place: a proven or earlier holder keeps its port across a partition, and the newcomer is replaced", () => {
  // Proven victim on server 0 vs unlinked attacker on server 1 during a partition.
  {
    const clock = new Clock();
    const { linker, hunter, key } = makeLinker(clock as unknown as ManualClock);
    const world = new World(2, clock, (server) => (server ? {} : { linker }));
    const vCtl = world.open("ctl", 0, HOME_IP);
    world.data(vCtl, login(mac(1), "Victim"));
    const vPo = world.open("po", 0, HOME_IP);
    world.data(vPo, init(INIT_PDP, mac(1), 20100));
    const through = { data: (_: Link, bytes: Uint8Array) => world.data(vPo, bytes) };
    prove(through as Hub, vPo as unknown as FakeLink, mac(1), hunter, key);
    world.settle();

    world.part(0, 1);
    clock.pass(100);
    const aCtl = world.open("ctl", 1, THIEF);
    world.data(aCtl, login(mac(1), "Attacker"));
    const aPo = world.open("po", 1, THIEF);
    world.data(aPo, init(INIT_PDP, mac(1), 20100));
    world.settle();

    world.join(0, 1);
    world.settle();
    assert.equal(vPo.closedWith, undefined);
    assert.equal(aPo.closedWith, "replaced");
    assert.equal(connOf(world.hubs[0]!, vPo).mode, "pdp");
  }

  // Two unproven players: the earlier holder keeps the port on both servers after partition heal.
  {
    const clock = new Clock();
    const world = new World(2, clock);
    const vCtl = world.open("ctl", 0, HOME_IP);
    world.data(vCtl, login(mac(1), "First"));
    const vPo = world.open("po", 0, HOME_IP);
    world.data(vPo, init(INIT_PDP, mac(1), 20100));
    world.settle();

    world.part(0, 1);
    clock.pass(100);
    const aCtl = world.open("ctl", 1, THIEF);
    world.data(aCtl, login(mac(1), "Second"));
    const aPo = world.open("po", 1, THIEF);
    world.data(aPo, init(INIT_PDP, mac(1), 20100));
    world.settle();

    world.join(0, 1);
    world.settle();
    assert.equal(vPo.closedWith, undefined);
    assert.equal(aPo.closedWith, "replaced");
    assert.equal(connOf(world.hubs[0]!, vPo).mode, "pdp");
  }
});

test("leaveBehind: an older login ending kicks sockets opened after the newer login and marks its address a stranger", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const older = loginCtl(hub, 1, THIEF);
  const newer = loginCtl(hub, 1, HOME_IP);
  hub.data(newer, connect("HALL01"));
  const friend = player(hub, 2, { ip: "10.0.0.3", group: "HALL01" });

  // Older login opens a PDP socket AFTER the newer login's stamp.
  const olderPo = pdpLink(hub, 1, THIEF, 20100);
  assert.equal(olderPo.closedWith, undefined);

  // Older login ends: its socket must be closed and must not inherit the newer login's group.
  hub.closed(older);
  assert.equal(olderPo.closedWith, "its login ended");

  // A fresh socket from the ended older login's address must be held, not admitted into newer's group.
  friend.po.take();
  const after = new FakeLink(THIEF);
  hub.open("po", after);
  hub.data(after, init(INIT_PDP, mac(1), 20100));
  hub.data(after, pdp(BROADCAST_MAC, 20100, new Uint8Array([1, 2, 3, 4])));
  hub.flushAll();
  assert.equal(datagrams(friend.po.take()).length, 0);
});

test("leaveBehind: a stale carrier-NAT login displaced as logged in again does not lock out its address", () => {
  const clock = new ManualClock();
  const hub = new Hub(clock.options());
  const oldCtl = loginCtl(hub, 1, "10.0.0.1");
  const oldPo = pdpLink(hub, 1, "10.0.0.1", 20100);
  const friend = player(hub, 2, { ip: "10.0.0.9", group: "HALL01" });

  // Network drops silently (4 s): player logs in again from carrier address B, and carrier routes
  // a new relay socket through address A.
  clock.tick(4_000);
  const newCtl = loginCtl(hub, 1, "10.0.0.2");
  hub.data(newCtl, connect("HALL01"));
  const carrierPo = pdpLink(hub, 1, "10.0.0.1", 20105);

  // At 10 s the stale old login is dropped as "logged in again".
  clock.tick(6_000);
  hub.sweep();
  assert.equal(oldCtl.closedWith, "logged in again");
  assert.equal(oldPo.closedWith, "its login ended");
  // The carrier socket opened after the new login survives, and address A is NOT a stranger.
  assert.equal(carrierPo.closedWith, undefined);
  const laterPo = pdpLink(hub, 1, "10.0.0.1", 20100);
  assert.equal(laterPo.closedWith, undefined);
  assert.equal(connOf(hub, laterPo).mode, "pdp");
  friend.po.take();
  hub.data(laterPo, pdp(BROADCAST_MAC, 20100, new Uint8Array([9, 8, 7])));
  hub.flushAll();
  assert.equal(datagrams(friend.po.take()).length, 1);
});

test("addStrangers: strangers set is capped at MAX_STRANGERS and replicates only deltas", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const main = world.open("ctl", 0, "10.0.0.1");
  world.data(main, login(mac(1), "Owner"));
  world.settle();

  // Churn more than MAX_STRANGERS distinct IPv6 /64 prefixes on the same MAC.
  for (let k = 1; k <= MAX_STRANGERS + 20; k++) {
    const c = world.open("ctl", 0, `2001:db8:${k.toString(16)}::1`);
    world.data(c, login(mac(1), `S${k}`));
    world.closed(c);
  }
  world.settle();
  const owner0 = connOf(world.hubs[0]!, main);
  const owner1 = [...coreOf(world.hubs[1]!).registry.mirrors].find(
    (c) => c.kind === "ctl" && c.mac === "020000000001",
  )!;
  assert.equal(owner0.strangers?.size, MAX_STRANGERS);
  assert.deepEqual([...owner1.strangers!], [...owner0.strangers!]);
});

test("handBack across servers: reopened stranger socket is held immediately on the ended login's server", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const first = world.open("ctl", 0, HOME_IP);
  world.data(first, login(mac(1), "First"));
  world.data(first, connect("HALL01"));
  const second = world.open("ctl", 1, THIEF);
  world.data(second, login(mac(1), "Second"));
  const po = world.open("po", 1, THIEF);
  world.data(po, init(INIT_PDP, mac(1), 20100));
  world.settle();

  // Hold cross-server delivery so server 0 hasn't replied yet when THIEF reopens on server 1.
  world.held = true;
  world.closed(second);
  assert.equal(po.closedWith, "its login ended");
  const reopened = world.open("po", 1, THIEF);
  world.data(reopened, init(INIT_PDP, mac(1), 20100));
  assert.equal(connOf(world.hubs[1]!, reopened).mode, "init");
  world.held = false;
  world.settle();
  assert.equal(connOf(world.hubs[1]!, reopened).mode, "init");
});

test("offsetHere: moving a player with an ambiguous port and non-round offset between servers keeps the offset", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const ctl0 = world.open("ctl", 0, HOME_IP);
  world.data(ctl0, login(mac(1), "Mover"));
  const p1 = world.open("po", 0, HOME_IP);
  world.data(p1, init(INIT_PDP, mac(1), 20002)); // port 20001 + offset 1 (ambiguous alone)
  const p2 = world.open("po", 0, HOME_IP);
  world.data(p2, init(INIT_PDP, mac(1), 20101)); // port 20100 + offset 1 (resolves offset = 1)
  world.settle();
  world.closed(p2); // only ambiguous port 20002 remains open
  world.settle();

  // Player reconnects on server 1 from the same address with only port 20002 open.
  const ctl1 = world.open("ctl", 1, HOME_IP);
  world.data(ctl1, login(mac(1), "Mover"));
  world.settle();
  assert.equal(connOf(world.hubs[1]!, ctl1).offset, 1);
});

test("useOffsets: mixed-version server that sends no offset still translates a player's non-zero port offset", () => {
  const clock = new ManualClock();
  const hub = new Hub(
    clock.options({
      peers: { self: 1, send: () => {}, rtt: () => undefined, measures: () => false },
    }),
  );
  hub.peerUp(0);
  // Server 0 (simulating an older release) has the player's login and never sends `offset` for
  // sockets mirrored from server 1.
  const enc = (message: Record<string, unknown>) => {
    const text = JSON.stringify(message);
    const out = Buffer.alloc(1 + Buffer.byteLength(text));
    out[0] = 0;
    out.write(text, 1);
    return out;
  };
  hub.peerFrame(
    0,
    enc({
      t: "login",
      id: 1,
      mac: "020000000001",
      name: { $: Buffer.alloc(128).toString("base64") },
      product: "ULUS10391",
      ip: 1,
      addr: HOME_IP,
      stamp: 1,
    }),
  );
  const po = pdpLink(hub, 1, HOME_IP, 30100); // port 20100 + offset 10000
  assert.equal(connOf(hub, po).offset, 10000);
});

test("leaveBehind across servers: a stale login displaced on server 0 does not lock out its carrier address on server 1", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const oldCtl = world.open("ctl", 0, "10.0.0.1");
  world.data(oldCtl, login(mac(1), "Player"));
  world.settle();

  // Connection dies silently; 4 s later player logs in on server 1 from carrier address B while
  // carrier routes a relay socket through address A.
  clock.pass(4_000);
  const newCtl = world.open("ctl", 1, "10.0.0.2");
  world.data(newCtl, login(mac(1), "Player"));
  world.data(newCtl, connect("HALL01"));
  const carrierPo = world.open("po", 1, "10.0.0.1");
  world.data(carrierPo, init(INIT_PDP, mac(1), 20105));
  world.settle();

  // At 10 s server 0 kicks the stale login as "logged in again" and sends logout{replaced:true}.
  clock.pass(6_000);
  world.hubs[0]!.sweep();
  world.settle();
  assert.equal(oldCtl.closedWith, "logged in again");
  assert.equal(carrierPo.closedWith, undefined);
  assert.equal(connOf(world.hubs[1]!, carrierPo).mode, "pdp");
  // A later socket from address A is still admitted on server 1.
  const laterPo = world.open("po", 1, "10.0.0.1");
  world.data(laterPo, init(INIT_PDP, mac(1), 20100));
  world.settle();
  assert.equal(laterPo.closedWith, undefined);
  assert.equal(connOf(world.hubs[1]!, laterPo).mode, "pdp");
});

test("offsetHere across servers: turning true without changing offset still replicates here:true", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const ctl0 = world.open("ctl", 0, HOME_IP);
  world.data(ctl0, login(mac(1), "Player"));
  // Another address's socket on 30109 (game port 20109 + offset 10000) sets offset 10000 first.
  const otherPo = world.open("po", 0, ELSEWHERE);
  world.data(otherPo, init(INIT_PDP, mac(1), 30109));
  world.settle();
  // Own address's socket on 30109 opens, keeping offset 10000 but turning offsetHere true.
  const own1 = world.open("po", 0, HOME_IP);
  world.data(own1, init(INIT_PDP, mac(1), 30109));
  // Own ambiguous game port 10000 (+10000 = 20000) stays open when 30109 closes.
  const own2 = world.open("po", 0, HOME_IP);
  world.data(own2, init(INIT_PDP, mac(1), 20000));
  world.settle();
  world.closed(otherPo);
  world.closed(own1);
  world.settle();

  // Player logs in on server 1 with only ambiguous port 20000 open: must still read offset 10000.
  const ctl1 = world.open("ctl", 1, HOME_IP);
  world.data(ctl1, login(mac(1), "Player"));
  world.settle();
  assert.equal(connOf(world.hubs[1]!, ctl1).offset, 10_000);
});

test("stays: three servers with a partition and A1 -> B -> A2 converge on the same port owner", () => {
  const clock = new Clock();
  const world = new World(3, clock);
  const ctlA = world.open("ctl", 1, HOME_IP);
  world.data(ctlA, login(mac(1), "A"));
  const ctlB = world.open("ctl", 2, THIEF);
  world.data(ctlB, login(mac(1), "B"));
  const a1 = world.open("po", 1, HOME_IP);
  world.data(a1, init(INIT_PDP, mac(1), 20100));
  world.settle();

  // Link between servers 1 and 2 drops; B opens port 20100 on server 2; A reopens on server 0.
  world.part(1, 2);
  clock.pass(10);
  const b = world.open("po", 2, THIEF);
  world.data(b, init(INIT_PDP, mac(1), 20100));
  clock.pass(10);
  const a2 = world.open("po", 0, HOME_IP);
  world.data(a2, init(INIT_PDP, mac(1), 20100));
  world.settle();

  // Link heals: all three servers must agree that A2 owns port 20100 (no A2 > A1 > B > A2 cycle).
  world.join(1, 2);
  world.settle();
  const owners = world.hubs.map((h) => {
    const pdps = coreOf(h).seats.pdps;
    return pdps.get(0x020000000001)?.get(20100)?.addr;
  });
  assert.deepEqual(owners, [HOME_IP, HOME_IP, HOME_IP]);
  assert.equal(a2.closedWith, undefined);
  assert.equal(b.closedWith, "replaced");
});

test("stays: reconnecting from the same address keeps a held port when the old login goes stale", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const v1Ctl = world.open("ctl", 1, HOME_IP);
  world.data(v1Ctl, login(mac(1), "V"));
  const v1Po = world.open("po", 1, HOME_IP);
  world.data(v1Po, init(INIT_PDP, mac(1), 20100));
  world.settle();

  // Rival T opens the same port on server 0 and stays a rival.
  clock.pass(100);
  const tCtl = world.open("ctl", 0, THIEF);
  world.data(tCtl, login(mac(1), "T"));
  const tPo = world.open("po", 0, THIEF);
  world.data(tPo, init(INIT_PDP, mac(1), 20100));
  world.settle();
  assert.equal(connOf(world.hubs[0]!, tPo).mode, "rival");

  // V reconnects from the same address 4 s later and reopens 20100 (inheriting `since`).
  clock.pass(4_000);
  const v2Ctl = world.open("ctl", 1, HOME_IP);
  world.data(v2Ctl, login(mac(1), "V"));
  const v2Po = world.open("po", 1, HOME_IP);
  world.data(v2Po, init(INIT_PDP, mac(1), 20100));
  world.settle();
  assert.equal(v2Po.closedWith, undefined);

  // At 10 s V's old login goes stale and is kicked; V's newer socket must keep port 20100.
  clock.pass(6_000);
  world.hubs[1]!.sweep();
  world.settle();
  assert.equal(v1Ctl.closedWith, "logged in again");
  assert.equal(v2Po.closedWith, undefined);
  assert.equal(connOf(world.hubs[1]!, v2Po).mode, "pdp");
  assert.equal(connOf(world.hubs[0]!, tPo).mode, "rival");
});

test("stays: an idle earlier login on another server cannot evict a later login that already holds the port", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  const tCtl = world.open("ctl", 0, THIEF);
  world.data(tCtl, login(mac(1), "T"));
  world.settle();

  // V logs in later on server 1 and opens both PDP 20100 and PTP listener 5000.
  clock.pass(100);
  const vCtl = world.open("ctl", 1, HOME_IP);
  world.data(vCtl, login(mac(1), "V"));
  const vPo = world.open("po", 1, HOME_IP);
  world.data(vPo, init(INIT_PDP, mac(1), 20100));
  const vListen = world.open("po", 1, HOME_IP);
  world.data(vListen, init(INIT_PTP_LISTEN, mac(1), 5000));
  world.settle();

  // T then tries to open the same PDP port and PTP listener on server 0.
  clock.pass(100);
  const tPo = world.open("po", 0, THIEF);
  world.data(tPo, init(INIT_PDP, mac(1), 20100));
  const tListen = world.open("po", 0, THIEF);
  world.data(tListen, init(INIT_PTP_LISTEN, mac(1), 5000));
  world.settle();

  assert.equal(vPo.closedWith, undefined);
  assert.equal(connOf(world.hubs[1]!, vPo).mode, "pdp");
  assert.equal(connOf(world.hubs[0]!, tPo).mode, "rival");
  assert.equal(vListen.closedWith, undefined);
  assert.equal(tListen.closedWith, IN_USE);
});

test("stays: 3-server full partition (A1, B, A2) and 4-server star (A1, B, A2, B') converge without cycles or losing all sockets", () => {
  // 3-server full partition: all 3 links cut before A1, B, A2 open, then all 3 heal.
  {
    const clock = new Clock();
    const world = new World(3, clock);
    const ctlA = world.open("ctl", 1, HOME_IP);
    world.data(ctlA, login(mac(1), "A"));
    const ctlB = world.open("ctl", 2, THIEF);
    world.data(ctlB, login(mac(1), "B"));
    world.settle();

    world.part(0, 1);
    world.part(0, 2);
    world.part(1, 2);
    const a1 = world.open("po", 1, HOME_IP);
    world.data(a1, init(INIT_PDP, mac(1), 20100));
    clock.pass(10);
    const b = world.open("po", 2, THIEF);
    world.data(b, init(INIT_PDP, mac(1), 20100));
    clock.pass(10);
    const a2 = world.open("po", 0, HOME_IP);
    world.data(a2, init(INIT_PDP, mac(1), 20100));
    world.settle();

    world.join(0, 1);
    world.join(0, 2);
    world.join(1, 2);
    world.settle();

    const owners = world.hubs.map((h) => {
      const pdps = coreOf(h).seats.pdps;
      return pdps.get(0x020000000001)?.get(20100)?.addr;
    });
    assert.deepEqual(owners, [HOME_IP, HOME_IP, HOME_IP]);
    assert.equal(a1.closedWith, undefined);
    assert.equal(b.closedWith, "replaced");
    assert.equal(a2.closedWith, "replaced");
  }

  // 4-server star: 1, 2, 3 partitioned from each other but linked to 0; A1 on 1, B on 2, A2 on 3, B' on 0.
  {
    const clock = new Clock();
    const world = new World(4, clock);
    const ctlA = world.open("ctl", 0, HOME_IP);
    world.data(ctlA, login(mac(1), "A"));
    const ctlB = world.open("ctl", 0, THIEF);
    world.data(ctlB, login(mac(1), "B"));
    world.settle();

    world.part(1, 2);
    world.part(1, 3);
    world.part(2, 3);
    const a1 = world.open("po", 1, HOME_IP);
    world.data(a1, init(INIT_PDP, mac(1), 20100));
    clock.pass(10);
    const b = world.open("po", 2, THIEF);
    world.data(b, init(INIT_PDP, mac(1), 20100));
    clock.pass(10);
    const a2 = world.open("po", 3, HOME_IP);
    world.data(a2, init(INIT_PDP, mac(1), 20100));
    clock.pass(10);
    const b2 = world.open("po", 0, THIEF);
    world.data(b2, init(INIT_PDP, mac(1), 20100));
    world.settle();

    const extra = world.open("ctl", 0, ELSEWHERE);
    world.data(extra, login(mac(1), "C"));
    world.join(1, 2);
    world.join(1, 3);
    world.join(2, 3);
    world.settle();

    const owners = world.hubs.map((h) => {
      const pdps = coreOf(h).seats.pdps;
      return pdps.get(0x020000000001)?.get(20100)?.addr;
    });
    assert.deepEqual(owners, [HOME_IP, HOME_IP, HOME_IP, HOME_IP]);
    assert.equal(a1.closedWith, undefined);
  }
});

test("carrier NAT: a hunter whose sockets come from addresses near their login's is in the party's pact vote, on one server or two", () => {
  for (const [servers, feature] of [
    [1, 20109],
    [2, 20109],
    [1, 20105],
  ] as const) {
    const clock = new Clock();
    const news: string[] = [];
    // The votes are the home's; the guest is on the other server.
    const world = new World(servers, clock, (server) =>
      server ? {} : { pacts: new Pacts({ now: () => clock.now }), log: (l) => void news.push(l) },
    );
    const open = (kind: "ctl" | "po", server: number, ip: string, first: Uint8Array) => {
      const link = world.open(kind, server, ip);
      world.data(link, first);
      return link;
    };
    const host = open("ctl", 0, "198.51.100.7", login(mac(2), "P2", "WHST00002"));
    world.data(host, connect("MHP2Q000"));
    const hostGame = open("po", 0, "198.51.100.7", init(INIT_PDP, mac(2), 10000));
    const hostShared = open("po", 0, "198.51.100.7", init(INIT_PDP, mac(2), 20109));
    const there = servers - 1;
    const guest = open("ctl", there, "203.0.113.194", login(mac(1), "P1", "WHST00002"));
    world.data(guest, connect("MHP2Q000"));
    const shared = open("po", there, "203.0.113.198", init(INIT_PDP, mac(1), feature + 10000));
    const game = open("po", there, "203.0.113.195", init(INIT_PDP, mac(1), 20000));
    world.settle();

    world.data(hostGame, pdp(BROADCAST_MAC, 20000, hallState(5)));
    world.data(game, pdp(BROADCAST_MAC, 30000, hallState(4)));
    world.settle();
    for (const hub of world.hubs)
      assert.equal(
        coreOf(hub).sessions.inVote([...coreOf(hub).sessions.logins.get(keyOf(1))!][0]!).state,
        4,
      );
    const ask = pactPacket(2011, 0);
    ask[HEADER + 2] = 1; // ELIGIBLE
    const pactNews = () => news.filter((l) => l.startsWith("pact"));
    world.data(hostShared, pdp(BEACON_BSSID, 20109, ask));
    world.settle();
    assert.deepEqual(pactNews(), [], "the host's vote waits for them");
    world.data(shared, pdp(BEACON_BSSID, feature + 10000, ask));
    world.settle();
    assert.equal(pactNews().length, 1);
    assert.match(pactNews()[0]!, /vote open after 0\.0 s with .*"P2", .*"P1"$/);
    const states = datagrams(shared.take()).filter((d) => d.payload[4] === PACT_STATE);
    assert.equal(states.length, 1, "they're told of it");
  }
});

test("voteVoiceOf: a near address is heard for the vote alone, and not beside the player's own port, on a shared MAC or from far", () => {
  const world = () => {
    const souls = new Souls();
    const pacts = new Pacts();
    const hub = new Hub(new ManualClock().options({ souls, pacts }));
    const login = connOf(hub, loginCtl(hub, 1, "203.0.113.194", "MHP2Q000"));
    const say = (ip: string) => {
      const game = pdpLink(hub, 1, ip, 10000);
      const shared = pdpLink(hub, 1, ip, 20109);
      broadcast(hub, game, hallCard("Spoof"), 20000);
      broadcast(hub, game, hallState(5), 20000);
      for (const said of [pactPacket(77, 0x87), soulPacket(5, -100)])
        hub.data(shared, pdp(BEACON_BSSID, 20109, said));
      return [coreOf(hub).sessions.inVote(login).state, pacts.size, souls.size];
    };
    return { hub, login, say };
  };
  const near = world();
  assert.deepEqual(near.say("203.0.113.195"), [5, 1, 1]);
  const { hallState: state, hallName, quest, outAt } = near.login;
  assert.deepEqual([state, hallName, quest, outAt], [0, undefined, undefined, undefined]);

  assert.deepEqual(world().say("203.0.114.195"), [0, 0, 0], "far");

  const shared = world();
  const newer = connOf(shared.hub, loginCtl(shared.hub, 1, "203.0.113.200", "MHP2Q000"));
  assert.deepEqual(shared.say("203.0.113.195"), [0, 0, 0], "a shared MAC");
  assert.equal(coreOf(shared.hub).sessions.inVote(newer).state, 0);

  for (const feature of [20109, 20105]) {
    const own = world();
    for (const port of [10000, feature]) pdpLink(own.hub, 1, "203.0.113.194", port);
    for (const port of [12345, 20000, 20001, 20102, 20109]) {
      const po = pdpLink(own.hub, 1, "203.0.113.99", port);
      broadcast(own.hub, po, hallState(2), 20000);
      own.hub.data(po, pdp(BEACON_BSSID, 20109, pactPacket(77, 0x87)));
    }
    assert.deepEqual(own.say("203.0.113.99"), [0, 0, 0], `beside their own ${feature}`);
  }
});

test("inVote: a near socket's word of the hall counts only while it's open and the player's own isn't, on every server, one just linked too", () => {
  const world = new World(2, new Clock());
  const open = (kind: "ctl" | "po", server: number, ip: string, hello: Uint8Array) => {
    const link = world.open(kind, server, ip);
    world.data(link, hello);
    return link;
  };
  const game = (server: number, ip: string, state: number) => {
    const po = open("po", server, ip, init(INIT_PDP, mac(1), 10000));
    world.data(po, pdp(BROADCAST_MAC, 20000, hallState(state)));
    return po;
  };
  const ctl = open("ctl", 0, "203.0.113.194", login(mac(1), "P1", "WHST00002"));
  world.data(ctl, connect("MHP2Q000"));
  world.settle();
  const states = () => {
    world.settle();
    return world.hubs.map((hub) => {
      const { sessions } = coreOf(hub);
      return sessions.inVote([...sessions.logins.get(keyOf(1))!][0]!).state;
    });
  };
  const near = game(1, "203.0.113.195", 4);
  assert.deepEqual(states(), [4, 4]);
  // They lose each other, and are told again.
  world.part(0, 1);
  world.join(0, 1);
  assert.deepEqual(states(), [4, 4], "linked again");
  world.hubs[1]!.closed(near);
  assert.deepEqual(states(), [0, 0], "closed");
  const own = game(0, "203.0.113.194", 2);
  assert.deepEqual(states(), [2, 2], "their own");
  world.hubs[0]!.closed(own);
  const again = game(0, "203.0.113.196", 5);
  assert.deepEqual(states(), [5, 5], "near again");
  const { hallTaker } = coreOf(world.hubs[1]!).sessions.inVote(
    [...coreOf(world.hubs[1]!).sessions.logins.get(keyOf(1))!][0]!,
  );
  assert.ok(hallTaker, "who took the quest, too");
  world.data(ctl, Uint8Array.of(OPCODE_DISCONNECT));
  world.data(ctl, connect("MHP2Q001"));
  assert.deepEqual(states(), [0, 0], "another hall");
  world.data(again, pdp(BROADCAST_MAC, 20000, hallState(5)));
  assert.deepEqual(states(), [5, 5], "said again there");
  // A last word of the hall they've left, on its way as they leave it.
  world.data(ctl, Uint8Array.of(OPCODE_DISCONNECT));
  world.data(again, pdp(BROADCAST_MAC, 20000, hallState(4)));
  world.data(ctl, connect("MHP2Q002"));
  assert.deepEqual(states(), [0, 0], "after they left");
});

test("a near socket's hall packets use up its own news, not the player's", () => {
  const hub = new Hub(new ManualClock().options());
  const login = connOf(hub, loginCtl(hub, 1, "203.0.113.194", "MHP2Q000"));
  const near = pdpLink(hub, 1, "203.0.113.195", 10000);
  for (let k = 0; k < 50; k++) broadcast(hub, near, hallState(4 + (k % 2)), 20000);
  broadcast(hub, pdpLink(hub, 1, "203.0.113.194", 10000), hallState(5), 20000);
  assert.equal(login.hallState, 5);
});

test("carrier NAT: the game's 10000 alone at the login's address reads as the default offset if those near do, and no other", () => {
  for (const [ip, offset, read] of [
    ["203.0.113.195", 10000, 10000],
    ["203.0.113.195", 7000, 0],
    ["9.9.9.8", 10000, 0],
  ] as const) {
    const { enter, socket, offsetOn } = offsetWorld(1);
    enter(0, 1, "203.0.113.194", "MHP2Q000");
    socket(0, 1, ip, 20109 + offset);
    socket(0, 1, "203.0.113.194", 20000);
    assert.equal(offsetOn(0, 1), read);
    // Settled: nobody else's count from here on, nor do theirs going.
    socket(0, 1, "9.9.9.9", 27000);
    assert.equal(offsetOn(0, 1), read);
    socket(0, 1, "203.0.113.194", 10000);
    assert.equal(offsetOn(0, 1), 0, "one of their own that only fits 0");
  }
});

test("carrier NAT: the default offset said by near sockets stands as they close, and is taken up from ones that open later", () => {
  const hub = () => new Hub(new ManualClock().options());
  const before = hub();
  const first = connOf(before, loginCtl(before, 1, "203.0.113.194", "MHP2Q000"));
  before.closed(pdpLink(before, 1, "203.0.113.195", 30100)); // the village's, before the hall's
  pdpLink(before, 1, "203.0.113.194", 20000);
  assert.equal(first.offset, 10000);

  const after = hub();
  const second = connOf(after, loginCtl(after, 1, "203.0.113.194", "MHP2Q000"));
  pdpLink(after, 1, "203.0.113.194", 20000);
  pdpLink(after, 1, "203.0.113.195", 30109);
  assert.equal(second.offset, 10000);

  // The features' gone, and the game's opened again at the login's own; or only the hall's near.
  const quest = hub();
  const leaving = connOf(quest, loginCtl(quest, 1, "203.0.113.194", "MHP2Q000"));
  const shared = pdpLink(quest, 1, "203.0.113.195", 30109);
  const game = pdpLink(quest, 1, "203.0.113.195", 20000);
  quest.closed(shared);
  quest.closed(game);
  pdpLink(quest, 1, "203.0.113.194", 20000);
  assert.equal(leaving.offset, 10000);
  const hall = hub();
  const alone = connOf(hall, loginCtl(hall, 1, "203.0.113.194", "MHP2Q000"));
  pdpLink(hall, 1, "203.0.113.195", 30000);
  pdpLink(hall, 1, "203.0.113.194", 20000);
  assert.equal(alone.offset, 10000);

  // Nobody near moves one that has been seen at 0, whatever it has open now.
  const zero = hub();
  const settled = connOf(zero, loginCtl(zero, 1, "203.0.113.194", "MHP2Q000"));
  const own = [10000, 20109].map((port) => pdpLink(zero, 1, "203.0.113.194", port));
  pdpLink(zero, 1, "203.0.113.194", 20000);
  for (const po of own) zero.closed(po);
  pdpLink(zero, 1, "203.0.113.195", 30109);
  assert.equal(settled.offset, 0);

  // One read as anything else stays: this one's 10000 alone is the hall's port at the default.
  const other = hub();
  const third = connOf(other, loginCtl(other, 1, "203.0.113.194", "MHP2Q000"));
  const features = pdpLink(other, 1, "203.0.113.194", 40109);
  pdpLink(other, 1, "203.0.113.194", 30000);
  other.closed(features);
  pdpLink(other, 1, "203.0.113.195", 30109);
  assert.equal(third.offset, 20000);
});

test("port offsets: the other player on a shared MAC doesn't settle a tie among a player's own", () => {
  const hub = new Hub(new ManualClock().options());
  loginCtl(hub, 1, "203.0.113.195", "MHP2Q000");
  pdpLink(hub, 1, "203.0.113.195", 30109);
  const login = connOf(hub, loginCtl(hub, 1, "203.0.113.194", "MHP2Q001"));
  pdpLink(hub, 1, "203.0.113.194", 20000);
  assert.equal(login.offset, 0);
});

test("a hall packet from where no vote would count it isn't kept or told of", () => {
  const hub = new Hub(new ManualClock().options());
  loginCtl(hub, 1, "203.0.113.194", "MHP2Q000");
  const far = pdpLink(hub, 1, "9.9.9.9", 10000);
  broadcast(hub, far, hallState(5), 20000);
  assert.equal(connOf(hub, far).says, undefined);
});
