import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { hallMealsObjects } from "../src/patches/hall-meals.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const KITCHEN = 0x09a20000;
const HUD = 0x09a04ba0;
const HUNTER = 0x09a30000;
const CTRL = 0x09a40000;
const PAD_READ = 0x08868f50;
const ZENNY = 0x696f0;
const CHEFS = 0x696f4;
/** EU's addresses (src/patches/hall-meals.ts on the EU disc). */
const EXTERNS = {
  rf_hall_seated: 0x09aabfa8,
  rf_hall_set: 0x09aaeea8,
  rf_hall_step: 0x1d5,
  rf_hall_category: 0x298,
  rf_hall_action: 0x299,
  rf_hall_drink: 0x09aac358,
  rf_hall_play: 0x088d5c74,
  rf_hall_playing: 0xbc,
  rf_hall_drink_motion: 611,
  rf_hall_blend: 6,
  rf_hall_names: 0x08835470,
  rf_hall_player: 0x1e6,
  rf_hall_kitchen: 0x09cfb898,
  rf_hall_open: 0x09c1caf0,
  rf_hall_run: 0x09c1cb38,
  rf_hall_chefs: 0x09c1bfa0,
  rf_hall_price: 0x09c1bfe8,
  rf_hall_server: 0x09c1e2f0,
  rf_hall_rolls: 0x09c1dba0,
  rf_hall_mark: 0x09c1ddd0,
  rf_hall_unmark: 0x09c1c1c0,
  rf_hall_meal: 0x09c1d620,
  rf_hall_effects: 0x09c1e0f0,
  rf_hall_skills: 0x09c1e1f0,
  rf_hall_xp: 0x09c1ea00,
  rf_hall_show: 0x08830a94,
  rf_hall_eaten: 0x09c1b8a0,
  rf_hall_eaten_flag: 0x69936,
  rf_hall_save: 0x089cc438,
  rf_hall_hud: 0x089cbbec,
  rf_hall_box_open: 0x10f8,
  rf_kitchen_counts: 0x09ccfa1f,
  rf_kitchen_level: 0x696ff,
  rf_kitchen_categories: 0x09ccf9d0,
  rf_kitchen_meal_table: 0x09ccfa30,
  rf_kitchen_box: 0x0882f580,
  rf_kitchen_list: 0x09ccff38,
  rf_kitchen_list_x: 0x13a,
  rf_kitchen_window: 0x0882fc50,
  rf_kitchen_first: 0x09ccff60,
  rf_kitchen_second: 0x09ccff74,
  rf_kitchen_pick_x: 0x98,
  rf_item_icon: 0x0882e000,
};
/** The actions' switch's calls of seated() and the drink, and one of the town HUD's of its name plates. */
const SIT_DOWN_CALL = 0x09aaa9bc;
const SEATED_CALL = 0x09aaa9d0;
const DRINK_CALL = 0x09aaa9f0;
const NAMES_CALL = 0x0883525c;
/** run()'s draws of the list and the picks' windows. */
const LIST_CALL = 0x09c1d160;
const FIRST_CALL = 0x09c1d294;
const SECOND_CALL = 0x09c1d380;
const PRICES = [0, 50, 100, 200, 400];
const CROSS = 0x4000;
const START = 0x0008;
const TRIANGLE = 0x1000;

function hall({
  chefs = 2,
  zenny = 1000,
  effects = (cpu: Cpu) => cpu.setU8(SAVE + 0x6993a, 5),
}: { chefs?: number; zenny?: number; effects?: (cpu: Cpu) => void } = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...hallMealsObjects()], BLOB, EXTERNS);
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [{ hook: HOOK.pad, target: PAD_READ }],
    undefined,
    undefined,
    [],
    [
      { call: SIT_DOWN_CALL, target: EXTERNS.rf_hall_seated },
      { call: SEATED_CALL, target: EXTERNS.rf_hall_seated },
      { call: DRINK_CALL, target: EXTERNS.rf_hall_drink },
      { call: NAMES_CALL, target: EXTERNS.rf_hall_names },
      { call: LIST_CALL, target: EXTERNS.rf_kitchen_box },
      { call: FIRST_CALL, target: EXTERNS.rf_kitchen_window },
      { call: SECOND_CALL, target: EXTERNS.rf_kitchen_window },
    ],
  );
  cpu.load(HOOKS, hooks.code);
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.native.set(PAD_READ, () => 0);
  cpu.setU32(EXTERNS.rf_hall_save, SAVE);
  cpu.setU32(EXTERNS.rf_hall_kitchen, KITCHEN);
  cpu.setU32(EXTERNS.rf_hall_hud, HUD);
  cpu.setU8(SAVE + 0x28, 1);
  cpu.setU16(HUNTER + EXTERNS.rf_hall_player, 1);
  cpu.setU32(SAVE + ZENNY, zenny);

  const calls: (string | number)[] = [];
  /** What run() gives next: 0 meanwhile, 1 chosen, -1 left. */
  let choice = 0;
  const kitchen = (name: string, fn: () => number = () => 0) =>
    cpu.native.set(EXTERNS[name as keyof typeof EXTERNS], () => {
      assert.equal(reg(4), KITCHEN, name);
      calls.push(name.slice("rf_hall_".length));
      return fn();
    });
  kitchen("rf_hall_open");
  kitchen("rf_hall_run", () => {
    const r = choice;
    if (r > 0) cpu.setU32(SAVE + ZENNY, cpu.u32(SAVE + ZENNY) - PRICES[chefs]!);
    choice = 0;
    return r;
  });
  kitchen("rf_hall_chefs", () => chefs);
  cpu.native.set(EXTERNS.rf_hall_price, () => PRICES[reg(5)]!);
  for (const name of ["server", "rolls", "mark", "unmark", "skills"]) kitchen(`rf_hall_${name}`);
  // The meal's stats: +5 attack, and for two chefs who cooked, the second one rising a level.
  kitchen("rf_hall_effects", () => (effects(cpu), 0));
  cpu.setU8(SAVE + CHEFS + 8, 3);
  cpu.setU8(SAVE + CHEFS + 112 + 8, 3);
  cpu.native.set(EXTERNS.rf_hall_xp, () => {
    assert.equal(reg(4), KITCHEN);
    assert.equal(reg(6), 10);
    calls.push("xp");
    return reg(5) === 1 ? 1 : 0;
  });
  const said: string[] = [];
  cpu.native.set(EXTERNS.rf_hall_show, () => {
    assert.equal(reg(4), HUD);
    let text = "";
    for (let a = reg(5); cpu.u8(a); a++) text += String.fromCharCode(cpu.u8(a));
    said.push(text);
    calls.push("show");
    return 0;
  });
  kitchen("rf_hall_meal", () => {
    assert.equal(reg(5), 1, "the local player");
    return 1;
  });
  kitchen("rf_hall_eaten", () => (cpu.setU8(SAVE + EXTERNS.rf_hall_eaten_flag, 1), 0));
  cpu.native.set(EXTERNS.rf_hall_set, () => {
    assert.deepEqual([reg(4), reg(5), reg(6), reg(7)], [HUNTER, 0, 18, 0]);
    cpu.setU8(HUNTER + EXTERNS.rf_hall_category, 0);
    cpu.setU8(HUNTER + EXTERNS.rf_hall_action, 18);
    calls.push("drink");
    return 0;
  });
  cpu.native.set(EXTERNS.rf_hall_play, () => {
    assert.deepEqual([reg(4), reg(5), reg(6), reg(7)], [HUNTER, 611, 6, 0]);
    calls.push("play");
    return 0;
  });
  const game = { seated: 0, drink: 0, names: 0 };
  cpu.native.set(EXTERNS.rf_hall_seated, () => {
    assert.equal(reg(4), HUNTER);
    game.seated++;
    return 0;
  });
  cpu.native.set(EXTERNS.rf_hall_drink, () => (game.drink++, 0));
  cpu.native.set(EXTERNS.rf_hall_names, () => (game.names++, 0));
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  return {
    cpu,
    calls,
    said,
    choose: (r: number) => (choice = r),
    /** A frame of the switch's call: sitting down (15) or seated (16) at `step`. Whether the game's ran. */
    frame: (sub: 15 | 16, step = 2) => {
      cpu.setU8(HUNTER + EXTERNS.rf_hall_category, 0);
      cpu.setU8(HUNTER + EXTERNS.rf_hall_action, sub);
      cpu.setU8(HUNTER + EXTERNS.rf_hall_step, step);
      const before = game.seated;
      cpu.call(hooks.calls[sub === 15 ? 0 : 1]!, [HUNTER, sub]);
      return game.seated > before;
    },
    /** A frame of the drink at `step`, its motion playing or not. Whether the game's ran. */
    drink: (step: number, playing: boolean) => {
      cpu.setU8(HUNTER + EXTERNS.rf_hall_action, 18);
      cpu.setU8(HUNTER + EXTERNS.rf_hall_step, step);
      cpu.setU16(HUNTER + EXTERNS.rf_hall_playing, playing ? 0x11 : 0x10);
      const before = game.drink;
      cpu.call(hooks.calls[2]!, [HUNTER]);
      return game.drink > before;
    },
    /** A frame of the town HUD: whether the name plates were drawn. */
    names: () => {
      const before = game.names;
      cpu.call(hooks.calls[3]!, [HUD, 0]);
      return game.names > before;
    },
    pad: (buttons: number) => {
      cpu.setU32(CTRL + 4, buttons);
      cpu.call(hooks.stubs[0]!, [CTRL]);
      return cpu.u32(CTRL + 4);
    },
    /** The hunter's town action, as the game might set it. */
    action: (category: number, sub: number) => {
      cpu.setU8(HUNTER + EXTERNS.rf_hall_category, category);
      cpu.setU8(HUNTER + EXTERNS.rf_hall_action, sub);
    },
    box: (open: boolean) => cpu.setU8(HUD + EXTERNS.rf_hall_box_open, open ? 1 : 0),
    hooks,
    reg,
  };
}

test("sitting down opens the kitchen's menu, and the meal takes hold while the hunter drinks", () => {
  const h = hall();
  assert.equal(h.frame(15, 0), true, "sitting down: the game's");
  assert.equal(h.frame(16, 0), true, "seated before its buttons: the game's");
  assert.equal(h.names(), true, "the name plates, before the menu");
  assert.deepEqual(h.calls, []);
  assert.equal(h.frame(16), false, "the menu in place of the table's buttons");
  assert.deepEqual(h.calls, ["chefs", "open"]);
  assert.equal(h.names(), false, "no name plates over the menu");

  h.calls.length = 0;
  assert.equal(h.frame(16), false);
  assert.equal(h.pad(CROSS | START | TRIANGLE), CROSS, "START and △ held back");
  assert.deepEqual(h.calls, ["run"]);

  h.calls.length = 0;
  h.choose(1);
  h.frame(16);
  assert.deepEqual(h.calls, ["run", "server", "unmark", "rolls", "mark", "meal", "drink"]);
  assert.equal(h.cpu.u32(SAVE + ZENNY), 1000 - 100);
  assert.equal(h.pad(START), START, "the menu's gone: START is the game's again");

  // The drink starts its motion (step 0), then the meal takes hold as it plays.
  h.calls.length = 0;
  assert.equal(h.drink(0, false), true);
  assert.deepEqual(h.calls, []);
  assert.equal(h.drink(1, true), true);
  assert.deepEqual(h.calls, ["effects", "skills", "xp", "xp", "show", "eaten", "unmark"]);
  assert.deepEqual(
    h.said,
    ["Attack +5\nChef 2 reached a new level."],
    "its own lines, not the kitchen's text",
  );
  assert.equal(h.cpu.u16(SAVE + CHEFS + 50), 5, "a chef's mood");
  assert.equal(h.cpu.u8(SAVE + CHEFS + 4), 1, "two chefs cooked");
  assert.equal(h.cpu.u8(SAVE + EXTERNS.rf_hall_eaten_flag), 1);
  assert.equal(h.names(), false);

  // The messages are up: the motion plays again whenever it ends, in place of the game's return to the seat.
  h.calls.length = 0;
  h.box(true);
  assert.equal(h.drink(1, true), true, "playing: the game's");
  assert.equal(h.drink(1, false), false);
  assert.deepEqual(h.calls, ["play"]);
  assert.equal(h.drink(1, true), true);
  // A frame's gap between messages: still drinking.
  h.box(false);
  assert.equal(h.drink(1, false), false, "the next message has a moment to come");
  assert.deepEqual(h.calls, ["play", "play"]);
  // Closed for good: once the wait's over, the drink ends as the game has it.
  for (let k = 0; k < 19; k++) h.drink(1, true);
  assert.equal(h.drink(1, false), true);
  assert.deepEqual(h.calls, ["play", "play"]);
  assert.equal(h.frame(16, 0), true);
  assert.equal(h.names(), false, "still hidden until the table's buttons are back");
  for (let k = 0; k < 5; k++) assert.equal(h.frame(16), false, `frame ${k} back in the seat`);
  assert.equal(h.frame(16), true, "the table's buttons are back");
  assert.equal(h.names(), true);

  // Eaten: sitting down again leaves the table to the game.
  h.calls.length = 0;
  h.frame(15, 0);
  assert.equal(h.frame(16), true);
  assert.deepEqual(h.calls, []);
  assert.equal(h.drink(1, false), true, "a drink of the table's own");
  assert.deepEqual(h.calls, []);
});

test("a message still up back in the seat keeps the table's buttons waiting", () => {
  const h = hall();
  h.frame(15, 0);
  h.frame(16);
  h.choose(1);
  h.frame(16);
  h.drink(1, true);
  h.frame(16, 0);
  h.box(true);
  for (let k = 0; k < 10; k++) assert.equal(h.frame(16), false);
  h.box(false);
  for (let k = 0; k < 5; k++) assert.equal(h.frame(16), false);
  assert.equal(h.frame(16), true);
});

test("leaving the menu keeps the hunter seated, and it opens again only after sitting down", () => {
  const h = hall();
  h.frame(15, 0);
  h.frame(16);
  h.choose(-1);
  assert.equal(h.frame(16), false);
  assert.deepEqual(h.calls, ["chefs", "open", "run"]);
  assert.equal(h.frame(16), true, "the table's buttons");
  assert.equal(h.frame(16), true);
  assert.equal(h.pad(START), START);
  h.frame(15, 0);
  assert.equal(h.frame(16), false, "sat down again: the menu");
  assert.deepEqual(h.calls.slice(3), ["chefs", "open"]);
});

test("no menu without a chef or the zenny", () => {
  for (const [chefs, zenny] of [
    [0, 1000],
    [3, 199],
  ] as const) {
    const h = hall({ chefs, zenny });
    h.frame(15, 0);
    assert.equal(h.frame(16), true, `${chefs} chefs, ${zenny}z`);
    assert.ok(!h.calls.includes("open"));
  }
  // Just enough for one chef's.
  const h = hall({ chefs: 1, zenny: 50 });
  h.frame(15, 0);
  assert.equal(h.frame(16), false);
  assert.ok(h.calls.includes("open"));
});

test("leaving the table some other way shows the names again, and a meal paid for still takes hold", () => {
  const h = hall();
  h.frame(15, 0);
  h.frame(16);
  assert.equal(h.names(), false);
  h.action(0, 0); // the game moves the hunter on
  assert.equal(h.names(), true, "the menu's given up");
  assert.ok(!h.calls.includes("effects"));

  const d = hall();
  d.frame(15, 0);
  d.frame(16);
  d.choose(1);
  d.frame(16);
  d.calls.length = 0;
  d.action(1, 0); // the drink's interrupted before its motion plays
  assert.equal(d.names(), true);
  assert.deepEqual(d.calls, ["effects", "skills", "xp", "xp", "show", "eaten", "unmark"]);
});

test("another hunter at the table is the game's", () => {
  const h = hall();
  h.cpu.setU8(SAVE + 0x28, 0);
  h.frame(15, 0);
  assert.equal(h.frame(16), true);
  assert.equal(h.drink(1, false), true);
  assert.deepEqual(h.calls, []);
});

test("the kitchen's menu draws each ingredient's category icon left of its name", () => {
  const { cpu, hooks, reg } = hall();
  const { rf_kitchen_list: list, rf_kitchen_first: first, rf_kitchen_second: second } = EXTERNS;
  // EU's rects: the list's rows from (0x13A, 0x40) 16 apart, the picks' at (0x98, 0x31).
  const rect = (at: number, x: number, y: number) => {
    cpu.setU16(at + 0xc, x);
    cpu.setU16(at + 0xe, y);
    cpu.setU16(at + 0x10, 16);
  };
  rect(list, 0x13a, 0x40);
  rect(first, 0x98, 0x31);
  rect(second, 0x98, 0x31);
  // Two chefs (tier 1), the first at level 1: five ingredients on offer, the second page empty.
  cpu.setU32(KITCHEN + 0x80, 1);
  cpu.setU32(KITCHEN + 0x7c, 0);
  cpu.setU8(SAVE + EXTERNS.rf_kitchen_level, 1);
  cpu.setU8(EXTERNS.rf_kitchen_counts + 1, 5);
  const order = [4, 0, 9, 15, 6];
  order.forEach((ingredient, k) => cpu.setU32(KITCHEN + 0x8c + k * 4, ingredient));
  for (let i = 0; i < 16; i++)
    cpu.setU8(EXTERNS.rf_kitchen_categories + 16 + i, [0, 1, 2, 3, 4, 5, 6][i % 7]!);
  cpu.setU32(KITCHEN + 0x74, 9);
  cpu.setU32(KITCHEN + 0x78, -1 >>> 0);

  const icons: number[][] = [];
  cpu.native.set(EXTERNS.rf_item_icon, () => {
    assert.equal(reg(4), HUD);
    assert.deepEqual([reg(8), reg(9), reg(10), reg(11)], [16, 16, 0, 0xff]);
    icons.push([reg(5), reg(6), reg(7)]);
    return 0;
  });
  const drawn: string[] = [];
  cpu.native.set(EXTERNS.rf_kitchen_box, () => {
    assert.deepEqual(
      [reg(4), reg(5), reg(6), reg(7), reg(8), reg(9)],
      [HUD, list, 0x1234, 3, 0xff, 1],
    );
    assert.equal(cpu.u16(list + 0xc), 0x13a, "the box sees the game's own text x");
    drawn.push("box");
    return 0;
  });
  cpu.native.set(EXTERNS.rf_kitchen_window, () => {
    if (reg(5) === first || reg(5) === second) {
      assert.equal(cpu.u16(reg(5) + 0xc), 0x98, "the window's title where the game has it");
      drawn.push(reg(5) === first ? "first" : "second");
    } else {
      drawn.push("effect");
    }
    return 0;
  });

  // Twice, as a frame and the next: the names stay where they moved to.
  const items = [43, 163, 239, 196, 187, 21, 18];
  for (let frame = 0; frame < 2; frame++) {
    icons.length = 0;
    cpu.call(hooks.calls[4]!, [HUD, list, 0x1234, 3]);
    assert.deepEqual(
      icons,
      order.map((ingredient, row) => [items[ingredient % 7]!, 0x13a, 0x40 + row * 16 - 1]),
    );
    assert.equal(cpu.u16(list + 0xc), 0x13a + 18, "the rows' names moved right");

    icons.length = 0;
    cpu.call(hooks.calls[5]!, [HUD, first, 0x5678, 0xff]);
    assert.deepEqual(icons, [[items[9 % 7]!, 0x98, 0x31 + 16 - 1]]);
    assert.equal(cpu.u16(first + 0xc), 0x98 + 18);
    cpu.call(hooks.calls[6]!, [HUD, second, 0x5678, 0xff]);
    assert.deepEqual(icons.length, 1, "no pick, no icon");
    assert.equal(cpu.u16(second + 0xc), 0x98, "and its dashes where the game has them");
  }
  assert.deepEqual(drawn, ["box", "first", "second", "effect", "box", "first", "second", "effect"]);

  // The second page: none on offer, no icons.
  cpu.setU32(KITCHEN + 0x7c, 1);
  icons.length = 0;
  cpu.call(hooks.calls[4]!, [HUD, list, 0x1234, 3]);
  assert.deepEqual(icons, []);
});

test("the kitchen's menu previews the meal's stat effects while picking and confirming", () => {
  const { cpu, hooks, reg } = hall();
  const {
    rf_kitchen_second: second,
    rf_kitchen_categories: cats,
    rf_kitchen_meal_table: meals,
  } = EXTERNS;
  cpu.setU16(second + 0xc, 0x98);
  cpu.setU16(second + 0xe, 0x31);
  cpu.setU16(second + 0x10, 16);
  // Five chefs (tier 4), level 9 -> 16 ingredients on offer.
  cpu.setU32(KITCHEN + 0x80, 4);
  cpu.setU32(KITCHEN + 0x7c, 0);
  cpu.setU8(SAVE + EXTERNS.rf_kitchen_level, 9);
  cpu.setU8(EXTERNS.rf_kitchen_counts + 9, 16);
  // Ingredients 0..6 map to categories 0..6 in tier 4; list holds [6, 5, 0, 1].
  for (let i = 0; i < 7; i++) cpu.setU8(cats + 4 * 16 + i, i);
  [6, 5, 0, 1].forEach((ing, k) => cpu.setU32(KITCHEN + 0x8c + k * 4, ing));
  const setMeal = (a: number, b: number, s1: number, v1: number, s2 = 0, v2 = 0) => {
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    const pair = (lo * (15 - lo)) / 2 + (hi - lo);
    const at = meals + (4 * 28 + pair) * 6;
    cpu.setU8(at, s1);
    cpu.setU8(at + 1, v1 & 0xff);
    cpu.setU8(at + 2, s2);
    cpu.setU8(at + 3, v2 & 0xff);
  };
  // Drink (6) + Milk (5): Health +50, Stamina +50.
  setMeal(5, 6, 3, 50, 4, 50);
  // Drink (6) + Meat (0): Health -20, Thunder res +10.
  setMeal(0, 6, 3, -20, 7, 10);
  // Drink (6) + Vegetable (1): no effect.
  setMeal(1, 6, 0, 0, 0, 0);

  cpu.native.set(EXTERNS.rf_item_icon, () => 0);
  let preview: { rect: number[]; text: string } | null = null;
  cpu.native.set(EXTERNS.rf_kitchen_window, () => {
    if (reg(5) !== second) {
      let text = "";
      for (let a = reg(6); cpu.u8(a); a++) text += String.fromCharCode(cpu.u8(a));
      preview = {
        rect: [
          cpu.u16(reg(5)),
          cpu.u16(reg(5) + 2),
          cpu.u16(reg(5) + 4),
          cpu.u16(reg(5) + 6),
          cpu.u16(reg(5) + 0xc),
          cpu.u16(reg(5) + 0xe),
        ],
        text,
      };
    }
    return 0;
  });
  const draw = () => {
    preview = null;
    cpu.call(hooks.calls[6]!, [HUD, second, 0x5678, 0xff]);
    return preview as { rect: number[]; text: string } | null;
  };

  // No first pick: no preview.
  cpu.setU32(KITCHEN + 0x74, -1 >>> 0);
  cpu.setU32(KITCHEN + 0x78, -1 >>> 0);
  cpu.setU32(KITCHEN + 0x84, 1);
  assert.equal(draw(), null);

  // First pick is Drink (6); cursor on Drink (row 0, same ingredient): no preview.
  cpu.setU32(KITCHEN + 0x74, 6);
  cpu.setU32(KITCHEN + 0x84, 0);
  assert.equal(draw(), null);

  // Cursor on Milk (row 1): Drink + Milk (reversed category order) -> Health +50, Stamina +50.
  cpu.setU32(KITCHEN + 0x84, 1);
  assert.deepEqual(draw(), {
    rect: [50, 136, 160, 64, 58, 145],
    text: "~C05Meal Effect~C00\n~C03Health +50~C00\n~C03Stamina +50~C00",
  });

  // Cursor on Meat (row 2): negative Health and positive Thunder res.
  cpu.setU32(KITCHEN + 0x84, 2);
  assert.equal(draw()?.text, "~C05Meal Effect~C00\n~C02Health -20~C00\n~C03Thunder res +10~C00");

  // Cursor on Vegetable (row 3): no effect.
  cpu.setU32(KITCHEN + 0x84, 3);
  assert.equal(draw()?.text, "~C05Meal Effect~C00\n~C10No effect~C00");

  // Both picks chosen (Drink + Milk): shows the chosen pair even with cursor on Vegetable.
  cpu.setU32(KITCHEN + 0x78, 5);
  assert.equal(draw()?.text, "~C05Meal Effect~C00\n~C03Health +50~C00\n~C03Stamina +50~C00");
});

/** The meal takes hold: the table's drink at its first frame of step 1 after the menu's choice. */
function eatMeal(h: ReturnType<typeof hall>) {
  h.frame(15, 0);
  h.frame(16);
  h.choose(1);
  h.frame(16);
  h.drink(1, true);
}

test("a meal with no effect says so", () => {
  const h = hall({ effects: () => {} });
  eatMeal(h);
  assert.deepEqual(h.said, ["The meal has no effect.\nChef 2 reached a new level."]);
});

test("the meal's lines carry signs and the stamina's points, and split into messages of four", () => {
  const h = hall({
    effects: (cpu) => {
      cpu.setU8(SAVE + 0x6993a, 0xfd); // attack -3
      cpu.setU8(SAVE + 0x6993b, 1); // defense +1
      cpu.setU8(SAVE + 0x6993c, 2); // health +2
      cpu.setU16(SAVE + 0x69938, 7); // stamina, three a point: +2
      cpu.setU8(SAVE + 0x6993d, 1); // fire resistance +1
      cpu.setU8(SAVE + 0x69942 + 1, 3); // a kitchen skill for the second chef
    },
  });
  h.cpu.setU16(SAVE + CHEFS + 50, 4998); // a mood that tops out
  h.cpu.setU16(SAVE + CHEFS + 112 + 50, 5000); // and one that's there
  eatMeal(h);
  assert.deepEqual(h.said, [
    "Attack -3\nDefense +1\nHealth +2\nStamina +2",
    "Fire res +1\nA kitchen skill takes effect.\nChef 2 reached a new level.",
  ]);
  assert.equal(h.cpu.u16(SAVE + CHEFS + 50), 5000);
  assert.equal(h.cpu.u16(SAVE + CHEFS + 112 + 50), 5000);
});

test("a kitchen skill already in the save isn't announced again", () => {
  const h = hall({ effects: () => {} });
  h.cpu.setU8(SAVE + 0x69942, 2);
  eatMeal(h);
  assert.deepEqual(h.said, ["The meal has no effect.\nChef 2 reached a new level."]);
});
