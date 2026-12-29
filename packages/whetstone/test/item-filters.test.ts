import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { favoritesObjects, prepareFavorites } from "../src/patches/favorites.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { itemFiltersObjects, prepareItemFilters } from "../src/patches/item-filters.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

const PAD_READ = 0x0890e120;
const CTRL = 0x09fff000;
const MENU = 0x09b1a848;
const SOUND_OBJECT = 0x09a00100;
/** EU's addresses. */
const GAME = {
  grid: 0x09aec6a0,
  pages: 0x08850e58,
  take: 0x09add8b8,
  combine: 0x09adeb30,
  sell: 0x09ae2ff0,
};
const EXTERNS = {
  rf_grid: GAME.grid,
  rf_grid_layouts: 0x09b0b2e0,
  rf_grid_hud: 0x089cbbec,
  rf_favorites_pages: GAME.pages,
  rf_favorites_sound: 0x08883988,
  rf_favorites_sound_object: 0x08a62d8c,
  rf_item_filters_take_run: GAME.take,
  rf_item_filters_combine_run: GAME.combine,
  rf_item_filters_sell_run: GAME.sell,
  rf_window: 0x0882fc50,
  rf_box: 0x08830000,
};
/** What favorites.c needs beside them, for the test of the two together. */
const FAVORITES = {
  rf_fill: 0x0882d8dc,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_favorites_bar: 0x08838b08,
  rf_favorites_change_run: 0x09adf650,
  rf_favorites_sell_run: GAME.sell,
  rf_favorites_site: 0x7000,
};
const BOX = SAVE + 0x3428;
const EQUIPMENT = 0x10;
const SELECT = 1;
const { up: UP, right: RIGHT, down: DOWN, left: LEFT, l: L, r: R } = BUTTON;
const { cross: CROSS, circle: CIRCLE } = BUTTON;
const CHOSEN = 0x13;
const REFUSED = 0x15;
const HERB = 163;
const FLASH_BUG = 256;
/** Cricket, the first of the live bait, which the Item List has in Tools. */
const LIVE_BAIT = 136;
const POTION = 7;
const PLANTS = 4;
const GUIDE = 6;
const KINDS = [
  "Sort",
  "Consumables",
  "Tools",
  "Ammo & Coatings",
  "Plants",
  "Ores & Spheres",
  "Fish & Bugs",
  "Monster Parts",
  "Jewels",
  "Coins & Tickets",
  "Other",
];

const ROWS = {
  take: { row: 1, step: 0, run: GAME.take },
  combine: { row: 2, step: 1, run: GAME.combine },
  sell: { row: 5, step: 1, run: GAME.sell },
} as const;
type Row = keyof typeof ROWS;

function box(options: { favorites?: boolean } = {}) {
  const targets = [GAME.grid, GAME.pages, GAME.take, GAME.combine, GAME.sell];
  const g = bootBlob({
    objects: [...itemFiltersObjects(), ...(options.favorites ? favoritesObjects() : [])],
    externs: { ...EXTERNS, ...(options.favorites ? FAVORITES : {}) },
    hooks: {
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
      calls: targets.map((target, k) => ({ call: 0x09a80000 + k * 0x100, target })),
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  const callOf = (target: number) => hooks.calls[targets.indexOf(target)]!;
  const slot = (k: number, item: number, amount = 5) => {
    cpu.setU16(BOX + k * 4, item);
    cpu.setU16(BOX + k * 4 + 2, item ? amount : 0);
  };
  const item = (k: number) => cpu.u16(BOX + k * 4);
  cpu.native.set(PAD_READ, () => 1);
  cpu.native.set(GAME.pages, () => 10);
  /** What each draw of the grid saw: its cursor, its page's first cells, the pages it numbers, and
   * whether it finds the Alchemy Guide in the box (its first 800 slots). */
  const drawn: { cursor: number; items: number[]; pages: number; guide: boolean }[] = [];
  cpu.native.set(GAME.grid, () => {
    const cursor = reg(5);
    const first = Math.floor(cursor / 100) * 100;
    const items = Array.from({ length: 4 }, (_, k) => item(first + k));
    const regs = [...cpu.reg];
    const pages = cpu.call(callOf(GAME.pages), [SAVE]);
    regs.forEach((v, k) => (cpu.reg[k] = v));
    const guide = Array.from({ length: 800 }, (_, k) => k).some(
      (k) => item(k) === GUIDE && cpu.u16(BOX + k * 4 + 2) > 0,
    );
    drawn.push({ cursor, items, pages, guide });
    return 0x77;
  });
  /** The buttons the row's own code got. */
  const got: number[] = [];
  for (const { run } of Object.values(ROWS)) {
    cpu.native.set(run, () => {
      got.push(reg(5));
      return 0x55;
    });
  }
  const sounds: number[] = [];
  cpu.native.set(EXTERNS.rf_favorites_sound, () => {
    assert.equal(reg(4), SOUND_OBJECT);
    sounds.push(reg(6));
    return 0;
  });
  const labels: { text: string; x: number; y: number }[] = [];
  cpu.native.set(EXTERNS.rf_window, () => {
    labels.push({ text: cpu.string(reg(6)), x: cpu.u16(reg(5)), y: cpu.u16(reg(5) + 2) });
    return 0;
  });
  const lists: { cursor: number; names: string[]; bottom: number }[] = [];
  cpu.native.set(EXTERNS.rf_box, () => {
    const l = reg(5);
    const names = cpu.u32(l + 0x14);
    lists.push({
      cursor: reg(7),
      names: Array.from({ length: cpu.u16(l + 0x12) }, (_, k) =>
        cpu.string(cpu.u32(names + k * 4)),
      ),
      bottom: cpu.u16(l + 2) + cpu.u16(l + 6),
    });
    return 0;
  });
  cpu.setU32(EXTERNS.rf_grid_hud, HUD);
  cpu.setU32(EXTERNS.rf_favorites_sound_object, SOUND_OBJECT);
  [274, 40, 18, 18, 19, 20].forEach((v, k) => cpu.setU16(EXTERNS.rf_grid_layouts + k * 2, v));
  cpu.setU8(MENU + 0x5c, 0xff);
  g.init();

  const cursor = () => cpu.u16(MENU + 0x40);
  const draw = (flags = 0) => {
    labels.length = 0;
    lists.length = 0;
    const before = drawn.length;
    assert.equal(cpu.call(callOf(GAME.grid), [MENU, cursor(), flags, 0]) >>> 0, 0x77);
    assert.equal(drawn.length, before + 1, "the game's grid is drawn once");
    return { ...drawn.at(-1)!, label: labels.at(-1), list: lists.at(-1) };
  };
  const pad = () => {
    cpu.setU32(CTRL + 4, 0);
    cpu.call(hooks.stubs[0]!, [CTRL]);
  };
  const open = (row: Row) => {
    cpu.setU8(MENU + 0x36, ROWS[row].row);
    cpu.setU8(MENU + 0x39, ROWS[row].step);
  };
  /** A frame of a row: the buttons its code got, and what was drawn. */
  const frame = (row: Row, buttons = 0) => {
    cpu.setU8(MENU + 0x36, ROWS[row].row);
    pad();
    assert.equal(cpu.call(callOf(ROWS[row].run), [MENU, buttons]) >>> 0, 0x55, "the row's result");
    return { got: got.at(-1)!, ...draw() };
  };
  /** A row's code alone, with nothing drawn. */
  const run = (row: Row) => cpu.call(callOf(ROWS[row].run), [MENU, 0]);
  /** Opens the list and picks its row `k`. */
  const pick = (row: Row, k: number) => {
    frame(row, SELECT);
    for (let n = 0; n < k; n++) frame(row, DOWN);
    return frame(row, CROSS);
  };
  return { cpu, slot, item, run, frame, pick, open, draw, pad, cursor, sounds };
}

/** Plants on slots 2, 40 and 905, among others. */
function mixed(row: Row = "take", options = {}) {
  const b = box(options);
  b.slot(0, POTION);
  b.slot(2, HERB, 11);
  b.slot(3, FLASH_BUG);
  b.slot(40, HERB + 1);
  b.slot(905, HERB + 2);
  b.open(row);
  return b;
}

for (const row of ["take", "combine", "sell"] as const) {
  test(`${row}: SELECT opens the list, and a kind shows only its items`, () => {
    const b = mixed(row);
    const opened = b.frame(row, SELECT);
    assert.equal(opened.got, 0, "the game doesn't get SELECT");
    assert.equal(opened.list!.cursor, 0);
    assert.deepEqual(opened.list!.names, KINDS);
    assert.ok(opened.list!.bottom <= 272, "on the screen");
    for (let k = 0; k < PLANTS; k++) assert.equal(b.frame(row, DOWN).got, 0);
    const picked = b.frame(row, CROSS);
    assert.equal(picked.got, 0, "nor the list's buttons");
    assert.deepEqual(picked.items, [HERB, HERB + 1, HERB + 2, 0]);
    assert.equal(picked.pages, 1);
    assert.equal(picked.label!.text, "~B07 Plants");
    assert.equal(picked.list, undefined);
    assert.equal(b.cursor(), 2, "the game's cursor is on the first one's slot");
    assert.deepEqual([b.item(0), b.item(1), b.item(2)], [POTION, 0, HERB], "the box is put back");
    assert.equal(b.cpu.u16(BOX + 2 * 4 + 2), 11, "amounts too");

    const right = b.frame(row, RIGHT);
    assert.deepEqual([right.got, right.cursor, b.cursor()], [0, 1, 40]);
    b.frame(row, LEFT);
    b.frame(row, LEFT);
    assert.equal(b.cursor(), 905, "left from the first wraps to the last");
    assert.equal(b.frame(row, CROSS).got, CROSS, "the confirm button is the game's");
    assert.equal(b.cursor(), 905);
  });
}

test("Combine keeps its filter for the second item, and its Yes and No the d-pad", () => {
  const b = mixed("combine");
  b.pick("combine", PLANTS);
  b.cpu.setU8(MENU + 0x39, 2);
  assert.deepEqual(b.frame("combine", RIGHT).items, [HERB, HERB + 1, HERB + 2, 0]);
  assert.equal(b.cursor(), 40);
  b.cpu.setU8(MENU + 0x39, 3);
  const asked = b.frame("combine", RIGHT);
  assert.equal(asked.got, RIGHT);
  assert.equal(b.cursor(), 40);
  assert.equal(asked.label, undefined);
  assert.equal(b.frame("combine", R).got, 0, "R turns the filter's pages");
  assert.equal(b.frame("combine", SELECT).got, SELECT);
});

test("Combine's cursor stays on its item as slots before it empty and fill", () => {
  const b = mixed("combine");
  b.pick("combine", PLANTS);
  b.cpu.setU8(MENU + 0x39, 2);
  b.frame("combine", RIGHT);
  b.cpu.setU8(MENU + 0x39, 3);
  b.slot(2, 0);
  const less = b.draw();
  assert.deepEqual(
    [less.cursor, less.items[0]],
    [0, HERB + 1],
    "the first material's stack used up",
  );
  b.frame("combine");
  assert.equal(b.cursor(), 40);
  b.slot(1, HERB + 3);
  assert.equal(b.draw().cursor, 1, "what's made put before it");
  b.frame("combine");
  assert.equal(b.cursor(), 40);
  // Both materials' last ones: on to the next item, not one past it.
  b.slot(60, HERB);
  b.slot(1, 0);
  b.slot(40, 0);
  b.slot(20, HERB);
  assert.equal(b.draw().cursor, 1);
  b.frame("combine");
  assert.equal(b.cursor(), 60);
});

test("L and R turn the filter's pages", () => {
  const b = box();
  for (let k = 0; k < 150; k++) (b.slot(k * 2, HERB), b.slot(k * 2 + 1, POTION));
  b.open("take");
  b.pick("take", PLANTS);
  b.sounds.length = 0;
  const next = b.frame("take", R);
  assert.deepEqual([next.cursor, next.pages, next.items[0]], [100, 2, HERB]);
  assert.equal(b.cursor(), 200);
  b.frame("take", RIGHT);
  b.frame("take", LEFT);
  assert.deepEqual(b.sounds, [0x11, 0x17, 0x17], "the game's page sound, then its cursor's");
  assert.deepEqual([b.item(100), b.item(101)], [HERB, POTION], "put back");
  assert.equal(b.frame("take", L).cursor, 0);
  assert.equal(b.frame("take", L).cursor, 100, "L from the first goes round to the last");
  assert.equal(b.frame("take", R).cursor, 0, "and R back to the first");
});

test("the Alchemy Guide is found in the box while its page shows the filter's", () => {
  const b = box();
  for (let k = 0; k < 150; k++) b.slot(k + 200, HERB);
  b.open("combine");
  b.slot(0, POTION, 3);
  b.slot(100, POTION, 4);
  b.slot(7, GUIDE, 1);
  b.slot(107, GUIDE, 1);
  const boxNow = () => Array.from({ length: 400 }, (_, k) => b.cpu.u32(BOX + k * 4));
  for (const [at, other, turn] of [
    [7, 107, 0],
    [107, 7, R],
  ] as const) {
    b.slot(at, GUIDE, 1);
    b.slot(other, 0);
    const before = boxNow();
    const f = turn ? b.frame("combine", turn) : b.pick("combine", PLANTS);
    assert.equal(f.cursor, turn ? 100 : 0);
    assert.equal(f.guide, true);
    assert.deepEqual(boxNow(), before, "the box is put back");
  }
  b.slot(107, 0);
  assert.equal(b.frame("combine").guide, false, "none in the box");
});

test("backing out to Sell's Items or Equipment clears it", () => {
  const b = mixed("sell");
  b.pick("sell", PLANTS);
  b.cpu.setU8(MENU + 0x39, 0);
  // Its choice has no grid.
  b.pad();
  b.run("sell");
  b.cpu.setU8(MENU + 0x39, 1);
  assert.deepEqual([b.frame("sell").label, b.frame("sell").items[0]], [undefined, POTION]);
});

test("the item under the cursor stays under it", () => {
  const b = mixed();
  b.cpu.setU16(MENU + 0x40, 40);
  assert.equal(b.pick("take", PLANTS).cursor, 1);
  assert.equal(b.cursor(), 40);
  const other = mixed();
  other.cpu.setU16(MENU + 0x40, 3);
  assert.equal(other.pick("take", PLANTS).cursor, 0, "the first, when it isn't shown");
  assert.equal(other.cursor(), 2);
});

test("Sort goes to the game and clears the filter", () => {
  const b = mixed();
  b.pick("take", PLANTS);
  const list = b.frame("take", SELECT).list!;
  assert.equal(list.cursor, PLANTS);
  assert.equal(list.names[PLANTS], "~C05Plants~C00");
  for (let k = 0; k < PLANTS; k++) b.frame("take", UP);
  const sort = b.frame("take", CROSS);
  assert.equal(sort.got, SELECT);
  assert.deepEqual([sort.items[0], sort.label], [POTION, undefined]);
});

test("the list wraps, the back button closes it, and a kind with nothing in it is refused", () => {
  const b = mixed();
  b.frame("take", SELECT);
  assert.equal(b.frame("take", UP).list!.cursor, KINDS.length - 1);
  assert.equal(b.frame("take", CROSS).list!.cursor, KINDS.length - 1, "still open");
  assert.equal(b.sounds.at(-1), REFUSED);
  const back = b.frame("take", CIRCLE);
  assert.deepEqual([back.got, back.list, back.label], [0, undefined, undefined]);
  assert.equal(b.frame("take", CIRCLE).got, CIRCLE);
});

test("a filter whose last item is taken shows everything again", () => {
  const b = mixed();
  b.pick("take", PLANTS);
  for (const k of [2, 40]) b.slot(k, 0);
  assert.deepEqual(b.frame("take").items, [HERB + 2, 0, 0, 0]);
  b.slot(905, 0);
  const all = b.frame("take", RIGHT);
  assert.deepEqual([all.got, all.cursor, all.pages, all.label], [RIGHT, 905, 10, undefined]);
});

test("it goes when the row is left or another is opened", () => {
  const b = mixed();
  b.pick("take", PLANTS);
  for (let k = 0; k < 6; k++) b.pad();
  assert.equal(b.frame("take").label, undefined);
  b.pick("take", PLANTS);
  b.open("sell");
  assert.equal(b.frame("sell").label, undefined);
});

test("SELECT with an item's info over the grid closes it, as Sort does", () => {
  const b = mixed();
  b.cpu.setU8(MENU + 0x5d, 1);
  assert.ok(b.frame("take", SELECT).list);
  assert.equal(b.cpu.u8(MENU + 0x5d), 0);
  b.frame("take", CIRCLE);
  b.pick("take", PLANTS);
  b.cpu.setU8(MENU + 0x5d, 1);
  const info = b.frame("take");
  assert.deepEqual([info.label, info.items[0]], [undefined, HERB]);
});

test("the game keeps SELECT while it isn't picking an item", () => {
  const during = (row: Row, offset: number, value: number, why: string) => {
    const b = mixed(row);
    b.cpu.setU8(MENU + offset, value);
    const f = b.frame(row, SELECT);
    assert.deepEqual([f.got, f.list], [SELECT, undefined], why);
  };
  during("take", 0x5f, 1, "Sort asks");
  during("take", 0x39, 1, "where in the pouch");
  during("combine", 0x39, 0, "Combine opening");
  during("combine", 0x39, 3, "Combine?");
  during("sell", 0x39, 0, "Sell's own menu");
  during("sell", 0x3a, 1, "how many to sell");
  during("sell", 0x5c, 0, "Sell answers");
  during("sell", 0x37, 1, "the equipment");
});

test("the sort's preview, the equipment's grid and the other rows' are the game's", () => {
  const b = mixed();
  b.pick("take", PLANTS);
  assert.equal(b.draw(0x100).items[0], POTION, "the preview");
  assert.equal(b.draw(EQUIPMENT).items[0], POTION, "equipment");
  for (const row of [0, 4, 6]) {
    b.cpu.setU8(MENU + 0x36, row);
    assert.equal(b.draw().items[0], POTION, `row ${row}`);
  }
});

test("with Favorite equipment on, Sell's items filter and its equipment is favorites'", () => {
  const b = mixed("sell", { favorites: true });
  b.cpu.setU32(FAVORITES.rf_printer, 0x09a00000);
  assert.deepEqual(b.pick("sell", PLANTS).items, [HERB, HERB + 1, HERB + 2, 0]);
  assert.equal(b.frame("sell", RIGHT).got, 0);
  assert.equal(b.cursor(), 40);
  b.cpu.setU8(MENU + 0x37, 1);
  assert.equal(b.frame("sell", SELECT).got, 0);
});

test("live bait is with the bugs, and made bait with the tools", () => {
  for (const [id, kind] of [
    [135, "Ammo & Coatings"],
    [136, "Fish & Bugs"],
    [137, "Fish & Bugs"],
    [138, "Fish & Bugs"],
    [139, "Fish & Bugs"],
    [140, "Tools"],
    [143, "Tools"],
  ] as const) {
    const b = box();
    b.slot(7, id);
    b.open("take");
    assert.equal(b.pick("take", KINDS.indexOf(kind)).items[0], id, `${id} in ${kind}`);
    assert.equal(b.sounds.at(-1), CHOSEN);
  }
});

test("the kinds are the Item List's categories together, and every item is in one", () => {
  const KIND: Record<string, string> = {
    "Armor Spheres": "Ores & Spheres",
    "Ores & Shells": "Ores & Spheres",
    Fish: "Fish & Bugs",
    Insects: "Fish & Bugs",
    Relics: "Other",
    "Quest Items": "Other",
    Treasures: "Other",
    Books: "Other",
  };
  // Read, not imported: the generator brings the site's code with it.
  const source = readFileSync(
    new URL("../scripts/item-reference-data.ts", import.meta.url),
    "utf8",
  );
  const categories = [...source.matchAll(/\{ name: "([^"]+)", ranges: (\[\[.*?\]\]) \}/g)].map(
    ([, name, ranges]) => ({ name: name!, ranges: JSON.parse(ranges!) as [number, number][] }),
  );
  assert.equal(categories.length, 23);
  for (const { name, ranges } of categories) {
    for (const [first, last] of ranges) {
      for (const id of [first, last]) {
        const listed = KINDS.includes(name) ? name : (KIND[name] ?? "Monster Parts");
        const kind = id === LIVE_BAIT ? "Fish & Bugs" : listed;
        const b = box();
        b.slot(7, id);
        b.open("take");
        assert.equal(b.pick("take", KINDS.indexOf(kind)).items[0], id, `${id} in ${kind}`);
        assert.equal(b.sounds.at(-1), CHOSEN);
      }
    }
  }
});

for (const region of ["EU", "US", "JP", "FUC"] satisfies Region[]) {
  const disc = realDisc(region);
  test(`${region}: the calls are found on the disc`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = prepareItemFilters(game.lobbyTask);
    if (typeof found === "string") assert.fail(found);
    assert.equal(new Set(found.calls.map(({ call }) => call)).size, 7);
    const favorites = prepareFavorites(game.lobbyTask);
    if (typeof favorites === "string") assert.fail(favorites);
    assert.ok(
      favorites.calls.some(({ call }) => call === favorites.numberCall),
      "Sell Equipment's page number is favorites' without the item filters",
    );
    if (region !== "EU") return;
    for (const [name, at] of Object.entries(EXTERNS)) {
      if (name in found.externs) assert.equal(found.externs[name], at, name);
    }
    assert.deepEqual(
      found.calls.slice(0, 3).map(({ call }) => call),
      [0x09ae3c68, 0x09ae3de4, 0x09ae65d4],
    );
  });
}
