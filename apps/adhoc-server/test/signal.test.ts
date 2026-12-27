import assert from "node:assert/strict";
import { test } from "node:test";
import { HEADER, LINK_MAGIC } from "../src/link.js";
import {
  NONE,
  PING,
  PINGS,
  PINGS_MAX,
  PING_SIZE,
  STALE_MS,
  isPing,
  pingsPacket,
  readPing,
  toldNow,
} from "../src/signal.js";

function ping(stamp: number, ms: number, size = PING_SIZE, type = PING, magic = LINK_MAGIC) {
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, magic, true);
  out[4] = type;
  if (size >= PING_SIZE) {
    view.setUint32(HEADER, stamp, true);
    view.setUint16(HEADER + 4, ms, true);
  }
  return out;
}

test("isPing: the link magic, PING's type and room for its body", () => {
  assert.equal(isPing(ping(1, 2)), true);
  assert.equal(isPing(ping(1, 2, PING_SIZE + 4)), true, "longer is fine");
  assert.equal(isPing(ping(1, 2, PING_SIZE - 1)), false, "too short");
  assert.equal(isPing(ping(1, 2, PING_SIZE, PINGS)), false, "another type");
  assert.equal(isPing(ping(1, 2, PING_SIZE, PING, 0x12345678)), false, "another magic");
  // Read where it sits in a bigger buffer, as the hub hands it over.
  const inside = new Uint8Array(PING_SIZE + 3);
  inside.set(ping(1, 2), 3);
  assert.equal(isPing(inside.subarray(3)), true);
});

test("readPing: the stamp, and the round trip unless it's NONE", () => {
  assert.deepEqual(readPing(ping(0xfedcba98, 174)), { stamp: 0xfedcba98, ms: 174 });
  assert.deepEqual(readPing(ping(5, NONE)), { stamp: 5 });
  assert.deepEqual(readPing(ping(5, 0)), { stamp: 5, ms: 0 });
});

test("pingsPacket: the stamp back, the count, then MAC and round trip a member", () => {
  const a = Uint8Array.of(1, 2, 3, 4, 5, 6, 99); // longer than a MAC: only 6 bytes go
  const b = Uint8Array.of(0x10, 0x20, 0x30, 0x40, 0x50, 0x60);
  const members = [
    { mac: a, ms: 182 },
    { mac: b, ms: NONE },
  ];
  const out = pingsPacket(0x89abcdef, members, 0x102);
  const view = new DataView(out.buffer);
  assert.equal(out.length, HEADER + 8 + 2 * 8);
  assert.equal(view.getUint32(0, true), LINK_MAGIC);
  assert.deepEqual([...out.subarray(4, 8)], [PINGS, 0, 0, 0]);
  assert.equal(view.getUint32(HEADER, true), 0x89abcdef);
  assert.deepEqual([...out.subarray(HEADER + 4, HEADER + 8)], [2, 1, 0x02, 0x01]);
  assert.deepEqual([...out.subarray(HEADER + 8, HEADER + 14)], [1, 2, 3, 4, 5, 6]);
  assert.equal(view.getUint16(HEADER + 14, true), 182);
  assert.deepEqual([...out.subarray(HEADER + 16, HEADER + 22)], [...b]);
  assert.equal(view.getUint16(HEADER + 22, true), NONE);
});

test("pingsPacket: none listed, at most PINGS_MAX, a stamp from a signed read as its u32", () => {
  const empty = pingsPacket(1, [], 70_000);
  assert.equal(empty.length, HEADER + 8);
  assert.equal(empty[HEADER + 4], 0);
  assert.equal(new DataView(empty.buffer).getUint16(HEADER + 6, true), 0xffff, "as many as fit");
  const many = Array.from({ length: PINGS_MAX + 3 }, (_, k) => ({
    mac: new Uint8Array(6).fill(k),
    ms: k,
  }));
  const full = pingsPacket(1, many, 0);
  assert.equal(full[HEADER + 4], PINGS_MAX);
  assert.equal(full.length, HEADER + 8 + PINGS_MAX * 8);
  assert.equal(new DataView(pingsPacket(-1, [], 0).buffer).getUint32(HEADER, true), 0xffffffff);
});

test("toldNow: the round trip until STALE_MS has passed, then NONE", () => {
  assert.equal(toldNow({ ms: 120, at: 1000 }, 1000), 120);
  assert.equal(toldNow({ ms: 120, at: 1000 }, 1000 + STALE_MS), 120, "just within");
  assert.equal(toldNow({ ms: 120, at: 1000 }, 1001 + STALE_MS), NONE);
});
