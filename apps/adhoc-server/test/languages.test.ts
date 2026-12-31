/** The languages hunters speak (src/languages.ts): from their packets in a hall to its entry of the list of halls. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hallGroup, ROSTER, ROSTER_ASK, ROSTER_ASK_SIZE } from "../src/hall.js";
import { languageEntries, readLanguages } from "../src/languages.js";
import { HEADER, packet } from "../src/link.js";
import {
  BEACON_BSSID,
  INIT_PDP,
  OPCODE_CONNECT,
  OPCODE_LOGIN,
  OPCODE_SCAN,
} from "../src/protocol.js";
import { Clock, type Sink, World } from "./linked.js";

const EN = 1 << 0;
const ES = 1 << 1;
const JA = 1 << 8;
const SHARED = 20109;
const mac = (n: number) => Uint8Array.of(0x02, 0, 0, 0, 0, n);
const EVERYONE = new Uint8Array(6).fill(0xff);

/** What a disc says it speaks (blob/languages.c). */
function said(languages: number): Uint8Array {
  const out = Buffer.alloc(8);
  out.write("LNG1", "latin1");
  out.writeUInt32LE(languages, 4);
  return new Uint8Array(out);
}

function login(n: number, product: string): Uint8Array {
  const out = Buffer.alloc(144);
  out[0] = OPCODE_LOGIN;
  out.set(mac(n), 1);
  out.write(`P${n}`, 7);
  out.write(product, 135);
  return new Uint8Array(out);
}

function join(group: string): Uint8Array {
  const out = Buffer.alloc(9);
  out[0] = OPCODE_CONNECT;
  out.write(group, 1);
  return new Uint8Array(out);
}

function init(n: number): Uint8Array {
  const out = Buffer.alloc(24);
  out.writeInt32LE(INIT_PDP, 0);
  out.set(mac(n), 4);
  out.writeUInt16LE(SHARED, 12);
  return new Uint8Array(out);
}

function pdp(to: Uint8Array, payload: Uint8Array): Uint8Array {
  const out = Buffer.alloc(14 + payload.length);
  out.set(to, 0);
  out.writeUInt16LE(SHARED, 8);
  out.writeUInt32LE(payload.length, 10);
  out.set(payload, 14);
  return new Uint8Array(out);
}

/** The language entries among scan entries: a hall's number, then its languages, by theirs. */
function listed(entries: Uint8Array[]): Record<number, number[]> {
  const of = entries.filter((e) => e[8] === 0x06 && e[10] === 0x20 && e[13] === 0x57);
  return Object.fromEntries(of.map((e) => [e[9]!, [...e.subarray(0, 8)].filter(Boolean)]));
}

function world(servers = 1) {
  const clock = new Clock();
  const w = new World(servers, clock);
  const enter = (n: number, group: string, server = 0, product = "WHST00002") => {
    const ctl = w.open("ctl", server, `10.9.0.${n}`);
    w.data(ctl, login(n, product));
    w.data(ctl, join(group));
    const po = w.open("po", server, `10.9.0.${n}`);
    w.data(po, init(n));
    po.take();
    return { ctl, po };
  };
  const scan = (server = 0) => {
    const ctl = w.open("ctl", server, "10.9.0.99");
    w.data(ctl, login(99, "WHST00002"));
    ctl.take();
    w.data(ctl, Uint8Array.of(OPCODE_SCAN));
    const got = ctl.take();
    const entries: Uint8Array[] = [];
    for (let at = 0; got[at] === OPCODE_SCAN; at += 15) entries.push(got.slice(at + 1, at + 15));
    w.closed(ctl);
    return entries;
  };
  const says = (po: Sink, languages: number, to = EVERYONE) => w.data(po, pdp(to, said(languages)));
  return { clock, w, enter, scan, says };
}

test("a packet of languages is told from any other of its size", () => {
  assert.equal(readLanguages(said(EN | JA)), EN | JA);
  assert.equal(readLanguages(said(0)), 0);
  assert.equal(readLanguages(said(0x80000000)), 0x80000000);
  assert.equal(readLanguages(new Uint8Array(8)), undefined);
  assert.equal(readLanguages(said(EN).subarray(0, 7)), undefined);
});

test("a hall's entry has its languages, the most spoken first, eight at most", () => {
  assert.deepEqual(languageEntries([[], [undefined, 0]]), []);
  const [[name, bssid], ...more] = languageEntries([[], [ES | JA, JA, undefined, EN]]) as [
    [Uint8Array, Uint8Array],
  ];
  assert.equal(more.length, 0);
  assert.deepEqual([...name], [9, 1, 2, 0, 0, 0, 0, 0]);
  assert.deepEqual([...bssid], [0x06, 1, 0x20, 0, 0, 0x57]);
  const [[full]] = languageEntries([[0xffffffff, 0x80000000]]) as [[Uint8Array, Uint8Array]];
  assert.deepEqual([...full], [32, 1, 2, 3, 4, 5, 6, 7]);
});

test("a scan lists them before all else, from a broadcast or the beacon's copy, until they change or leave", () => {
  const { w, enter, scan, says } = world();
  const a = enter(1, hallGroup(3));
  const b = enter(2, hallGroup(3));
  const village = enter(3, "POKKE");
  assert.deepEqual(listed(scan()), {});
  says(a.po, ES);
  assert.equal(b.po.take().length, 14 + 8, "the hall hears it too");
  says(b.po, EN | ES, BEACON_BSSID);
  says(village.po, JA);
  const entries = scan();
  assert.deepEqual(listed(entries), { 3: [2, 1] });
  const shown = () => w.hubs[0]!.shownHalls().get(3)!;
  assert.deepEqual(shown().languages, [2, 1], "the public status, too");
  assert.deepEqual(listed(entries.slice(0, 1)), { 3: [2, 1] }, "the first a full buffer loses");
  says(b.po, 0);
  assert.deepEqual(listed(scan()), { 3: [2] });
  says(a.po, 0);
  assert.deepEqual(shown(), { out: [] });
  says(a.po, EN);
  says(b.po, ES);
  w.closed(a.ctl);
  assert.deepEqual(listed(scan()), { 3: [2] });
});

test("a server restarted keeps them, its own hunters' and the others'", () => {
  const { w, enter, scan, says } = world(2);
  says(enter(1, hallGroup(0), 0).po, JA);
  says(enter(2, hallGroup(0), 1).po, EN | JA);
  w.restart(0);
  assert.deepEqual(listed(scan(0)), { 0: [9, 1] });
});

test("a disc in a hall is told them only if it asks", () => {
  const { w, enter, says, clock } = world();
  const a = enter(1, hallGroup(3));
  says(a.po, EN | JA);
  const ask = (languages: number) => {
    clock.pass(1000);
    a.po.take();
    const body = packet(ROSTER_ASK, ROSTER_ASK_SIZE).out;
    body[HEADER + 1] = languages;
    w.data(a.po, pdp(BEACON_BSSID, body));
    const got = a.po.take().subarray(14);
    assert.equal(got[4], ROSTER);
    const entries = got.subarray(HEADER + 4);
    return Array.from({ length: got[HEADER + 3]! }, (_, k) =>
      entries.subarray(k * 14, k * 14 + 14),
    );
  };
  assert.deepEqual(listed(ask(0)), {});
  assert.deepEqual(listed(ask(1)), { 3: [1, 9] });
});

test("linked servers list them alike, one that hears of them later too", () => {
  const { w, enter, scan, says } = world(2);
  const a = enter(1, hallGroup(0), 0);
  const b = enter(2, hallGroup(0), 1);
  says(a.po, JA);
  says(b.po, EN | JA);
  for (const server of [0, 1]) assert.deepEqual(listed(scan(server)), { 0: [9, 1] });
  w.part(0, 1);
  assert.deepEqual(listed(scan(1)), { 0: [1, 9] });
  w.join(0, 1);
  for (const server of [0, 1]) assert.deepEqual(listed(scan(server)), { 0: [9, 1] });
});
