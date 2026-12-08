import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import type { LoadedOverlay } from "../src/game/load.js";
import { FIRST_CALL_SITE, NO_SITE } from "../src/patches/game-hooks.js";
import { FLEX_WORDS, prepareApothecary, ROLL_CODE } from "../src/patches/perks-apothecary.js";
import { perksObjects } from "../src/patches/perks.js";
import { PERKS_OFF } from "./perks-externs.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const SAVE = 0x09999c60;
const CTRL = 0x09fff000;
const MENU = 0x09d10000;
const HUNTER = 0x09d30000;
const HUD = 0x09a04ba0;
const SITE = FIRST_CALL_SITE + 10;
/** The game's functions, as natives. */
const DISPATCH = 0x09aab210;
const HAS_SKILL = 0x088d6a1c;
const END = 0x09a677f8;
const STATE = 0x09a67778;
const DCACHE = 0x0890e070;
const ICACHE = 0x0890e080;
/** The code after the flex's rate check (EU 0x09AA4AC0), the game's and the blob's. */
const RATE = 0x09aa4ac0;
const GAME_CODE = [0x304400ff, 0x24030001, 0x54830006, 0x3c034000, 0x3c034059];
const BLOB_CODE = [0x1040000a, 0x00000000, 0xae020094, 0x10000007, 0xae0200d4];
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: 0xffffffff,
  rf_perks_apothecary: 1,
  rf_perks_apothecary_site: SITE,
  rf_perks_apothecary_end: END,
  rf_perks_apothecary_state: STATE,
  rf_perks_apothecary_rate: RATE,
  sceKernelDcacheWritebackAll: DCACHE,
  sceKernelIcacheInvalidateAll: ICACHE,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: 0x089cbbec,
  rf_show_message: 0x0883095c,
  rf_pad: 0,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_window: 0x0882fc50,
  rf_fill: 0x0882d8dc,
  rf_item_icon: 0x0882e2c0,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_reward_confirm: 0x4000,
  rf_perks_board: 1,
};
/** `struct rf_save_data`'s starter_perks, which hold the Apothecary's from bit 9, and its gates. */
const DATA = SAVE + 0x666e0;
const OWNED = DATA + 0x8d6;
const DRINKS = DATA + 0xaaa;
const HEALS = DATA + 0xaac;
const BIT = {
  hub: 9,
  swig: 10,
  swigRoll: 11,
  downInOne: 12,
  potions: 13,
  potionRoll: 14,
  bottomsUp: 15,
};
/** The hunter's fields. */
const GROUP = HUNTER + 0x298;
const ACTION = HUNTER + 0x299;
const ITEM = HUNTER + 0x694;
const PRESSED = HUNTER + 0x484;
const RUN = HUNTER + 0x49e;
const STAMINA = HUNTER + 0x55a;
const HP = HUNTER + 0x2e4;
const RED = HUNTER + 0x41c;
const MAX = HUNTER + 0x41e;
const RATE_A = HUNTER + 0x94;
const FLEX = 0x75;
const ITEMS = { potion: 7, megaPotion: 8, maxPotion: 0x1f, demondrug: 0xf, energyDrink: 0x22 };
const ITEMS_COOL_DRINK = 0x15;
const ANTIDOTE = 0xb;
const F = { base: 0x40000000, eating: 0x4059999a, quick: 0x40400000, quickEating: 0x40a33333 };

function game(externs: Record<string, number> = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, {
    ...EXTERNS,
    ...externs,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  cpu.setU32(CTRL + 4, 0);
  cpu.load(RATE, GAME_CODE);
  let eating = 0;
  const states: number[][] = [];
  cpu.native.set(DCACHE, () => 0);
  cpu.native.set(ICACHE, () => 0);
  cpu.native.set(HAS_SKILL, () => eating);
  // The dispatcher heals 30 for a Potion, 50 for a Mega Potion, raising the red bar with it.
  cpu.native.set(DISPATCH, (c) => {
    const item = c.u16(ITEM);
    const heal = item === ITEMS.potion ? 30 : item === ITEMS.megaPotion ? 50 : 0;
    const hp = Math.min(c.u16(MAX), c.u16(HP) + heal);
    c.setU16(HP, hp);
    if (c.u16(RED) < hp) c.setU16(RED, hp);
    return 0;
  });
  const record = (id: number) => (c: Cpu) => {
    states.push([id, c.reg[5]!, c.reg[6]!, c.reg[7]!]);
    c.setU8(ACTION, c.reg[6]!);
    return 0;
  };
  cpu.native.set(END, record(END));
  cpu.native.set(STATE, record(STATE));
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  // The fog of war has lifted from every region (blob/rf.h, regions_seen).
  cpu.setU16(SAVE + 0x666e0 + 3010, 0xffff);
  const hook = (n: number, arg: number) => cpu.call(blob.symbols.get(`rf_hook${n}`)!, [arg]);
  const own = (...bits: number[]) =>
    cpu.setU16(
      OWNED,
      bits.reduce((m, b) => m | (1 << b), 0),
    );
  /** A hook-8 call: whether the blob took it, and its answer; `taken` as if another callback had. */
  const call = (site: number, game: number, a1 = 0, taken = false) => {
    cpu.setU32(MENU, HUNTER);
    cpu.setU32(MENU + 4, a1);
    cpu.setU32(MENU + 24, site);
    cpu.setU32(MENU + 28, game);
    cpu.setU32(MENU + 32, taken ? 1 : 0);
    cpu.setU32(MENU + 36, taken ? 1 : 0);
    hook(8, MENU);
    return { handled: cpu.u32(MENU + 32), result: cpu.u32(MENU + 36) };
  };
  const frame = () => hook(0, HUD);
  /** The flex's first frame: the effect lands. */
  const drink = (item: number) => {
    states.length = 0;
    cpu.setU8(GROUP, 0);
    cpu.setU8(ACTION, FLEX);
    cpu.setU16(ITEM, item);
    return call(SITE, DISPATCH);
  };
  /** A frame of the flex after: the rate check. */
  const flexFrame = (taken = false) => call(SITE + 1, HAS_SKILL, 0xad, taken);
  const setEating = (on: boolean) => (eating = on ? 1 : 0);
  return { cpu, own, call, frame, drink, flexFrame, states, setEating };
}

test("the rate check's code is the blob's from the first quest frame, the game's answer before", () => {
  const g = game();
  assert.equal(g.flexFrame().result, 0, "the game's code: the game's answer");
  g.frame();
  assert.deepEqual(
    BLOB_CODE.map((_, k) => g.cpu.u32(RATE + k * 4)),
    BLOB_CODE,
  );
  g.cpu.setU8(ACTION, FLEX);
  g.cpu.setU16(ITEM, ITEMS.demondrug);
  assert.equal(g.flexFrame().result, F.base, "2.0 with no perks");
  assert.equal(g.flexFrame(true).result, F.base, "a rate, even when another callback took it");
  g.setEating(true);
  assert.equal(g.flexFrame().result, F.eating, "3.4 with Quick Eating");
  // Code that isn't the game's (another overlay) is left alone.
  g.cpu.load(RATE, [0, 0, 0, 0, 0]);
  g.frame();
  assert.equal(g.cpu.u32(RATE + 8), 0);
});

test("no site (a lean loader): the game's code and answers", () => {
  const g = game({ rf_perks_apothecary_site: NO_SITE });
  g.frame();
  assert.deepEqual(
    GAME_CODE.map((_, k) => g.cpu.u32(RATE + k * 4)),
    GAME_CODE,
  );
});

test("Quick Swig and Quick Potions: half as fast again, stacking with Quick Eating", () => {
  const g = game();
  g.frame();
  g.own(BIT.swig);
  g.drink(ITEMS.demondrug);
  assert.equal(g.flexFrame().result, F.quick);
  g.setEating(true);
  assert.equal(g.flexFrame().result, F.quickEating);
  g.drink(ITEMS.potion);
  assert.equal(g.flexFrame().result, F.eating, "a heal is on the other road");
  g.own(BIT.potions);
  assert.equal(g.flexFrame().result, F.quickEating);
  g.cpu.setU8(ACTION, 0x71);
  assert.equal(g.flexFrame().result, F.eating, "not the flex: the game's rate");
});

test("the roll perks: × rolls out of the flex, as × does with the weapon sheathed", () => {
  const g = game();
  g.frame();
  g.own(BIT.swig);
  g.drink(ANTIDOTE);
  g.cpu.setU32(PRESSED, 0x4000);
  assert.equal(g.flexFrame().result, F.quick, "Quick Swig alone: no roll");
  assert.equal(g.states.length, 0);
  g.own(BIT.swig, BIT.swigRoll);
  assert.equal(g.flexFrame().result, 0, "rolled: no rate");
  assert.deepEqual(g.states, [[STATE, 0, 8, 0]]);
  // The run held: the game's other roll, with 75 stamina.
  g.drink(ITEMS.energyDrink);
  g.cpu.setU16(RUN, 0x55);
  g.cpu.setU16(STAMINA, 74);
  assert.equal(g.flexFrame().result, F.quick, "too little stamina");
  g.cpu.setU16(STAMINA, 75);
  g.flexFrame();
  assert.deepEqual(g.states, [[STATE, 0, 0x1c, 4]]);
  // No × pressed: the flex goes on.
  g.drink(ANTIDOTE);
  g.cpu.setU32(PRESSED, 0);
  assert.equal(g.flexFrame().result, F.quick);
  assert.equal(g.states.length, 0);
});

test("the hub and Down in One end the flex as the effect lands", () => {
  const g = game();
  g.drink(ITEMS_COOL_DRINK);
  assert.equal(g.states.length, 0, "not owned");
  g.own(BIT.hub);
  g.drink(ITEMS_COOL_DRINK);
  assert.deepEqual(g.states, [[END, 0, 4, 0]]);
  g.drink(ITEMS.demondrug);
  assert.equal(g.states.length, 0, "the hub: Cool and Hot Drinks only");
  g.own(BIT.hub, BIT.swig, BIT.swigRoll, BIT.downInOne);
  for (const item of [ITEMS.demondrug, ITEMS.energyDrink, ANTIDOTE]) {
    g.drink(item);
    assert.deepEqual(g.states, [[END, 0, 4, 0]], `item ${item}`);
  }
  g.drink(ITEMS.potion);
  assert.equal(g.states.length, 0, "a heal is on the other road");
});

test("Bottoms Up: no flex after a Potion or Mega Potion, its health dripped in", () => {
  const g = game();
  g.own(BIT.potions, BIT.potionRoll, BIT.bottomsUp);
  g.cpu.setU16(MAX, 100);
  g.cpu.setU16(HP, 40);
  g.cpu.setU16(RED, 60);
  g.drink(ITEMS.potion);
  assert.deepEqual(g.states, [[END, 0, 4, 0]]);
  assert.equal(g.cpu.u16(HP), 40, "the heal held back");
  assert.equal(g.cpu.u16(RED), 60, "the red bar too");
  for (let k = 0; k < 3 * 10; k++) g.frame();
  assert.equal(g.cpu.u16(HP), 50, "a point every 3 frames");
  assert.equal(g.cpu.u16(RED), 60);
  for (let k = 0; k < 3 * 30; k++) g.frame();
  assert.equal(g.cpu.u16(HP), 70, "all 30, then no more");
  assert.equal(g.cpu.u16(RED), 70, "the red bar raised with it");
  // A faint drops what's left.
  g.drink(ITEMS.megaPotion);
  g.cpu.setU16(HP, 0);
  for (let k = 0; k < 30; k++) g.frame();
  assert.equal(g.cpu.u16(HP), 0);
  // Max Potion keeps its flex (and the roll).
  g.cpu.setU16(HP, 40);
  g.drink(ITEMS.maxPotion);
  assert.equal(g.states.length, 0);
  assert.equal(g.cpu.u16(HP), 40);
});

test("each road's uses are counted for its gates, on the flex only", () => {
  const g = game();
  for (const item of [ITEMS.demondrug, ITEMS.energyDrink, ANTIDOTE, ITEMS_COOL_DRINK])
    g.drink(item);
  g.drink(ITEMS.potion);
  g.drink(ITEMS.maxPotion);
  assert.equal(g.cpu.u16(DRINKS), 4);
  assert.equal(g.cpu.u16(HEALS), 2);
  g.cpu.setU8(ACTION, 0x71);
  g.call(SITE, DISPATCH);
  g.drink(0x2f); // a steak's effect, through the flex: no road
  assert.equal(g.cpu.u16(DRINKS) + g.cpu.u16(HEALS), 6);
});

/** A game_task with the EU flex and × branch at their addresses, and nothing else. */
function gameTask(edit?: (buf: Buffer, at: (vaddr: number) => number) => void): LoadedOverlay {
  const base = 0x09a5f200;
  const buf = Buffer.alloc(0x46000);
  const at = (vaddr: number) => vaddr - base;
  FLEX_WORDS.forEach((w, k) => buf.writeUInt32LE(w, at(0x09aa4a08) + k * 4));
  ROLL_CODE.forEach((w, k) => buf.writeUInt32LE(w, at(0x09a9a474) + k * 4));
  edit?.(buf, at);
  return { index: 0, ovl: { reader: { buf }, loadBase: base } } as unknown as LoadedOverlay;
}

test("prepareApothecary finds the flex's calls, its end, the rate check's code and set_state", () => {
  const found = prepareApothecary(gameTask(), HAS_SKILL);
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(
    found.calls.map(({ call, target }) => [call, target]),
    [
      [0x09aa4a6c, DISPATCH],
      [0x09aa4ab8, HAS_SKILL],
    ],
  );
  assert.deepEqual(found.externs, {
    rf_perks_apothecary: 1,
    rf_perks_apothecary_end: END,
    rf_perks_apothecary_state: STATE,
    rf_perks_apothecary_rate: RATE,
  });
});

test("prepareApothecary rejects a flex or × branch that isn't the game's", () => {
  assert.match(
    String(prepareApothecary(gameTask(), 0x088d6a54)),
    /flex doesn't match/,
    "another has_skill",
  );
  const rate = gameTask((buf, at) => buf.writeUInt32LE(0x3c033f80, at(RATE) + 12));
  assert.match(String(prepareApothecary(rate, HAS_SKILL)), /flex doesn't match/, "another rate");
  const roll = gameTask((buf, at) => buf.writeUInt32LE(0x2406001d, at(0x09a9a474) + 14 * 4));
  assert.match(String(prepareApothecary(roll, HAS_SKILL)), /roll .* doesn't match/, "another roll");
});
