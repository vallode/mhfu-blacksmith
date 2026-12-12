import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { swapConfirmObjects, swapConfirmReport } from "../src/patches/swap-confirm.js";
import { BUTTON, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const SAVE = 0x09200000;
const SAVED = saved("swap_confirm", SAVE);
const ADD_SETTING = 0x08900010;
const CTRL = 0x09310000;

function setup(on: boolean) {
  const g = bootBlob({
    objects: swapConfirmObjects(),
    externs: { rf_add_setting: ADD_SETTING, rf_swap_confirm: on ? 2 : 1 },
  });
  let setting = 0;
  g.cpu.native.set(ADD_SETTING, (c) => {
    setting = c.reg[4]! >>> 0;
    return 0;
  });
  g.cpu.fill(SAVE, 0x6af40, 0);
  g.init(0, SAVE);
  return { g, cpu: g.cpu, setting: () => setting };
}

/** What the game would read after the pad hook, from the buttons the system gave. */
function pad(g: ReturnType<typeof setup>["g"], buttons: number): number {
  g.cpu.setU32(CTRL + 4, buttons);
  g.hook(2, CTRL);
  return g.cpu.u32(CTRL + 4);
}

test("swap × and ○ off leaves the buttons as they are", () => {
  const { g } = setup(false);
  for (const b of [0, BUTTON.cross, BUTTON.circle, BUTTON.cross | BUTTON.circle | BUTTON.start]) {
    assert.equal(pad(g, b), b);
  }
});

test("swap × and ○ on trades the two bits and nothing else", () => {
  const { g } = setup(true);
  const others = BUTTON.start | BUTTON.l | BUTTON.r | BUTTON.triangle | BUTTON.square | BUTTON.up;
  assert.equal(pad(g, BUTTON.cross), BUTTON.circle);
  assert.equal(pad(g, BUTTON.circle), BUTTON.cross);
  assert.equal(pad(g, BUTTON.cross | BUTTON.circle), BUTTON.cross | BUTTON.circle);
  assert.equal(pad(g, others | BUTTON.cross), others | BUTTON.circle);
  assert.equal(pad(g, others), others);
});

test("swap × and ○ follows the setting in the save and the START menu", () => {
  const { g, cpu, setting } = setup(false);
  const struct = setting();
  assert.ok(struct, "the setting was added");
  const get = cpu.u32(struct + 16);
  const set = cpu.u32(struct + 20);
  assert.equal(cpu.call(get, []), 0);
  assert.equal(cpu.call(g.symbol("rf_swap_confirm_on"), []), 0);

  cpu.call(set, [1]);
  assert.equal(cpu.u8(SAVED), 2);
  assert.equal(cpu.call(get, []), 1);
  assert.equal(cpu.call(g.symbol("rf_swap_confirm_on"), []), 1);
  assert.equal(pad(g, BUTTON.cross), BUTTON.circle);

  cpu.call(set, [0]);
  assert.equal(cpu.u8(SAVED), 1);
  assert.equal(pad(g, BUTTON.cross), BUTTON.cross);

  // The save is kept in the next load.
  cpu.call(set, [1]);
  g.init(0, SAVE);
  assert.equal(pad(g, BUTTON.circle), BUTTON.cross);

  // A choice out of range changes nothing.
  cpu.call(set, [2]);
  assert.equal(cpu.u8(SAVED), 2);
});

test("swap × and ○'s report says the icons follow only when Button icons went in", () => {
  const text = (icons: boolean) => swapConfirmReport(icons).notes.join(" ");
  assert.match(text(true), /icons in the game's text and HUD follow/);
  assert.match(text(false), /icons in the game's text and HUD stay as they are/);
  assert.match(text(true), /once the save loads/);
});

test("swap × and ○ ignores a null pad pointer", () => {
  const { g } = setup(true);
  assert.doesNotThrow(() => g.hook(2, 0));
});

test("rf_init registers the pad callback first of all and the setting after the menu's init", () => {
  const runtime = readFileSync(new URL("../blob/runtime.c", import.meta.url), "utf8");
  const body = /^void rf_init\(u32 [^)]*\) \{\n([\s\S]*?)\n\}\n/m.exec(runtime)![1]!;
  const calls = [...body.matchAll(/^\s*if \((rf_\w+_init)\)/gm)].map((m) => m[1]!);
  const at = (name: string) => calls.indexOf(name);
  assert.equal(at("rf_swap_confirm_init"), 0, "before every other pad callback");
  // menu.c's init empties the list of settings, so a setting added before it is lost.
  assert.ok(at("rf_menu_init") >= 0);
  assert.ok(at("rf_swap_confirm_menu_init") > at("rf_menu_init"));
});
