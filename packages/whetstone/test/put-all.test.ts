import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { putAllObjects } from "../src/patches/put-all.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const PRINTER = 0x08b10000;
const MESSAGES = 0x09c00000;
const STRINGS = 0x09c10000;
const RELOAD = 0x09c50000;
const BAR_OBJECT = 0x09a50000;
const HUNTER = 0x09a30000;
const POINT = 0x09a40000;
/** EU's addresses (src/patches/put-all.ts on the EU disc). */
const EXTERNS = {
  rf_put_all_prompt_site: FIRST_CALL_SITE,
  rf_add_to_box: 0x08853abc,
  rf_can_store: 0x0885c498,
  rf_can_store_object: 0x08a62c50,
  rf_buttons: 0x0884fb6c,
  rf_prompt_prefix: 0x09b04de0,
  rf_prompt_print: 0x08891474,
  rf_prompt_format: 0x0893b224,
  rf_prompt_width: 0x08890e48,
  rf_prompt_banner: 0x08838b08,
  rf_prompt_icon: 0x08838e0c,
  rf_printer: 0x08a631a8,
  rf_print: 0x0882f2c4,
  rf_town_hud: 0x089cbbec,
  rf_item_bar_hunter: 0x088dcebc,
  rf_item_bar_object: 0x09a4f0c4,
  rf_item_bar: 0x088d893c,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
};
/** The house box prompt's lookup of its text (EU), and the lookup. */
const CALL = 0x08836b8c;
const LOOKUP = 0x09a7b790;
const PREFIX_ID = 0x1e;
const TEXT_ID = 0x2c;
const POUCH = SAVE + 0x43c8;

/** Put all's blob on the CPU at the house box's prompt; `reload`, an Item Sets reload stand-in. */
function house(
  boxRoom = Infinity,
  options: { reload?: string; harvestSite?: boolean; point?: number } = {},
) {
  const { rf_put_all_prompt_site: _, ...shared } = EXTERNS;
  const g = bootBlob({
    objects: putAllObjects(),
    externs: {
      // Harvest all's call on FUComplete, which numbers it first: ours is left out.
      ...(options.harvestSite ? { ...shared, rf_harvest_site: FIRST_CALL_SITE } : EXTERNS),
      ...(options.reload !== undefined && { rf_item_sets_reload: RELOAD }),
    },
    hooks: { calls: [{ call: CALL, target: LOOKUP }] },
  });
  const { cpu, blob } = g;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.setU32(EXTERNS.rf_town_hud, HUD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_can_store_object, 0x08a70000);
  cpu.setU32(EXTERNS.rf_item_bar_object, BAR_OBJECT);
  cpu.setU16(EXTERNS.rf_prompt_prefix, PREFIX_ID);
  cpu.setU8(HUD + 0x535, 0xff);
  cpu.setU8(SAVE + 0x28, 1);
  cpu.setU32(HUNTER + 0x554, POINT);
  cpu.setU16(POINT + 2, options.point ?? 6);
  const strings = new Map<string, number>();
  const string = (s: string) => {
    if (!strings.has(s)) {
      const at = STRINGS + strings.size * 0x40;
      cpu.write(at, Buffer.from(s + "\0", "latin1"));
      strings.set(s, at);
    }
    return strings.get(s)!;
  };
  const texts = new Map([
    [PREFIX_ID, " :"],
    [TEXT_ID, "Open Item Box"],
  ]);
  cpu.native.set(LOOKUP, () => {
    assert.equal(reg(4), MESSAGES);
    return string(texts.get(reg(5))!);
  });
  const drawn: unknown[][] = [];
  cpu.native.set(EXTERNS.rf_prompt_print, () => {
    assert.equal(reg(7), EXTERNS.rf_prompt_format);
    drawn.push(["print", reg(5), reg(6), cpu.string(reg(8)) + cpu.string(reg(9))]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(reg(4), PRINTER);
    drawn.push(["text", reg(5), reg(6), cpu.string(reg(8))]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_prompt_width, () => cpu.string(reg(5)).replace(/~C\d\d/g, "").length);
  cpu.native.set(EXTERNS.rf_prompt_banner, () => {
    assert.equal(reg(4), HUD);
    drawn.push(["banner", reg(6), reg(7)]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_prompt_icon, () => (drawn.push(["icon", reg(7)]), 0));
  let pressed = 0;
  cpu.native.set(EXTERNS.rf_buttons, () => {
    assert.equal(reg(4), SAVE);
    return pressed;
  });
  const box = new Map<number, number>();
  let room = boxRoom;
  cpu.native.set(EXTERNS.rf_can_store, () => (reg(5) === 999 ? 0 : 1));
  cpu.native.set(EXTERNS.rf_add_to_box, () => {
    assert.equal(reg(4), SAVE);
    const fits = Math.min(reg(6), room);
    room -= fits;
    if (fits) box.set(reg(5), (box.get(reg(5)) ?? 0) + fits);
    return reg(6) - fits;
  });
  const bars: number[] = [];
  cpu.native.set(EXTERNS.rf_item_bar_hunter, () => {
    assert.deepEqual([reg(4), reg(5)], [BAR_OBJECT, 1]);
    return HUNTER;
  });
  cpu.native.set(EXTERNS.rf_item_bar, () => (bars.push(reg(4)), 0));
  const reloads: number[] = [];
  if (options.reload !== undefined) {
    cpu.native.set(RELOAD, () => (reloads.push(1), string(options.reload!)));
  }
  const sounds: number[] = [];
  cpu.native.set(EXTERNS.rf_sound, () => (sounds.push(reg(6)), 0));
  g.init();
  return {
    cpu,
    box,
    bars,
    reloads,
    sounds,
    drawn,
    /** Fills pouch slots from 0: [item, amount] each. */
    pouch: (slots: [number, number][]) =>
      slots.forEach(([item, n], k) => {
        cpu.setU16(POUCH + k * 4, item);
        cpu.setU16(POUCH + k * 4 + 2, n);
      }),
    slot: (k: number) => [cpu.u16(POUCH + k * 4), cpu.u16(POUCH + k * 4 + 2)],
    /** Frames pass: the pad hook counts the result down. */
    frames: (n: number) => {
      for (let k = 0; k < n; k++) cpu.call(blob.symbols.get("rf_hook2")!, [0]);
    },
    /** A frame of the prompt with `buttons` pressed: what its lookup gave back. */
    prompt: (buttons = 0) => {
      pressed = buttons;
      drawn.length = 0;
      return cpu.string(cpu.call(g.hooks!.calls[0]!, [MESSAGES, TEXT_ID]) >>> 0);
    },
  };
}

/** The banner's width for `text`, as the game's tail works it out. */
const banner = (text: string) => (text.length + 4) * 7 + 0x24;

test("an empty pouch and no Item Set: the game's prompt alone", () => {
  const h = house();
  assert.equal(h.prompt(BUTTON.triangle), "Open Item Box");
  assert.deepEqual(h.drawn, []);
  assert.equal(h.box.size, 0);
});

test("the second line, both banners as wide as the longer text", () => {
  const h = house();
  h.pouch([[100, 3]]);
  // The game's banner measures what its lookup gives back: the longer line.
  assert.equal(h.prompt(), "Put all in Item Box");
  assert.deepEqual(h.drawn, [
    ["print", 0x24, 0x22, " :Put all in Item Box"],
    ["banner", 0x20, banner("Put all in Item Box")],
    ["icon", 0x34],
  ]);
  assert.equal(h.box.size, 0, "nothing moves without △");
});

test("△ puts every slot in the box, and the line says so under the game's text", () => {
  const h = house();
  h.pouch([
    [100, 3],
    [0, 0],
    [101, 10],
    [0x80, 0xff], // the bow's marker: not an item
  ]);
  h.prompt(BUTTON.triangle);
  assert.deepEqual(Object.fromEntries(h.box), { 100: 3, 101: 10 });
  assert.deepEqual(
    [h.slot(0), h.slot(2), h.slot(3)],
    [
      [0, 0],
      [0, 0],
      [0x80, 0xff],
    ],
  );
  assert.equal(h.bars.length, 1, "the item bar refreshed");
  const line = "~C03Put 2 items in the Item Box.~C00";
  // Past the game's " :", so it starts under "Open".
  assert.equal(h.prompt(), line, "the longer line goes back to the game's banner");
  assert.deepEqual(h.drawn, [
    ["text", 0x24 + 2 * 7, 0x22, line],
    ["banner", 0x20, banner("Put 2 items in the Item Box.")],
  ]);
  h.prompt(BUTTON.triangle);
  assert.equal(h.box.get(100), 3, "△ does nothing while the result shows");
  h.frames(90);
  assert.deepEqual(h.prompt(), "Open Item Box", "then the pouch is empty: the game's alone");
  assert.deepEqual(h.drawn, []);
});

test("what doesn't fit, or the box can't take, stays and is counted", () => {
  const h = house(4);
  h.pouch([
    [100, 3],
    [999, 1],
    [101, 5],
  ]);
  h.prompt(BUTTON.triangle);
  assert.deepEqual(Object.fromEntries(h.box), { 100: 3, 101: 1 });
  assert.deepEqual(
    [h.slot(0), h.slot(1), h.slot(2)],
    [
      [0, 0],
      [999, 1],
      [101, 4],
    ],
  );
  h.prompt();
  assert.equal(h.drawn[0]![3], "~C03Put 2 items in the Item Box.~C00 ~C022 didn't fit.~C00");
});

test("a full box: nothing moves, and the line says the box is full", () => {
  const h = house(0);
  h.pouch([[100, 3]]);
  h.prompt(BUTTON.triangle);
  assert.equal(h.box.size, 0);
  assert.deepEqual(h.slot(0), [100, 3]);
  h.prompt();
  assert.equal(h.drawn[0]![3], "~C02The Item Box is full.~C00");
});

test("with an Item Set chosen, △ loads it again, even from an empty pouch", () => {
  const h = house(Infinity, { reload: "~C03Set 2\nLoaded.~C00" });
  h.prompt(BUTTON.triangle);
  assert.deepEqual(h.reloads, [], "no set chosen: nothing to do");
  h.cpu.setU8(saved("item_set_loaded"), 2);
  h.pouch([[100, 3]]);
  h.prompt(BUTTON.triangle);
  assert.deepEqual(h.reloads, [1]);
  assert.equal(h.box.size, 0, "the set's load moves the items, not Put all");
  h.prompt();
  assert.equal(h.drawn[0]![3], "~C03Set 2 Loaded.~C00", "on one line");

  h.frames(90);
  h.pouch([[0, 0]]);
  h.prompt();
  assert.equal(h.drawn.length, 3, "an empty pouch with a set: the line stays");
});

test("without Item Sets on the disc, a remembered set is ignored", () => {
  const h = house();
  h.cpu.setU8(saved("item_set_loaded"), 2);
  h.pouch([[100, 3]]);
  h.prompt(BUTTON.triangle);
  assert.deepEqual(Object.fromEntries(h.box), { 100: 3 });
});

test("on FUComplete, Harvest all's call: the house box's prompt only", () => {
  for (const [point, line] of [
    [6, true],
    [7, false],
  ] as const) {
    const h = house(Infinity, { harvestSite: true, point });
    h.pouch([[100, 3]]);
    assert.equal(h.prompt() === "Put all in Item Box", line, `point type ${point}`);
    assert.equal(h.drawn.length > 0, line);
  }
});

test("another box's prompt, or no hunter: the game's alone", () => {
  const h = house(Infinity, { point: 7 });
  h.pouch([[100, 3]]);
  assert.equal(h.prompt(BUTTON.triangle), "Open Item Box");
  assert.equal(h.box.size, 0);
  h.cpu.setU32(EXTERNS.rf_item_bar_object, 0);
  h.cpu.setU16(0x09a40002, 6);
  assert.equal(h.prompt(BUTTON.triangle), "Open Item Box");
  assert.deepEqual(h.drawn, []);
});
