import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { RELOAD_LIMITS, RELOAD_WORDS } from "../src/patches/face-gender.js";
import {
  findPoolAlloc,
  hallRebuildObjects,
  prepareHallRebuild,
  SPARE_GROUP,
  SWAP_AND_FREE,
} from "../src/patches/hall-rebuild.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import { QUEUE_CASES } from "../src/patches/quick-equip.js";
import { bootBlob, elfWith, overlayWith } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

/* EU's (prepareHallRebuild on the EU disc). */
const FRAME = 0x09a7c8c8;
const RES_GLOBAL = 0x08a62c5c;
const UNITS_GLOBAL = 0x09a4f0c4;
const ALLOC = 0x08898694;
const HEAP_GLOBAL = 0x09a0b540;
const EXTERNS = {
  rf_rebuild_frame: FRAME,
  rf_rebuild_res: RES_GLOBAL,
  rf_rebuild_units: UNITS_GLOBAL,
};
const FREE = ALLOC + 0xb4;
const FIND = ALLOC + 0x204;
const ALLOC_EXTERNS = {
  rf_rebuild_alloc: ALLOC,
  rf_rebuild_free: FREE,
  rf_rebuild_find: FIND,
  rf_rebuild_heap: HEAP_GLOBAL,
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
const HEAP = 0x09300000;
const BLOCK = 0x09380000;
/** The block's tag in the heap. */
const TAG = 0x7266;
/** A slot's buffer size, by part: as the lobby's template has them. */
const PART_SIZE = [0x8000, 0x2800, 0x4800, 0x7800, 0x5800, 0x5800, 0x5800, 0x2000];
const GROUP_BYTES = PART_SIZE.reduce((a, b) => a + b, 0);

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
 * 3, as the lobby has them), group g's files g * 0x100 + part, and the units
 * in `units` there. The frame is native: it records group 1's entries as it
 * sees them and the queue's first request, then runs `frame`. The heap is
 * native too: alloc gives BLOCK, or 0 with `room` false, and `held` is its
 * blocks by tag, which free and find go by.
 */
function hall({ units = [0, 1] as number[], groups = 4, room = true } = {}) {
  const g = bootBlob({
    objects: hallRebuildObjects(),
    externs: { ...EXTERNS, ...ALLOC_EXTERNS },
    hooks: { calls: [{ call: 0x09a78604, target: FRAME }] },
  });
  const { cpu } = g;
  cpu.setU32(RES_GLOBAL, RES);
  cpu.setU32(UNITS_GLOBAL, UNITS);
  for (let group = 0; group < groups; group++) {
    for (let k = 0; k < SLOTS; k++) {
      const s = group * SLOTS + k;
      cpu.setU8(TABLES + 0xa8 + s * 8, 1);
      cpu.setU32(TABLES + 0xa8 + s * 8 + 4, PART_SIZE[k]!);
      cpu.setU32(TABLES + 0x258 + s * 4, BUFFER(group, k));
      cpu.setU32(TABLES + 0x318 + s * 4, units.includes(group) ? 0x8000 : 0);
      cpu.setU8(TABLES + 0x3d8 + s, units.includes(group) ? 3 : 0);
      cpu.setU16(TABLES + 0x408 + s * 2, units.includes(group) ? group * 0x100 + k : 0xffff);
    }
  }
  for (let k = groups * SLOTS; k < 6 * SLOTS; k++) cpu.setU16(TABLES + 0x408 + k * 2, 0xffff);
  for (const n of units) cpu.setU32(UNITS + 0xc + n * 4, UNIT(n));
  cpu.setU32(HEAP_GLOBAL, HEAP);
  // The pool's own block.
  const held = new Map<number, number>([[2, 0x09100000]]);
  const allocs: number[][] = [];
  const frees: number[][] = [];
  cpu.native.set(ALLOC, (c) => {
    const [heap, tag, size] = [c.reg[4]! >>> 0, c.reg[5]! >>> 0, c.reg[6]! >>> 0];
    allocs.push([heap, tag, size]);
    if (!room) return 0;
    held.set(tag, BLOCK);
    return BLOCK;
  });
  cpu.native.set(FREE, (c) => {
    const [heap, tag] = [c.reg[4]! >>> 0, c.reg[5]! >>> 0];
    frees.push([heap, tag]);
    held.delete(tag);
    return 0;
  });
  cpu.native.set(FIND, (c) => {
    assert.equal(c.reg[4]! >>> 0, HEAP);
    return held.get(c.reg[5]! >>> 0) ?? 0;
  });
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
  /** A call of the quest loader (hook 3). */
  const questLoad = () => {
    const at = 0x09b48000;
    [0x09b49000, 0, 0, 0, 1].forEach((v, k) => cpu.setU32(at + k * 4, v));
    g.hook(HOOK.questLoad, at);
  };
  /** `free` as the game's own code, with unit 1's files kept round it. */
  const keeping = (free: () => void) => {
    cpu.call(g.symbol("rf_hall_rebuild_keep"), []);
    free();
    cpu.call(g.symbol("rf_hall_rebuild_give_back"), []);
  };
  return { cpu, seen, request, run, questLoad, allocs, frees, held, keeping };
}

/** Group SPARE_GROUP's entries as the blob gives them, from BLOCK. */
function given() {
  let at = BLOCK;
  return PART_SIZE.map((size) => {
    const entry = [1, size, at, 0, 0, 0xffff];
    at += size;
    return entry;
  });
}

test("hall rebuild: a rebuild with a hunter in unit 1 loads into an empty hunter's group, theirs kept", () => {
  const h = hall();
  const theirs = entries(h.cpu, 1);
  const spare = entries(h.cpu, 3);
  h.cpu.setU32(UNITS + 0x28, 0x1234);
  h.request(0, 3);
  h.run();
  // The frame saw group 3's entries where group 1's are.
  assert.deepEqual(h.seen[0]!.group1, spare);
  // After it, group 1 is theirs again, group 3 has what the frame did, and the word freeing clears is kept.
  assert.deepEqual(entries(h.cpu, 1), theirs);
  assert.equal(h.cpu.u16(TABLES + 0x408 + (3 * SLOTS + 6) * 2), 0x777);
  assert.equal(h.cpu.u32(UNITS + 0x28), 0x1234);
  // No memory taken.
  assert.deepEqual(h.allocs, []);
});

test("hall rebuild: Change Equipment's preloads (4 and 5) are exchanged too", () => {
  for (const type of [4, 5]) {
    const h = hall();
    const spare = entries(h.cpu, 3);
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
    assert.deepEqual(h.allocs, []);
  }
});

test("hall rebuild: files freed under the hunter in unit 1, or on their way there, are given back as they were", () => {
  /** The game's free of group 1: its slots empty, and the units' word cleared. */
  const free = ({ cpu }: ReturnType<typeof hall>) => {
    for (let k = SLOTS; k < 2 * SLOTS; k++) {
      cpu.setU8(TABLES + 0x3d8 + k, 0);
      cpu.setU32(TABLES + 0x318 + k * 4, 0);
      cpu.setU16(TABLES + 0x408 + k * 2, 0xffff);
    }
    cpu.setU32(UNITS + 0x28, 0);
  };
  const h = hall();
  h.cpu.setU32(UNITS + 0x28, 0x1234);
  const theirs = entries(h.cpu, 1);
  h.keeping(() => free(h));
  assert.deepEqual(entries(h.cpu, 1), theirs);
  assert.equal(h.cpu.u32(UNITS + 0x28), 0x1234);
  // A file loaded meanwhile stays.
  h.keeping(() => h.cpu.setU16(TABLES + 0x408 + (SLOTS + 6) * 2, 0x777));
  assert.equal(h.cpu.u16(TABLES + 0x408 + (SLOTS + 6) * 2), 0x777);

  // On their way: no unit yet, with files loaded, loading and still to load.
  const arriving = hall({ units: [0] });
  [3, 3, 2, 1, 0, 0, 0, 0].forEach((state, k) => {
    arriving.cpu.setU8(TABLES + 0x3d8 + SLOTS + k, state);
    if (state) arriving.cpu.setU16(TABLES + 0x408 + (SLOTS + k) * 2, 0x500 + k);
  });
  const loading = entries(arriving.cpu, 1);
  arriving.keeping(() => free(arriving));
  assert.deepEqual(entries(arriving.cpu, 1), loading);
});

test("hall rebuild: a hunter's spawn into unit 1 starts with none of a preview's files", () => {
  const spawn = (o: { units?: number[]; player?: number; step?: number }) => {
    const h = hall({ units: o.units ?? [0] });
    h.cpu.setU8(TABLES + 0x3d8 + SLOTS + 6, 3); // a weapon previewed
    h.cpu.setU16(TABLES + 0x408 + (SLOTS + 6) * 2, 0x777);
    h.request(0, 1, o.player ?? 1);
    h.cpu.setU32(QUEUE + STEP, o.step ?? 0);
    h.run();
    return h.seen[0]!.group1[6]!.slice(4);
  };
  assert.deepEqual(spawn({}), [0, 0xffff], "what the game's load finds");
  // Under way they're the hunter's own; with a unit there the game frees them; another's are elsewhere.
  assert.deepEqual(spawn({ step: 1 }), [3, 0x777]);
  assert.deepEqual(spawn({ units: [0, 1] }), [3, 0x777]);
  assert.deepEqual(spawn({ player: 2 }), [3, 0x777]);
});

/** What a rebuild's frame saw where group 1 is, and what was allocated. */
function rebuild(o: Parameters<typeof hall>[0], edit?: (h: ReturnType<typeof hall>) => void) {
  const h = hall(o);
  edit?.(h);
  h.request(0, 3);
  h.run();
  return h;
}

test("hall rebuild: the last empty hunter's group with buffers is spare, 3 then 2", () => {
  const two = rebuild({ units: [0, 1] });
  assert.deepEqual(two.seen[0]!.group1, entries(hall({ units: [0, 1] }).cpu, 3));
  const three = rebuild({ units: [0, 1, 3] });
  assert.deepEqual(three.seen[0]!.group1, entries(hall({ units: [0, 1, 3] }).cpu, 2));
  // Group 3 missing a slot's buffer: group 2.
  const missing = rebuild({ units: [0, 1] }, (h) =>
    h.cpu.setU32(TABLES + 0x258 + (3 * SLOTS + 7) * 4, 0),
  );
  assert.deepEqual(missing.seen[0]!.group1, entries(hall({ units: [0, 1] }).cpu, 2));
  for (const h of [two, three, missing]) assert.deepEqual(h.allocs, []);
});

/** Group SPARE_GROUP's entries with no buffers, as the lobby leaves them. */
const EMPTY = Array.from({ length: SLOTS }, () => [0, 0, 0, 0, 0, 0xffff]);

/** A slot of group g's: its state byte's address. */
const STATE = (group: number, part: number) => TABLES + 0x3d8 + group * SLOTS + part;

test("hall rebuild: four hunters give group 4 a block of the pool's heap under a tag of its own", () => {
  const h = rebuild({ units: [0, 1, 2, 3] });
  assert.deepEqual(h.allocs, [[HEAP, TAG, GROUP_BYTES]]);
  assert.deepEqual(h.seen[0]!.group1, given());
  // Group 1 is theirs again; group 4 has the rebuild's file.
  assert.equal(h.cpu.u16(TABLES + 0x408 + (SPARE_GROUP * SLOTS + 6) * 2), 0x777);
  assert.deepEqual(h.frees, []);
});

test("hall rebuild: the block is kept while the request goes on, and freed once it is done", () => {
  const h = rebuild({ units: [0, 1, 2, 3] });
  h.run();
  assert.equal(h.allocs.length, 1);
  assert.deepEqual(
    h.seen[1]!.group1.map((e) => e[2]),
    given().map((e) => e[2]),
  );
  assert.deepEqual(h.frees, []);
  // The queue empty: freed, group 4 without buffers again, the pool kept.
  h.request(0, 0);
  h.run();
  assert.deepEqual(h.frees, [[HEAP, TAG]]);
  assert.deepEqual(entries(h.cpu, SPARE_GROUP), EMPTY);
  assert.deepEqual([...h.held.keys()], [2]);
  // Freed once only; the next change takes a block again.
  h.run();
  assert.equal(h.frees.length, 1);
  h.request(0, 4);
  h.run();
  assert.equal(h.allocs.length, 2);
  assert.deepEqual(h.seen.at(-1)!.group1, given());
});

test("hall rebuild: a file still loading into the block keeps it until it has loaded", () => {
  for (const state of [1, 2]) {
    const h = rebuild({ units: [0, 1, 2, 3] });
    h.cpu.setU8(STATE(SPARE_GROUP, 3), state);
    h.request(0, 0);
    h.run();
    assert.deepEqual(h.frees, [], `state ${state}`);
    h.cpu.setU8(STATE(SPARE_GROUP, 3), 3);
    h.run();
    assert.deepEqual(h.frees, [[HEAP, TAG]], `state ${state}`);
    assert.deepEqual(entries(h.cpu, SPARE_GROUP), EMPTY);
  }
});

test("hall rebuild: a quest's load frees the block too", () => {
  const h = rebuild({ units: [0, 1, 2, 3] });
  h.questLoad();
  assert.deepEqual(h.frees, [[HEAP, TAG]]);
  assert.deepEqual(entries(h.cpu, SPARE_GROUP), EMPTY);
  // Nothing to free after.
  h.questLoad();
  assert.equal(h.frees.length, 1);
});

test("hall rebuild: group 4 cleared by the town while the block is held is cut from it again", () => {
  const h = rebuild({ units: [0, 1, 2, 3] });
  for (let k = 0; k < SLOTS; k++) h.cpu.setU32(TABLES + 0x258 + (SPARE_GROUP * SLOTS + k) * 4, 0);
  h.run();
  assert.equal(h.allocs.length, 1);
  assert.deepEqual(h.seen[1]!.group1, given());
  // Given other buffers instead (not the block's), they are left alone and the block is still freed.
  h.cpu.setU32(TABLES + 0x258 + (SPARE_GROUP * SLOTS + 2) * 4, 0x09600000);
  const other = entries(h.cpu, SPARE_GROUP);
  h.request(0, 0);
  h.run();
  assert.deepEqual(h.frees, [[HEAP, TAG]]);
  assert.deepEqual(entries(h.cpu, SPARE_GROUP), other);
});

test("hall rebuild: a block the heap no longer holds is forgotten, and group 4 cleared", () => {
  const h = rebuild({ units: [0, 1, 2, 3] });
  h.held.delete(TAG);
  h.request(0, 0);
  h.run();
  assert.deepEqual(h.frees, []);
  assert.deepEqual(entries(h.cpu, SPARE_GROUP), EMPTY);
  // The next change takes a new block.
  h.request(0, 3);
  h.run();
  assert.equal(h.allocs.length, 2);
  // So does one whose block went mid-request.
  h.held.delete(TAG);
  h.run();
  assert.equal(h.allocs.length, 3);
  assert.deepEqual(h.seen.at(-1)!.group1, given());
});

test("hall rebuild: a build that gives groups 4 and 5 buffers uses them, and takes no memory", () => {
  const full = rebuild({ units: [0, 1, 2, 3], groups: 6 });
  assert.deepEqual(full.seen[0]!.group1, entries(hall({ units: [0, 1, 2, 3], groups: 6 }).cpu, 5));
  const five = rebuild({ units: [0, 1, 2, 3, 5], groups: 6 });
  assert.deepEqual(
    five.seen[0]!.group1,
    entries(hall({ units: [0, 1, 2, 3, 5], groups: 6 }).cpu, 4),
  );
  for (const h of [full, five]) assert.deepEqual(h.allocs, []);
  // Every group taken: the game's call.
  const six = rebuild({ units: [0, 1, 2, 3, 4, 5], groups: 6 });
  assert.deepEqual(six.allocs, []);
  assert.deepEqual(
    six.seen[0]!.group1,
    entries(hall({ units: [0, 1, 2, 3, 4, 5], groups: 6 }).cpu, 1),
  );
});

test("hall rebuild: no spare group is the game's call", () => {
  // No room in the heap.
  const full = rebuild({ units: [0, 1, 2, 3], room: false });
  assert.equal(full.allocs.length, 1);
  assert.deepEqual(full.seen[0]!.group1, entries(hall({ units: [0, 1, 2, 3] }).cpu, 1));
  assert.deepEqual(entries(full.cpu, SPARE_GROUP), EMPTY);
  // A unit in group 4.
  const five = rebuild({ units: [0, 1, 2, 3, 4] });
  assert.deepEqual(five.allocs, []);
  // No heap.
  const noHeap = rebuild({ units: [0, 1, 2, 3] }, (h) => h.cpu.setU32(HEAP_GLOBAL, 0));
  assert.deepEqual(noHeap.allocs, []);
  // A slot of group 0's that isn't in the pool.
  const notPool = rebuild({ units: [0, 1, 2, 3] }, (h) => h.cpu.setU8(TABLES + 0xa8 + 5 * 8, 0));
  assert.deepEqual(notPool.allocs, []);
  for (const h of [five, noHeap, notPool]) {
    assert.deepEqual(h.seen[0]!.group1, entries(hall({ units: [0, 1, 2, 3, 4] }).cpu, 1));
  }
});

test("hall rebuild: a block too small for group 0's slots as they are now isn't cut", () => {
  const h = rebuild({ units: [0, 1, 2, 3] });
  for (let k = 0; k < SLOTS; k++) h.cpu.setU32(TABLES + 0x258 + (SPARE_GROUP * SLOTS + k) * 4, 0);
  h.cpu.setU32(TABLES + 0xa8 + 4, PART_SIZE[0]! + 0x10);
  const group1 = entries(h.cpu, 1);
  h.run();
  assert.deepEqual(h.seen[1]!.group1, group1);
  assert.equal(h.allocs.length, 1);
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
      // The allocator and heap a full hall's spare group takes its buffers from.
      const alloc = findPoolAlloc(game.eboot, game.lobbyTask);
      assert.ok(typeof alloc !== "string", String(alloc));
      if (name === "EU") {
        assert.deepEqual(alloc, ALLOC_EXTERNS);
        assert.deepEqual(found.externs, EXTERNS);
        assert.deepEqual(
          found.calls.map((c) => c.call),
          [0x09a6c198, 0x09a78604],
        );
      }
    },
  );
}

/* --- The pool's allocator. --- */

const TEMPLATE = LOBBY + 0xa00;
const POOL_AT = LOBBY + 0x900;
const SET_POOL = 0x08866aa4;
const SET_SLOTS = 0x08866784;
/** setPool's allocation, as EU has it, 12 words in. */
const POOL_ALLOC_AT = SET_POOL + 0x30;
const ALLOC_CALL = [0x3c0209a1, 0x8c44b540, jalTo(ALLOC), 0x24050002];
/** The heap's free and find by tag, as EU has them (the free's call of the heap's free at word 18). */
const FREE_WORDS = [
  0x27bdffe0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x00809821, 0x00a09021,
  0x00008821, 0x02608021, 0x3c030084, 0x02031821, 0x8c63c030, 0x5472000b, 0x26310001, 0x3c020084,
  0x02021021, 0x8c45c034, 0x0e216710, 0x02602021, 0x3c030084, 0x2404ffff, 0x02031821, 0xac64c030,
  0x26310001, 0x2a230200, 0x1460ffef, 0x2610000c, 0x8fbf001c, 0x8fb30018, 0x8fb20014, 0x8fb10010,
  0x8fb0000c, 0x03e00008, 0x27bd0020,
];
const FIND_WORDS = [
  0x00003021, 0x00801821, 0x3c020084, 0x00621021, 0x8c42c030, 0x54450009, 0x24c60001, 0x00061040,
  0x00461021, 0x00021080, 0x00441821, 0x3c020084, 0x00621021, 0x10000005, 0x8c42c034, 0x28c20200,
  0x1440fff1, 0x2463000c, 0x00001021, 0x03e00008,
];
const HEAP_CODE: [number, number[]][] = [
  [FREE, FREE_WORDS],
  [FIND, FIND_WORDS],
];

/** A lobby_task with the pool's setup (`POOL` in extra-hunter.ts) and its slot template. */
function poolLobby(withPool = true) {
  const setup = [
    0x3c02000a,
    0x34456000,
    0x3c020006,
    jalTo(SET_POOL),
    0x3446a000,
    0x3c0208a6,
    0x8c442c5c,
    0x3c050000 | hi16(TEMPLATE),
    jalTo(SET_SLOTS),
    0x24a50000 | (TEMPLATE & 0xffff),
  ];
  // Four groups' entries: pool 1, 0x8000 bytes.
  const template = Array.from({ length: 64 }, (_, k) => (k % 2 === 0 ? 1 : 0x8000));
  return overlayWith(
    LOBBY,
    withPool
      ? [
          [POOL_AT, setup],
          [TEMPLATE, template],
        ]
      : [],
  );
}

/** An EBOOT holding `parts`, big enough for setPool and the allocator. */
const eboot = (parts: Parameters<typeof elfWith>[0]) => elfWith(parts, { size: 0xa0000 });

/** An EBOOT with setPool's allocation and the heap's free and find, `edit` written over them. */
const poolEboot = (edit: [number, number[]][] = []) =>
  eboot([[POOL_ALLOC_AT, ALLOC_CALL], ...HEAP_CODE, ...edit]);

const NO_ALLOC = "this game's resource pool allocation doesn't match";

test("hall rebuild: finds the allocator and heap the pool comes from, and the heap's free and find", () => {
  assert.deepEqual(findPoolAlloc(poolEboot(), poolLobby()), ALLOC_EXTERNS);
  // Another call of the free's is the same.
  assert.deepEqual(
    findPoolAlloc(poolEboot([[FREE + 18 * 4, [jalTo(0x08899000)]]]), poolLobby()),
    ALLOC_EXTERNS,
  );
});

test("hall rebuild: says why not when the pool's allocation doesn't match", () => {
  const find = (edit: [number, number[]][]) => findPoolAlloc(poolEboot(edit), poolLobby());
  // Not an ELF.
  assert.equal(findPoolAlloc(Buffer.alloc(0x100), poolLobby()), NO_ALLOC);
  // No pool setup in lobby_task.
  assert.match(String(findPoolAlloc(poolEboot(), poolLobby(false))), /resource pool setups match/);
  // Another tag than the pool's, another register, or not a call.
  assert.equal(find([[POOL_ALLOC_AT + 12, [0x24050003]]]), NO_ALLOC);
  assert.equal(find([[POOL_ALLOC_AT + 4, [0x8c45b540]]]), NO_ALLOC);
  assert.equal(find([[POOL_ALLOC_AT + 8, [0x08000000 | ((ALLOC >>> 2) & 0x3ffffff)]]]), NO_ALLOC);
  // Past setPool's first 16 words.
  const late = eboot([[SET_POOL + 0x40, ALLOC_CALL], ...HEAP_CODE]);
  assert.equal(findPoolAlloc(late, poolLobby()), NO_ALLOC);
  // The free or the find isn't there: another word (an immediate counts), or none.
  assert.equal(find([[FREE + 12 * 4, [0x8c63c034]]]), NO_ALLOC);
  assert.equal(find([[FIND + 4 * 4, [0x8c42c034]]]), NO_ALLOC);
  assert.equal(find([[FREE + 34 * 4, [0]]]), NO_ALLOC);
  assert.equal(find([[FIND + 19 * 4, [0]]]), NO_ALLOC);
});

test("hall rebuild: an earlier call in setPool that matches but isn't the allocator is passed over", () => {
  // A `jal` to a wrapper with the same shape, four words before the real one.
  const wrapper = 0x08890000;
  const found = findPoolAlloc(
    poolEboot([[POOL_ALLOC_AT - 16, [0x3c0209a1, 0x8c44b540, jalTo(wrapper), 0x24050002]]]),
    poolLobby(),
  );
  assert.deepEqual(found, ALLOC_EXTERNS);
});
