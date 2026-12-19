import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { SWARM_OBJECTS } from "../src/blob/swarm-object.js";
import { appendSwarm, QUEST_MAX, SWARM_MAGIC, SWARM_MAX } from "../src/event-quest.js";
import { swarmPlaces } from "../src/quest-compose.js";
import { bootBlob } from "./game.js";

const BLOB = 0x09d00000;
const SAVE = 0x09000000;
const QUEST_OBJ = 0x09100000;
const HUD = QUEST_OBJ - 0x1220;
const BUF = 0x09200000; // the quest file
const LOAD = 0x09300000; // struct rf_load
const MONSTERS = 0x09400000;
const MANAGER = 0x09410000;
const SPAWN = 0x08900000;
const GAME_LIST = 0x09500000;
const HOLDER = 0x09510000; // the global the heap hangs off
const HEAP_BASE = 0x09520000;
const HEAP_OFF = 0x80000;
const BLOCK = 0x09700000; // the heap's one free block
const FIRST_UNIT = 0x09800000;

const ID = 60202;
const RECORD = 0x100; // track 0's first record, in the file
const REQUEST = 0x400; // where the request is appended
const U_ROW = 0x4bc;
const U_HP = 0x2e4;
const U_MAX_HP = 0x41e;
const Q_GOAL_LEFT = 0x72e;
const Q_GOAL_SET = 0x73e;
const PAUSE = SAVE + 0x6af1a;

const ACCEPT = 0;
const DEPART = 1;
const AFTER = 2;

/** A quest file of `ID` with the request after its first `REQUEST` bytes. */
function questFile(extras: number, base = 2, id = ID) {
  const file = Buffer.alloc(REQUEST);
  file.writeUInt32LE(0x4c, 0);
  file.writeUInt16LE(id, 100);
  file.writeUInt16LE(75, RECORD); // a Tigrex
  file.writeFloatLE(1000, RECORD + 0x20);
  file.writeFloatLE(2000, RECORD + 0x28);
  const places = Array.from({ length: extras }, (_, k): [number, number] => [k * 10, k * 100]);
  return appendSwarm(file, { extras, base, places });
}

/** What one Tigrex takes from the heap. */
const COST = 0x7a00;

function harness(file = questFile(4)) {
  const g = bootBlob({
    objects: decodeObjects(SWARM_OBJECTS),
    base: BLOB,
    externs: {
      rf_swarm_spawn: SPAWN,
      rf_swarm_heap_holder: HOLDER,
      rf_swarm_heap_off: HEAP_OFF,
      rf_swarm_default_buf: BUF,
      rf_monsters: MONSTERS,
    },
  });
  const { cpu } = g;
  cpu.setU32(MONSTERS, MANAGER);
  cpu.setU32(HOLDER, HEAP_BASE);
  cpu.setU32(HEAP_BASE + HEAP_OFF + 0x10, BLOCK);
  cpu.setU32(BLOCK + 8, 0);
  /** The heap's room, in bytes. */
  const room = (bytes?: number) => {
    if (bytes !== undefined) cpu.setU32(BLOCK + 0x14, bytes >> 4);
    return cpu.u32(BLOCK + 0x14) << 4;
  };
  room(0x40000);
  const slotOf = (s: number) => cpu.u32(MANAGER + 0x1220 + s * 4);
  const put = (s: number, unit: number) => cpu.setU32(MANAGER + 0x1220 + s * 4, unit);
  // The game's spawn: the first free slot past the first two, its room off
  // the heap; nothing while `full`; `skip` leaves the next slot out.
  const spawned: number[] = [];
  const game = { full: false, skip: false };
  cpu.native.set(SPAWN, (c) => {
    if (game.full) return 0;
    const record = c.reg[5]! >>> 0;
    let slot = 2;
    while (slotOf(slot)) slot++;
    if (game.skip) slot++;
    spawned.push(record);
    const unit = FIRST_UNIT + slot * 0x800;
    put(slot, unit);
    c.setU8(unit + U_ROW, 12);
    c.setU16(unit + U_HP, 920);
    c.setU16(unit + U_MAX_HP, 920);
    c.setU8(record + 0x34, slot);
    room(room() - COST);
    return unit;
  });
  g.init(0, SAVE);

  const load = (phase: number, result = 0, buf = BUF) => {
    cpu.setU32(LOAD, QUEST_OBJ);
    cpu.setU32(LOAD + 4, ID);
    cpu.setU32(LOAD + 8, buf);
    cpu.setU32(LOAD + 12, result);
    cpu.setU32(LOAD + 16, phase);
    g.hook(3, LOAD);
  };
  const frame = () => g.hook(0, HUD);
  const on = () => cpu.call(g.symbol("rf_swarm_on"), []) !== 0;
  /** Accepts and departs on the quest, then the quest is under way with its goal. */
  const depart = (goal = 2) => {
    cpu.write(BUF, file);
    for (const phase of [ACCEPT, DEPART]) {
      cpu.setU8(QUEST_OBJ + 0x716, 0);
      load(phase);
      load(AFTER, 1);
    }
    cpu.setU8(QUEST_OBJ, 0);
    cpu.setU32(QUEST_OBJ + 0x50, BUF);
    cpu.setU32(QUEST_OBJ + 0x768, BUF + RECORD);
    cpu.setU8(BUF + RECORD + 0x34, 0xff);
    cpu.setU32(GAME_LIST, 1);
    cpu.setU32(GAME_LIST + 8, 0x300);
    cpu.setU32(GAME_LIST + 12, RECORD);
    cpu.setU32(QUEST_OBJ + 0x71c, GAME_LIST);
    cpu.setU16(QUEST_OBJ + Q_GOAL_LEFT, goal);
    cpu.setU16(QUEST_OBJ + Q_GOAL_SET, goal);
  };
  /** The quest's own two come out: slot 0 hurt a little, slot 1. */
  const ownOut = (count = 2) => {
    cpu.setU8(BUF + RECORD + 0x34, 0);
    put(0, FIRST_UNIT);
    cpu.setU8(FIRST_UNIT + U_ROW, 9);
    cpu.setU16(FIRST_UNIT + U_HP, 1700);
    cpu.setU16(FIRST_UNIT + U_MAX_HP, 1800);
    if (count > 1) put(1, FIRST_UNIT + 0x800);
  };
  const goal = () => [Q_GOAL_LEFT, Q_GOAL_SET].map((o) => cpu.u16(QUEST_OBJ + o));
  return { cpu, g, load, frame, on, depart, ownOut, spawned, game, room, slotOf, put, goal };
}

test("the request: magic, ID, counts, check, then each place", () => {
  const file = questFile(3, 2);
  assert.equal(file.length, REQUEST + 12 + 3 * 8);
  assert.equal(file.readUInt32LE(REQUEST), SWARM_MAGIC);
  assert.equal(file.readUInt16LE(REQUEST + 4), ID);
  assert.deepEqual([file[REQUEST + 6], file[REQUEST + 7]], [3, 2]);
  assert.equal(
    file.readUInt32LE(REQUEST + 8),
    ~(SWARM_MAGIC ^ file.readUInt32LE(REQUEST + 4)) >>> 0,
  );
  assert.deepEqual([file.readFloatLE(REQUEST + 28), file.readFloatLE(REQUEST + 32)], [20, 200]);
});

test("the request refuses what the blob can't take", () => {
  const file = Buffer.alloc(0x80);
  const places = (n: number) => Array.from({ length: n }, (): [number, number] => [0, 0]);
  assert.throws(() => appendSwarm(file, { extras: 0, base: 2, places: [] }), /swarm/);
  assert.throws(
    () => appendSwarm(file, { extras: SWARM_MAX + 1, base: 2, places: places(SWARM_MAX + 1) }),
    /swarm/,
  );
  assert.throws(() => appendSwarm(file, { extras: 2, base: 0, places: places(2) }), /base/);
  assert.throws(() => appendSwarm(file, { extras: 2, base: 3, places: places(2) }), /base/);
  assert.throws(() => appendSwarm(file, { extras: 2, base: 2, places: places(1) }), /places/);
  assert.throws(
    () => appendSwarm(Buffer.alloc(QUEST_MAX - 16), { extras: 2, base: 2, places: places(2) }),
    /slot holds/,
  );
  assert.equal(
    appendSwarm(Buffer.alloc(0x81), { extras: 1, base: 1, places: places(1) }).length,
    0x84 + 20,
  );
});

test("the places: rings round the middle of the area's start points, the inner one first", () => {
  const points = [
    { x: 0, z: 0 },
    { x: 4000, z: 3000 },
  ];
  const places = swarmPlaces(points, SWARM_MAX);
  assert.equal(places.length, SWARM_MAX);
  const dist = ([x, z]: [number, number]) => Math.hypot(x - 2000, z - 1500);
  places.slice(0, 6).forEach((p) => assert.ok(Math.abs(dist(p) - 600) < 1, "inner: 0.4 of 1500"));
  places.slice(6).forEach((p) => assert.ok(Math.abs(dist(p) - 1200) < 1, "outer: 0.8 of 1500"));
  assert.equal(swarmPlaces(points, 4).length, 4);
  // One point: rings of the least width round it.
  const one = swarmPlaces([{ x: 100, z: 100 }], 1);
  assert.deepEqual(one, [[100 + 320, 100]]);
  assert.throws(() => swarmPlaces([], 1), /no start points/);
});

test("once the quest's own are out, the swarm comes, one a frame, in the slots after them", () => {
  const { cpu, frame, depart, ownOut, spawned, on, slotOf, goal } = harness();
  assert.equal(on(), false);
  depart();
  assert.equal(on(), true, "the quest asks for a swarm");
  frame();
  assert.equal(spawned.length, 0, "not before the quest's own are out");
  ownOut(1);
  frame();
  assert.equal(spawned.length, 0, "nor with one of its two");
  ownOut();
  cpu.setU8(PAUSE, 1);
  for (let k = 0; k < 6; k++) frame();
  assert.equal(spawned.length, 0, "none while paused");
  cpu.setU8(PAUSE, 0);
  for (let k = 0; k < 6; k++) frame();
  assert.equal(spawned.length, 4);
  assert.deepEqual(
    [2, 3, 4, 5].map((s) => slotOf(s)),
    [2, 3, 4, 5].map((s) => FIRST_UNIT + s * 0x800),
  );
  spawned.forEach((record, k) => {
    assert.equal(cpu.u16(record), 75);
    assert.equal(cpu.u16(record + 0x2c), 0x40 + k, "an index of its own");
    assert.equal(cpu.u16(record + 0x2e), 2, "to come");
    assert.deepEqual(
      [cpu.bytes(record + 0x20, 4).readFloatLE(), cpu.bytes(record + 0x28, 4).readFloatLE()],
      [k * 10, k * 100],
      "where the request puts it",
    );
    const unit = FIRST_UNIT + (2 + k) * 0x800;
    assert.equal(cpu.u8(unit + U_ROW), 9, "the first one's row");
    assert.deepEqual(
      [U_HP, U_MAX_HP].map((o) => cpu.u16(unit + o)),
      [1800, 1800],
      "and its full health",
    );
  });
  assert.equal(cpu.u16(spawned[0]! + 4 * 60), 0xffff, "the records end");
  const list = cpu.u32(QUEST_OBJ + 0x71c);
  assert.notEqual(list, GAME_LIST, "the load list is a copy");
  assert.deepEqual(
    [16, 20, 24, 28].map((b) => cpu.u32(list + b)),
    [1, 0, 0x300, (spawned[0]! - BUF) >>> 0],
    "with the swarm's records",
  );
  assert.deepEqual(goal(), [6, 6], "the quest's own two, and one for each extra");
  // The game sets another list: it gets the swarm's entry again.
  cpu.setU32(QUEST_OBJ + 0x71c, GAME_LIST);
  frame();
  assert.equal(cpu.u32(QUEST_OBJ + 0x71c), list);
  assert.equal(spawned.length, 4, "and no more come");
});

test("a quest without a good request has no swarm", () => {
  const plain = Buffer.alloc(0x200);
  plain.writeUInt16LE(ID, 100);
  const bad = questFile(4);
  bad.writeUInt32LE(0, REQUEST + 8); // its check
  const other = questFile(4, 2, ID + 1);
  other.writeUInt16LE(ID, 100); // a request left by another quest
  const big = questFile(4);
  big[REQUEST + 6] = SWARM_MAX + 1;
  big.writeUInt32LE(~(SWARM_MAGIC ^ big.readUInt32LE(REQUEST + 4)) >>> 0, REQUEST + 8);
  const noBase = questFile(4);
  noBase[REQUEST + 7] = 0;
  noBase.writeUInt32LE(~(SWARM_MAGIC ^ noBase.readUInt32LE(REQUEST + 4)) >>> 0, REQUEST + 8);
  for (const file of [plain, bad, other, big, noBase]) {
    const { frame, depart, ownOut, spawned, on } = harness(file);
    depart();
    assert.equal(on(), false);
    ownOut();
    for (let k = 0; k < 6; k++) frame();
    assert.equal(spawned.length, 0);
  }
});

test("a failed load, or one with no buffer of its own, is read as the game does", () => {
  const { cpu, load, on } = harness();
  cpu.write(BUF, questFile(4));
  cpu.setU8(QUEST_OBJ + 0x716, 0);
  load(DEPART);
  load(AFTER, 0);
  assert.equal(on(), false, "not a load that failed");
  load(AFTER, 1, 0);
  assert.equal(on(), true, "buffer 0 is the default one");
  // The next load starts: the swarm is forgotten until it's read.
  cpu.setU8(QUEST_OBJ + 0x716, 0);
  load(ACCEPT);
  assert.equal(on(), false);
  // Mid-load (its step past 0) changes nothing.
  load(AFTER, 1);
  cpu.setU8(QUEST_OBJ + 0x716, 3);
  load(DEPART);
  assert.equal(on(), true);
});

test("nothing comes on another quest object, a quest that's over, or before track 0 has a record", () => {
  const { cpu, g, frame, depart, ownOut, spawned } = harness();
  depart();
  ownOut();
  g.hook(0, HUD + 0x10);
  cpu.setU8(QUEST_OBJ, 1);
  frame();
  cpu.setU8(QUEST_OBJ, 0);
  cpu.setU32(QUEST_OBJ + 0x768, 0);
  frame();
  assert.equal(spawned.length, 0);
  cpu.setU32(QUEST_OBJ + 0x768, BUF + RECORD);
  frame();
  assert.equal(spawned.length, 1);
});

test("a slot taken by anything else first stops the swarm before it starts", () => {
  const { frame, depart, ownOut, spawned, put, goal } = harness();
  depart();
  ownOut();
  put(7, 0x09f00000); // a small monster, say
  for (let k = 0; k < 1801; k++) frame();
  assert.equal(spawned.length, 0, "the games could no longer agree on slots");
  assert.deepEqual(goal(), [2, 2], "the goal is the quest's own");
});

test("the room: the next comes only while the heap holds what the last took and a reserve", () => {
  const { frame, depart, ownOut, spawned, room, goal } = harness(questFile(8));
  depart();
  ownOut();
  // The first needs 96 KB and the reserve (24 KB).
  room(0x18000 + 0x6000 - 0x10);
  frame();
  assert.equal(spawned.length, 0, "not quite room for the first");
  assert.deepEqual(goal(), [2, 2], "so none come");

  const h = harness(questFile(8));
  h.depart();
  h.ownOut();
  h.room(0x18000 + 0x6000 + 2 * COST);
  for (let k = 0; k < 12; k++) h.frame();
  // The first needs 96 KB and the reserve; the rest a Tigrex and the
  // reserve: room for five in all.
  assert.equal(h.spawned.length, 5);
  assert.ok(h.room() < COST + 0x6000);
  assert.deepEqual(h.goal(), [7, 7], "the two and the five that fit");
  assert.equal(spawned.length, 0);
});

test("a spawn with no slot is tried again; past the wait the rest are given up", () => {
  const { frame, depart, ownOut, spawned, game, goal } = harness();
  depart();
  ownOut();
  frame();
  assert.equal(spawned.length, 1);
  game.full = true;
  for (let k = 0; k < 1700; k++) frame();
  assert.deepEqual(goal(), [3, 3], "one out, still trying");
  game.full = false;
  frame();
  assert.equal(spawned.length, 2, "it came once a slot did");
  game.full = true;
  for (let k = 0; k < 200; k++) frame();
  assert.deepEqual(goal(), [4, 4], "the two that came, and no more");
  game.full = false;
  for (let k = 0; k < 10; k++) frame();
  assert.equal(spawned.length, 2, "and no more come");
});

test("one that comes out in another slot stops the rest", () => {
  const { frame, depart, ownOut, spawned, game, goal, slotOf } = harness();
  depart();
  ownOut();
  frame();
  game.skip = true;
  frame();
  assert.equal(spawned.length, 2);
  assert.equal(slotOf(4), FIRST_UNIT + 4 * 0x800, "slot 4, not 3");
  for (let k = 0; k < 5; k++) frame();
  assert.equal(spawned.length, 2);
  assert.deepEqual(goal(), [4, 4]);
});

test("an extra out after one of the quest's own is slain still adds one to what's left", () => {
  const { frame, depart, ownOut, goal, cpu } = harness();
  depart();
  ownOut();
  cpu.setU16(QUEST_OBJ + Q_GOAL_LEFT, 1);
  for (let k = 0; k < 6; k++) frame();
  assert.deepEqual(goal(), [5, 6]);
});
