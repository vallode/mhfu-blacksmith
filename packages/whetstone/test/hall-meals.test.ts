import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { hallMealsObjects } from "../src/patches/hall-meals.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x099a1820;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const KITCHEN = 0x09a20000;
const HUD = 0x09a04ba0;
const HUNTER = 0x09a30000;
const CTRL = 0x09a40000;
const PAD_READ = 0x08868f50;
const ZENNY = 0x696f0;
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
  rf_hall_finish: 0x09c1e758,
  rf_hall_eaten: 0x09c1b8a0,
  rf_hall_eaten_flag: 0x69936,
  rf_hall_save: 0x089cc438,
  rf_hall_hud: 0x089cbbec,
  rf_hall_box_open: 0x10f8,
};
/** The actions' switch's calls of seated() and the drink, and one of the town HUD's of its name plates. */
const SIT_DOWN_CALL = 0x09aaa9bc;
const SEATED_CALL = 0x09aaa9d0;
const DRINK_CALL = 0x09aaa9f0;
const NAMES_CALL = 0x0883525c;
const PRICES = [0, 50, 100, 200, 400];
const CROSS = 0x4000;
const START = 0x0008;
const TRIANGLE = 0x1000;

function hall({ chefs = 2, zenny = 1000 } = {}) {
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
  for (const name of ["server", "rolls", "mark", "unmark", "finish"]) kitchen(`rf_hall_${name}`);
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
  assert.deepEqual(h.calls, ["finish", "eaten", "unmark"]);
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
  assert.ok(!h.calls.includes("finish"));

  const d = hall();
  d.frame(15, 0);
  d.frame(16);
  d.choose(1);
  d.frame(16);
  d.calls.length = 0;
  d.action(1, 0); // the drink's interrupted before its motion plays
  assert.equal(d.names(), true);
  assert.deepEqual(d.calls, ["finish", "eaten", "unmark"]);
});

test("another hunter at the table is the game's", () => {
  const h = hall();
  h.cpu.setU8(SAVE + 0x28, 0);
  h.frame(15, 0);
  assert.equal(h.frame(16), true);
  assert.equal(h.drink(1, false), true);
  assert.deepEqual(h.calls, []);
});
