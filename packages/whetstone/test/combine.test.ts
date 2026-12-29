import assert from "node:assert/strict";
import { test } from "node:test";
import { combineObjects, combineReport, prepareBoxCombine } from "../src/patches/combine.js";
import {
  FIRST_CALL_SITE,
  MENU,
  MENU_ENTRIES,
  NO_SITE,
  type MenuSites,
} from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import { BUTTON, GAME_TASK, HUD, SAVE, bootBlob, overlayOf } from "./game.js";

const POUCH = SAVE + 0x6aea6;
/** pouch-slots.c's pouch, moved into the save data, and its slot count. */
const LIVE = SAVE + 0x6746a;
const LIVE_FN = 0x0890e300;
const SIZE_FN = 0x0890e310;
const HOME_FN = 0x0890e320;
const PRINTER = 0x08b10000;
const OBJECT = 0x09c00000;
const HUNTER = 0x09b00000;
const RECIPE = 0x09bf0000;
const LOG = 0x09a10000;
/** EU's addresses (src/patches/combine.ts and menu.ts on the EU disc). */
const EXTERNS = {
  rf_combine: 0x0885b82c,
  rf_combine_site: FIRST_CALL_SITE,
  rf_combine_amounts: 0x089a5b50,
  rf_pouch_slot: 0x08856884,
  rf_pouch_room: 0x088569f8,
  rf_pouch_add: 0x088d72a4,
  rf_save_object: 0x089cc438,
  rf_log_text: 0x088307bc,
  rf_log_object: 0x089cbbec,
  rf_window: 0x0882fc50,
  rf_arrows: 0x0882e6f0,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_box_combine_site: FIRST_CALL_SITE + 1,
  rf_box_count: 0x0885c33c,
  rf_box_room: 0x0885c498,
  rf_box_take: 0x0885bb00,
  rf_add_to_box: 0x08853abc,
};
/** combine_run's call of combine() (EU). */
const CALL = 0x0881e3f0;
/** The Item Box's Combine (EU lobby_task): its call of combine(), its run and its draw. */
const BOX_CALLS = [
  { call: 0x09adf1a8, target: EXTERNS.rf_combine },
  { call: 0x09adcebc, target: 0x09adeb30 },
  { call: 0x09ae3968, target: 0x09ae3d30 },
];
const BOX_MENU = 0x09b0ac78;
const SITES: MenuSites[] = [
  {
    menu: MENU.quest,
    entry: MENU_ENTRIES.quest - 1,
    label: { call: 0x08818f14, target: 0x09a63198 },
    placeholder: 0x78,
    select: { call: 0x08848f58, target: 0x08849120 },
    run: { call: 0x08849024, target: 0x08849214 },
    draw: { call: 0x0883f854, target: 0x0883fad4 },
  },
];
const B = BUTTON;
const HERB = 0x0d;
const MUSHROOM = 0x2a;
const POTION = 0x5f;
const GARBAGE = 0x9b;

const utf8 = (s: string) => Buffer.from(s, "latin1").toString("utf8");

function pouch(
  o: { room?: number; each?: number; live?: number; size?: number; home?: boolean } = {},
) {
  const g = bootBlob({
    objects: combineObjects(),
    externs: {
      ...EXTERNS,
      ...(o.live !== undefined && { rf_pouch_live: LIVE_FN, rf_pouch_size: SIZE_FN }),
      ...(o.home && { rf_pouch_home: HOME_FN }),
    },
    hooks: {
      menus: SITES,
      calls: [{ call: CALL, target: EXTERNS.rf_combine }],
    },
  });
  const { cpu, arg } = g;
  let homes = 0;
  if (o.live !== undefined) {
    cpu.native.set(LIVE_FN, () => o.live!);
    cpu.native.set(SIZE_FN, () => o.size ?? 24);
  }
  if (o.home) cpu.native.set(HOME_FN, () => (homes++, 0));
  const hooks = g.hooks!;
  const stubs = hooks.menus[MENU.quest]!;
  cpu.setU32(EXTERNS.rf_save_object, SAVE);
  cpu.setU32(EXTERNS.rf_log_object, LOG);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU8(PRINTER + 0x12f, 3);
  cpu.setU8(HUD + 0x534, 10);
  // The menu has its Combine open, at "Combine?".
  cpu.setU8(HUD + 0x52d, 1);
  cpu.setU8(HUD + 0x57c, 1);
  cpu.setU8(HUD + 0x57d, 1);
  cpu.setU8(HUD + 0x5b8, 2);
  cpu.setU32(HUD + 0x5a8, RECIPE);
  cpu.setU16(RECIPE + 2, POTION);
  cpu.setU8(RECIPE + 5, 4);
  cpu.setU8(EXTERNS.rf_combine_amounts + 4, o.each ?? 1);

  const slots: [number, number][] = [];
  const put = (k: number, item: number, n: number) => {
    slots[k] = [item, n];
    cpu.setU16(POUCH + k * 4, item);
    cpu.setU16(POUCH + k * 4 + 2, n);
  };
  /** A slot past the game's 24, in pouch-slots.c's own pouch. */
  const putLive = (k: number, item: number, n: number) => {
    assert.ok(o.live, "a live pouch");
    cpu.setU16(o.live + k * 4, item);
    cpu.setU16(o.live + k * 4 + 2, n);
  };
  const ingredients = (item1: number, n1: number, item2: number, n2: number) => {
    put(0, item1, n1);
    put(3, item2, n2);
    cpu.setU16(HUD + 0x5ac, item1);
    cpu.setU16(HUD + 0x5ae, item2);
    cpu.setU8(HUD + 0x5b0, 0);
    cpu.setU8(HUD + 0x5b1, 3);
  };
  cpu.native.set(EXTERNS.rf_pouch_slot, () => {
    assert.equal(arg(0), SAVE);
    return POUCH + arg(1) * 4;
  });
  cpu.native.set(EXTERNS.rf_pouch_room, () => {
    assert.equal(arg(0), SAVE);
    assert.equal(arg(1), POTION);
    return o.room ?? 10;
  });
  /** The game's combine, succeeding or not as `outcomes` says (a success makes 1). */
  const outcomes: boolean[] = [];
  const combines: number[][] = [];
  cpu.native.set(EXTERNS.rf_combine, () => {
    combines.push([arg(0), arg(2), arg(3), cpu.reg[8]! >>> 0, cpu.reg[9]! >>> 0]);
    for (const item of [arg(3), cpu.reg[8]! >>> 0]) {
      const k = slots.findIndex((s) => s?.[0] === item);
      if (k >= 0) cpu.setU16(POUCH + k * 4 + 2, cpu.u16(POUCH + k * 4 + 2) - 1);
    }
    const ok = outcomes.shift() ?? true;
    cpu.setU8(arg(1), ok ? (o.each ?? 1) : 0);
    return ok ? POTION : -1;
  });
  const added: number[][] = [];
  cpu.native.set(EXTERNS.rf_pouch_add, () => (added.push([arg(0), arg(1), arg(2) | 0]), 0));
  const log: string[] = [];
  cpu.native.set(EXTERNS.rf_log_text, () => {
    assert.equal(arg(0), LOG);
    log.push(cpu.string(arg(1)));
    return 0;
  });
  const runs: number[] = [];
  cpu.native.set(SITES[0]!.run.target, () => (runs.push(arg(2)), 0));
  cpu.native.set(SITES[0]!.draw.target, () => 0);
  const drawn: string[] = [];
  cpu.native.set(EXTERNS.rf_window, () => {
    assert.equal(cpu.u8(HUD + 0x534), 14, "above the HUD");
    drawn.push(cpu.string(arg(2)));
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => (drawn.push(utf8(cpu.string(cpu.reg[8]! >>> 0))), 0));
  cpu.native.set(EXTERNS.rf_arrows, () => 0);
  g.init(0, SAVE);

  return {
    cpu,
    ingredients,
    putLive,
    homes: () => homes,
    outcomes,
    combines,
    added,
    log,
    runs,
    drawn,
    /** A frame of the menu running Combine with `buttons`, and its draw. */
    frame: (buttons = 0) => {
      drawn.length = 0;
      cpu.call(stubs.run, [HUD, 1, buttons]);
      cpu.call(stubs.draw, [HUD]);
    },
    /** combine_run's × on Yes: the call, and the amount it leaves. */
    combine: () => {
      cpu.setU8(HUD + 0x5e5, 0xee);
      cpu.reg[8] = 0x55555555; // the stub doesn't keep $t0
      const result = cpu.call(hooks.calls[0]!, [OBJECT, HUD + 0x5e5, HUNTER, cpu.u16(HUD + 0x5ac)]);
      return { result: result | 0, amount: cpu.u8(HUD + 0x5e5) };
    },
  };
}

test("left and right pick how many, up to the ingredients; × combines that many", () => {
  const p = pouch();
  p.ingredients(HERB, 7, MUSHROOM, 5);
  p.frame();
  assert.deepEqual(p.drawn, ["How many?", "×1"]);
  for (let k = 0; k < 3; k++) p.frame(B.right | B.up);
  assert.deepEqual(p.drawn, ["How many?", "×4"]);
  assert.deepEqual(p.runs.slice(-1), [B.up], "the game gets the rest of the buttons");
  p.frame(B.right);
  p.frame(B.right); // past the 5 mushrooms: back to 1
  assert.deepEqual(p.drawn, ["How many?", "×1"]);
  p.frame(B.left);
  assert.deepEqual(p.drawn, ["How many?", "×5"]);

  assert.deepEqual(p.combine(), { result: POTION, amount: 5 });
  assert.equal(p.combines.length, 5);
  assert.deepEqual(p.combines[0], [OBJECT, HUNTER, HERB, MUSHROOM, 0]);
  assert.deepEqual(p.added, []);
  assert.deepEqual(p.log, []);
});

test("the pouch's room for the result limits it, by the most one combine makes", () => {
  const p = pouch({ room: 7, each: 3 });
  p.ingredients(HERB, 10, MUSHROOM, 10);
  p.frame(B.left);
  assert.deepEqual(p.drawn, ["How many?", "×2"]);
  assert.deepEqual(p.combine(), { result: POTION, amount: 6 });

  const same = pouch();
  same.ingredients(HERB, 7, HERB, 7);
  same.cpu.setU16(POUCH + 3 * 4, 0); // one stack of 7, picked twice
  same.cpu.setU8(HUD + 0x5b1, 0);
  same.frame(B.left);
  assert.deepEqual(same.drawn, ["How many?", "×3"], "two of the same: 7 makes 3");
});

test("one at most: the game's own Combine, untouched", () => {
  for (const [room, n1] of [
    [-1, 5],
    [10, 1],
  ] as const) {
    const p = pouch({ room });
    p.ingredients(HERB, n1, MUSHROOM, 5);
    p.frame(B.right);
    assert.deepEqual(p.drawn, [], "no count to pick");
    assert.deepEqual(p.runs, [B.right], "right moves the pouch's cursor as ever");
    assert.deepEqual(p.combine(), { result: POTION, amount: 1 });
    assert.equal(p.combines.length, 1);
  }
});

test("ingredients in the slots past 24 count, and the town's window moves home first", () => {
  const p = pouch({ live: LIVE, size: 32, room: 99, home: true });
  p.ingredients(HERB, 2, MUSHROOM, 5);
  p.putLive(30, HERB, 7);
  p.frame(B.left);
  assert.deepEqual(p.drawn, ["How many?", "×5"], "2 in the pouch and 7 past 24 make 5");
  assert.ok(p.homes() > 0, "the window is at slot 0");
});

test("the slots past 24 are free slots too, for the failures' Garbage", () => {
  const p = pouch({ live: LIVE, size: 26, room: 99, home: true });
  p.ingredients(HERB, 2, MUSHROOM, 2);
  // The game's 24 full apart from the ingredients, slots 24 and 25 free.
  for (let k = 0; k < 24; k++) {
    if (k === 0 || k === 3) continue;
    p.cpu.setU32(POUCH + k * 4, 0x0001_0001);
  }
  p.frame(B.left);
  p.outcomes.push(true, false);
  assert.deepEqual(p.combine(), { result: POTION, amount: 1 });
  assert.deepEqual(p.added, [[HUNTER, GARBAGE, 1]], "the free slots past 24 leave Garbage room");
  assert.deepEqual(p.log, ["1 of 2 combinations failed."]);
});

test("with the game's 24 slots the pouch is as it was: no window move, nothing past 24", () => {
  const same = pouch({ live: LIVE, size: 24, home: true });
  same.ingredients(HERB, 2, MUSHROOM, 5);
  same.putLive(24, HERB, 20);
  same.frame(B.left);
  assert.deepEqual(same.drawn, ["How many?", "×2"], "20 past the game's 24 aren't the pouch's");
  assert.equal(same.homes(), 0, "there's no window to move");

  const unlinked = pouch();
  unlinked.ingredients(HERB, 2, MUSHROOM, 5);
  unlinked.cpu.setU32(POUCH + 24 * 4, 0x000e_0001); // where the bow's marker is
  unlinked.frame(B.left);
  assert.deepEqual(unlinked.drawn, ["How many?", "×2"], "without pouch-slots its 24 are all");
});

test("failures: their Garbage and a line in the log", () => {
  const p = pouch();
  p.ingredients(HERB, 5, MUSHROOM, 5);
  for (let k = 0; k < 3; k++) p.frame(B.right);
  p.outcomes.push(true, false, true, false);
  assert.deepEqual(p.combine(), { result: POTION, amount: 2 });
  assert.deepEqual(p.added, [[HUNTER, GARBAGE, 2]]);
  assert.deepEqual(p.log, ["2 of 4 combinations failed."]);

  const none = pouch();
  none.ingredients(HERB, 5, MUSHROOM, 5);
  none.frame(B.right);
  none.frame(B.right);
  none.outcomes.push(false, false, false);
  assert.deepEqual(none.combine(), { result: -1, amount: 0 }, "the game gives the first Garbage");
  assert.deepEqual(none.added, [[HUNTER, GARBAGE, 2]]);
  assert.deepEqual(none.log, ["3 of 3 combinations failed."]);
});

test("a new pair of ingredients starts again at one", () => {
  const p = pouch();
  p.ingredients(HERB, 5, MUSHROOM, 5);
  p.frame(B.right);
  p.frame(B.right);
  p.cpu.setU8(HUD + 0x5b8, 3);
  p.frame();
  assert.deepEqual(p.drawn, [], "only at Combine?");
  p.cpu.setU8(HUD + 0x5b8, 2);
  p.frame();
  assert.deepEqual(p.drawn, ["How many?", "×3"], "kept through the result, for ×'s repeat");
  p.cpu.setU8(HUD + 0x5b8, 0);
  p.frame();
  p.cpu.setU8(HUD + 0x5b8, 2);
  p.frame();
  assert.deepEqual(p.drawn, ["How many?", "×1"]);
});

/** The Item Box's Combine, at "Combine?" with `held` of each item in the box. */
function itemBox(o: { room?: number; each?: number; fullAfterGarbage?: boolean } = {}) {
  const g = bootBlob({
    objects: combineObjects(),
    externs: EXTERNS,
    hooks: {
      menus: SITES,
      calls: [{ call: CALL, target: EXTERNS.rf_combine }, ...BOX_CALLS],
    },
  });
  const { cpu, arg } = g;
  const hooks = g.hooks!;
  cpu.setU32(EXTERNS.rf_save_object, SAVE);
  cpu.setU32(EXTERNS.rf_log_object, HUD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU8(BOX_MENU + 0x39, 3);
  cpu.setU16(BOX_MENU + 0x88, 12);
  cpu.setU16(BOX_MENU + 0x8c, 40);
  cpu.setU32(BOX_MENU + 0x90, RECIPE);
  cpu.setU16(RECIPE + 2, POTION);
  cpu.setU8(RECIPE + 5, 4);
  cpu.setU8(EXTERNS.rf_combine_amounts + 4, o.each ?? 1);

  const held = new Map<number, number>();
  const ingredients = (item1: number, n1: number, item2: number, n2: number) => {
    held.set(item1, n1).set(item2, n2);
    cpu.setU16(BOX_MENU + 0x8a, item1);
    cpu.setU16(BOX_MENU + 0x8e, item2);
  };
  let room = o.room ?? 99;
  cpu.native.set(EXTERNS.rf_box_count, () => held.get(arg(1)) ?? 0);
  cpu.native.set(EXTERNS.rf_box_room, () => {
    assert.equal(arg(1), POTION);
    return room;
  });
  const taken: number[][] = [];
  cpu.native.set(EXTERNS.rf_box_take, () => {
    taken.push([arg(1), arg(2), arg(3)]);
    held.set(arg(1), (held.get(arg(1)) ?? 0) - arg(2));
    return 0;
  });
  const added: number[][] = [];
  cpu.native.set(EXTERNS.rf_add_to_box, () => {
    assert.equal(arg(0), SAVE);
    added.push([arg(1), arg(2), arg(3)]);
    held.set(arg(1), (held.get(arg(1)) ?? 0) + arg(2));
    if (o.fullAfterGarbage) room = 0;
    return 0;
  });
  const outcomes: boolean[] = [];
  const combines: number[][] = [];
  cpu.native.set(EXTERNS.rf_combine, () => {
    combines.push([arg(0), arg(2), arg(3), cpu.reg[8]! >>> 0, cpu.reg[9]! >>> 0]);
    const ok = outcomes.shift() ?? true;
    cpu.setU8(arg(1), ok ? (o.each ?? 1) : 0);
    return ok ? POTION : -1;
  });
  const log: string[] = [];
  cpu.native.set(EXTERNS.rf_log_text, () => (log.push(cpu.string(arg(1))), 0));
  const runs: number[] = [];
  cpu.native.set(BOX_CALLS[1]!.target, () => {
    assert.equal(arg(0), BOX_MENU);
    runs.push(arg(1));
    return arg(1);
  });
  /** The amount the game's draw has for the result. */
  const shown: number[] = [];
  cpu.native.set(BOX_CALLS[2]!.target, () => (shown.push(cpu.u8(BOX_MENU + 0x9e)), 0));
  const drawn: string[] = [];
  cpu.native.set(EXTERNS.rf_window, () => {
    assert.equal(arg(0), HUD);
    drawn.push(`${cpu.u16(arg(1))},${cpu.u16(arg(1) + 2)} ${cpu.string(arg(2))}`);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => (drawn.push(utf8(cpu.string(cpu.reg[8]! >>> 0))), 0));
  cpu.native.set(EXTERNS.rf_arrows, () => 0);
  g.init(0, SAVE);
  const [, combine, run, draw] = hooks.calls;
  return {
    cpu,
    held,
    ingredients,
    outcomes,
    combines,
    taken,
    added,
    log,
    runs,
    shown,
    drawn,
    /** A frame of the row with `buttons`: what its run gives back. */
    frame: (buttons = 0) => {
      drawn.length = 0;
      const result = cpu.call(run!, [BOX_MENU, buttons]);
      cpu.call(draw!, [BOX_MENU]);
      return result;
    },
    /** × on Yes: the row's call of combine(), and the amount it leaves. */
    combine: () => {
      const result = cpu.call(combine!, [
        OBJECT,
        BOX_MENU + 0x9e,
        HUNTER,
        cpu.u16(BOX_MENU + 0x8a),
      ]);
      return { result: result | 0, amount: cpu.u8(BOX_MENU + 0x9e) };
    },
  };
}

test("Item Box: the count, and the ingredients the game doesn't take", () => {
  const b = itemBox();
  b.ingredients(HERB, 60, MUSHROOM, 45);
  b.frame();
  assert.deepEqual(b.drawn, ["28,192 How many?", "×1"]);
  assert.equal(b.frame(B.right | B.up), B.up, "the game's result, without the count's buttons");
  assert.deepEqual(b.drawn.slice(1), ["×2"]);
  b.frame(B.left);
  b.frame(B.left);
  assert.deepEqual(b.drawn.slice(1), ["×45"]);

  assert.deepEqual(b.combine(), { result: POTION, amount: 45 });
  assert.equal(b.combines.length, 45);
  assert.deepEqual(b.combines[0], [OBJECT, HUNTER, HERB, MUSHROOM, 1], "the box's way");
  // The game takes the last of each after the call.
  assert.deepEqual(b.taken, [
    [HERB, 44, 12],
    [MUSHROOM, 44, 40],
  ]);
  assert.deepEqual(b.added, []);
  assert.deepEqual(b.log, []);
});

test("Item Box: the box's room limits it, and from the recipes no slot is named", () => {
  const b = itemBox({ room: 10, each: 4 });
  b.ingredients(HERB, 99, MUSHROOM, 99);
  b.cpu.setU8(BOX_MENU + 0x94, 1);
  b.frame(B.left);
  assert.deepEqual(b.drawn.slice(1), ["×2"]);
  assert.deepEqual(b.combine(), { result: POTION, amount: 8 });
  assert.deepEqual(b.taken, [
    [HERB, 1, 0xffff],
    [MUSHROOM, 1, 0xffff],
  ]);
});

test("Item Box: one at most, or something wrong, is the game's own Combine", () => {
  const one = itemBox();
  one.ingredients(HERB, 1, MUSHROOM, 45);
  one.frame(B.right);
  assert.deepEqual(one.drawn, []);
  assert.deepEqual(one.runs, [B.right]);
  assert.deepEqual(one.combine(), { result: POTION, amount: 1 });
  assert.deepEqual(one.taken, [], "the game takes both");

  const wrong = itemBox();
  wrong.ingredients(HERB, 9, MUSHROOM, 9);
  wrong.cpu.setU8(BOX_MENU + 0x9f, 2);
  wrong.frame(B.right);
  assert.deepEqual(wrong.drawn, []);
});

test("Item Box: failures give their Garbage, unless it's in the result's way", () => {
  const b = itemBox();
  b.ingredients(HERB, 4, MUSHROOM, 4);
  b.frame(B.left);
  b.outcomes.push(true, false, true, false);
  assert.deepEqual(b.combine(), { result: POTION, amount: 2 });
  assert.deepEqual(b.added, [[GARBAGE, 2, 0xffff]]);
  assert.deepEqual(b.log, [], "the log isn't drawn at the box");
  b.cpu.setU8(BOX_MENU + 0x39, 6);
  b.frame();
  assert.deepEqual(b.drawn, ["238,192 Failed:", "2 of 4"], "with the result");
  b.cpu.setU8(BOX_MENU + 0x39, 3);
  b.frame();
  b.cpu.setU8(BOX_MENU + 0x39, 6);
  b.frame();
  assert.deepEqual(b.drawn, [], "gone by the next");

  const none = itemBox();
  none.ingredients(HERB, 3, MUSHROOM, 3);
  none.frame(B.left);
  none.outcomes.push(false, false, false);
  assert.deepEqual(none.combine(), { result: -1, amount: 0 }, "the game gives the first Garbage");
  assert.deepEqual(none.added, [[GARBAGE, 2, 0xffff]]);
  // The game gives one and goes on to the result.
  none.cpu.setU8(BOX_MENU + 0x9e, 1);
  none.cpu.setU8(BOX_MENU + 0x39, 6);
  none.frame();
  assert.equal(none.shown.at(-1), 3, "the result shows them all");
  assert.deepEqual(none.drawn, ["238,192 Failed:", "3 of 3"]);

  const full = itemBox({ fullAfterGarbage: true });
  full.ingredients(HERB, 3, MUSHROOM, 3);
  full.frame(B.left);
  full.outcomes.push(true, false, true);
  assert.deepEqual(full.combine(), { result: POTION, amount: 2 });
  assert.equal(full.held.get(GARBAGE), 0, "taken out again");
});

test("Item Box: a new pair of ingredients starts again at one", () => {
  const b = itemBox();
  b.ingredients(HERB, 5, MUSHROOM, 5);
  b.frame(B.right);
  b.cpu.setU8(BOX_MENU + 0x39, 6);
  b.frame();
  assert.deepEqual(b.drawn, [], "only at Combine?");
  b.cpu.setU8(BOX_MENU + 0x39, 3);
  b.frame();
  assert.deepEqual(b.drawn.slice(1), ["×2"], "kept for ×'s repeat");
  b.cpu.setU8(BOX_MENU + 0x39, 1);
  b.frame();
  b.cpu.setU8(BOX_MENU + 0x39, 3);
  b.frame();
  assert.deepEqual(b.drawn.slice(1), ["×1"]);
});

test("without the game's printer, neither window is drawn", () => {
  const p = pouch();
  p.ingredients(HERB, 5, MUSHROOM, 5);
  p.cpu.setU32(EXTERNS.rf_printer, 0);
  p.frame();
  assert.deepEqual(p.drawn, []);

  const b = itemBox();
  b.ingredients(HERB, 5, MUSHROOM, 5);
  b.cpu.setU32(EXTERNS.rf_printer, 0);
  b.frame();
  assert.deepEqual(b.drawn, []);
});

/** lobby_task's words that prepareBoxCombine reads (EU's, at made-up addresses). */
const LOBBY = GAME_TASK;
const AT = {
  runCall: LOBBY + 0x100,
  drawCall: LOBBY + 0x200,
  run: LOBBY + 0x1000,
  room: LOBBY + 0x1040,
  combine: LOBBY + 0x1100,
  take: LOBBY + 0x1120,
  draw: LOBBY + 0x2000,
  amount: LOBBY + 0x2100,
  count: LOBBY + 0x2200,
};
const ENTRY = 0x27bdffd0; // addiu $sp, $sp, -0x30
const LOBBY_WORDS: Record<keyof typeof AT, readonly number[]> = {
  runCall: [jalTo(AT.run)],
  drawCall: [jalTo(AT.draw)],
  run: [ENTRY],
  room: [0x94650002, jalTo(EXTERNS.rf_box_room)],
  combine: [0x2665009e, jalTo(EXTERNS.rf_combine), 0x24090001],
  take: [jalTo(EXTERNS.rf_box_take), 0x3407ffff],
  draw: [ENTRY],
  amount: [0x9212009e, 0x10000002, 0x24110007, 0x24120001],
  count: [jalTo(EXTERNS.rf_box_count), 0x96050096],
};

/** The reward screen's box calls, as findBoxCalls has them. */
const BOX_FUNCTIONS = { rf_add_to_box: EXTERNS.rf_add_to_box };

function lobby(without?: keyof typeof AT) {
  const buf = Buffer.alloc(0x4000);
  for (const name of Object.keys(AT) as (keyof typeof AT)[]) {
    if (name === without) continue;
    LOBBY_WORDS[name].forEach((w, k) => buf.writeUInt32LE(w >>> 0, AT[name] - LOBBY + k * 4));
  }
  return { buf, overlay: overlayOf(buf, LOBBY) };
}

test("Item Box: the finder's calls, in the blob's order, and the box's functions", () => {
  const { buf, overlay } = lobby();
  const box = prepareBoxCombine(overlay, EXTERNS.rf_combine, BOX_FUNCTIONS);
  assert.equal(box.why, null);
  assert.deepEqual(
    box.calls.map(({ call, target }) => ({ call, target })),
    [
      { call: AT.combine + 4, target: EXTERNS.rf_combine },
      { call: AT.runCall, target: AT.run },
      { call: AT.drawCall, target: AT.draw },
    ],
  );
  assert.ok(box.calls.every((c) => c.overlay === overlay));
  assert.deepEqual(box.externs, {
    rf_add_to_box: EXTERNS.rf_add_to_box,
    rf_box_take: EXTERNS.rf_box_take,
    rf_box_room: EXTERNS.rf_box_room,
    rf_box_count: EXTERNS.rf_box_count,
  });

  const patched = Buffer.from(buf);
  box.patch(patched);
  const one = AT.amount - LOBBY + 12;
  assert.equal(patched.readUInt32LE(one), 0x9212009e, "Garbage's amount is the result's");
  patched.writeUInt32LE(0x24120001, one);
  assert.ok(patched.equals(buf), "and nothing else changes");
});

test("Item Box: where it doesn't match, the pouch's goes in without it", () => {
  for (const name of Object.keys(AT) as (keyof typeof AT)[]) {
    // Without its entry a function's start is the one before it, or none.
    const { buf, overlay } = lobby(name);
    const box = prepareBoxCombine(overlay, EXTERNS.rf_combine, BOX_FUNCTIONS);
    assert.match(box.why ?? "", /doesn't match/, name);
    assert.deepEqual(box.calls, [], name);
    assert.equal(box.externs.rf_box_combine_site, NO_SITE, name);
    const before = Buffer.from(buf);
    box.patch(buf);
    assert.ok(buf.equals(before), name);
    // The blob still links, and the report says what's missing.
    const externs = { ...EXTERNS, ...box.externs };
    bootBlob({ objects: combineObjects(), externs });
    const report = combineReport({ externs, run: 0, calls: [], box });
    assert.match(report.summary!, /not at the Item Box/);
  }
  const noAdd = prepareBoxCombine(lobby().overlay, EXTERNS.rf_combine, "no reward screen");
  assert.equal(noAdd.why, "no reward screen");
  assert.deepEqual(noAdd.calls, []);
});
