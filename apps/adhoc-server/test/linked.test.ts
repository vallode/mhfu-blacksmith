/**
 * Linked servers (peers.ts) against one: the same players doing the same things, all on one
 * server and spread over three, have to be sent the same bytes. Then what one server can't show:
 * things crossing on the way, and servers that lose each other.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ghostPacket, identityPacket, statePacket } from "../src/ghost.js";
import { type Hub, type HubOptions, MEASURE_MS, PLACE_PORT, PLACE_SIZE } from "../src/hub.js";
import { LINK_MAGIC, type Linker } from "../src/link.js";
import { Names } from "../src/names.js";
import { PACT, PACT_SIZE, PACT_VERSION, Pacts } from "../src/pacts.js";
import { BEACON_BSSID, HUB_MAC, macKey } from "../src/protocol.js";
import { PING, PING_SIZE } from "../src/signal.js";
import { REPORT, REPORT_SIZE, REPORT_VERSION } from "../src/quest-log.js";
import { SOUL, SOUL_SIZE, SOUL_VERSION, Souls } from "../src/souls.js";
import { Clock, type Sink, World } from "./linked.js";
import { coreOf } from "./core-of.js";

/** mulberry32: a failing run replays from its seed. */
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
  return {
    next,
    int,
    pick: <T>(items: readonly T[]): T => items[int(items.length)]!,
    bytes: (n: number) => Uint8Array.from({ length: n }, () => int(256)),
  };
}

const mac = (n: number) => Uint8Array.of(0x02, 0, 0, 0, 0, n);
const EVERYONE = new Uint8Array(6).fill(0xff);
const text = (s: string) => new TextEncoder().encode(s);

function login(m: Uint8Array, name: string, product: string): Uint8Array {
  const out = new Uint8Array(144);
  out[0] = 1;
  out.set(m, 1);
  out.set(text(name), 7);
  out.set(text(product), 135);
  return out;
}

function join(group: string): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = 2;
  out.set(text(group), 1);
  return out;
}

function chat(line: string): Uint8Array {
  const out = new Uint8Array(65);
  out[0] = 7;
  out.set(text(line), 1);
  return out;
}

function init(type: number, src: Uint8Array, sport: number, dst = new Uint8Array(6), dport = 0) {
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

/** A hall packet of the game's (hall.test.ts has them in full). */
function hallPacket(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(24 + body.length);
  out.set([0, 0, 0, 0, 0x01, 0x10, type, 0x02], 0);
  out[8] = body.length >> 8;
  out[9] = body.length & 0xff;
  out.set(EVERYONE, 14);
  out.set(body, 24);
  return out;
}

function card(name: string): Uint8Array {
  const body = new Uint8Array(50);
  body[1] = 0x12;
  body.set(new Uint8Array(Buffer.from(name, "utf16le")), 2);
  return hallPacket(0x64, body);
}

function hallState(value: number, taker: Uint8Array): Uint8Array {
  const body = new Uint8Array(162);
  body.set(taker, TAKER_AT);
  body[161] = value;
  return hallPacket(0x61, body);
}

/** A packet to the beacon: link.ts's header, then `body`. */
function service(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, LINK_MAGIC, true);
  out[4] = type;
  out.set(body, 8);
  return out;
}

const PROVE = 200;

/**
 * A linker that takes a hunter's word for who it is, and says back what it was told of the
 * sender: the home server has to know as much of another's player as of its own.
 */
function fakeLinker(
  names = new Map([
    ["h1", "Vallode"],
    ["h2", "Kew"],
  ]),
): Linker {
  return {
    discordName: (id: string) => names.get(id),
    accountOf: (id: string) => names.get(id) && `account ${id}`,
    packet(from: { mac: Uint8Array; addr?: string; hunter?: string }, payload: Uint8Array) {
      const hunter = payload[4] === PROVE ? `h${payload[8]}` : undefined;
      const heard = `${macKey(from.mac)} ${from.addr} ${from.hunter} ${hunter}`;
      return { replies: [text(heard)], hunter };
    },
  } as unknown as Linker;
}

function options(clock: Clock) {
  return (server: number): Partial<HubOptions> => {
    let n = 0;
    return {
      aliveEvery: 4,
      interest: { nearest: 2, farEveryMs: 500, max: 4 },
      names: new Names([{ name: "Vallode", discordId: "account h1" }]),
      welcome: "Hello",
      relayHelp: "No relay",
      ...(server === 0
        ? {
            linker: fakeLinker(),
            pacts: new Pacts({ now: () => clock.now, random: () => ++n }),
            souls: new Souls(),
          }
        : {}),
    };
  };
}

/** What a control connection got, with the made-up addresses as the MACs they were said to be. */
function readControl(bytes: Uint8Array, ips: Map<number, string>): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const hex = (from: number, to: number) => Buffer.from(bytes.subarray(from, to)).toString("hex");
  const out: string[] = [];
  let scans: string[] = [];
  for (let at = 0; at < bytes.length;) {
    switch (bytes[at]) {
      case 2: {
        const who = hex(at + 129, at + 135);
        ips.set(view.getUint32(at + 135), who);
        out.push(`connect ${hex(at + 1, at + 129)} ${who}`);
        at += 139;
        break;
      }
      case 3:
        out.push(`disconnect ${ips.get(view.getUint32(at + 1)) ?? "?"}`);
        at += 5;
        break;
      case 4:
        scans.push(`scan ${hex(at + 1, at + 15)}`);
        at += 15;
        break;
      case 5:
        // A server lists its groups in the order they came to it.
        out.push(...scans.sort(), "scanned");
        scans = [];
        at += 1;
        break;
      case 6:
        out.push(`bssid ${hex(at + 1, at + 7)}`);
        at += 7;
        break;
      case 7:
        out.push(`chat ${hex(at + 1, at + 193)}`);
        at += 193;
        break;
      default:
        throw new Error(`opcode ${bytes[at]} at ${at} of ${bytes.length}`);
    }
  }
  return out;
}

/** One connection, on both worlds. */
interface Pair {
  kind: "ctl" | "po";
  one: Sink;
  many: Sink;
  ips: [Map<number, string>, Map<number, string>];
}

/** SEEDS and SEEDS_FROM run others, and more: a longer hunt, in as many processes as there are cores. */
const SEEDS = Array.from(
  { length: Number(process.env.SEEDS ?? 60) },
  (_, k) => 0xad0c + (k + Number(process.env.SEEDS_FROM ?? 0)) * 7919,
);
const GROUPS = ["POKKE", "POKKE", "MHP2Q000", "MHP2Q000", "MHP2Q005", "TWO"];

test("players spread over three linked servers are sent what they would be on one", () => {
  let compared = 0;
  let ties = 0;
  const seen = new Set<string>();
  for (const seed of SEEDS) {
    const r = rng(seed);
    const [clockOne, clockMany] = [new Clock(), new Clock()];
    const one = new World(1, clockOne, options(clockOne));
    const many = new World(3, clockMany, options(clockMany));
    const pairs: Pair[] = [];
    const open = (kind: "ctl" | "po", server: number, ip: string): Pair => {
      const pair: Pair = {
        kind,
        one: one.open(kind, 0, ip),
        many: many.open(kind, server, ip),
        ips: [new Map(), new Map()],
      };
      pairs.push(pair);
      return pair;
    };
    const data = (pair: Pair, bytes: Uint8Array) => {
      one.data(pair.one, bytes);
      many.data(pair.many, bytes);
    };
    const closed = (pair: Pair) => {
      one.closed(pair.one);
      many.closed(pair.many);
      if (pairs.includes(pair)) pairs.splice(pairs.indexOf(pair), 1);
    };
    const players = Array.from({ length: 7 }, (_, k) => ({
      n: k + 1,
      server: r.int(3),
      // Now and then a relay socket goes to another server than the login, as DNS may have it.
      strays: k > 4 && r.next() < 0.5,
      offset: r.pick([0, 10000]),
      product: r.pick(["WHST00002", "WHST00002", "WHST00001", "ULES01213"]),
      // Not one that strays: each server tells it apart that the name's taken.
      name: k > 4 ? `P${k}` : r.pick(["Vallode", `P${k}`]),
      v1: r.next() < 0.3,
      ctl: undefined as Pair | undefined,
      po: [] as Pair[],
    }));
    const live = (p?: Pair) => p && !p.one.closedWith;
    const steps: string[] = [];
    /**
     * Two of a party that went silent at once, with it loading: one server drops the first, which leaves
     * the second holding up nobody; two servers each drop their own. From there on the worlds differ.
     */
    const tie = () =>
      pairs.some(({ one, many }) =>
        [one, many].some(
          (s, k, both) =>
            s.closedWith?.endsWith("loads a quest") && s.closedWith !== both[1 - k]!.closedWith,
        ),
      );
    const check = () => {
      for (const pair of [...pairs]) {
        const [a, b] = [pair.one.take(), pair.many.take()];
        const [x, y] =
          pair.kind === "ctl"
            ? [readControl(a, pair.ips[0]), readControl(b, pair.ips[1])]
            : [Buffer.from(a).toString("hex"), Buffer.from(b).toString("hex")];
        if (Array.isArray(x)) for (const line of x) seen.add(line.split(" ")[0]!);
        compared += a.length;
        const why = `seed ${seed}, step ${steps.length}: ${steps.slice(-6).join("; ")}`;
        assert.deepEqual(y, x, why);
        assert.equal(pair.many.closedWith, pair.one.closedWith, why);
        if (pair.one.closedWith) pairs.splice(pairs.indexOf(pair), 1);
      }
      assert.deepEqual([one.errors, many.errors], [[], []], `seed ${seed}`);
    };
    let tied = false;
    for (let step = 0; step < 500; step++) {
      const p = r.pick(players);
      const q = r.pick(players);
      const what = r.int(16);
      steps.push(`${what}: ${p.n} to ${q.n}`);
      const ip = `10.9.0.${p.n}`;
      p.po = p.po.filter(live);
      const port = (game: number) => game + p.offset;
      switch (what) {
        case 0:
        case 1:
          if (!live(p.ctl)) {
            p.ctl = open("ctl", p.server, ip);
            data(p.ctl, login(mac(p.n), p.name, p.product));
            if (r.next() < 0.5) data(p.ctl, Uint8Array.of(4));
            // A stray in a hall is one its server thinks silent as soon as its login is.
            data(p.ctl, join(r.pick(p.strays ? ["POKKE", "TWO"] : GROUPS)));
          }
          break;
        case 2:
          if (live(p.ctl))
            data(p.ctl!, r.pick([Uint8Array.of(3), Uint8Array.of(0), chat(`hi ${step}`)]));
          break;
        case 3:
          if (live(p.ctl)) data(p.ctl!, chat("[Vallode] line"));
          break;
        case 4:
        case 5: {
          // Not before the login: a socket waiting for it is its own server's affair.
          const server = p.strays && live(p.ctl) ? r.int(3) : p.server;
          const link = open("po", server, ip);
          p.po.push(link);
          data(link, init(0, mac(p.n), port(r.pick([20100, 20109, 20000, 10000]))));
          break;
        }
        case 6: {
          const link = open("po", p.server, ip);
          p.po.push(link);
          data(link, init(1, mac(p.n), port(r.pick([5000, 5001]))));
          break;
        }
        case 7: {
          const link = open("po", p.server, ip);
          p.po.push(link);
          const type = r.pick([2, 2, 3]);
          const ports = [port(5000 + r.int(2)), port(5000 + r.int(2))] as const;
          data(link, init(type, mac(p.n), ports[0], mac(q.n), ports[1]));
          if (type === 2 && r.next() < 0.5) data(link, r.bytes(r.int(20)));
          // The other end takes it up, as the game does, once told where from.
          if (type === 2 && r.next() < 0.7) {
            const back = open("po", q.server, `10.9.0.${q.n}`);
            q.po.push(back);
            const there = (at: number) => at - p.offset + q.offset;
            data(back, init(3, mac(q.n), there(ports[1]), mac(p.n), there(ports[0])));
          }
          break;
        }
        case 8:
          if (r.next() < 0.3 && p.ctl) {
            closed(p.ctl);
            p.ctl = undefined;
          }
          break;
        case 9:
          if (p.po.length) closed(p.po.splice(r.int(p.po.length), 1)[0]!);
          break;
        case 10: {
          const ms = r.pick([20, 300, 1000, 3000, 6000]);
          one.pass(ms);
          many.pass(ms);
          tied = tie();
          break;
        }
        default:
          // Not from sockets waiting for the login: as it lets them in, one may take another's place
          // with the home server's answer still on its way.
          if (!live(p.ctl)) break;
          for (const link of p.po.filter(live)) {
            const at = { inVillage: r.next() < 0.8 };
            const where = [r.next() * 50, r.next() * 50] as const;
            const ghost = p.v1
              ? ghostPacket(r.int(1000), 1, r.int(4), ...where)
              : statePacket(r.int(1000), r.int(2), r.int(4), ...where, at);
            const taker = mac(r.pick([1, 2]));
            data(
              link,
              r.pick([
                pdp(r.pick([EVERYONE, mac(q.n)]), port(20100), ghost),
                pdp(p.v1 ? EVERYONE : HUB_MAC, port(20100), ghost),
                pdp(HUB_MAC, port(20100), p.v1 ? ghost : identityPacket(`P${r.int(3)}`)),
                pdp(mac(q.n), port(r.pick([10000, 20109])), r.bytes(r.int(80))),
                pdp(EVERYONE, port(20000), card(p.n > 5 ? "H" : r.pick(["Vallode", `H${p.n}`]))),
                pdp(EVERYONE, port(20000), hallState(r.pick([0, 3, 4, 5]), taker)),
                pdp(mac(q.n), port(20001), new Uint8Array(34).fill(7)),
                pdp(BEACON_BSSID, port(20109), pactAsk(1 + r.int(2), r)),
                pdp(BEACON_BSSID, port(20109), soulAsk(r)),
                pdp(
                  BEACON_BSSID,
                  port(20109),
                  service(p.strays ? 201 : PING, r.bytes(PING_SIZE - 8)),
                ),
                pdp(BEACON_BSSID, port(20109), service(PROVE, Uint8Array.of(1 + r.int(2)))),
                pdp(BEACON_BSSID, port(20109), service(201, r.bytes(8))),
              ]),
            );
          }
      }
      if (tied) break;
      check();
    }
    ties += tied ? 1 : 0;
    for (const pair of [...pairs]) closed(pair);
    for (const hub of many.hubs) assertEmpty(hub, `seed ${seed}`);
  }
  assert.ok(compared > 10_000 * SEEDS.length, `only ${compared} bytes compared`);
  assert.ok(ties <= SEEDS.length / 50, `${ties} ties`);
  for (const kind of ["connect", "disconnect", "scan", "chat", "bssid"])
    assert.ok(seen.has(kind), kind);
});

/** What a server believes of everyone, by what its players would notice. */
function belief(hub: Hub): unknown {
  interface C {
    server?: number;
    id: number;
    name?: Uint8Array;
    group?: { text: string };
    hunter?: string;
    version?: number;
    identity?: Uint8Array;
  }
  const { options, sessions, groups, seats, offsets } = coreOf(hub);
  const who = (c: C) => `${c.server ?? options.peers!.self}#${c.id}`;
  const sorted = <T>(items: Iterable<T>) => [...items].map((x) => JSON.stringify(x)).sort();
  return {
    users: sorted([...sessions.users].map(([m, c]) => [m, who(c), c.group?.text, c.hunter])),
    groups: sorted([...groups.groups].map(([k, g]) => [k, [...g.members].map(who).sort()])),
    pdps: sorted(
      [...seats.pdps].flatMap(([m, ports]) =>
        [...ports].map(([port, c]) => [
          ...[m, port, who(c), c.version],
          c.identity && Buffer.from(c.identity).toString("hex"),
        ]),
      ),
    ),
    // Which offset two PPSSPPs that share a MAC have is anyone's guess, but not whether there's one.
    offsets: sorted(offsets.offsets.keys()),
    listeners: sorted([...seats.listeners].map(([k, c]) => [k, who(c)])),
  };
}

test("a MAC goes back to the same login on every server, whichever connected first", () => {
  const clock = new Clock();
  const world = new World(2, clock, options(clock));
  const [a, b, z] = [world.open("ctl", 1), world.open("ctl", 1), world.open("ctl", 0)];
  for (const [ctl, name] of [
    [b, "B"],
    [a, "A"],
    [z, "Z"],
  ] as const)
    world.data(ctl, login(mac(1), name, "WHST00002"));
  world.closed(z);
  const [first, second] = world.hubs.map(belief);
  assert.deepEqual(first, second);
  assert.match(JSON.stringify(first), /1#2/); // A, the later login
});

/** Two hunters out on a quest together, each on its own server; the second's relay on `relay`. */
function questParty(relay: number, places: number) {
  const clock = new Clock();
  const world = new World(2, clock, options(clock));
  const hunters = [0, 1].map((n) => {
    const ctl = world.open("ctl", n);
    world.data(ctl, login(mac(n + 1), `P${n}`, "WHST00002"));
    world.data(ctl, join("MHP2Q000"));
    const po = world.open("po", n === 1 ? relay : n);
    world.data(po, init(0, mac(n + 1), 20000));
    world.data(po, pdp(EVERYONE, 20000, hallState(5, mac(1))));
    return { ctl, po };
  });
  const place = () => {
    for (const { po } of hunters)
      world.data(po, pdp(EVERYONE, PLACE_PORT, new Uint8Array(PLACE_SIZE)));
  };
  for (let k = 0; k < places; k++) {
    place();
    world.pass(500);
  }
  return { world, hunters, place };
}

test("every server knows what a hunter on a quest hunts with, told at once or as they link", () => {
  const { world, hunters } = questParty(1, 1);
  const body = new Uint8Array(REPORT_SIZE - 8);
  body[2] = REPORT_VERSION;
  body[14] = 7;
  const weapons = () =>
    world.hubs.map((hub) => Object.values(hub.stats().clients).map((c) => c.weapon?.kind));
  for (const { po } of hunters) world.data(po, pdp(BEACON_BSSID, 20109, service(REPORT, body)));
  assert.deepEqual(weapons(), [
    [7, 7],
    [7, 7],
  ]);
  world.part(0, 1);
  world.join(0, 1);
  assert.deepEqual(weapons(), [
    [7, 7],
    [7, 7],
  ]);
  // Back in the hall.
  for (const { po } of hunters) world.data(po, pdp(EVERYONE, 20000, hallState(2, mac(1))));
  assert.deepEqual(weapons().flat(), [undefined, undefined, undefined, undefined]);
});

test("a party long in its quest isn't one leaving for it to servers that lost each other", () => {
  const { world, hunters } = questParty(1, 10);
  world.part(0, 1);
  world.join(0, 1);
  // Quiet for longer than a party that's still loading is given (CTL_LOADING_IDLE_MS).
  for (let k = 0; k < 15; k++) world.pass(1000);
  for (const { ctl } of hunters) assert.equal(ctl.closedWith, undefined);
});

test("servers that find each other again don't have the village's players join it anew", () => {
  const clock = new Clock();
  const world = new World(2, clock, options(clock));
  const enter = (n: number, server: number, group: string, product = "WHST00002") => {
    const ctl = world.open("ctl", server, `10.9.0.${n}`);
    world.data(ctl, login(mac(n), `P${n}`, product));
    world.data(ctl, join(group));
    return ctl;
  };
  const told = (ctl: Sink) =>
    readControl(ctl.take(), new Map()).filter((line) => line.startsWith("connect")).length;
  const here = enter(1, 0, "POKKE");
  const old = enter(2, 0, "POKKE", "WHST00001");
  const hall = enter(3, 0, "MHP2Q000");
  enter(4, 1, "POKKE");
  enter(5, 1, "MHP2Q000");
  for (const ctl of [here, old, hall]) told(ctl);
  world.part(0, 1);
  world.join(0, 1);
  // The older disc sends to each peer, and in a hall the game needs them.
  assert.deepEqual([here, old, hall].map(told), [0, 1, 1]);
  // One who comes after is news.
  enter(6, 1, "POKKE");
  assert.deepEqual([here, old, hall].map(told), [1, 1, 0]);
});

test("a login gone quiet isn't dropped while its relay socket speaks to another server", () => {
  const { world, hunters } = questParty(0, 1);
  const { ctl, po } = hunters[1]!;
  for (let k = 0; k < 15; k++) {
    world.data(po, pdp(EVERYONE, 20000, hallState(5, mac(1))));
    world.data(hunters[0]!.ctl, Uint8Array.of(0));
    world.pass(1000);
  }
  assert.equal(ctl.closedWith, undefined);
});

test("what a login did in its hall stays its own as a newer one takes its MAC elsewhere", () => {
  const clock = new Clock();
  const world = new World(2, clock, options(clock));
  const enter = (server: number) => {
    const ctl = world.open("ctl", server, `10.9.${server}.1`);
    world.data(ctl, login(mac(1), `P${server}`, "WHST00002"));
    world.data(ctl, join("MHP2Q000"));
  };
  enter(0);
  const po = world.open("po", 0, "10.9.0.1");
  world.data(po, init(0, mac(1), 20000));
  world.held = true;
  world.data(po, pdp(EVERYONE, 20000, hallState(2, mac(1))));
  enter(1);
  world.held = false;
  world.settle();
  const states = () =>
    world.hubs.map((hub, self) => {
      const { conns, mirrors } = coreOf(hub).registry;
      return [...conns.values(), ...mirrors]
        .filter((c) => c.kind === "ctl")
        .map((c) => `${c.server ?? self}#${c.id}: ${c.hallState}`)
        .sort();
    });
  const [first, second] = states();
  assert.deepEqual(first, second);
  assert.deepEqual(
    first!.map((s) => s.split(" ")[1]),
    ["2", "0"],
  );
  // The older one's too, to a server that has only just heard of it.
  world.part(0, 1);
  world.join(0, 1);
  assert.deepEqual(states(), [first, first]);
});

test("an unlinked hunter is nobody on every server, unlinked while they'd lost each other or not", () => {
  for (const lost of [false, true]) {
    const clock = new Clock();
    const linked = new Map([["h1", "Vallode"]]);
    const linker = fakeLinker(linked);
    const world = new World(3, clock, (server) => ({
      ...options(clock)(server),
      ...(server === 0 ? { linker } : {}),
    }));
    const [ctl, other] = [world.open("ctl", 1, "10.9.1.1"), world.open("ctl", 2)];
    world.data(ctl, login(mac(1), "P1", "WHST00002"));
    world.data(other, login(mac(2), "P2", "WHST00002"));
    for (const c of [ctl, other]) world.data(c, join("POKKE"));
    const po = world.open("po", 1, "10.9.1.1");
    world.data(po, init(0, mac(1), 20109));
    world.data(po, pdp(BEACON_BSSID, 20109, service(PROVE, Uint8Array.of(1))));
    const line = () => {
      other.take();
      world.data(ctl, chat("hi"));
      return Buffer.from(other.take()).toString("latin1");
    };
    const mayUse = () =>
      world.hubs.map((hub) => {
        const { identities, sessions } = coreOf(hub);
        return identities.mayUse(sessions.users.get(macKey(mac(1)))!, "Vallode");
      });
    assert.match(line(), /\[Vallode\] hi/);
    assert.deepEqual(mayUse(), [true, true, true]);
    if (lost) world.part(0, 1);
    linked.clear();
    world.hubs[0]!.forgetHunter("h1");
    world.settle();
    if (lost) world.join(0, 1);
    assert.doesNotMatch(line(), /Vallode/);
    assert.deepEqual(mayUse(), [false, false, false], lost ? "lost" : "linked");
  }
});

test("whatever crosses on the way, linked servers end up agreeing on who is where", () => {
  for (const seed of SEEDS) {
    const r = rng(seed ^ 0x5a5a);
    const clock = new Clock();
    const world = new World(3, clock, options(clock));
    world.held = true;
    const why = `seed ${seed}`;
    let sinks: Sink[] = [];
    const cut = new Set<string>();
    const late: { ctl: Sink; n: number }[] = []; // connected, yet to log in
    const open = (kind: "ctl" | "po", server: number, n: number) => {
      const link = world.open(kind, server, `10.9.${server}.${n}`);
      sinks.push(link);
      return link;
    };
    for (let step = 0; step < 400; step++) {
      sinks = sinks.filter((s) => !s.closedWith);
      // Few MACs on any server at any time: shared ones, and players moving, all the time.
      const n = 1 + r.int(4);
      const server = r.int(3);
      const link = sinks.length ? r.pick(sinks) : undefined;
      switch (r.int(12)) {
        case 0:
        case 1: {
          late.push({ ctl: open("ctl", server, n), n });
          if (r.next() < 0.3) break;
          // Not always in the order they connected.
          const [came] = late.splice(r.next() < 0.7 ? late.length - 1 : r.int(late.length), 1);
          if (came!.ctl.closedWith) break;
          world.data(came!.ctl, login(mac(came!.n), `P${came!.n}`, "WHST00002"));
          if (r.next() < 0.8) world.data(came!.ctl, join(r.pick(["POKKE", "MHP2Q000"])));
          break;
        }
        case 2:
        case 3:
          world.data(open("po", server, n), init(0, mac(n), r.pick([20100, 30100, 20109])));
          break;
        case 4: {
          const type = r.pick([1, 1, 2, 3]);
          const po = open("po", server, n);
          world.data(po, init(type, mac(n), 5000, mac(1 + r.int(4)), 5000));
          if (type > 1) world.data(po, r.bytes(20));
          break;
        }
        case 5:
          if (link) world.closed(link);
          break;
        case 6:
          world.pass(r.pick([10, 200, 5000, 11_000]));
          break;
        case 7: {
          const [a, b] = r.pick([
            [0, 1],
            [0, 2],
            [1, 2],
          ] as const);
          const key = `${a}${b}`;
          if (r.next() < 0.6) break;
          if (cut.delete(key)) world.join(a, b);
          else {
            cut.add(key);
            world.part(a, b);
          }
          break;
        }
        case 8:
          if (r.next() < 0.2) world.restart(r.int(3));
          break;
        default:
          if (!link) break;
          world.data(
            link,
            r.pick([
              pdp(HUB_MAC, 20100, statePacket(step, 1, 2, r.next() * 9, 0)),
              pdp(HUB_MAC, 20100, identityPacket(`P${r.int(3)}`)),
              pdp(EVERYONE, 20100, ghostPacket(step, 1, 2, 0, r.next() * 9, `G${r.int(3)}`)),
              pdp(BEACON_BSSID, 20109, service(PROVE, Uint8Array.of(1 + r.int(2)))),
            ]),
          );
      }
      for (let k = r.int(6); k > 0; k--) world.carry(r.int);
    }
    for (const key of cut) world.join(Number(key[0]), Number(key[1]));
    world.held = false;
    world.settle();
    // PTP connects still trying give up, and what that leads to arrives.
    world.pass(6000);
    const [first, ...rest] = world.hubs.map(belief);
    for (const other of rest) assert.deepEqual(other, first, why);
    assert.deepEqual(world.errors, [], why);
    for (const sink of sinks) world.closed(sink);
    world.pass(6000);
    for (const hub of world.hubs) assertEmpty(hub, why);
  }
});

/** Where a state packet's body names the hunter who took the quest. */
const TAKER_AT = 154;

function pactAsk(quest: number, r: ReturnType<typeof rng>): Uint8Array {
  const body = new Uint8Array(PACT_SIZE - 8);
  const view = new DataView(body.buffer);
  view.setUint16(0, quest, true);
  body[2] = r.int(4);
  body[3] = PACT_VERSION;
  view.setUint32(4, 0xffff, true);
  body[8] = 1 << r.int(3);
  body[9] = 1;
  return service(PACT, body);
}

function soulAsk(r: ReturnType<typeof rng>): Uint8Array {
  const body = new Uint8Array(SOUL_SIZE - 8);
  const view = new DataView(body.buffer);
  view.setUint32(0, 1 + r.int(2), true);
  view.setInt32(4, -r.int(50), true);
  body[8] = SOUL_VERSION;
  view.setUint16(10, r.int(3), true);
  return service(SOUL, body);
}

/** That a hub knows of nobody, here or elsewhere. */
function assertEmpty(hub: Hub, why: string) {
  const core = coreOf(hub);
  const kept = {
    conns: core.registry.conns,
    mirrors: core.registry.mirrors,
    users: core.sessions.users,
    groups: core.groups.groups,
    pdps: core.seats.pdps,
    offsets: core.offsets.offsets,
    listeners: core.seats.listeners,
    connects: core.ptp.connects,
    pending: core.outbox.pending,
    waiting: core.relay.waiting,
    held: core.relay.held,
    perIp: core.registry.perIp,
    perMac: core.registry.perMac,
    heldPerIp: core.relay.heldPerIp,
  };
  for (const [name, { size }] of Object.entries(kept)) assert.equal(size, 0, `${why}: ${name}`);
  for (const peer of core.federation.peers.values())
    assert.deepEqual([peer.conns.size, peer.streams.size], [0, 0], why);
}

test("a server counts its own apart, and says nothing of when another's was last heard", () => {
  const clock = new Clock();
  const world = new World(2, clock);
  for (const [n, group] of ["POKKE", "MHP2Q003", "POKKE", "MHP2A000"].entries()) {
    const ctl = world.open("ctl", n ? 1 : 0);
    world.data(ctl, login(mac(n + 1), `P${n}`, "WHST00002"));
    world.data(ctl, join(group));
  }
  const [home] = world.hubs;
  assert.deepEqual(home!.counts(), {
    hunters: 4,
    village: 2,
    halls: [{ hall: 4, hunters: 1 }],
    training: 1,
  });
  assert.equal(home!.counts(true).hunters, 1);
  assert.equal(home!.counts(true).training, 0);
  assert.equal(home!.counts(true).village, 1);
  assert.equal(
    home!.counts(true).halls.reduce((n, h) => n + h.hunters, 0),
    0,
  );
  const { clients } = home!.stats();
  assert.equal(clients["020000000001"]!.heardAt, clock.now);
  assert.equal(clients["020000000002"]!.server, 1);
  assert.equal(clients["020000000002"]!.heardAt, undefined);
  assert.deepEqual(Object.keys(home!.ownClients()), ["020000000001"]);
});

test("the home asks the server a hunter plays over for its round trip, and goes without if there's no answer", async () => {
  const clock = new Clock();
  const figures = { ms: 30, jitterMs: 2, lowMs: 28, resent: 0 };
  let measure: NonNullable<HubOptions["measure"]>;
  const asked: unknown[] = [];
  const world = new World(2, clock, (server) => ({
    ...options(clock)(server),
    ...(server === 1 ? { measure: (links) => measure(links) } : {}),
  }));
  const ctl = world.open("ctl", 1);
  world.data(ctl, login(mac(1), "P1", "WHST00002"));
  world.data(ctl, join("POKKE"));
  const po = world.open("po", 1);
  world.data(po, init(0, mac(1), 20109));
  world.data(po, pdp(BEACON_BSSID, 20109, service(PROVE, Uint8Array.of(1))));

  const [there] = world.hubs[1]!.linkedLinks(new Set(["h1"]));
  assert.equal(there!.far, undefined, "on its own server");
  const [here] = world.hubs[0]!.linkedLinks(new Set(["h1"]));
  assert.equal(here!.far?.server, 1);
  const far = here!.far!;
  const ask = async (of = far, by = world.hubs[0]!) => {
    const answers = [by.measureFar(of), by.measureFar(of)];
    world.settle();
    await new Promise(setImmediate); // the measuring
    world.settle();
    return Promise.all(answers);
  };

  measure = async (links) => (asked.push(links), figures);
  assert.deepEqual(await ask(), [figures, figures]);
  assert.deepEqual(asked, [[ctl, po]], "once for both, of its own connections");
  assert.deepEqual(
    await ask({ server: 1, mac: "gone" }),
    [undefined, undefined],
    "it has just left",
  );
  assert.equal(asked.length, 1);

  const none = await ask({ ...far, server: 0 }, world.hubs[1]!);
  assert.deepEqual(none, [undefined, undefined], "one that measures nothing says so");

  assert.deepEqual(world.errors, []);
  measure = () => Promise.reject(new Error("no ss"));
  assert.deepEqual(await ask(), [undefined, undefined], "it failed to");
  assert.match(world.errors.join(), /measure: error: Error: no ss/);

  measure = () => new Promise(() => {});
  const silent = ask();
  await new Promise(setImmediate);
  world.pass(MEASURE_MS);
  assert.deepEqual(await silent, [undefined, undefined], "no answer in time");

  // Without waiting: the clock stands still.
  const parted = ask();
  await new Promise(setImmediate);
  world.part(0, 1);
  assert.deepEqual(await parted, [undefined, undefined], "the server went");
  world.join(0, 1);
  measure = async () => figures;
  assert.deepEqual(await ask(), [figures, figures], "asked anew once it's back");

  world.measures = false;
  measure = async () => assert.fail("an older release was asked");
  assert.deepEqual(await ask(), [undefined, undefined]);
});

test("a hunter plays over the server with its newest relay socket, wherever its login is", () => {
  const clock = new Clock();
  const world = new World(2, clock, options(clock));
  const ctl = world.open("ctl", 0);
  world.data(ctl, login(mac(1), "P1", "WHST00002"));
  world.data(ctl, join("POKKE"));
  const relay = (server: number, port: number) => {
    const po = world.open("po", server);
    world.data(po, init(0, mac(1), port));
    return po;
  };
  const far = () => {
    const [found] = world.hubs[0]!.linkedLinks(new Set(["h1"]));
    return found!.far?.server;
  };
  const first = relay(0, 20109);
  world.data(first, pdp(BEACON_BSSID, 20109, service(PROVE, Uint8Array.of(1))));
  assert.equal(far(), undefined);
  // The first is left behind, still open.
  clock.pass(1000);
  const second = relay(1, 20110);
  assert.equal(far(), 1);
  clock.pass(1000);
  const third = relay(0, 20111);
  assert.equal(far(), undefined);
  for (const po of [first, third]) world.closed(po);
  assert.equal(far(), 1);
  // With none, where the login is.
  world.closed(second);
  assert.equal(far(), undefined);
});
