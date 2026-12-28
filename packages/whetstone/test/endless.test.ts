import assert from "node:assert/strict";
import { test } from "node:test";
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
import { bootBlob } from "./game.js";
import type { Cpu } from "./mips-cpu.js";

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

/** The global holding the network state, that state, and the seed an online quest departs with. */
const NET = 0x09400040;
const NET_STATE = 0x08a80000;
const NET_SEED = 0x09400050;
const ONLINE = NET_STATE + 0xf7a57c;

/** The pouch: the game's `rf_pouch_slot`, and pouch-slots.c's live pouch past its 24 slots. */
const POUCH_AT = 0x09460000;
const LIVE_AT = 0x09470000;
const POUCH_FN = FN + 0x1000;
const LIVE_FN = FN + 0x1010;
const SIZE_FN = FN + 0x1020;
const ITEM_BOX = SAVE + 0x3428;

/**
 * The pouch the endless hunts' snapshot sees: the game's 24 slots as `rf_pouch_slot` answers,
 * and, where pouch-slots.c is linked, the live pouch that holds slots 24 on.
 */
interface PouchHarness {
  at: number;
  game: [number, number][];
  /** `at` 0: linked but not loaded, so `rf_pouch_live` answers 0. */
  live?: { at: number; size: number; slots: [number, number][] };
}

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

function harness(
  testMode = false,
  card = true,
  quests: readonly EndlessQuest[] = QUESTS,
  pouch: PouchHarness | null = null,
) {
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
    rf_endless_net: NET,
    rf_endless_net_online: 0xf7a57c,
    rf_endless_net_seed: NET_SEED,
    rf_endless_prices: 0x09410000,
    rf_endless_time_site: 0x7f,
    rf_endless_label_site: 0x7e,
    rf_endless_border_site: 0x7d,
    rf_endless_info_name_site: 0x7c,
    rf_endless_info_count_site: 0x7b,
    rf_endless_info_total_site: 0x7a,
    rf_endless_info_left_site: 0x79,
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
  if (pouch) {
    externs.rf_pouch_slot = POUCH_FN;
    if (pouch.live) {
      externs.rf_pouch_live = LIVE_FN;
      externs.rf_pouch_size = SIZE_FN;
    }
  }
  const { cpu, blob } = bootBlob({
    objects: endlessObjects(),
    base: BLOB,
    externs,
    strict: false, // the quest screens read game memory the test leaves unset
    data: { rf_endless_data: data, rf_endless_grid: Buffer.alloc(GRID_BYTES) },
  });
  FUNCTIONS.forEach((name) =>
    cpu.native.set(externs[name]!, () => (name === "sceKernelGetSystemTimeLow" ? 12345 : 0)),
  );
  if (pouch) {
    cpu.native.set(POUCH_FN, () => pouch.at);
    pouch.game.forEach(([item, amount], k) => {
      cpu.setU16(pouch.at + k * 4, item);
      cpu.setU16(pouch.at + k * 4 + 2, amount);
    });
    if (pouch.live) {
      const { at, size, slots } = pouch.live;
      cpu.native.set(LIVE_FN, () => at);
      cpu.native.set(SIZE_FN, () => size);
      if (at) {
        slots.forEach(([item, amount], k) => {
          cpu.setU16(at + k * 4, item);
          cpu.setU16(at + k * 4 + 2, amount);
        });
      }
    }
  }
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

/** An endless run under way: the quest's frames, its track and its one large monster. */
function run(pouch: PouchHarness | null = null, before?: (cpu: Cpu, time: number) => void) {
  const h = harness(false, true, QUESTS, pouch);
  const { cpu, t, load, symbol } = h;
  before?.(cpu, h.externs.sceKernelGetSystemTimeLow!);
  const HUD = QUEST - 0x1220;
  const TRACK = QUEST + 0x768;
  const RECS = [0x09370000, 0x09370100];
  const MONSTERS = 0x09380000;
  const UNIT = 0x09390000;
  cpu.write(BUF, t.payload);
  cpu.setU8(QUEST + 0x716, 0);
  load(DEPART, HR.id);
  load(AFTER, TEMPLATE_ID, 1);
  RECS.forEach((r, k) => cpu.setU32(TRACK + k * 4, r));
  cpu.setU32(QUEST + 0x4c, BUF); // the loaded file
  const frame = () => cpu.call(symbol("rf_hook0"), [HUD]);
  frame(); // the run is set up
  const zenny = () => cpu.u32(QUEST + 0x14);
  /** The START menu's row: 0 for the game's own Abandon Quest, else its label. */
  const row = () => {
    const r = cpu.call(symbol("rf_quest_row"), []);
    if (!r) return null;
    let label = "";
    for (let at = cpu.u32(r); cpu.u8(at); at++) label += String.fromCharCode(cpu.u8(at));
    return label;
  };
  const choose = () => cpu.call(cpu.u32(cpu.call(symbol("rf_quest_row"), []) + 16), [QUEST]);
  const cleared = () => cpu.u32(QUEST + 0x728) === 0x12;
  /** The monster under way dies, and (`next`) the next comes after the break. */
  const kill = (next = true) => {
    cpu.setU16(cpu.u32(TRACK) + 0x2e, 1);
    frame();
    if (!next) return;
    cpu.setU8(TRACK + 0x1f, 1);
    for (let f = 0; f < 120 * 30; f++) frame();
    cpu.setU32(0x09400000, MONSTERS);
    cpu.setU32(MONSTERS + 0x1220, UNIT);
    frame();
    cpu.setU32(MONSTERS + 0x1220, 0);
  };
  const faint = () => {
    cpu.setU32(QUEST + 0x14, zenny() - 3000);
    frame();
  };
  /** The monster under way and the next, each with where it starts. */
  const monsters = () =>
    [0, 1].map((k) => {
      const record = cpu.u32(TRACK + k * 4);
      return [cpu.u16(record), cpu.u32(record + 0x20)];
    });
  return { ...h, frame, zenny, row, choose, cleared, kill, faint, monsters, TRACK, MONSTERS, UNIT };
}

/** The next monsters of eight hunts in a game whose own clock says `time`; `seed` null offline. */
function hunts(time: number, seed: number | null, behind = 0) {
  const r = run(null, (cpu, clock) => {
    let now = time;
    cpu.native.set(clock, () => (now += 7919));
    cpu.setU32(NET, NET_STATE);
    cpu.setU32(ONLINE, seed === null ? 0 : 1);
    for (let k = 0; k < 15; k++) cpu.setU8(NET_SEED + k, ((seed ?? 0) * 31 + k * 7) & 0xff);
  });
  const met: unknown[] = [r.cpu.u16(r.cpu.u32(BUF + r.cpu.u32(BUF + 20) + 12) + BUF)];
  for (let k = 0; k < 8; k++) {
    met.push(r.monsters()[1]);
    // One game sees the kill later, and makes other rolls of its own meanwhile.
    for (let f = 0; f < behind; f++) r.frame();
    r.kill();
  }
  return met;
}

test("online, every game on the quest has the same monsters, whatever its clock", () => {
  assert.deepEqual(hunts(1, 5), hunts(99991, 5, 40));
  const others = [6, 7, 8, 9].map((seed) => JSON.stringify(hunts(1, seed)));
  assert.ok(new Set(others).size > 1, "another departure has others");
});

test("offline the monsters are the game's own clock's, not a seed left from online", () => {
  const met = [1, 1001, 50021, 99991].map((time) => JSON.stringify(hunts(time, null)));
  assert.ok(new Set(met).size > 1);
});

test("a body still there after the break is taken away, once, and the next monster comes", () => {
  const { cpu, frame, TRACK, MONSTERS, UNIT } = run();
  const LIFE = UNIT + 0x1d4;
  cpu.setU32(0x09400000, MONSTERS);
  cpu.setU32(MONSTERS + 0x1220, UNIT);
  cpu.setU8(LIFE, 1);
  cpu.setU16(cpu.u32(TRACK) + 0x2e, 1); // killed
  frame();
  for (let f = 1; f < 120 * 30; f++) frame();
  assert.equal(cpu.u8(LIFE), 1, "left alone through the break");
  frame();
  assert.equal(cpu.u8(LIFE), 3, "then gone, as at its own end");
  // The game counts the wave done before it frees the unit.
  cpu.setU8(TRACK + 0x1f, 1);
  cpu.setU8(LIFE, 1);
  frame();
  assert.equal(cpu.u8(LIFE), 1, "not a second time");
  assert.equal(cpu.u8(TRACK + 0x26), 1, "the next still held");
  cpu.setU32(MONSTERS + 0x1220, 0);
  frame();
  assert.equal(cpu.u8(TRACK + 0x26), 0, "and let go");
});

test("with nothing hunted, Abandon Quest is the game's own", () => {
  const r = run();
  assert.equal(r.zenny(), 900000);
  assert.equal(r.row(), null);
  r.kill(false);
  assert.equal(r.row(), "End Quest");
});

test("with nothing hunted, Time Over is the game's own failure", () => {
  const r = run();
  r.cpu.setU32(QUEST + 0x10, 30);
  r.frame();
  assert.equal(r.cleared(), false);
  assert.equal(r.row(), null);
});

test("with nothing hunted, the third faint is the game's own failure", () => {
  const r = run();
  r.faint();
  assert.equal(r.zenny(), 900000);
  r.faint();
  assert.equal(r.zenny(), 3000, "one faint's cost left: the game's next faint fails the quest");
  r.faint();
  assert.equal(r.zenny(), 0);
  assert.equal(r.cleared(), false);
  assert.equal(r.row(), null);
  r.frame();
  assert.equal(r.zenny(), 0);
});

test("a hunt after two faints puts the bank back, and the third faint ends the run", () => {
  const r = run();
  r.faint();
  r.faint();
  r.kill();
  assert.equal(r.zenny(), 900000);
  r.faint();
  assert.equal(r.cleared(), true);
  assert.equal(r.zenny(), 1000, "lost: a third of one hunt's third of 9000");
});

test("the money is a third for one hunt, two thirds for two, in full from three", () => {
  const one = run();
  one.kill(false);
  one.choose();
  assert.equal(one.cleared(), true);
  assert.equal(one.zenny(), 3000);

  const two = run();
  two.kill();
  two.kill(false);
  two.choose();
  assert.equal(two.zenny(), 12000);

  const three = run();
  three.kill();
  three.kill();
  three.kill(false);
  three.choose();
  assert.equal(three.zenny(), 9000 + 9000 + 18000);
});

test("time spent counts every hunt's clock, not the breaks; the file's limit is each hunt's", () => {
  const r = run();
  const { cpu, symbol } = r;
  const clock = (ticks: number) => cpu.setU32(QUEST + 0x10, ticks);
  const spent = () => cpu.call(symbol("rf_endless_spent"), []) | 0;
  const limit = () => cpu.u32(BUF + 0x5c);
  assert.equal(limit(), 50 * 1800, "the first hunt's 50 minutes");
  clock(50 * 1800 - 900);
  assert.equal(spent(), 900, "mid-fight: the clock so far");
  r.kill(false);
  for (let f = 0; f < 100; f++) r.frame();
  assert.equal(spent(), 900, "the break doesn't count");
  cpu.setU8(QUEST + 0x768 + 0x1f, 1); // the body gone
  for (let f = 0; f < 120 * 30; f++) r.frame();
  cpu.setU32(0x09400000, 0x09380000);
  cpu.setU32(0x09380000 + 0x1220, 0x09390000);
  r.frame();
  cpu.setU32(0x09380000 + 0x1220, 0);
  assert.equal(limit(), 40 * 1800, "the second hunt's 40 minutes on the card");
  assert.equal(cpu.u32(QUEST + 0x10), 40 * 1800);
  assert.equal(spent(), 900);
  clock(40 * 1800 - 300);
  assert.equal(spent(), 1200);
  r.choose(); // Abandon Quest: the run is over, its time with it
  assert.equal(
    limit() - cpu.u32(QUEST + 0x10),
    1200,
    "the game's limit less what's left: the run's",
  );
  clock(40 * 1800 - 1000);
  assert.equal(spent(), 1200);
});

test("time spent with no file to read measures each hunt from its own limit", () => {
  const r = run();
  r.cpu.setU32(QUEST + 0x4c, 0);
  r.cpu.setU32(QUEST + 0x10, 50 * 1800 - 60);
  assert.equal(r.cpu.call(r.symbol("rf_endless_spent"), []) | 0, 60);
});

test("abandoning mid-fight after a hunt keeps a third", () => {
  const r = run();
  r.kill();
  assert.equal(r.row(), "Abandon Quest");
  r.choose();
  assert.equal(r.cleared(), true);
  assert.equal(r.zenny(), 1000);
});

test("the quest info screen: Large Monsters, the monsters hunted and the run's money", () => {
  const r = run();
  const { cpu, hook8 } = r;
  const INFO = 0x093a0000; // the info screen's HUD
  const GAME = 0x093b0000; // the game's function at each call
  let seen: number[] = [];
  cpu.native.set(GAME, (c) => {
    seen = [...c.reg.slice(4, 8)].map((v) => v >>> 0);
    seen.push(c.u8(INFO + 0x5e6));
    return 0;
  });
  const call = (site: number, args: number[]) => {
    args.forEach((a, k) => cpu.setU32(MENU + k * 4, a));
    cpu.setU32(MENU + 28, GAME);
    seen = [];
    return hook8(site);
  };
  const name = () => {
    const { handled, result } = call(0x7c, [0x09400040, 0x3d, 0, 0]);
    let s = "";
    for (let at = result; handled && cpu.u8(at); at++) s += String.fromCharCode(cpu.u8(at));
    return handled ? s : null;
  };
  cpu.setU8(INFO + 0x5e6, 0x40);
  assert.equal(name(), "Large Monsters");
  assert.equal(call(0x7b, [INFO, 0, 99, 0]).handled, true);
  assert.deepEqual(seen, [INFO, 0, 0, 0, 0x41], "nothing hunted yet, as one number");
  assert.equal(cpu.u8(INFO + 0x5e6), 0x40, "the screen's flags put back");
  call(0x79, [INFO, 322, 112, 900000]);
  assert.deepEqual(seen.slice(0, 4), [INFO, 322, 112, 0]);
  r.kill();
  r.kill(false);
  call(0x7b, [INFO, 0, 99, 0]);
  assert.equal(seen[1], 2);
  call(0x7a, [INFO, 322, 96, 9000]);
  assert.equal(seen[3], 12000, "two hunts: two thirds of 9000 + 9000");
  call(0x79, [INFO, 322, 112, 900000]);
  assert.equal(seen[3], 12000);
  // The goal is one, as a quest with one goal has it.
  assert.deepEqual([cpu.u32(QUEST + 0x730), cpu.u32(QUEST + 0x740)], [0, 0]);
  r.choose();
  assert.equal(name(), null, "the run's over: the game's own");
  assert.equal(call(0x79, [INFO, 322, 112, 5]).handled, false);
});

/** A pouch slot: item, then amount. */
const pouchSlot = (cpu: Cpu, at: number, k: number) => [
  cpu.u16(at + k * 4),
  cpu.u16(at + k * 4 + 2),
];
/** Puts a stack in Item Box slot k. */
const boxSlot = (cpu: Cpu, k: number, item: number, amount: number) => {
  cpu.setU16(ITEM_BOX + k * 4, item);
  cpu.setU16(ITEM_BOX + k * 4 + 2, amount);
};

test("without pouch-slots, the snapshot and restock are the game's 24", () => {
  const r = run({
    at: POUCH_AT,
    game: [
      [1, 5],
      [0, 0],
      [3, 2],
    ],
  });
  assert.equal(r.externs.rf_pouch_live, undefined, "pouch-slots isn't linked");
  boxSlot(r.cpu, 0, 1, 1); // not enough Potions for all that was used
  boxSlot(r.cpu, 1, 3, 1); // nor Antidotes
  // Three of the five Potions and both Antidotes used.
  r.cpu.setU16(POUCH_AT + 2, 2);
  r.cpu.setU16(POUCH_AT + 2 * 4, 0);
  r.cpu.setU16(POUCH_AT + 2 * 4 + 2, 0);
  r.kill(false);
  assert.deepEqual(pouchSlot(r.cpu, POUCH_AT, 0), [1, 3], "topped up with what the box had");
  assert.deepEqual(pouchSlot(r.cpu, POUCH_AT, 2), [3, 1]);
});

test("with pouch-slots linked at 24, the game's 24 are the pouch", () => {
  const live: [number, number][] = Array.from({ length: 24 }, () => [0, 0]);
  live[0] = [2, 1]; // not slot 0's item: the game's 24 come from rf_pouch_slot
  const r = run({ at: POUCH_AT, game: [[1, 5]], live: { at: LIVE_AT, size: 24, slots: live } });
  r.cpu.setU32(LIVE_AT + 30 * 4, 0x0007_0007); // past N: never read
  boxSlot(r.cpu, 0, 1, 3);
  r.cpu.setU16(POUCH_AT + 2, 2); // three used
  r.kill(false);
  assert.deepEqual(pouchSlot(r.cpu, POUCH_AT, 0), [1, 5]);
  assert.deepEqual(pouchSlot(r.cpu, LIVE_AT, 0), [2, 1], "slots 0-23 aren't the live pouch's");
  assert.equal(r.cpu.u32(LIVE_AT + 30 * 4), 0x0007_0007);
});

test("with pouch-slots linked but not loaded, the game's 24 are the pouch", () => {
  const r = run({ at: POUCH_AT, game: [[1, 5]], live: { at: 0, size: 48, slots: [] } });
  boxSlot(r.cpu, 0, 1, 2);
  r.cpu.setU16(POUCH_AT + 2, 3); // two used
  r.kill(false);
  assert.deepEqual(pouchSlot(r.cpu, POUCH_AT, 0), [1, 5]);
});

test("with pouch-slots, a restock tops up every slot, slots 24 on through rf_pouch_live", () => {
  const slots: [number, number][] = Array.from({ length: 48 }, () => [0, 0]);
  slots[0] = [99, 99]; // slot 0's item is the game's: this isn't read
  slots[25] = [2, 3]; // 2 Herbs
  slots[30] = [4, 2]; // the Mega Potions
  slots[33] = [6, 1]; // taken by something else after the snapshot
  slots[40] = [12, 1]; // nothing used
  const r = run({ at: POUCH_AT, game: [[1, 10]], live: { at: LIVE_AT, size: 48, slots } });
  r.cpu.setU32(LIVE_AT + 48 * 4, 0x0080_00ff); // the bow's marker, past N
  boxSlot(r.cpu, 0, 1, 6); // all six Potions
  boxSlot(r.cpu, 1, 2, 1); // one Herb: not both
  boxSlot(r.cpu, 2, 4, 1); // one Mega Potion: not both
  // Six Potions, two Herbs and both Mega Potions used; slot 33 took another item.
  r.cpu.setU16(POUCH_AT + 2, 4);
  r.cpu.setU16(LIVE_AT + 25 * 4 + 2, 1);
  r.cpu.setU16(LIVE_AT + 30 * 4, 0);
  r.cpu.setU16(LIVE_AT + 30 * 4 + 2, 0);
  r.cpu.setU16(LIVE_AT + 33 * 4, 7);
  r.cpu.setU16(LIVE_AT + 33 * 4 + 2, 5);
  r.kill(false);
  assert.deepEqual(pouchSlot(r.cpu, POUCH_AT, 0), [1, 10], "the game's 24, topped up in full");
  assert.deepEqual(pouchSlot(r.cpu, LIVE_AT, 25), [2, 2], "as far as the box goes");
  assert.deepEqual(pouchSlot(r.cpu, LIVE_AT, 30), [4, 1], "a slot used up is filled again");
  assert.deepEqual(pouchSlot(r.cpu, LIVE_AT, 33), [7, 5], "a slot taken is left alone");
  assert.deepEqual(pouchSlot(r.cpu, LIVE_AT, 40), [12, 1]);
  assert.deepEqual(pouchSlot(r.cpu, LIVE_AT, 0), [99, 99], "slot 0 isn't the live pouch's");
  assert.equal(r.cpu.u32(LIVE_AT + 48 * 4), 0x0080_00ff, "the bow's marker stays");
});
