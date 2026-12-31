import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK } from "../src/patches/game-hooks.js";
import { improvePipsObjects } from "../src/patches/improve-pips.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";

const PAD_READ = 0x0890e120;
const CTRL = 0x09fff000;
/** EU's addresses. */
const EXTERNS = {
  rf_pip_grid: 0x09aec6a0,
  rf_pip_layouts: 0x09b0b2e0,
  rf_pip_hud: 0x089cbbec,
  rf_pip_melee: 0x0894f9c4,
  rf_pip_ranged: 0x0895778c,
  rf_pip_has: 0x09aa48f8,
  rf_pip_cost: 0x09aa65d0,
  rf_pip_afford: 0x09a800e0,
  rf_pip_listed: 0x09aa65f8,
  rf_fill: 0x0882d8dc,
  rf_tree_smithy: 0x09aa1a18,
  rf_tree_sfx: 0x09a7ba50,
  rf_print: 0x088920a8,
  rf_printer: 0x09a00204,
  rf_box: 0x08830000,
};
/** The smithy's object, and the printer. */
const SHOP = 0x09b10040;
const PRINTER = 0x09a10000;
const {
  select: SELECT,
  cross: CROSS,
  circle: CIRCLE,
  triangle: TRIANGLE,
  up: UP,
  right: RIGHT,
  down: DOWN,
} = BUTTON;
const ZENNY = SAVE + 0x696f0;
const BOX = SAVE + 0x548;
const MELEE = 5;
const RANGED = 6;
const IMPROVE = 0x410;
/** Layout 3, the one Improve's picker draws with. */
const LAYOUT = 3;
const CELL = { x0: 244, y0: 32, w: 18, h: 18, dx: 22, dy: 20 };
const GRID_RESULT = 0x77;

/** The picker: the grid's call through hook 8, the game's checks and a box. */
function picker() {
  const g = bootBlob({
    objects: improvePipsObjects(),
    externs: EXTERNS,
    hooks: {
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
      calls: [
        { call: 0x09a8079c + 0x14, target: EXTERNS.rf_pip_grid },
        { call: 0x09a7ab84, target: EXTERNS.rf_tree_smithy },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.native.set(PAD_READ, () => 1);
  const sounds: number[] = [];
  const printed: string[] = [];
  /** Each print's glyph width and height, and where. */
  const glyphs: { w: number; h: number; x: number; y: number }[] = [];
  /** What the grid's draw saw in the box's first cells. */
  const drawn: number[][] = [];
  cpu.native.set(EXTERNS.rf_tree_smithy, () => 0);
  cpu.native.set(EXTERNS.rf_tree_sfx, () => {
    assert.equal(reg(4), SHOP - 0x40, "the town");
    sounds.push(reg(5));
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => {
    // print(printer, x, y, format, ...): one %s, as the blob prints.
    printed.push(cpu.string(reg(7)).replace("%s", cpu.string(reg(8))));
    glyphs.push({ w: cpu.u8(PRINTER + 0x12c), h: cpu.u8(PRINTER + 0x12d), x: reg(5), y: reg(6) });
    return 0;
  });
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  /** SELECT's list, each frame it's drawn: its cursor and rows. */
  const lists: { cursor: number; names: string[] }[] = [];
  cpu.native.set(EXTERNS.rf_box, () => {
    const l = reg(5);
    const rows = cpu.u16(l + 0x12);
    const names = cpu.u32(l + 0x14);
    assert.equal(cpu.string(reg(6)), "Show~C00");
    lists.push({
      cursor: reg(7),
      names: Array.from({ length: rows }, (_, k) => cpu.string(cpu.u32(names + k * 4))),
    });
    return 0;
  });

  const grids: number[][] = [];
  const fills: { x: number; y: number; w: number; h: number; rgba: number[] }[] = [];
  cpu.native.set(EXTERNS.rf_pip_grid, () => {
    grids.push([reg(4), reg(5), reg(6), reg(7)]);
    drawn.push(Array.from({ length: 3 }, (_, k) => cpu.u16(BOX + k * 12 + 2)));
    return GRID_RESULT;
  });
  cpu.native.set(EXTERNS.rf_fill, () => {
    assert.equal(reg(4), HUD);
    const s16 = (v: number) => (v << 16) >> 16;
    fills.push({
      x: s16(reg(5)),
      y: s16(reg(6)),
      w: reg(7),
      h: reg(8),
      rgba: [reg(9), reg(10), reg(11), cpu.u32(reg(29))],
    });
    return 0;
  });
  // The pouch and box together: how many of each item.
  const items = new Map<number, number>();
  let checks = 0;
  cpu.native.set(EXTERNS.rf_pip_has, () => {
    checks++;
    return (items.get(reg(5)) ?? 0) >= (reg(6) | 0) ? 1 : 0;
  });
  cpu.native.set(EXTERNS.rf_pip_cost, () => {
    assert.ok(reg(5) === MELEE || reg(5) === RANGED);
    return 500 * (reg(5) === RANGED ? 2 : 1);
  });
  cpu.native.set(EXTERNS.rf_pip_afford, () => (cpu.u32(ZENNY) >= reg(5) ? 1 : 0));
  const listed = new Set<number>();
  cpu.native.set(EXTERNS.rf_pip_listed, () => {
    assert.equal(reg(5), RANGED);
    return listed.has(reg(6)) ? 1 : 0;
  });
  cpu.setU32(EXTERNS.rf_pip_hud, HUD);
  const l = EXTERNS.rf_pip_layouts + LAYOUT * 24;
  [CELL.x0, CELL.y0, CELL.w, CELL.h, CELL.dx, CELL.dy].forEach((v, k) => cpu.setU16(l + k * 2, v));
  cpu.setU32(ZENNY, 10000);

  /** A row of the upgrade table: what improving into `id` takes, and what `id` improves into. */
  const row = (
    table: number,
    id: number,
    o: { materials?: [number, number][]; into?: number[] },
  ) => {
    const at = table + id * 28;
    (o.materials ?? []).forEach(([item, amount], k) => {
      cpu.setU16(at + k * 4, item);
      cpu.setU16(at + k * 4 + 2, amount);
    });
    (o.into ?? []).forEach((t, k) => cpu.setU16(at + 16 + k * 2, t));
  };
  const slot = (k: number, type: number, id: number, used = true) => {
    cpu.setU8(BOX + k * 12, used ? 1 : 0);
    cpu.setU8(BOX + k * 12 + 1, type);
    cpu.setU16(BOX + k * 12 + 2, id);
  };
  g.init(0, SAVE);

  /** The picker's draw of the grid: the cells its pips are on. */
  const draw = (cursor = 0, flags = IMPROVE) => {
    fills.length = 0;
    const v0 = cpu.call(hooks.calls[0]!, [0x09b154c0, cursor, flags, LAYOUT]) >>> 0;
    assert.equal(v0, GRID_RESULT, "the grid's result");
    const inner = fills.filter((f) => f.w === 3);
    assert.equal(fills.length, inner.length * 2, "each pip in a frame");
    return inner.map((f) => {
      const col = (f.x - CELL.x0 - 1) / CELL.dx;
      const r = (f.y - CELL.y0 - 1) / CELL.dy;
      assert.ok(
        Number.isInteger(col) && Number.isInteger(r),
        `${f.x}, ${f.y} is in a cell's corner`,
      );
      return r * 10 + col;
    });
  };
  /** A frame's pad read with `held` down: what the game is left with. */
  const pad = (held = 0) => {
    cpu.setU32(CTRL + 4, held);
    cpu.call(hooks.stubs[0]!, [CTRL]);
    return cpu.u32(CTRL + 4);
  };
  /** The smithy's object in Improve's box, slid in, its cursor on `slot`. */
  const box = (slot = 0) => {
    cpu.setU8(SHOP + 0x20, 2);
    cpu.setU8(SHOP + 0x21, 6);
    cpu.setU8(SHOP + 0x24, 0);
    cpu.setU8(SHOP + 0x25, 1);
    cpu.setU32(SHOP + 0x4c, 1 | 4);
    cpu.setU32(SHOP + 0x18, 6);
    cpu.setU32(SHOP + 0x40, slot);
  };
  /** A frame: the pad with `held`, the smithy's task, then its draw of the grid on the game's cursor. */
  const frame = (held = 0) => {
    printed.length = 0;
    glyphs.length = 0;
    sounds.length = 0;
    lists.length = 0;
    const left = pad(held);
    cpu.call(hooks.calls[1]!, [SHOP]);
    const pips = draw(cpu.u32(SHOP + 0x40));
    return {
      left,
      pips,
      printed: [...printed],
      glyphs: [...glyphs],
      sounds: [...sounds],
      cursor: cpu.u32(SHOP + 0x40),
      list: lists[0],
    };
  };
  return {
    cpu,
    draw,
    pad,
    box,
    frame,
    drawn,
    row,
    slot,
    items,
    listed,
    grids,
    fills,
    checks: () => checks,
  };
}

/** A box: Bone Kris (10) into 11, which takes what's held; 12 into 13, which takes more. */
function stocked() {
  const p = picker();
  p.items.set(100, 3);
  p.items.set(101, 1);
  p.row(EXTERNS.rf_pip_melee, 10, { into: [0, 11] });
  p.row(EXTERNS.rf_pip_melee, 11, { materials: [[100, 2]] });
  p.row(EXTERNS.rf_pip_melee, 12, { into: [13] });
  p.row(EXTERNS.rf_pip_melee, 13, {
    materials: [
      [100, 1],
      [101, 2],
    ],
  });
  p.row(EXTERNS.rf_pip_ranged, 3, { into: [4] });
  p.row(EXTERNS.rf_pip_ranged, 4, { materials: [[101, 1]] });
  p.row(EXTERNS.rf_pip_ranged, 5, { into: [4] });
  p.listed.add(3);
  p.slot(0, MELEE, 10);
  p.slot(1, MELEE, 12);
  p.slot(15, RANGED, 3);
  p.slot(17, RANGED, 5); // no upgrade row of its own
  p.slot(23, 1, 10); // armor
  p.slot(24, MELEE, 10, false); // empty
  return p;
}

test("the grid is drawn as the game asked, with a pip on each weapon that can be improved", () => {
  const p = stocked();
  assert.deepEqual(p.draw(), [0, 15]);
  assert.deepEqual(p.grids, [[0x09b154c0, 0, IMPROVE, LAYOUT]]);
  const [frame, pip] = p.fills;
  assert.deepEqual(frame, { x: 244, y: 32, w: 5, h: 5, rgba: [0x10, 0x10, 0x10, 0xff] });
  assert.deepEqual(pip, { x: 245, y: 33, w: 3, h: 3, rgba: [0xff, 0x96, 0x28, 0xff] });
});

test("short of zenny, no pip", () => {
  const p = stocked();
  p.cpu.setU32(ZENNY, 999);
  assert.deepEqual(p.draw(), [0], "the bow's 1000 is too much");
  p.cpu.setU32(ZENNY, 499);
  assert.deepEqual(p.draw(), [], "the zenny changed: worked out again");
});

test("other pickers, and other lists, have no pips", () => {
  const p = stocked();
  assert.deepEqual(p.draw(0, 0x10), [], "the box, every kind");
  assert.deepEqual(p.draw(0, 0x400), [], "not the equipment box");
  assert.deepEqual(p.draw(0, IMPROVE | 0x100), []);
  assert.equal(p.grids.length, 3, "each still drawn");
});

test("pips are worked out once a page, again for a slot that changes", () => {
  const p = stocked();
  p.draw();
  const first = p.checks();
  p.pad();
  p.items.set(101, 2); // 12 into 13 now has what it takes
  assert.deepEqual(p.draw(), [0, 15], "kept while the picker shows");
  assert.equal(p.checks(), first, "nothing checked again");
  p.slot(2, MELEE, 10);
  assert.deepEqual(p.draw(), [0, 2, 15], "a slot that changed");
  // Away from the picker (pad reads without its draw), then back: all again.
  p.pad();
  p.pad();
  p.pad();
  assert.deepEqual(p.draw(), [0, 1, 2, 15]);
});

test("a later page shows its own box slots", () => {
  const p = stocked();
  p.slot(100 + 42, MELEE, 10);
  assert.deepEqual(p.draw(142), [42]);
  assert.deepEqual(p.draw(0), [0, 15]);
});

/** Opens SELECT's list and picks row `row`, down from where it opens, with a frame between presses. */
function show(p: ReturnType<typeof picker>, row: number) {
  const { list } = p.frame(SELECT);
  p.frame(0);
  for (let k = 0; k < (row - list!.cursor + list!.names.length) % list!.names.length; k++) {
    p.frame(DOWN);
    p.frame(0);
  }
  const f = p.frame(CROSS);
  p.frame(0);
  return f;
}

test("SELECT in Improve's box opens Sort's list, as Change Equipment's: Show All or Can improve", () => {
  const p = stocked();
  p.box(1);
  let f = p.frame();
  assert.deepEqual(f.printed, ["~B07", "Sort"], "SELECT's hint, as the game's own Sort");
  assert.deepEqual(
    f.glyphs,
    [
      { w: 14, h: 16, x: 18, y: 80 },
      { w: 14, h: 14, x: 40, y: 80 },
    ],
    "the icon at 16 and the word at 14 after it, as the game's □Info",
  );
  assert.equal(f.list, undefined);
  f = p.frame(SELECT);
  assert.equal(f.left, 0, "SELECT is the list's, not the game's");
  assert.deepEqual(f.sounds, [0]);
  assert.deepEqual(
    f.list,
    { cursor: 0, names: ["All", "Can improve"] },
    "no weapon names: no Can temper",
  );
  // While it's open, every button is the list's: held ones too, until let go.
  f = p.frame(SELECT | RIGHT);
  assert.equal(f.left, 0);
  assert.equal(f.cursor, 1, "the box's cursor stays");
  f = p.frame(DOWN);
  assert.equal(f.left, 0);
  assert.deepEqual(f.list, { cursor: 1, names: ["All", "Can improve"] });
  assert.deepEqual(f.sounds, [1]);
  assert.deepEqual(p.frame(DOWN).list!.cursor, 1, "held: not again");
  p.frame(0);
  assert.equal(p.frame(UP).list!.cursor, 0);
  p.frame(0);
  assert.equal(p.frame(UP).list!.cursor, 1, "round");
  p.frame(0);
  f = p.frame(CROSS | TRIANGLE);
  assert.equal(f.left, 0, "× chooses; △ doesn't temper");
  assert.equal(f.list, undefined, "closed");
  assert.deepEqual(f.sounds, [0]);
  assert.equal(p.frame(CROSS).left, 0, "× held from the list stays the list's");
  assert.equal(p.frame(0).left, 0);
  assert.equal(p.frame(CROSS).left, CROSS, "a new press is the game's");
});

test("Can improve shows only the weapons that can be improved, packed from the first cell", () => {
  const p = stocked();
  p.box(1);
  p.frame();
  let f = show(p, 1);
  assert.deepEqual(f.printed, ["~B07", "Sort", "Show: ~C05Can improve~C00"]);
  // Can improve: slots 0 and 15, in cells 0 and 1; the game's cursor is the first's slot.
  assert.equal(f.cursor, 0);
  assert.deepEqual(f.pips, [0, 1]);
  assert.deepEqual(
    p.grids.at(-1),
    [0x09b154c0, 0, IMPROVE, LAYOUT],
    "the grid's cursor is the filter's",
  );
  assert.deepEqual(p.drawn.at(-1), [10, 3, 0], "the weapons in its first cells for the draw");
  assert.deepEqual(
    [0, 1, 2].map((k) => p.cpu.u16(BOX + k * 12 + 2)),
    [10, 12, 0],
    "and the box as it was after",
  );
  // The list is made once, not again each frame in the box.
  const checked = p.checks();
  p.frame(0);
  p.frame(0);
  assert.equal(p.checks(), checked, "nothing checked again while the box shows");
  // The d-pad's newly pressed moves the filter's cursor, not the game's.
  f = p.frame(RIGHT);
  assert.equal(f.left, 0);
  assert.equal(f.cursor, 15);
  assert.deepEqual(f.sounds, [1]);
  assert.deepEqual(p.grids.at(-1)![1], 1);
  assert.equal(p.frame(RIGHT).cursor, 15, "held, not again at once");
  assert.equal(p.frame(0).cursor, 15);
  assert.equal(p.frame(RIGHT).cursor, 0, "round to the first");
  assert.equal(p.frame(DOWN).cursor, 0, "one row: down stays");
  assert.equal(p.frame(BUTTON.l).left, 0, "L is the filter's too");
  // The list again shows the filter in a setting's colour, its cursor on it.
  p.frame(0);
  f = p.frame(SELECT);
  assert.deepEqual(f.list, { cursor: 1, names: ["All", "~C05Can improve~C00"] });
});

test("with □'s info open the d-pad is the game's, to turn its pages, and the weapon stays", () => {
  const p = stocked();
  p.box(1);
  p.frame();
  show(p, 1);
  p.frame(RIGHT);
  p.frame(0);
  for (const info of [1, 2]) {
    p.cpu.setU8(SHOP + 0x22, info); // shown, then on its way out
    const f = p.frame(RIGHT);
    assert.equal(f.left, RIGHT, "the game's");
    assert.equal(f.cursor, 15);
    assert.deepEqual(f.sounds, []);
    p.frame(0);
    const s = p.frame(SELECT);
    assert.equal(s.list, undefined, "SELECT opens no list over it");
    assert.equal(s.left, 0);
    p.frame(0);
  }
  p.cpu.setU8(SHOP + 0x22, 0);
  const f = p.frame(RIGHT);
  assert.equal(f.left, 0, "closed: the filter's again");
  assert.equal(f.cursor, 0);
});

test("the list: ○ or SELECT closes it as it was, All shows the box, and leaving Improve clears it", () => {
  const p = stocked();
  p.box(1);
  p.frame();
  show(p, 1);
  p.frame(SELECT);
  p.frame(0);
  p.frame(DOWN);
  p.frame(0);
  let f = p.frame(CIRCLE);
  assert.equal(f.left, 0);
  assert.equal(f.list, undefined);
  assert.deepEqual(f.sounds, [3]);
  p.frame(0);
  p.frame(SELECT);
  p.frame(0);
  assert.equal(p.frame(SELECT).list, undefined, "SELECT closes it too");
  p.frame(0);
  assert.deepEqual(
    p.frame(0).printed,
    ["~B07", "Sort", "Show: ~C05Can improve~C00"],
    "still filtered",
  );
  f = show(p, 0);
  assert.deepEqual(f.printed, ["~B07", "Sort"]);
  assert.equal(f.cursor, 0, "the game's cursor where the filter left it");
  assert.deepEqual(f.pips, [0, 15]);
  assert.equal(p.frame(RIGHT).left, RIGHT, "the d-pad is the game's again");
  p.frame(0);
  show(p, 1);
  // Out to Weaponcraft's menu and back: All.
  p.cpu.setU8(SHOP + 0x21, 2);
  p.frame(0);
  p.box(1);
  f = p.frame(0);
  assert.deepEqual(f.printed, ["~B07", "Sort"]);
  assert.equal(f.cursor, 1);
  // Nothing to improve: Can improve is refused, and the list stays.
  p.items.clear();
  p.frame(0);
  p.frame(SELECT);
  p.frame(0);
  p.frame(DOWN);
  p.frame(0);
  f = p.frame(CROSS);
  assert.deepEqual(f.sounds, [7]);
  assert.deepEqual(f.list, { cursor: 1, names: ["All", "Can improve"] });
  assert.deepEqual(f.printed, ["~B07", "Sort"]);
  // Out of the box with it open: closed.
  p.cpu.setU8(SHOP + 0x21, 7);
  p.frame(0);
  p.frame(0);
  p.box(1);
  assert.equal(p.frame(0).list, undefined);
});

test("away from the box, its buttons are the game's", () => {
  const p = stocked();
  p.box(1);
  p.frame();
  p.cpu.setU8(SHOP + 0x21, 7);
  p.frame(0);
  assert.equal(p.frame(SELECT).left, SELECT);
  p.box(1);
  p.cpu.setU32(SHOP + 0x18, 3);
  p.frame(0);
  assert.equal(p.frame(SELECT).left, SELECT, "the windows still sliding in");
});
