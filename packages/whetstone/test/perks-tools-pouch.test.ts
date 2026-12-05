import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const SAVE = 0x09999c60;
const CTRL = 0x09fff000;
const TABLE = 0x09c00000;
const MONSTER = 0x09d00000;
const MENU = 0x09d10000;
const HUNTER = 0x09d30000;
const RNG = 0x09d20000;
const RNG_OBJECT = 0x09d21000;
const SITE = FIRST_CALL_SITE;
/** EU's addresses (src/patches/perks.ts on the EU disc); unused by these perks. */
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: 0xffffffff,
  rf_perks_tools_pouch_site: SITE,
  rf_perks_tools_pouch: 1,
  rf_item_table: TABLE,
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
const PERKS = SAVE + 0x666e0 + 0x7c4;
const NAMES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);
const at = (name: string) => {
  const k = NAMES.indexOf(name);
  assert.ok(k > 0, name);
  return k;
};

/** The item table's carry limits, as the game has them (data/items.json). */
const LIMITS: Record<number, number> = {
  7: 10,
  8: 10,
  11: 10,
  153: 20,
  58: 5,
  59: 5,
  60: 5,
  61: 5,
  62: 5,
  84: 10,
  85: 5,
  86: 3,
  87: 2,
  92: 5,
  78: 1,
  79: 1,
  868: 1,
  144: 3,
  145: 4,
  146: 5,
  148: 3,
  149: 4,
  150: 5,
  1225: 5,
  1226: 5,
  21: 5,
  22: 5,
};

function game() {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, EXTERNS);
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  for (const [item, limit] of Object.entries(LIMITS))
    cpu.setU8(TABLE + Number(item) * 24 + 3, limit);
  cpu.setU32(CTRL + 4, 0);
  let rngValue = 0;
  let rngCalls = 0;
  cpu.native.set(RNG, () => {
    rngCalls++;
    return rngValue;
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const own = (name: string, on = true) => {
    const k = at(name);
    const word = cpu.u32(PERKS + (k >> 5) * 4);
    cpu.setU32(PERKS + (k >> 5) * 4, on ? word | (1 << (k & 31)) : word & ~(1 << (k & 31)));
  };
  /** A frame's pad, where the stacks are set and paint's frames alternate. */
  const frame = () => cpu.call(blob.symbols.get("rf_hook2")!, [CTRL]);
  /** The monster update's call, then the game's countdown as the game runs it after the hook. */
  const update = () => {
    const flag = cpu.u8(MONSTER + 0x3d0);
    if (flag !== 1) return;
    const timer = cpu.u16(MONSTER + 0x3d2);
    if (timer === 0xff) return;
    if (timer === 0) cpu.setU8(MONSTER + 0x3d0, 0);
    else cpu.setU16(MONSTER + 0x3d2, timer - 1);
  };
  const paint = () => {
    cpu.setU32(MENU, MONSTER);
    cpu.setU32(MENU + 24, SITE);
    cpu.setU32(MENU + 28, 0);
    cpu.setU32(MENU + 32, 0);
    cpu.call(blob.symbols.get("rf_hook8")!, [MENU]);
    update();
  };
  /** The break roll's RNG call: what the hook did. */
  const roll = (tool: number) => {
    cpu.setU16(HUNTER + 0x694, tool);
    cpu.setU32(MENU, RNG_OBJECT);
    cpu.setU32(MENU + 4, 1);
    cpu.setU32(MENU + 20, HUNTER); // $s2, the hunter in the break code
    cpu.setU32(MENU + 24, SITE + 1);
    cpu.setU32(MENU + 28, RNG);
    cpu.setU32(MENU + 32, 0);
    cpu.setU32(MENU + 36, 0xdead);
    const before = rngCalls;
    cpu.call(blob.symbols.get("rf_hook8")!, [MENU]);
    return { handled: cpu.u32(MENU + 32), result: cpu.u32(MENU + 36), rngCalls: rngCalls - before };
  };
  const limit = (item: number) => cpu.u8(TABLE + item * 24 + 3);
  return { cpu, own, frame, paint, roll, setRng: (v: number) => (rngValue = v), limit };
}

test("the stack perks raise their items' carry limits, and put the game's back", () => {
  const g = game();
  g.own("Field Pouch");
  g.own("Knife Belt");
  g.own("Powder Kegs");
  g.own("Trapper's Pouch");
  g.own("Tool Belt");
  g.own("Chart Table");
  g.frame();
  for (const item of [7, 8, 11]) assert.equal(g.limit(item), 15);
  assert.equal(g.limit(153), 25, "Whetstones");
  for (const item of [58, 59, 60, 61, 62]) assert.equal(g.limit(item), 15, "knives");
  for (const [item, was] of [
    [84, 10],
    [85, 5],
    [86, 3],
    [87, 2],
    [92, 5],
  ] as const) {
    assert.equal(g.limit(item), was + 2, "barrel bombs");
  }
  for (const item of [78, 79, 868]) assert.equal(g.limit(item), 2, "traps");
  for (const item of [144, 145, 146, 148, 149, 150, 1225, 1226])
    assert.equal(g.limit(item), 10, "tools");
  for (const item of [21, 22]) assert.equal(g.limit(item), 10, "drinks");

  // Unowned, each item goes back to the game's value; the others stay raised.
  g.own("Field Pouch", false);
  g.frame();
  assert.equal(g.limit(7), 10);
  assert.equal(g.limit(153), 20);
  assert.equal(g.limit(58), 15, "Knife Belt still owned");

  for (const name of ["Knife Belt", "Powder Kegs", "Trapper's Pouch", "Tool Belt", "Chart Table"])
    g.own(name, false);
  g.frame();
  for (const [item, was] of Object.entries(LIMITS)) assert.equal(g.limit(Number(item)), was);
});

test("nothing owned: the game's carry limits are left alone", () => {
  const g = game();
  g.frame();
  for (const [item, was] of Object.entries(LIMITS)) assert.equal(g.limit(Number(item)), was);
});

test("Fresh Paint halves the countdown: the paint lasts twice as long", () => {
  const g = game();
  g.own("Fresh Paint");
  g.cpu.setU8(MONSTER + 0x3d0, 1);
  g.cpu.setU16(MONSTER + 0x3d2, 18000);
  const timers: number[] = [];
  for (let k = 0; k < 4; k++) {
    g.frame();
    g.paint();
    timers.push(g.cpu.u16(MONSTER + 0x3d2));
  }
  assert.deepEqual(timers, [18000, 17999, 17999, 17998], "one frame in two decrements");
  assert.equal(g.cpu.u8(MONSTER + 0x3d0), 1);
});

test("Lasting Paint never counts down, all quest", () => {
  const g = game();
  g.own("Lasting Paint");
  g.cpu.setU8(MONSTER + 0x3d0, 1);
  g.cpu.setU16(MONSTER + 0x3d2, 18000);
  g.frame();
  g.paint();
  assert.equal(g.cpu.u16(MONSTER + 0x3d2), 0xff, "the countdown skips it");
  assert.equal(g.cpu.u8(MONSTER + 0x3d0), 1);
  for (let k = 0; k < 100; k++) {
    g.frame();
    g.paint();
  }
  assert.equal(g.cpu.u16(MONSTER + 0x3d2), 0xff);
  assert.equal(g.cpu.u8(MONSTER + 0x3d0), 1, "still painted");
});

test("paint perks unowned, or no paint on the monster: the game's countdown", () => {
  const g = game();
  g.cpu.setU8(MONSTER + 0x3d0, 1);
  g.cpu.setU16(MONSTER + 0x3d2, 3);
  const timers: number[] = [];
  for (let k = 0; k < 4; k++) {
    g.frame();
    g.paint();
    timers.push(g.cpu.u16(MONSTER + 0x3d2));
  }
  assert.deepEqual(timers, [2, 1, 0, 0], "as the game counts");
  assert.equal(g.cpu.u8(MONSTER + 0x3d0), 0, "and it clears the flag at 0");

  // Owned, but the monster isn't painted: nothing to keep.
  const h = game();
  h.own("Fresh Paint");
  h.own("Lasting Paint");
  h.cpu.setU8(MONSTER + 0x3d0, 0);
  h.cpu.setU16(MONSTER + 0x3d2, 100);
  h.frame();
  h.paint();
  assert.equal(h.cpu.u16(MONSTER + 0x3d2), 100);
  assert.equal(h.cpu.u8(MONSTER + 0x3d0), 0);
});

/** `struct rf_save_data`'s starter_perks (`blob/rf.h`); Careful Hand is bit 2 (`blob/perks.c`). */
const STARTER_PERKS = SAVE + 0x666e0 + 0x8d6;
const CAREFUL_HAND = 2;

/** Of the next 8 frames, how many the hook answers a tool's break roll with a success. */
function spared(g: ReturnType<typeof game>, tool: number) {
  let n = 0;
  for (let k = 0; k < 8; k++) {
    g.frame();
    n += g.roll(tool).handled;
  }
  return n;
}

test("Sturdy Picks and Nets halve the break chance, 4 frames in 8", () => {
  const g = game();
  g.own("Sturdy Picks");
  assert.equal(spared(g, 0x90), 4, "Old Pickaxe");
  // A success advances the RNG and answers with a remainder no break roll breaks on.
  for (let k = 0; k < 8; k++) {
    g.frame();
    const r = g.roll(0x92);
    if (r.handled) assert.deepEqual(r, { handled: 1, result: 14, rngCalls: 1 }, "Mega: no break");
    else assert.deepEqual(r, { handled: 0, result: 0xdead, rngCalls: 0 }, "the game's roll");
  }
  g.frame();
  if (!g.roll(0x91).handled) g.frame();
  assert.deepEqual(g.roll(0x91), { handled: 1, result: 9, rngCalls: 1 }, "Iron: no break");
  // A net isn't a pick: Sturdy Picks leaves it alone.
  assert.equal(spared(g, 0x94), 0, "a net, without Sturdy Nets");
  g.own("Sturdy Nets");
  assert.equal(spared(g, 0x94), 4, "Old Bugnet");
  assert.equal(spared(g, 0x4ca), 4, "Bugnet Fish too");
});

test("Careful Hand: 2 frames in 8, 5 with a Sturdy perk", () => {
  const g = game();
  g.cpu.setU16(STARTER_PERKS, 1 << CAREFUL_HAND);
  assert.equal(spared(g, 0x90), 2, "a pick");
  assert.equal(spared(g, 0x4c9), 2, "a fish pick");
  assert.equal(spared(g, 0x96), 2, "a net");
  g.own("Sturdy Picks");
  assert.equal(spared(g, 0x90), 5, "with Sturdy Picks");
  assert.equal(spared(g, 0x96), 2, "a net still");
  assert.equal(spared(g, 0x10), 0, "not a tool");
});

test("no Sturdy perk owned: the game's break roll runs", () => {
  const g = game();
  g.frame();
  g.setRng(0);
  assert.equal(g.roll(0x90).handled, 0);
  assert.equal(g.roll(0x94).handled, 0);
});
