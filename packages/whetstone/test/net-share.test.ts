/**
 * The online features' one socket (blob/net-share.c) on the CPU, alone:
 * when it opens and closes, and the frame's packets it reads for them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK } from "../src/patches/game-hooks.js";
import { NET_EXTERNS_AT, SHARED_PORT, bootBlob, netShareObjects } from "./game.js";

const PAD_READ = 0x08868f50;
const CTRL = 0x09a40000;
const STATE = 0x09a30000;
const GHOSTS_SOCKET = 0x08a80000;
const GHOSTS = 9;
const OWN_MAC = [0, 2, 3, 4, 5, 6];
const WOULD_BLOCK = 0x80410709;
const GONE = 0x80410001;
/** PPSSPP's, for a datagram longer than the room offered, which stays first in the queue. */
const NOT_ENOUGH_SPACE = 0x80400706;
const LONGEST = 1088;
const FRAME_BYTES = 0x1400;

function share({ online = true, ghosts = true } = {}) {
  const externs: Record<string, number> = online
    ? { ...NET_EXTERNS_AT, rf_ghost_socket: GHOSTS_SOCKET }
    : Object.fromEntries(Object.keys(NET_EXTERNS_AT).map((k) => [k, 0]));
  if (!ghosts) delete externs.rf_ghost_socket;
  const g = bootBlob({
    objects: netShareObjects(),
    externs,
    hooks: { originals: [{ hook: HOOK.pad, target: PAD_READ }] },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  g.init(0);
  let created = 0;
  let deleted = 0;
  let village = false;
  const inbox: { from: number[]; data: Buffer }[] = [];
  let fails = false;
  if (online) {
    cpu.setU32(NET_EXTERNS_AT.rf_net_state, STATE);
    cpu.setU8(NET_EXTERNS_AT.rf_net_link, 1);
    cpu.setU8(NET_EXTERNS_AT.rf_net_link + 5, 4);
    cpu.native.set(NET_EXTERNS_AT.rf_net_ether, () => (cpu.write(arg(0), Buffer.from(OWN_MAC)), 0));
    cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_create, () => {
      assert.equal(arg(1), SHARED_PORT);
      assert.equal(arg(2), 0x4000);
      created++;
      return 7;
    });
    cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_delete, () => (assert.equal(arg(0), 7), deleted++, 0));
    cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_recv, () => {
      assert.equal(arg(0), 7);
      if (fails) return GONE;
      const next = inbox[0];
      if (!next) return WOULD_BLOCK;
      const room = cpu.u32(arg(4));
      cpu.write(arg(1), Buffer.from(next.from));
      cpu.setU32(arg(4), next.data.length);
      if (next.data.length > room) return NOT_ENOUGH_SPACE;
      inbox.shift();
      cpu.write(arg(3), next.data);
      return 0;
    });
    cpu.native.set(GHOSTS_SOCKET, () => (village ? GHOSTS : -1));
  }
  const setHall = (on: boolean) => {
    cpu.setU32(STATE + NET_EXTERNS_AT.rf_net_online, on ? 1 : 0);
  };
  const s32 = (at: number) => cpu.u32(at) | 0;
  /** The frame's packets, as each feature walks them with rf_net_next. */
  const packets = () => {
    const out: { from: number[]; data: Buffer }[] = [];
    for (let p = cpu.call(g.symbol("rf_net_next"), [0]) >>> 0; p;) {
      const length = cpu.u16(p + 6);
      out.push({ from: [...cpu.bytes(p, 6)], data: Buffer.from(cpu.bytes(p + 8, length)) });
      p = cpu.call(g.symbol("rf_net_next"), [p]) >>> 0;
    }
    return out;
  };
  return {
    cpu,
    g,
    frames: (n: number) => {
      for (let k = 0; k < n; k++) cpu.call(g.hooks!.stubs[0]!, [CTRL]);
    },
    counts: () => ({ created, deleted }),
    sock: () => s32(g.symbol("rf_net_sock")),
    opened: () => cpu.u32(g.symbol("rf_net_opened")),
    hall: setHall,
    village: (on: boolean) => (village = on),
    villageToo: () => cpu.setU8(g.symbol("rf_net_village"), 1),
    /** village-ghosts.c hands on a packet of its socket's. */
    put: (from: number[], data: Buffer) => {
      const at = 0x09a50000;
      cpu.write(at, Buffer.from(from));
      cpu.write(at + 0x10, data);
      cpu.call(g.symbol("rf_net_put"), [at, at + 0x10, data.length]);
    },
    inbox,
    fail: (on: boolean) => (fails = on),
    packets,
  };
}

test("one socket on the shared port, opened at once with the hall's net and tried again every second", () => {
  const s = share();
  s.frames(5);
  assert.deepEqual(s.counts(), { created: 0, deleted: 0 }, "offline: none");
  s.hall(true);
  s.frames(1);
  assert.deepEqual(s.counts(), { created: 1, deleted: 0 });
  assert.equal(s.sock(), 7);
  assert.equal(s.opened(), 1);
  assert.deepEqual([...s.cpu.bytes(s.g.symbol("rf_net_own_mac"), 6)], OWN_MAC);
  s.frames(100);
  assert.equal(s.counts().created, 1, "kept open");
});

test("a failed open is tried again 30 frames later", () => {
  const s = share();
  let refuse = true;
  s.cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_create, () => (refuse ? 0x80410001 : 7));
  s.hall(true);
  s.frames(1);
  assert.ok(s.sock() < 0);
  assert.equal(s.opened(), 0);
  refuse = false;
  s.frames(29);
  assert.ok(s.sock() < 0, "not before a second");
  s.frames(1);
  assert.equal(s.sock(), 7);
  assert.equal(s.opened(), 1);
});

test("the net going down closes it; up again opens it again at once", () => {
  const s = share();
  s.hall(true);
  s.frames(1);
  s.hall(false);
  s.frames(1);
  assert.deepEqual(s.counts(), { created: 1, deleted: 1 });
  assert.ok(s.sock() < 0);
  s.hall(true);
  s.frames(1);
  assert.deepEqual(s.counts(), { created: 2, deleted: 1 });
  assert.equal(s.opened(), 2, "a feature sees it's a new one");
});

test("the village: the ghosts' own socket, only if asked for and while their net is up; the hall opens one", () => {
  const s = share();
  s.village(true);
  s.frames(3);
  assert.ok(s.sock() < 0, "not asked for");
  s.villageToo();
  s.frames(3);
  assert.equal(s.sock(), GHOSTS);
  assert.equal(s.opened(), 1);
  assert.deepEqual([...s.cpu.bytes(s.g.symbol("rf_net_own_mac"), 6)], OWN_MAC);
  s.village(false);
  s.frames(1);
  assert.ok(s.sock() < 0, "ghosts' net down");
  s.village(true);
  s.frames(1);
  assert.equal(s.opened(), 2, "a feature sees it's a new one");
  assert.deepEqual(s.counts(), { created: 0, deleted: 0 }, "theirs to open and close");
  s.hall(true);
  s.frames(1);
  assert.equal(s.sock(), 7);
  assert.deepEqual(s.counts(), { created: 1, deleted: 0 }, "the two nets aren't one");
});

test("the village: what the ghosts hand on is the frame's, and nothing past its room or in the hall", () => {
  const s = share();
  s.villageToo();
  s.put(OWN_MAC, Buffer.from("LNK1"));
  assert.deepEqual(s.packets(), [], "not on yet");
  s.village(true);
  s.frames(1);
  const a = { from: [1, 2, 3, 4, 5, 6], data: Buffer.from("LNK1abc") };
  const b = { from: [9, 8, 7, 6, 5, 4], data: Buffer.alloc(LONGEST, 0x5a) };
  s.put(a.from, a.data);
  s.put(b.from, b.data);
  assert.deepEqual(s.packets(), [a, b]);
  s.put(b.from, Buffer.alloc(LONGEST + 1));
  assert.equal(s.packets().length, 2, "longer than any feature's");
  for (let k = 0; k < 6; k++) s.put(b.from, b.data);
  assert.deepEqual(s.packets(), [a, b, b, b, b], "what fits the frame");
  s.frames(1);
  assert.deepEqual(s.packets(), []);
  s.hall(true);
  s.frames(1);
  s.put(a.from, a.data);
  assert.deepEqual(s.packets(), []);
});

test("with no village ghosts linked, the village is nowhere", () => {
  const s = share({ ghosts: false });
  s.villageToo();
  s.village(true);
  s.frames(3);
  assert.equal(s.counts().created, 0);
  s.hall(true);
  s.frames(1);
  assert.equal(s.counts().created, 1);
});

test("the frame's packets, in order, for every feature; gone the next frame", () => {
  const s = share();
  s.hall(true);
  s.frames(1);
  const a = { from: [1, 2, 3, 4, 5, 6], data: Buffer.from("LNK1abc") };
  const b = { from: [9, 8, 7, 6, 5, 4], data: Buffer.alloc(1040, 0x5a) };
  const c = { from: [1, 1, 1, 1, 1, 1], data: Buffer.alloc(0) };
  s.inbox.push(a, b, c);
  s.frames(1);
  const seen = s.packets();
  assert.deepEqual(seen, [a, b, c]);
  assert.deepEqual(s.packets(), seen, "a second feature walks the same");
  s.frames(1);
  assert.deepEqual(s.packets(), []);
});

test("at most 48 packets a frame; the rest the next", () => {
  const s = share();
  s.hall(true);
  s.frames(1);
  for (let k = 0; k < 50; k++) s.inbox.push({ from: [0, 0, 0, 0, 0, k], data: Buffer.from([k]) });
  s.frames(1);
  assert.equal(s.packets().length, 48);
  s.frames(1);
  assert.deepEqual(
    s.packets().map((p) => p.data[0]),
    [48, 49],
  );
});

test("frame room: big packets stop the reads before it overflows; the rest wait", () => {
  const s = share();
  s.hall(true);
  s.frames(1);
  for (let k = 0; k < 6; k++)
    s.inbox.push({ from: [0, 0, 0, 0, 0, k], data: Buffer.alloc(LONGEST, k) });
  s.frames(1);
  const first = s.packets().length;
  assert.ok(first >= 3 && first < 6, `${first} read`);
  s.frames(1);
  assert.equal(first + s.packets().length, 6);
});

test("a packet longer than any feature's is dropped, and the socket stays open", () => {
  const s = share();
  s.hall(true);
  s.frames(1);
  const before = { from: [1, 2, 3, 4, 5, 6], data: Buffer.from("LNK1ab") };
  const after = { from: [1, 2, 3, 4, 5, 7], data: Buffer.from("WRD1cd") };
  s.inbox.push(before, { from: [9, 9, 9, 9, 9, 9], data: Buffer.alloc(1200, 1) }, after);
  s.frames(1);
  assert.deepEqual(s.packets(), [before, after]);
  assert.deepEqual(s.counts(), { created: 1, deleted: 0 });
});

test("a long packet past the frame's room waits for the next frame, and is dropped then", () => {
  const s = share();
  s.hall(true);
  s.frames(1);
  for (let k = 0; k < 4; k++)
    s.inbox.push({ from: [0, 0, 0, 0, 0, k], data: Buffer.alloc(LONGEST, k) });
  const small = { from: [1, 1, 1, 1, 1, 1], data: Buffer.from("HST1") };
  s.inbox.push({ from: [9, 9, 9, 9, 9, 9], data: Buffer.alloc(FRAME_BYTES - 0x100, 2) }, small);
  s.frames(1);
  assert.equal(s.packets().length, 4);
  s.frames(1);
  assert.deepEqual(s.packets(), [small]);
  assert.deepEqual(s.counts(), { created: 1, deleted: 0 });
});

test("a receive error, or a packet longer than the frame, closes it, drops the frame and opens again later", () => {
  const s = share();
  s.hall(true);
  s.frames(1);
  s.inbox.push({ from: [1, 2, 3, 4, 5, 6], data: Buffer.from("ok") });
  s.fail(true);
  s.frames(1);
  assert.deepEqual(s.counts(), { created: 1, deleted: 1 });
  assert.deepEqual(s.packets(), []);
  s.fail(false);
  s.frames(29);
  assert.equal(s.counts().created, 1, "not before a second");
  s.frames(1);
  assert.equal(s.counts().created, 2);
  s.inbox.length = 0;
  s.inbox.push({ from: [1, 2, 3, 4, 5, 6], data: Buffer.alloc(FRAME_BYTES) });
  s.frames(1);
  assert.deepEqual(s.counts(), { created: 2, deleted: 2 });
  assert.deepEqual(s.packets(), []);
});

test("online play off: every net extern 0, and no pad callback at all", () => {
  const s = share({ online: false });
  s.frames(40);
  assert.ok(s.sock() < 0);
  assert.equal(s.opened(), 0);
});
