import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { POUCH_SLOTS_OBJECTS } from "../src/blob/pouch-slots-object.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame, type GameData } from "../src/game/load.js";
import { codeSegment, segmentOffset } from "../src/patches/mips.js";
import {
  findPouchSites,
  findShopSites,
  findWLoads,
  movePouch,
  POUCH_AT,
  POUCH_BOUNDS,
  POUCH_LOADS,
  pouchSlots,
  type PouchSites,
} from "../src/patches/pouch-slots.js";
import { bootBlob, elfWith, SAVE } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";
import { RF, SAVE_DATA, saved, saveField } from "./save-data.js";

const CACHE = 0x0890e070;
const STASHING = 0x08855410;
/** The players table's flags; bit 4 is the Training School. */
const PLAYERS = SAVE + 0x6af14;
const POUCH = SAVE + 0x43c8;
const W = saved("pouch");
const MAGIC = saved("magic");
const LOAD = 0x09f00000; // a struct rf_load
const HUD = 0x09a04ba0;
const CTRL = 0x09f01000; // the SceCtrlData: buttons at +4
const MENU = 0x09f02000; // a struct rf_menu
const TOWN = 0x09f03000; // the town object: its state at 0
const ORI = 0x088568a0;
const HEADER_SITE = 9;
const HEADER = 0x0882fb38;
const TOWN_FRAME = 0x09a7a578;
const COUNT_FN = 0x0885aed0;
const ROOM_FN = 0x0885af28;
const FREE_FN = 0x08852df8;
const TAKE_FN = 0x09ae7e30;
const SORT_FN = 0x088292ac;
const SPEND_FN = 0x09aa5c80;
const NO_BULLETS_FN = 0x088da1b0;
const RESTORE_FN = 0x088741d4;
const UNLEND_FN = 0x0887eb20;
const UNLEND_SCHOOL_FN = 0x0887ea88;
const RIGHT = 0x20;
const LEFT = 0x80;
/** pouch_slot's `ori` pointing at W's slot k. */
const oriAt = (k: number) => (0x34210000 | (W - SAVE - 0x60000 + k * 4)) >>> 0;

const slti = (rt: number, rs: number, imm: number) =>
  (0x28000000 | (rs << 21) | (rt << 16) | imm) >>> 0;
const li = (rt: number, imm: number) => (0x24000000 | (rt << 16) | imm) >>> 0;

/** The EBOOT's sites: the game's word, and the one N = 32 slots gives. */
const EBOOT = [
  { at: 0x08856884, game: slti(2, 5, 0x19), want: slti(2, 5, 0x21) },
  { at: 0x088568f8, game: slti(2, 17, 0x18), want: slti(2, 17, 0x20) },
  { at: 0x088d8300, game: li(16, 0x17), want: li(16, 0x1f) },
  { at: 0x088199e8, game: li(7, 3), want: li(7, 4) },
];
/** A site another patch already took (not the game's word), and one past any bound. */
const TAKEN = { at: 0x08824f88, game: li(3, 0x18), now: 0x3c030004 };
const PAST = { at: 0x0881db9c, game: slti(2, 2, 0x18), now: slti(2, 2, 0x18 + 25) };
const BELOW = { at: 0x0881df68, game: slti(2, 16, 0x18), now: slti(2, 16, 0x10) };
const QUEST = [
  { at: 0x09a658a0, game: li(5, 0x18), want: li(5, 0x20) },
  { at: 0x09a680ec, game: slti(3, 16, 0x18), want: slti(3, 16, 0x20) },
];

const table = (sites: readonly { at: number; game: number }[]) => {
  const buf = Buffer.alloc((sites.length * 2 + 1) * 4);
  sites.forEach(({ at, game }, k) => {
    buf.writeUInt32LE(at, k * 8);
    buf.writeUInt32LE(game, k * 8 + 4);
  });
  return buf;
};

function boot(o: { slots?: number; quest?: boolean } = {}) {
  const g = bootBlob({
    objects: decodeObjects(POUCH_SLOTS_OBJECTS),
    externs: {
      rf_pouch_slots: o.slots ?? 32,
      rf_pouch_stashing: STASHING,
      rf_pouch_ori: ORI,
      rf_pouch_header_site: HEADER_SITE,
      rf_pouch_town: TOWN_FRAME,
      rf_pouch_count: COUNT_FN,
      rf_pouch_room_of: ROOM_FN,
      rf_pouch_free: FREE_FN,
      rf_pouch_take: TAKE_FN,
      rf_pouch_sort: SORT_FN,
      rf_pouch_spend: SPEND_FN,
      rf_pouch_no_bullets: NO_BULLETS_FN,
      rf_pouch_restore: RESTORE_FN,
      rf_pouch_unlend: UNLEND_FN,
      rf_pouch_unlend_school: UNLEND_SCHOOL_FN,
      sceKernelDcacheWritebackAll: CACHE,
      sceKernelIcacheInvalidateAll: CACHE,
    },
    data: {
      rf_pouch_eboot: table([...EBOOT, TAKEN, PAST, BELOW]),
      rf_pouch_quest: table(o.quest === false ? [] : QUEST),
    },
    stubs: [CACHE],
  });
  const { cpu } = g;
  let stashing = 0;
  cpu.native.set(STASHING, () => stashing);
  for (const { at, game } of [...EBOOT, ...QUEST]) cpu.setU32(at, game);
  cpu.setU32(TAKEN.at, TAKEN.now);
  cpu.setU32(PAST.at, PAST.now);
  cpu.setU32(BELOW.at, BELOW.now);
  cpu.setU32(MAGIC, RF.RF_SAVE_DATA_MAGIC!);
  cpu.setU32(ORI, 0x3421aea6);
  const slot = (base: number, k: number) => [cpu.u16(base + k * 4), cpu.u16(base + k * 4 + 2)];
  const setSlot = (base: number, k: number, item: number, amount: number) => {
    cpu.setU16(base + k * 4, item);
    cpu.setU16(base + k * 4 + 2, amount);
  };
  const flushes = () => cpu.calls.filter((c) => c.address === CACHE).length;
  const load = (phase: number) => {
    cpu.setU32(LOAD + 16, phase);
    g.hook(3, LOAD);
  };
  return {
    ...g,
    slot,
    setSlot,
    flushes,
    load,
    frame: () => g.hook(0, HUD),
    /** A pad read with `buttons` held; the buttons the game then gets. */
    pad: (buttons = 0) => {
      cpu.setU32(CTRL + 4, buttons);
      g.hook(2, CTRL);
      return cpu.u32(CTRL + 4) >>> 0;
    },
    /** The pouch list's header drawn on `page` of the window; the page it then prints. */
    header: (page: number, o: { site?: number; handled?: number } = {}) => {
      cpu.setU32(MENU + 8, page);
      cpu.setU32(MENU + 24, o.site ?? HEADER_SITE);
      cpu.setU32(MENU + 28, HEADER);
      cpu.setU32(MENU + 32, o.handled ?? 0);
      g.hook(8, MENU);
      return cpu.u32(MENU + 8);
    },
    /** The town's frame, with the town's state. */
    town: (state: number) => {
      cpu.setU32(TOWN, state);
      cpu.setU32(MENU, TOWN);
      cpu.setU32(MENU + 24, 10);
      cpu.setU32(MENU + 28, TOWN_FRAME);
      cpu.setU32(MENU + 32, 0);
      g.hook(8, MENU);
    },
    /**
     * The town asks the game's `fn` (count or room, or the smithy's spend of `amount`) about
     * `item`: whether the blob handled it, its result, and the amount the game's call then gets.
     */
    ask: (fn: number, item: number, amount = 0) => {
      cpu.setU32(MENU, SAVE);
      cpu.setU32(MENU + 4, item);
      cpu.setU32(MENU + 8, amount);
      cpu.setU32(MENU + 24, 11);
      cpu.setU32(MENU + 28, fn);
      cpu.setU32(MENU + 32, 0);
      g.hook(8, MENU);
      return {
        handled: cpu.u32(MENU + 32),
        result: cpu.u32(MENU + 36),
        amount: cpu.u32(MENU + 8),
      };
    },
    lobby: () => cpu.setU32(QUEST[0]!.at, 0x27bdffe0),
    stashCalls: () => cpu.calls.filter((c) => c.address === STASHING).length,
    setStashing: (v: number) => (stashing = v),
  };
}

test("W's place is rf_save_data's pouch", () => {
  assert.equal(POUCH_AT, SAVE_DATA + saveField("pouch"));
  assert.equal(RF.RF_POUCH_ROOM, RF.RF_POUCH_MAX! + 1);
});

test("a save loading copies the save's pouch into W; what's past the pouch comes in, the marker stays", () => {
  const BOX = SAVE + 0x3428;
  const g = boot(); // 32 slots
  for (let k = 0; k < 24; k++) g.setSlot(POUCH, k, 100 + k, k + 1);
  for (let k = 24; k < 32; k++) g.setSlot(W, k, k === 27 ? 0 : 5, k === 27 ? 0 : 1);
  g.setSlot(W, 32, 0x80, 0xff); // the bow's marker, at the slots
  g.setSlot(W, 33, 7, 9); // past them (a build with more slots): into slot 27, free
  g.setSlot(W, 40, 8, 4); // and into the box, with no slot free
  g.setSlot(W, 45, 0x80, 0xff); // an old marker: cleared
  g.setSlot(BOX, 0, 8, 98); // onto its stack first, the rest to a free box slot
  g.init(0, SAVE);
  for (let k = 0; k < 24; k++) assert.deepEqual(g.slot(W, k), [100 + k, k + 1]);
  assert.deepEqual(g.slot(W, 27), [7, 9]);
  assert.deepEqual(g.slot(W, 32), [0x80, 0xff], "the marker's place left");
  assert.deepEqual(g.slot(BOX, 0), [8, 99]);
  assert.deepEqual(g.slot(BOX, 1), [8, 3]);
  for (let k = 33; k < 49; k++) assert.deepEqual(g.slot(W, k), [0, 0], `slot ${k} emptied`);
});

test("past the pouch, what fits in neither the pouch nor the box stays", () => {
  const BOX = SAVE + 0x3428;
  const g = boot({ slots: 24 });
  for (let k = 0; k < 24; k++) g.setSlot(POUCH, k, 100 + k, 1);
  for (let k = 0; k < 1000; k++) g.setSlot(BOX, k, 300, 99);
  g.setSlot(W, 30, 9, 2);
  g.init(0, SAVE);
  assert.deepEqual(g.slot(W, 30), [9, 2], "kept, until the pouch grows");
});

test("a quest has the EBOOT's bounds at the slots, each by its kind", () => {
  const g = boot();
  g.init(0, SAVE);
  for (const { at, want } of EBOOT) assert.equal(g.cpu.u32(at) >>> 0, want, at.toString(16));
  assert.equal(g.cpu.u32(TAKEN.at) >>> 0, TAKEN.now, "another patch's word is left");
  assert.equal(g.cpu.u32(PAST.at) >>> 0, PAST.now, "a bound past any slots is left");
  assert.equal(g.cpu.u32(BELOW.at) >>> 0, BELOW.now, "and one below the game's");
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "pouch_slot gives W");
});

test("in town the EBOOT's bounds are the game's but for the pages", () => {
  const g = boot({ quest: false });
  g.init(0, SAVE);
  for (const { at, game, want } of EBOOT) {
    assert.equal(g.cpu.u32(at) >>> 0, at === 0x088199e8 ? want : game, at.toString(16));
  }
  // Back from a quest: the pad read puts them back.
  const g2 = boot();
  g2.init(0, SAVE);
  g2.lobby();
  g2.pad();
  for (const { at, game, want } of EBOOT) {
    assert.equal(g2.cpu.u32(at) >>> 0, at === 0x088199e8 ? want : game, at.toString(16));
  }
});

test("the slots are 24 to 48: 24 leaves the game's words", () => {
  for (const [slots, bound] of [
    [8, 0x18],
    [24, 0x18],
    [64, 0x30],
  ] as const) {
    const g = boot({ slots });
    g.init(0, SAVE);
    assert.equal(g.cpu.u32(EBOOT[1]!.at) >>> 0, slti(2, 17, bound), `${slots} slots`);
    assert.equal(g.cpu.u32(0x088199e8) >>> 0, li(7, bound / 8));
    assert.equal(g.flushes(), bound === 0x18 ? 2 : 4, "a flush more when a word changed");
  }
});

/** `struct rf_save_data`'s pouch_perks: Belt Pouch, Field Satchel and Bottomless Pouch's bits. */
const POUCH_PERKS = saved("pouch_perks");

test("with no number for testing, the slots are 24 and 8 for each pouch perk owned", () => {
  for (const [owned, bound] of [
    [0, 0x18],
    [1, 0x20],
    [2, 0x20],
    [3, 0x28],
    [7, 0x30],
  ] as const) {
    const g = boot({ slots: 0 });
    g.cpu.setU8(POUCH_PERKS, owned);
    g.init(0, SAVE);
    assert.equal(g.cpu.u32(EBOOT[1]!.at) >>> 0, slti(2, 17, bound), `perks ${owned}`);
    assert.equal(g.cpu.u32(0x088199e8) >>> 0, li(7, bound / 8), `perks ${owned}: pages`);
  }
});

test("a pouch perk bought or refunded clears the slots between, leaving the marker's place", () => {
  const g = boot({ slots: 0, quest: false });
  g.init(0, SAVE);
  g.setSlot(W, 24, 0x80, 0xff); // the bow's marker past 24 slots
  g.setSlot(W, 32, 7, 9); // nothing should be past it, but it's left
  g.pad();
  assert.deepEqual(g.slot(W, 24), [0x80, 0xff], "unchanged, nothing changed");
  g.cpu.setU8(POUCH_PERKS, 1); // Belt Pouch bought: 32 slots
  g.pad();
  for (let k = 24; k < 32; k++) assert.deepEqual(g.slot(W, k), [0, 0], `slot ${k} emptied`);
  assert.deepEqual(g.slot(W, 32), [7, 9], "the new marker's place left");
  assert.equal(g.cpu.u32(0x088199e8) >>> 0, li(7, 4), "the lists page through 32");
  g.setSlot(W, 32, 0x80, 0xff);
  g.cpu.setU8(POUCH_PERKS, 0); // refunded, its slots empty
  g.pad();
  for (let k = 25; k <= 32; k++) assert.deepEqual(g.slot(W, k), [0, 0], `slot ${k} emptied`);
  assert.equal(g.cpu.u32(0x088199e8) >>> 0, li(7, 3));
});

test("a perk refunded with the window past the fewer slots moves it back inside them", () => {
  const g = boot({ slots: 0, quest: false });
  g.cpu.setU8(POUCH_PERKS, 3); // 40 slots
  for (let k = 0; k < 24; k++) g.setSlot(POUCH, k, 100 + k, 1);
  g.init(0, SAVE);
  for (let k = 24; k < 32; k++) g.setSlot(W, k, 100 + k, 1);
  for (const _ of [0, 1]) {
    g.header(2);
    g.pad(RIGHT);
    g.pad(0);
  }
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(16));
  g.cpu.setU8(POUCH_PERKS, 1); // Field Satchel refunded: 32 slots, 32 to 39 empty
  g.pad(0);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8));
  assert.equal(g.cpu.u8(WINDOW), 8);
  assert.deepEqual(pItems(g), range(108, 24));
  for (let k = 0; k < 32; k++) assert.deepEqual(g.slot(W, k), [100 + k, 1], `slot ${k}`);
});

test("rf_pouch_live gives W, once a save has loaded", () => {
  const g = boot();
  assert.equal(g.cpu.call(g.symbol("rf_pouch_live"), []) >>> 0, 0, "no save yet");
  g.init(0, SAVE);
  assert.equal(g.cpu.call(g.symbol("rf_pouch_live"), []) >>> 0, W);
});

test("game_task's bounds are written while it's in, and not over lobby_task's code", () => {
  const g = boot();
  g.init(0, SAVE);
  for (const { at, want } of QUEST) assert.equal(g.cpu.u32(at) >>> 0, want);
  // lobby_task in at the same address: nothing written into it.
  g.cpu.setU32(QUEST[0]!.at, 0x27bdffe0);
  g.cpu.setU32(QUEST[1]!.at, QUEST[1]!.game);
  g.frame();
  assert.equal(g.cpu.u32(QUEST[1]!.at) >>> 0, QUEST[1]!.game);
  // game_task back: written on its first frame.
  g.cpu.setU32(QUEST[0]!.at, QUEST[0]!.game);
  const before = g.flushes();
  g.frame();
  for (const { at, want } of QUEST) assert.equal(g.cpu.u32(at) >>> 0, want);
  assert.equal(g.flushes(), before + 2);
  g.frame();
  assert.equal(g.flushes(), before + 2, "nothing to write: no flush");
});

test("the quest loader's calls write game_task's bounds, but not accepting in town", () => {
  const g = boot();
  g.init(0, SAVE);
  for (const [phase, written] of [
    [0, false], // RF_LOAD_ACCEPT
    [1, true], // RF_LOAD_DEPART
    [2, true], // RF_LOAD_AFTER
  ] as const) {
    for (const { at, game } of QUEST) g.cpu.setU32(at, game);
    g.load(phase);
    assert.equal(g.cpu.u32(QUEST[1]!.at) >>> 0, written ? QUEST[1]!.want : QUEST[1]!.game);
  }
});

/** A word PPSSPP's JIT (before 2026-10-11) leaves over a compiled block's first word. */
const EMUHACK = 0x68001234;

test("a site the JIT compiled is written from the game's word, once", () => {
  const g = boot();
  g.cpu.setU32(EBOOT[0]!.at, EMUHACK);
  g.cpu.setU32(QUEST[1]!.at, EMUHACK);
  g.init(0, SAVE);
  assert.equal(g.cpu.u32(EBOOT[0]!.at) >>> 0, EBOOT[0]!.want, "pouch_slot's clamp");
  assert.equal(g.cpu.u32(QUEST[1]!.at) >>> 0, QUEST[1]!.want, "game_task's");
  assert.equal(g.cpu.u32(TAKEN.at) >>> 0, TAKEN.now, "another patch's word is still left");
  // Run again, the JIT's words are back: they stand for what was written.
  g.cpu.setU32(EBOOT[0]!.at, EMUHACK);
  g.cpu.setU32(QUEST[1]!.at, EMUHACK);
  const before = g.flushes();
  g.frame();
  g.pad();
  assert.equal(g.cpu.u32(EBOOT[0]!.at) >>> 0, EMUHACK, "not written again");
  assert.equal(g.cpu.u32(QUEST[1]!.at) >>> 0, EMUHACK);
  assert.equal(g.flushes(), before, "no flush a frame");
});

test("game_task with JIT words over its sites is still in; with only JIT words it isn't", () => {
  const g = boot();
  g.init(0, SAVE);
  g.setSlot(W, 24, 300, 4);
  g.setStashing(1);
  g.cpu.setU32(QUEST[0]!.at, EMUHACK);
  g.load(1);
  g.frame();
  assert.deepEqual(g.slot(W, 24), [0, 0], "stashed");
  g.pad();
  assert.deepEqual(g.slot(W, 24), [0, 0], "a pad read in the quest gives nothing back");
  assert.equal(g.cpu.u32(EBOOT[1]!.at) >>> 0, EBOOT[1]!.want, "nor puts the town's bounds back");
  assert.equal(g.cpu.u32(QUEST[0]!.at) >>> 0, QUEST[0]!.want, "the JIT's word was written over");
  // Nothing of the game's left to tell it by.
  for (const { at } of QUEST) g.cpu.setU32(at, EMUHACK);
  g.pad();
  assert.deepEqual(g.slot(W, 24), [300, 4]);
  assert.equal(g.cpu.u32(EBOOT[1]!.at) >>> 0, EBOOT[1]!.game);
});

test("a quest after town writes game_task's bounds again", () => {
  const g = boot();
  g.init(0, SAVE);
  g.lobby();
  g.pad();
  // game_task new from the disc, its first frame before the loader's calls.
  for (const { at, game } of QUEST) g.cpu.setU32(at, game);
  g.frame();
  for (const { at, want } of QUEST) assert.equal(g.cpu.u32(at) >>> 0, want);
});

test("pouch_slot's ori is written whole, whatever it reads", () => {
  const g = boot();
  g.cpu.setU32(ORI, EMUHACK);
  g.init(0, SAVE);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0));
});

test("a quest with a pouch of its own stashes slots 24 on until game_task goes", () => {
  const g = boot();
  g.init(0, SAVE);
  for (let k = 24; k < 32; k++) g.setSlot(W, k, 200 + k, 3);
  g.setSlot(W, 32, 0x80, 0xff);
  g.setStashing(1);
  g.load(1);
  g.frame();
  for (let k = 24; k < 32; k++) assert.deepEqual(g.slot(W, k), [0, 0], `slot ${k} stashed`);
  assert.deepEqual(g.slot(W, 32), [0x80, 0xff], "the marker stays");
  g.frame();
  assert.equal(g.stashCalls(), 1, "tested once a quest");
  // The quest's own items past 24, and a second departure without leaving: the stash is kept.
  g.setSlot(W, 24, 5, 5);
  g.load(1);
  g.frame();
  assert.equal(g.stashCalls(), 2);
  assert.deepEqual(g.slot(W, 24), [5, 5]);
  g.pad();
  assert.deepEqual(g.slot(W, 24), [5, 5], "game_task still in");
  g.lobby();
  g.pad();
  for (let k = 24; k < 32; k++) assert.deepEqual(g.slot(W, k), [200 + k, 3], `slot ${k} back`);
  g.setSlot(W, 24, 9, 9);
  g.pad();
  assert.deepEqual(g.slot(W, 24), [9, 9], "given back once");
});

test("an abandoned quest gives slots 24 on back as they left", () => {
  const g = boot();
  g.init(0, SAVE);
  g.setSlot(W, 24, 200, 3);
  g.setSlot(W, 25, 201, 5);
  g.load(1);
  g.frame();
  // Used, gathered and taken from the supply box.
  g.setSlot(W, 25, 201, 1);
  g.setSlot(W, 26, 863, 1);
  g.setSlot(W, 24, 0, 0);
  g.setSlot(W, 3, 7, 7);
  g.frame();
  assert.equal(g.ask(RESTORE_FN, 0).handled, 0, "the game's own restore runs");
  assert.deepEqual(g.slot(W, 24), [200, 3]);
  assert.deepEqual(g.slot(W, 25), [201, 5]);
  assert.deepEqual(g.slot(W, 26), [0, 0]);
  assert.deepEqual(g.slot(W, 3), [7, 7], "the first 24 are the game's");
});

test("slots 24 on read as changed until kept again, and abandoning gives back what was kept", () => {
  const g = boot();
  g.init(0, SAVE);
  g.setSlot(W, 24, 200, 5);
  g.load(1);
  const unchanged = () => g.cpu.call(g.symbol("rf_pouch_unchanged"), []);
  assert.equal(unchanged(), 1, "nothing kept before the quest's first frame");
  g.frame();
  g.setSlot(W, 3, 7, 7);
  assert.equal(unchanged(), 1, "the first 24 are the pact's to check");
  g.setSlot(W, 24, 200, 4);
  assert.equal(unchanged(), 0, "one used");
  g.setSlot(W, 24, 0, 0);
  g.setSlot(W, 25, 200, 5);
  assert.equal(unchanged(), 0, "the stack moved");
  // A pact takes from the pouch and keeps what's left.
  g.cpu.call(g.symbol("rf_pouch_keep"), []);
  assert.equal(unchanged(), 1);
  g.setSlot(W, 25, 200, 1);
  g.ask(RESTORE_FN, 0);
  assert.deepEqual(g.slot(W, 24), [0, 0]);
  assert.deepEqual(g.slot(W, 25), [200, 5]);
});

test("a quest with a pouch of its own keeps nothing to give back", () => {
  const g = boot();
  g.init(0, SAVE);
  g.setSlot(W, 24, 200, 3);
  g.load(1);
  g.frame();
  g.lobby();
  g.pad();
  g.setStashing(1);
  g.load(1);
  g.frame();
  g.setSlot(W, 24, 9, 9);
  g.ask(RESTORE_FN, 0);
  assert.deepEqual(g.slot(W, 24), [9, 9]);
});

for (const [name, fn, stashing, players] of [
  ["a quest", UNLEND_FN, 1, 0x200],
  ["a Training School quest", UNLEND_SCHOOL_FN, 0, 0x204],
] as const) {
  test(`the end of ${name} that lent a pouch gives slots 24 on back before the game asks to save`, () => {
    const g = boot();
    g.init(0, SAVE);
    g.setSlot(W, 24, 300, 4);
    g.setStashing(stashing);
    g.cpu.setU32(PLAYERS, players);
    g.load(1);
    g.frame();
    assert.deepEqual(g.slot(W, 24), [0, 0], "stashed");
    assert.equal(g.ask(fn, 0).handled, 0, "the game's own restore runs");
    assert.deepEqual(g.slot(W, 24), [300, 4], "back with game_task still in");
    // Not stashed again by the quest's last frames, nor given back twice.
    g.frame();
    g.setSlot(W, 24, 301, 5);
    g.ask(fn, 0);
    g.lobby();
    g.pad();
    assert.deepEqual(g.slot(W, 24), [301, 5]);
  });
}

test("a Training School quest, which the game's stash test misses, stashes slots 24 on", () => {
  const g = boot();
  g.init(0, SAVE);
  for (let k = 24; k < 32; k++) g.setSlot(W, k, 200 + k, 3);
  g.cpu.setU32(PLAYERS, 0x204);
  g.load(1);
  g.frame();
  for (let k = 24; k < 32; k++) assert.deepEqual(g.slot(W, k), [0, 0], `slot ${k} stashed`);
  g.ask(RESTORE_FN, 0);
  assert.deepEqual(g.slot(W, 24), [0, 0], "nothing kept to give back");
  // Back in the School, whose overlay is over game_task's.
  g.lobby();
  g.pad();
  for (let k = 24; k < 32; k++) assert.deepEqual(g.slot(W, k), [200 + k, 3], `slot ${k} back`);
  // The table's other flags, and the next quest in the village: the hunter's own pouch.
  for (const { at, game } of QUEST) g.cpu.setU32(at, game);
  g.cpu.setU32(PLAYERS, 0x203);
  g.load(1);
  g.frame();
  assert.deepEqual(g.slot(W, 24), [224, 3]);
});

test("a quest with the hunter's own pouch leaves slots 24 on", () => {
  const g = boot();
  g.init(0, SAVE);
  g.setSlot(W, 25, 300, 4);
  g.load(1);
  g.frame();
  g.lobby();
  g.pad();
  assert.deepEqual(g.slot(W, 25), [300, 4]);
  assert.equal(g.stashCalls(), 1);
});

test("without game_task's sites a stash is given back on the next pad read", () => {
  const g = boot({ quest: false });
  g.init(0, SAVE);
  g.setSlot(W, 24, 300, 4);
  g.setStashing(1);
  g.frame();
  assert.deepEqual(g.slot(W, 24), [0, 0]);
  g.pad();
  assert.deepEqual(g.slot(W, 24), [300, 4]);
});

// The town's window.

/** In town with 32 slots: P holds 100 + k, W's 24 to 31 hold 200 + k. */
function town() {
  const g = boot({ quest: false });
  for (let k = 0; k < 24; k++) g.setSlot(POUCH, k, 100 + k, 1);
  g.init(0, SAVE);
  for (let k = 24; k < 32; k++) g.setSlot(W, k, 200 + k, 2);
  return g;
}
const pItems = (g: ReturnType<typeof town>) =>
  Array.from({ length: 24 }, (_, k) => g.cpu.u16(POUCH + k * 4));
const range = (from: number, n: number) => Array.from({ length: n }, (_, k) => from + k);

test("▶ on a list's third page moves the window on by 8, and is kept from the game", () => {
  const g = town();
  assert.equal(g.header(2), 2);
  assert.equal(g.pad(RIGHT), 0, "kept from the game");
  assert.deepEqual(pItems(g), [...range(108, 16), ...range(224, 8)]);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8));
  assert.equal(g.header(2), 3, "the header counts the window's pages in");
  assert.equal(g.pad(RIGHT), 0, "kept while it's held");
  g.header(2);
  assert.equal(g.pad(0), 0);
  // At the last: the game goes round to the first page, the window back to 0.
  g.header(2);
  assert.equal(g.pad(RIGHT), RIGHT, "the game's");
  assert.deepEqual(pItems(g), range(100, 24));
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0));
});

test("◀ on a list's first page moves the window back, or round to the last", () => {
  const g = town();
  g.header(0);
  assert.equal(g.pad(LEFT), LEFT, "the game goes round to its third page");
  assert.deepEqual(pItems(g), [...range(108, 16), ...range(224, 8)]);
  g.header(0);
  g.pad(0);
  g.header(0);
  assert.equal(g.pad(LEFT), 0, "kept from the game");
  assert.deepEqual(pItems(g), range(100, 24));
  g.pad(0);
  // ◀ elsewhere, ▶ elsewhere, and a page turn with no list: the game's.
  g.header(1);
  assert.equal(g.pad(LEFT | RIGHT), LEFT | RIGHT);
  g.pad(0);
  assert.equal(g.pad(RIGHT), RIGHT);
  assert.deepEqual(pItems(g), range(100, 24));
});

test("what the game does to P in the window lands in W", () => {
  const g = town();
  g.header(2);
  g.pad(RIGHT);
  g.setSlot(POUCH, 20, 5, 5); // slot 28
  g.setSlot(POUCH, 0, 0, 0); // slot 8
  g.header(2);
  g.pad(0);
  g.header(2);
  g.pad(RIGHT);
  assert.deepEqual(g.slot(W, 28), [5, 5]);
  assert.deepEqual(g.slot(W, 8), [0, 0]);
  assert.deepEqual(g.slot(POUCH, 8), [0, 0]);
});

test("the window goes back to 0 once the hunter is free in town, or a quest loads", () => {
  const g = town();
  g.header(2);
  g.pad(RIGHT);
  g.town(0x17); // the box is open
  g.pad(0);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8), "a list hidden by the box isn't closed");
  g.town(0);
  g.header(1);
  g.pad(0);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8), "nor one still shown");
  g.town(0);
  g.pad(0);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0));
  assert.deepEqual(pItems(g), range(100, 24));
  g.header(2);
  g.pad(RIGHT);
  g.load(0);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "accepting a quest");
  assert.deepEqual(pItems(g), range(100, 24));
  for (let k = 24; k < 32; k++) assert.deepEqual(g.slot(W, k), [200 + k, 2]);
});

test("the header takes only its own call, unhandled; 24 slots have no window", () => {
  const g = town();
  assert.equal(g.header(2, { site: 3 }), 2);
  assert.equal(g.pad(RIGHT), RIGHT, "another call's isn't a list");
  g.pad(0);
  assert.equal(g.header(2, { handled: 1 }), 2);
  assert.equal(g.pad(RIGHT), RIGHT);
  const g24 = boot({ slots: 24, quest: false });
  g24.init(0, SAVE);
  g24.header(2);
  assert.equal(g24.pad(RIGHT), RIGHT);
  assert.equal(g24.cpu.u32(ORI) >>> 0, oriAt(0));
});

test("rf_pouch_home puts the window back at 0, and does nothing there", () => {
  const g = town();
  const home = () => g.cpu.call(g.symbol("rf_pouch_home"), []);
  home();
  assert.equal(g.flushes(), 2, "only init's flush");
  g.header(2);
  g.pad(RIGHT);
  home();
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0));
  assert.deepEqual(pItems(g), range(100, 24));
});

const WINDOW = saved("pouch_window");

test("a save keeps the window's place, and loading puts P's slots back there", () => {
  const g = town();
  g.header(2);
  g.pad(RIGHT);
  assert.equal(g.cpu.u8(WINDOW), 8);
  // Saved with the window on: P holds slots 8 to 31, the last of them changed since.
  g.setSlot(POUCH, 23, 9, 9);
  g.init(0, SAVE);
  assert.equal(g.cpu.u8(WINDOW), 0);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0));
  assert.deepEqual(g.slot(W, 31), [9, 9]);
  assert.deepEqual(pItems(g), range(100, 24));
  for (let k = 24; k < 31; k++) assert.deepEqual(g.slot(W, k), [200 + k, 2]);
});

test("a window off a page loads as 0", () => {
  for (const at of [5, 32]) {
    const g = town();
    g.cpu.setU8(WINDOW, at);
    g.setSlot(POUCH, 0, 7, 7);
    g.init(0, SAVE);
    assert.deepEqual(g.slot(W, 0), [7, 7], `window ${at}`);
    assert.equal(g.cpu.u8(WINDOW), 0);
  }
});

test("a window past fewer slots loads where it was, and what's past the pouch comes in", () => {
  const BOX = SAVE + 0x3428;
  // Saved with 48 slots and the window at 16 (P holds 16 to 39), loaded with 32.
  const g = boot({ quest: false });
  for (let k = 0; k < 48; k++) g.setSlot(W, k, 100 + k, 1);
  for (let k = 0; k < 24; k++) g.setSlot(POUCH, k, 100 + 16 + k, 2);
  g.cpu.setU8(WINDOW, 16);
  g.init(0, SAVE);
  for (let k = 0; k < 16; k++) assert.deepEqual(g.slot(W, k), [100 + k, 1], `slot ${k} left`);
  for (let k = 16; k < 32; k++) assert.deepEqual(g.slot(W, k), [100 + k, 2], `slot ${k} from P`);
  // 32 to 39 from P, then 40 to 47: none twice, all in the box.
  const box = Array.from({ length: 16 }, (_, k) => g.slot(BOX, k));
  assert.deepEqual(box, [...range(132, 8).map((i) => [i, 2]), ...range(140, 8).map((i) => [i, 1])]);
  assert.deepEqual(pItems(g), range(100, 24));
});

test("the START menu's Items and Combine have the window at 0 and the bounds at the slots", () => {
  for (const entry of [0, 1]) {
    startEntry(entry);
  }
});

function startEntry(entry: number) {
  const g = town();
  const run = (cursor = entry) => {
    g.cpu.setU32(MENU, HUD);
    g.cpu.setU32(MENU + 4, cursor);
    g.cpu.setU32(MENU + 24, RF.RF_MENU_VILLAGE! * 4 + RF.RF_MENU_RUN!);
    g.cpu.setU32(MENU + 28, 0x08900000);
    g.cpu.setU32(MENU + 32, 0);
    g.hook(8, MENU);
  };
  g.header(2);
  g.pad(RIGHT);
  g.pad(0);
  run();
  g.pad(0);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "the window at 0");
  for (const { at, game } of EBOOT) {
    assert.notEqual(g.cpu.u32(at) >>> 0, game >>> 0, `0x${at.toString(16)} at the slots`);
  }
  // No paging or seeking meanwhile: the game's list pages through the slots itself.
  run();
  g.header(2);
  assert.equal(g.pad(RIGHT), RIGHT);
  g.ask(ROOM_FN, 230);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0));
  // Another entry, or none: back to the game's bounds.
  run(2);
  g.pad(0);
  for (const { at, game } of EBOOT) {
    if ((game & 0xffff) !== 3) assert.equal(g.cpu.u32(at) >>> 0, game >>> 0);
  }
}

test("Take Out's box slot moves the window to the pouch's first slot with it, or a free one", () => {
  const g = town(); // P 100 to 123, W 24 to 31 hold 224 to 231
  const take = (slot: number) => {
    g.cpu.setU32(MENU, 0x09f04000);
    g.cpu.setU32(MENU + 4, slot);
    g.cpu.setU32(MENU + 24, 12);
    g.cpu.setU32(MENU + 28, TAKE_FN);
    g.cpu.setU32(MENU + 32, 0);
    g.hook(8, MENU);
  };
  g.setSlot(SAVE + 0x3428, 5, 229, 3);
  take(5);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8), "item 229 is in slot 29");
  g.setSlot(SAVE + 0x3428, 6, 0, 0);
  take(6);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8), "an empty box slot: nothing");
  g.setSlot(SAVE + 0x3428, 7, 104, 1);
  take(7);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "item 104 is in slot 4");
  // The window past page 1, a free slot before it and in it: the pouch's first free
  // one wins, as the game's own search of P then lands there.
  take(5); // the window from 8 again
  g.setSlot(W, 2, 0, 0); // slot 2, page 1: free
  g.setSlot(POUCH, 1, 0, 0); // P's 1 is slot 9, free in the window
  g.setSlot(SAVE + 0x3428, 8, 999, 1);
  take(8);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "item 999: the first free slot, 2");
  // Two stacks of what a take tops up, the first outside the window: the pouch's
  // first, not the window's.
  take(5); // the window from 8 again
  g.setSlot(W, 3, 224, 5); // slot 3, page 1
  g.setSlot(SAVE + 0x3428, 9, 224, 2);
  take(9);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "item 224: the first stack, slot 3");
  assert.deepEqual(g.slot(POUCH, 3), [224, 5], "the window holds the stack");
});

/** The game's sort called: `sort(menu, from_save)`. */
const sortCall = (g: ReturnType<typeof boot>, fromSave: number) => {
  g.cpu.setU32(MENU, 0x09f05000);
  g.cpu.setU32(MENU + 4, fromSave);
  g.cpu.setU32(MENU + 24, 12);
  g.cpu.setU32(MENU + 28, SORT_FN);
  g.cpu.setU32(MENU + 32, 0);
  g.hook(8, MENU);
};
const slots = (g: ReturnType<typeof boot>, base: number, n: number) =>
  Array.from({ length: n }, (_, k) => g.slot(base, k));

test("a sort in town sorts every slot: from P where the game sorts P, and P from the window after", () => {
  for (const fromSave of [1, 0]) {
    const g = boot({ quest: false });
    g.init(0, SAVE);
    g.pad();
    // P (the window at 0): a gap and items out of order; W's tail: more, with a gap.
    g.setSlot(POUCH, 0, 30, 2);
    g.setSlot(POUCH, 2, 7, 5);
    g.setSlot(POUCH, 5, 30, 9);
    g.setSlot(W, 26, 3, 1);
    g.setSlot(W, 31, 7, 10);
    // The game sorting W reads W, so it holds the window as P does.
    if (!fromSave)
      for (let k = 0; k < 24; k++) g.setSlot(W, k, ...(g.slot(POUCH, k) as [number, number]));
    sortCall(g, fromSave);
    const want = [
      [3, 1],
      [7, 10],
      [7, 5],
      [30, 9],
      [30, 2],
    ];
    assert.deepEqual(
      slots(g, W, 5),
      want,
      `from ${fromSave ? "P" : "W"}: by item, the bigger stack first`,
    );
    for (let k = 5; k < 33; k++) assert.deepEqual(g.slot(W, k), [0, 0], `slot ${k} empty`);
    assert.deepEqual(slots(g, POUCH, 5), want, "P holds the window");
  }
});

test("a sort in a quest sorts W, and the hunter's selected slots follow their items", () => {
  const HUNTER = 0x09f06000;
  const g = boot();
  g.init(0, SAVE);
  g.frame(); // the quest's HUD
  g.cpu.setU32(HUD + 0x530, HUNTER);
  g.setSlot(W, 0, 30, 2);
  g.setSlot(W, 3, 7, 5);
  g.setSlot(W, 28, 3, 1);
  g.cpu.setU16(HUNTER + 0x648, 28); // on the item bar: slot 28's
  g.cpu.setU16(HUNTER + 0x686, 0);
  g.cpu.setU8(HUNTER + 0x5f6, 0xff); // none
  const p = slots(g, POUCH, 24);
  sortCall(g, 0);
  assert.deepEqual(slots(g, W, 4), [
    [3, 1],
    [7, 5],
    [30, 2],
    [0, 0],
  ]);
  assert.equal(g.cpu.u16(HUNTER + 0x648), 0, "item 3 is now first");
  assert.equal(g.cpu.u16(HUNTER + 0x686), 2, "item 30 is now third");
  assert.equal(g.cpu.u8(HUNTER + 0x5f6), 0xff, "none stays none");
  assert.deepEqual(slots(g, POUCH, 24), p, "P, the pouch at departure, is left");
});

test("a sort squeezes out a slot with none of its item, as the game's tidy does", () => {
  const g = boot({ quest: false });
  g.init(0, SAVE);
  g.pad();
  g.setSlot(POUCH, 0, 30, 2);
  g.setSlot(POUCH, 1, 16, 0); // none left
  g.setSlot(W, 26, 3, 1);
  sortCall(g, 1);
  assert.deepEqual(slots(g, W, 3), [
    [3, 1],
    [30, 2],
    [0, 0],
  ]);
});

test("with 24 slots a sort is the game's alone", () => {
  const g = boot({ slots: 24, quest: false });
  g.init(0, SAVE);
  g.setSlot(POUCH, 0, 30, 2);
  g.setSlot(POUCH, 1, 7, 5);
  sortCall(g, 1);
  assert.deepEqual(slots(g, POUCH, 2), [
    [30, 2],
    [7, 5],
  ]);
});

test("a shop's room moves the window to the item, or to a free slot", () => {
  const g = town(); // P 100 to 123, W 24 to 31 hold 224 to 231
  g.ask(ROOM_FN, 105);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "in the window: stays");
  g.ask(ROOM_FN, 230);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8), "slot 30: the window from 8");
  assert.deepEqual(pItems(g), [...range(108, 16), ...range(224, 8)]);
  g.ask(ROOM_FN, 103);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "slot 3: back to 0");
  // Not held, the window full: the first free slot, 26.
  g.setSlot(W, 26, 0, 0);
  g.pad(0);
  g.ask(ROOM_FN, 77);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8));
  assert.deepEqual(g.slot(POUCH, 18), [0, 0]);
  // A free slot in the window, or nowhere free: stays.
  g.setSlot(POUCH, 1, 0, 0);
  g.ask(ROOM_FN, 78);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8), "slot 9 is free");
  g.setSlot(POUCH, 1, 109, 1);
  g.setSlot(POUCH, 18, 226, 1);
  g.ask(ROOM_FN, 79);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8), "full");
  // has_free with a free slot only outside the window: there; another function: nothing.
  g.pad(0);
  g.setSlot(POUCH, 18, 120, 1); // slot 26
  g.setSlot(W, 2, 0, 0);
  g.ask(0x08900000, 100);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8));
  g.ask(FREE_FN, 0x09999999);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "slot 2 is free");
  assert.deepEqual(g.slot(W, 26), [120, 1], "the window's edit kept");
  const g24 = boot({ slots: 24, quest: false });
  g24.init(0, SAVE);
  g24.ask(ROOM_FN, 5);
  assert.equal(g24.cpu.u32(ORI) >>> 0, oriAt(0));
});

test("in a quest the shop's calls leave the window, and count and spend are the game's", () => {
  const g = boot();
  g.init(0, SAVE);
  g.setSlot(W, 30, 55, 1);
  assert.equal(g.ask(COUNT_FN, 55).handled, 0);
  g.ask(ROOM_FN, 55);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0));
  assert.deepEqual(g.ask(SPEND_FN, 55, 1), { handled: 0, result: 0, amount: 1 });
  assert.deepEqual(g.slot(W, 30), [55, 1]);
});

test("in town a count with the box's after it is of every slot, and leaves the window", () => {
  const g = town(); // P 100 to 123, W 24 to 31 hold 224 to 231 (2 each)
  g.setSlot(W, 29, 105, 7); // a second stack of 105, outside the window
  g.setSlot(POUCH, 6, 230, 3); // slot 6 in the window, of 230 too
  assert.deepEqual(g.ask(COUNT_FN, 105), { handled: 1, result: 8, amount: 0 });
  assert.deepEqual(g.ask(COUNT_FN, 230), { handled: 1, result: 5, amount: 0 });
  assert.deepEqual(g.ask(COUNT_FN, 77), { handled: 1, result: 0, amount: 0 });
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0), "the window stays");
  // With the window moved on, its slots are read from P.
  g.ask(ROOM_FN, 231);
  assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(8));
  g.setSlot(POUCH, 22, 230, 4); // P's 22 is slot 30
  assert.deepEqual(g.ask(COUNT_FN, 230), { handled: 1, result: 7, amount: 0 });
  // 24 slots: the game's.
  const g24 = boot({ slots: 24, quest: false });
  g24.init(0, SAVE);
  assert.equal(g24.ask(COUNT_FN, 5).handled, 0);
});

test("the smithy's spend takes what the save's first stack lacks from the other slots, then the box", () => {
  const g = town(); // P 100 to 123 (1 each), W 24 to 31 hold 224 to 231 (2 each)
  g.setSlot(POUCH, 4, 104, 3);
  // Enough in the first stack: the game's call as it was.
  assert.deepEqual(g.ask(SPEND_FN, 104, 2), { handled: 0, result: 0, amount: 2 });
  // Short: the rest from the other stacks, P's later one and W's past the window.
  g.setSlot(POUCH, 9, 104, 2);
  g.setSlot(W, 25, 104, 4);
  assert.deepEqual(g.ask(SPEND_FN, 104, 7), { handled: 0, result: 0, amount: 3 });
  assert.deepEqual(g.slot(POUCH, 4), [104, 3], "the game takes the first stack's");
  assert.deepEqual(g.slot(POUCH, 9), [0, 0]);
  assert.deepEqual(g.slot(W, 25), [104, 2]);
  // More than the pouch has: the game takes the first stack's, the box the rest.
  assert.deepEqual(g.ask(SPEND_FN, 104, 9), { handled: 0, result: 0, amount: 7 });
  assert.deepEqual(g.slot(W, 25), [0, 0]);
  // None in the save's 24: all from past the window, the game then taking nothing.
  assert.deepEqual(g.ask(SPEND_FN, 230, 1), { handled: 0, result: 0, amount: 0 });
  assert.deepEqual(g.slot(W, 30), [230, 1]);
  // 24 slots: the game's.
  const g24 = boot({ slots: 24, quest: false });
  g24.init(0, SAVE);
  assert.deepEqual(g24.ask(SPEND_FN, 5, 4), { handled: 0, result: 0, amount: 4 });
});

/** The game's no_bullets: 1 unless one of P's 24 slots holds the item it fires. */
const firing = (g: ReturnType<typeof boot>, item: number) =>
  g.cpu.native.set(NO_BULLETS_FN, () =>
    range(0, 24).some((k) => g.slot(POUCH, k)[0] === item) ? 0 : 1,
  );

test("the town's no bullets warning looks in every slot, and leaves the window", () => {
  for (const slots of [32, 40, 48]) {
    const g = boot({ slots, quest: false });
    g.init(0, SAVE);
    for (const k of range(0, 24)) g.setSlot(POUCH, k, 100 + k, 1);
    for (const k of range(24, slots - 24)) g.setSlot(W, k, 200 + k, 2);
    for (const k of range(0, slots)) {
      firing(g, k < 24 ? 100 + k : 200 + k);
      const { handled, result } = g.ask(NO_BULLETS_FN, 0);
      assert.deepEqual([handled, result], [1, 0], `slot ${k} of ${slots}`);
      assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(0));
    }
    assert.deepEqual(pItems(g), range(100, 24), "P as it was");
    firing(g, 77);
    assert.deepEqual(g.ask(NO_BULLETS_FN, 0), { handled: 1, result: 1, amount: 0 });
    // From a window moved on, slots before it count, and it stays there.
    g.ask(ROOM_FN, 200 + slots - 1);
    firing(g, 100);
    assert.equal(g.ask(NO_BULLETS_FN, 0).result, 0);
    assert.equal(g.cpu.u32(ORI) >>> 0, oriAt(slots - 24));
  }
  // 24 slots: the game's.
  const g24 = boot({ slots: 24, quest: false });
  g24.init(0, SAVE);
  assert.equal(g24.ask(NO_BULLETS_FN, 0).handled, 0);
  // Each slot asked about once where the windows don't overlap.
  const g = boot({ slots: 48, quest: false });
  g.init(0, SAVE);
  firing(g, 77);
  g.ask(NO_BULLETS_FN, 0);
  assert.equal(g.cpu.calls.filter((c) => c.address === NO_BULLETS_FN).length, 2);
});

// The finder, on code made up for it.

const BASE = 0x09a60000;
const lui = (rt: number, imm: number) => (0x3c000000 | (rt << 16) | imm) >>> 0;
const addu = (rd: number, rs: number, rt: number) =>
  ((rs << 21) | (rt << 16) | (rd << 11) | 0x21) >>> 0;
const lhu = (rt: number, offset: number, base: number) =>
  (0x94000000 | (base << 21) | (rt << 16) | (offset & 0xffff)) >>> 0;
const lh = (rt: number, offset: number, base: number) =>
  (0x84000000 | (base << 21) | (rt << 16) | (offset & 0xffff)) >>> 0;
const addiu = (rt: number, rs: number, imm: number) =>
  (0x24000000 | (rs << 21) | (rt << 16) | (imm & 0xffff)) >>> 0;

const code = (words: number[]) => {
  const buf = Buffer.alloc((words.length + 8) * 4);
  words.forEach((w, k) => buf.writeUInt32LE(w, (k + 8) * 4));
  return { buf, segment: { offset: 0, vaddr: BASE, size: buf.length } };
};
const at = (k: number) => BASE + (k + 8) * 4;

test("findWLoads finds each load of W with its lui", () => {
  const found = findWLoads(
    code([
      lui(2, 7),
      addu(3, 4, 3),
      addu(2, 3, 2),
      lhu(3, -0x515a, 2),
      lui(3, 7),
      addu(3, 7, 3),
      lh(2, -0x5158, 3),
      lhu(3, -0x5100, 2), // another field
    ]),
  );
  assert.deepEqual(found, [
    { load: at(3), lui: at(0) },
    { load: at(6), lui: at(4) },
  ]);
});

test("findWLoads refuses a load it can't trace to its lui", () => {
  const cases: [string, number[]][] = [
    ["has no addu", [lhu(3, -0x515a, 2)]],
    ["has no addu", [addu(2, 3, 2), addiu(2, 0, 1), lhu(3, -0x515a, 2)]],
    ["has no lui 7", [lui(2, 6), addu(2, 3, 2), lhu(3, -0x515a, 2)]],
    ["is read before its addu", [lui(2, 7), addiu(5, 2, 0), addu(2, 3, 2), lhu(3, -0x515a, 2)]],
    ["is overwritten", [lui(2, 7), lui(2, 5), addu(2, 3, 2), lh(3, -0x5158, 2)]],
  ];
  for (const [why, words] of cases) {
    const found = findWLoads(code(words));
    assert.equal(typeof found, "string", why);
    assert.match(found as string, new RegExp(why));
  }
});

test("movePouch moves pouch_slot's offset and each load, once", () => {
  const ORI = 0x088568a0;
  const COMBINE = 0x088a0000;
  const eboot = elfWith(
    [
      [ORI, 0x3421aea6],
      [COMBINE, 0x54430003],
      [COMBINE + 4, 0x248243c8],
      [COMBINE + 8, 0x0e215a21],
      [0x088d8148, lui(2, 7)],
      [0x088d8154, lhu(3, -0x515a, 2)],
    ],
    { vaddr: 0x08850000, size: 0x90000 },
  );
  const task = Buffer.alloc(0x40);
  task.writeUInt32LE(lui(3, 7), 0x10);
  task.writeUInt32LE(lh(2, -0x5158, 3), 0x18);
  task.writeUInt32LE(0x24050810, 0x20);
  const sites: PouchSites = {
    ori: ORI,
    eboot: { loads: [{ load: 0x088d8154, lui: 0x088d8148 }], bounds: [] },
    gameTask: { loads: [{ load: BASE + 0x18, lui: BASE + 0x10 }], bounds: [] },
    wide: [{ at: BASE + 0x20, from: 0x24050810, to: 0x240508d0 }],
    combine: COMBINE,
    stashing: STASHING,
    restore: { call: 0, target: 0 },
    unlend: [],
    header: { call: 0, target: 0 },
  };
  const word = (vaddr: number) => eboot.readUInt32LE(segmentOffset(codeSegment(eboot)!)(vaddr));
  for (let pass = 0; pass < 2; pass++) {
    movePouch(eboot, task, BASE, sites);
    assert.equal(word(ORI), 0x34210000 | (POUCH_AT & 0xffff));
    assert.deepEqual(
      [0, 4, 8].map((k) => word(COMBINE + k)),
      [0, 0, 0x0e215a21],
      "START's Combine always calls pouch_slot",
    );
    assert.equal(word(0x088d8148), lui(2, 6));
    assert.equal(word(0x088d8154), lhu(3, POUCH_AT - 0x60000, 2));
    assert.equal(task.readUInt32LE(0x10), lui(3, 6));
    assert.equal(task.readUInt32LE(0x18), lh(2, POUCH_AT - 0x60000 + 2, 3));
    assert.equal(task.readUInt32LE(0x20), 0x240508d0);
  }
});

test("pouchSlots takes a multiple of 8 from 24 to 48, or 0 for the perks'", () => {
  for (const slots of [16, 28, 56]) {
    const part = pouchSlots(slots).prepare({} as never);
    assert.equal(typeof part, "string", String(slots));
  }
});

// The finder on the EU disc.

const EU = realDisc("EU");
let eu: GameData | undefined;
async function euGame(): Promise<GameData> {
  if (!eu) {
    const overlay = openDisc(EU.path);
    eu = await loadGame(overlay, new PatchableImage(overlay).iso);
  }
  return eu;
}

/** EU's game with an EBOOT word, or a game_task one, changed. */
function changed(game: GameData, file: "eboot" | "gameTask", vaddr: number, w: number): GameData {
  if (file === "eboot") {
    const eboot = Buffer.from(game.eboot);
    eboot.writeUInt32LE(w >>> 0, segmentOffset(codeSegment(eboot)!)(vaddr));
    return { ...game, eboot };
  }
  const { ovl } = game.gameTask;
  const buf = Buffer.from(ovl.reader.buf);
  buf.writeUInt32LE(w >>> 0, vaddr - ovl.loadBase);
  return {
    ...game,
    gameTask: { ...game.gameTask, ovl: { ...ovl, reader: { ...ovl.reader, buf } } as never },
  };
}

test("findPouchSites finds EU's pouch code", { skip: EU.skip }, async () => {
  const found = findPouchSites(await euGame());
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.ori, 0x088568a0);
  assert.equal(found.stashing, 0x08855410);
  assert.deepEqual(found.unlend, [
    { call: 0x08874da8, target: UNLEND_FN },
    { call: 0x08874d8c, target: UNLEND_SCHOOL_FN },
  ]);
  assert.equal(found.combine, 0x08817360);
  assert.deepEqual(found.header, { call: 0x088199f0, target: HEADER });
  assert.equal(found.eboot.loads.length, POUCH_LOADS.eboot);
  assert.equal(found.gameTask.loads.length, POUCH_LOADS.gameTask);
  assert.equal(found.eboot.bounds.length, POUCH_BOUNDS.eboot);
  assert.equal(found.gameTask.bounds.length, POUCH_BOUNDS.gameTask);
  for (const bound of [
    0x08817c40, 0x08817f8c, 0x08856884, 0x088199e8, 0x08828aac, 0x088d7b64, 0x088d8300,
  ]) {
    assert.ok(found.eboot.bounds.includes(bound), bound.toString(16));
  }
  assert.deepEqual(
    found.gameTask.bounds,
    [
      0x09a658a0, 0x09a658b8, 0x09a680ec, 0x09a76c48, 0x09a9a1e0,
      // The picks (a Melynx's steal), then the delivery list's check, build, count and value.
      0x09af44b0, 0x09b38820, 0x09b61928, 0x09b61b08, 0x09b61bf0, 0x09b62834, 0x09b6288c,
    ],
  );
  // Left at 24: P as well as W, the 24-slot stack copy.
  for (const left of [0x08829350, 0x08819810]) {
    assert.ok(!found.eboot.bounds.includes(left), left.toString(16));
  }
  // The delivery list's table moves to +0x810, its object grows to 0x8D0, the picks' frames by 0x60.
  assert.deepEqual(
    found.wide.map(({ at, from, to }) => [at, from, to]),
    [
      [0x09ab219c, 0x24050810, 0x240508d0],
      [0x09ab21c4, 0x24060810, 0x240608d0],
      [0x09ab21c8, 0x24040810, 0x240408d0],
      [0x09b61aa4, 0x0080a021, 0x2494007a],
      [0x09b62820, 0x94830796, 0x94830810],
      [0x09b62858, 0x94870796, 0x94870810],
      [0x09b62874, 0x84860798, 0x84860812],
      [0x09b62534, 0x24540796, 0x24540810],
      [0x09af4340, 0x27bdff80, 0x27bdff20],
      [0x09af4550, 0x27bd0080, 0x27bd00e0],
      [0x09b38708, 0x27bdff70, 0x27bdff10],
      [0x09b388c8, 0x27bd0090, 0x27bd00f0],
    ],
  );
});

test(
  "findShopSites finds EU's count, room, has_free and the town's calls to them",
  { skip: EU.skip },
  async () => {
    const found = findShopSites(await euGame());
    assert.ok(typeof found !== "string", String(found));
    assert.equal(found.count, COUNT_FN);
    assert.equal(found.room, ROOM_FN);
    assert.equal(found.free, FREE_FN);
    assert.equal(found.take, TAKE_FN);
    assert.equal(found.sort, SORT_FN);
    assert.equal(found.spend, SPEND_FN);
    assert.equal(found.noBullets, NO_BULLETS_FN);
    assert.deepEqual(found.ebootCalls, [
      { call: 0x0881cc54, target: SORT_FN },
      { call: 0x0881dc80, target: SORT_FN },
      { call: 0x0881dee4, target: SORT_FN },
      ...[0x08838164, 0x0885c79c, 0x0885e0ec, 0x0885e114].map((call) => ({
        call,
        target: COUNT_FN,
      })),
    ]);
    assert.deepEqual(found.calls, [
      ...[0x09a7f828, 0x09add150, 0x09addd5c, 0x09ade948].map((call) => ({
        call,
        target: SORT_FN,
      })),
      { call: 0x09a65d64, target: ROOM_FN },
      { call: 0x09a7f994, target: ROOM_FN },
      { call: 0x09a9f8b0, target: ROOM_FN },
      { call: 0x09a65ae4, target: FREE_FN },
      { call: 0x09a7efb4, target: FREE_FN },
      { call: 0x09adda10, target: TAKE_FN },
      { call: 0x09ae3290, target: TAKE_FN },
      ...[
        0x09a67c68, 0x09a831b0, 0x09a84930, 0x09a8511c, 0x09a91e3c, 0x09a97eb0, 0x09a9e2ec,
        0x09aa4924,
      ].map((call) => ({ call, target: COUNT_FN })),
      ...[0x09aa5b10, 0x09aa5bac, 0x09aa5c20, 0x09aa5c5c, 0x09aa840c, 0x09aa849c].map((call) => ({
        call,
        target: SPEND_FN,
      })),
      { call: 0x09a867b8, target: NO_BULLETS_FN },
      { call: 0x09a8e330, target: NO_BULLETS_FN },
    ]);
  },
);

test("findShopSites says why on a game whose code differs", { skip: EU.skip }, async () => {
  const game = await euGame();
  const lobby = (vaddr: number, w: number): GameData => {
    const { ovl } = game.lobbyTask;
    const buf = Buffer.from(ovl.reader.buf);
    buf.writeUInt32LE(w >>> 0, vaddr - ovl.loadBase);
    return {
      ...game,
      lobbyTask: { ...game.lobbyTask, ovl: { ...ovl, reader: { ...ovl.reader, buf } } as never },
    };
  };
  const cases: [string, GameData][] = [
    ["isn't an ELF", { ...game, eboot: Buffer.alloc(16) }],
    ["count, room and has_free don't match", changed(game, "eboot", 0x0885aef0, 0)],
    ["count, room and has_free don't match", changed(game, "eboot", 0x0885af4c, 0)],
    ["count, room and has_free don't match", changed(game, "eboot", 0x08852e0c, 0)],
    ["calls to the pouch's room don't match", lobby(0x09a9f8b0, 0)],
    ["calls to the pouch's has_free don't match", lobby(0x09a7efb4, 0)],
    ["Take Out doesn't match", lobby(0x09adda10, 0)],
    ["Take Out doesn't match", lobby(0x09ae7e44, 0)],
    ["item panels don't match", lobby(0x09a67c68, 0)],
    ["item panels don't match", lobby(0x09a67c7c, 0)],
    ["counts with the box's don't match", changed(game, "eboot", 0x0885e100, 0)],
    ["smithy spend doesn't match", lobby(0x09aa5cec, 0)],
    ["smithy spend doesn't match", lobby(0x09aa5c5c, 0)],
    ["check for bullets doesn't match", changed(game, "eboot", 0x088da278, 0)],
    ["check for bullets doesn't match", lobby(0x09a8e330, 0)],
    ["sort of the pouch doesn't match", changed(game, "eboot", 0x088292b4, 0)],
    ["sort of the pouch doesn't match", changed(game, "eboot", 0x0881dc80, 0)],
    ["sort of the pouch doesn't match", lobby(0x09ade948, 0)],
  ];
  for (const [why, g] of cases) {
    const found = findShopSites(g);
    assert.equal(typeof found, "string", why);
    assert.match(found as string, new RegExp(why), why);
  }
});

test("findPouchSites says why on a game whose code differs", { skip: EU.skip }, async () => {
  const game = await euGame();
  const cases: [string, GameData][] = [
    ["isn't an ELF", { ...game, eboot: Buffer.alloc(16) }],
    ["pouch_slot doesn't match", changed(game, "eboot", 0x08856884, slti(2, 5, 0x1a))],
    ["stash test doesn't match", changed(game, "eboot", 0x0885541c, 0x30420020)],
    ["after a lent one doesn't match", changed(game, "eboot", 0x0887eb30, 0)],
    ["after a lent one doesn't match", changed(game, "eboot", 0x0887eaa0, 0)],
    ["after a lent one doesn't match", changed(game, "eboot", 0x08874d8c, 0)],
    ["has no lui 7", changed(game, "eboot", 0x088d8148, lui(2, 5))],
    ["has no lui 7", changed(game, "gameTask", 0x09a6594c, lui(2, 5))],
    ["loads of the pouch don't match", changed(game, "eboot", 0x088d8154, lhu(3, -0x5100, 2))],
    ["0x88568ac isn't found", changed(game, "eboot", 0x088568c0, addu(18, 5, 0))],
    ["0x9a68028 isn't found", changed(game, "gameTask", 0x09a68048, addu(17, 5, 0))],
    ["0x88568f8 isn't one", changed(game, "eboot", 0x088568f8, slti(2, 17, 0x30))],
    ["START Combine doesn't match", changed(game, "eboot", 0x08817358, 0x30420100)],
    ["START Combine doesn't match", changed(game, "eboot", 0x08817364, 0x248243c0)],
    ["pages don't match", changed(game, "eboot", 0x088199e8, li(7, 4))],
    ["bounds don't match", changed(game, "eboot", 0x08817f8c, slti(2, 5, 0x10))],
    ["bounds don't match", changed(game, "eboot", 0x08828aac, li(7, 0x10))],
    ["0x9b61a80 isn't found", changed(game, "gameTask", 0x09b61b50, addu(3, 18, 0))],
    ["0x9af4340 isn't found", changed(game, "gameTask", 0x09af4474, addu(2, 2, 0))],
    // The delivery list: its tail, its draw and the tail's vtable.
    ["delivery list doesn't match", changed(game, "gameTask", 0x09b6282c, addu(2, 2, 0))],
    ["delivery list doesn't match", changed(game, "gameTask", 0x09b62534, 0x24540798)],
    ["delivery list doesn't match", changed(game, "gameTask", 0x09b628c4, lui(3, 0x89c))],
    // Its class: the factory's vtable, or one of its sizes.
    ["list's object doesn't match", changed(game, "gameTask", 0x09ab21e8, 0x24422000)],
    ["list's object doesn't match", changed(game, "gameTask", 0x09ab21c4, 0x24060800)],
    // A pick's frame that doesn't close as it opens.
    ["random picks of a pouch slot don't match", changed(game, "gameTask", 0x09b388c8, 0x27bd0080)],
  ];
  for (const [why, g] of cases) {
    const found = findPouchSites(g);
    assert.equal(typeof found, "string", why);
    assert.match(found as string, new RegExp(why), why);
  }
});

// Combine's draw is compiled another way on JP: other registers and branch distances.
for (const [region, combine, bounds] of [
  ["US", 0x08817360, [0x08817c40, 0x08817f8c]],
  ["JP", 0x088180e4, [0x088187a8, 0x08818ae0]],
  ["FUC", 0x088180e4, [0x088187a8, 0x08818ae0]],
] as const) {
  const disc = realDisc(region);
  test(`${region}: findPouchSites finds START Combine's draw`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const found = findPouchSites(await loadGame(source, new PatchableImage(source).iso));
    assert.ok(typeof found !== "string", String(found));
    assert.equal(found.combine, combine);
    for (const bound of bounds) assert.ok(found.eboot.bounds.includes(bound), bound.toString(16));
  });
}
