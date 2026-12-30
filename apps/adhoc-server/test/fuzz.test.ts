import assert from "node:assert/strict";
import { test } from "node:test";
import { Hub, type Link } from "../src/hub.js";
import { ghostPacket, identityPacket, statePacket } from "../src/ghost.js";
import { HUB_MAC } from "../src/protocol.js";
import { coreOf } from "./core-of.js";

/** A small seeded PRNG (mulberry32): a failing run replays from its seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    bytes: (n: number) => Uint8Array.from({ length: n }, () => Math.floor(next() * 256)),
  };
}
type Rng = ReturnType<typeof rng>;

let sinks = 0;

class Sink implements Link {
  /** A few addresses, so the per-address count is exercised. */
  ip = `10.0.0.${sinks++ % 4}`;
  closedWith?: string;
  sent = 0;
  send(data: Uint8Array) {
    this.sent += data.length;
  }
  close(reason: string) {
    this.closedWith = reason;
  }
}

/** A hub with its timers in hand, and the way to look at what it keeps. */
function rig() {
  const timers = new Map<number, () => void>();
  let id = 0;
  let now = 1_000_000;
  const hub = new Hub({
    flushMs: 0,
    now: () => now,
    setTimer: (fn) => {
      timers.set(++id, fn);
      return id;
    },
    clearTimer: (h) => void timers.delete(h as number),
    interest: { nearest: 2, farEveryMs: 500, max: 3 },
  });
  const core = coreOf(hub);
  return {
    hub,
    /** Runs every timer that is waiting, as time passing would. */
    fire(ms = 10_000) {
      now += ms;
      for (const [k, fn] of [...timers]) {
        timers.delete(k);
        fn();
      }
    },
    /** What the hub still holds: all of it should be gone when every link has closed. */
    held() {
      return {
        conns: core.registry.conns.size,
        users: core.sessions.users.size,
        groups: core.groups.groups.size,
        pdps: core.seats.pdps.size,
        listeners: core.seats.listeners.size,
        connects: core.ptp.connects.size,
        pending: core.outbox.pending.size,
        perIp: core.registry.perIp.size,
        perMac: core.registry.perMac.size,
        waiting: core.relay.waiting.size,
      };
    },
    timers,
  };
}

const NOTHING = {
  conns: 0,
  users: 0,
  groups: 0,
  pdps: 0,
  listeners: 0,
  connects: 0,
  pending: 0,
  perIp: 0,
  perMac: 0,
  waiting: 0,
};

function mac(n: number): Uint8Array {
  return Uint8Array.of(0x02, 0, 0, 0, n >> 8, n & 0xff);
}

function login(m: Uint8Array, name: string, product: string): Uint8Array {
  const out = new Uint8Array(144);
  out[0] = 1;
  out.set(m, 1);
  out.set(new TextEncoder().encode(name), 7);
  out.set(new TextEncoder().encode(product), 135);
  return out;
}

function join(group: string): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = 2;
  out.set(new TextEncoder().encode(group), 1);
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

function ptp(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.length);
  new DataView(out.buffer).setUint32(0, payload.length, true);
  out.set(payload, 4);
  return out;
}

/** Feeds `bytes` in random pieces. */
function feed(hub: Hub, link: Link, bytes: Uint8Array, r: Rng) {
  for (let at = 0; at < bytes.length;) {
    const n = 1 + r.int(Math.min(bytes.length - at, r.pick([1, 3, 17, 200, 100_000])));
    hub.data(link, bytes.subarray(at, at + n));
    at += n;
  }
}

/** Valid packets to mutate: what real clients send, for a handful of players. */
function corpus(r: Rng): Uint8Array[] {
  const out: Uint8Array[] = [];
  const peers = [1, 2, 3, 4];
  for (const n of peers) {
    const other = mac(r.pick(peers));
    out.push(login(mac(n), `P${n}`, "ULES01213"), join(r.pick(["POKKE", "A", "ZZZZZZZZ"])));
    for (const type of [0, 1, 2, 3, 4]) {
      out.push(init(type, mac(n), 20100 + r.int(3), other, 20100 + r.int(3)));
    }
    out.push(pdp(other, 20100, r.bytes(r.int(120))));
    out.push(
      pdp(
        new Uint8Array(6).fill(0xff),
        20100,
        ghostPacket(r.int(1000), 1, 2, r.next() * 50, r.next() * 50),
      ),
    );
    // v2: state and identity to the hub, and a v1 packet to it (a broadcast's copy).
    out.push(
      pdp(HUB_MAC, 20100, statePacket(r.int(1000), 1, r.int(4), r.next() * 50, r.next() * 50)),
    );
    out.push(pdp(HUB_MAC, 20100, identityPacket(`P${n}`, r.bytes(72))));
    out.push(pdp(HUB_MAC, 20100, ghostPacket(r.int(1000), 1, 2, r.next() * 50, r.next() * 50)));
    out.push(pdp(other, 20100, statePacket(r.int(1000), 1, 2, r.next() * 50, r.next() * 50)));
    out.push(ptp(r.bytes(r.int(60))));
  }
  out.push(Uint8Array.of(0), Uint8Array.of(3), Uint8Array.of(4), Uint8Array.of(7, ...r.bytes(64)));
  return out;
}

function mutate(packet: Uint8Array, r: Rng): Uint8Array {
  const out = Uint8Array.from(packet);
  switch (r.int(5)) {
    case 0: // flip a few bytes
      for (let k = 0; k < 1 + r.int(4); k++) {
        const at = r.int(out.length);
        out[at] = out[at]! ^ (1 << r.int(8));
      }
      return out;
    case 1: // set one byte to an edge value
      if (out.length) out[r.int(out.length)] = r.pick([0, 1, 0x7f, 0x80, 0xff]);
      return out;
    case 2: // truncate
      return out.subarray(0, r.int(out.length + 1));
    case 3: // a length field at its extremes
      if (out.length >= 14)
        new DataView(out.buffer).setUint32(10, r.pick([0, 1, 0xffff, 0xffffffff]), true);
      return out;
    default: // junk
      return r.bytes(r.int(300));
  }
}

const SEEDS = Array.from({ length: 40 }, (_, k) => 0x5eed + k * 7919);

test("fuzz: random bytes on any connection never throw, and closing everything leaves nothing", () => {
  for (const seed of SEEDS) {
    const r = rng(seed);
    const { hub, fire, held } = rig();
    const links: Sink[] = [];
    try {
      for (let step = 0; step < 300; step++) {
        const roll = r.next();
        if (roll < 0.2 || !links.length) {
          const link = new Sink();
          links.push(link);
          hub.open(r.pick(["ctl", "po"] as const), link);
        } else if (roll < 0.3) {
          hub.closed(links.splice(r.int(links.length), 1)[0]!);
        } else if (roll < 0.35) {
          fire(r.pick([100, 1000, 10_000]));
        } else {
          feed(hub, r.pick(links), r.bytes(r.int(400)), r);
        }
      }
    } catch (error) {
      throw new Error(`seed ${seed}: ${(error as Error).stack}`);
    }
    for (const link of links) hub.closed(link);
    fire();
    assert.deepEqual(held(), NOTHING, `seed ${seed}`);
  }
});

test("fuzz: mutated real packets, in any order, split anywhere", () => {
  for (const seed of SEEDS) {
    const r = rng(seed);
    const { hub, fire, held } = rig();
    const packets = corpus(r);
    const links: Sink[] = [];
    try {
      for (let k = 0; k < 8; k++) {
        const link = new Sink();
        links.push(link);
        hub.open(k % 2 ? "po" : "ctl", link);
      }
      for (let step = 0; step < 600; step++) {
        const link = r.pick(links);
        let packet = r.pick(packets);
        if (r.next() < 0.5) packet = mutate(packet, r);
        feed(hub, link, packet, r);
        if (r.next() < 0.05) fire(r.pick([100, 1000, 10_000]));
        if (r.next() < 0.03) {
          // A player drops and comes back as a new connection.
          const at = r.int(links.length);
          hub.closed(links[at]!);
          links[at] = new Sink();
          hub.open(at % 2 ? "po" : "ctl", links[at]);
        }
      }
      hub.stats();
    } catch (error) {
      throw new Error(`seed ${seed}: ${(error as Error).stack}`);
    }
    for (const link of links) hub.closed(link);
    fire();
    assert.deepEqual(held(), NOTHING, `seed ${seed}`);
  }
});

test("fuzz: well-formed play in random order and with random drops leaves nothing behind", () => {
  for (const seed of SEEDS) {
    const r = rng(seed);
    const { hub, fire, held } = rig();
    const players = Array.from({ length: 6 }, (_, k) => ({
      n: k + 1,
      ctl: undefined as Sink | undefined,
      po: [] as Sink[],
    }));
    const live = (s?: Sink) => s && !s.closedWith;
    try {
      for (let step = 0; step < 500; step++) {
        const p = r.pick(players);
        const q = r.pick(players);
        switch (r.int(10)) {
          case 0:
            if (!live(p.ctl)) {
              p.ctl = new Sink();
              hub.open("ctl", p.ctl);
              hub.data(
                p.ctl,
                login(mac(p.n), `P${p.n}`, r.pick(["ULES01213", "ULUS10391", "WHST00001"])),
              );
              hub.data(p.ctl, join(r.pick(["POKKE", "TWO"])));
            }
            break;
          case 1:
            if (live(p.ctl)) hub.data(p.ctl!, Uint8Array.of(r.pick([0, 3, 4])));
            break;
          case 2: {
            if (!live(p.ctl)) break;
            const link = new Sink();
            p.po.push(link);
            hub.open("po", link);
            hub.data(
              link,
              init(r.pick([0, 1, 2, 3, 4]), mac(p.n), 20100 + r.int(2), mac(q.n), 20100 + r.int(2)),
            );
            break;
          }
          case 3:
          case 4:
          case 5:
            for (const link of p.po.filter(live)) {
              hub.data(
                link,
                r.pick([
                  pdp(mac(q.n), 20100 + r.int(2), r.bytes(r.int(80))),
                  pdp(
                    new Uint8Array(6).fill(0xff),
                    20100,
                    ghostPacket(r.int(1000), 1, r.int(4), r.next() * 50, r.next() * 50),
                  ),
                  pdp(
                    r.pick([HUB_MAC, mac(q.n)]),
                    20100,
                    ghostPacket(r.int(1000), 1, r.int(4), r.next() * 50, r.next() * 50),
                  ),
                  pdp(
                    HUB_MAC,
                    20100 + r.int(2),
                    statePacket(r.int(1000), r.int(2), r.int(4), r.next() * 50, r.next() * 50, {
                      inVillage: r.next() < 0.9,
                    }),
                  ),
                  pdp(HUB_MAC, 20100, identityPacket(`P${r.int(3)}`)),
                  ptp(r.bytes(r.int(80))),
                ]),
              );
            }
            break;
          case 6:
            if (p.ctl) hub.closed(p.ctl);
            break;
          case 7:
            if (p.po.length) hub.closed(p.po.splice(r.int(p.po.length), 1)[0]!);
            break;
          default:
            fire(r.pick([50, 300, 6000]));
        }
      }
      hub.stats();
    } catch (error) {
      throw new Error(`seed ${seed}: ${(error as Error).stack}`);
    }
    for (const p of players) {
      if (p.ctl) hub.closed(p.ctl);
      for (const link of p.po) hub.closed(link);
    }
    fire();
    assert.deepEqual(held(), NOTHING, `seed ${seed}`);
  }
});

test("a relay socket cannot make the server hold unbounded input", () => {
  const MB = 1 << 20;
  for (const type of [1, 2]) {
    // A listener, and a connect that is never accepted, each sent 64 MB.
    const { hub } = rig();
    const ctl = new Sink();
    hub.open("ctl", ctl);
    hub.data(ctl, login(mac(1), "P1", "ULES01213"));
    const link = new Sink();
    hub.open("po", link);
    hub.data(link, init(type, mac(1), 30, mac(2), 31));
    const chunk = new Uint8Array(MB);
    for (let k = 0; k < 64 && !link.closedWith; k++) hub.data(link, chunk);
    const conn = coreOf(hub).registry.conns.get(link);
    const held = conn?.inbuf.length ?? 0;
    assert.ok(
      link.closedWith !== undefined || held < 4 * MB,
      `init type ${type}: ${held} bytes held, connection ${link.closedWith ?? "open"}`,
    );
  }
});

test("a relay socket that never sends its init is dropped", () => {
  const { hub, fire, held } = rig();
  const link = new Sink();
  hub.open("po", link);
  fire(60_000);
  assert.ok(
    link.closedWith !== undefined || held().conns === 0,
    "a silent relay socket is still held a minute on",
  );
});
