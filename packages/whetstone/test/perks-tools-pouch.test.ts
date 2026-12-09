import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { discLimits, STACK_ITEMS } from "../src/patches/perks-tools-pouch.js";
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
/** The uncharted perks' owned bits, past UNCHARTED_FIRST (blob/rf.h, uncharted_perks). */
const UNCHARTED_OWNED = SAVE + 0x666e0 + 3030;
const UNCHARTED = ["Message in a Bottle", "Smuggler's Cache"];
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
  15: 5,
  16: 5,
  18: 5,
  19: 5,
  31: 2,
  37: 3,
};

/** The disc's limits as the build passes them: `STACK_ITEMS`' order. */
const DISC_LIMITS = Buffer.from(STACK_ITEMS.map((item) => LIMITS[item]!));

function game(
  externs: Record<string, number> = {},
  data: Record<string, Buffer> = { rf_perks_tools_pouch_limits: DISC_LIMITS },
) {
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()],
    BLOB,
    { ...EXTERNS, ...externs },
    Infinity,
    data,
  );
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
    const sea = UNCHARTED.indexOf(name);
    if (sea >= 0) {
      const bits = cpu.u8(UNCHARTED_OWNED);
      cpu.setU8(UNCHARTED_OWNED, on ? bits | (1 << sea) : bits & ~(1 << sea));
      return;
    }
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
  /** A save load: the code loader reads the blob in again and calls rf_init; RAM keeps the rest. */
  const reload = () => {
    cpu.write(BLOB, blob.image);
    cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  };
  return { cpu, own, frame, paint, roll, setRng: (v: number) => (rngValue = v), limit, reload };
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

test("the blob's list of stack items is STACK_ITEMS, in the same order", () => {
  const c = readFileSync(new URL("../blob/perks-tools-pouch.c", import.meta.url), "utf8");
  const table = c.slice(c.indexOf("static const stack_t stacks[]"), c.indexOf("#define STACKS"));
  const ids = [...table.matchAll(/\{(\d+), TP_/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids, STACK_ITEMS);
  for (const item of STACK_ITEMS) assert.ok(LIMITS[item], `the test knows ${item}'s limit`);
});

test("a save load keeps the raised limits as they were: they're never raised twice", () => {
  const g = game();
  g.own("Field Pouch");
  g.own("Tool Belt");
  g.frame();
  assert.equal(g.limit(7), 15);
  assert.equal(g.limit(153), 25);
  // The table in RAM still has 15 when the blob comes back; the disc's 10 is what's raised.
  for (let k = 0; k < 3; k++) {
    g.reload();
    g.frame();
    assert.equal(g.limit(7), 15, `load ${k + 2}`);
    assert.equal(g.limit(153), 25, `load ${k + 2}`);
    assert.equal(g.limit(144), 10, `load ${k + 2}`);
  }
});

test("a save without the perk, loaded after one with it, gets the disc's limits", () => {
  const g = game();
  g.own("Field Pouch");
  g.frame();
  assert.equal(g.limit(7), 15);
  g.own("Field Pouch", false);
  g.reload();
  g.frame();
  for (const [item, was] of Object.entries(LIMITS)) assert.equal(g.limit(Number(item)), was);
});

test("the uncharted perks' stacks: Demondrugs and Armorskins 2 higher, Max Potions and Lifepowders 1", () => {
  const g = game();
  g.own("Message in a Bottle");
  g.frame();
  for (const item of [15, 16, 18, 19]) assert.equal(g.limit(item), 7, "drugs and skins");
  assert.equal(g.limit(31), 2, "Max Potions: the cache isn't owned");
  g.own("Smuggler's Cache");
  g.frame();
  assert.equal(g.limit(31), 3, "Max Potions");
  assert.equal(g.limit(37), 4, "Lifepowders");
  g.own("Message in a Bottle", false);
  g.own("Smuggler's Cache", false);
  g.frame();
  for (const [item, was] of Object.entries(LIMITS)) assert.equal(g.limit(Number(item)), was);
});

test("the disc's limits are what's put back, not the RAM's", () => {
  // randomfu's carry limits: the disc says 7 Potions, so Field Pouch makes 12.
  const limits = Buffer.from(DISC_LIMITS);
  limits[STACK_ITEMS.indexOf(7)] = 7;
  const g = game({}, { rf_perks_tools_pouch_limits: limits });
  g.own("Field Pouch");
  g.frame();
  assert.equal(g.limit(7), 12);
  g.own("Field Pouch", false);
  g.frame();
  assert.equal(g.limit(7), 7);
});

test("a raised stack holds 99 at most, and a limit already past 99 stays", () => {
  const limits = Buffer.from(DISC_LIMITS);
  limits[STACK_ITEMS.indexOf(7)] = 95; // randomfu's spread: Potions 95, so +5 would be 100
  limits[STACK_ITEMS.indexOf(8)] = 99;
  limits[STACK_ITEMS.indexOf(11)] = 120;
  limits[STACK_ITEMS.indexOf(153)] = 94;
  const g = game({}, { rf_perks_tools_pouch_limits: limits });
  g.own("Field Pouch");
  g.frame();
  assert.equal(g.limit(7), 99, "95 + 5 is held to 99");
  assert.equal(g.limit(8), 99, "99 stays 99");
  assert.equal(g.limit(11), 120, "past 99 already: the disc's own");
  assert.equal(g.limit(153), 99, "94 + 5 is exactly 99");
});

test("no limits from the build, no item table, or the track not found: the table is left alone", () => {
  const cases: [string, Record<string, number>, Record<string, Buffer>][] = [
    ["no limits", {}, {}],
    ["no item table", { rf_item_table: 0 }, { rf_perks_tools_pouch_limits: DISC_LIMITS }],
    ["not found", { rf_perks_tools_pouch: 0 }, { rf_perks_tools_pouch_limits: DISC_LIMITS }],
  ];
  for (const [why, externs, data] of cases) {
    const g = game(externs, data);
    g.own("Field Pouch");
    g.cpu.setU8(TABLE + 7 * 24 + 3, 0);
    // Where a table at 0 would have the Potion's limit: a missing check writes there.
    g.cpu.setU8(7 * 24 + 3, 0xee);
    g.frame();
    assert.equal(g.limit(7), 0, why);
    assert.equal(g.cpu.u8(7 * 24 + 3), 0xee, `${why}: nothing written near address 0`);
  }
});

/** A made-up ELF: one loadable segment at `vaddr`, `size` bytes from file offset 0x100. */
function elf(vaddr: number, size: number, offset = 0x100) {
  const buf = Buffer.alloc(offset + size);
  buf.writeUInt32LE(0x464c457f, 0);
  buf.writeUInt32LE(0x34, 0x1c);
  buf.writeUInt16LE(1, 0x2c);
  buf.writeUInt32LE(1, 0x34);
  buf.writeUInt32LE(offset, 0x38);
  buf.writeUInt32LE(vaddr, 0x3c);
  buf.writeUInt32LE(size, 0x44);
  return buf;
}

test("discLimits reads each stack item's carry limit from the disc's EBOOT", () => {
  const vaddr = 0x08804000;
  const size = 0x8000;
  const segment = { offset: 0x100, vaddr, size };
  const table = vaddr + 0x20;
  const disc = elf(vaddr, size);
  STACK_ITEMS.forEach((item, k) => disc.writeUInt8(k + 1, 0x100 + 0x20 + item * 24 + 3));
  assert.deepEqual(
    [...(discLimits(disc, segment, table) as Buffer)],
    STACK_ITEMS.map((_, k) => k + 1),
  );

  assert.match(String(discLimits(Buffer.alloc(0x200), segment, table)), /laid out/, "not an ELF");
  assert.match(String(discLimits(elf(vaddr + 4, size), segment, table)), /laid out/, "moved");
  assert.match(String(discLimits(elf(vaddr, size, 0x200), segment, table)), /laid out/, "offset");
  assert.match(String(discLimits(disc, segment, vaddr - 24)), /item table/, "before the code");
  assert.match(String(discLimits(disc, segment, vaddr + size - 0x100)), /item table/, "past it");
  const short = elf(vaddr, 0x7000);
  assert.match(String(discLimits(short, segment, table)), /item table/, "a shorter disc EBOOT");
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
