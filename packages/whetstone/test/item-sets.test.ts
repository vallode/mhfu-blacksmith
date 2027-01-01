import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE, MENU, MENU_ENTRIES, type MenuSites } from "../src/patches/game-hooks.js";
import { itemSetsObjects } from "../src/patches/item-sets.js";
import { swapConfirmObjects } from "../src/patches/swap-confirm.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";
import { RF, saved } from "./save-data.js";

/** rf.h's RF_SAVE_MORE, the received card slot two before the save data. */
const MORE = SAVE + RF.RF_SAVE_DATA! - 2 * RF.RF_SAVE_DATA_BYTES!;

const BOX = SAVE + 0x3428;
const POUCH = SAVE + 0x43c8;
const MENU_OBJECT = 0x09b0ac78;
const PRINTER = 0x08b10000;
const NAMES = 0x08b20000;
const LIMITS = 0x0899d19b;
/** The list's template: its top at +2, rows at +0xA (EU's). */
const TEMPLATE = 0x09b0afa8;
/** EU's addresses (src/patches/item-sets.ts on the EU disc). */
const EXTERNS = {
  rf_item_sets_label_site: FIRST_CALL_SITE,
  rf_item_sets_run_site: FIRST_CALL_SITE + 1,
  rf_item_sets_draw_site: FIRST_CALL_SITE + 2,
  rf_item_sets_names: 0x09b05058,
  rf_item_sets_farm_names: 0x09b05068,
  rf_box_template: TEMPLATE,
  rf_box_confirm: 0x4000,
  rf_box_back: 0x2000,
  rf_box_exit: 0x2000,
  rf_town_hud: 0x089cbbec,
  rf_item_name: 0x08851528,
  rf_item_limits: LIMITS,
  rf_item_sprite: 0x088303b8,
  rf_item_colours: 0x0893aa5c,
  rf_sprite_draw: 0x0882be60,
  rf_item_bar_hunter: 0x088dcebc,
  rf_item_bar_object: 0x09a4f0c4,
  rf_item_bar: 0x088d893c,
  rf_add_to_box: 0x08853abc,
  rf_can_store: 0x0885c498,
  rf_can_store_object: 0x08a62c50,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_window: 0x0882fc50,
  rf_box: 0x0882f580,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_keyboard: 0x08868c04,
  rf_keyboard_object: 0x08a62c60,
  rf_keyboard_busy: 0x74,
};
const KEYBOARD = 0x09a10000;
const KEYBOARD_DATA = KEYBOARD + 0x40;
/** pouch-slots.c's live pouch and its slot count, as native stubs. */
const POUCH_LIVE = 0x09b64000;
const POUCH_SIZE = 0x09b64010;
/** The live pouch's slots past 24, in Whetstone's save data. */
const EXTRA_POUCH = 0x09f40000;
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
const CALLS = [
  { call: 0x0882f880, target: 0x09a7b790 },
  { call: 0x09adcef8, target: 0x09ae2ff0 },
  { call: 0x09ae3998, target: 0x09ae6458 },
];
/** Swap × and ○'s blob, on by default, with no game sites of its own to trade. */
const SWAPPED = {
  externs: {
    rf_swap_confirm: 2,
    sceKernelDcacheWritebackAll: 0x08800100,
    sceKernelIcacheInvalidateAll: 0x08800100,
  },
  data: { rf_swap_sites: Buffer.alloc(4) },
};
const B = { ...BUTTON, back: BUTTON.circle, confirm: BUTTON.cross, select: 0x0001 };
const POTION = 7;
const MEGA_POTION = 8;
const WHETSTONE = 153;
const HERB = 13;
const FILLER = 1000;
const ITEM_NAMES: Record<number, string> = {
  [POTION]: "Potion",
  [MEGA_POTION]: "Mega Potion",
  [WHETSTONE]: "Whetstone",
  [HERB]: "Herb",
};
const LIMIT: Record<number, number> = {
  [POTION]: 10,
  [MEGA_POTION]: 10,
  [WHETSTONE]: 20,
  [HERB]: 10,
};

function itemBox(
  o: {
    boxSlots?: number;
    externs?: Partial<typeof EXTERNS>;
    refused?: number[];
    /** pouch-slots.c's slots, when its code is linked (none otherwise). */
    slots?: number;
    /** With Swap × and ○ linked and on. */
    swapped?: boolean;
  } = {},
) {
  const externs: Record<string, number> = { ...EXTERNS, ...o.externs };
  if (o.slots !== undefined) {
    externs.rf_pouch_live = POUCH_LIVE;
    externs.rf_pouch_size = POUCH_SIZE;
  }
  const g = bootBlob({
    objects: o.swapped ? [...itemSetsObjects(), ...swapConfirmObjects()] : itemSetsObjects(),
    externs: o.swapped ? { ...externs, ...SWAPPED.externs } : externs,
    data: o.swapped ? SWAPPED.data : undefined,
    hooks: { menus: SITES, calls: CALLS },
  });
  const { cpu } = g;
  const slots = o.slots;
  if (slots !== undefined) {
    cpu.native.set(POUCH_LIVE, () => EXTRA_POUCH);
    cpu.native.set(POUCH_SIZE, () => slots);
  }
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.setU32(EXTERNS.rf_town_hud, HUD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_item_bar_object, 0x09a50000);
  cpu.setU16(TEMPLATE + 2, 8); // moved up for the seventh row
  cpu.setU16(TEMPLATE + 0xa, 7);
  cpu.setU8(SAVE + 0x28, 1);
  for (const [item, limit] of Object.entries(LIMIT)) cpu.setU8(LIMITS + Number(item) * 24, limit);
  let at = NAMES;
  const names = new Map<number, number>();
  for (const [item, name] of Object.entries(ITEM_NAMES)) {
    cpu.write(at, Buffer.from(`${name}\0`, "latin1"));
    names.set(Number(item), at);
    at += 0x20;
  }

  // A box with fewer slots: the rest are full of an item nothing else uses.
  for (let k = o.boxSlots ?? 1000; k < 1000; k++) {
    cpu.setU16(BOX + k * 4, FILLER);
    cpu.setU16(BOX + k * 4 + 2, 99);
  }
  cpu.native.set(EXTERNS.rf_can_store, () => (o.refused?.includes(arg(1)) ? 0 : 1));
  // The game's add_to_box: stacks of 99 in the box's 1000 slots; what didn't fit.
  cpu.native.set(EXTERNS.rf_add_to_box, () => {
    assert.equal(arg(0), SAVE);
    const item = arg(1);
    let left = arg(2);
    for (let k = 0; k < 1000 && left; k++) {
      const slot = BOX + k * 4;
      const have = cpu.u16(slot);
      if (have && have !== item) continue;
      const n = Math.min(left, 99 - (have ? cpu.u16(slot + 2) : 0));
      if (!n) continue;
      cpu.setU16(slot, item);
      cpu.setU16(slot + 2, (have ? cpu.u16(slot + 2) : 0) + n);
      left -= n;
    }
    return left;
  });
  cpu.native.set(EXTERNS.rf_item_name, () => names.get(arg(1)) ?? 0);
  const bars: number[] = [];
  cpu.native.set(EXTERNS.rf_item_bar_hunter, () => {
    assert.deepEqual([arg(0), arg(1)], [0x09a50000, 1]);
    return 0x09a60000;
  });
  cpu.native.set(EXTERNS.rf_item_bar, () => (bars.push(arg(0)), 0));
  const sounds: number[] = [];
  cpu.native.set(EXTERNS.rf_sound, () => (sounds.push(arg(2)), 0));
  const drawn: string[] = [];
  const prints: { x: number; text: string }[] = [];
  cpu.native.set(EXTERNS.rf_window, () => (drawn.push(cpu.string(arg(2))), 0));
  cpu.native.set(EXTERNS.rf_box, () => {
    const list = arg(1);
    const rows = cpu.u16(list + 0x12);
    const names = cpu.u32(list + 0x14);
    const row = arg(3);
    drawn.push(
      `${cpu.string(arg(2))}: ${Array.from({ length: rows }, (_, k) => (k === row ? ">" : "") + cpu.string(cpu.u32(names + k * 4))).join(", ")}`,
    );
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => {
    const format = cpu.string(arg(3));
    const text = format === "%s" ? cpu.string(cpu.reg[8]! >>> 0) : format;
    drawn.push(text);
    prints.push({ x: arg(1), text });
    return 0;
  });
  // The game's keyboard: busy until the test finishes it.
  cpu.setU32(EXTERNS.rf_keyboard_object, KEYBOARD);
  cpu.setU32(KEYBOARD + 0x34, KEYBOARD_DATA);
  const ucs2 = (at: number) => {
    let s = "";
    for (let c; (c = cpu.u16(at)); at += 2) s += String.fromCharCode(c);
    return s;
  };
  const keyboards: { kind: number; title: string; text: string; chars: number; lines: number }[] =
    [];
  let keyboardOut = 0;
  cpu.native.set(EXTERNS.rf_keyboard, () => {
    assert.equal(arg(0), KEYBOARD);
    keyboardOut = cpu.reg[8]! >>> 0;
    keyboards.push({
      kind: arg(1),
      title: ucs2(arg(2)),
      text: ucs2(arg(3)),
      chars: cpu.reg[9]! >>> 0,
      lines: cpu.reg[10]! >>> 0,
    });
    cpu.setU32(KEYBOARD_DATA + 0x2c, 0);
    cpu.setU8(KEYBOARD + 0x74, 1);
    return 0;
  });
  /** The keyboard closes: with `text` typed (OK), or cancelled. */
  const finishKeyboard = (text: string | null) => {
    if (text != null) {
      for (let k = 0; k < text.length; k++) cpu.setU16(keyboardOut + k * 2, text.charCodeAt(k));
      cpu.setU16(keyboardOut + text.length * 2, 0);
    }
    cpu.setU32(KEYBOARD_DATA + 0x2c, text == null ? 1 : 2);
    cpu.setU8(KEYBOARD + 0x74, 0);
  };
  // Each item's icon: its shape and colour in the item table, the shape's sprite, the palette.
  const SHAPE: Record<number, number> = {
    [POTION]: 24,
    [MEGA_POTION]: 24,
    [WHETSTONE]: 40,
    [HERB]: 7,
  };
  const COLOUR: Record<number, number> = {
    [POTION]: 3,
    [MEGA_POTION]: 7,
    [WHETSTONE]: 4,
    [HERB]: 2,
  };
  for (const item of Object.keys(LIMIT).map(Number)) {
    cpu.setU8(LIMITS + item * 24 + 2, SHAPE[item]!);
    cpu.setU8(LIMITS + item * 24 + 3, COLOUR[item]!);
  }
  for (let c = 0; c < 11; c++)
    cpu.setU32(EXTERNS.rf_item_colours + c * 4, 0x01000000 | (c * 0x10101));
  cpu.native.set(EXTERNS.rf_item_sprite, () => {
    assert.deepEqual([arg(0), arg(2)], [HUD, 1], "the small icons");
    return 0x1000 + arg(1);
  });
  const icons: number[][] = [];
  cpu.native.set(EXTERNS.rf_sprite_draw, () => {
    assert.equal(arg(0), HUD);
    const [x, y, w] = [arg(1), arg(2), arg(3)];
    const [h, r, g, b] = [8, 9, 10, 11].map((k) => cpu.reg[k]! >>> 0) as [
      number,
      number,
      number,
      number,
    ];
    assert.deepEqual([w, h, g, b], [16, 16, r, r]);
    icons.push([cpu.u32(cpu.reg[29]! >>> 0) - 0x1000, x, y, r]);
    return 0;
  });
  const sells: string[] = [];
  cpu.native.set(CALLS[1]!.target, () => (sells.push("run"), 0));
  cpu.native.set(CALLS[2]!.target, () => (sells.push("draw"), 0));
  cpu.native.set(CALLS[0]!.target, () => 0x08c00000);
  g.init();

  const pouch = () =>
    Array.from({ length: 24 }, (_, k) => [
      cpu.u16(POUCH + k * 4),
      cpu.u16(POUCH + k * 4 + 2),
    ]).filter(([item]) => item);
  const slot = (k: number) => [cpu.u16(POUCH + k * 4), cpu.u16(POUCH + k * 4 + 2)];
  const extra = (k: number) => [cpu.u16(EXTRA_POUCH + k * 4), cpu.u16(EXTRA_POUCH + k * 4 + 2)];
  const boxed = (item: number) => {
    let n = 0;
    for (let k = 0; k < 1000; k++) if (cpu.u16(BOX + k * 4) === item) n += cpu.u16(BOX + k * 4 + 2);
    return n;
  };
  return {
    cpu,
    sounds,
    drawn,
    prints,
    sells,
    bars,
    keyboards,
    finishKeyboard,
    icons,
    pouch,
    slot,
    extra,
    boxed,
    put: (k: number, item: number, n: number) => {
      cpu.setU16(POUCH + k * 4, item);
      cpu.setU16(POUCH + k * 4 + 2, n);
    },
    putExtra: (k: number, item: number, n: number) => {
      cpu.setU16(EXTRA_POUCH + k * 4, item);
      cpu.setU16(EXTRA_POUCH + k * 4 + 2, n);
    },
    store: (k: number, item: number, n: number) => {
      cpu.setU16(BOX + k * 4, item);
      cpu.setU16(BOX + k * 4 + 2, n);
    },
    /** Opens a box menu row (the game clears its step). */
    open: (row = 6) => {
      cpu.setU8(MENU_OBJECT + 0x36, row);
      cpu.setU8(MENU_OBJECT + 0x38, 1);
      cpu.setU8(MENU_OBJECT + 0x39, 0);
    },
    /** A frame: the row's run with `buttons`, then its draw; the run's result. */
    frame: (buttons = 0) => {
      drawn.length = 0;
      prints.length = 0;
      icons.length = 0;
      const result = cpu.call(hooks.calls[1]!, [MENU_OBJECT, buttons]);
      cpu.call(hooks.calls[2]!, [MENU_OBJECT]);
      return result >>> 0;
    },
    /** Put all's reload of the chosen set: what it says, or null with none chosen. */
    reload: () => {
      const said = cpu.call(g.blob.symbols.get("rf_item_sets_reload")!, []) >>> 0;
      return said ? cpu.string(said) : null;
    },
    label: (names: number, row: number) => {
      cpu.reg[18] = row;
      return cpu.call(hooks.calls[0]!, [0x09b22d70, 0x12b, names, 0]) >>> 0;
    },
  };
}

test("the box menu's new row is named Item Sets, on the house's and the farm's lists only", () => {
  const b = itemBox();
  for (const names of [EXTERNS.rf_item_sets_names, EXTERNS.rf_item_sets_farm_names]) {
    assert.equal(b.cpu.string(b.label(names, 6)), "Item Sets");
    assert.equal(b.label(names, 5), 0x08c00000, "Sell Item stays the game's");
  }
  assert.equal(b.label(0x09b05100, 6), 0x08c00000, "another list's row 6");
});

test("Sell Item's run and draw stay the game's", () => {
  const b = itemBox();
  b.open(5);
  b.frame(B.confirm);
  assert.deepEqual(b.sells, ["run", "draw"]);
  b.open(6);
  b.frame();
  assert.deepEqual(b.sells, ["run", "draw"], "the new row isn't Sell's");
});

test("register a pouch, then load it after the pouch changed: the rest goes to the box", () => {
  const b = itemBox();
  b.put(0, POTION, 10);
  b.put(1, MEGA_POTION, 5);
  b.put(5, WHETSTONE, 20);
  b.open();
  b.frame();
  assert.ok(b.drawn.some((d) => d.startsWith("~C05Item Sets 1/2~C00: >Set 1, Set 2")));
  b.frame(B.triangle); // an empty set: registered at once
  assert.deepEqual(b.sounds.slice(-1), [25]);
  assert.ok(b.drawn.includes("Potion") && b.drawn.includes("Whetstone"));
  assert.deepEqual(
    b.icons,
    [
      [24, 188, 32, 3],
      [24, 188, 48, 7],
      [40, 188, 64, 4],
    ],
    "each item's 16×16 icon (shape, x, y, colour), left of its name",
  );
  assert.ok(b.drawn.some((d) => d.endsWith("~C03Set 1\nRegistered.~C00")));

  // Out on a hunt: potions used, herbs picked.
  b.put(0, POTION, 2);
  b.put(1, 0, 0);
  b.put(2, HERB, 7);
  b.put(5, WHETSTONE, 12);
  b.store(0, POTION, 30);
  b.store(1, MEGA_POTION, 1);
  b.store(2, WHETSTONE, 40);
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [POTION, 10]);
  assert.deepEqual(b.slot(1), [MEGA_POTION, 1], "the box had one");
  assert.deepEqual(b.slot(2), [0, 0]);
  assert.deepEqual(b.slot(5), [WHETSTONE, 20]);
  assert.equal(b.boxed(HERB), 7);
  assert.equal(b.boxed(POTION), 22);
  assert.equal(b.boxed(MEGA_POTION), 0);
  assert.equal(b.boxed(WHETSTONE), 32);
  assert.deepEqual(b.bars, [0x09a60000], "the item bar is refreshed");
  assert.deepEqual(b.sounds.slice(-1), [25]);
  assert.ok(b.drawn.includes("~C05Set 1 ~C03(Loaded)~C00"));
  assert.ok(b.drawn.some((d) => d.endsWith("~C02Set 1\nLoaded, 1 short.~C00")));
  assert.ok(b.drawn.includes("~C025~C00"), "the short one in red");
});

test("the set last loaded or registered is remembered, for Put all to load again", () => {
  const b = itemBox();
  const chosen = () => b.cpu.u8(saved("item_set_loaded"));
  assert.equal(b.reload(), null, "none chosen: nothing to load");
  b.put(0, POTION, 10);
  b.open();
  b.frame(B.triangle); // registers Set 1
  assert.equal(chosen(), 1);
  b.frame(B.down);
  b.put(0, HERB, 4);
  b.frame(B.triangle); // registers Set 2
  assert.equal(chosen(), 2);
  b.frame(B.up);
  b.frame(B.confirm); // loads Set 1: the herbs go to the box
  assert.equal(chosen(), 1);

  // Out on a hunt, then Put all at the box: Set 1 again.
  b.put(0, POTION, 3);
  b.store(0, POTION, 20);
  assert.equal(b.reload(), "~C03Set 1\nLoaded.~C00");
  assert.deepEqual(b.slot(0), [POTION, 10]);

  b.frame(B.down);
  b.frame(B.square);
  b.frame(B.confirm); // deletes Set 2: Set 1 stays chosen
  assert.equal(chosen(), 1);
  b.frame(B.up);
  b.frame(B.square);
  b.frame(B.confirm); // deletes Set 1
  assert.equal(chosen(), 0);
  assert.equal(b.reload(), null);
});

test("a full box keeps what it can't take, and that slot stays out of the set", () => {
  const b = itemBox({ boxSlots: 1 });
  b.put(0, POTION, 4);
  b.open();
  b.frame(B.triangle);
  b.put(0, HERB, 5);
  b.store(0, MEGA_POTION, 99); // the box's only slot, full
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [HERB, 5]);
  assert.ok(b.drawn.some((d) => d.endsWith("~C02Set 1\nSome items stay.~C00")));
});

test("confirm on an empty set asks from No, so pressing it twice registers nothing", () => {
  const b = itemBox();
  b.put(0, POTION, 3);
  b.open();
  b.frame(B.confirm);
  assert.ok(b.drawn.some((d) => d.startsWith("Register the pouch")));
  assert.ok(b.drawn.includes(" Yes    ~C02[No]~C00"));
  b.frame(B.confirm);
  assert.ok(b.drawn.includes("~C10Empty~C00") && !b.drawn.includes("Potion"));
  b.frame(B.confirm);
  b.frame(B.left);
  assert.ok(b.drawn.includes("~C02[Yes]~C00    No "));
  b.frame(B.confirm);
  assert.ok(b.drawn.includes("Potion"));
});

test("registering over a set and deleting one ask first; back cancels", () => {
  const b = itemBox();
  b.put(0, POTION, 3);
  b.open();
  b.frame(B.triangle);
  b.put(0, HERB, 9);
  b.frame(B.triangle);
  assert.ok(b.drawn.some((d) => d.startsWith("Replace this set")));
  b.frame(B.back);
  assert.ok(
    b.drawn.some((d) => d.startsWith("~B01 Load  ~B02 Register")),
    "back to the list",
  );
  b.frame(B.triangle);
  b.frame(B.confirm);
  b.put(0, 0, 0);
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [0, 0], "the box has no herbs");
  b.frame(B.square);
  assert.ok(b.drawn.some((d) => d.startsWith("Delete this set?")));
  b.frame(B.confirm);
  assert.ok(b.drawn.some((d) => d.endsWith("~C03Set 1\nDeleted.~C00")));
  assert.ok(b.drawn.includes("~C10Empty~C00"));
  b.frame(B.square);
  assert.deepEqual(b.sounds.slice(-1), [0x15], "nothing to delete");
});

test("up and down move in a page of 8, left and right change page; back goes to the list", () => {
  const b = itemBox();
  b.open();
  b.frame(B.up);
  assert.ok(b.drawn.some((d) => d.endsWith(">Set 8")));
  b.frame(B.right);
  assert.ok(b.drawn.some((d) => d.startsWith("~C05Item Sets 2/2~C00") && d.endsWith(">Set 16")));
  b.frame(B.down);
  assert.ok(b.drawn.some((d) => d.includes(">Set 9")));
  assert.equal(b.frame(B.confirm), 0, "an empty pouch and set: refused");
  assert.deepEqual(b.sounds.slice(-1), [0x15]);
  assert.equal(b.frame(B.back), 0x2000);
});

test("a set's name keeps no ~, which the game would read as its own, but a %", () => {
  const b = itemBox();
  b.put(0, POTION, 3);
  b.open();
  b.frame(B.triangle);
  b.frame(B.select);
  b.finishKeyboard("Crit ~C02100%");
  b.frame();
  assert.equal(b.cpu.string(saved("item_set_names")), "Crit C02100%");
});

test("a 20-letter name shows whole in the list, and cut beside Empty", () => {
  const b = itemBox();
  b.put(0, POTION, 3);
  b.open();
  b.frame(B.triangle);
  b.frame(B.select);
  b.finishKeyboard("Tigrex Speed Kit No1");
  b.frame();
  assert.ok(b.drawn.some((d) => d.includes(">Tigrex Speed Kit No1, Set 2")));
  b.cpu.write(saved("item_set_names") + 40, Buffer.from("Dragon Hunting Set A\0"));
  b.cpu.write(saved("item_set_names") + 80, Buffer.from("Fourteen chars\0"));
  b.frame();
  assert.ok(b.drawn.some((d) => d.includes(", Dragon Hunti.., Fourteen chars, Set 4")));
});

test("SELECT names a set with the game's keyboard; cancel keeps the name, delete clears it", () => {
  const b = itemBox();
  b.put(0, POTION, 3);
  b.open();
  b.frame(B.triangle);
  b.frame(B.select);
  assert.deepEqual(b.keyboards, [{ kind: 2, title: "Name Set 1", text: "", chars: 21, lines: 1 }]);
  b.frame(B.confirm);
  b.frame(B.square);
  assert.deepEqual(b.slot(0), [POTION, 3], "buttons wait while the keyboard is up");
  assert.ok(b.drawn.every((d) => !d.startsWith("Delete")));
  b.finishKeyboard("  Hunt kit  ");
  b.frame();
  assert.ok(b.drawn.some((d) => d.includes(">Hunt kit, Set 2")));
  assert.ok(b.drawn.includes("~C05Hunt kit~C00"), "the items window's title");
  assert.ok(b.drawn.some((d) => d.endsWith("~C03Hunt kit\nNamed.~C00")));

  b.frame(B.select);
  assert.deepEqual(b.keyboards[1], {
    kind: 2,
    title: "Rename Hunt kit",
    text: "Hunt kit",
    chars: 21,
    lines: 1,
  });
  b.finishKeyboard(null);
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes(">Hunt kit,")),
    "cancelled: the name stays",
  );

  b.frame(B.select);
  b.finishKeyboard("   ");
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes(">Set 1,")),
    "an empty name: Set 1 again",
  );

  b.frame(B.select);
  b.finishKeyboard("Café run");
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes(`>${Buffer.from("Café run").toString("latin1")},`)),
    "UTF-8 for the game's text",
  );
  b.frame(B.square);
  b.frame(B.confirm);
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes(">Set 1,")),
    "deleted with its set",
  );
});

test("with Swap × and ○ on, × leaves the list with the exit bit the menu's traded test wants", () => {
  const b = itemBox({ swapped: true });
  b.open();
  assert.equal(b.frame(B.back), 0, "○ is confirm now: an empty pouch and set, refused");
  assert.equal(b.frame(B.confirm), BUTTON.cross, "× goes back, returning the traded exit bit");
});

test("on a disc whose confirm is ○, the help's icons swap", () => {
  const b = itemBox({ externs: { rf_box_confirm: 0x2000, rf_box_back: 0x4000 } });
  b.open();
  b.frame();
  assert.ok(
    b.drawn.includes("~B00 Load  ~B02 Register") && b.drawn.includes("~B03 Delete  ~B07 Name"),
  );
});

test("a set the pouch and the box can't fill is red, and so are the amounts they lack", () => {
  const b = itemBox();
  b.put(0, POTION, 5);
  b.put(1, POTION, 5);
  b.put(2, HERB, 4);
  b.open();
  b.frame(B.triangle);
  assert.ok(
    b.drawn.some((d) => d.includes(">Set 1, Set 2")),
    "the pouch fills it",
  );

  // The pouch emptied into the box elsewhere in the menu, two potions used.
  for (const k of [0, 1, 2]) b.put(k, 0, 0);
  b.store(0, POTION, 7);
  b.store(1, HERB, 4);
  b.open();
  b.frame();
  assert.ok(b.drawn.some((d) => d.includes(">~C02Set 1~C00, Set 2")));
  assert.deepEqual(
    b.drawn.filter((d) => /^(~C02)?\d+(~C00)?$/.test(d)),
    ["5", "~C025~C00", "4"],
    "the first slot of potions takes five, the second is short",
  );

  b.store(2, POTION, 3);
  b.open();
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes(">Set 1, Set 2")),
    "enough again",
  );
  b.frame(B.confirm);
  assert.deepEqual(
    [b.slot(0), b.slot(1)],
    [
      [POTION, 5],
      [POTION, 5],
    ],
  );
  assert.ok(
    b.drawn.some((d) => d.endsWith("~C03Set 1\nLoaded.~C00")),
    "both potion slots fill",
  );
});

test("a pouch stack the box can't take blocks its slot, in red before the load", () => {
  const WHETSTONE_SLOT = 1;
  const b = itemBox({ refused: [HERB] });
  b.put(0, POTION, 5);
  b.put(WHETSTONE_SLOT, WHETSTONE, 10);
  b.open();
  b.frame(B.triangle);
  b.put(WHETSTONE_SLOT, HERB, 3); // can't go in the box
  b.store(0, WHETSTONE, 50);
  b.open();
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes(">~C02Set 1~C00")),
    "red: the herbs stay",
  );
  assert.ok(b.drawn.includes("~C0210~C00"));
  b.frame(B.confirm);
  assert.deepEqual(b.slot(WHETSTONE_SLOT), [HERB, 3]);
  assert.ok(b.drawn.some((d) => d.endsWith("~C02Set 1\nSome items stay.~C00")));

  // A full box with no stack of the item to top up: the same, though the box has the potions.
  const full = itemBox();
  full.put(0, POTION, 5);
  full.open();
  full.frame(B.triangle);
  full.put(0, HERB, 3);
  full.store(0, POTION, 10);
  for (let k = 1; k < 1000; k++) full.store(k, MEGA_POTION, 99);
  full.open();
  full.frame();
  assert.ok(full.drawn.some((d) => d.includes(">~C02Set 1~C00")));
  full.frame(B.confirm);
  assert.deepEqual(full.slot(0), [HERB, 3], "the herbs had nowhere to go");
});

test("the items window's second column stays inside its frame", () => {
  const b = itemBox();
  for (let k = 0; k < 24; k++) b.put(k, 100 + k, 99);
  b.open();
  b.frame(B.triangle);
  b.frame();
  const ITEMS_RIGHT = 180 + 292 - 8;
  assert.deepEqual([...new Set(b.icons.map(([, x]) => x))], [188, 330], "two columns of icons");
  assert.equal(b.icons.length, 24);
  const amounts = b.prints.filter((p) => /^\d+$/.test(p.text));
  assert.equal(amounts.length, 24);
  for (const { x, text } of amounts) assert.ok(x + text.length * 7 <= ITEMS_RIGHT, `${x} ${text}`);
});

test("the red marking plays out the load's sends: a slot that holds enough stays white", () => {
  const b = itemBox();
  b.put(0, POTION, 5);
  b.put(1, HERB, 4);
  b.open();
  b.frame(B.triangle);
  b.put(4, POTION, 3); // more potions, with nowhere to go in a full box
  for (let k = 0; k < 1000; k++) b.store(k, MEGA_POTION, 99);
  b.open();
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes(">Set 1, Set 2")),
    "slot 0 already has its 5",
  );
  b.frame(B.confirm);
  assert.deepEqual(
    [b.slot(0), b.slot(4)],
    [
      [POTION, 5],
      [POTION, 3],
    ],
  );
});

test("the box's last free slot goes to the first stack the load sends", () => {
  const HONEY = 9;
  const b = itemBox();
  b.put(3, POTION, 5);
  b.put(4, WHETSTONE, 10);
  b.open();
  b.frame(B.triangle);
  b.put(3, HERB, 3);
  b.put(4, HONEY, 2);
  b.store(0, POTION, 20);
  b.store(1, WHETSTONE, 40);
  for (let k = 2; k < 999; k++) b.store(k, MEGA_POTION, 99); // one free slot, 999
  b.open();
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes(">~C02Set 1~C00")),
    "the honey will stay",
  );
  assert.ok(b.drawn.includes("5") && b.drawn.includes("~C0210~C00"), "only the whetstones short");
  b.frame(B.confirm);
  assert.deepEqual(
    [b.slot(3), b.slot(4)],
    [
      [POTION, 5],
      [HONEY, 2],
    ],
  );
});

test("what a slot's own item can't send isn't there for the set's other slots that want it", () => {
  const b = itemBox();
  b.put(0, POTION, 5);
  b.put(1, POTION, 5);
  b.open();
  b.frame(B.triangle);
  b.put(0, POTION, 10);
  b.put(1, 0, 0);
  for (let k = 0; k < 1000; k++) b.store(k, MEGA_POTION, 99);
  b.open();
  b.frame();
  assert.ok(b.drawn.some((d) => d.includes(">~C02Set 1~C00")));
  assert.ok(b.drawn.includes("5") && b.drawn.includes("~C025~C00"), "slot 1 short");
  b.frame(B.confirm);
  assert.deepEqual(
    [b.slot(0), b.slot(1)],
    [
      [POTION, 10],
      [0, 0],
    ],
  );
});

test("pouch stacks of one item share the room in the box's stacks of it", () => {
  const b = itemBox();
  b.put(0, WHETSTONE, 10);
  b.put(1, HERB, 4);
  b.open();
  b.frame(B.triangle);
  b.put(0, POTION, 3);
  b.put(1, POTION, 3);
  b.store(0, POTION, 95); // room for 4
  b.store(1, WHETSTONE, 50);
  b.store(2, HERB, 50);
  for (let k = 3; k < 1000; k++) b.store(k, MEGA_POTION, 99);
  b.open();
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes(">~C02Set 1~C00")),
    "2 potions will stay",
  );
  assert.ok(b.drawn.includes("10") && b.drawn.includes("~C024~C00"), "only the herbs short");
  b.frame(B.confirm);
  assert.deepEqual(
    [b.slot(0), b.slot(1)],
    [
      [WHETSTONE, 10],
      [POTION, 2],
    ],
  );
});

test("an item in another slot is relocated into its target slot even when the box is full", () => {
  const b = itemBox();
  b.put(0, POTION, 5);
  b.put(1, HERB, 4);
  b.open();
  b.frame(B.triangle);
  b.put(0, 0, 0);
  b.put(1, POTION, 3);
  b.store(0, POTION, 99);
  for (let k = 1; k < 1000; k++) b.store(k, MEGA_POTION, 99);
  b.open();
  b.frame();
  assert.ok(b.drawn.includes("5") && b.drawn.includes("~C024~C00"), "only the herbs short");
  b.frame(B.confirm);
  assert.deepEqual(
    [b.slot(0), b.slot(1)],
    [
      [POTION, 5],
      [0, 0],
    ],
  );
  assert.equal(b.boxed(POTION), 97, "only 2 more potions came from the box");
});

test("reordering a pouch works with a full box, and stuck duplicates never exceed carry limit", () => {
  const b = itemBox();
  b.put(0, POTION, 5);
  b.put(1, HERB, 4);
  b.open();
  b.frame(B.triangle);
  // Swap pouch order while box is completely full.
  b.put(0, HERB, 4);
  b.put(1, POTION, 5);
  for (let k = 0; k < 1000; k++) b.store(k, MEGA_POTION, 99);
  b.open();
  b.frame();
  assert.ok(b.drawn.includes("5") && b.drawn.includes("4"), "neither slot is short");
  b.frame(B.confirm);
  assert.deepEqual(
    [b.slot(0), b.slot(1)],
    [
      [POTION, 5],
      [HERB, 4],
    ],
  );

  // If a second stack of POTION is stuck in another slot, loading never pulls past carry limit (10).
  b.put(0, POTION, 10);
  b.put(1, HERB, 4);
  b.open();
  b.frame(B.triangle);
  b.put(0, POTION, 2);
  b.put(1, POTION, 7);
  b.store(0, POTION, 99);
  for (let k = 1; k < 1000; k++) b.store(k, MEGA_POTION, 99);
  b.open();
  b.frame(B.confirm);
  assert.equal(b.slot(0)[1]! + b.slot(1)[1]!, 10, "total potions stay within carry limit");
});

test("copies stuck in another slot count against the carry limit in the red marking", () => {
  const b = itemBox({ refused: [POTION] });
  b.put(0, POTION, 10);
  b.open();
  b.frame(B.triangle);
  b.put(0, POTION, 2);
  b.put(1, POTION, 8);
  b.store(0, POTION, 99); // the box can't take the pouch's
  b.open();
  b.frame(0);
  assert.ok(b.drawn.includes("~C0210~C00"), "red before the load");
  b.frame(B.confirm);
  assert.deepEqual(b.pouch(), [
    [POTION, 2],
    [POTION, 8],
  ]);
  assert.ok(b.drawn.includes("~C0210~C00"));
});

test("a load says items stay when the box can't take the excess of a slot's own item", () => {
  const b = itemBox({ boxSlots: 1 });
  b.put(0, POTION, 2);
  b.open();
  b.frame(B.triangle);
  b.put(0, POTION, 10);
  b.store(0, MEGA_POTION, 99); // the box's only slot, full
  b.open();
  b.frame(0);
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [POTION, 10]);
  assert.ok(b.drawn.some((d) => d.endsWith("~C02Set 1\nSome items stay.~C00")));
});

test("more pouch slots: a load draws the set's items from slots past 24 before the box", () => {
  const b = itemBox({ slots: 32 });
  b.put(0, POTION, 5);
  b.open();
  b.frame(B.triangle); // Set 1: slot 0, five potions
  b.put(0, 0, 0);
  b.putExtra(24, POTION, 3);
  b.putExtra(25, POTION, 2);
  b.putExtra(30, HERB, 6);
  b.putExtra(32, 0x80, 0xff); // the bow's marker, in W's slot 32
  b.store(0, POTION, 20);
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [POTION, 5]);
  assert.deepEqual(b.extra(24), [0, 0]);
  assert.deepEqual(b.extra(25), [0, 0]);
  assert.equal(b.boxed(POTION), 20, "all five came from slots past 24");
  assert.equal(b.boxed(HERB), 6, "the herbs went on to the box");
  assert.deepEqual(b.extra(30), [0, 0]);
  assert.deepEqual(b.extra(32), [0x80, 0xff], "the bow's marker is left alone");
});

test("more pouch slots: an extra slot's spare goes on to the box", () => {
  const b = itemBox({ slots: 32 });
  b.put(0, POTION, 5);
  b.open();
  b.frame(B.triangle); // Set 1: slot 0, five potions
  b.put(0, 0, 0);
  b.putExtra(24, POTION, 8);
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [POTION, 5]);
  assert.deepEqual(b.extra(24), [0, 0]);
  assert.equal(b.boxed(POTION), 3, "the three the set didn't want went to the box");
});

test("more pouch slots: with 24 slots, nothing past 24 is read", () => {
  const b = itemBox({ slots: 24 });
  b.put(0, POTION, 5);
  b.putExtra(24, HERB, 4);
  b.open();
  b.frame(B.triangle);
  b.put(0, 0, 0);
  b.store(0, POTION, 5);
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [POTION, 5], "the box fills it");
  assert.deepEqual(b.extra(24), [HERB, 4], "the slot past 24 is left alone");
  assert.equal(b.boxed(HERB), 0);
});

test("without the later pouch's code, a load takes the pouch and the box as before", () => {
  const b = itemBox(); // rf_pouch_live and rf_pouch_size aren't linked
  b.put(0, POTION, 5);
  b.open();
  b.frame(B.triangle);
  b.put(0, 0, 0);
  b.store(0, POTION, 5);
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [POTION, 5]);
  assert.equal(b.boxed(POTION), 0);
});

test("more pouch slots: a full box leaves the rest of the later slots where they are", () => {
  const b = itemBox({ slots: 32, boxSlots: 1 });
  b.put(0, POTION, 5);
  b.open();
  b.frame(B.triangle); // Set 1: slot 0, five potions
  b.put(0, 0, 0);
  b.putExtra(25, POTION, 5);
  b.putExtra(30, HERB, 4);
  b.store(0, MEGA_POTION, 99); // the box's only slot, full
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [POTION, 5], "the later slots had the set's potions");
  assert.deepEqual(b.extra(25), [0, 0]);
  assert.deepEqual(b.extra(30), [HERB, 4], "nowhere to go: the herbs stay");
  assert.ok(b.drawn.some((d) => d.endsWith("~C02Set 1\nSome items stay.~C00")));
});

test("more pouch slots: registering a set takes every slot, the later ones into rf_save_more", () => {
  const b = itemBox({ slots: 32 });
  b.put(0, POTION, 5);
  b.putExtra(25, HERB, 4);
  b.putExtra(32, 0x80, 0xff); // the bow's marker, past the pouch's 32
  b.open();
  b.frame(B.triangle);
  assert.ok(b.drawn.includes("Potion") && b.drawn.includes("Herb"), "slot 25 is in the set");
  assert.equal(b.cpu.u32(MORE + 4), RF.RF_SAVE_MORE_MAGIC, "rf_init set its magic");
  assert.equal(b.cpu.u16(MORE + 8 + 1 * 2), HERB, "set 1's slot 25");
  assert.equal(b.cpu.u8(MORE + 8 + RF.RF_ITEM_SETS! * 24 * 2 + 1), 4);
  assert.equal(b.cpu.u16(MORE + 8 + 8 * 2), 0, "the marker isn't a slot");
});

test("more pouch slots: a load puts a later slot's items back in that slot", () => {
  const b = itemBox({ slots: 32 });
  b.put(0, POTION, 5);
  b.putExtra(30, HERB, 6);
  b.open();
  b.frame(B.triangle);
  b.put(0, 0, 0);
  b.putExtra(30, 0, 0);
  b.putExtra(26, MEGA_POTION, 2); // not in the set: to the box
  b.store(0, POTION, 10);
  b.store(1, HERB, 10);
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [POTION, 5]);
  assert.deepEqual(b.extra(30), [HERB, 6]);
  assert.deepEqual(b.extra(26), [0, 0]);
  assert.equal(b.boxed(MEGA_POTION), 2);
  assert.ok(b.drawn.some((d) => d.endsWith("~C03Set 1\nLoaded.~C00")));
});

test("more pouch slots: a set's slots past the pouch's are short and red", () => {
  const big = itemBox({ slots: 40 });
  big.putExtra(36, HERB, 3);
  big.open();
  big.frame(B.triangle);
  const set = big.cpu.bytes(MORE, RF.RF_SAVE_DATA_BYTES!);
  // The same save with 32 slots (a perk refunded).
  const b = itemBox({ slots: 32 });
  b.cpu.write(MORE, set);
  b.cpu.write(SAVE + RF.RF_SAVE_DATA! + 194, big.cpu.bytes(SAVE + RF.RF_SAVE_DATA! + 194, 1152));
  b.store(0, HERB, 10);
  b.open();
  b.frame();
  assert.ok(
    b.drawn.some((d) => d.includes("~C02Set 1")),
    "red: slot 36 can't be filled",
  );
  b.frame(B.confirm);
  assert.deepEqual(b.extra(36), [0, 0], "past the pouch: left alone");
  assert.equal(b.boxed(HERB), 10);
  assert.ok(b.drawn.some((d) => d.endsWith("~C02Set 1\nLoaded, 1 short.~C00")));
});

test("more pouch slots: a set of more than 24 stacks pages its items with L and R", () => {
  const b = itemBox({ slots: 48 });
  for (let k = 0; k < 24; k++) b.put(k, 100 + k, 1);
  for (let k = 24; k < 30; k++) b.putExtra(k, 100 + k, 1);
  b.open();
  b.frame(B.triangle);
  b.frame();
  assert.equal(b.icons.length, 24, "the first page");
  assert.ok(b.drawn.includes("~C05Set 1 ~C00~B041/2~B05~C00"));
  b.frame(0x0200); // R
  assert.equal(b.icons.length, 6, "the second page");
  assert.ok(b.drawn.includes("~C05Set 1 ~C00~B042/2~B05~C00"));
  b.frame(B.down);
  assert.ok(!b.drawn.some((d) => d.includes("2/2")), "another set: one page");
  b.frame(B.up);
  assert.equal(b.icons.length, 24, "back on the first page");
  b.frame(0x0100); // L: only with more than 24
  b.frame(B.down);
  b.frame(0x0100);
  assert.ok(!b.drawn.some((d) => d.includes("/2~B05")));
});

test("more pouch slots: a set the later slots can fill isn't red", () => {
  const b = itemBox({ slots: 32 });
  b.put(0, POTION, 5);
  b.open();
  b.frame(B.triangle);
  b.put(0, 0, 0);
  b.putExtra(25, POTION, 5);
  b.open();
  b.frame(0);
  assert.ok(
    b.drawn.some((d) => d.includes(">Set 1")),
    "not red: the later slot has them",
  );
  assert.ok(!b.drawn.some((d) => d.includes("~C02Set 1")), "no red amount");
  assert.ok(b.drawn.includes("5"));
  b.frame(B.confirm);
  assert.deepEqual(b.slot(0), [POTION, 5]);
});
