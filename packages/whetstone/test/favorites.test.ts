import assert from "node:assert/strict";
import { test } from "node:test";
import { favoritesObjects } from "../src/patches/favorites.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { improvePipsObjects } from "../src/patches/improve-pips.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const PAD_READ = 0x0890e120;
const CTRL = 0x09fff000;
const MENU = 0x09b1a848;
const BUFFER = MENU + 0xa2;
const PRINTER = 0x09a00000;
const SOUND_OBJECT = 0x09a00100;
/** EU's addresses. */
const GAME = {
  swap: 0x09aea800,
  sorted: 0x09ae74b0,
  changeRun: 0x09adf650,
  sellRun: 0x09ae2ff0,
  pages: 0x08850e58,
};
const EXTERNS = {
  rf_grid: 0x09aec6a0,
  rf_grid_layouts: 0x09b0b2e0,
  rf_grid_hud: 0x089cbbec,
  rf_favorites_sound: 0x08883988,
  rf_favorites_sound_object: 0x08a62d8c,
  rf_fill: 0x0882d8dc,
  rf_favorites_bar: 0x08838b08,
  rf_window: 0x0882fc50,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_box: 0x08830000,
  rf_favorites_change_run: GAME.changeRun,
  rf_favorites_sell_run: GAME.sellRun,
  rf_favorites_pages: GAME.pages,
};
const PIPS = {
  rf_pip_grid: EXTERNS.rf_grid,
  rf_pip_layouts: EXTERNS.rf_grid_layouts,
  rf_pip_hud: EXTERNS.rf_grid_hud,
  rf_pip_melee: 0x0894f9c4,
  rf_pip_ranged: 0x0895778c,
  rf_pip_has: 0x09aa48f8,
  rf_pip_cost: 0x09aa65d0,
  rf_pip_afford: 0x09a800e0,
  rf_pip_listed: 0x09aa65f8,
  rf_tree_smithy: 0x09aa1a18,
  rf_tree_sfx: 0x09a7ba50,
};
const FIRST_SITE = 8;
const BOX = SAVE + 0x548;
const SETS = SAVE + 0x47d4;
/** `favorites` in `rf_save_data`. */
const BITS = saved("favorites");
/** Layout 0: Arrange's and Sell's. */
const CELL = { x0: 274, y0: 40, w: 18, h: 18, dx: 19, dy: 20 };
const CALL = {
  change: 0,
  arrange: 1,
  sell: 2,
  swap: 3,
  sort: 4,
  preview: 5,
  changeRun: 6,
  sellRun: 7,
  pages: 8,
  dimmed: 9,
  picker: 10,
};
const EQUIPMENT = 0x10;
const SORTED = 0x100;
const TRIANGLE = BUTTON.triangle;
const R = BUTTON.r;
const GOLD = 0xffd21e;
const PALE = 0x8cf0ff;
const ORANGE = 0xff9628;
const MARKED = 0x13;
const REFUSED = 0x15;
const GRID_RESULT = 0x77;

/** Where the test's stand-in for quick-equip.c's rf_quick_equip_loading is. */
const QUICK_LOADING = 0x09a90000;

function box(options: { pips?: boolean; quickEquip?: boolean } = {}) {
  const targets = Object.values(CALL).map((k) =>
    k === CALL.swap
      ? GAME.swap
      : k === CALL.sort || k === CALL.preview
        ? GAME.sorted
        : k === CALL.changeRun
          ? GAME.changeRun
          : k === CALL.sellRun
            ? GAME.sellRun
            : k === CALL.pages
              ? GAME.pages
              : EXTERNS.rf_grid,
  );
  const g = bootBlob({
    objects: [...favoritesObjects(), ...(options.pips ? improvePipsObjects() : [])],
    externs: {
      ...EXTERNS,
      ...(options.pips ? PIPS : {}),
      ...(options.quickEquip ? { rf_quick_equip_loading: QUICK_LOADING } : {}),
      rf_favorites_site: FIRST_SITE,
    },
    hooks: {
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
      calls: targets.map((target, k) => ({ call: 0x09a80000 + k * 0x100, target })),
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  const s16 = (v: number) => (v << 16) >> 16;
  cpu.native.set(PAD_READ, () => 1);

  const fills: { x: number; y: number; w: number; rgb: number; alpha: number }[] = [];
  const sounds: number[] = [];
  const hints: string[] = [];
  let grids = 0;
  /** What the grid saw: its cursor, the menu's, and the IDs of the page's first cells. */
  const seen: {
    cursor: number;
    menuCursor: number;
    ids: number[];
    equipped: number[];
    pages: number;
  }[] = [];
  cpu.native.set(EXTERNS.rf_grid, () => {
    grids++;
    const first = Math.floor(s16(reg(5)) / 100) * 100;
    seen.push({
      cursor: s16(reg(5)),
      menuCursor: cpu.u16(MENU + 0x42),
      ids: Array.from({ length: 6 }, (_, k) => cpu.u16(BOX + (first + k) * 12 + 2)),
      equipped: Array.from({ length: 6 }, (_, k) => cpu.u16(SAVE + 0x44c0 + k * 2)),
      // The grid's own call of pages, for its page number, from the middle of the grid.
      pages: (() => {
        const regs = [...cpu.reg];
        const n = cpu.call(hooks.calls[CALL.pages]!, [SAVE]) | 0;
        regs.forEach((v, k) => (cpu.reg[k] = v));
        return n;
      })(),
    });
    return GRID_RESULT;
  });
  cpu.native.set(GAME.pages, () => 10);
  /** The buttons each run passed on. */
  const runs: number[] = [];
  for (const run of [GAME.changeRun, GAME.sellRun]) {
    cpu.native.set(run, () => {
      runs.push(reg(5));
      return 0;
    });
  }
  const lists: { cursor: number; names: string[] }[] = [];
  cpu.native.set(EXTERNS.rf_box, () => {
    const l = reg(5);
    const rows = cpu.u16(l + 0x12);
    const names = cpu.u32(l + 0x14);
    lists.push({
      cursor: reg(7),
      names: Array.from({ length: rows }, (_, k) => cpu.string(cpu.u32(names + k * 4))),
    });
    return 0;
  });
  cpu.native.set(EXTERNS.rf_fill, () => {
    assert.equal(reg(4), HUD);
    fills.push({
      x: s16(reg(5)),
      y: s16(reg(6)),
      w: reg(7),
      rgb: (reg(9) << 16) | (reg(10) << 8) | reg(11),
      alpha: cpu.u32(reg(29)),
    });
    return 0;
  });
  const bars: number[][] = [];
  cpu.native.set(EXTERNS.rf_favorites_bar, () => {
    assert.equal(reg(4), HUD);
    bars.push([reg(5), reg(6), reg(7), reg(8), reg(9), reg(10)]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_window, () => {
    hints.push(cpu.string(reg(6)));
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => {
    hints.push(cpu.string(reg(7)));
    return 0;
  });
  cpu.native.set(EXTERNS.rf_favorites_sound, () => {
    assert.equal(reg(4), SOUND_OBJECT);
    sounds.push(reg(6));
    return 0;
  });
  const swaps: number[][] = [];
  cpu.native.set(GAME.swap, () => {
    swaps.push([reg(5), reg(6)]);
    return 0;
  });
  for (const check of [PIPS.rf_pip_has, PIPS.rf_pip_afford]) cpu.native.set(check, () => 1);
  cpu.native.set(PIPS.rf_pip_cost, () => 0);

  const slot = (k: number, id: number, type = 5) => {
    cpu.setU8(BOX + k * 12, id ? 1 : 0);
    cpu.setU8(BOX + k * 12 + 1, type);
    cpu.setU16(BOX + k * 12 + 2, id);
    cpu.setU16(BOX + k * 12 + 10, id ? 1000 + id : 0);
  };
  /** The game's sort, by ID here: the used slots, with their used byte, into the buffer. */
  cpu.native.set(GAME.sorted, () => {
    const used: Buffer[] = [];
    for (let k = 0; k < 1000; k++) {
      if (cpu.u8(BOX + k * 12)) used.push(cpu.bytes(BOX + k * 12, 12));
    }
    const id = (b: Buffer) => b.readUInt16LE(2);
    used.sort((a, b) => id(a) - id(b));
    cpu.fill(BUFFER, 12 * 1000, 0);
    used.forEach((b, k) => cpu.write(BUFFER + k * 12, b));
    return BUFFER;
  });
  cpu.setU32(EXTERNS.rf_grid_hud, HUD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_favorites_sound_object, SOUND_OBJECT);
  [CELL.x0, CELL.y0, CELL.w, CELL.h, CELL.dx, CELL.dy].forEach((v, k) =>
    cpu.setU16(EXTERNS.rf_grid_layouts + k * 2, v),
  );
  cpu.setU8(MENU + 0x37, 1);
  cpu.setU8(MENU + 0x39, 1);
  cpu.setU8(MENU + 0x5c, 0xff);
  for (let k = 0; k < 6; k++) cpu.setU16(SAVE + 0x44c0 + k * 2, 0xffff);
  for (let s = 0; s < 20; s++)
    for (let k = 0; k < 6; k++) cpu.setU16(SETS + s * 32 + k * 2, 0xffff);
  g.init();

  const call = (which: number, args: number[]) => {
    fills.length = 0;
    hints.length = 0;
    return cpu.call(hooks.calls[which]!, args) >>> 0;
  };
  /** A grid's draw: the cells with a mark of `rgb`. */
  const draw = (which: number, cursor = 0, flags = EQUIPMENT) => {
    grids = 0;
    assert.equal(call(which, [MENU, cursor, flags, 0]), GRID_RESULT, "the grid's result");
    assert.equal(grids, 1, "the game's grid is drawn once");
    const cells = (rgb: number) => [
      ...new Set(
        fills
          .filter((f) => f.rgb === rgb)
          .map(
            (f) =>
              Math.floor((f.y - CELL.y0) / CELL.dy) * 10 + Math.floor((f.x - CELL.x0) / CELL.dx),
          ),
      ),
    ];
    return { stars: cells(GOLD), sets: cells(PALE), pips: cells(ORANGE) };
  };
  const pad = (buttons: number) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.call(hooks.stubs[0]!, [CTRL]);
  };
  const tap = () => {
    pad(TRIANGLE);
    pad(0);
  };
  /** A frame of Change Equipment or Sell: the buttons pressed, then the grid's draw. */
  const frame = (which: "change" | "sell", buttons = 0, held = buttons) => {
    pad(held);
    cpu.setU8(MENU + 0x36, which === "change" ? 3 : 5);
    call(which === "change" ? CALL.changeRun : CALL.sellRun, [MENU, buttons]);
    const cursor = cpu.u16(MENU + 0x42);
    return draw(which === "change" ? CALL.change : CALL.sell, cursor);
  };
  return {
    g,
    cpu,
    slot,
    call,
    draw,
    pad,
    tap,
    frame,
    fills,
    sounds,
    hints,
    swaps,
    bars,
    seen,
    runs,
    lists,
  };
}

test("△ on a piece stars it, and again takes the star off", () => {
  const b = box();
  b.slot(3, 7);
  b.slot(4, 8);
  assert.deepEqual(b.draw(CALL.arrange, 3).stars, []);
  assert.deepEqual(b.hints, ["~B02Favorite"]);
  b.tap();
  assert.deepEqual(b.draw(CALL.arrange, 3).stars, [3]);
  assert.deepEqual(b.draw(CALL.arrange, 3).stars, [3], "a tap counts once");
  assert.deepEqual(b.sounds, [MARKED]);
  assert.equal(b.cpu.u8(BITS), 1 << 3, "in Whetstone's save data");
  b.tap();
  assert.deepEqual(b.draw(CALL.sell, 3).stars, []);
  assert.deepEqual(b.draw(CALL.arrange, 12).stars, []);
});

test("△ counts when it's let go, and not after L or R turned a page with it", () => {
  const b = box();
  b.slot(0, 7);
  b.pad(TRIANGLE);
  assert.deepEqual(b.draw(CALL.change).stars, [], "still held");
  b.pad(TRIANGLE | R);
  b.draw(CALL.change);
  b.pad(TRIANGLE);
  b.draw(CALL.change);
  b.pad(0);
  assert.deepEqual(b.draw(CALL.change).stars, [], "it turned the page");
  b.pad(R);
  b.pad(R | TRIANGLE);
  b.pad(0);
  assert.deepEqual(b.draw(CALL.change).stars, [], "L or R was down first");
  b.tap();
  assert.deepEqual(b.draw(CALL.change).stars, [0]);
  assert.deepEqual(b.hints, ["~B02Favorite"]);
  assert.deepEqual(
    b.bars.at(-1),
    [226, 252, 82, 32, 0x801d3905, 0x80],
    "the control help's bar, longer",
  );
});

test("an empty cell can't be a favorite, and a tap elsewhere doesn't wait for the box", () => {
  const b = box();
  b.slot(0, 7);
  b.tap();
  assert.deepEqual(b.draw(CALL.arrange, 5).stars, []);
  assert.deepEqual(b.sounds, [REFUSED]);
  b.tap();
  for (let k = 0; k < 3; k++) b.pad(0);
  assert.deepEqual(b.draw(CALL.arrange, 0).stars, []);
});

test("nothing is marked while the game asks, or from the smithy or the items", () => {
  const b = box();
  b.slot(0, 7);
  const refuses = (why: string, which: number, flags = EQUIPMENT) => {
    b.tap();
    assert.deepEqual(b.draw(which, 0, flags).stars, [], why);
    assert.deepEqual(b.hints, [], why);
    b.pad(0);
    b.pad(0);
  };
  const during = (offset: number, value: number, why: string, which: number) => {
    const was = b.cpu.u8(MENU + offset);
    b.cpu.setU8(MENU + offset, value);
    refuses(why, which);
    b.cpu.setU8(MENU + offset, was);
  };
  during(0x5f, 1, "Sort asks", CALL.arrange);
  during(0x3a, 1, "the second piece to swap", CALL.arrange);
  during(0x39, 0, "Arrange's own menu", CALL.arrange);
  during(0x5c, 0, "Sell asks", CALL.sell);
  during(0x3a, 1, "a confirm in Change Equipment", CALL.change);
  refuses("info over the list", CALL.arrange, EQUIPMENT | 0x28);
  refuses("the smithy", CALL.picker);
  refuses("the items", CALL.arrange, 0);
  assert.deepEqual(b.sounds, []);
});

test("pieces in an Equipment Set show an S, on their own page", () => {
  const b = box();
  for (const k of [0, 1, 2, 105]) b.slot(k, 7);
  b.cpu.setU16(SETS, 1);
  b.cpu.setU16(SETS + 2, 105);
  b.cpu.setU16(SETS + 4, 50); // an empty slot
  b.cpu.setU16(SETS + 3 * 32 + 2, 2); // a set with no weapon is an empty one
  assert.deepEqual(b.draw(CALL.arrange).sets, [1]);
  assert.deepEqual(b.draw(CALL.change, 142).sets, [5]);
  assert.deepEqual(b.draw(CALL.picker).sets, [1], "the smithy too");
  b.draw(CALL.dimmed, 0, EQUIPMENT | 0x20);
  assert.ok(b.fills.length > 0 && b.fills.every((f) => f.alpha === 0x50), "dimmed with the grid");
});

test("a swap takes the star along", () => {
  const b = box();
  b.slot(0, 7);
  b.slot(905, 8);
  b.tap();
  b.draw(CALL.arrange, 0);
  b.slot(0, 8);
  b.slot(905, 7);
  b.call(CALL.swap, [MENU, 0, 905]);
  assert.deepEqual(b.swaps, [[0, 905]], "the game's own swap still runs");
  assert.deepEqual(b.draw(CALL.arrange, 0).stars, []);
  assert.deepEqual(b.draw(CALL.arrange, 900).stars, [5]);
});

test("Sort puts the favorites first, in the game's order", () => {
  const b = box();
  [50, 30, 0, 40, 10, 20].forEach((id, k) => b.slot(k, id));
  for (const k of [0, 1, 5]) {
    b.tap();
    b.draw(CALL.arrange, k);
  }
  const ids = (at: number) => Array.from({ length: 6 }, (_, k) => b.cpu.u16(at + k * 12 + 2));
  const used = (at: number) => Array.from({ length: 6 }, (_, k) => b.cpu.u8(at + k * 12));
  assert.equal(b.call(CALL.preview, [MENU, 1]), BUFFER);
  assert.deepEqual(ids(BUFFER), [20, 30, 50, 10, 40, 0]);
  assert.deepEqual(used(BUFFER), [1, 1, 1, 1, 1, 0]);
  assert.equal(b.cpu.u16(BUFFER + 10), 1020, "whole slots move");
  assert.deepEqual(used(BOX), [1, 1, 0, 1, 1, 1], "the box is as it was");
  assert.deepEqual(b.draw(CALL.arrange, 0, EQUIPMENT | SORTED).stars, [0, 1, 2], "in the preview");
  assert.deepEqual(b.draw(CALL.arrange).stars, [0, 1, 5], "No leaves the box alone");

  assert.equal(b.call(CALL.sort, [MENU, 1]), BUFFER);
  b.cpu.write(BOX, b.cpu.bytes(BUFFER, 12 * 1000));
  assert.deepEqual(b.draw(CALL.arrange).stars, [0, 1, 2]);
  assert.deepEqual(ids(BOX), [20, 30, 50, 10, 40, 0]);
});

test("sorting the items leaves the favorites alone", () => {
  const b = box();
  b.slot(4, 7);
  b.tap();
  b.draw(CALL.arrange, 4);
  b.call(CALL.sort, [MENU, 0]);
  assert.deepEqual(b.draw(CALL.arrange).stars, [4]);
});

test("a sold favorite doesn't star what takes its slot", () => {
  const b = box();
  b.slot(0, 7);
  b.slot(1, 8);
  for (const k of [0, 1]) {
    b.tap();
    b.draw(CALL.sell, k);
  }
  b.slot(0, 0);
  assert.deepEqual(b.draw(CALL.sell).stars, [1]);
  b.slot(0, 9);
  assert.deepEqual(b.draw(CALL.sell).stars, [1]);
});

test("with the improve pips on, the smithy's grid is drawn once with both", () => {
  const b = box({ pips: true });
  b.slot(0, 10);
  b.cpu.setU16(PIPS.rf_pip_melee + 10 * 28 + 16, 11);
  b.tap();
  b.draw(CALL.arrange, 0);
  const marks = b.draw(CALL.picker, 0, EQUIPMENT | 0x400);
  assert.deepEqual(marks, { stars: [0], sets: [], pips: [0] });
});

const SELECT = 0x1;
const UP = BUTTON.up;
const RIGHT = BUTTON.right;
const DOWN = BUTTON.down;
const LEFT = BUTTON.left;
const CROSS = BUTTON.cross;
const CIRCLE = BUTTON.circle;

/** A box with armor, and weapons on a far page. */
function mixed() {
  const b = box();
  b.slot(0, 1, 1);
  b.slot(1, 2, 3);
  b.slot(5, 7, 5);
  b.slot(905, 8, 6);
  b.slot(950, 9, 5);
  return b;
}

test("SELECT opens a list, and Weapons shows only the weapons, from the box's first page", () => {
  const b = mixed();
  b.frame("change", SELECT);
  assert.deepEqual(b.runs.at(-1), 0, "the game doesn't get SELECT");
  assert.deepEqual(b.lists.at(-1), {
    cursor: 0,
    names: ["Sort", "Weapons", "Armor", "Favorites"],
  });
  b.frame("change", DOWN);
  b.frame("change", CROSS);
  assert.deepEqual(b.runs.slice(-2), [0, 0], "nor the list's buttons");
  b.seen.length = 0;
  b.frame("change");
  assert.equal(b.cpu.u16(MENU + 0x42), 5, "the game's cursor is on the first weapon");
  assert.deepEqual(b.seen.at(-1), {
    cursor: 0,
    menuCursor: 0,
    ids: [7, 8, 9, 0, 0, 0],
    equipped: [0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff],
    pages: 1,
  });
  assert.deepEqual([b.cpu.u16(BOX + 2), b.cpu.u16(BOX + 5 * 12 + 2)], [1, 7], "put back");
  assert.equal(b.cpu.u16(MENU + 0x42), 5);
  assert.deepEqual(b.hints.slice(-2), ["~B02Favorite", "~B07Weapons"]);

  b.frame("change", RIGHT);
  assert.equal(b.cpu.u16(MENU + 0x42), 905);
  assert.equal(b.runs.at(-1), 0, "the d-pad is the blob's");
  assert.equal(b.seen.at(-1)!.cursor, 1);
  b.frame("change", LEFT);
  b.frame("change", LEFT);
  assert.equal(b.cpu.u16(MENU + 0x42), 950, "left from the first wraps to the last");
  b.frame("change", DOWN);
  assert.equal(b.cpu.u16(MENU + 0x42), 950, "down on the only row stays in its column");
  b.frame("change", CROSS);
  assert.equal(b.runs.at(-1), CROSS, "the confirm button is the game's");
});

test("in the filtered list, pieces equipped are moved with the page, and all of it is put back", () => {
  const b = mixed();
  b.cpu.setU16(SAVE + 0x44c0, 905); // the weapon
  b.cpu.setU16(SAVE + 0x44c2, 0); // a helm
  b.frame("change", SELECT);
  b.frame("change", DOWN);
  b.frame("change", CROSS);
  b.frame("change");
  assert.deepEqual(b.seen.at(-1)!.equipped.slice(0, 2), [1, 0xffff], "the weapon in cell 1");
  assert.deepEqual(
    [b.cpu.u16(SAVE + 0x44c0), b.cpu.u16(SAVE + 0x44c2)],
    [905, 0],
    "and back after the draw",
  );
});

test("Sort in the list asks as SELECT did, of the whole box", () => {
  const b = mixed();
  b.frame("change", SELECT);
  b.frame("change", DOWN);
  b.frame("change", CROSS); // Weapons
  b.frame("change", SELECT);
  assert.equal(b.lists.at(-1)!.cursor, 1, "the list opens on the filter shown");
  assert.equal(b.lists.at(-1)!.names[1], "~C05Weapons~C00");
  b.frame("change", UP);
  b.frame("change", CROSS);
  assert.equal(b.runs.at(-1), SELECT, "the game gets SELECT");
  b.frame("change");
  assert.equal(b.seen.at(-1)!.cursor, b.cpu.u16(MENU + 0x42), "the box as it is");
});

test("a filter with nothing in it is refused, and ○ shuts the list", () => {
  const b = mixed();
  b.frame("change", SELECT);
  b.frame("change", UP); // Favorites, from Sort
  b.sounds.length = 0;
  b.frame("change", CROSS);
  assert.deepEqual(b.sounds, [REFUSED]);
  assert.ok(b.lists.length > 0);
  b.lists.length = 0;
  b.frame("change", CIRCLE);
  assert.equal(b.runs.at(-1), 0, "○ is the list's");
  b.frame("change");
  assert.deepEqual(b.lists, [], "shut");
});

test("unstarring in Favorites drops the piece from the list", () => {
  const b = mixed();
  for (const cursor of [5, 905]) {
    b.cpu.setU16(MENU + 0x42, cursor);
    b.tap();
    b.frame("change");
  }
  b.frame("change", SELECT);
  b.frame("change", UP);
  b.frame("change", CROSS);
  b.frame("change");
  assert.equal(b.cpu.u16(MENU + 0x42), 905, "the piece under the cursor stays under it");
  assert.deepEqual(b.seen.at(-1)!.ids.slice(0, 3), [7, 8, 0]);
  b.tap();
  b.frame("change");
  b.frame("change");
  assert.equal(b.cpu.u16(MENU + 0x42), 5);
  assert.deepEqual(b.seen.at(-1)!.ids.slice(0, 2), [7, 0]);
  b.tap();
  b.frame("change");
  b.frame("change");
  assert.deepEqual(b.seen.at(-1)!.ids.slice(0, 2), [1, 2], "none left: all again");
});

test("△ with L or R turns the filtered list's pages; alone they're left to the game, for the cards", () => {
  const b = box();
  for (let k = 0; k < 150; k++) b.slot(k * 6, 100 + k, 5);
  b.frame("change", SELECT);
  b.frame("change", DOWN);
  b.frame("change", CROSS);
  b.sounds.length = 0;
  const turn = (side: number) => b.frame("change", side, TRIANGLE | side);
  b.frame("change", 0x200);
  assert.equal(b.cpu.u16(MENU + 0x42), 0, "R alone moves nothing here");
  assert.equal(b.runs.at(-1), 0x200, "and reaches the game");
  turn(0x200);
  assert.deepEqual(b.sounds, [0x11], "the game's page sound");
  assert.equal(b.cpu.u16(MENU + 0x42), 600, "the 101st weapon");
  assert.equal(b.seen.at(-1)!.cursor, 100);
  assert.deepEqual(b.seen.at(-1)!.ids.slice(0, 2), [200, 201]);
  assert.equal(b.seen.at(-1)!.pages, 2, "the page number says the filter's two pages");
  turn(0x200);
  assert.equal(b.seen.at(-1)!.cursor, 0, "R from the last page goes round to the first");
  turn(0x100);
  assert.equal(b.seen.at(-1)!.cursor, 100, "and L back to the last");
  turn(0x100);
  assert.equal(b.seen.at(-1)!.cursor, 0);
  b.frame("change", UP);
  assert.equal(b.seen.at(-1)!.cursor, 140, "up from the top wraps to the last row");
  b.frame("change", TRIANGLE, TRIANGLE | 0x200);
  assert.equal(b.seen.at(-1)!.cursor, 40, "△ pressed with R held turns it too");
  assert.equal(b.runs.at(-1), 0, "and only this list's");
  b.frame("change", TRIANGLE, TRIANGLE | 0x300);
  assert.equal(b.seen.at(-1)!.cursor, 40, "L and R together turn nothing, as in the game");
});

test("L and R alone turn a filtered list's pages in Sell, and don't reach the game", () => {
  const b = box();
  for (let k = 0; k < 150; k++) b.slot(k * 6, 100 + k, 5);
  b.cpu.setU8(MENU + 0x37, 1);
  b.cpu.setU8(MENU + 0x39, 1);
  b.cpu.setU8(MENU + 0x5c, 0xff);
  b.frame("sell", SELECT);
  b.frame("sell", DOWN);
  b.frame("sell", CROSS);
  b.frame("sell", 0x200);
  assert.equal(b.seen.at(-1)!.cursor, 100);
  assert.equal(b.runs.at(-1), 0);
  b.frame("sell", 0x100);
  assert.equal(b.seen.at(-1)!.cursor, 0);
});

test("leaving the screen forgets the filter", () => {
  const b = mixed();
  b.frame("change", SELECT);
  b.frame("change", DOWN);
  b.frame("change", CROSS);
  b.frame("change");
  assert.deepEqual(b.hints, ["~B02Favorite", "~B07Weapons"]);
  for (let k = 0; k < 6; k++) b.pad(0);
  b.cpu.setU16(MENU + 0x42, 0);
  b.frame("change");
  assert.deepEqual(b.hints, ["~B02Favorite"]);
  assert.equal(b.seen.at(-1)!.ids[0], 1);
  assert.equal(b.seen.at(-1)!.pages, 10, "the box's own pages");
});

test("Sell refuses a favorite, and says so", () => {
  const b = mixed();
  b.cpu.setU16(MENU + 0x42, 5);
  b.tap();
  b.frame("sell");
  b.sounds.length = 0;
  b.frame("sell", CROSS);
  assert.equal(b.runs.at(-1), 0, "the game doesn't get the confirm button");
  assert.deepEqual(b.sounds, [REFUSED]);
  assert.deepEqual(b.hints, ["~C05Favorites aren't\nfor sale.~C00"]);
  b.cpu.setU16(MENU + 0x42, 0);
  b.frame("sell", CROSS);
  assert.equal(b.runs.at(-1), CROSS, "another piece sells");
  b.frame("change", CROSS);
  assert.equal(b.runs.at(-1), CROSS, "Change Equipment takes favorites");
});

test("Sell filters too, its filter under the hint", () => {
  const b = mixed();
  b.frame("sell", SELECT);
  b.frame("sell", DOWN);
  b.frame("sell", DOWN);
  b.frame("sell", CROSS);
  b.frame("sell");
  assert.deepEqual(b.hints, ["~B02Favorite\n~B07Armor"]);
  assert.deepEqual(b.seen.at(-1)!.ids.slice(0, 3), [1, 2, 0]);
});

test("Arrange keeps SELECT for Sort", () => {
  const b = mixed();
  b.pad(SELECT);
  b.lists.length = 0;
  b.draw(CALL.arrange);
  assert.deepEqual(b.lists, []);
  assert.deepEqual(b.hints, ["~B02Favorite"]);
});

test("with the improve pips on, Change Equipment still filters", () => {
  const b = box({ pips: true });
  b.slot(0, 1, 1);
  b.slot(905, 8, 6);
  b.frame("change", SELECT);
  b.frame("change", DOWN);
  b.frame("change", CROSS);
  b.frame("change");
  assert.deepEqual(b.seen.at(-1)!.ids.slice(0, 2), [8, 0]);
});

test("while Quick equipment change loads a piece, the d-pad moves through the filter's pieces", () => {
  const b = box({ quickEquip: true });
  b.slot(0, 1, 1);
  b.slot(1, 2, 3);
  b.slot(5, 7, 5);
  b.slot(905, 8, 6);
  let loading = 0;
  const asked: number[] = [];
  b.cpu.native.set(QUICK_LOADING, () => {
    asked.push(b.cpu.reg[4]! >>> 0);
    return loading;
  });
  b.frame("change", SELECT);
  b.frame("change", DOWN);
  b.frame("change", CROSS);
  assert.equal(b.cpu.u16(MENU + 0x42), 5);
  // Equipping, and loading: the d-pad steers, and the game's grid doesn't get it.
  b.cpu.setU8(MENU + 0x3a, 2);
  loading = 1;
  b.frame("change", RIGHT);
  assert.equal(b.cpu.u16(MENU + 0x42), 905);
  assert.equal(b.runs.at(-1), 0);
  assert.equal(asked.at(-1), MENU);
  // SELECT and the rest are left to the game's wait.
  b.lists.length = 0;
  b.frame("change", SELECT | CROSS);
  assert.equal(b.runs.at(-1), SELECT | CROSS);
  assert.deepEqual(b.lists, []);
  // Equipping but not loading (Quick equipment change's wait isn't on): nothing moves.
  loading = 0;
  b.frame("change", LEFT);
  assert.equal(b.cpu.u16(MENU + 0x42), 905);
  assert.equal(b.runs.at(-1), LEFT);
});

test("without a filter, the d-pad while a piece loads is the game's", () => {
  const b = box({ quickEquip: true });
  b.slot(0, 1, 1);
  b.slot(5, 7, 5);
  b.cpu.native.set(QUICK_LOADING, () => 1);
  b.cpu.setU8(MENU + 0x3a, 2);
  b.frame("change", RIGHT);
  assert.equal(b.cpu.u16(MENU + 0x42), 0);
  assert.equal(b.runs.at(-1), RIGHT);
});

test("without Quick equipment change, a filtered list doesn't move while a piece is equipped", () => {
  const b = mixed();
  b.frame("change", SELECT);
  b.frame("change", DOWN);
  b.frame("change", CROSS);
  b.cpu.setU8(MENU + 0x3a, 2);
  b.frame("change", RIGHT);
  assert.equal(b.cpu.u16(MENU + 0x42), 5);
  assert.equal(b.runs.at(-1), RIGHT);
});

test("the Wardrobe's pieces are drawn in place of the box, which is as it was after, with no filter or list of its own", () => {
  const b = mixed();
  for (let k = 0; k < 12; k++) b.slot(100 + k, 700 + k, 2);
  const [list, worn, view] = [0x09f10000, 0x09f10100, 0x09f10200];
  const at = b.g.symbol("rf_box_view");
  const listed = Array.from({ length: 12 }, (_, k) => 111 - k);
  listed.forEach((slot, k) => b.cpu.setU16(list + k * 2, slot));
  for (let k = 0; k < 6; k++) b.cpu.setU16(worn + k * 2, k === 3 ? 110 : 0xffff);
  [list, 12, 2, worn, 1].forEach((v, k) => b.cpu.setU32(view + k * 4, v));
  b.frame("change", SELECT);
  b.frame("change", DOWN);
  b.frame("change", CROSS); // a filter of the player's own
  const memory = () => [
    ...Array.from({ length: 300 }, (_, k) => b.cpu.u32(BOX + k * 4)),
    ...Array.from({ length: 6 }, (_, k) => b.cpu.u16(SAVE + 0x44c0 + k * 2)),
  ];
  b.cpu.setU16(MENU + 0x42, 109);
  const before = memory();
  const draw = () => {
    b.cpu.setU32(at, view);
    const drawn = b.draw(CALL.change, 109);
    b.cpu.setU32(at, 0);
    return drawn;
  };
  draw();
  assert.deepEqual(b.seen.at(-1)!.ids, [711, 710, 709, 708, 707, 706]);
  assert.equal(b.seen.at(-1)!.cursor, 2);
  assert.equal(b.seen.at(-1)!.equipped[3], 1, "the second cell marked worn");
  assert.equal(b.seen.at(-1)!.pages, 1);
  assert.deepEqual(memory(), before);
  b.tap();
  assert.deepEqual(draw().stars, [], "△ behind the Show list marks nothing");
  b.cpu.setU32(view + 16, 0);
  assert.deepEqual(draw().stars, [], "nor once it's closed");
  b.tap();
  assert.deepEqual(draw().stars, [2]);
});
