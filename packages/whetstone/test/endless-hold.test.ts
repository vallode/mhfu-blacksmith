import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadedQuest } from "../src/game/load.js";
import { decodeObjects } from "../src/blob/link.js";
import { GRID_BYTES } from "../src/patches/endless-grid.js";
import {
  encodeEndless,
  endlessObjects,
  QUESTS,
  type EndlessQuest,
  type EndlessTables,
  type Species,
} from "../src/patches/endless.js";
import { REWARD_COLORS_OBJECTS } from "../src/blob/reward-colors-object.js";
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

/** The optional reward-colors externs, when the harness links their stubs. */
const REWARD_TAG_FN = FN + 0x1100;
const REWARD_CATEGORY_FN = FN + 0x1110;

/** The global holding the network state, and the seed an online quest departs with. */
const NET = 0x09400040;
const NET_SEED = 0x09400050;

/** The pouch: the game's `rf_pouch_slot`, and pouch-slots.c's live pouch past its 24 slots. */
const POUCH_FN = FN + 0x1000;
const LIVE_FN = FN + 0x1010;
const SIZE_FN = FN + 0x1020;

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
  rewardColors = true,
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
  if (rewardColors) {
    externs.rf_reward_tag = REWARD_TAG_FN;
    externs.rf_reward_category = REWARD_CATEGORY_FN;
  }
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
  if (rewardColors) {
    cpu.native.set(REWARD_TAG_FN, () => 0);
    cpu.native.set(REWARD_CATEGORY_FN, () => 0);
  }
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

const DEPART = 1;
const AFTER = 2;

const HR = QUESTS[1]!;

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

/* --- Rewards: hold, pay and add. --- */

const BOX = SAVE + 0x390;
const INPUT = 0x093b0000; // {u16 item, s16 amount} pairs
const INPUT_CATS = 0x093b1000;
const HOLD_ITEMS = 0x093c0000; // rf_reward[RF_PILE]
const HOLD_CATS = 0x093c1000;
const PILE_PTR = 0x093d0000;

const boxSlot = (cpu: Cpu, k: number): [number, number] => [
  cpu.u16(BOX + k * 4),
  cpu.u16(BOX + k * 4 + 2),
];

/** Writes `{u16 item, s16 amount}` pairs at `at`. */
function writePairs(cpu: Cpu, at: number, pairs: readonly (readonly [number, number])[]) {
  pairs.forEach(([item, amount], k) => {
    cpu.setU16(at + k * 4, item);
    cpu.setU16(at + k * 4 + 2, amount & 0xffff);
  });
}

function addRewards(
  cpu: Cpu,
  symbol: (name: string) => number,
  pairs: readonly (readonly [number, number])[],
  category: number,
) {
  writePairs(cpu, INPUT, pairs);
  cpu.call(symbol("rf_endless_add_rewards"), [INPUT, pairs.length, category]);
}

function payRewards(
  cpu: Cpu,
  symbol: (name: string) => number,
  pairs: readonly (readonly [number, number])[],
  categories: readonly number[],
  times: number,
) {
  writePairs(cpu, INPUT, pairs);
  categories.forEach((c, k) => cpu.setU8(INPUT_CATS + k, c));
  cpu.call(symbol("rf_endless_pay"), [INPUT, INPUT_CATS, pairs.length, times]);
}

function holdRewards(cpu: Cpu, symbol: (name: string) => number) {
  const count = cpu.call(symbol("rf_endless_hold"), [HOLD_ITEMS, HOLD_CATS]) >>> 0;
  const items = Array.from({ length: count }, (_, k) => ({
    item: cpu.u16(HOLD_ITEMS + k * 4),
    amount: cpu.u16(HOLD_ITEMS + k * 4 + 2),
    category: cpu.u8(HOLD_CATS + k),
  }));
  return { count, items };
}

function pileOf(cpu: Cpu, symbol: (name: string) => number) {
  cpu.setU32(PILE_PTR, 0);
  const count = cpu.call(symbol("rf_endless_pile"), [PILE_PTR]) >>> 0;
  return { count, at: cpu.u32(PILE_PTR) };
}

function pileSlot(cpu: Cpu, at: number, k: number): [number, number] {
  return [cpu.u16(at + k * 4), cpu.u16(at + k * 4 + 2)];
}

function findPile(cpu: Cpu, at: number, count: number, item: number) {
  for (let k = 0; k < count; k++) {
    const [i, amount] = pileSlot(cpu, at, k);
    if (i === item) return { k, item: i, amount };
  }
  return null;
}

function recordTags(cpu: Cpu, at: number) {
  const tags: [number, number][] = [];
  cpu.native.set(at, (c) => {
    tags.push([c.reg[4]! >>> 0, c.reg[5]! >>> 0]);
    return 0;
  });
  return tags;
}

function categorise(cpu: Cpu, at: number, cats: readonly number[], seen?: number[]) {
  cpu.native.set(at, (c) => {
    const slot = c.reg[4]! >>> 0;
    seen?.push(slot);
    return cats[slot] ?? 0;
  });
}

test("hold takes the box's filled positive slots, with their categories, 0 as Quest", () => {
  const { cpu, symbol, externs } = harness();
  const cats = Array<number>(32).fill(0);
  cats[0] = 2;
  cats[5] = 4;
  const seen: number[] = [];
  categorise(cpu, externs.rf_reward_category!, cats, seen);
  // Positive slots, with a category or none.
  writePairs(cpu, BOX, [
    [10, 5],
    [11, 0], // amount 0: skipped
    [0, 3], // item 0: skipped
    [12, -1], // negative amount: skipped
    [13, 2], // category 0 -> Quest
    [14, 7],
  ]);
  cpu.setU16(BOX + 3 * 4 + 2, 0xffff); // -1
  cpu.setU16(BOX + 30 * 4, 15);
  cpu.setU16(BOX + 30 * 4 + 2, 1);

  const held = holdRewards(cpu, symbol);
  assert.equal(held.count, 4);
  assert.deepEqual(held.items, [
    { item: 10, amount: 5, category: 2 },
    { item: 13, amount: 2, category: 1 },
    { item: 14, amount: 7, category: 4 },
    { item: 15, amount: 1, category: 1 },
  ]);
  assert.deepEqual(seen, [0, 4, 5, 30], "only filled positive slots looked up");
});

test("without reward-colors, hold treats every box category as Quest", () => {
  const { cpu, symbol, externs } = harness(false, true, QUESTS, null, false);
  assert.equal(externs.rf_reward_category, undefined);
  writePairs(cpu, BOX, [
    [20, 2],
    [21, 1],
  ]);
  const held = holdRewards(cpu, symbol);
  assert.equal(held.count, 2);
  assert.deepEqual(held.items, [
    { item: 20, amount: 2, category: 1 },
    { item: 21, amount: 1, category: 1 },
  ]);
});

test("hold copies a live pile of more than 32 kinds and clears it", () => {
  const { cpu, symbol } = harness();
  const many: [number, number][] = Array.from({ length: 40 }, (_, k) => [100 + k, k + 1]);
  addRewards(cpu, symbol, many, 3);
  assert.equal(pileOf(cpu, symbol).count, 40);

  // A new kind with category 0 is kept as Quest in the pile.
  addRewards(cpu, symbol, [[700, 9]], 0);
  const before = pileOf(cpu, symbol);
  assert.equal(before.count, 41);

  const held = holdRewards(cpu, symbol);
  assert.equal(held.count, 41);
  assert.deepEqual(held.items[0], { item: 700, amount: 9, category: 1 });
  for (let k = 0; k < 40; k++) {
    assert.deepEqual(held.items[k + 1], { item: 100 + k, amount: k + 1, category: 3 });
  }
  assert.equal(pileOf(cpu, symbol).count, 0, "the pile is no longer live");
});

test("hold with a live but small reward screen takes the box, not the pile", () => {
  const r = run();
  const { cpu, symbol, externs } = r;
  r.kill(false);
  r.choose();
  assert.equal(r.cleared(), true);
  cpu.call(symbol("rf_hook4"), [QUEST]); // the small reward screen is live, not big
  assert.equal(pileOf(cpu, symbol).count, 0, "live but not big");

  categorise(cpu, externs.rf_reward_category!, [0, 3]);
  writePairs(cpu, BOX, [
    [500, 2],
    [501, 1],
  ]);
  const held = holdRewards(cpu, symbol);
  assert.equal(held.count, 2);
  assert.deepEqual(held.items, [
    { item: 500, amount: 2, category: 1 },
    { item: 501, amount: 1, category: 3 },
  ]);
});

test("pay doubles the pile's amounts, merges what's in the box and fills the box", () => {
  const { cpu, symbol, externs } = harness();
  const tags = recordTags(cpu, externs.rf_reward_tag!);
  categorise(cpu, externs.rf_reward_category!, [2, 0]); // slot 1 has no tag -> Quest
  writePairs(cpu, BOX, [
    [100, 5],
    [101, 1],
  ]);
  payRewards(
    cpu,
    symbol,
    [
      [100, 3],
      [200, 4],
    ],
    [4, 6],
    2,
  );

  assert.deepEqual(
    [0, 1, 2, 3].map((k) => boxSlot(cpu, k)),
    [
      [101, 1],
      [100, 11],
      [200, 8],
      [0, 0],
    ],
  );
  assert.deepEqual(tags, [
    [0, 1],
    [1, 2],
    [2, 6],
  ]);
  assert.equal(pileOf(cpu, symbol).count, 0, "32 or fewer kinds stay in the box");
});

test("pay counts a pact's items once, whatever the rest is paid", () => {
  const PACT = 5;
  const { cpu, symbol } = harness();
  payRewards(
    cpu,
    symbol,
    [
      [100, 3],
      [200, 2],
      [300, 1],
    ],
    [1, PACT, 4],
    2,
  );
  assert.deepEqual(
    [0, 1, 2].map((k) => boxSlot(cpu, k)).sort(([a], [b]) => a! - b!),
    [
      [100, 6],
      [200, 2],
      [300, 2],
    ],
  );
});

test("a pact's stack stays apart from the quest's own of the same item", () => {
  const PACT = 5;
  const { cpu, symbol, externs } = harness();
  const cats = Array<number>(32).fill(1);
  cats[1] = PACT;
  categorise(cpu, externs.rf_reward_category!, cats);
  // A full box, so the carves added go through the pile while the rewards are being held.
  writePairs(
    cpu,
    BOX,
    Array.from({ length: 32 }, (_, k) => [k < 2 ? 100 : 200 + k, k === 1 ? 2 : 1] as const),
  );
  addRewards(cpu, symbol, [[500, 1]], 2);
  const held = holdRewards(cpu, symbol).items;
  assert.deepEqual(
    held.filter((h) => h.item === 100),
    [
      { item: 100, amount: 1, category: 1 },
      { item: 100, amount: 2, category: PACT },
    ],
  );
  writePairs(
    cpu,
    BOX,
    Array.from({ length: 32 }, () => [0, 0] as const),
  );
  payRewards(
    cpu,
    symbol,
    held.map((h) => [h.item, h.amount] as const),
    held.map((h) => h.category),
    2,
  );
  const { at, count } = pileOf(cpu, symbol);
  const scales = Array.from({ length: count }, (_, k) => pileSlot(cpu, at, k)).filter(
    ([item]) => item === 100,
  );
  assert.deepEqual(
    scales.map(([, n]) => n),
    [2, 2],
    "the quest's one doubled, the pact's two as they were",
  );
});

test("pay skips empty items and zero or negative amounts", () => {
  const { cpu, symbol, externs } = harness();
  writePairs(cpu, BOX, [
    [0, 5],
    [10, 0],
    [11, -2],
    [12, 3],
  ]);
  categorise(cpu, externs.rf_reward_category!, [0, 0, 0, 0]);
  payRewards(
    cpu,
    symbol,
    [
      [0, 5],
      [20, 0],
      [21, -4],
      [22, 2],
    ],
    [1, 1, 1, 2],
    1,
  );
  assert.deepEqual(
    [0, 1, 2].map((k) => boxSlot(cpu, k)),
    [
      [12, 3],
      [22, 2],
      [0, 0],
    ],
  );
});

test("pay fills the box at 32 kinds and puts 33 on the pile", () => {
  const small = harness();
  categorise(small.cpu, small.externs.rf_reward_category!, Array<number>(32).fill(6));
  writePairs(small.cpu, BOX, [[50, 1]]);
  const thirtyOne: [number, number][] = Array.from({ length: 31 }, (_, k) => [1000 + k, 1]);
  payRewards(small.cpu, small.symbol, thirtyOne, Array<number>(31).fill(6), 1);
  assert.deepEqual(boxSlot(small.cpu, 0), [50, 1]);
  assert.deepEqual(boxSlot(small.cpu, 1), [1000, 1]);
  assert.deepEqual(boxSlot(small.cpu, 31), [1030, 1]);
  assert.equal(pileOf(small.cpu, small.symbol).count, 0);

  const big = harness();
  categorise(big.cpu, big.externs.rf_reward_category!, Array<number>(32).fill(6));
  writePairs(big.cpu, BOX, [[50, 1]]);
  const thirtyTwo: [number, number][] = Array.from({ length: 32 }, (_, k) => [1000 + k, 1]);
  payRewards(big.cpu, big.symbol, thirtyTwo, Array<number>(32).fill(6), 1);
  const pile = pileOf(big.cpu, big.symbol);
  assert.equal(pile.count, 33);
  assert.deepEqual(pileSlot(big.cpu, pile.at, 0), [50, 1]);
  for (let k = 0; k < 32; k++) {
    assert.deepEqual(pileSlot(big.cpu, pile.at, k + 1), [1000 + k, 1]);
  }
  // Big: the box shows the cursor's and the carried pile entries.
  assert.deepEqual(
    [0, 1, 2].map((k) => boxSlot(big.cpu, k)),
    [
      [50, 1],
      [1000, 1],
      [0, 0],
    ],
  );
});

test("pay caps merged amounts at 9999", () => {
  const { cpu, symbol, externs } = harness();
  categorise(cpu, externs.rf_reward_category!, [1, 1, 1]);
  writePairs(cpu, BOX, [
    [100, 6000],
    [101, 1000],
    [102, 3333],
  ]);
  payRewards(
    cpu,
    symbol,
    [
      [100, 3000],
      [101, 500],
      [102, 3333],
    ],
    [1, 1, 1],
    2,
  );
  assert.deepEqual(
    [0, 1, 2].map((k) => boxSlot(cpu, k)),
    [
      [100, 9999],
      [101, 2000],
      [102, 9999],
    ],
  );
});

test("pay drops kinds past 91 without writing out of bounds", () => {
  const { cpu, symbol, externs } = harness();
  categorise(cpu, externs.rf_reward_category!, Array<number>(32).fill(6));
  const boxPairs: [number, number][] = Array.from({ length: 32 }, (_, k) => [1000 + k, 1]);
  writePairs(cpu, BOX, boxPairs);
  const extra: [number, number][] = Array.from({ length: 70 }, (_, k) => [1032 + k, 1]);
  payRewards(cpu, symbol, extra, Array<number>(70).fill(6), 1);
  const pile = pileOf(cpu, symbol);
  assert.equal(pile.count, 91);
  for (let k = 0; k < 91; k++) {
    assert.deepEqual(pileSlot(cpu, pile.at, k), [1000 + k, 1]);
  }
  // pile_cat follows pile in the blob's data: a write to pile[91] would hit it.
  assert.deepEqual([...cpu.bytes(pile.at + 91 * 4, 4)], [6, 6, 6, 6]);
});

test("add_rewards fills free box slots by room and builds the pile just past it", () => {
  const { cpu, symbol, externs } = harness();
  const tags = recordTags(cpu, externs.rf_reward_tag!);
  const cats = Array<number>(32).fill(1);
  cats[0] = 2;
  categorise(cpu, externs.rf_reward_category!, cats);
  const initial: [number, number][] = Array.from({ length: 30 }, (_, k) => [100 + k, 1]);
  writePairs(cpu, BOX, initial);

  addRewards(cpu, symbol, [], 1);
  assert.deepEqual(tags, [], "no items, no tags");
  assert.equal(pileOf(cpu, symbol).count, 0);

  addRewards(cpu, symbol, [[500, 3]], 4);
  assert.deepEqual(boxSlot(cpu, 30), [500, 3]);
  assert.deepEqual(boxSlot(cpu, 31), [0, 0]);
  assert.equal(pileOf(cpu, symbol).count, 0);
  assert.deepEqual(tags, [[30, 4]]);

  addRewards(cpu, symbol, [[501, 2]], 5);
  assert.deepEqual(boxSlot(cpu, 31), [501, 2]);
  assert.deepEqual(tags, [
    [30, 4],
    [31, 5],
  ]);
  assert.equal(pileOf(cpu, symbol).count, 0);

  // The box is full: one more kind builds a pile from the box and the additions.
  addRewards(
    cpu,
    symbol,
    [
      [100, 2],
      [600, 1],
      [0, 5],
      [7, 0],
    ],
    3,
  );
  const pile = pileOf(cpu, symbol);
  assert.equal(pile.count, 33);
  const held = holdRewards(cpu, symbol);
  assert.equal(held.count, 33);
  const item100 = held.items.find((s) => s.item === 100);
  assert.deepEqual(item100, { item: 100, amount: 3, category: 2 });
  const item600 = held.items.find((s) => s.item === 600);
  assert.deepEqual(item600, { item: 600, amount: 1, category: 3 });
  assert.equal(pileOf(cpu, symbol).count, 0);
});

test("add_rewards past the box's room merges into 32 or fewer and returns to the box", () => {
  const { cpu, symbol, externs } = harness();
  const tags = recordTags(cpu, externs.rf_reward_tag!);
  const cats = Array<number>(32).fill(1);
  cats[0] = 0; // Quest
  cats[1] = 4;
  categorise(cpu, externs.rf_reward_category!, cats);
  const initial: [number, number][] = Array.from({ length: 30 }, (_, k) => [100 + k, 1]);
  writePairs(cpu, BOX, initial);

  addRewards(
    cpu,
    symbol,
    [
      [100, 2],
      [600, 1],
      [601, 1],
    ],
    2,
  );
  assert.equal(pileOf(cpu, symbol).count, 0, "merged to 32 kinds: the box holds them");
  assert.equal(tags.length, 32);
  assert.ok(
    tags.some(([, c]) => c === 1),
    "category 0 became Quest",
  );
  assert.ok(
    tags.some(([, c]) => c === 4),
    "box categories kept",
  );
  assert.equal(tags.filter(([, c]) => c === 2).length, 2, "new kinds kept their category");
  const slot = (item: number) => {
    for (let k = 0; k < 32; k++) {
      const [i, amount] = boxSlot(cpu, k);
      if (i === item) return { k, item: i, amount };
    }
    return null;
  };
  assert.equal(slot(100)?.amount, 3);
  assert.equal(slot(600)?.amount, 1);
  assert.equal(slot(601)?.amount, 1);
});

test("after a lost endless hunt, the first add isn't dropped and clears the loss", () => {
  const r = run();
  const { cpu, symbol, externs } = r;
  r.kill();
  r.faint();
  r.faint();
  r.faint();
  assert.equal(r.cleared(), true);
  assert.equal(r.zenny(), 1000, "lost: a third of one hunt's third");

  const tags = recordTags(cpu, externs.rf_reward_tag!);
  // The first add after the loss: no pile is live, so it goes into the box.
  addRewards(cpu, symbol, [[700, 1]], 4);
  assert.deepEqual(boxSlot(cpu, 0), [700, 1]);
  assert.deepEqual(tags, [[0, 4]]);

  // It also builds a pile from the box, which clears run.lost for later adds.
  const more: [number, number][] = Array.from({ length: 40 }, (_, k) => [800 + k, 1]);
  addRewards(cpu, symbol, more, 5);
  assert.equal(pileOf(cpu, symbol).count, 41);
  addRewards(cpu, symbol, [[900, 2]], 6);
  const pile = pileOf(cpu, symbol);
  assert.equal(pile.count, 42, "the later add isn't dropped as lost");
  assert.deepEqual(findPile(cpu, pile.at, pile.count, 900), { k: 41, item: 900, amount: 2 });

  const held = holdRewards(cpu, symbol);
  assert.equal(held.count, 42);
  assert.deepEqual(
    held.items.find((s) => s.item === 700),
    { item: 700, amount: 1, category: 1 },
  );
  assert.deepEqual(
    held.items.find((s) => s.item === 800),
    { item: 800, amount: 1, category: 5 },
  );
  assert.deepEqual(
    held.items.find((s) => s.item === 900),
    { item: 900, amount: 2, category: 6 },
  );
});

test("after a lost endless hunt, pay gives everything and clears the loss", () => {
  const r = run();
  const { cpu, symbol, externs } = r;
  r.kill();
  r.faint();
  r.faint();
  r.faint();
  assert.equal(r.cleared(), true);

  categorise(cpu, externs.rf_reward_category!, [2]);
  writePairs(cpu, BOX, [[50, 1]]);
  const items: [number, number][] = Array.from({ length: 40 }, (_, k) => [1000 + k, 2]);
  payRewards(cpu, symbol, items, Array<number>(40).fill(3), 2);
  const pile = pileOf(cpu, symbol);
  assert.equal(pile.count, 41);
  assert.deepEqual(findPile(cpu, pile.at, pile.count, 50), { k: 0, item: 50, amount: 1 });
  for (let k = 0; k < 40; k++) {
    assert.deepEqual(findPile(cpu, pile.at, pile.count, 1000 + k), {
      k: k + 1,
      item: 1000 + k,
      amount: 4,
    });
  }

  // pay cleared run.lost: a later add while the pile is live still goes in.
  addRewards(cpu, symbol, [[2000, 7]], 4);
  const after = pileOf(cpu, symbol);
  assert.equal(after.count, 42);
  assert.deepEqual(findPile(cpu, after.at, after.count, 2000), {
    k: 41,
    item: 2000,
    amount: 7,
  });
});

test("a live lost endless pile drops rewards added to it", () => {
  const r = run();
  const { cpu, symbol } = r;
  const many: [number, number][] = Array.from({ length: 40 }, (_, k) => [1000 + k, 1]);
  addRewards(cpu, symbol, many, 2);
  assert.equal(pileOf(cpu, symbol).count, 40, "live pile, not yet lost");
  r.kill();
  r.faint();
  r.faint();
  r.faint();
  assert.equal(r.cleared(), true);

  addRewards(cpu, symbol, [[2000, 5]], 3);
  const pile = pileOf(cpu, symbol);
  assert.equal(pile.count, 40, "dropped while the lost pile is live");
  assert.equal(findPile(cpu, pile.at, pile.count, 2000), null);
});

test("from a finished small reward screen, add_rewards keeps rewards_live but uses the box", () => {
  const r = run();
  const { cpu, symbol, externs } = r;
  r.kill(false);
  r.choose();
  assert.equal(r.cleared(), true);
  cpu.call(symbol("rf_hook4"), [QUEST]); // rewards_live = 1, big = 0
  assert.equal(pileOf(cpu, symbol).count, 0);

  const tags = recordTags(cpu, externs.rf_reward_tag!);
  categorise(cpu, externs.rf_reward_category!, [4]);
  addRewards(cpu, symbol, [[400, 3]], 5);
  assert.deepEqual(boxSlot(cpu, 0), [400, 3]);
  assert.deepEqual(tags, [[0, 5]]);
  assert.equal(pileOf(cpu, symbol).count, 0);

  // hold sees rewards_live still 1, but big 0, so it reads the box (category 4, not pile 5).
  const held = holdRewards(cpu, symbol);
  assert.equal(held.count, 1);
  assert.deepEqual(held.items, [{ item: 400, amount: 3, category: 4 }]);
});

test("without reward-colors, hold and pay treat box categories as Quest", () => {
  const { cpu, symbol } = harness(false, true, QUESTS, null, false);
  writePairs(cpu, BOX, [[10, 2]]);
  const held = holdRewards(cpu, symbol);
  assert.deepEqual(held.items, [{ item: 10, amount: 2, category: 1 }]);

  payRewards(cpu, symbol, [[11, 1]], [2], 1);
  assert.deepEqual(
    [0, 1, 2].map((k) => boxSlot(cpu, k)),
    [
      [10, 2],
      [11, 1],
      [0, 0],
    ],
  );
  assert.equal(pileOf(cpu, symbol).count, 0);
});

test("without reward-colors, add_rewards skips tagging and box categories are Quest", () => {
  const { cpu, symbol } = harness(false, true, QUESTS, null, false);
  const initial: [number, number][] = Array.from({ length: 31 }, (_, k) => [100 + k, 1]);
  writePairs(cpu, BOX, initial);
  addRewards(cpu, symbol, [[199, 2]], 4); // fits the last slot; no tagger to call
  assert.deepEqual(boxSlot(cpu, 31), [199, 2]);

  addRewards(cpu, symbol, [[200, 1]], 3); // full box: builds a pile
  const pile = pileOf(cpu, symbol);
  assert.equal(pile.count, 33);
  const held = holdRewards(cpu, symbol);
  assert.equal(held.count, 33);
  assert.deepEqual(
    held.items.find((s) => s.item === 199),
    { item: 199, amount: 2, category: 1 },
  );
  assert.deepEqual(
    held.items.find((s) => s.item === 200),
    { item: 200, amount: 1, category: 3 },
  );
});

/* --- reward-colors.c: labels and tints. --- */

const REWARD_EXTERNS = {
  rf_game_task: 0x09510000,
  rf_fill: 0x09520000,
  rf_window: 0x09530000,
  rf_reward_quest: 0x09540000,
  rf_reward_cap_prob: 0x09550000,
  rf_reward_roll_site: 0x7f01,
  rf_reward_cap_break_site: 0x7f02,
  rf_reward_cap_pick_site: 0x7f03,
  rf_reward_grid_site: 0x7f04,
  rf_reward_grid_end_site: 0x7f05,
};

const REWARD_LABELS = [
  undefined,
  "~C22Quest Reward~C00",
  "~C05Bonus Reward~C00",
  "~C03Capture Reward~C00",
  "~C11Break Reward~C00",
  "~C13Pact Reward~C00",
  "~C16Elite Reward~C00",
];

const REWARD_TINTS = [
  [
    [0x40, 0x80, 0xd0],
    [0xd8, 0xa8, 0x20],
    [0x30, 0xb8, 0x60],
    [0xe0, 0x68, 0x20],
    [0xb0, 0x00, 0x40],
    [0xb8, 0x38, 0xd8],
  ],
  [
    [0x20, 0x58, 0xe8],
    [0xff, 0xe0, 0x40],
    [0x58, 0xa8, 0x88],
    [0xa0, 0x3c, 0x00],
    [0x90, 0x08, 0x70],
    [0xf0, 0xa8, 0xff],
  ],
  [
    [0x2c, 0x58, 0xe0],
    [0xff, 0xd8, 0x50],
    [0x50, 0xc8, 0x70],
    [0xe0, 0x40, 0x10],
    [0x88, 0x30, 0x58],
    [0xc8, 0x78, 0xf0],
  ],
];

function readCString(cpu: Cpu, addr: number): string {
  const bytes: number[] = [];
  for (let i = 0; i < 64; i++) {
    const b = cpu.u8(addr + i);
    if (b === 0) break;
    bytes.push(b);
  }
  return Buffer.from(bytes).toString("utf8");
}

function rewardHarness(colourBlind?: number) {
  const externs: Record<string, number> = { ...REWARD_EXTERNS };
  const CB_FN = 0x09560000;
  if (colourBlind !== undefined) externs.rf_colour_blind = CB_FN;
  const { cpu, blob } = bootBlob({
    objects: decodeObjects(REWARD_COLORS_OBJECTS),
    externs,
    strict: false,
  });
  if (colourBlind !== undefined) cpu.native.set(CB_FN, () => colourBlind);
  const symbol = (name: string) => blob.symbols.get(name)!;
  const call = (name: string, category: number) => cpu.call(symbol(name), [category]);
  return { cpu, symbol, call };
}

test("reward colors: label gives each category's label and Quest for 0 or past 6", () => {
  const { cpu, call } = rewardHarness();
  const quest = call("rf_reward_label", 1);
  for (let c = 1; c <= 6; c++) {
    const at = call("rf_reward_label", c);
    assert.equal(readCString(cpu, at), REWARD_LABELS[c], `category ${c}`);
  }
  for (const c of [0, 7, 8, 99, 0xffffffff]) {
    const at = call("rf_reward_label", c);
    assert.equal(readCString(cpu, at), REWARD_LABELS[1], `category ${c} is Quest`);
  }
  assert.equal(call("rf_reward_label", 0), quest);
  assert.equal(call("rf_reward_label", 7), quest);
});

test("reward colors: rgb gives each category's tint and Quest for 0 or past 6", () => {
  for (const blind of [undefined, 0, 1, 2]) {
    const { cpu, call } = rewardHarness(blind);
    const palette = REWARD_TINTS[blind ?? 0]!;
    const quest = call("rf_reward_rgb", 1);
    assert.deepEqual([...cpu.bytes(quest, 3)], palette[0], "Quest tint");
    for (let c = 2; c <= 6; c++) {
      const at = call("rf_reward_rgb", c);
      assert.deepEqual([...cpu.bytes(at, 3)], palette[c - 1], `category ${c}`);
    }
    for (const c of [0, 7, 8, 99, 0xffffffff]) {
      const at = call("rf_reward_rgb", c);
      assert.deepEqual([...cpu.bytes(at, 3)], palette[0], `category ${c} is Quest`);
    }
    assert.equal(call("rf_reward_rgb", 0), quest);
    assert.equal(call("rf_reward_rgb", 7), quest);
  }
});
