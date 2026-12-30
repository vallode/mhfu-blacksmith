/**
 * Differential test: the same scripted stock-PPSSPP sessions against this
 * server and a running aemu_postoffice (the stock C++ server, built apart:
 * it is GPL-3.0 and stays out of this tree), then a diff of what each sent
 * back. It exists to catch a wrong reading of the protocol, which the unit
 * tests (written from the same reading) cannot.
 *
 *   REF_CTL=37312 REF_PO=37313 pnpm --filter adhoc-server differential
 *
 * Fields that differ by design are masked (the made-up IP, the group BSSID);
 * KNOWN lists the differences that are intended, each with its reason.
 */
import net from "node:net";
import { startServer } from "../src/server.js";

const REF_CTL = Number(process.env.REF_CTL ?? 37312);
const REF_PO = Number(process.env.REF_PO ?? 37313);
/** Which way the reference runs chat: "on" (adhocctl_enable_chat true, adhocctl_chat_min_interval_ms 1000, the default) or "off" (stock's default). */
const REF_CHAT = process.env.REF_CHAT ?? "on";
const SETTLE_MS = Number(process.env.SETTLE_MS ?? 250);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Probe {
  chunks: Buffer[] = [];
  closed = false;
  closedAt = 0;
  private readonly start = Date.now();
  constructor(readonly socket: net.Socket) {
    socket.on("data", (d: Buffer) => this.chunks.push(d));
    socket.on("close", () => {
      this.closed = true;
      this.closedAt = Date.now() - this.start;
    });
    socket.on("error", () => {});
  }
  /** What arrived since the last call, as bytes. */
  take(): Buffer {
    const out = Buffer.concat(this.chunks);
    this.chunks = [];
    return out;
  }
  send(...parts: Uint8Array[]) {
    if (!this.closed) this.socket.write(Buffer.concat(parts));
  }
  end() {
    this.socket.destroy();
  }
}

function open(port: number): Promise<Probe> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => resolve(new Probe(socket)));
    socket.once("error", reject);
  });
}

const mac = (n: number, hi = 0) => Buffer.of(0x02, 0, 0, 0, hi, n);

/** Each scenario gets its own game, so groups left by an earlier one don't show in a scan. */
let product0 = "ULES01213";

function login(m: Buffer, name: string, product = product0): Buffer {
  const out = Buffer.alloc(144);
  out[0] = 1;
  m.copy(out, 1);
  out.write(name, 7);
  out.write(product, 135);
  return out;
}
function join(group: string): Buffer {
  const out = Buffer.alloc(9);
  out[0] = 2;
  out.write(group, 1);
  return out;
}
/** A chat packet: opcode 7 then message[64]; `text` is not terminated if it fills the field. */
function chat(text: string | Buffer): Buffer {
  const out = Buffer.alloc(65);
  out[0] = 7;
  if (typeof text === "string") out.write(text, 1, "latin1");
  else text.copy(out, 1, 0, 64);
  return out;
}
const op = (n: number) => Buffer.of(n);
const PING = op(0);
const LEAVE = op(3);
const SCAN = op(4);

function init(type: number, src: Buffer, sport: number, dst = Buffer.alloc(6), dport = 0): Buffer {
  const out = Buffer.alloc(24);
  out.writeInt32LE(type, 0);
  src.copy(out, 4);
  out.writeUInt16LE(sport, 12);
  dst.copy(out, 14);
  out.writeUInt16LE(dport, 22);
  return out;
}
function pdp(dst: Buffer, dport: number, payload: Buffer): Buffer {
  const out = Buffer.alloc(14 + payload.length);
  dst.copy(out, 0);
  out.writeUInt16LE(dport, 8);
  out.writeUInt32LE(payload.length, 10);
  payload.copy(out, 14);
  return out;
}
/** A PTP block: a u32 length, then the bytes. The relay passes it on as framed. */
function ptpData(payload: string): Buffer {
  const out = Buffer.alloc(4 + payload.length);
  out.writeUInt32LE(payload.length, 0);
  out.write(payload, 4);
  return out;
}
const BROADCAST = Buffer.alloc(6, 0xff);

/** One server's ports. */
interface Target {
  ctl: number;
  po: number;
}

/** What a scenario saw: a label per observation, the bytes (masked) or a close note. */
type Seen = Record<string, string>;

/** Parses control packets so the fields that differ by design can be masked. */
function ctlHex(bytes: Buffer): string {
  const parts: string[] = [];
  for (let at = 0; at < bytes.length;) {
    const code = bytes[at];
    let size: number;
    let masked: Buffer;
    switch (code) {
      case 2: // CONNECT: name[128] mac[6] ip[4]
        size = 1 + 128 + 6 + 4;
        masked = Buffer.from(bytes.subarray(at, at + size));
        masked.fill(0, size - 4);
        break;
      case 3: // DISCONNECT: ip[4]
        size = 5;
        masked = Buffer.from(bytes.subarray(at, at + size));
        masked.fill(0, 1);
        break;
      case 4: // SCAN: group[8] bssid[6]
        size = 15;
        masked = Buffer.from(bytes.subarray(at, at + size));
        masked.fill(0, 9);
        break;
      case 5:
        size = 1;
        masked = bytes.subarray(at, at + 1);
        break;
      case 6: // BSSID
        size = 7;
        masked = Buffer.from(bytes.subarray(at, at + size));
        masked.fill(0, 1);
        break;
      case 7:
        size = 1 + 64 + 128;
        masked = bytes.subarray(at, at + size);
        break;
      default:
        parts.push(`?${bytes.subarray(at).toString("hex")}`);
        return parts.join(" ");
    }
    if (at + size > bytes.length) {
      parts.push(`short:${bytes.subarray(at).toString("hex")}`);
      break;
    }
    parts.push(masked.toString("hex").replace(/(00){8,}/g, (z) => `00x${z.length / 2}`));
    at += size;
  }
  return parts.join(" | ") || "(nothing)";
}

const plain = (b: Buffer) => b.toString("hex") || "(nothing)";
const state = (p: Probe) => (p.closed ? "closed" : "open");

type Scenario = (t: Target, seen: Seen) => Promise<void>;

/** Logs MACs into one group, as a PPSSPP does before it opens relay sockets (the stock relay's strict mode requires it). */
async function members(t: Target, hi: number, group: string, ...ns: number[]): Promise<Probe[]> {
  const out: Probe[] = [];
  for (const n of ns) {
    const ctl = await open(t.ctl);
    ctl.send(login(mac(n, hi), `P${n}`), join(group));
    out.push(ctl);
  }
  await sleep(SETTLE_MS);
  return out;
}

async function player(t: Target, n: number, group: string, hi = 0, port = 20100) {
  const ctl = await open(t.ctl);
  ctl.send(login(mac(n, hi), `P${n}`), join(group));
  await sleep(100); // PPSSPP opens relay sockets after the control server's reply
  const po = await open(t.po);
  po.send(init(0, mac(n, hi), port));
  return { ctl, po };
}

const scenarios: Record<string, Scenario> = {
  async "solo join"(t, seen) {
    const a = await player(t, 1, "SOLO", 1);
    await sleep(1000); // the stock server's first reply can wait for an idle tick
    seen["a ctl"] = ctlHex(a.ctl.take());
    a.ctl.end();
    a.po.end();
  },

  async "two join, leave opcode, drop"(t, seen) {
    const a = await player(t, 1, "TWO", 2);
    await sleep(SETTLE_MS);
    a.ctl.take();
    const b = await player(t, 2, "TWO", 2);
    await sleep(SETTLE_MS);
    seen["a ctl after b joins"] = ctlHex(a.ctl.take());
    seen["b ctl on joining"] = ctlHex(b.ctl.take());
    b.ctl.send(LEAVE);
    await sleep(SETTLE_MS);
    seen["a ctl after b leaves"] = ctlHex(a.ctl.take());
    seen["b ctl after leaving"] = ctlHex(b.ctl.take()) + " " + state(b.ctl);
    b.ctl.send(join("TWO"));
    await sleep(SETTLE_MS);
    seen["a ctl after b rejoins"] = ctlHex(a.ctl.take());
    b.ctl.end();
    await sleep(SETTLE_MS);
    seen["a ctl after b drops"] = ctlHex(a.ctl.take());
    for (const p of [a.ctl, a.po, b.po]) p.end();
  },

  async scan(t, seen) {
    const a = await player(t, 1, "SCANA", 3);
    const b = await player(t, 2, "SCANB", 3);
    await sleep(SETTLE_MS);
    const c = await open(t.ctl);
    c.send(login(mac(3, 3), "P3"), SCAN);
    await sleep(SETTLE_MS);
    const scanned = c.take();
    // Group order is not defined; compare as a set.
    const parts = ctlHex(scanned).split(" | ").sort();
    seen["scan (sorted)"] = parts.join(" | ");
    for (const p of [a.ctl, a.po, b.ctl, b.po, c]) p.end();
  },

  async "scan with no groups"(t, seen) {
    const c = await open(t.ctl);
    c.send(login(mac(1, 4), "P1"), SCAN);
    await sleep(SETTLE_MS);
    seen["scan"] = ctlHex(c.take());
    c.end();
  },

  async ping(t, seen) {
    const c = await open(t.ctl);
    c.send(login(mac(1, 5), "P1"), PING, PING);
    await sleep(SETTLE_MS);
    seen["reply"] = ctlHex(c.take()) + " " + state(c);
    c.end();
  },

  async "protocol errors on the control port"(t, seen) {
    const cases: [string, (c: Probe) => void][] = [
      ["unknown opcode", (c) => c.send(login(mac(1, 6), "P1"), op(99))],
      ["join before login", (c) => c.send(join("EARLY"))],
      ["login twice", (c) => c.send(login(mac(1, 6), "P1"), login(mac(2, 6), "P2"))],
      ["join twice", (c) => c.send(login(mac(3, 6), "P3"), join("TWICE"), join("TWICE"))],
      ["bad group chars", (c) => c.send(login(mac(4, 6), "P4"), join("BA D!"))],
      ["empty name", (c) => c.send(login(mac(5, 6), ""))],
      ["broadcast MAC", (c) => c.send(login(BROADCAST, "P6"))],
      ["zero MAC", (c) => c.send(login(Buffer.alloc(6), "P7"))],
      ["lowercase product", (c) => c.send(login(mac(8, 6), "P8", "ules01213"))],
      ["leave with no group", (c) => c.send(login(mac(10, 6), "P10"), op(3), op(3))],
      [
        "leave twice, then join",
        (c) => c.send(login(mac(11, 6), "P11"), join("LEFT"), op(3), op(3), join("BACK")),
      ],
      ["short product", (c) => c.send(login(mac(9, 6), "P9", "ABC"))],
    ];
    for (const [label, run] of cases) {
      const c = await open(t.ctl);
      run(c);
      await sleep(SETTLE_MS);
      seen[label] = ctlHex(c.take()) + " " + state(c);
      c.end();
    }
  },

  async "pdp: unicast, broadcast, unknown, split, batched"(t, seen) {
    const a = await player(t, 1, "PDPS", 7);
    const b = await player(t, 2, "PDPS", 7);
    const c = await player(t, 3, "PDPS", 7);
    const outsider = await player(t, 4, "OTHR", 7);
    await sleep(SETTLE_MS);
    const clear = () => [a, b, c, outsider].forEach((p) => p.po.take());
    clear();
    a.po.send(pdp(mac(2, 7), 20100, Buffer.from("uni")));
    await sleep(SETTLE_MS);
    seen["unicast b"] = plain(b.po.take());
    seen["unicast c"] = plain(c.po.take());
    a.po.send(pdp(BROADCAST, 20100, Buffer.from("bcast")));
    await sleep(SETTLE_MS);
    seen["broadcast a (self)"] = plain(a.po.take());
    seen["broadcast b"] = plain(b.po.take());
    seen["broadcast c"] = plain(c.po.take());
    seen["broadcast outsider"] = plain(outsider.po.take());
    a.po.send(pdp(mac(9, 7), 20100, Buffer.from("nobody")));
    a.po.send(pdp(mac(2, 7), 4444, Buffer.from("noport")));
    await sleep(SETTLE_MS);
    seen["unknown dst: sender"] = plain(a.po.take()) + " " + state(a.po);
    seen["unknown dst: b"] = plain(b.po.take());
    // Unicast across groups: stock relays by MAC alone.
    a.po.send(pdp(mac(4, 7), 20100, Buffer.from("xgroup")));
    await sleep(SETTLE_MS);
    seen["unicast across groups"] = plain(outsider.po.take());
    // A datagram written in three pieces; two datagrams in one write.
    const whole = pdp(mac(2, 7), 20100, Buffer.from("split-up"));
    a.po.send(whole.subarray(0, 5));
    await sleep(40);
    a.po.send(whole.subarray(5, 16));
    await sleep(40);
    a.po.send(whole.subarray(16));
    a.po.send(pdp(mac(2, 7), 20100, Buffer.from("one")), pdp(mac(2, 7), 20100, Buffer.from("two")));
    await sleep(SETTLE_MS);
    seen["split + batched"] = plain(b.po.take());
    // Zero-length datagram.
    a.po.send(pdp(mac(2, 7), 20100, Buffer.alloc(0)));
    await sleep(SETTLE_MS);
    seen["empty datagram"] = plain(b.po.take()) + " " + state(a.po);
    // A second socket on the same MAC and port replaces the first.
    const a2 = await open(t.po);
    a2.send(init(0, mac(1, 7), 20100));
    await sleep(SETTLE_MS);
    seen["replaced socket"] = state(a.po);
    b.po.send(pdp(mac(1, 7), 20100, Buffer.from("again")));
    await sleep(SETTLE_MS);
    seen["to replaced: old"] = plain(a.po.take());
    seen["to replaced: new"] = plain(a2.take());
    for (const p of [a, b, c, outsider]) {
      p.ctl.end();
      p.po.end();
    }
    a2.end();
  },

  async "pdp: relay socket opened before its player's login"(t, seen) {
    // PPSSPP may open relay sockets while its control login is still on the way.
    const [b] = await members(t, 16, "EARLY", 2);
    const bp = await open(t.po);
    bp.send(init(0, mac(2, 16), 20100));
    const ap = await open(t.po);
    ap.send(init(0, mac(1, 16), 20100));
    await sleep(300);
    const ac = await open(t.ctl);
    ac.send(login(mac(1, 16), "P1"), join("EARLY"));
    await sleep(1200);
    seen["early socket after the login"] = state(ap);
    ap.send(pdp(mac(2, 16), 20100, Buffer.from("hi")));
    bp.send(pdp(mac(1, 16), 20100, Buffer.from("yo")));
    await sleep(SETTLE_MS);
    seen["a got"] = plain(ap.take());
    seen["b got"] = plain(bp.take());
    for (const p of [b!, ap, bp, ac]) p.end();
  },

  async "pdp: oversized and bad init"(t, seen) {
    const ctls = await members(t, 8, "BIG", 1, 2);
    const big = await open(t.po);
    big.send(init(0, mac(1, 8), 20100));
    await sleep(60);
    big.send(pdp(mac(2, 8), 20100, Buffer.alloc(100_000)));
    await sleep(SETTLE_MS);
    seen["100 KB datagram"] = state(big);
    big.end();
    ctls.forEach((c) => c.end());
    const bad = await open(t.po);
    bad.send(init(77, mac(2, 8), 20100));
    await sleep(SETTLE_MS);
    seen["bad init type"] = state(bad);
    bad.end();
    const half = await open(t.po);
    half.send(init(0, mac(3, 8), 20100).subarray(0, 10));
    await sleep(SETTLE_MS);
    seen["half an init, then silence"] = state(half);
    half.end();
  },

  async "ptp: connect, accept, data, close"(t, seen) {
    const A = mac(1, 9);
    const B = mac(2, 9);
    const ctls = await members(t, 9, "PTP", 1, 2);
    const listen = await open(t.po);
    listen.send(init(1, A, 30));
    await sleep(60);
    const conn = await open(t.po);
    conn.send(init(2, B, 4000, A, 30));
    await sleep(SETTLE_MS);
    seen["listener told of connect"] = plain(listen.take());
    const accept = await open(t.po);
    accept.send(init(3, A, 30, B, 4000));
    await sleep(SETTLE_MS);
    seen["connector told of accept"] = plain(conn.take());
    seen["accept socket initial bytes"] = plain(accept.take());
    conn.send(ptpData("hello from connect"));
    accept.send(ptpData("hello from accept"));
    await sleep(SETTLE_MS);
    seen["data to accept side"] = plain(accept.take());
    seen["data to connect side"] = plain(conn.take());
    accept.end();
    await sleep(SETTLE_MS);
    seen["after accept socket closes: connector"] = state(conn);
    seen["after accept socket closes: listener"] = state(listen);
    conn.end();
    listen.end();
    ctls.forEach((c) => c.end());
  },

  async "ptp: data sent before accept"(t, seen) {
    const A = mac(1, 10);
    const B = mac(2, 10);
    const ctls = await members(t, 10, "PTP", 1, 2);
    const listen = await open(t.po);
    listen.send(init(1, A, 31));
    await sleep(60);
    const conn = await open(t.po);
    conn.send(init(2, B, 4001, A, 31), ptpData("early bytes"));
    await sleep(SETTLE_MS);
    listen.take();
    const accept = await open(t.po);
    accept.send(init(3, A, 31, B, 4001));
    await sleep(SETTLE_MS);
    seen["connector told"] = plain(conn.take());
    seen["accept side got"] = plain(accept.take());
    for (const p of [listen, conn, accept, ...ctls]) p.end();
  },

  async "ptp: no listener, accept with no connect"(t, seen) {
    const ctls = await members(t, 11, "PTP", 1, 2);
    const conn = await open(t.po);
    conn.send(init(2, mac(1, 11), 4002, mac(2, 11), 99));
    for (const wait of [250, 1000, 2000, 3500]) {
      await sleep(wait === 250 ? 250 : wait - (wait === 1000 ? 250 : wait === 2000 ? 1000 : 2000));
      seen[`connect with no listener, at ${wait} ms`] = state(conn);
    }
    conn.end();
    const accept = await open(t.po);
    accept.send(init(3, mac(2, 11), 99, mac(1, 11), 4002));
    await sleep(SETTLE_MS);
    seen["accept with no connect"] = state(accept);
    accept.end();
    ctls.forEach((c) => c.end());
  },

  async "ptp: connect not accepted"(t, seen) {
    const ctls = await members(t, 12, "PTP", 1, 2);
    const listen = await open(t.po);
    listen.send(init(1, mac(1, 12), 32));
    await sleep(60);
    const conn = await open(t.po);
    conn.send(init(2, mac(2, 12), 4003, mac(1, 12), 32));
    await sleep(SETTLE_MS);
    seen["listener told"] = plain(listen.take());
    await sleep(5500);
    seen["connector after 5.7 s"] = state(conn);
    seen["listener after 5.7 s"] = state(listen);
    conn.end();
    listen.end();
    ctls.forEach((c) => c.end());
  },

  async "chat: relay, name, limits"(t, seen) {
    const a = await player(t, 1, "CHAT", 13);
    const b = await player(t, 2, "CHAT", 13);
    const c = await player(t, 3, "CHAT", 13);
    const other = await player(t, 4, "OTHR", 13);
    await sleep(SETTLE_MS);
    const all = [a, b, c, other];
    const clear = () => all.forEach((p) => p.ctl.take());
    const show = (label: string) => {
      for (const [n, p] of [
        ["a (sender)", a],
        ["b", b],
        ["c", c],
        ["other group", other],
      ] as const) {
        seen[`${label}: ${n}`] = ctlHex(p.ctl.take()) + " " + state(p.ctl);
      }
    };
    clear();
    a.ctl.send(chat("hello"));
    await sleep(SETTLE_MS);
    show("plain");
    // Each case from a fresh sender: the rate limit is per client.
    const cases: [string, Buffer][] = [
      ["64 bytes, no terminator", chat(Buffer.alloc(64, 0x41))],
      ["63 bytes", chat("B".repeat(63))],
      ["bytes after the NUL", chat(Buffer.concat([Buffer.from("hi\0"), Buffer.alloc(60, 0x5a)]))],
      ["empty", chat("")],
      ["high bytes", chat(Buffer.alloc(64, 0xe9))],
    ];
    for (const [label, packet] of cases) {
      clear();
      const s = await player(t, 10 + cases.findIndex((x) => x[0] === label), "CHAT", 13);
      await sleep(SETTLE_MS);
      all.forEach((p) => p.ctl.take());
      s.ctl.take();
      s.ctl.send(packet);
      await sleep(SETTLE_MS);
      seen[`${label}: sender`] = ctlHex(s.ctl.take()) + " " + state(s.ctl);
      seen[`${label}: b`] = ctlHex(b.ctl.take()) + " " + state(b.ctl);
      s.ctl.end();
      s.po.end();
      await sleep(SETTLE_MS);
    }
    for (const p of all) {
      p.ctl.end();
      p.po.end();
    }
  },

  async "chat: outside a group"(t, seen) {
    const peers = await members(t, 14, "CHAT", 1);
    const lone = await open(t.ctl);
    lone.send(login(mac(2, 14), "Loner"));
    await sleep(SETTLE_MS);
    lone.take();
    lone.send(chat("anyone?"), chat("and again")); // the second inside a second: the stock server counts both
    await sleep(SETTLE_MS);
    seen["logged in, no group: sender"] = ctlHex(lone.take()) + " " + state(lone);
    seen["logged in, no group: member"] = ctlHex(peers[0]!.take());
    const early = await open(t.ctl);
    early.send(chat("too early"));
    await sleep(SETTLE_MS);
    seen["before login"] = ctlHex(early.take()) + " " + state(early);
    for (const p of [...peers, lone, early]) p.end();
  },

  async "chat: rate limit"(t, seen) {
    const pair = await members(t, 15, "CHAT", 1, 2);
    const a = pair[0]!;
    const b = pair[1]!;
    a.take();
    b.take();
    a.send(chat("one"));
    a.send(chat("two"));
    await sleep(SETTLE_MS);
    seen["two at once: sender"] = ctlHex(a.take()) + " " + state(a);
    seen["two at once: b"] = ctlHex(b.take());
    await sleep(1100);
    a.send(chat("three"));
    await sleep(SETTLE_MS);
    seen["after the interval: sender"] = ctlHex(a.take());
    seen["after the interval: b"] = ctlHex(b.take());
    // A rejected message restarts nothing: two sends 400 ms apart.
    await sleep(1100);
    a.send(chat("four"));
    await sleep(400);
    a.send(chat("five"));
    await sleep(SETTLE_MS);
    seen["400 ms apart: sender"] = ctlHex(a.take());
    seen["400 ms apart: b"] = ctlHex(b.take());
    a.end();
    b.end();
  },

  async "chat: disabled"(t, seen) {
    const pair = await members(t, 16, "CHAT", 1, 2);
    const a = pair[0]!;
    const b = pair[1]!;
    await sleep(700); // the stock server's idle tick is 500 ms
    a.take();
    b.take();
    a.send(chat("hello"));
    await sleep(SETTLE_MS);
    seen["sender"] = ctlHex(a.take()) + " " + state(a);
    seen["b"] = ctlHex(b.take());
    a.end();
    b.end();
  },
};

/**
 * Differences that are intended: label (scenario / observation) → why. A diff
 * on one of these is reported, but not a failure.
 */
const STRICT =
  "ours closes the connection, the stock server ignores it; a real PPSSPP never sends this";
const CHAT_BURST =
  "stock allows one chat message a second; ours allows a burst of five, then one a second";
const KNOWN: Record<string, string> = {
  "protocol errors on the control port / join before login": STRICT,
  "protocol errors on the control port / login twice": STRICT,
  "protocol errors on the control port / join twice": STRICT,
  "protocol errors on the control port / bad group chars": STRICT,
  "protocol errors on the control port / empty name": STRICT,
  "protocol errors on the control port / broadcast MAC": STRICT,
  "protocol errors on the control port / lowercase product": STRICT,
  "pdp: oversized and bad init / bad init type": STRICT,
  "pdp: unicast, broadcast, unknown, split, batched / broadcast b":
    "the stock relay has no broadcast: PPSSPP sends a copy per peer; ours also fans out a 0xff MAC",
  "pdp: unicast, broadcast, unknown, split, batched / broadcast c":
    "the stock relay has no broadcast: PPSSPP sends a copy per peer; ours also fans out a 0xff MAC",
  "pdp: unicast, broadcast, unknown, split, batched / unicast across groups":
    "the stock relay's strict mode drops a datagram to a MAC in another group; ours routes by MAC alone",
  "chat: disabled / sender":
    "stock ships with chat off and answers 'Chat is disabled' from Server; ours always relays chat, which PPSSPP's chat window expects to work",
  "chat: disabled / b": "same: stock relays nothing with chat off, ours does",
  "chat: outside a group / logged in, no group: sender": CHAT_BURST,
  "chat: rate limit / two at once: sender": CHAT_BURST,
  "chat: rate limit / two at once: b": CHAT_BURST,
  "chat: rate limit / 400 ms apart: sender": CHAT_BURST,
  "chat: rate limit / 400 ms apart: b": CHAT_BURST,
};

const run0 = Date.now() % 90000; // unique per run: the reference keeps groups between runs
/** The stock server sleeps between ticks (500 ms when idle): wake it before the first scenario, or that one's replies come late. */
async function warmUp(t: Target) {
  const c = await open(t.ctl);
  c.send(login(mac(250, 250), "warm", "WARMUP000"), join("WARM"));
  for (let k = 0; k < 60 && !c.chunks.length; k++) await sleep(50);
  await sleep(700);
  c.end();
  await sleep(300);
}

async function runAll(t: Target, only?: string): Promise<Record<string, Seen>> {
  await warmUp(t);
  const out: Record<string, Seen> = {};
  let index = Number(run0);
  for (const [name, run] of Object.entries(scenarios)) {
    if (only && !name.includes(only)) continue;
    if (
      name === "chat: disabled"
        ? REF_CHAT !== "off"
        : name.startsWith("chat:") && REF_CHAT === "off"
    )
      continue;
    const seen: Seen = {};
    product0 = `TEST${String(index++).padStart(5, "0")}`;
    try {
      await run(t, seen);
    } catch (error) {
      seen["(scenario error)"] = String(error);
    }
    out[name] = seen;
  }
  return out;
}

const only = process.argv[2];
const ours = await startServer({
  host: "127.0.0.1",
  ctlPort: 0,
  poPort: 0,
  statsHost: "127.0.0.1",
  flushMs: 2,
});
let mine: Record<string, Seen>;
let theirs: Record<string, Seen>;
try {
  theirs = await runAll({ ctl: REF_CTL, po: REF_PO }, only);
  mine = await runAll({ ctl: ours.ctlPort, po: ours.poPort }, only);
} finally {
  await ours.close();
}

let same = 0;
let known = 0;
let failed = 0;
for (const name of Object.keys(mine)) {
  const own = mine[name]!;
  for (const label of new Set([...Object.keys(own), ...Object.keys(theirs[name] ?? {})])) {
    const a = own[label];
    const b = theirs[name]?.[label];
    if (a === b) {
      same++;
      continue;
    }
    const why = KNOWN[`${name} / ${label}`];
    if (why) known++;
    else failed++;
    console.log(`${why ? "KNOWN" : "DIFF "} ${name} / ${label}${why ? ` (${why})` : ""}`);
    console.log(`  ours:      ${a}`);
    console.log(`  reference: ${b}`);
  }
}
console.log(`\n${same} same, ${known} known differences, ${failed} unexplained`);
process.exit(failed ? 1 : 0);
