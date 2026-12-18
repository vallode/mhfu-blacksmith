import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { findPool } from "../src/patches/extra-hunter.js";
import { RELOAD_LIMITS, RELOAD_WORDS } from "../src/patches/face-gender.js";
import {
  hallRebuildObjects,
  prepareHallRebuild,
  SPARE_GROUP,
  SWAP_AND_FREE,
} from "../src/patches/hall-rebuild.js";
import { jalTo } from "../src/patches/mips.js";
import { QUEUE_CASES } from "../src/patches/quick-equip.js";
import { bootBlob } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

/* EU's (prepareHallRebuild on the EU disc). */
const FRAME = 0x09a7c8c8;
const RES_GLOBAL = 0x08a62c5c;
const UNITS_GLOBAL = 0x09a4f0c4;
const EXTERNS = {
  rf_rebuild_frame: FRAME,
  rf_rebuild_res: RES_GLOBAL,
  rf_rebuild_units: UNITS_GLOBAL,
};

const RES = 0x09100000;
const TABLES = RES + 0x80000;
const UNITS = 0x09a40000;
const UNIT = (n: number) => 0x09a41000 + n * 0x100;
const QUEUE = 0x09a48000;
const REQUEST = 0x84;
const STEP = 0x420;
const BUFFER = (group: number, part: number) => 0x09200000 + group * 0x40000 + part * 0x8000;
const SLOTS = 8;

/** A group's slot entries: config, buffer, size, state, file. */
function entries(cpu: ReturnType<typeof bootBlob>["cpu"], group: number) {
  return Array.from({ length: SLOTS }, (_, k) => {
    const s = group * SLOTS + k;
    return [
      cpu.u32(TABLES + 0xa8 + s * 8),
      cpu.u32(TABLES + 0xa8 + s * 8 + 4),
      cpu.u32(TABLES + 0x258 + s * 4),
      cpu.u32(TABLES + 0x318 + s * 4),
      cpu.u8(TABLES + 0x3d8 + s),
      cpu.u16(TABLES + 0x408 + s * 2),
    ];
  });
}

/**
 * The blob on the queue frame's call, with `groups` groups given buffers (0 to
 * 4, as the lobby has them with hall-rebuild.ts's pool; 5 none), group g's
 * files g * 0x100 + part, and the units in `units` there. The frame is native: it records group 1's entries
 * as it sees them and the queue's first request, then runs `frame`.
 */
function hall({ units = [0, 1] as number[], groups = 5 } = {}) {
  const g = bootBlob({
    objects: hallRebuildObjects(),
    externs: EXTERNS,
    hooks: { calls: [{ call: 0x09a78604, target: FRAME }] },
  });
  const { cpu } = g;
  cpu.setU32(RES_GLOBAL, RES);
  cpu.setU32(UNITS_GLOBAL, UNITS);
  for (let group = 0; group < groups; group++) {
    for (let k = 0; k < SLOTS; k++) {
      const s = group * SLOTS + k;
      cpu.setU8(TABLES + 0xa8 + s * 8, 1);
      cpu.setU32(TABLES + 0xa8 + s * 8 + 4, 0x8000);
      cpu.setU32(TABLES + 0x258 + s * 4, BUFFER(group, k));
      cpu.setU32(TABLES + 0x318 + s * 4, units.includes(group) ? 0x8000 : 0);
      cpu.setU8(TABLES + 0x3d8 + s, units.includes(group) ? 3 : 0);
      cpu.setU16(TABLES + 0x408 + s * 2, units.includes(group) ? group * 0x100 + k : 0xffff);
    }
  }
  for (let k = groups * SLOTS; k < 6 * SLOTS; k++) cpu.setU16(TABLES + 0x408 + k * 2, 0xffff);
  for (const n of units) cpu.setU32(UNITS + 0xc + n * 4, UNIT(n));
  g.init();

  const seen: { group1: number[][]; type: number; step: number }[] = [];
  /** A rebuild's step: file 0x777 into group 1's weapon, and freeing group 1 clears the units' word. */
  const frame = (c: typeof cpu) => {
    if (c.u32(QUEUE) !== 3) return;
    c.setU16(TABLES + 0x408 + (SLOTS + 6) * 2, 0x777);
    c.setU32(UNITS + 0x24 + 4, 0);
  };
  cpu.native.set(FRAME, (c) => {
    assert.equal(c.reg[4]! >>> 0, QUEUE);
    seen.push({ group1: entries(c, 1), type: c.u32(QUEUE), step: c.u32(QUEUE + STEP) });
    frame(c);
    return 0;
  });
  const request = (slot: number, type: number, player = 0) => {
    cpu.setU32(QUEUE + slot * REQUEST, type);
    cpu.setU32(QUEUE + slot * REQUEST + 4, player);
  };
  const run = () => cpu.call(g.hooks!.calls[0]!, [QUEUE]);
  return { cpu, seen, request, run };
}

test("hall rebuild: a rebuild with a hunter in unit 1 loads into the spare group 4, theirs kept", () => {
  const h = hall();
  const theirs = entries(h.cpu, 1);
  const spare = entries(h.cpu, SPARE_GROUP);
  h.cpu.setU32(UNITS + 0x28, 0x1234);
  h.request(0, 3);
  h.run();
  // The frame saw group 4's entries where group 1's are.
  assert.deepEqual(h.seen[0]!.group1, spare);
  // After it, group 1 is theirs again, group 4 has what the frame did, and the word freeing clears is kept.
  assert.deepEqual(entries(h.cpu, 1), theirs);
  assert.equal(h.cpu.u16(TABLES + 0x408 + (SPARE_GROUP * SLOTS + 6) * 2), 0x777);
  assert.equal(h.cpu.u32(UNITS + 0x28), 0x1234);
});

test("hall rebuild: Change Equipment's preloads (4 and 5) are exchanged too", () => {
  for (const type of [4, 5]) {
    const h = hall();
    const spare = entries(h.cpu, SPARE_GROUP);
    h.request(0, type);
    h.run();
    assert.deepEqual(h.seen[0]!.group1, spare, `request ${type}`);
  }
});

test("hall rebuild: another request, an empty queue or nobody in unit 1 is the game's", () => {
  for (const [type, units] of [
    [1, [0, 1]],
    [2, [0, 1]],
    [0, [0, 1]],
    [3, [0]],
    [3, [0, 2]],
  ] as const) {
    const h = hall({ units: [...units] });
    const group1 = entries(h.cpu, 1);
    h.request(0, type);
    h.run();
    assert.deepEqual(h.seen[0]!.group1, group1, `request ${type}, units ${units}`);
  }
});

/** Whether a rebuild's frame saw group g where group 1 is, or group 1 itself (the game's call). */
function sees(o: Parameters<typeof hall>[0], g: number) {
  const h = hall(o);
  const expected = entries(h.cpu, g);
  h.request(0, 3);
  h.run();
  assert.deepEqual(h.seen[0]!.group1, expected);
}

test("hall rebuild: four hunters have group 4 spare; a group with a unit, or without buffers, isn't", () => {
  sees({ units: [0, 1, 2, 3] }, SPARE_GROUP);
  // Without the pool's fifth group (groups 0 to 3 only), two hunters: the last empty one, 3.
  sees({ units: [0, 1], groups: SPARE_GROUP }, 3);
  // None spare (four hunters without it, or five with it): the game's call.
  sees({ units: [0, 1, 2, 3], groups: SPARE_GROUP }, 1);
  sees({ units: [0, 1, 2, 3, 4] }, 1);
});

test("hall rebuild: a group missing a slot's buffer isn't spare", () => {
  const h = hall({ units: [0, 1, 2, 3] });
  h.cpu.setU32(TABLES + 0x258 + (SPARE_GROUP * SLOTS + 7) * 4, 0);
  const group1 = entries(h.cpu, 1);
  h.request(0, 3);
  h.run();
  assert.deepEqual(h.seen[0]!.group1, group1);
});

test("hall rebuild: without the resource manager nothing is done", () => {
  const h = hall();
  h.cpu.setU32(RES_GLOBAL, 0);
  const group1 = entries(h.cpu, 1);
  h.request(0, 3);
  h.run();
  assert.deepEqual(h.seen[0]!.group1, group1);
});

/* --- The finder. --- */

const LOBBY = 0x09a5f200;
const RELOAD = LOBBY + 0x100;
const FRAME_AT = LOBBY + 0x200;
const SWAP_AT = LOBBY + 0x400;
const CALLS = [LOBBY + 0x600, LOBBY + 0x700];

/** A synthetic `lobby_task`: reload() and its call, the queue's frame and two calls, the rebuild's swap and free. */
function lobbyTask(): Buffer {
  const buf = Buffer.alloc(0x1000);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));
  words(RELOAD, [...RELOAD_WORDS, ...RELOAD_LIMITS]);
  const lui = 0x3c0209b2;
  const lw = 0x8c443690;
  words(LOBBY + 0x800, [lui, jalTo(RELOAD), lw]);
  words(FRAME_AT, [0x27bdfff0, 0xafbf000c]);
  words(FRAME_AT + 0x74, QUEUE_CASES);
  for (const call of CALLS) words(call - 4, [lui, jalTo(FRAME_AT), lw]);
  // The swap and free, EU's globals.
  words(
    SWAP_AT,
    SWAP_AND_FREE.map((w, k) =>
      [0, 6, 11].includes(k)
        ? w | 0x08a6
        : [1, 7, 12].includes(k)
          ? w | 0x2c5c
          : k === 16
            ? w | 0x09a5
            : k === 17
              ? w | 0xf0c4
              : w,
    ),
  );
  return buf;
}

const prepare = (buf: Buffer) => prepareHallRebuild({ index: 0, ovl: parseOvl(buf) });
const MISMATCH = "this game's hunter rebuild in town doesn't match";

test("hall rebuild: finds the frame, its calls and the globals", () => {
  const found = prepare(lobbyTask());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, { ...EXTERNS, rf_rebuild_frame: FRAME_AT });
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target]),
    CALLS.map((c) => [c, FRAME_AT]),
  );
});

test("hall rebuild: says why not when a part doesn't match", () => {
  const broken = (at: number, w: number) => {
    const buf = lobbyTask();
    buf.writeUInt32LE(w >>> 0, at - LOBBY);
    return prepare(buf);
  };
  // No swap and free (the swap's group isn't 1), or two.
  assert.equal(broken(SWAP_AT + 8, 0x24060002), MISMATCH);
  const two = lobbyTask();
  two.copy(two, SWAP_AT + 0x100 - LOBBY, SWAP_AT - LOBBY, SWAP_AT + 0x50 - LOBBY);
  assert.equal(prepare(two), MISMATCH);
  // The free's group isn't 1.
  assert.equal(broken(SWAP_AT + 19 * 4, 0x24050002), MISMATCH);
  // Another manager in a call after the swap.
  assert.equal(broken(SWAP_AT + 7 * 4, 0x8c442c60), MISMATCH);
  assert.equal(broken(SWAP_AT + 12 * 4, 0x8c442c60), MISMATCH);
  // No reload(), so no queue.
  assert.equal(broken(RELOAD, 0), MISMATCH);
  // No queue cases.
  assert.equal(broken(FRAME_AT + 0x74, 0), MISMATCH);
  // No function start within reach of the cases.
  assert.equal(broken(FRAME_AT, 0), MISMATCH);
  // No call of the frame with the queue: another global, another register, not a jal.
  const calls = (edit: (buf: Buffer, call: number) => void) => {
    const buf = lobbyTask();
    for (const call of CALLS) edit(buf, call - LOBBY);
    return prepare(buf);
  };
  assert.equal(
    calls((b, c) => b.writeUInt32LE(0x8c443694, c + 4)),
    MISMATCH,
  );
  assert.equal(
    calls((b, c) => b.writeUInt32LE(0x3c0309b2, c - 4)),
    MISMATCH,
  );
  assert.equal(
    calls((b, c) => b.writeUInt32LE(0x8c453690, c + 4)),
    MISMATCH,
  );
  assert.equal(
    calls((b, c) => b.writeUInt32LE(0x08000000 | ((FRAME_AT >>> 2) & 0x3ffffff), c)),
    MISMATCH,
  );
  // One call is enough.
  const one = lobbyTask();
  one.writeUInt32LE(0, CALLS[1]! - LOBBY);
  const found = prepare(one);
  assert.ok(typeof found !== "string");
  assert.deepEqual(
    found.calls.map((c) => c.call),
    [CALLS[0]],
  );
});

for (const name of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(name);
  test(
    `${name}: the queue's frame, its two calls and the globals are found`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const found = prepareHallRebuild(game.lobbyTask);
      assert.ok(typeof found !== "string", String(found));
      assert.equal(found.calls.length, 2);
      // The pool the spare group is added to.
      const pool = findPool(game.lobbyTask);
      assert.ok(typeof pool !== "string", String(pool));
      if (name === "EU") {
        assert.deepEqual(found.externs, EXTERNS);
        assert.deepEqual(
          found.calls.map((c) => c.call),
          [0x09a6c198, 0x09a78604],
        );
      }
    },
  );
}
