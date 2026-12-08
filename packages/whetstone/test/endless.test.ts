import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import type { LoadedQuest } from "../src/game/load.js";
import { GRID_BYTES } from "../src/patches/endless-grid.js";
import {
  encodeEndless,
  endlessObjects,
  QUESTS,
  textProblem,
  WAVES_BYTES,
  type EndlessQuest,
  type EndlessTables,
  type Species,
} from "../src/patches/endless.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d00000;
const SAVE = 0x09000000;
const QUEST = 0x09100000; // the quest object
const BUF = 0x09200000; // where the loader decrypted the template
const LOAD = 0x09300000; // struct rf_load
const LISTS = 0x09310000; // the boards' list pointer table
const BOARD = 0x09320000; // the boards' own lists, 0x100 apart
/** Game functions the blob may call: each a native that returns 0. */
const FN = 0x08900000;
const FUNCTIONS = [
  "rf_endless_roll",
  "rf_window",
  "rf_print",
  "rf_pouch_slot",
  "rf_endless_icons",
  "rf_endless_add_zenny",
  "rf_sound",
  "sceKernelGetSystemTimeLow",
  "sceKernelDcacheWritebackAll",
  "sceKernelIcacheInvalidateAll",
];

/** The template: a 0x400-byte quest, its large monster table at 0x300, its text room from 0x80. */
const TEMPLATE_ID = 51234;
const TEMPLATE_BYTES = 0x400;
const LARGE = 0x300;
const RECORDS = 0x280;
const WAVES_AT = 0x80;
const BOARD_IDS = [101, 102, 103];
/** Each quest's list in the pointer table. */
const LIST_INDEXES = [7, 8, 9];
const boardAt = (k: number) => BOARD + k * 0x100;

function template(): Buffer {
  const quest = Buffer.alloc(TEMPLATE_BYTES);
  quest.writeUInt32LE(LARGE, 20);
  quest.writeUInt16LE(TEMPLATE_ID, 100);
  quest.writeUInt32LE(1 << 25, 76); // a story bit, which the blob clears
  quest.writeUInt32LE(1, LARGE);
  quest.writeUInt32LE(0x2f0, LARGE + 8);
  quest.writeUInt32LE(RECORDS, LARGE + 12);
  quest.fill(0xaa, RECORDS, RECORDS + 60); // the record the waves copy
  return quest;
}

const species = (em: number, name: string): Species => ({
  em,
  level: 40,
  small: 0,
  starts: [{ stage: 3, rotation: 0, x: 1, y: 2, z: 3 }],
  sets: [
    [{ unkn1: 0x8000, unkn2: 0, itemsPtr: 0, items: [{ chance: 100, itemId: 300, amount: 1 }] }],
  ],
  name,
  model: 0,
  sound: 0,
});

function tables(quest: EndlessQuest): EndlessTables {
  const payload = template();
  return {
    quest,
    template: {
      parsed: { header: { questId: TEMPLATE_ID, largeMonPtr: LARGE } },
    } as unknown as LoadedQuest,
    payload,
    waves: WAVES_AT,
    species: [species(7, "Rathian"), species(11, "Tigrex"), species(21, "Plesioth")],
    pads: [1, 2],
    fee: quest.fee,
    reward: 9000,
    penalty: 3000,
    pay: 9000,
    supplies: [[], [], []],
  };
}

/** The quest card's look, which a disc may go without. */
const CARD_EXTERNS = [
  "rf_endless_label_site",
  "rf_endless_card_record",
  "rf_endless_border_site",
  "rf_endless_border_top",
  "rf_endless_border_bottom",
  "rf_endless_border_sprites",
  "rf_endless_border_draw",
  "rf_endless_sprite_table",
];

function harness(testMode = false, card = true, quests: readonly EndlessQuest[] = QUESTS) {
  const ts = quests.map(tables);
  // Testing puts them all on one list.
  const listOf = (k: number) => (testMode ? 0 : k);
  const data = encodeEndless(
    ts.map((t, k) => ({ t, list: { list: boardAt(listOf(k)), index: LIST_INDEXES[listOf(k)]! } })),
  );
  const externs: Record<string, number> = {
    rf_endless_lists: LISTS,
    rf_endless_default_buf: BUF,
    rf_monsters: 0x09400000,
    rf_printer: 0x09400010,
    rf_save_object: 0x09400020,
    rf_sound_object: 0x09400030,
    rf_endless_test: testMode ? 2 : 1,
    rf_endless_grid_fn: 0x08825000,
    rf_endless_prices: 0x09410000,
    rf_endless_time_site: 0x7f,
    rf_endless_label_site: 0x7e,
    rf_endless_border_site: 0x7d,
    rf_endless_border_top: 0x09440000,
    rf_endless_border_bottom: 0x09440010,
    rf_endless_border_sprites: 0x09440020,
    rf_endless_border_draw: 0x09440030,
    rf_endless_sprite_table: 0x09450000,
    rf_endless_card_record: 0x09430000,
    rf_game_task: 0x09420000,
  };
  FUNCTIONS.forEach((name, k) => (externs[name] = FN + k * 0x100));
  if (!card) for (const name of CARD_EXTERNS) delete externs[name];
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...endlessObjects()],
    BLOB,
    externs,
    Infinity,
    { rf_endless_data: data, rf_endless_grid: Buffer.alloc(GRID_BYTES) },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  FUNCTIONS.forEach((name) =>
    cpu.native.set(externs[name]!, () => (name === "sceKernelGetSystemTimeLow" ? 12345 : 0)),
  );
  LIST_INDEXES.forEach((index, k) => {
    BOARD_IDS.forEach((id, n) => cpu.setU16(boardAt(k) + n * 2, id));
    cpu.setU32(LISTS + index * 4, boardAt(k));
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  /** The quest load hook, as the game's two calls run it. */
  const load = (phase: number, id: number, result = 0) => {
    cpu.setU32(LOAD, QUEST);
    cpu.setU32(LOAD + 4, id);
    cpu.setU32(LOAD + 8, BUF);
    cpu.setU32(LOAD + 12, result);
    cpu.setU32(LOAD + 16, phase);
    cpu.call(blob.symbols.get("rf_hook3")!, [LOAD]);
    return cpu.u32(LOAD + 4);
  };
  const boardList = (index: number) => {
    const ids: number[] = [];
    for (let at = cpu.u32(LISTS + index * 4); cpu.u16(at) !== 0; at += 2) ids.push(cpu.u16(at));
    return ids;
  };
  /** Hook 8 at `site`, as the game's call reaches it: whether the blob answered, and with what. */
  const hook8 = (site: number) => {
    cpu.setU32(MENU + 24, site);
    cpu.setU32(MENU + 32, 0);
    cpu.setU32(MENU + 36, 0);
    cpu.call(blob.symbols.get("rf_hook8")!, [MENU]);
    return { handled: cpu.u32(MENU + 32) !== 0, result: cpu.u32(MENU + 36) };
  };
  const init = () => cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const symbol = (name: string) => blob.symbols.get(name)!;
  return { cpu, t: ts[1]!, load, boardList, hook8, externs, init, symbol };
}

/** A struct rf_menu: args, s0, s2, site (+24), game, handled (+32), result (+36). */
const MENU = 0x09330000;

const ACCEPT = 0;
const DEPART = 1;
const AFTER = 2;

const HR = QUESTS[1]!;

test("each endless hunt goes last on its board's list, or all first on one for testing", () => {
  const normal = harness();
  QUESTS.forEach((q, k) =>
    assert.deepEqual(normal.boardList(LIST_INDEXES[k]!), [...BOARD_IDS, q.id]),
  );
  assert.deepEqual(harness(true).boardList(LIST_INDEXES[0]!), [
    ...QUESTS.map((q) => q.id),
    ...BOARD_IDS,
  ]);
});

test("without the endless hunts, only the reward grid: no quests on the boards or loads", () => {
  const { load, boardList } = harness(false, false, []);
  for (const index of LIST_INDEXES) assert.deepEqual(boardList(index), BOARD_IDS);
  assert.equal(load(ACCEPT, HR.id), HR.id);
});

test("each endless hunt loads as itself: its ID, stars, fee and title", () => {
  const { cpu, t, load } = harness();
  for (const q of QUESTS) {
    cpu.write(BUF, t.payload);
    cpu.setU8(QUEST + 0x716, 0);
    assert.equal(load(ACCEPT, q.id), TEMPLATE_ID);
    load(AFTER, TEMPLATE_ID, 1);
    assert.equal(cpu.u16(BUF + 100), q.id);
    assert.equal(cpu.u8(BUF + 102), q.stars);
    assert.equal(cpu.u32(BUF + 80), q.fee);
    const block = cpu.u32(BUF + cpu.u32(BUF + 96));
    const title = cpu.u32(BUF + block);
    assert.equal(cpu.bytes(BUF + title, q.text.title.length).toString("utf8"), q.text.title);
  }
});

test("loading the quest loads the template and rewrites it", () => {
  const { cpu, t, load } = harness();
  cpu.write(BUF, t.payload);
  cpu.setU8(QUEST + 0x716, 0); // a new load
  cpu.setU16(QUEST + 0x714, 1); // another file in the buffer
  assert.equal(load(ACCEPT, HR.id), TEMPLATE_ID, "the loader reads the template");
  assert.equal(cpu.u16(QUEST + 0x714), 0xffff, "and doesn't take the buffer's file for it");
  load(AFTER, TEMPLATE_ID, 1);

  assert.equal(cpu.u16(BUF + 100), HR.id);
  assert.equal(cpu.u8(BUF + 102), HR.stars);
  assert.equal(cpu.u32(BUF + 76) & (1 << 25), 0, "not a story quest");
  assert.equal(cpu.u32(BUF + 80), t.fee);
  assert.equal(cpu.u32(BUF + 92), 50 * 1800, "50 minutes for the first");

  // Five waves in the template's old text, each one large monster.
  const tablesAt = cpu.u32(BUF + 20);
  assert.equal(tablesAt, WAVES_AT);
  const list = cpu.u32(BUF + tablesAt + 8);
  assert.ok(list >= TEMPLATE_BYTES, "the species list is after the template, not in the room");
  const ems = t.species.map((s) => s.em);
  const waves: number[] = [];
  for (let w = 0; w < 5; w++) {
    const table: number = BUF + tablesAt + w * 16;
    assert.deepEqual([cpu.u32(table), cpu.u32(table + 4), cpu.u32(table + 8)], [1, 0, list]);
    const record = cpu.u32(table + 12);
    assert.ok(record + 64 <= tablesAt + WAVES_BYTES, "inside the room");
    assert.equal(cpu.u8(BUF + record + 4), 1, "one monster");
    assert.equal(cpu.u16(BUF + record + 0x2c), w, "its index");
    waves.push(cpu.u16(BUF + record));
  }
  assert.equal(cpu.u32(BUF + tablesAt + 5 * 16), 0, "the tables end");
  const [first, pad0, pad1, next, again] = waves;
  assert.ok(ems.includes(first!));
  assert.deepEqual([pad0, pad1], [ems[1], ems[2]], "the largest model and sounds");
  assert.notEqual(next, first, "never the same twice running");
  assert.equal(again, first);
  // The species list is four entries, unused ones -1: the game reads all four.
  assert.deepEqual(
    [0, 4, 8, 12].map((b) => cpu.u32(BUF + list + b)),
    [first, 0xffffffff, 0xffffffff, 0xffffffff],
  );

  // Its text: every language points at one block, the title first.
  const langs = cpu.u32(BUF + 96);
  assert.ok(langs >= TEMPLATE_BYTES, "after the template");
  const block = cpu.u32(BUF + langs);
  const title = cpu.u32(BUF + block);
  assert.equal(cpu.bytes(BUF + title, HR.text.title.length).toString("utf8"), HR.text.title);
});

test("other quests load as they are", () => {
  const { cpu, t, load } = harness();
  cpu.write(BUF, t.payload);
  cpu.setU16(QUEST + 0x714, 5);
  assert.equal(load(DEPART, 4321), 4321);
  load(AFTER, 4321, 1);
  assert.equal(cpu.u16(QUEST + 0x714), 5);
  assert.equal(cpu.u16(BUF + 100), TEMPLATE_ID, "not rewritten");
});

test("without the quest card's label and rows, the quests still go on the boards and load", () => {
  const { cpu, t, load, boardList } = harness(false, false);
  QUESTS.forEach((q, k) => assert.deepEqual(boardList(LIST_INDEXES[k]!), [...BOARD_IDS, q.id]));
  cpu.write(BUF, t.payload);
  cpu.setU8(QUEST + 0x716, 0);
  assert.equal(load(ACCEPT, HR.id), TEMPLATE_ID);
  load(AFTER, TEMPLATE_ID, 1);
  assert.equal(cpu.u16(BUF + 100), HR.id);
});

test("each quest's text fits where the blob writes it; a longer one is left out", () => {
  for (const q of QUESTS) assert.equal(textProblem(q), null, q.text.title);
  const long = { ...HR, text: { ...HR.text, details: "x".repeat(1000) } };
  assert.match(String(textProblem(long)), /more than the 1024/);
  assert.match(String(textProblem({ ...HR, label: "An Endless Hunting Quest" })), /over 20/);
});

test("the quest card: the label and both rows of the hourglass, the sprite's record put back", () => {
  const { cpu, hook8, externs } = harness();
  const record = externs.rf_endless_card_record!;
  const table = externs.rf_endless_sprite_table!;
  const sprite = table + 432 * 12;
  cpu.setU16(sprite, 190);
  cpu.setU16(sprite + 2, 192);
  // The rows' layout: x 255, y 40 (bottom 240), 20x20, a step of 25.
  for (const [at, y] of [
    [externs.rf_endless_border_top!, 40],
    [externs.rf_endless_border_bottom!, 240],
  ] as const) {
    [255, y, 20, 20].forEach((v, k) => cpu.setU16(at + k * 2, v));
    cpu.setU32(at + 8, 25);
  }
  cpu.setU32(externs.rf_endless_border_sprites!, 0x08abcdef);
  const draws: number[][] = [];
  cpu.native.set(externs.rf_endless_border_draw!, (c) => {
    const sp = c.reg[29]! >>> 0;
    const r = (n: number) => c.reg[n]! >>> 0;
    draws.push([
      r(4),
      r(5),
      r(6),
      r(7),
      r(8),
      c.u32(sp),
      c.u32(sp + 4),
      c.u16(sprite),
      c.u16(sprite + 2),
    ]);
    return 0;
  });

  cpu.setU16(record + 0x18, HR.id);
  const label = hook8(externs.rf_endless_label_site!);
  assert.ok(label.handled);
  assert.equal(cpu.bytes(label.result, 13).toString("utf8"), "Endless Hunt\0");
  assert.ok(hook8(externs.rf_endless_border_site!).handled);
  assert.equal(draws.length, 16);
  draws.forEach(([hud, x, y, w, h, alpha, id, u, v], k) => {
    assert.deepEqual([hud, w, h, alpha, id], [0x08abcdef, 20, 20, 0x80, 432]);
    assert.equal(x, 255 + 25 * (k >> 1));
    assert.equal(y, k & 1 ? 240 : 40);
    assert.deepEqual([u, v], [212, 214], "drawn from the hourglass's cell");
  });
  assert.deepEqual([cpu.u16(sprite), cpu.u16(sprite + 2)], [190, 192], "432 put back");

  // Another quest's card is the game's.
  cpu.setU16(record + 0x18, 4321);
  assert.ok(!hook8(externs.rf_endless_label_site!).handled);
  assert.ok(!hook8(externs.rf_endless_border_site!).handled);
  assert.equal(draws.length, 16);
});

test("an init between accepting and departing keeps the monsters picked", () => {
  const { cpu, t, load, externs, init } = harness();
  let clock = 1;
  cpu.native.set(externs.sceKernelGetSystemTimeLow!, () => (clock += 7919));
  const first = (phase: number) => {
    cpu.write(BUF, t.payload);
    cpu.setU8(QUEST + 0x716, 0);
    load(phase, HR.id);
    load(AFTER, TEMPLATE_ID, 1);
    const tables = cpu.u32(BUF + 20);
    return [0, 3].map((w) => cpu.u16(BUF + cpu.u32(BUF + tables + w * 16 + 12)));
  };
  const accepted = first(ACCEPT);
  init();
  assert.deepEqual(first(DEPART), accepted);
});

test("rewards added after the roll fill the box, and past 32 kinds go on the bigger grid", () => {
  const { cpu, symbol } = harness();
  const BOX = SAVE + 0x390;
  const EXTRA = 0x09350000;
  const slot = (k: number) => [cpu.u16(BOX + k * 4), cpu.u16(BOX + k * 4 + 2)];
  const add = (pairs: [number, number][]) => {
    pairs.forEach(([item, amount], k) => {
      cpu.setU16(EXTRA + k * 4, item);
      cpu.setU16(EXTRA + k * 4 + 2, amount);
    });
    cpu.call(symbol("rf_endless_add_rewards"), [EXTRA, pairs.length, 2]);
  };
  const piled = () => cpu.call(symbol("rf_endless_pile"), [0x09360000]);
  for (let k = 0; k < 30; k++) {
    cpu.setU16(BOX + k * 4, 100 + k);
    cpu.setU16(BOX + k * 4 + 2, 1);
  }
  add([
    [500, 3],
    [501, 1],
  ]);
  assert.deepEqual(slot(30), [500, 3]);
  assert.equal(piled(), 0);
  add([
    [100, 2],
    [600, 1],
  ]);
  assert.equal(piled(), 33, "30 + 2 + the new kind, the repeat merged");
});
