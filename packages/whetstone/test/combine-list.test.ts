import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { combineObjects } from "../src/patches/combine.js";
import { combineListObjects, prepareCombineList } from "../src/patches/combine-list.js";
import { FIRST_CALL_SITE, NO_SITE, findMenuSites } from "../src/patches/game-hooks.js";
import { itemFiltersObjects } from "../src/patches/item-filters.js";
import { codeSegment } from "../src/patches/mips.js";
import { BUTTON as B, HUD, SAVE, bootBlob } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";
import { saved } from "./save-data.js";

/** EU's addresses. */
const GAME = {
  run: 0x0881db5c,
  draw: 0x088172d8,
  boxRun: 0x09adeb30,
  boxDraw: 0x09ae3d30,
  boxHelp: 0x09ae6c08,
  frame: 0x0882dca8,
  find: 0x0885b5b8,
  rate: 0x0885bdac,
  amounts: 0x08825104,
  slot: 0x08856884,
  room: 0x088569f8,
  boxRoom: 0x0885c498,
  name: 0x08851528,
  window: 0x0882fc50,
  box: 0x08830000,
  print: 0x088920a8,
  icon: 0x0882e0d0,
  arrows: 0x0882e6f0,
  sound: 0x08883988,
};
const PAIRS = 0x089a5864;
const ITEMS = 0x0899d198;
const SORT = 0x08938560;
const RECIPES = 0x09bf0000;
const TEXT = 0x09bf8000;
const MENU = 0x09b0ac78;
const POUCH = SAVE + 0x6aea6;
const BOX = SAVE + 0x3428;
const MADE = SAVE + 0x446c;
const EXTERNS = {
  rf_combine_list_run: GAME.run,
  rf_combine_list_draw: GAME.draw,
  rf_combine_list_box_run: GAME.boxRun,
  rf_combine_list_box_draw: GAME.boxDraw,
  rf_combine_list_box_help: GAME.boxHelp,
  rf_combine_list_pairs: PAIRS,
  rf_combine_list_find: GAME.find,
  rf_combine_list_rate: GAME.rate,
  rf_combine_list_amounts: GAME.amounts,
  rf_combine_list_items: ITEMS,
  rf_combine_list_sort: SORT,
  rf_combine_list_frame: GAME.frame,
  rf_combine_list_slot: GAME.slot,
  rf_combine_list_room: GAME.room,
  rf_box_room: GAME.boxRoom,
  rf_item_name: GAME.name,
  rf_log_object: 0x089cbbec,
  rf_window: GAME.window,
  rf_box: GAME.box,
  rf_printer: 0x08a631a8,
  rf_print: GAME.print,
  rf_item_icon: GAME.icon,
  rf_arrows: GAME.arrows,
  rf_sound: GAME.sound,
  rf_sound_object: 0x08a62d8c,
};
/** Item filters', for the test of the two together. */
const FILTERS = {
  rf_grid: 0x09aec6a0,
  rf_grid_layouts: 0x09b0b2e0,
  rf_grid_hud: EXTERNS.rf_log_object,
  rf_favorites_pages: 0x08850e58,
  rf_favorites_sound: GAME.sound,
  rf_favorites_sound_object: EXTERNS.rf_sound_object,
  rf_item_filters_take_run: 0x09add8b8,
  rf_item_filters_combine_run: GAME.boxRun,
  rf_item_filters_sell_run: 0x09ae2ff0,
};
const STATE = HUD + 0x5b8;
const ASKING = 2;
const NONE = 0xffff;
const HELP_BAR = 4;
const CHOSEN = 0x13;
const REFUSED = 0x15;

const HERB = 163;
const MUSHROOM = 177;
const HONEY = 161;
const POTION = 7;
const MEGA = 8;
const SEED = 90;
const DOUBLE = 91;
const ALCHEMY = 92;
/** The Combo List's first pairs: the rest of the 172 are items nobody has. */
const RECIPE_LIST = [
  { items: [HERB, MUSHROOM], result: POTION },
  { items: [POTION, HONEY], result: MEGA },
  { items: [SEED, SEED], result: DOUBLE },
  { items: [HERB, HONEY], result: ALCHEMY },
] as const;
const PAIR_COUNT = 172;

function combine(o: { alchemy?: boolean; many?: boolean; filters?: boolean } = {}) {
  const targets = [GAME.run, GAME.draw, GAME.boxRun, GAME.boxDraw];
  const g = bootBlob({
    objects: [...combineListObjects(), ...(o.filters ? itemFiltersObjects() : [])],
    externs: { ...EXTERNS, ...(o.filters ? FILTERS : {}) },
    hooks: { calls: targets.map((target, k) => ({ call: 0x09a80000 + k * 0x100, target })) },
  });
  const { cpu } = g;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.setU32(EXTERNS.rf_log_object, HUD);
  cpu.setU32(EXTERNS.rf_printer, 0x08b10000);
  cpu.setU32(EXTERNS.rf_sound_object, 0x09a00100);
  const recipes = Array.from({ length: PAIR_COUNT }, (_, k) =>
    k < RECIPE_LIST.length
      ? RECIPE_LIST[k]!
      : { items: [500 + k, 700], result: o.many ? 1000 + k : 0 },
  );
  recipes.forEach(({ items, result }, k) => {
    cpu.setU16(PAIRS + k * 4, items[0]!);
    cpu.setU16(PAIRS + k * 4 + 2, items[1]!);
    cpu.setU16(RECIPES + k * 10 + 2, result);
    cpu.setU8(RECIPES + k * 10 + 6, k);
  });
  const finds: number[][] = [];
  cpu.native.set(GAME.find, () => {
    const [a, b] = [reg(5), reg(6)];
    finds.push([a, b, reg(7), reg(8), reg(9)]);
    const k = recipes.findIndex(({ items }) => items[0] === a && items[1] === b);
    return recipes[k]!.result === ALCHEMY && !o.alchemy ? 0 : RECIPES + k * 10;
  });
  cpu.native.set(GAME.slot, () => POUCH + reg(5) * 4);
  const room = new Map<number, number>();
  cpu.native.set(GAME.room, () => room.get(reg(5)) ?? 10);
  cpu.native.set(GAME.boxRoom, () => room.get(reg(5)) ?? 99);
  cpu.native.set(GAME.rate, () => 95);
  cpu.native.set(GAME.amounts, () => TEXT);
  cpu.native.set(GAME.name, () => {
    const at = TEXT + 0x100 + reg(5) * 8;
    Buffer.from(`i${reg(5)}\0`).forEach((c, k) => cpu.setU8(at + k, c));
    return at;
  });
  Buffer.from("2-4\0").forEach((c, k) => cpu.setU8(TEXT + k, c));
  const rows: string[] = [];
  const text: string[] = [];
  let cursor = -1;
  cpu.native.set(GAME.box, () => {
    const l = reg(5);
    const names = cpu.u32(l + 0x14);
    cursor = reg(7) | 0;
    for (let k = 0; k < cpu.u16(l + 0x12); k++) {
      const row = cpu.string(cpu.u32(names + k * 4));
      if (row) rows.push(row.trim());
    }
    return 0;
  });
  cpu.native.set(GAME.window, () => {
    if (reg(6)) text.push(cpu.string(reg(6)));
    return 0;
  });
  cpu.native.set(GAME.print, () => {
    text.push(cpu.string(reg(8)));
    return 0;
  });
  cpu.native.set(GAME.icon, () => 0);
  cpu.native.set(GAME.arrows, () => (text.push("arrows"), 0));
  const help: number[][] = [];
  cpu.native.set(GAME.boxHelp, () => (help.push([reg(5), reg(6)]), 0));
  const sounds: number[] = [];
  cpu.native.set(GAME.sound, () => (sounds.push(reg(6)), 0));
  [110, 72, 0, 404, 208, 1].forEach((v, k) => cpu.setU16(SORT + k * 2, v));
  const places = () => [0, 2, 4, 6, 8, 10].map((k) => cpu.u16(SORT + k));
  /** The frames drawn round Sort (x, y, w), and its places as the game's draw saw them. */
  const frames: number[][] = [];
  const sorts: number[][] = [];
  cpu.native.set(GAME.frame, () => (frames.push([reg(5), reg(6), reg(7)]), 0));
  /** What the game's own run and draw got. */
  const game: string[] = [];
  cpu.native.set(GAME.run, () => (game.push(`run ${reg(5)}`), reg(5)));
  cpu.native.set(GAME.draw, () => (sorts.push(places()), game.push("draw"), 0));
  cpu.native.set(GAME.boxRun, () => (game.push(`run ${reg(5)}`), reg(5)));
  cpu.native.set(GAME.boxDraw, () => (sorts.push(places()), game.push("draw"), 0));
  g.init(0, SAVE);
  const [run, draw, boxRun, boxDraw] = g.hooks!.calls;
  const frame = (calls: [number, number], object: number, buttons: number) => {
    for (const seen of [rows, text, sounds, game, help, finds, frames, sorts]) seen.length = 0;
    const result = cpu.call(calls[0], [object, buttons]);
    cpu.call(calls[1], [object]);
    return result;
  };
  const put = (at: number) => (k: number, item: number, amount: number) => {
    cpu.setU16(at + k * 4, item);
    cpu.setU16(at + k * 4 + 2, amount);
  };
  return {
    cpu,
    rows,
    text,
    sounds,
    game,
    help,
    finds,
    frames,
    sorts,
    places,
    room,
    cursor: () => cursor,
    pouch: put(POUCH),
    box: put(BOX),
    made: (k: number) => cpu.setU8(MADE + (k >> 3), cpu.u8(MADE + (k >> 3)) | (1 << (k & 7))),
    /** A frame of START's Combine: its run's result, then its draw. */
    frame: (buttons = 0) => frame([run!, draw!], HUD, buttons),
    /** Only the Item Box's draw. */
    draw: () => {
      rows.length = 0;
      cpu.call(boxDraw!, [MENU]);
    },
    /** The same, at the Item Box. */
    boxFrame: (buttons = 0) => frame([boxRun!, boxDraw!], MENU, buttons),
  };
}

function withPotions(o: Parameters<typeof combine>[0] = {}) {
  const c = combine(o);
  c.pouch(0, HONEY, 2);
  c.pouch(3, MUSHROOM, 5);
  c.pouch(4, HERB, 9);
  c.pouch(5, HERB, 1);
  c.pouch(6, POTION, 4);
  c.pouch(7, SEED, 1);
  return c;
}

test("Combine lists only what the pouch can make, in the Combo List's order", () => {
  const c = withPotions();
  assert.equal(c.frame(), 0);
  assert.deepEqual(c.rows, ["i7", "i8"], "one seed isn't two, and alchemy needs the skill");
  assert.equal(c.cursor(), 0);
  assert.deepEqual(c.game, [], "in the place of the game's picking");
  assert.equal(c.finds.length, 3, "only pairs with both items held are looked up, once each");
  assert.deepEqual(c.finds[0], [HERB, MUSHROOM, 0, 0, 0]);

  c.pouch(8, SEED, 1);
  c.frame();
  assert.deepEqual(c.rows, ["i7", "i8", "i91"], "two stacks of one");
  c.pouch(8, 0, 0);

  const alchemist = withPotions({ alchemy: true });
  alchemist.frame();
  assert.deepEqual(alchemist.rows, ["i7", "i8", "i92"]);
});

test("the card: held, chance, amount and materials; unknown until it's been made", () => {
  const c = withPotions();
  c.cpu.setU8(ITEMS + POTION * 24 + 3, 10);
  c.frame();
  assert.ok(c.text.includes("4/10"));
  assert.equal(c.text.filter((t) => t === "~C09Unknown~C00").length, 2);
  assert.ok(!c.text.includes("95%"));
  assert.equal(c.cpu.u16(HUD + 0x5fc), 9, "its description too");
  c.made(0);
  c.frame();
  assert.ok(c.text.includes("95%") && c.text.includes("2-4"));
  assert.ok(c.text.includes("i163") && c.text.includes("10"), "both stacks of herbs");
  assert.ok(c.text.includes("i177") && c.text.includes("5"));
  assert.equal(c.cpu.u16(HUD + 0x5fc), POTION + 0x18);
  assert.ok(c.cpu.u32(HUD + 0x5e8) & HELP_BAR);
});

test("the card has room for the longest names beside how many", () => {
  const c = withPotions();
  c.pouch(4, HERB, 120);
  const at: { x: number; text: string }[] = [];
  const reg = (k: number) => c.cpu.reg[k]! >>> 0;
  Buffer.from("PhantomButterfly\0").forEach((b, k) => c.cpu.setU8(TEXT + 0x100 + k, b));
  c.cpu.native.set(GAME.name, () => TEXT + 0x100);
  c.cpu.native.set(GAME.print, () => (at.push({ x: reg(5), text: c.cpu.string(reg(8)) }), 0));
  c.frame();
  const name = at.find(({ text }) => text === "PhantomButterfly")!;
  const held = at.find(({ text }) => text === "121")!;
  assert.ok(name.x + 16 * 7 < held.x, `${name.x + 16 * 7} < ${held.x}`);
});

test("the help bar goes to the Combo List's place, and back for the game's screens", () => {
  const c = withPotions();
  c.cpu.setU32(HUD + 0x528, 0x200);
  c.frame();
  assert.equal(c.cpu.u32(HUD + 0x528), 0x800);
  c.frame(B.cross);
  assert.equal(c.cpu.u32(HUD + 0x528), 0x200, "at Combine?");
});

test("confirm goes to Combine? with both ingredients picked", () => {
  const c = withPotions();
  c.made(1);
  c.frame(B.down);
  assert.equal(c.cursor(), 1);
  assert.equal(c.frame(B.cross), 0, "the game doesn't get the button");
  assert.deepEqual(c.sounds, [CHOSEN]);
  assert.equal(c.cpu.u8(STATE), ASKING);
  assert.equal(c.cpu.u16(HUD + 0x5ac), POTION);
  assert.equal(c.cpu.u16(HUD + 0x5ae), HONEY);
  assert.deepEqual([c.cpu.u8(HUD + 0x5b0), c.cpu.u8(HUD + 0x5b1)], [6, 0], "their slots");
  assert.equal(c.cpu.u32(HUD + 0x5a8), RECIPES + 10);
  assert.equal(c.cpu.u16(HUD + 0x5b4), MEGA);
  assert.deepEqual(c.game, ["draw"], "the game draws it from there");
  c.frame(B.cross);
  assert.deepEqual(c.game, [`run ${B.cross}`, "draw"], "and runs it");

  // Back from it lands in the game's second pick: the list again.
  c.cpu.setU8(STATE, 1);
  c.frame();
  assert.equal(c.cpu.u8(STATE), 0);
  assert.equal(c.cpu.u16(HUD + 0x5ac), NONE);
  assert.equal(c.cursor(), 1, "on the same row");

  const unmade = withPotions();
  unmade.frame(B.cross);
  assert.equal(unmade.cpu.u16(HUD + 0x5b4), NONE, "its result stays unknown");
});

test("the last of an ingredient gone, Combine? is the game's to refuse, and back goes to the next row", () => {
  const c = withPotions();
  c.frame(B.cross);
  c.pouch(3, 0, 0);
  c.frame(B.cross);
  assert.deepEqual(c.game, [`run ${B.cross}`, "draw"], "not a pick of the next row");
  assert.equal(c.cpu.u8(STATE), ASKING);
  c.cpu.setU8(STATE, 0); // the game's back from it
  c.frame();
  assert.deepEqual(c.rows, ["i8"]);
  assert.equal(c.cursor(), 0);
  // The result's own steps are the game's to finish.
  c.pouch(4, 0, 0);
  c.cpu.setU8(STATE, 4);
  c.frame();
  assert.deepEqual(c.game, ["run 0", "draw"]);
});

test("no room for the result: grey and refused, unless combining empties a slot", () => {
  const c = withPotions();
  c.made(0);
  c.room.set(POTION, 0);
  c.frame(B.cross);
  assert.deepEqual(c.sounds, [REFUSED]);
  assert.equal(c.cpu.u8(STATE), 0);
  assert.equal(c.rows[0], "~C09i7~C00");
  assert.ok(
    c.text.some((t) => t.startsWith("~C024/")),
    "how many in red",
  );

  c.room.set(POTION, -1); // no slot
  c.frame(B.cross);
  assert.deepEqual(c.sounds, [REFUSED], "the herbs come from their first slot, not the lone one");
  c.pouch(3, MUSHROOM, 1);
  c.frame(B.cross);
  assert.equal(c.cpu.u8(STATE), ASKING, "the last mushroom's slot");

  const seeds = combine();
  seeds.made(2);
  seeds.pouch(7, SEED, 2);
  seeds.room.set(DOUBLE, -1);
  seeds.frame(B.cross);
  assert.deepEqual(seeds.sounds, [REFUSED], "the game doesn't count both of a pair of one item");
});

test("no room in the pouch doesn't stop one that hasn't been made, as in the game", () => {
  const c = withPotions();
  c.room.set(POTION, 0);
  c.frame();
  assert.equal(c.rows[0], "i7");
  c.frame(B.cross);
  assert.equal(c.cpu.u8(STATE), ASKING);
});

test("a list drawn before its frame has run is made anew, not the last one shown", () => {
  const c = withPotions();
  c.frame(B.cross);
  c.frame();
  c.box(0, SEED, 2);
  // The box's first step is the game's, which goes on to the list's.
  c.cpu.native.set(GAME.boxRun, () => (c.cpu.setU8(MENU + 0x39, 1), 0));
  c.boxFrame();
  assert.deepEqual(c.rows, ["i91"], "not the pouch's");

  c.boxFrame(B.circle);
  c.box(0, 0, 0);
  c.draw();
  assert.deepEqual(c.rows, ["~C09Nothing to combine~C00"], "nor from before it was closed");
});

test("nothing to combine: the list says so, and only back does anything", () => {
  const c = combine();
  c.pouch(0, HERB, 5);
  assert.equal(c.frame(B.cross | B.down), 0);
  assert.deepEqual(c.rows, ["~C09Nothing to combine~C00"]);
  assert.equal(c.cursor(), -1);
  assert.equal(c.cpu.u8(STATE), 0);
  assert.equal(c.cpu.u32(HUD + 0x5e8) & HELP_BAR, 0);
  assert.equal(c.frame(B.circle), B.circle, "the menu gets it");
});

test("△ goes to the game's own picking and back, and the save keeps which", () => {
  const c = withPotions();
  c.frame(B.triangle);
  assert.equal(c.cpu.u8(saved("combine_by_item")), 1);
  assert.deepEqual(c.game, ["draw"]);
  assert.deepEqual(c.text, ["~B02", "By result"]);
  assert.equal(c.frame(B.cross), B.cross);
  assert.deepEqual(c.game, [`run ${B.cross}`, "draw"]);
  c.cpu.setU8(STATE, 1);
  c.cpu.setU16(HUD + 0x5ac, HERB);
  // Not while the game asks how to sort.
  c.cpu.setU32(HUD + 0x528, 0x10);
  c.frame(B.triangle);
  assert.equal(c.cpu.u8(saved("combine_by_item")), 1);
  assert.deepEqual(c.text, []);
  // Nor while the game leaves its Sort out, as another window has the buttons.
  c.cpu.setU32(HUD + 0x528, 0x20);
  c.frame(B.triangle);
  assert.equal(c.cpu.u8(saved("combine_by_item")), 1);
  assert.deepEqual([c.text, c.frames], [[], []]);
  c.cpu.setU32(HUD + 0x528, 0);
  c.frame(B.triangle);
  assert.equal(c.cpu.u8(saved("combine_by_item")), 0);
  assert.equal(c.cpu.u8(STATE), 0);
  assert.equal(c.cpu.u16(HUD + 0x5ac), NONE);
  assert.deepEqual(c.rows, ["i7", "i8"]);
});

test("△ shares the game's Sort card, which is put back", () => {
  const c = withPotions();
  const as = c.places();
  c.frame(B.triangle);
  const [x, y, w] = c.frames[0]!;
  assert.deepEqual([x! + w!, y], [472, 200], "wider to the left, its right edge where it was");
  assert.deepEqual(
    c.sorts,
    [[110, 72, 0, x! + 12, 208, 0]],
    "Sort in it, without a frame of its own",
  );
  assert.deepEqual(c.places(), as);
  c.cpu.setU32(HUD + 0x528, 0x10); // asking how to sort
  c.frame();
  assert.deepEqual([c.frames, c.sorts], [[], [as]]);

  c.cpu.setU8(MENU + 0x39, 1);
  c.boxFrame();
  assert.deepEqual(c.frames, [], "the box's is in the window at the top");
  assert.ok(c.sorts[0]![0]! < 110 && c.sorts[0]![0]! > 12);
  assert.deepEqual(c.places(), as);
});

test("a long list has pages: up and down wrap, left and right turn them", () => {
  const c = combine({ many: true });
  for (let k = 0; k < 19; k++) c.pouch(k, 504 + k, 1);
  c.pouch(20, 700, 1);
  c.frame();
  assert.equal(c.rows.length, 8);
  assert.ok(c.text.includes("1/3") && c.text.includes("arrows"));
  c.frame(B.up);
  assert.deepEqual([c.cursor(), c.rows.length], [2, 3], "the last of 19");
  c.frame(B.right);
  assert.ok(c.text.includes("1/3"));
  assert.equal(c.cursor(), 2);
  c.frame(B.right);
  assert.ok(c.text.includes("2/3"));
  c.frame(B.down);
  c.frame(B.right);
  assert.deepEqual([c.cursor(), c.text.includes("3/3")], [2, true], "the last page is short");
  c.frame(B.down);
  assert.deepEqual([c.cursor(), c.text.includes("1/3")], [0, true]);
  c.frame(B.left);
  assert.deepEqual([c.cursor(), c.text.includes("3/3")], [0, true], "the same line, as right does");
});

test("Item Box: its own list, from the box, and its Combine?", () => {
  const c = combine();
  c.pouch(0, POTION, 5);
  c.box(12, HERB, 99);
  c.box(40, HERB, 60);
  c.box(700, MUSHROOM, 45);
  c.made(0);
  // The game opens it: its first step isn't the list's.
  c.boxFrame();
  assert.deepEqual(c.game.slice(0, 1), ["run 0"]);
  c.cpu.setU8(MENU + 0x39, 1);
  c.boxFrame();
  assert.deepEqual(c.game, []);
  assert.deepEqual(c.rows, ["i7"], "not the pouch's potions");
  assert.ok(c.text.includes("159") && c.text.includes("45"));
  assert.deepEqual(c.help, [[1, POTION + 0x18]], "described at the top");
  assert.equal(c.finds[0]![3], 1, "the box's rules");

  c.boxFrame(B.cross);
  assert.equal(c.cpu.u8(MENU + 0x39), 3);
  assert.deepEqual([c.cpu.u16(MENU + 0x88), c.cpu.u16(MENU + 0x8c)], [12, 700]);
  assert.deepEqual([c.cpu.u16(MENU + 0x8a), c.cpu.u16(MENU + 0x8e)], [HERB, MUSHROOM]);
  assert.equal(c.cpu.u32(MENU + 0x90), RECIPES);
  assert.deepEqual([c.cpu.u16(MENU + 0x96), c.cpu.u8(MENU + 0x98)], [POTION, 0]);
  c.boxFrame();
  assert.deepEqual(c.game, ["run 0", "draw"]);

  c.box(700, 0, 0);
  c.boxFrame(B.cross);
  assert.deepEqual(c.game, [`run ${B.cross}`, "draw"], "out of mushrooms: the game refuses");
  c.cpu.setU8(MENU + 0x39, 1); // back
  c.boxFrame();
  assert.deepEqual(c.rows, ["~C09Nothing to combine~C00"]);
  assert.deepEqual(c.help, []);
  assert.equal(c.boxFrame(B.circle), B.circle);

  c.box(700, MUSHROOM, 1);
  c.room.set(POTION, 0);
  c.boxFrame(B.cross);
  assert.deepEqual(c.sounds, [REFUSED], "the box is full");

  c.boxFrame(B.triangle);
  assert.deepEqual(c.game, ["draw"]);
  assert.deepEqual(c.text, ["~B02", "By result"]);
  c.cpu.setU8(MENU + 0x5f, 1); // sorting
  c.boxFrame(B.triangle);
  assert.equal(c.cpu.u8(saved("combine_by_item")), 1);
  c.cpu.setU8(MENU + 0x5f, 0);
  c.boxFrame(B.triangle);
  assert.equal(c.cpu.u8(saved("combine_by_item")), 0);
});

test("△ does nothing while Item filters' list is open over the box", () => {
  const c = combine({ filters: true });
  c.cpu.setU8(saved("combine_by_item"), 1);
  c.cpu.setU8(MENU + 0x36, 2);
  c.cpu.setU8(MENU + 0x39, 1);
  c.boxFrame();
  assert.ok(c.text.includes("By result"));
  c.boxFrame(1); // SELECT
  assert.deepEqual(c.text, [], "nor says it does");
  c.boxFrame(B.triangle);
  assert.equal(c.cpu.u8(saved("combine_by_item")), 1);
  c.boxFrame(B.circle);
  c.boxFrame(B.triangle);
  assert.equal(c.cpu.u8(saved("combine_by_item")), 0);
});

test("with Bulk combine, a pick from the list starts its count again at one", () => {
  // Bulk combine's own part of the box: its count's window says how many.
  const COMBINE = 0x0885b82c;
  const [CALL, SITE] = [0x09adf1a8, FIRST_CALL_SITE];
  const BOX_COUNT = 0x0885c33c;
  const g = bootBlob({
    objects: [...combineListObjects(), ...combineObjects()],
    externs: {
      ...EXTERNS,
      rf_combine: COMBINE,
      rf_combine_site: NO_SITE,
      rf_combine_amounts: 0x089a5b50,
      rf_pouch_slot: GAME.slot,
      rf_pouch_room: GAME.room,
      rf_pouch_add: 0x088d72a4,
      rf_save_object: 0x089cc438,
      rf_log_text: 0x088307bc,
      rf_box_combine_site: SITE,
      rf_box_count: BOX_COUNT,
      rf_box_take: 0x0885bb00,
      rf_add_to_box: 0x08853abc,
    },
    hooks: {
      calls: [COMBINE, GAME.boxRun, GAME.boxDraw].map((target, k) => ({
        call: CALL + k * 0x100,
        target,
      })),
    },
  });
  const { cpu } = g;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.setU32(EXTERNS.rf_log_object, HUD);
  cpu.setU32(EXTERNS.rf_printer, 0x08b10000);
  cpu.setU16(PAIRS, HERB);
  cpu.setU16(PAIRS + 2, MUSHROOM);
  cpu.setU16(RECIPES + 2, POTION);
  cpu.setU16(BOX, HERB);
  cpu.setU16(BOX + 2, 9);
  cpu.setU16(BOX + 4, MUSHROOM);
  cpu.setU16(BOX + 6, 9);
  cpu.native.set(GAME.find, () => RECIPES);
  cpu.native.set(GAME.boxRoom, () => 99);
  cpu.native.set(BOX_COUNT, () => 9);
  cpu.native.set(GAME.name, () => TEXT);
  for (const fn of [GAME.box, GAME.window, GAME.icon, GAME.arrows, GAME.boxHelp, GAME.sound])
    cpu.native.set(fn, () => 0);
  for (const fn of [GAME.boxRun, GAME.boxDraw]) cpu.native.set(fn, () => 0);
  const text: string[] = [];
  cpu.native.set(GAME.print, () => (text.push(cpu.string(reg(8))), 0));
  g.init(0, SAVE);
  const [, run, draw] = g.hooks!.calls;
  const count = (buttons = 0) => {
    text.length = 0;
    cpu.call(run!, [MENU, buttons]);
    cpu.call(draw!, [MENU]);
    return Buffer.from(text.at(-1) ?? "", "latin1").toString("utf8");
  };
  cpu.setU8(MENU + 0x39, 1);
  count(B.cross);
  count(B.right);
  assert.equal(count(B.right), "×3");
  cpu.setU8(MENU + 0x39, 1); // Quit, and confirm on the list's first frame
  assert.ok(!count(B.cross).startsWith("×"), "no count of the last one's as it starts to ask");
  assert.equal(count(), "×1");
});

for (const [region, pairs, calls] of [
  ["EU", 0x089a5864, 0x08835104],
  ["US", 0x089a5984, 0x08835104],
  ["JP", 0x089a2904, 0x0883512c],
  ["FUC", 0x089a2904, 0x0883512c],
] as const) {
  const disc = realDisc(region);
  test(`${region}: finds both Combines and the Combo List`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const menus = findMenuSites(game.eboot, codeSegment(game.eboot)!);
    assert.ok(typeof menus !== "string", String(menus));
    const found = prepareCombineList(game, menus);
    assert.ok(typeof found !== "string", String(found));
    assert.equal(found.boxWhy, null);
    assert.equal(found.calls.length, 6, "two menus' run and draw, and the box's");
    assert.equal(found.calls[0]!.call, calls);
    const list = found.externs.rf_combine_list_pairs!;
    assert.equal(list, pairs);
    const { offset, vaddr } = codeSegment(game.eboot)!;
    const at = offset + list - vaddr;
    assert.deepEqual(
      [0, 2, 4, 6].map((k) => game.eboot.readUInt16LE(at + k)),
      [HERB, MUSHROOM, POTION, HONEY],
      "Potion and Mega Potion come first",
    );
  });
}
