import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadedQuest } from "../src/game/load.js";
import {
  encodeOverrun,
  overrunObjects,
  overrunRecord,
  PACK,
  QUEST,
  textBytes,
  type OverrunTables,
} from "../src/patches/overrun.js";
import { bootBlob } from "./game.js";

const BLOB = 0x09d00000;
const SAVE = 0x09000000;
const QUEST_OBJ = 0x09100000; // the quest object
const HUD = QUEST_OBJ - 0x1220;
const BUF = 0x09200000; // where the loader decrypted the template
const LOAD = 0x09300000; // struct rf_load
const LISTS = 0x09310000; // the boards' list pointer table
const BOARD = 0x09320000; // the board's own list
const MONSTERS = 0x09400000; // the global holding the monster manager
const MANAGER = 0x09410000;
const SPAWN = 0x08900000;
const GAME_LIST = 0x09500000; // the quest's load list, as the game sets it

const TEMPLATE_ID = 2006;
const TEMPLATE_BYTES = 0x800;
const TEXT_AT = 0x80;
const RECORD = 0x600; // the template's Velocidrome record
const BOARD_IDS = [101, 102, 103];
const LIST_INDEX = 13;

function template(): Buffer {
  const quest = Buffer.alloc(TEMPLATE_BYTES);
  quest.writeUInt16LE(TEMPLATE_ID, 100);
  quest.writeUInt32LE(1 << 25, 76); // a story bit, which the blob clears
  quest.writeUInt32LE(1, 0x6c); // hunt
  quest.writeUInt16LE(27, 0x70);
  quest.writeUInt16LE(2, 0x72);
  quest.writeUInt16LE(27, RECORD);
  quest.writeUInt16LE(27, RECORD + 60); // its second, after the first
  quest.writeUInt16LE(0xffff, RECORD + 120);
  quest.writeFloatLE(1000, RECORD + 0x20);
  quest.writeFloatLE(50, RECORD + 0x24);
  quest.writeFloatLE(2000, RECORD + 0x28);
  return quest;
}

function tables(): OverrunTables {
  const payload = template();
  return {
    template: { parsed: { header: { questId: TEMPLATE_ID } } } as unknown as LoadedQuest,
    payload,
    textAt: TEXT_AT,
    cut: RECORD + 60,
  };
}

const FIRST_UNIT = 0x09600000;
const U_ROW = 0x4bc;
const U_HP = 0x2e4;
const U_MAX_HP = 0x41e;
const Q_GOAL_LEFT = 0x72e;
const Q_GOAL_SET = 0x73e;

function harness(testMode = false) {
  const t = tables();
  const data = encodeOverrun(t, { list: BOARD, index: LIST_INDEX });
  const externs: Record<string, number> = {
    rf_overrun_lists: LISTS,
    rf_overrun_default_buf: BUF,
    rf_overrun_spawn: SPAWN,
    rf_monsters: MONSTERS,
    rf_overrun_test: testMode ? 2 : 1,
  };
  const g = bootBlob({
    objects: overrunObjects(),
    base: BLOB,
    externs,
    data: { rf_overrun_data: data },
  });
  const { cpu } = g;
  BOARD_IDS.forEach((id, n) => cpu.setU16(BOARD + n * 2, id));
  cpu.setU32(LISTS + LIST_INDEX * 4, BOARD);
  cpu.setU32(MONSTERS, MANAGER);
  // The game's spawn: puts a unit in the next free slot and notes the record,
  // on another row and with more health than the first; none while `full`.
  const spawned: number[] = [];
  const slots = { full: false };
  cpu.native.set(SPAWN, (c) => {
    if (slots.full) return 0;
    const record = c.reg[5]! >>> 0;
    spawned.push(record);
    const slot = 1 + spawned.length;
    const unit = FIRST_UNIT + slot * 0x800;
    c.setU32(MANAGER + 0x1220 + slot * 4, unit);
    c.setU8(unit + U_ROW, 12);
    c.setU16(unit + U_HP, 920);
    c.setU16(unit + U_MAX_HP, 920);
    c.setU16(record + 0x32, 920);
    c.setU8(record + 0x34, slot);
    return unit;
  });
  g.init(0, SAVE);

  const load = (phase: number, id: number, result = 0) => {
    cpu.setU32(LOAD, QUEST_OBJ);
    cpu.setU32(LOAD + 4, id);
    cpu.setU32(LOAD + 8, BUF);
    cpu.setU32(LOAD + 12, result);
    cpu.setU32(LOAD + 16, phase);
    g.hook(3, LOAD);
    return cpu.u32(LOAD + 4);
  };
  const boardList = () => {
    const ids: number[] = [];
    for (let at = cpu.u32(LISTS + LIST_INDEX * 4); cpu.u16(at) !== 0; at += 2)
      ids.push(cpu.u16(at));
    return ids;
  };
  const frame = () => g.hook(0, HUD);
  /** Accepts and departs on the quest, as the game loads it. */
  const depart = () => {
    for (const phase of [ACCEPT, DEPART]) {
      cpu.write(BUF, t.payload);
      cpu.setU8(QUEST_OBJ + 0x716, 0);
      load(phase, QUEST.id);
      load(AFTER, TEMPLATE_ID, 1);
    }
    // The quest under way: the file, track 0's record and the game's load list.
    cpu.setU8(QUEST_OBJ, 0);
    cpu.setU32(QUEST_OBJ + 0x50, BUF);
    cpu.setU32(QUEST_OBJ + 0x768, BUF + RECORD);
    cpu.setU8(BUF + RECORD + 0x34, 0xff);
    cpu.setU32(GAME_LIST, 1);
    cpu.setU32(GAME_LIST + 8, 0x500);
    cpu.setU32(GAME_LIST + 12, RECORD);
    cpu.setU32(QUEST_OBJ + 0x71c, GAME_LIST);
    cpu.setU16(QUEST_OBJ + Q_GOAL_LEFT, PACK);
    cpu.setU16(QUEST_OBJ + Q_GOAL_SET, PACK);
  };
  /** The template's Velocidrome comes out, in slot 0, hurt a little. */
  const firstOut = () => {
    cpu.setU8(BUF + RECORD + 0x34, 0);
    cpu.setU32(MANAGER + 0x1220, FIRST_UNIT);
    cpu.setU8(FIRST_UNIT + U_ROW, 10);
    cpu.setU16(FIRST_UNIT + U_HP, 800);
    cpu.setU16(FIRST_UNIT + U_MAX_HP, 839);
  };
  return { cpu, t, load, boardList, frame, depart, firstOut, spawned, slots };
}

const ACCEPT = 0;
const DEPART = 1;
const AFTER = 2;

// 2006's text room on the EU disc: its strings, from 128 to 1780.
const TEMPLATE_TEXT_ROOM = 1780 - 128;

test("the quest's text fits in the template's", () => {
  assert.ok(textBytes(QUEST.text) <= TEMPLATE_TEXT_ROOM, `${textBytes(QUEST.text)} bytes`);
  for (const line of Object.values(QUEST.text).flatMap((s) => s.split("\n"))) {
    assert.ok(line.length <= 28, line);
  }
});

test("Overrun goes last on its board's list, or first for testing", () => {
  assert.deepEqual(harness().boardList(), [...BOARD_IDS, QUEST.id]);
  assert.deepEqual(harness(true).boardList(), [QUEST.id, ...BOARD_IDS]);
});

test("loading Overrun loads the template and rewrites it", () => {
  const { cpu, t, load } = harness();
  cpu.write(BUF, t.payload);
  cpu.setU8(QUEST_OBJ + 0x716, 0);
  cpu.setU16(QUEST_OBJ + 0x714, 1);
  assert.equal(load(ACCEPT, QUEST.id), TEMPLATE_ID, "the loader reads the template");
  assert.equal(cpu.u16(QUEST_OBJ + 0x714), 0xffff, "and doesn't take the buffer's file for it");
  load(AFTER, TEMPLATE_ID, 1);
  assert.equal(cpu.u16(BUF + 100), QUEST.id);
  assert.equal(cpu.u8(BUF + 102), QUEST.stars);
  assert.equal(cpu.u32(BUF + 76) & (1 << 25), 0, "not a story quest");
  assert.deepEqual(
    [80, 84, 88].map((o) => cpu.u32(BUF + o)),
    [QUEST.fee, QUEST.reward, QUEST.penalty],
  );
  assert.equal(cpu.u16(BUF + 0x72), PACK, "the goal: the whole pack");
  assert.equal(cpu.u16(BUF + RECORD), 27, "the template's first Velocidrome");
  assert.equal(cpu.u16(BUF + RECORD + 60), 0xffff, "and no second after it");
  const block = cpu.u32(BUF + cpu.u32(BUF + 96));
  assert.ok(block >= TEXT_AT, "the text in the template's own");
  assert.equal(cpu.string(BUF + cpu.u32(BUF + block)), QUEST.text.title);

  // Another quest leaves the file alone.
  cpu.write(BUF, t.payload);
  cpu.setU8(QUEST_OBJ + 0x716, 0);
  assert.equal(load(ACCEPT, 2001), 2001);
  load(AFTER, 2001, 1);
  assert.equal(cpu.u16(BUF + 100), TEMPLATE_ID);
  assert.equal(cpu.u16(BUF + RECORD + 60), 27);
});

test("once the first is out, the rest of the pack comes, one a frame", () => {
  const { cpu, frame, depart, firstOut, spawned } = harness();
  depart();
  frame();
  assert.equal(spawned.length, 0, "not before the first is out");
  firstOut();
  // Paused (the game's pause, or photo mode's), none comes into the frozen field.
  cpu.setU8(SAVE + 0x6af1a, 2);
  for (let k = 0; k < PACK + 2; k++) frame();
  assert.equal(spawned.length, 0, "none while paused");
  cpu.setU8(SAVE + 0x6af1a, 0);
  for (let k = 0; k < PACK + 2; k++) frame();
  assert.equal(spawned.length, PACK - 1);

  const list = cpu.u32(QUEST_OBJ + 0x71c);
  assert.notEqual(list, GAME_LIST, "the load list is a copy");
  assert.deepEqual(
    [0, 4, 8, 12].map((b) => cpu.u32(list + b)),
    [1, 0, 0x500, RECORD],
  );
  assert.deepEqual(
    [16, 20, 24].map((b) => cpu.u32(list + b)),
    [1, 0, 0x500],
  );
  assert.equal(cpu.u32(list + 28), (spawned[0]! - BUF) >>> 0, "with the pack's records");
  assert.equal(cpu.u32(list + 40), 0, "and ends");

  spawned.forEach((record, k) => {
    assert.equal(record, spawned[0]! + k * 60, "records side by side");
    assert.equal(cpu.u16(record), 27);
    assert.equal(cpu.u16(record + 0x2c), 0x40 + k, "an index of its own");
    assert.equal(cpu.u16(record + 0x2e), 2, "to come");
    const dx = cpu.bytes(record + 0x20, 4).readFloatLE() - 1000;
    const dz = cpu.bytes(record + 0x28, 4).readFloatLE() - 2000;
    assert.ok(Math.abs(Math.hypot(dx, dz) - 700) < 1, "on the ring");
  });
  assert.equal(cpu.u16(spawned[0]! + 7 * 60), 0xffff, "the records end");

  spawned.forEach((record, k) => {
    const unit = FIRST_UNIT + (2 + k) * 0x800;
    assert.equal(cpu.u8(unit + U_ROW), 10, "the first one's row");
    assert.deepEqual(
      [U_HP, U_MAX_HP].map((o) => cpu.u16(unit + o)),
      [839, 839],
      "and its full health",
    );
    assert.equal(cpu.u16(record + 0x32), 839);
  });
  assert.equal(cpu.u16(QUEST_OBJ + Q_GOAL_LEFT), PACK, "the goal as it was");

  // The game sets another list: it gets the pack's entry too.
  cpu.setU32(QUEST_OBJ + 0x71c, GAME_LIST);
  frame();
  assert.equal(cpu.u32(QUEST_OBJ + 0x71c), list);
  assert.equal(spawned.length, PACK - 1, "and no more come");
});

test("the board record has the quest's ID, money and goal", () => {
  const record = overrunRecord(tables());
  assert.equal(record.header.readUInt16LE(0x18), QUEST.id);
  assert.equal(record.header.readUInt32LE(80 - 0x4c), QUEST.fee);
  assert.equal(record.header.readUInt16LE(0x72 - 0x4c), PACK);
  assert.equal(record.strings[0], QUEST.text.title);
});

test("the pack that finds no slot is taken off the goal", () => {
  const { cpu, frame, depart, firstOut, spawned, slots } = harness();
  depart();
  firstOut();
  for (let k = 0; k < 3; k++) frame();
  assert.equal(spawned.length, 3);
  slots.full = true;
  cpu.setU16(QUEST_OBJ + Q_GOAL_LEFT, PACK - 1); // one slain already
  for (let k = 0; k < 590; k++) frame();
  assert.equal(cpu.u16(QUEST_OBJ + Q_GOAL_LEFT), PACK - 1, "still trying");
  // Paused, the tries wait.
  cpu.setU8(SAVE + 0x6af1a, 1);
  for (let k = 0; k < 100; k++) frame();
  assert.equal(cpu.u16(QUEST_OBJ + Q_GOAL_LEFT), PACK - 1, "no tries while paused");
  cpu.setU8(SAVE + 0x6af1a, 0);
  for (let k = 0; k < 20; k++) frame(); // 600 tries in all
  assert.deepEqual(
    [Q_GOAL_LEFT, Q_GOAL_SET].map((o) => cpu.u16(QUEST_OBJ + o)),
    [3, 4],
    "the four that came, one of them slain",
  );
  slots.full = false;
  for (let k = 0; k < 10; k++) frame();
  assert.equal(spawned.length, 3, "and no more come");
});

test("a load list too long to copy is left whole", () => {
  const { cpu, frame, depart, firstOut } = harness();
  depart();
  for (let n = 0; n < 40; n++) {
    cpu.setU32(GAME_LIST + n * 16, 1);
    cpu.setU32(GAME_LIST + n * 16 + 8, 0x500);
    cpu.setU32(GAME_LIST + n * 16 + 12, RECORD);
  }
  cpu.setU32(GAME_LIST + 40 * 16 + 8, 0);
  firstOut();
  for (let k = 0; k < PACK + 2; k++) frame();
  assert.equal(cpu.u32(QUEST_OBJ + 0x71c), GAME_LIST);
});
