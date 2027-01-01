import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  FIRST_CALL_SITE,
  HOOK,
  MENU,
  MENU_ENTRIES,
  type MenuSites,
} from "../src/patches/game-hooks.js";
import { BOX_SIGNATURE } from "../src/patches/menu.js";
import { codeSegment, findUnique, maskImmediates } from "../src/patches/mips.js";
import { prepareItemSets } from "../src/patches/item-sets.js";
import { swapConfirmObjects } from "../src/patches/swap-confirm.js";
import { dyeData } from "../src/patches/dyes.js";
import {
  findChangeScreen,
  findWardrobeLook,
  wardrobeNetExterns,
  wardrobeObjects,
} from "../src/patches/wardrobe.js";
import { netExterns } from "../src/patches/village-ghosts.js";
import { BUTTON, HUD, SAVE, NET_EXTERNS_AT, SHARED_PORT, bootBlob } from "./game.js";
import { type Region, openDisc, realDisc } from "./real-discs.js";
import { RF, saved } from "./save-data.js";
import { PREVIEW, openFile, slotData, slotMore } from "./save-preview-screen.js";

const MENU_OBJECT = 0x09b0ac78;
const PRINTER = 0x08b10000;
const NAMES = 0x08b20000;
const TABLES = 0x08b30000;
const QUEUE = 0x09b40000;
const REGS = 0x09b50000;
const NET = 0x09997048;
/** The list's template: its top at +2, rows at +0xA (EU's). */
const TEMPLATE = 0x09b0afa8;
const CHARACTER = SAVE + 0x4a0;
/** The weapon tables (24- and 28-byte rows, a model first) and each model's type, a byte each. */
const MELEE = TABLES + 5 * 0x8000;
const RANGED = MELEE + 1150 * 24;
const MODEL_TYPE = TABLES + 7 * 0x8000;
/** Weapons, as a look keeps them (kind << 12 | ID): their models, and those models' types. */
const W = (kind: number, id: number) => (kind << 12) | id;
const WEAPONS: Record<number, [model: number, type: number, name: string]> = {
  [W(5, 10)]: [100, 0, "Iron Sword"],
  [W(5, 11)]: [101, 0, "Buster Sword"],
  [W(5, 12)]: [102, 3, "Iron Katana"],
  [W(6, 5)]: [300, 9, "Hunter's Bow"],
};
/** The players' records: the save's +0x30, 0x8C each. */
const RECORD = (n: number) => SAVE + 0x30 + n * 0x8c;
/** A look's parts: legs, head, chest, arms, waist; in the character and in a record. */
const SAVED_ID = [0x2e, 0x3a, 0x46, 0x52, 0x5e];
const RECORD_ID = [0x3e, 0x4a, 0x56, 0x62, 0x6e];
const PART_TABLES = ["legs", "head", "chest", "arms", "waist"] as const;
const CALLS = [
  { call: 0x0882f880, target: 0x09a7b790 },
  { call: 0x09adcef8, target: 0x09ae2ff0 },
  { call: 0x09ae3998, target: 0x09ae6458 },
  // Change Equipment's screen: □'s hint, SELECT's, and whether a piece can be worn.
  { call: 0x09ae4e10, target: 0x09ae92d8 },
  { call: 0x09ae4e20, target: 0x08819cf8 },
  { call: 0x09aed0a0, target: 0x08837ca4 },
];
const EXTERNS = {
  rf_last_played_select: PREVIEW.select,
  rf_preview_build_site: FIRST_CALL_SITE + CALLS.length,
  rf_preview_draw_site: FIRST_CALL_SITE + CALLS.length + 1,
  rf_wardrobe_players: 0x089cc438,
  rf_wardrobe_net: 0x09a0b544,
  ...Object.fromEntries(PART_TABLES.map((p, k) => [`rf_wardrobe_${p}`, TABLES + k * 0x8000])),
  ...Object.fromEntries(PART_TABLES.map((p, k) => [`rf_wardrobe_${p}_name`, 0x08851600 + k * 12])),
  rf_box_template: TEMPLATE,
  rf_wardrobe_label: CALLS[0]!.target,
  rf_wardrobe_run: CALLS[1]!.target,
  rf_wardrobe_draw: CALLS[2]!.target,
  rf_wardrobe_reload: 0x09a7d000,
  rf_wardrobe_queue: 0x09b23690,
  rf_wardrobe_melee: MELEE,
  rf_wardrobe_ranged: RANGED,
  rf_wardrobe_model_type: MODEL_TYPE,
  rf_wardrobe_melee_name: 0x08851700,
  rf_wardrobe_ranged_name: 0x0885170c,
  rf_item_sets_names: 0x09b05058,
  rf_item_sets_farm_names: 0x09b05068,
  rf_box_confirm: 0x4000,
  rf_box_back: 0x2000,
  rf_box_exit: 0x2000,
  rf_town_hud: 0x089cbbec,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_window: 0x0882fc50,
  rf_box: 0x0882f580,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_fill: 0x0882dce0,
  rf_dye_pieces: 0x08a62c5c,
  sceKernelDcacheWritebackAll: 0x08800100,
  rf_keyboard: 0x08868c04,
  rf_keyboard_object: 0x08a62c60,
  rf_keyboard_busy: 0x74,
  // Saying looks during a session: off unless a test gives NET_EXTERNS.
  ...netExterns("off"),
  rf_wardrobe_sync_on: 0,
  rf_wardrobe_units: 0,
  rf_wardrobe_lobby_draw: 0,
};
const NET_EXTERNS = {
  ...NET_EXTERNS_AT,
  rf_wardrobe_sync_on: 0x0890e3f8,
  rf_wardrobe_units: 0x09a4f0c4,
  rf_wardrobe_lobby_draw: 0x089baf48,
};
const PAD_READ = 0x08868f50;
const CTRL = 0x09a40000;
const KEYBOARD = 0x09a10000;
const KEYBOARD_DATA = KEYBOARD + 0x40;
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
const ROW = 7;

/** Armour: [part, id] → [name, male model, female model]. */
const ARMOUR: Record<string, [string, number, number]> = {
  "0,402": ["Narga Greaves X", 0x190, 0x191],
  "1,362": ["Kirin Horn X", 0x150, 0x151],
  "2,401": ["Narga Mail X", 0x180, 0x181],
  "3,340": ["Kirin Longarms X", 0x140, 0x141],
  "4,393": ["Narga Tasset X", 0x170, 0x171],
  "0,52": ["Guardian Boots", 0x34, 0], // male only
  "1,252": ["Mafumofu Hood", 0xfc, 0xdf],
  "2,32": ["Rathalos Mail", 0x20, 0x21],
  "3,20": ["Kut-Ku Guards", 0x14, 0x15],
  "4,54": ["Helper Skirt", 0, 0x36], // female only
};
const NARGA = [402, 362, 401, 340, 393];
const MIXED = [52, 252, 32, 20, 54];

/** `rows`: the menu's, 8 with Item Sets' row and the Wardrobe's; `top`: the list's, 0 for 8 rows. */
function wardrobeBox(
  o: {
    externs?: Partial<typeof EXTERNS> | Record<string, number>;
    rows?: number;
    top?: number;
    /** With Swap × and ○ linked and on. */
    swapped?: boolean;
    /** rf_init's: 2 as the game boots, before a save has loaded. */
    reason?: number;
  } = {},
) {
  const externs = { ...EXTERNS, ...o.externs };
  const g = bootBlob({
    objects: o.swapped ? [...wardrobeObjects(), ...swapConfirmObjects()] : wardrobeObjects(),
    externs: o.swapped ? { ...externs, ...SWAPPED.externs } : externs,
    data: { ...dyeData("eu"), ...(o.swapped ? SWAPPED.data : {}) },
    hooks: {
      menus: SITES,
      calls: [...CALLS, PREVIEW.build, PREVIEW.draw],
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
    },
    stubs: [PAD_READ, PREVIEW.build.target, PREVIEW.draw.target],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.setU32(EXTERNS.rf_town_hud, HUD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_wardrobe_players, SAVE);
  cpu.setU32(EXTERNS.rf_wardrobe_queue, QUEUE);
  cpu.setU32(EXTERNS.rf_wardrobe_net, NET);
  cpu.setU16(TEMPLATE + 0xa, o.rows ?? 8);
  cpu.setU16(TEMPLATE + 2, o.top ?? 0);
  let at = NAMES;
  const names = new Map<string, number>();
  for (const [key, [name, male, female]] of Object.entries(ARMOUR)) {
    const [part, id] = key.split(",").map(Number) as [number, number];
    cpu.write(at, Buffer.from(`${name}\0`, "latin1"));
    names.set(key, at);
    at += 0x20;
    const row = TABLES + part * 0x8000 + id * 40;
    cpu.setU16(row, male);
    cpu.setU16(row + 2, female);
  }
  PART_TABLES.forEach((p, part) =>
    cpu.native.set(externs[`rf_wardrobe_${p}_name` as keyof typeof externs] as number, () => {
      assert.equal(arg(0), SAVE);
      return names.get(`${part},${arg(1)}`) ?? 0;
    }),
  );
  const weaponNames = new Map<number, number>();
  for (const [w, [model, type, name]] of Object.entries(WEAPONS).map(
    ([w, v]) => [Number(w), v] as const,
  )) {
    const [kind, id] = [w >> 12, w & 0xfff];
    cpu.setU16(kind === 5 ? MELEE + id * 24 : RANGED + id * 28, model);
    cpu.setU8(MODEL_TYPE + model, type);
    cpu.write(at, Buffer.from(`${name}\0`, "latin1"));
    weaponNames.set(w, at);
    at += 0x20;
  }
  for (const [kind, getter] of [
    [5, EXTERNS.rf_wardrobe_melee_name],
    [6, EXTERNS.rf_wardrobe_ranged_name],
  ] as const)
    cpu.native.set(getter, () => weaponNames.get(W(kind, arg(1))) ?? 0);
  const reloads: number[] = [];
  cpu.native.set(EXTERNS.rf_wardrobe_reload, () => (reloads.push(arg(0)), 0));
  const sounds: number[] = [];
  cpu.native.set(EXTERNS.rf_sound, () => (sounds.push(arg(2)), 0));
  const drawn: string[] = [];
  /** Each window's and list's top, as drawn. */
  const tops: number[] = [];
  cpu.native.set(
    EXTERNS.rf_window,
    () => (drawn.push(cpu.string(arg(2))), tops.push(cpu.u16(arg(1) + 2)), 0),
  );
  cpu.native.set(EXTERNS.rf_box, () => {
    const list = arg(1);
    tops.push(cpu.u16(list + 2));
    const rows = cpu.u16(list + 0x12);
    const listNames = cpu.u32(list + 0x14);
    drawn.push(
      `${cpu.string(arg(2))}: ${Array.from({ length: rows }, (_, k) => (k === arg(3) ? ">" : "") + cpu.string(cpu.u32(listNames + k * 4))).join(", ")}`,
    );
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => {
    const format = cpu.string(arg(3));
    drawn.push(format === "%s" ? cpu.string(cpu.reg[8]! >>> 0) : format);
    return 0;
  });
  cpu.setU32(EXTERNS.rf_keyboard_object, KEYBOARD);
  cpu.setU32(KEYBOARD + 0x34, KEYBOARD_DATA);
  const ucs2 = (a: number) => {
    let s = "";
    for (let c; (c = cpu.u16(a)); a += 2) s += String.fromCharCode(c);
    return s;
  };
  const keyboards: string[] = [];
  let keyboardOut = 0;
  cpu.native.set(EXTERNS.rf_fill, () => 0);
  cpu.native.set(EXTERNS.rf_keyboard, () => {
    keyboardOut = cpu.reg[8]! >>> 0;
    keyboards.push(ucs2(arg(2)));
    cpu.setU32(KEYBOARD_DATA + 0x2c, 0);
    cpu.setU8(KEYBOARD + 0x74, 1);
    return 0;
  });
  const finishKeyboard = (text: string) => {
    for (let k = 0; k < text.length; k++) cpu.setU16(keyboardOut + k * 2, text.charCodeAt(k));
    cpu.setU16(keyboardOut + text.length * 2, 0);
    cpu.setU32(KEYBOARD_DATA + 0x2c, 2);
    cpu.setU8(KEYBOARD + 0x74, 0);
  };
  const sells: string[] = [];
  cpu.native.set(CALLS[1]!.target, () => (sells.push("run"), 0));
  cpu.native.set(CALLS[2]!.target, () => (sells.push("draw"), 0));
  cpu.native.set(CALLS[0]!.target, () => 0x08c00000);
  g.init(o.reason ?? 0);
  cpu.setU8(SAVE + 0x28, 1); // the local hunter is player 1

  /** The armour worn, in the save's character (0: nothing on that part), and the sex. */
  const wear = (ids: readonly number[], sex = 1) => {
    cpu.setU8(CHARACTER + 0x13, sex);
    ids.forEach((id, p) => {
      cpu.setU8(CHARACTER + SAVED_ID[p]! - 2, id ? 1 : 0);
      cpu.setU16(CHARACTER + SAVED_ID[p]!, id);
    });
  };
  /** The weapon held, in the save's character's weapon slot (0: none). */
  const hold = (w: number) => {
    cpu.setU8(CHARACTER + 0x20, w ? 1 : 0);
    cpu.setU8(CHARACTER + 0x21, w >> 12);
    cpu.setU16(CHARACTER + 0x22, w & 0xfff);
  };
  const look = (k: number) =>
    Array.from({ length: 5 }, (_, p) => cpu.u16(saved("wardrobe_looks") + (k * 5 + p) * 2));
  const weapon = (k: number) => cpu.u16(saved("wardrobe_weapons") + k * 2);
  const setWeapon = (k: number, w: number) => cpu.setU16(saved("wardrobe_weapons") + k * 2, w);
  const setLook = (k: number, ids: readonly number[]) =>
    ids.forEach((id, p) => cpu.setU16(saved("wardrobe_looks") + (k * 5 + p) * 2, id));
  return {
    cpu,
    g,
    reloads,
    sounds,
    drawn,
    sells,
    keyboards,
    finishKeyboard,
    wear,
    hold,
    look,
    setLook,
    weapon,
    setWeapon,
    worn: () => cpu.u8(saved("wardrobe_worn")),
    name: (k: number) => cpu.string(saved("wardrobe_names") + k * 40),
    open: (row = ROW) => {
      cpu.setU8(MENU_OBJECT + 0x36, row);
      cpu.setU8(MENU_OBJECT + 0x38, 1);
      cpu.setU8(MENU_OBJECT + 0x39, 0);
    },
    tops,
    frame: (buttons = 0) => {
      drawn.length = 0;
      tops.length = 0;
      const result = cpu.call(hooks.calls[1]!, [MENU_OBJECT, buttons]);
      cpu.call(hooks.calls[2]!, [MENU_OBJECT]);
      return result >>> 0;
    },
    label: (list: number, row: number) => {
      cpu.reg[18] = row;
      return cpu.call(hooks.calls[0]!, [0x09b22d70, 0x12b, list, 0]) >>> 0;
    },
    /** The character select screen building its hunters, or moving them. */
    selectScreen: (k: 0 | 1) => void cpu.call(hooks.calls[CALLS.length + k]!, []),
    /** A frame of the pad hook. */
    pad: () => cpu.call(hooks.stubs[0]!, [CTRL]),
    /** rf_hook`n` with these registers ($a0, $a1, ...); the $a0 it leaves. */
    hook: (n: number, a0: number, a1 = 0) => {
      cpu.setU32(REGS, a0);
      cpu.setU32(REGS + 4, a1);
      cpu.setU32(REGS + 20, 0);
      g.hook(n, REGS);
      return cpu.u32(REGS);
    },
    /** rf_hook`n` with $a0-$a2; the $a0-$a2 it leaves. */
    hookRegs: (n: number, a: readonly number[]) => {
      [0, 1, 2].forEach((k) => cpu.setU32(REGS + k * 4, a[k] ?? 0));
      cpu.setU32(REGS + 20, 0);
      g.hook(n, REGS);
      return [0, 1, 2].map((k) => cpu.u32(REGS + k * 4));
    },
  };
}

test("the box menu's new row is named Wardrobe, at its own row of the house's and the farm's lists", () => {
  const b = wardrobeBox();
  for (const list of [EXTERNS.rf_item_sets_names, EXTERNS.rf_item_sets_farm_names]) {
    assert.equal(b.cpu.string(b.label(list, ROW)), "Wardrobe");
    assert.equal(b.label(list, ROW - 1), 0x08c00000, "Item Sets' row isn't the Wardrobe's");
  }
  assert.equal(b.label(0x09b05100, ROW), 0x08c00000, "another list's row");
});

test("without Item Sets the Wardrobe takes the seventh row", () => {
  const b = wardrobeBox({ rows: 7, top: 8 });
  assert.equal(b.cpu.string(b.label(EXTERNS.rf_item_sets_names, 6)), "Wardrobe");
  b.open(6);
  b.frame();
  assert.deepEqual(b.sells, [], "the Wardrobe's run and draw, not Sell's");
});

test("Sell Item's run and draw (and another row's) stay the game's", () => {
  const b = wardrobeBox();
  for (const row of [5, 6]) {
    b.open(row);
    b.frame(B.confirm);
  }
  assert.deepEqual(b.sells, ["run", "draw", "run", "draw"]);
  b.open();
  b.frame();
  assert.equal(b.sells.length, 4, "the Wardrobe's row isn't Sell's");
});

test("register the armour worn, then wear the look and take it off: the hunter is rebuilt each time", () => {
  const b = wardrobeBox();
  b.wear(NARGA);
  b.open();
  b.frame();
  assert.ok(b.drawn.some((d) => d.startsWith("~C05Wardrobe 1/4~C00: >Look 1, Look 2")));
  b.frame(B.triangle);
  assert.deepEqual(b.look(0), NARGA);
  assert.ok(b.drawn.some((d) => d.includes("Registered.")));
  assert.deepEqual(
    b.drawn.filter((d) => /^(Head|Chest|Arms|Waist|Legs|Narga|Kirin)/.test(d)),
    [
      "Head",
      "Kirin Horn X",
      "Chest",
      "Narga Mail X",
      "Arms",
      "Kirin Longarms X",
      "Waist",
      "Narga Tasset X",
      "Legs",
      "Narga Greaves X",
    ],
    "the pieces window names the look's pieces, from the head down",
  );
  assert.deepEqual(b.reloads, [], "registering a look not worn doesn't rebuild");

  b.frame(B.confirm);
  assert.equal(b.worn(), 1);
  assert.deepEqual(b.reloads, [QUEUE]);
  assert.ok(b.drawn.some((d) => d.includes("Worn.")));
  assert.ok(b.drawn.includes("~C03Worn~C00"), "the list marks the look worn");
  b.frame(B.confirm);
  assert.equal(b.worn(), 0);
  assert.deepEqual(b.reloads, [QUEUE, QUEUE]);
  assert.ok(b.drawn.some((d) => d.includes("Taken off.")));
  assert.equal(b.frame(B.back), EXTERNS.rf_box_exit, "back leaves the row");
});

test("the rebuild waits for a free request in the queue", () => {
  const b = wardrobeBox();
  b.setLook(0, NARGA);
  for (let k = 0; k < 8; k++) b.cpu.setU32(QUEUE + k * 0x84, 1);
  b.open();
  b.frame(B.confirm);
  assert.equal(b.worn(), 1);
  assert.deepEqual(b.reloads, []);
  b.frame();
  assert.deepEqual(b.reloads, []);
  b.cpu.setU32(QUEUE + 3 * 0x84, 0);
  b.frame();
  assert.deepEqual(b.reloads, [QUEUE]);
  b.frame();
  assert.equal(b.reloads.length, 1, "once");
});

test("with no armour worn, registering is refused; an empty look's confirm asks to register", () => {
  const b = wardrobeBox();
  b.wear([0, 0, 0, 0, 0]);
  b.open();
  b.frame(B.triangle);
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [0, 0, 0, 0, 0]);
  assert.ok(b.drawn.some((d) => d.includes("Nothing is worn.")));
  assert.equal(b.sounds.filter((s) => s === 0x15).length, 2);
  b.wear([0, 252, 0, 0, 0]);
  b.frame(B.confirm);
  assert.ok(b.drawn.some((d) => d.startsWith("Register what you")));
  b.frame(B.back);
  assert.deepEqual(b.look(0), [0, 0, 0, 0, 0], "back cancels");
  b.frame(B.confirm);
  assert.ok(b.drawn.includes(" Yes    ~C02[No]~C00"));
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [0, 0, 0, 0, 0], "on No: pressed twice, nothing is registered");
  b.frame(B.confirm);
  b.frame(B.left);
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [0, 252, 0, 0, 0], "a part with nothing on stays the real piece");
});

test("registering over a look and deleting one ask first; changing the look worn rebuilds", () => {
  const b = wardrobeBox();
  b.setLook(0, MIXED);
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  b.wear(NARGA);
  b.open();
  b.frame(B.triangle);
  assert.ok(b.drawn.some((d) => d.startsWith("Replace this look")));
  assert.deepEqual(b.look(0), MIXED);
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), NARGA);
  assert.deepEqual(b.reloads, [QUEUE], "the look worn changed");
  b.frame(B.square);
  assert.ok(b.drawn.some((d) => d.startsWith("Delete this look?")));
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [0, 0, 0, 0, 0]);
  assert.equal(b.worn(), 0, "deleting the look worn takes it off");
  assert.deepEqual(b.reloads, [QUEUE, QUEUE]);
  b.frame(B.square);
  assert.equal(b.sounds.at(-1), 0x15, "nothing to delete");
});

test("up and down move through a page's 8 looks, wrapping", () => {
  const b = wardrobeBox();
  b.open();
  b.frame(B.up);
  assert.ok(b.drawn.some((d) => d.endsWith(">Look 8")));
  b.frame(B.down);
  b.frame(B.down);
  assert.ok(b.drawn.some((d) => d.includes(">Look 2")));
});

test("left and right turn the 4 pages, wrapping, on the same row; up and down stay on the page", () => {
  const b = wardrobeBox();
  const list = (s: string) =>
    assert.ok(
      b.drawn.some((d) => d.startsWith("~C05Wardrobe ") && d.includes(s)),
      `${s}: ${b.drawn[0]}`,
    );
  b.open();
  b.frame(B.down);
  b.frame(BUTTON.right);
  list("2/4~C00: Look 9, >Look 10, Look 11");
  b.frame(BUTTON.left);
  list("1/4~C00: Look 1, >Look 2");
  b.frame(BUTTON.left);
  list("4/4~C00: Look 25, >Look 26");
  b.frame(B.up);
  b.frame(B.up);
  list(">Look 32");
  b.frame(B.down);
  list("4/4~C00: >Look 25");
  b.frame(BUTTON.right);
  list("1/4~C00: >Look 1,");
});

test("looks 9 and 32 are kept in rf_save_more: registered, named, worn and deleted like the first 8", () => {
  const MORE = SAVE + RF.RF_SAVE_DATA! - 2 * RF.RF_SAVE_DATA_BYTES!;
  for (const k of [8, 31]) {
    const b = wardrobeBox();
    const at = k - 8;
    const look = () =>
      Array.from({ length: 5 }, (_, p) => b.cpu.u16(MORE + 1352 + (at * 5 + p) * 2));
    const weapon = () => b.cpu.u16(MORE + 1592 + at * 2);
    const name = () => b.cpu.string(MORE + 1640 + at * 40);
    for (let n = 0; n < 8; n++) b.setLook(n, MIXED);
    const first = b.cpu.bytes(saved("wardrobe_looks"), 80);
    b.wear(NARGA);
    b.hold(W(5, 10));
    b.open();
    if (k === 8) b.frame(BUTTON.right);
    else (b.frame(BUTTON.left), b.frame(B.up));
    b.frame(B.triangle);
    assert.deepEqual(look(), NARGA);
    assert.equal(weapon(), W(5, 10));
    b.frame(B.select);
    assert.deepEqual(b.keyboards, [`Name Look ${k + 1}`]);
    b.finishKeyboard("Narga");
    b.frame();
    assert.equal(name(), "Narga");
    b.frame(B.confirm);
    assert.equal(b.worn(), k + 1);
    assert.equal(b.drawn.filter((d) => d === "~C03Worn~C00").length, 1);
    // The getters draw the hunter in it over other armour.
    b.wear(MIXED);
    const shadow = b.hook(15, SAVE);
    assert.notEqual(shadow, SAVE);
    assert.equal(b.cpu.u16(shadow + 0x4a0 + SAVED_ID[1]!), NARGA[1]);
    b.frame(B.square);
    b.frame(B.confirm);
    assert.deepEqual([look(), weapon(), name(), b.worn()], [[0, 0, 0, 0, 0], 0, "", 0]);
    assert.deepEqual(b.cpu.bytes(saved("wardrobe_looks"), 80), first, "the first 8 are untouched");
  }
});

test("SELECT names a look with the game's keyboard; deleting clears the name", () => {
  const b = wardrobeBox();
  b.wear(NARGA);
  b.open();
  b.frame(B.triangle);
  b.frame(B.select);
  assert.deepEqual(b.keyboards, ["Name Look 1"]);
  b.frame();
  assert.equal(b.name(0), "");
  b.finishKeyboard("~Narga");
  b.frame();
  assert.equal(b.name(0), "Narga", "without what the game would read as its own");
  assert.ok(b.drawn.some((d) => d.startsWith("~C05Wardrobe 1/4~C00: >Narga")));
  b.frame(B.square);
  b.frame(B.confirm);
  assert.equal(b.name(0), "");
});

test("a 20-letter name shows whole in the list, and cut beside Worn and Empty", () => {
  const b = wardrobeBox();
  const names = ["Tigrex Speed Kit No1", "Narga Travel Clothes", "Dragon Hunting Set A"];
  names.forEach((name, k) => {
    if (k < 2) b.setLook(k, NARGA);
    b.cpu.write(saved("wardrobe_names") + k * 40, Buffer.from(`${name}\0`));
  });
  b.cpu.setU8(saved("wardrobe_worn"), 2);
  b.open();
  b.frame();
  assert.ok(
    b.drawn.some((d) =>
      d.includes(": >Tigrex Speed Kit No1, Narga Travel .., Dragon Hunti.., Look 4"),
    ),
  );
});

test("a piece the hunter's sex can't wear is grey in the pieces window", () => {
  const b = wardrobeBox();
  b.setLook(0, MIXED);
  b.wear(NARGA, 1);
  b.open();
  b.frame();
  assert.ok(b.drawn.includes("~C10Guardian Boots~C00"), "male only");
  assert.ok(b.drawn.includes("Helper Skirt"));
  b.wear(NARGA, 0);
  b.frame();
  assert.ok(b.drawn.includes("Guardian Boots"));
  assert.ok(b.drawn.includes("~C10Helper Skirt~C00"), "female only");
});

test("with Swap × and ○ on, × leaves the list with the exit bit the menu's traded test wants", () => {
  const b = wardrobeBox({ swapped: true });
  b.open();
  assert.equal(b.frame(B.confirm), BUTTON.cross, "× goes back, returning the traded exit bit");
});

test("on a disc whose confirm is ○, the help's icons swap", () => {
  const b = wardrobeBox({ externs: { rf_box_confirm: 0x2000, rf_box_back: 0x4000 } });
  b.open();
  b.frame();
  assert.ok(b.drawn.includes("~B00 Wear  ~B02 Register") && b.drawn.includes("~B05 Dyes"));
});

test("the save's getters see the look worn, in a shadow of the character; a piece that doesn't fit stays", () => {
  const b = wardrobeBox();
  b.wear(NARGA, 1);
  assert.equal(b.hook(15, SAVE), SAVE, "no look worn");
  b.setLook(2, MIXED);
  b.cpu.setU8(saved("wardrobe_worn"), 3);
  const shadow = b.hook(15, SAVE);
  assert.notEqual(shadow, SAVE);
  const ids = SAVED_ID.map((o) => b.cpu.u16(shadow + 0x4a0 + o));
  assert.deepEqual(ids, [402, 252, 32, 20, 54], "Guardian Boots is male only: the real legs");
  assert.equal(b.cpu.u8(shadow + 0x4a0 + 0x13), 1, "the rest is the character's");
  assert.deepEqual(
    SAVED_ID.map((o) => b.cpu.u16(CHARACTER + o)),
    NARGA,
    "the save keeps the real armour",
  );
  assert.equal(b.hook(15, 0x09a00000), 0x09a00000, "another struct");
  b.cpu.setU8(saved("wardrobe_worn"), 33);
  assert.equal(b.hook(15, SAVE), SAVE, "a worn byte past the looks");
});

test("the players' getters see the look on the local hunter's record only", () => {
  const b = wardrobeBox();
  for (const n of [0, 1]) {
    b.cpu.setU8(RECORD(n) + 0x10, 0); // male
    RECORD_ID.forEach((o, p) => b.cpu.setU16(RECORD(n) + o, NARGA[p]!));
  }
  b.setLook(0, MIXED);
  assert.equal(b.hook(14, SAVE, 1), SAVE, "no look worn");
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  assert.equal(b.hook(14, SAVE, 0), SAVE, "another hunter's record");
  const shadow = b.hook(14, SAVE, 1);
  assert.notEqual(shadow, SAVE);
  const record = shadow + 0x30 + 0x8c;
  assert.deepEqual(
    RECORD_ID.map((o) => b.cpu.u16(record + o)),
    [52, 252, 32, 20, 393],
    "Helper Skirt is female only: the real waist",
  );
  assert.equal(b.hook(14, 0x09a00000, 1), 0x09a00000, "another table");
});

for (const [when, reason] of [
  ["before any save has loaded", 2],
  ["back at the title after one", 0],
] as const)
  test(`the character select screen: each slot's look and dyes from its own save, ${when}`, () => {
    const b = wardrobeBox({ reason });
    const { cpu } = b;
    const MORE = { looks: 1352, weapons: 1592, dyes: 2680, weaponDyes: 2841 };
    for (const n of [0, 1, 2]) {
      cpu.setU8(RECORD(n) + 0x10, 0); // male
      RECORD_ID.forEach((o, p) => cpu.setU16(RECORD(n) + o, NARGA[p]!));
      cpu.setU8(RECORD(n) + 0x30, 1);
      cpu.setU8(RECORD(n) + 0x31, 5);
      cpu.setU16(RECORD(n) + 0x32, 10);
    }
    openFile(cpu, [0, 1]);
    // Slot 1: the first look; slot 2: the tenth, kept apart, with a weapon and a dyed chest.
    cpu.setU8(slotData(0, "wardrobe_worn"), 1);
    cpu.setU16(slotData(0, "wardrobe_looks") + 2, 252);
    cpu.setU8(slotData(1, "wardrobe_worn"), 10);
    cpu.setU16(slotMore(1, MORE.looks + (1 * 5 + 2) * 2), 32);
    cpu.setU16(slotMore(1, MORE.weapons + 1 * 2), W(5, 11));
    cpu.setU8(slotMore(1, MORE.dyes + 9 * 5 + 2), 0x36);
    cpu.setU8(slotMore(1, MORE.weaponDyes + 9), 0x70);
    // The save loaded before wears another, as the local hunter, player 1.
    if (!reason) {
      b.setLook(0, MIXED);
      cpu.setU8(saved("wardrobe_worn"), 1);
    }
    const drawn = (n: number) => {
      const a0 = b.hook(14, SAVE, n);
      const at = a0 + 0x30 + n * 0x8c;
      return a0 === SAVE ? null : [...RECORD_ID.map((o) => cpu.u16(at + o)), cpu.u16(at + 0x32)];
    };
    const PIECE = 0x09b60000;
    const dyed = (n: number, p: number) =>
      cpu.call(b.g.symbol("rf_wardrobe_dyed"), [n, p, PIECE]) &&
      [0, 1, 2, 3].map((k) => cpu.u32(PIECE + k * 4));
    const before = [0, 1, 2].map(drawn);
    assert.deepEqual(before[0], null);
    for (const k of [0, 1] as const) {
      b.selectScreen(k);
      assert.deepEqual(drawn(0), [402, 252, 401, 340, 393, 10]);
      assert.deepEqual(drawn(1), [402, 362, 32, 340, 393, 11]);
      assert.equal(drawn(2), null, "a slot Whetstone never saved");
      assert.equal(dyed(0, 2), 0);
      assert.deepEqual(dyed(1, 2), [0x36, 0, 0x20, 0x20], "the look's chest, by its model");
      assert.deepEqual(dyed(1, 5), [0x70, 0, 101, 101], "and its weapon");
      assert.equal(dyed(1, 1), 0);
      for (let f = 0; f < 8; f++) b.pad();
      assert.deepEqual([0, 1, 2].map(drawn), before, "gone some frames after its last call");
    }
    // A look past the first 8 whose save hasn't the part that keeps them.
    cpu.setU32(slotMore(1, 4), 0);
    b.selectScreen(0);
    assert.equal(drawn(1), null);
    assert.equal(dyed(1, 2), 0);
    cpu.setU8(slotData(1, "wardrobe_worn"), 33);
    assert.equal(drawn(1), null, "no such look");
  });

/* --- The look's weapon. --- */

const IRON_SWORD = W(5, 10);
const BUSTER_SWORD = W(5, 11);
const IRON_KATANA = W(5, 12);
const BOW = W(6, 5);

/** A record's or slot's weapon: present, kind, ID. */
const weaponAt = (cpu: ReturnType<typeof wardrobeBox>["cpu"], slot: number) =>
  cpu.u8(slot) ? W(cpu.u8(slot + 1), cpu.u16(slot + 2)) : 0;

test("registering keeps the weapon held with the armour, and deleting clears it", () => {
  const b = wardrobeBox();
  b.wear(NARGA);
  b.hold(BUSTER_SWORD);
  b.open();
  b.frame(B.triangle);
  assert.equal(b.weapon(0), BUSTER_SWORD);
  assert.deepEqual(b.look(0), NARGA);
  b.frame(B.square);
  b.frame(B.confirm);
  assert.equal(b.weapon(0), 0, "deleted");
});

test("a weapon alone is a look; with nothing on and no weapon, registering is refused", () => {
  const b = wardrobeBox();
  b.wear([0, 0, 0, 0, 0]);
  b.hold(BOW);
  b.open();
  b.frame(B.triangle);
  assert.equal(b.weapon(0), BOW);
  b.frame(B.down);
  b.hold(0);
  b.frame(B.triangle);
  assert.equal(b.weapon(1), 0);
  assert.ok(b.drawn.some((d) => d.includes("Nothing is worn.")));
  b.frame(B.up);
  b.frame(B.confirm);
  assert.equal(b.worn(), 1, "the weapon-only look is worn, not empty");
});

test("the pieces window names the look's weapon first, grey over a weapon of another type", () => {
  const b = wardrobeBox();
  b.setLook(0, NARGA);
  b.setWeapon(0, BUSTER_SWORD);
  b.hold(IRON_SWORD);
  b.open();
  b.frame();
  const at = b.drawn.indexOf("Weapon");
  assert.ok(at >= 0);
  assert.equal(b.drawn[at + 1], "Buster Sword", "a great sword over a great sword");
  assert.equal(b.drawn[at + 2], "Head", "then the parts");
  b.hold(IRON_KATANA);
  b.frame();
  assert.ok(b.drawn.includes("~C10Buster Sword~C00"), "over a long sword");
  b.hold(0);
  b.frame();
  assert.ok(b.drawn.includes("~C10Buster Sword~C00"), "over no weapon");
  b.setWeapon(0, W(5, 1200));
  b.frame();
  assert.ok(b.drawn.includes("~C10?~C00"), "an ID past the table");
  b.setWeapon(0, 0);
  b.frame();
  assert.equal(b.drawn[b.drawn.indexOf("Weapon") + 1], "~C10-~C00", "none");
});

test("the players' weapon getter sees the look's weapon over one of the same type only", () => {
  const b = wardrobeBox();
  const set = (w: number) => {
    b.cpu.setU8(RECORD(1) + 0x30, w ? 1 : 0);
    b.cpu.setU8(RECORD(1) + 0x31, w >> 12);
    b.cpu.setU16(RECORD(1) + 0x32, w & 0xfff);
  };
  const drawn = () => {
    const a0 = b.hook(14, SAVE, 1);
    return a0 === SAVE ? null : weaponAt(b.cpu, a0 + 0x30 + 0x8c + 0x30);
  };
  set(IRON_SWORD);
  b.setLook(0, [0, 0, 0, 0, 0]);
  b.setWeapon(0, BUSTER_SWORD);
  assert.equal(drawn(), null, "no look worn");
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  assert.equal(drawn(), BUSTER_SWORD);
  assert.equal(weaponAt(b.cpu, RECORD(1) + 0x30), IRON_SWORD, "the record keeps the real one");
  set(IRON_KATANA);
  assert.equal(drawn(), IRON_KATANA, "another type: the real one");
  set(BOW);
  assert.equal(drawn(), BOW, "another class");
  set(0);
  assert.equal(drawn(), 0, "no weapon held");
  set(IRON_SWORD);
  b.setWeapon(0, 0);
  assert.equal(drawn(), IRON_SWORD, "a look without a weapon");
  b.setWeapon(0, W(7, 10));
  assert.equal(drawn(), IRON_SWORD, "a kind that isn't a weapon's");
});

test("the town's rebuild asks the slot getter with the character's weapon: it gets a shadow slot", () => {
  const b = wardrobeBox();
  const slot = CHARACTER + 0x20;
  b.hold(IRON_SWORD);
  b.setWeapon(0, BUSTER_SWORD);
  assert.equal(b.hookRegs(15, [SAVE, slot])[1], slot, "no look worn");
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  const shadow = b.hookRegs(15, [SAVE, slot])[1]!;
  assert.notEqual(shadow, slot);
  assert.equal(weaponAt(b.cpu, shadow), BUSTER_SWORD);
  assert.equal(weaponAt(b.cpu, slot), IRON_SWORD, "the save keeps the real one");
  assert.equal(b.hookRegs(15, [SAVE, slot + 12])[1], slot + 12, "another slot (the box's)");
  assert.equal(b.hookRegs(15, [0x09a00000, slot])[1], slot, "another struct");
  b.hold(IRON_KATANA);
  assert.equal(b.hookRegs(15, [SAVE, slot])[1], slot, "another type");
  b.hold(0);
  assert.equal(b.hookRegs(15, [SAVE, slot])[1], slot, "no weapon held");
});

test("the village's ghosts are sent the equipment dressed in the look worn", () => {
  const b = wardrobeBox();
  const dress = (sex: number, gear: number[]) => {
    const at = 0x09a10000;
    gear.forEach((v, k) => b.cpu.setU8(at + k, v));
    b.cpu.call(b.g.symbol("rf_wardrobe_dress"), [at, sex]);
    return Array.from({ length: gear.length }, (_, k) => b.cpu.u8(at + k));
  };
  /** 72 bytes: the weapon, then legs, head, chest, arms, waist, each present, kind, id (u16). */
  const gearOf = (ids: number[], kinds = [3, 4, 0, 1, 2]) => {
    const g = new Array(72).fill(0);
    g[0] = 1;
    ids.forEach((id, p) => {
      if (!id) return;
      g[12 * (p + 1)] = 1;
      g[12 * (p + 1) + 1] = kinds[p]!;
      g[12 * (p + 1) + 2] = id & 0xff;
      g[12 * (p + 1) + 3] = id >> 8;
    });
    return g;
  };
  const real = gearOf(NARGA);
  assert.deepEqual(dress(0, real), real, "no look worn");
  b.setLook(0, MIXED);
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  assert.deepEqual(
    dress(0, real),
    gearOf([52, 252, 32, 20, 393]),
    "Helper Skirt is female only: the real waist stays",
  );
  assert.deepEqual(
    dress(1, gearOf([0, 0, 0, 0, 0])),
    gearOf([0, 252, 32, 20, 54]),
    "empty slots get the pieces' kinds; Guardian Boots is male only",
  );
  const armed = (w: number) => {
    const g = gearOf(NARGA);
    g[1] = w >> 12;
    g[2] = w & 0xff;
    g[3] = (w & 0xfff) >> 8;
    return g;
  };
  b.setWeapon(0, BUSTER_SWORD);
  assert.deepEqual(dress(1, armed(IRON_SWORD)).slice(0, 4), armed(BUSTER_SWORD).slice(0, 4));
  assert.deepEqual(
    dress(1, armed(IRON_KATANA)).slice(0, 4),
    armed(IRON_KATANA).slice(0, 4),
    "another type",
  );
});

/** A look in a record's 6 spare bytes: 9 bits a part from the legs, bit 47 set. */
const spares = (look: readonly number[]) => {
  let v = 1n << 47n;
  look.forEach((id, p) => (v |= BigInt(id) << BigInt(p * 9)));
  const b = Array.from({ length: 6 }, (_, k) => Number((v >> BigInt(k * 8)) & 0xffn));
  return [b.slice(0, 3), b.slice(3)];
};
const SPARES = (record: number) => [record + 0x29, record + 0x89];

test("the town stamps the look worn into record 0's spare bytes, the ones the game sends", () => {
  const b = wardrobeBox();
  b.cpu.setU8(SAVE + 0x28, 0);
  b.wear(NARGA, 1);
  b.setLook(0, MIXED);
  const read = () => SPARES(RECORD(0)).map((a) => [0, 1, 2].map((k) => b.cpu.u8(a + k)));
  b.hook(15, SAVE);
  assert.deepEqual(
    read(),
    [
      [0, 0, 0],
      [0, 0, 0],
    ],
    "no look worn",
  );
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  b.hook(15, SAVE);
  assert.deepEqual(read(), spares([0, 252, 32, 20, 54]), "Guardian Boots don't fit: the real legs");
  b.cpu.setU8(SAVE + 0x28, 1);
  b.cpu.setU8(saved("wardrobe_worn"), 0);
  b.hook(15, SAVE);
  assert.deepEqual(read(), spares([0, 252, 32, 20, 54]), "record 0 isn't the local hunter's");
});

test("another hunter wears the look their record was sent with, found in the net manager's lists by hunter ID", () => {
  const b = wardrobeBox();
  const them = RECORD(2);
  b.cpu.setU8(them + 0x10, 1); // female
  RECORD_ID.forEach((o, p) => b.cpu.setU16(them + o, NARGA[p]!));
  const id = [1, 2, 3, 4, 5, 6, 7, 8];
  id.forEach((v, k) => b.cpu.setU8(them + 0x81 + k, v));
  const shown = (a0: number) => RECORD_ID.map((o) => b.cpu.u16(a0 + 0x30 + 2 * 0x8c + o));
  assert.equal(b.hook(14, SAVE, 2), SAVE, "nothing sent");

  // The hall's second list, member 1: MAC, then the record as sent from +0x10, at +0x20.
  const member = NET + 0x89c + 0xc8;
  b.cpu.setU8(member + 5, 0x42);
  id.forEach((v, k) => b.cpu.setU8(member + 0x10 + 0x81 + k, v));
  const [low, high] = spares([0, 252, 32, 20, 54]);
  low!.forEach((v, k) => b.cpu.setU8(member + 0x10 + 0x29 + k, v));
  high!.forEach((v, k) => b.cpu.setU8(member + 0x10 + 0x89 + k, v));
  assert.deepEqual(shown(b.hook(14, SAVE, 2)), [402, 252, 32, 20, 54]);

  b.cpu.setU8(member + 0x10 + 0x81, 9);
  assert.equal(b.hook(14, SAVE, 2), SAVE, "another hunter's ID");
  const [qLow, qHigh] = spares([0, 0, 32, 0, 0]);
  qLow!.forEach((v, k) => b.cpu.setU8(them + 0x29 + k, v));
  qHigh!.forEach((v, k) => b.cpu.setU8(them + 0x89 + k, v));
  assert.equal(
    b.hook(14, SAVE, 2),
    SAVE,
    "a record's own spare bytes aren't read: an earlier hunter's",
  );
  b.cpu.setU8(member + 0x10 + 0x81, 1);
  assert.deepEqual(shown(b.hook(14, SAVE, 2)), [402, 252, 32, 20, 54], "the member again");
  b.cpu.setU8(member + 5, 0);
  assert.equal(b.hook(14, SAVE, 2), SAVE, "an empty member slot");
});

test("an armour ID past its part's table is never drawn, sent or named", () => {
  const b = wardrobeBox();
  const them = RECORD(2);
  RECORD_ID.forEach((o, p) => b.cpu.setU16(them + o, NARGA[p]!));
  const id = [1, 2, 3, 4, 5, 6, 7, 8];
  id.forEach((v, k) => b.cpu.setU8(them + 0x81 + k, v));
  const member = NET + 0x57c;
  b.cpu.setU8(member + 5, 0x42);
  id.forEach((v, k) => b.cpu.setU8(member + 0x10 + 0x81 + k, v));
  // The head 436, one past the head table's last row; the chest 419, its last.
  const [low, high] = spares([0, 436, 419, 0, 0]);
  low!.forEach((v, k) => b.cpu.setU8(member + 0x10 + 0x29 + k, v));
  high!.forEach((v, k) => b.cpu.setU8(member + 0x10 + 0x89 + k, v));
  b.cpu.setU16(TABLES + 2 * 0x8000 + 419 * 40, 0x1a3); // the chest has a model
  b.cpu.setU16(TABLES + 1 * 0x8000 + 436 * 40, 0x1b4); // past the table: not looked at
  const a0 = b.hook(14, SAVE, 2);
  assert.deepEqual(
    RECORD_ID.map((o) => b.cpu.u16(a0 + 0x30 + 2 * 0x8c + o)),
    [402, 362, 419, 340, 393],
    "the real head",
  );

  b.wear(NARGA);
  b.setLook(0, [0, 436, 0, 0, 0]);
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  b.cpu.setU8(SAVE + 0x28, 0);
  const character = b.hook(15, SAVE) + 0x4a0;
  assert.equal(b.cpu.u16(character + SAVED_ID[1]!), 362, "the save's getters: the real head");
  assert.deepEqual(
    SPARES(RECORD(0)).map((a) => [0, 1, 2].map((k) => b.cpu.u8(a + k))),
    spares([0, 0, 0, 0, 0]),
    "nothing sent but the mark",
  );
  b.open();
  b.frame();
  assert.ok(b.drawn.includes("~C10?~C00"), "the pieces window names no such piece");
});

test("the windows line up with the menu's list, which moves up with each new row", () => {
  for (const top of [8, 0]) {
    const b = wardrobeBox({ rows: top ? 7 : 8, top });
    b.open(top ? 6 : 7);
    b.frame();
    const help = top + 16 * 9 + 0x10 + 4;
    assert.deepEqual(b.tops, [top, top, help], `list, pieces, help at ${top}`);
  }
});

test("backing out while the queue is full waits for the rebuild before the row closes", () => {
  const b = wardrobeBox();
  b.setLook(0, NARGA);
  for (let k = 0; k < 8; k++) b.cpu.setU32(QUEUE + k * 0x84, 1);
  b.open();
  b.frame(B.confirm);
  assert.equal(b.frame(B.back), 0, "still open");
  assert.equal(b.frame(B.confirm), 0, "buttons wait too");
  assert.equal(b.worn(), 1);
  b.cpu.setU32(QUEUE + 5 * 0x84, 0);
  assert.equal(b.frame(), EXTERNS.rf_box_exit, "closes once queued");
  assert.deepEqual(b.reloads, [QUEUE]);
  b.open();
  assert.equal(b.frame(), 0, "opening it again starts afresh");
});

test("a 39-letter name fits the pieces window's title with the Worn mark", () => {
  const b = wardrobeBox();
  b.setLook(0, NARGA);
  const name = "N".repeat(39);
  b.cpu.write(saved("wardrobe_names"), Buffer.from(`${name}\0`, "latin1"));
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  b.open();
  b.frame();
  assert.ok(b.drawn.includes(`~C05${name} ~C03(Worn)~C00`));
});

const FOUND: Partial<Record<Region, Record<string, number>>> = {
  EU: {
    rf_wardrobe_head_name: 0x08851598,
    rf_wardrobe_chest_name: 0x088515c4,
    rf_wardrobe_arms_name: 0x088515f0,
    rf_wardrobe_waist_name: 0x0885161c,
    rf_wardrobe_legs_name: 0x08851648,
    rf_wardrobe_legs: 0x08973834,
    rf_wardrobe_head: 0x08963254,
    rf_wardrobe_chest: 0x08967674,
    rf_wardrobe_arms: 0x0896b814,
    rf_wardrobe_waist: 0x0896f84c,
    rf_wardrobe_melee: 0x08959fcc,
    rf_wardrobe_ranged: 0x08960b9c,
    rf_wardrobe_model_type: 0x08978488,
    rf_dye_pieces: 0x08a62c5c,
  },
};
const HOOKED: Partial<Record<Region, number[]>> = {
  // The armour's six, then the hunter's weapon's model by record and by slot. The getter by kind and
  // ID (EU 0x08851ec8) stays the game's: the smithy's and shop's previews load through it.
  EU: [
    0x0885187c, 0x08851c3c, 0x08851dbc, 0x08851a68, 0x08851cc8, 0x08851e54, 0x08851f20, 0x08851f94,
  ],
  JP: [
    0x088517a8, 0x08851b68, 0x08851ce8, 0x08851994, 0x08851bf4, 0x08851d80, 0x08851e4c, 0x08851ec0,
  ],
};
for (const name of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(name);
  test(`${name}: the Wardrobe's getters and names are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findWardrobeLook(game);
    assert.notEqual(typeof found, "string", String(found));
    const { hooks, externs } = found as Exclude<typeof found, string>;
    assert.equal(hooks.length, 8);
    if (HOOKED[name])
      assert.deepEqual(
        hooks.map((h) => h.site),
        HOOKED[name],
      );
    for (const [k, v] of Object.entries(FOUND[name] ?? {})) assert.equal(externs[k], v, k);
  });
}

for (const name of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(name);
  test(`${name}: Change Equipment's screen is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const [box] = findUnique(
      game.eboot!,
      codeSegment(game.eboot!)!,
      [BOX_SIGNATURE],
      maskImmediates,
    );
    const sets = prepareItemSets(game.eboot!, game.lobbyTask, box!);
    assert.notEqual(typeof sets, "string", String(sets));
    const found = findChangeScreen(
      game.lobbyTask,
      (sets as Exclude<typeof sets, string>).calls[2]!.call,
    );
    assert.notEqual(typeof found, "string", String(found));
    const { draw, pages, header, sort, wearable } = found as Exclude<typeof found, string>;
    if (name !== "EU") return;
    assert.equal(draw, CHANGE_DRAW);
    assert.equal(pages, CHANGE_PAGES);
    assert.deepEqual(
      [header, sort, wearable].map(({ call, target }) => ({ call, target })),
      CALLS.slice(3),
    );
  });
}

const eu = realDisc("EU");
test(
  "EU: each feature's patch adds its row, the list moving up 16 px a row",
  { skip: eu.skip },
  async () => {
    const source = openDisc(eu.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const sets = prepareItemSets(game.eboot!, game.lobbyTask, EXTERNS.rf_box);
    assert.notEqual(typeof sets, "string", String(sets));
    const { patch, externs } = sets as Exclude<typeof sets, string>;
    const vanilla = game.lobbyTask.ovl.reader.buf;
    const base = game.lobbyTask.ovl.loadBase;
    const patched = (times: number) => {
      const buf = Buffer.from(vanilla);
      for (let k = 0; k < times; k++) patch(buf);
      return buf;
    };
    const template = (buf: Buffer) =>
      [2, 0xa].map((o) => buf.readUInt16LE(externs.rf_box_template! + o - base));
    assert.deepEqual(
      [0, 1, 2].map((n) => template(patched(n))),
      [
        [0x18, 6],
        [8, 7],
        [0, 8],
      ],
    );
    // The cursor's `li $a3, rows`: 6 + the new rows.
    const li = (buf: Buffer) => {
      for (let k = 0; k < buf.length; k += 4)
        if (buf.readUInt32LE(k) === 0x26450036 && buf.readUInt32LE(k + 8) >>> 16 === 0x2407)
          return buf.readUInt32LE(k + 8) & 0xffff;
      return -1;
    };
    assert.deepEqual([li(vanilla), li(patched(1)), li(patched(2))], [6, 7, 8]);
    assert.throws(() => patched(3), /no room/);
  },
);

/* --- Dyes (blob/dyes.c puts them on: test/dyes.test.ts). --- */

/** Every look's dyes, a part each, in `struct rf_save_more` (blob/rf.h). */
const SAVED_DYES = SAVE + RF.RF_SAVE_DATA! - 2 * RF.RF_SAVE_DATA_BYTES! + 2680;
/** And its weapon's, apart. */
const SAVED_WEAPON_DYES = SAVED_DYES - 2680 + 2841;
const dyesOf = (b: ReturnType<typeof wardrobeBox>, k: number) => [
  ...b.cpu.bytes(SAVED_DYES + k * 5, 5),
  b.cpu.u8(SAVED_WEAPON_DYES + k),
];

test("R opens the highlighted look's dyes and wears it; × and □ step a side's dye, on every piece from the first row", () => {
  const b = wardrobeBox();
  b.setLook(0, NARGA);
  b.open();
  b.frame(B.r);
  assert.equal(b.worn(), 1);
  assert.equal(b.reloads.length, 1);
  assert.ok(
    b.drawn.some((s) =>
      s.startsWith("~C05Look 1~C00: >Everything, Weapon, Head, Chest, Arms, Waist, Legs"),
    ),
  );
  assert.ok(b.drawn.includes("Original"));
  b.frame(B.confirm);
  assert.deepEqual(dyesOf(b, 0), [1, 1, 1, 1, 1, 0], "the body, Red: a weapon keeps its own");
  assert.ok(b.drawn.includes("Red"));
  b.frame(B.right);
  b.frame(B.square);
  assert.deepEqual(dyesOf(b, 0), [0xa1, 0xa1, 0xa1, 0xa1, 0xa1, 0xa0], "the trim, Black: the last");
  b.frame(B.down); // the weapon, kept after a look's parts
  b.frame(B.confirm);
  assert.deepEqual(dyesOf(b, 0), [0xa1, 0xa1, 0xa1, 0xa1, 0xa1, 0], "Original again");
  b.frame(B.down); // the head, the second of a look's parts
  b.frame(B.confirm);
  assert.deepEqual(dyesOf(b, 0), [0xa1, 0x01, 0xa1, 0xa1, 0xa1, 0], "past Black");
  b.frame(B.up);
  b.frame(B.up);
  assert.ok(b.drawn.includes("Mixed"));
  b.frame(B.triangle);
  assert.deepEqual(dyesOf(b, 0), [1, 1, 1, 1, 1, 0]);
  b.frame(B.back);
  assert.ok(
    b.drawn.some((s) => s.includes("Wardrobe 1/4")),
    "back at the looks",
  );
  assert.equal(b.worn(), 1, "still worn");
});

test("R on an empty look does nothing; one already worn stays on", () => {
  const b = wardrobeBox();
  b.setLook(0, NARGA);
  b.open();
  b.frame(B.confirm);
  b.frame(B.r);
  assert.equal(b.worn(), 1);
  assert.equal(b.reloads.length, 1);
  b.frame(B.back);
  b.frame(B.down);
  b.frame(B.r);
  assert.ok(b.drawn.some((s) => s.includes("Wardrobe 1/4")));
  assert.equal(b.worn(), 1);
});

test("a look's dyes go when it's deleted or registered over", () => {
  const b = wardrobeBox();
  b.wear(NARGA);
  b.setLook(0, NARGA);
  b.open();
  b.frame(B.r);
  b.frame(B.confirm);
  b.frame(B.back);
  b.frame(B.triangle);
  b.frame(B.confirm);
  assert.deepEqual(dyesOf(b, 0), [0, 0, 0, 0, 0, 0]);
  b.frame(B.r);
  b.frame(B.confirm);
  b.frame(B.back);
  b.frame(B.square);
  b.frame(B.confirm);
  assert.deepEqual(dyesOf(b, 0), [0, 0, 0, 0, 0, 0]);
});

const CHANGE_DRAW = 0x09ae4a80;
const CHANGE_HEADER = 0x09ae92d8;
const CHANGE_PAGES = 0x088303e8;
const PICKS: Record<string, number> = {
  rf_wardrobe_change_draw: CHANGE_DRAW,
  rf_wardrobe_change_pages: CHANGE_PAGES,
  rf_wardrobe_change_header: CHANGE_HEADER,
  rf_wardrobe_change_sort: 0x08819cf8,
  rf_wardrobe_change_wearable: 0x08837ca4,
  rf_grid_layouts: 0x09b0b2e0,
};
const NONE = 0xffff;
const BOX = (slot: number) => SAVE + 0x548 + slot * 12;

/**
 * The Wardrobe with Change Equipment's screen: `pieces` in the equipment box from slot 0, [type (0 legs, 1 head,
 * 2 chest, 3 arms, 4 waist, 5 and 6 weapons), ID, present], and what its draw is given.
 */
function pieceBox(pieces: readonly (readonly [number, number, number?])[]) {
  const b = wardrobeBox({ externs: PICKS });
  const { cpu } = b;
  pieces.forEach(([type, id, present = 1], slot) => {
    cpu.setU8(BOX(slot), present);
    cpu.setU8(BOX(slot) + 1, type);
    cpu.setU16(BOX(slot) + 2, id);
  });
  for (let k = 0; k < 6; k++) cpu.setU16(SAVE + 0x44c0 + k * 2, NONE);
  const screen = {
    slots: [] as number[],
    at: -1,
    worn: [] as number[],
    upper: -1,
    upperId: 0,
    lower: -1,
    page: -1,
    cursor: -1,
    draws: 0,
  };
  const slotAt = (field: number) => {
    const p = cpu.u32(MENU_OBJECT + field);
    return p ? (p - BOX(0)) / 12 : -1;
  };
  cpu.native.set(CHANGE_DRAW, () => {
    const view = cpu.u32(b.g.symbol("rf_box_view"));
    assert.notEqual(view, 0, "the grid is given the look's pieces");
    const half = (list: number, n: number) =>
      Array.from({ length: n }, (_, k) => cpu.u16(list + k * 2));
    screen.slots = half(cpu.u32(view), cpu.u32(view + 4));
    screen.at = cpu.u32(view + 8);
    screen.worn = half(cpu.u32(view + 12), 6);
    screen.upper = slotAt(0x4c);
    screen.upperId = cpu.u32(MENU_OBJECT + 0x4c) && cpu.u16(cpu.u32(MENU_OBJECT + 0x4c) + 2);
    screen.page = cpu.u8(MENU_OBJECT + 0x54);
    screen.lower = slotAt(0x50);
    screen.cursor = cpu.u16(MENU_OBJECT + 0x42);
    screen.draws++;
    return 0;
  });
  cpu.native.set(CHANGE_PAGES, ({ reg }) => {
    assert.equal(reg[6], 0x100);
    assert.ok(reg[5] || reg[7], "a card with something on it");
    return 6;
  });
  b.wear(NARGA);
  b.open();
  /** A frame with `pressed` just down, and `held` with it. */
  const hold = (pressed: number, held = pressed) => {
    cpu.setU32(CTRL + 4, held);
    b.pad();
    return b.frame(pressed);
  };
  return { ...b, screen, hold, arm: b.hold, view: () => cpu.u32(b.g.symbol("rf_box_view")) };
}
const header = (b: { drawn: string[] }) =>
  b.drawn.find((s, k) => b.drawn[k + 1]?.includes("Show: "));
/** The line under it: whose pieces SELECT shows. */
const shows = (b: { drawn: string[] }) => b.drawn.find((s) => s.includes("Show: ")) ?? "";

test("L opens a look's pieces on Change Equipment's screen: every armor owned that fits, the look's marked worn", () => {
  const b = pieceBox([
    [2, 401],
    [5, 12], // a weapon, with none held
    [2, 32],
    [3, 20],
    [0, 52], // male only
    [2, 32, 0], // an empty slot
    [1, 436], // past the table
  ]);
  b.setLook(0, NARGA);
  b.cpu.setU16(TABLES + 0x8000 + 436 * 40 + 2, 1);
  b.frame(B.l);
  assert.deepEqual(b.screen.slots, [0, 2, 3]);
  assert.deepEqual(
    b.screen.worn,
    [NONE, NONE, NONE, 0, NONE, NONE],
    "the chest's place, after weapon, legs, head",
  );
  assert.equal(b.screen.cursor, 0);
  assert.equal(b.screen.upper, 0, "the look's piece");
  assert.equal(b.screen.lower, -1, "nothing under the piece worn, as in the game's");
  assert.ok(header(b)!.includes("Take off"));
  assert.equal(b.view(), 0, "the game's own Change Equipment shows the box");
  assert.equal(b.worn(), 0, "looking wears nothing");
  assert.equal(b.frame(B.back), 0, "back to the looks, not out of the row");
  assert.ok(b.drawn.some((s) => s.includes("Wardrobe 1/4")));
});

test("the confirm button puts a piece on the look, of either class, and wears it; on a worn piece it takes it off", () => {
  const b = pieceBox([
    [2, 401],
    [2, 32],
    [3, 20],
  ]);
  b.setLook(0, NARGA);
  b.frame(B.l);
  b.frame(B.right);
  assert.deepEqual([b.screen.upper, b.screen.lower], [0, 1]);
  assert.ok(header(b)!.includes("Wear"));
  assert.deepEqual(b.look(0), NARGA, "the cursor alone changes nothing");
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [402, 362, 32, 340, 393]);
  assert.equal(b.worn(), 1);
  assert.deepEqual(b.reloads, [QUEUE]);
  assert.equal(b.screen.worn[3], 1);
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [402, 362, 0, 340, 393]);
  assert.equal(b.reloads.length, 2);
  assert.equal(b.worn(), 1, "the rest of the look stays on");
});

test("the upper card has what's really worn on a part the look leaves alone", () => {
  const b = pieceBox([
    [2, 401],
    [2, 32],
  ]);
  b.cpu.setU16(SAVE + 0x44c0 + 3 * 2, 0);
  b.frame(B.l);
  b.frame(B.right);
  assert.deepEqual([b.screen.upper, b.screen.lower], [0, 1]);
  assert.equal(b.screen.worn[3], NONE, "but isn't marked: it's not the look's");
});

test("an empty look is made up from its pieces; with the last taken off it's empty again and not worn", () => {
  const b = pieceBox([[1, 252]]);
  b.frame(B.l);
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [0, 252, 0, 0, 0]);
  assert.equal(b.worn(), 1);
  b.cpu.setU8(SAVED_DYES + 1, 3);
  b.cpu.setU8(SAVED_WEAPON_DYES, 0x40);
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [0, 0, 0, 0, 0]);
  assert.equal(b.worn(), 0);
  assert.equal(b.reloads.length, 2, "drawn in the real armour again");
  b.frame(B.confirm);
  assert.deepEqual(dyesOf(b, 0), [0, 3, 0, 0, 0, 0x40], "put back on in its dye");
  b.frame(B.confirm);
  b.frame(B.back);
  b.frame(B.l);
  assert.deepEqual(dyesOf(b, 0), [0, 0, 0, 0, 0, 0], "started again without");
});

test("emptying a look that isn't worn leaves the one worn on", () => {
  const b = pieceBox([[1, 252]]);
  b.setLook(0, NARGA);
  b.setLook(1, [0, 252, 0, 0, 0]);
  b.frame(B.confirm);
  b.frame(B.down);
  b.frame(B.l);
  b.frame(B.confirm);
  assert.deepEqual(b.look(1), [0, 0, 0, 0, 0]);
  assert.equal(b.worn(), 1);
});

test("the grid has the weapons of the held one's type: one goes on the look, and off it, as armor does", () => {
  const b = pieceBox([
    [5, 10],
    [2, 32],
    [5, 11],
    [5, 12], // another type
    [6, 5], // a bow
    [5, 1200], // past the table
  ]);
  b.arm(IRON_SWORD);
  b.cpu.setU16(SAVE + 0x44c0, 0);
  b.setLook(0, NARGA);
  b.frame(B.l);
  assert.deepEqual(b.screen.slots, [0, 1, 2]);
  assert.equal(b.screen.worn[0], NONE);
  assert.equal(b.cpu.u8(MENU_OBJECT + 0x35), 1, "a weapon's card");
  b.frame(B.right);
  assert.equal(b.cpu.u8(MENU_OBJECT + 0x35), 0, "armor's");
  b.frame(B.right);
  assert.deepEqual([b.screen.upper, b.screen.lower], [0, 2], "the weapon held, and the cursor's");
  b.frame(B.confirm);
  assert.equal(b.weapon(0), BUSTER_SWORD);
  assert.deepEqual(b.look(0), NARGA);
  assert.deepEqual([b.worn(), b.screen.worn[0], b.reloads.length], [1, 2, 1]);
  assert.ok(header(b)!.includes("Take off"));
  b.frame(B.confirm);
  assert.equal(b.weapon(0), 0);
  assert.deepEqual([b.worn(), b.screen.worn[0], b.reloads.length], [1, NONE, 2]);
  b.frame(B.select);
  b.frame(B.down);
  b.frame(B.confirm);
  assert.deepEqual(b.screen.slots, [0, 2]);
  assert.ok(shows(b).includes("Show: Weapon"));
});

test("a look's weapon of another type than the one held is in the grid too, to be taken off", () => {
  const b = pieceBox([
    [5, 10],
    [5, 12],
    [6, 5],
  ]);
  b.arm(IRON_SWORD);
  b.cpu.setU16(SAVE + 0x44c0, 0);
  b.setLook(0, NARGA);
  b.setWeapon(0, BOW);
  b.frame(B.l);
  assert.deepEqual(b.screen.slots, [0, 2]);
  assert.deepEqual([b.screen.upper, b.screen.lower], [2, 0], "the look's, not the one held");
  b.frame(B.right);
  assert.deepEqual([b.screen.upper, b.screen.lower], [2, -1]);
  b.frame(B.confirm);
  assert.equal(b.weapon(0), 0);
  b.frame(B.confirm);
  assert.equal(b.weapon(0), BOW, "and back on");
});

test("a look's weapon that's in no slot any more is still on the upper card", () => {
  const b = pieceBox([[5, 10]]);
  b.arm(IRON_SWORD);
  b.cpu.setU16(SAVE + 0x44c0, 0);
  b.setWeapon(0, BUSTER_SWORD);
  b.frame(B.l);
  assert.deepEqual([b.screen.upperId, b.screen.lower], [11, 0]);
  assert.ok(header(b)!.includes("Take off"));
  b.frame(B.square);
  assert.equal(b.weapon(0), 0, "□ takes it off all the same");
  assert.deepEqual([b.screen.upper, b.screen.lower], [0, 0], "the one held");
  assert.ok(!header(b)!.includes("Take off"));
  const reloads = b.reloads.length;
  b.frame(B.square);
  assert.equal(b.sounds.at(-1), 21, "nothing to take off");
  assert.equal(b.reloads.length, reloads);
  b.setWeapon(0, W(5, 1200));
  b.frame();
  assert.equal(b.screen.upper, 0, "not a weapon: the one held");
});

test("SELECT shows one part's pieces, the cursor staying on its piece; a part with none is refused", () => {
  const b = pieceBox([
    [2, 401],
    [3, 20],
    [2, 32],
  ]);
  b.frame(B.l);
  b.frame(B.right);
  b.frame(B.right);
  assert.equal(b.screen.cursor, 2);
  b.frame(B.select);
  assert.ok(b.drawn.includes("~C05Show~C00: >All, Weapon, Head, Chest, Arms, Waist, Legs"));
  b.frame(B.down);
  b.frame(B.confirm);
  assert.equal(b.sounds.at(-1), 21, "no weapons");
  b.frame(B.down);
  b.frame(B.confirm);
  assert.equal(b.sounds.at(-1), 21, "no helmets");
  assert.deepEqual(b.screen.slots, [0, 1, 2]);
  b.frame(B.down);
  b.frame(B.confirm);
  assert.deepEqual(b.screen.slots, [0, 2]);
  assert.equal(b.screen.cursor, 2);
  assert.ok(shows(b).includes("Show: Chest"));
  assert.ok(!b.drawn.some((s) => s.startsWith("~C05Show~C00")), "the list closed");
  b.frame(B.select);
  b.frame(B.up);
  b.frame(B.back);
  assert.deepEqual(b.screen.slots, [0, 2], "backing out of the list keeps it");
  b.frame(B.back);
  b.frame(B.l);
  assert.deepEqual(b.screen.slots, [0, 1, 2], "all of them again the next time");
});

test("L and R turn the cards' pages, and the grid's with △, as in the game", () => {
  const b = pieceBox(Array.from({ length: 150 }, () => [2, 32] as const));
  const TRIANGLE = 0x1000;
  b.frame(B.l);
  assert.equal(b.screen.page, 0);
  b.hold(B.r);
  assert.deepEqual([b.screen.page, b.screen.at], [1, 0]);
  b.frame(B.right);
  assert.equal(b.screen.page, 1, "another piece keeps the page");
  b.frame(B.left);
  b.hold(B.l);
  b.hold(B.l);
  assert.equal(b.screen.page, 5, "round from the first to the last");
  b.hold(B.r, B.r | TRIANGLE);
  assert.deepEqual([b.screen.page, b.screen.at], [5, 100]);
  b.hold(B.r, B.l | B.r | TRIANGLE);
  assert.deepEqual([b.screen.page, b.screen.at], [5, 100], "both with △ turn nothing");
  b.hold(TRIANGLE, B.l | TRIANGLE);
  assert.deepEqual([b.screen.page, b.screen.at], [5, 0]);
  b.hold(0);
  b.frame(B.back);
  b.frame(B.l);
  assert.equal(b.screen.page, 0, "the first again the next time");
});

test("any copy of the look's piece takes it off, and the copy put on is the one marked", () => {
  const b = pieceBox([
    [2, 32],
    [2, 32],
  ]);
  b.setLook(0, [0, 0, 32, 0, 0]);
  b.frame(B.l);
  b.frame(B.right);
  assert.deepEqual([b.screen.upper, b.screen.lower], [1, -1]);
  assert.ok(header(b)!.includes("Take off"));
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [0, 0, 0, 0, 0]);
  b.frame(B.confirm);
  assert.deepEqual(b.look(0), [0, 0, 32, 0, 0]);
  assert.equal(b.screen.worn[3], 1);
});

test("a look's piece that's in no slot any more is still on the upper card", () => {
  const b = pieceBox([[2, 32]]);
  b.setLook(0, NARGA);
  b.cpu.setU16(SAVE + 0x44c0 + 3 * 2, 0);
  b.frame(B.l);
  assert.equal(b.screen.upperId, 401);
  assert.equal(b.screen.lower, 0);
  assert.equal(b.screen.worn[3], NONE);
  b.frame(B.square);
  assert.deepEqual(b.look(0), [402, 362, 0, 340, 393], "□ takes it off all the same");
});

test("a look's piece the hunter's sex can't wear is on the upper card, for □ to take off", () => {
  const b = pieceBox([[0, 402]]);
  b.setLook(0, [52, 252, 0, 0, 0]); // Guardian Boots: male only
  b.frame(B.l);
  assert.equal(b.screen.upperId, 52);
  assert.ok(header(b)!.includes("Take off"));
  b.frame(B.square);
  assert.deepEqual(b.look(0), [0, 252, 0, 0, 0]);
});

test("the grid's view says when SELECT's list is open, for △ to mark nothing behind it", () => {
  const b = pieceBox([[2, 32]]);
  const busy: number[] = [];
  const draw = b.cpu.native.get(CHANGE_DRAW)!;
  b.cpu.native.set(CHANGE_DRAW, (...a: Parameters<typeof draw>) => {
    busy.push(b.cpu.u32(b.view() + 16));
    return draw(...a);
  });
  for (const buttons of [B.l, B.select, B.back]) b.frame(buttons);
  assert.deepEqual(busy, [0, 1, 0]);
});

test("a look's changed piece is told to the village once nothing's been picked for 45 frames", () => {
  const b = pieceBox([[2, 32]]);
  b.setLook(0, NARGA);
  b.frame(B.l);
  b.frame(B.confirm);
  const chest = () => {
    const gear = 0x09f00000;
    for (let k = 0; k < 72; k += 4) b.cpu.setU32(gear + k, 0);
    b.cpu.call(b.g.symbol("rf_wardrobe_dress"), [gear, 0]);
    return b.cpu.u16(gear + 0x56 - 0x30);
  };
  b.setLook(0, NARGA);
  b.pad();
  b.setLook(0, [402, 362, 32, 340, 393]);
  for (let k = 0; k < 45; k++) b.pad();
  assert.equal(chest(), 401);
  b.pad();
  assert.equal(chest(), 32);
});

test("a look's only piece taken off and put back on is told to nobody, and left off after 45 frames", () => {
  const b = pieceBox([[2, 32]]);
  const chest = () => {
    const gear = 0x09f00000;
    for (let k = 0; k < 72; k += 4) b.cpu.setU32(gear + k, 0);
    b.cpu.call(b.g.symbol("rf_wardrobe_dress"), [gear, 0]);
    return b.cpu.u16(gear + 0x56 - 0x30);
  };
  b.frame(B.l);
  b.frame(B.confirm);
  b.pad();
  assert.equal(chest(), 32, "a look just put on is told at once");
  for (let k = 0; k < 3; k++) {
    b.frame(B.confirm);
    for (let n = 0; n < 10; n++) b.pad();
    assert.equal(chest(), 32);
  }
  assert.equal(b.worn(), 0, "off");
  for (let k = 0; k < 46; k++) b.pad();
  assert.equal(chest(), 0);
  b.pad();
  assert.equal(chest(), 0);
});

test("□ clears the name an empty look has", () => {
  const b = pieceBox([[2, 32]]);
  b.setLook(0, NARGA);
  const name = saved("wardrobe_names");
  b.cpu.setU8(name, 0x41);
  b.setLook(0, [0, 0, 0, 0, 0]);
  b.frame(B.square);
  b.frame(B.confirm);
  assert.equal(b.cpu.u8(name), 0);
});

test("on the look's pieces the game's own hints stay out and every piece can be worn; the game's screen is left alone", () => {
  const b = pieceBox([[2, 32]]);
  const hooks = b.g.hooks!;
  const game: number[] = [];
  for (const { target } of CALLS.slice(3)) b.cpu.native.set(target, () => (game.push(target), 0));
  const ask = () => CALLS.slice(3).map((_, k) => b.cpu.call(hooks.calls[3 + k]!, [HUD, BOX(0)]));
  let view = 0;
  const draw = b.cpu.native.get(CHANGE_DRAW)!;
  b.cpu.native.set(CHANGE_DRAW, (...a: Parameters<typeof draw>) => ((view = b.view()), draw(...a)));
  b.frame(B.l);
  b.cpu.setU32(b.g.symbol("rf_box_view"), view); // as in the middle of the draw
  assert.deepEqual(ask(), [0, 0, 1]);
  assert.deepEqual(game, []);
  b.cpu.setU32(b.g.symbol("rf_box_view"), 0);
  ask();
  assert.deepEqual(
    game,
    CALLS.slice(3).map((c) => c.target),
  );
});

test("L is refused with nothing to show, and where Change Equipment's screen isn't in, which the help leaves out", () => {
  const none = pieceBox([[5, 12]]); // no weapon held
  none.frame(B.l);
  assert.equal(none.screen.draws, 0);
  assert.equal(none.sounds.at(-1), 21);
  assert.ok(none.drawn.some((s) => s.includes("Pieces")));
  const without = wardrobeBox();
  without.open();
  without.frame(B.l);
  assert.ok(without.drawn.some((s) => s.includes("Dyes") && !s.includes("Pieces")));
  assert.equal(without.sounds.at(-1), 21);
});

test("the village's ghosts are sent each piece's dye in its first decoration, and none without dyes", () => {
  const b = wardrobeBox();
  b.wear(NARGA);
  b.setLook(0, NARGA);
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  const gear = 0x09b60000;
  const slot = (p: number) => gear + RECORD_ID[p]! - 2 - 0x30;
  const dress = () => {
    b.cpu.write(gear, Buffer.alloc(72, 0x11));
    b.cpu.call(b.g.symbol("rf_wardrobe_dress"), [gear, 1]);
  };
  dress();
  assert.equal(b.cpu.u16(slot(1) + 4), 0x1111, "as it was");
  b.cpu.setU8(SAVED_DYES + 1, 0x26);
  b.cpu.setU8(SAVED_DYES + 2, 0xff); // no such dye
  const pads = (n: number) => {
    for (let k = 0; k < n; k++) b.pad();
  };
  pads(1); // the look's first frame: told as it is
  dress();
  assert.equal(b.cpu.u16(slot(1) + 4), 0xde26);
  assert.equal(b.cpu.u16(slot(2) + 4), 0x1111);
  // The weapon's goes in its own slot, whichever weapon shows.
  assert.equal(b.cpu.u16(gear + 4), 0x1111);
  b.cpu.setU8(SAVED_WEAPON_DYES, 0x05);
  pads(50);
  dress();
  assert.equal(b.cpu.u16(gear + 4), 0xde05);
  // Stepping through dyes: told only the one stopped at.
  for (const dye of [0x27, 0x28, 0x29]) {
    b.cpu.setU8(SAVED_DYES + 1, dye);
    pads(20);
    dress();
    assert.equal(b.cpu.u16(slot(1) + 4), 0xde26);
  }
  pads(30);
  dress();
  assert.equal(b.cpu.u16(slot(1) + 4), 0xde29);
  // Other armor registered over it: told undyed with the armor, not 45 frames later.
  b.open();
  b.frame();
  b.frame(B.triangle);
  b.frame(B.confirm);
  pads(1);
  dress();
  assert.equal(b.cpu.u16(slot(1) + 4), 0x1111);
  // Another look's dyes are told with it.
  b.setLook(1, NARGA);
  b.cpu.setU8(SAVED_DYES + 5 + 1, 0x01);
  b.cpu.setU8(saved("wardrobe_worn"), 2);
  dress();
  assert.equal(b.cpu.u16(slot(1) + 4), 0xde01);
});

/* --- Looks said during a session (blob/wardrobe.c, "Changes during a session"). --- */

const STATE = 0x09a30000; /* the network state; its online word at +rf_net_online */
const UNITS = 0x09a4f07c;
const LOBBY_CLASS = NET_EXTERNS.rf_wardrobe_lobby_draw - 0xc;
const QUEST_CLASS = 0x089bb2ac;
const UNIT = (n: number) => 0x09b70000 + n * 0x1000;
const OWN_ID = [0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88];
const THEIR_ID = [1, 2, 3, 4, 5, 6, 7, 8];
const MAGIC = 0x31445257; // 'WRD1'
const DYES_MAGIC = 0x32445257; // 'WRD2'
const SOCKET = 7;

/** A look said on the wire: 'WRD1', the hunter ID, the 6 spare bytes, its weapon (u16). */
function packet(id: readonly number[], look: readonly number[] | null, magic = MAGIC, weapon = 0) {
  const out = Buffer.alloc(20);
  out.writeUInt32LE(magic, 0);
  Buffer.from(id).copy(out, 4);
  if (look) Buffer.from(spares(look).flat()).copy(out, 12);
  out.writeUInt16LE(weapon, 18);
  return out;
}

/** The Wardrobe with its net: the local hunter is player 1, in the hall with player 2. */
function netBox(o: { online?: boolean; open?: number[] } = {}) {
  const b = wardrobeBox({ externs: NET_EXTERNS as Partial<typeof EXTERNS> });
  const { cpu } = b;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.setU32(NET_EXTERNS.rf_net_state, STATE);
  const setOnline = (on: boolean) => cpu.setU32(STATE + NET_EXTERNS.rf_net_online, on ? 3 : 2);
  setOnline(o.online ?? true);
  /** The game's net code: its phase (1 up, 2 going down) and how far up it is (4 all). */
  const setLink = (phase: number, progress: number) => {
    cpu.setU8(NET_EXTERNS.rf_net_link, phase);
    cpu.setU8(NET_EXTERNS.rf_net_link + 5, progress);
  };
  setLink(1, 4);
  cpu.setU32(NET_EXTERNS.rf_wardrobe_units, UNITS);
  for (const n of [1, 2]) {
    cpu.setU32(UNITS + 0xc + n * 4, UNIT(n));
    cpu.setU32(UNIT(n), LOBBY_CLASS);
  }
  OWN_ID.forEach((v, k) => cpu.setU8(RECORD(1) + 0x81 + k, v));
  THEIR_ID.forEach((v, k) => cpu.setU8(RECORD(2) + 0x81 + k, v));
  cpu.setU8(RECORD(2) + 0x10, 1); // female
  RECORD_ID.forEach((off, p) => cpu.setU16(RECORD(2) + off, NARGA[p]!));
  cpu.setU8(CHARACTER + 0x13, 1);
  const opens = [...(o.open ?? [SOCKET])];
  const created: number[][] = [];
  cpu.native.set(NET_EXTERNS.rf_net_ether, () => {
    cpu.write(arg(0), Buffer.from([0, 2, 3, 4, 5, 6]));
    return 0;
  });
  cpu.native.set(NET_EXTERNS.rf_net_pdp_create, () => {
    created.push([...cpu.bytes(arg(0), 6)], [arg(1), arg(2)]);
    return (opens.shift() ?? SOCKET) >>> 0;
  });
  const deleted: number[] = [];
  cpu.native.set(NET_EXTERNS.rf_net_pdp_delete, () => (deleted.push(arg(0)), 0));
  const sent: { to: string; port: number; data: Buffer }[] = [];
  /** The dyes' packets, which go with each look worn. */
  const saidDyes: typeof sent = [];
  cpu.native.set(NET_EXTERNS.rf_net_pdp_send, () => {
    assert.equal(arg(0), SOCKET);
    const data = cpu.bytes(arg(3), cpu.reg[8]! >>> 0);
    const packet = { to: cpu.bytes(arg(1), 6).toString("hex"), port: arg(2), data };
    (data.readUInt32LE(0) === DYES_MAGIC ? saidDyes : sent).push(packet);
    return 0;
  });
  const inbox: (Buffer | number)[] = [];
  cpu.native.set(NET_EXTERNS.rf_net_pdp_recv, () => {
    const next = inbox.shift();
    if (next === undefined) return 0x80410709;
    if (typeof next === "number") return next >>> 0; // an error
    const room = cpu.u32(cpu.reg[8]! >>> 0);
    assert.ok(room >= next.length, "the buffer takes a longer packet");
    cpu.write(arg(3), next);
    cpu.setU32(cpu.reg[8]! >>> 0, next.length);
    return 0;
  });
  /** Frames of the pad hook, the socket opened by the last. */
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) b.pad();
  };
  const shown = (n: number) => {
    const a0 = b.hook(14, SAVE, n);
    return a0 === SAVE ? null : RECORD_ID.map((off) => cpu.u16(a0 + 0x30 + n * 0x8c + off));
  };
  const queue = () => ({
    type: cpu.u32(QUEUE),
    player: cpu.u32(QUEUE + 4),
    record: cpu.bytes(QUEUE + 8, 0x7c),
  });
  return {
    ...b,
    setOnline,
    setLink,
    created,
    deleted,
    sent,
    saidDyes,
    inbox,
    frames,
    shown,
    queue,
  };
}

test("online, the shared socket opens at once, tried again every second until it does", () => {
  const n = netBox({ open: [-1, SOCKET] });
  n.frames(1);
  assert.deepEqual(
    n.created,
    [
      [0, 2, 3, 4, 5, 6],
      [SHARED_PORT, 0x4000],
    ],
    "the local MAC, the shared port",
  );
  assert.equal(n.sent.length, 0, "failed: nothing said");
  n.frames(29);
  assert.equal(n.created.length, 2);
  n.frames(1);
  assert.equal(n.created.length, 4, "tried again");
  assert.equal(n.sent.length, 1, "open: the look said at once");
});

test("the look worn is said to everyone when it changes and every 2 seconds (60 frames), as the spare bytes pack it", () => {
  const n = netBox();
  n.setLook(0, MIXED);
  n.frames(30);
  assert.deepEqual(
    n.sent,
    [{ to: "ffffffffffff", port: SHARED_PORT, data: packet(OWN_ID, null) }],
    "none worn",
  );
  n.frames(5);
  assert.equal(n.sent.length, 1, "unchanged: quiet");
  n.cpu.setU8(saved("wardrobe_worn"), 1);
  n.frames(1);
  assert.deepEqual(
    n.sent[1]!.data,
    packet(OWN_ID, [0, 252, 32, 20, 54]),
    "worn, Guardian Boots don't fit",
  );
  n.frames(60 - 36 - 1);
  assert.equal(n.sent.length, 2);
  n.frames(1);
  assert.equal(n.sent.length, 3, "said again at 60 frames");
  assert.deepEqual(n.sent[2]!.data, n.sent[1]!.data);
});

test("the look's weapon is said in the packet's last two bytes, and a change of it alone is said once it settles", () => {
  const n = netBox();
  n.setLook(0, MIXED);
  n.setWeapon(0, BUSTER_SWORD);
  n.cpu.setU8(saved("wardrobe_worn"), 1);
  n.frames(30);
  assert.deepEqual(n.sent.at(-1)!.data, packet(OWN_ID, [0, 252, 32, 20, 54], MAGIC, BUSTER_SWORD));
  n.setWeapon(0, BOW);
  n.frames(20);
  assert.ok(!n.sent.some((s) => s.data.readUInt16LE(18) === BOW), "not while they may be picking");
  n.frames(30);
  assert.deepEqual(n.sent.at(-1)!.data, packet(OWN_ID, [0, 252, 32, 20, 54], MAGIC, BOW));
  n.cpu.setU8(saved("wardrobe_worn"), 0);
  n.frames(1);
  assert.deepEqual(n.sent.at(-1)!.data, packet(OWN_ID, null), "taken off: no weapon either");
});

test("another hunter's weapon heard is drawn over theirs of the same type, and a change of it alone respawns them", () => {
  const n = netBox();
  n.cpu.setU8(RECORD(2) + 0x30, 1);
  n.cpu.setU8(RECORD(2) + 0x31, 5);
  n.cpu.setU16(RECORD(2) + 0x32, 10); // the Iron Sword
  const weaponOf = () => {
    const a0 = n.hook(14, SAVE, 2);
    return a0 === SAVE ? null : weaponAt(n.cpu, a0 + 0x30 + 2 * 0x8c + 0x30);
  };
  n.frames(30);
  n.inbox.push(packet(THEIR_ID, [0, 252, 0, 0, 0], MAGIC, BUSTER_SWORD));
  n.frames(1);
  assert.equal(n.queue().type, 1, "respawned");
  assert.equal(weaponOf(), BUSTER_SWORD);
  n.cpu.setU32(QUEUE, 0);
  n.inbox.push(packet(THEIR_ID, [0, 252, 0, 0, 0], MAGIC, BUSTER_SWORD));
  n.frames(1);
  assert.equal(n.queue().type, 0, "the same again: nothing");
  n.inbox.push(packet(THEIR_ID, [0, 252, 0, 0, 0], MAGIC, IRON_KATANA));
  n.frames(1);
  assert.equal(n.queue().type, 1, "only the weapon changed: respawned");
  assert.equal(weaponOf(), IRON_SWORD, "a long sword isn't drawn over a great sword");
  n.cpu.setU32(QUEUE, 0);
  n.inbox.push(packet(THEIR_ID, [0, 252, 0, 0, 0]));
  n.frames(1);
  assert.equal(n.queue().type, 1, "from an older disc: no weapon");
  assert.equal(weaponOf(), IRON_SWORD);
});

test("a local hunter without a hunter ID says nothing, but still hears", () => {
  const n = netBox();
  OWN_ID.forEach((_, k) => n.cpu.setU8(RECORD(1) + 0x81 + k, 0));
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(30);
  assert.equal(n.sent.length, 0);
  assert.equal(n.queue().type, 1, "heard");
});

test("the look's dyes go in a packet of their own, and a change of them alone is said at once", () => {
  const n = netBox();
  n.frames(1);
  assert.equal(n.saidDyes.length, 0, "no look worn: no dyes");
  n.setLook(0, NARGA);
  n.cpu.setU8(saved("wardrobe_worn"), 1);
  n.frames(1);
  const at = SAVED_DYES;
  n.cpu.setU8(at, 0x26);
  n.cpu.setU8(at + 4, 0x90);
  n.cpu.setU8(SAVED_WEAPON_DYES, 0x07);
  n.frames(1);
  assert.equal(n.saidDyes.length, 2);
  const { data, port } = n.saidDyes[1]!;
  assert.equal(port, SHARED_PORT);
  assert.deepEqual([...data], [...Buffer.from("WRD2"), ...OWN_ID, 0x26, 0, 0, 0, 0x90, 7, 0, 0]);
  n.frames(1);
  assert.equal(n.saidDyes.length, 2, "the same: not said again yet");
});

test("another hunter's dyes heard are kept with their look, with nobody respawned, until their slot is another's", () => {
  const n = netBox();
  const said = (dyes: readonly number[], id = THEIR_ID) =>
    Buffer.concat([Buffer.from("WRD2"), Buffer.from([...id, ...dyes, 0, 0, 0])]);
  /** What dyes.c is told of player 2's part: the dye, the sex and the model. */
  const dyed = (p: number) => {
    const out = 0x09b61000;
    const yes = n.cpu.call(n.g.symbol("rf_wardrobe_dyed"), [2, p, out]);
    return yes ? [0, 4, 8].map((o) => n.cpu.u32(out + o)) : null;
  };
  n.inbox.push(said([1, 2, 3, 4, 5]));
  n.frames(1);
  assert.equal(dyed(0), null, "no look heard yet");
  n.inbox.push(packet(THEIR_ID, NARGA), said([1, 2, 3, 4, 0xfb]));
  n.frames(1);
  const respawns = n.queue().type;
  assert.deepEqual(dyed(0), [1, 1, 0x191]);
  assert.deepEqual(dyed(4), null, "0xfb: dyes this disc doesn't have");
  n.cpu.setU32(QUEUE, 0);
  n.inbox.push(said([0, 0x20, 0, 0, 0]));
  n.frames(1);
  assert.deepEqual(dyed(1), [0x20, 1, 0x151]);
  assert.equal(dyed(0), null);
  assert.equal(n.queue().type, 0, "nobody respawned for a dye");
  assert.notEqual(respawns, 0, "as they were for the look");
  // Another look, whose dyes were lost on the way: not in the last one's.
  n.inbox.push(packet(THEIR_ID, [0, 252, 32, 20, 54]));
  n.frames(1);
  assert.equal(dyed(1), null, "its own dyes aren't known yet");
  n.inbox.push(said([0, 0x20, 0, 0, 0]), packet(THEIR_ID, [0, 252, 32, 20, 54], MAGIC, 0x5001));
  n.frames(1);
  assert.equal(dyed(1)?.[0], 0x20, "another weapon under the look keeps its dyes");
  n.inbox.push(packet(THEIR_ID, null));
  n.frames(1);
  assert.equal(dyed(1), null, "their real armor isn't dyed");
});

test("a weapon is dyed as the look draws it: the look's over one of its type, else the real one", () => {
  const n = netBox();
  const { cpu } = n;
  const hold = (slot: number, id: number) => {
    cpu.setU8(slot, 1);
    cpu.setU8(slot + 1, 5);
    cpu.setU16(slot + 2, id);
  };
  const dyed = (player: number) => {
    const out = 0x09b61000;
    const yes = cpu.call(n.g.symbol("rf_wardrobe_dyed"), [player, 5, out]);
    return yes ? [0, 8, 12].map((o) => cpu.u32(out + o)) : null;
  };
  // The local hunter, player 1: the record's weapon, and the save's.
  n.setLook(0, NARGA);
  cpu.setU8(saved("wardrobe_worn"), 1);
  hold(RECORD(1) + 0x30, 10);
  hold(SAVE + 0x4c0, 12);
  assert.equal(dyed(1), null);
  cpu.setU8(SAVED_WEAPON_DYES, 0x31);
  assert.deepEqual(dyed(1), [0x31, 100, 102], "a look with no weapon: the ones held");
  cpu.setU16(saved("wardrobe_weapons"), W(5, 11));
  assert.deepEqual(dyed(1), [0x31, 101, 102], "over a great sword, not over a long sword");
  cpu.setU8(SAVE + 0x4c0, 0);
  assert.deepEqual(dyed(1), [0x31, 101, 0xffff], "no weapon held");
  // Another hunter, from what they say; a disc before weapons had dyes says 0.
  hold(RECORD(2) + 0x30, 10);
  const said = (dye: number) =>
    Buffer.concat([Buffer.from("WRD2"), Buffer.from([...THEIR_ID, 0, 1, 0, 0, 0, dye, 0, 0])]);
  n.inbox.push(packet(THEIR_ID, NARGA, MAGIC, W(5, 11)), said(0));
  n.frames(1);
  assert.equal(dyed(2), null);
  n.inbox.push(said(0x08));
  n.frames(1);
  assert.deepEqual(dyed(2), [0x08, 101, 101]);
});

test("the gear card is told the look's pieces where they show, and its dyes", () => {
  const b = netBox();
  const OUT = 0x09b61000;
  const shown = (p: number, real: number, sex = 1) => {
    b.cpu.call(b.g.symbol("rf_wardrobe_shown"), [p, real, sex, OUT]);
    return [0, 4, 8].map((o) => b.cpu.u32(OUT + o));
  };
  b.setLook(0, NARGA);
  b.setWeapon(0, W(5, 11));
  b.cpu.setU8(SAVED_WEAPON_DYES, 0x30);
  assert.deepEqual(shown(2, 5), [5, 0, 0], "no look worn");
  b.cpu.setU8(saved("wardrobe_worn"), 1);
  assert.deepEqual(shown(2, 5), [NARGA[2], 0, 0]);
  assert.deepEqual(shown(2, 0), [NARGA[2], 0, 0], "over nothing too");
  assert.deepEqual(shown(5, W(5, 10)), [W(5, 11), 0, 0xb8962f], "a weapon of its type");
  assert.deepEqual(shown(5, W(5, 12)), [W(5, 12), 0, 0xb8962f], "not of another");
  b.setLook(0, [0, 0, 0, 0, 0]);
  assert.deepEqual(shown(2, 5), [5, 0, 0], "a part the look leaves");
});

test("another hunter's dyes stay on while the socket is closed between a hall and its quest", () => {
  const n = netBox();
  const member = NET + 0x89c + 0xc8;
  n.cpu.setU8(member + 5, 0x42);
  THEIR_ID.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x81 + k, v));
  const [low, high] = spares(NARGA);
  low!.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x29 + k, v));
  high!.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x89 + k, v));
  const dye = () => {
    const out = 0x09b61000;
    return n.cpu.call(n.g.symbol("rf_wardrobe_dyed"), [2, 1, out]) ? n.cpu.u32(out) : 0;
  };
  const dyes = Buffer.from([...Buffer.from("WRD2"), ...THEIR_ID, 0, 0x26, 0, 0, 0, 0, 0, 0]);
  n.frames(30);
  n.inbox.push(packet(THEIR_ID, NARGA), dyes);
  n.frames(1);
  assert.equal(dye(), 0x26);
  n.setLink(2, 4);
  n.frames(1);
  assert.deepEqual(n.deleted, [SOCKET]);
  assert.equal(dye(), 0x26, "closed");
  // Their game's list still has the look they joined in, not the one they changed to and dyed.
  const join = (look: readonly number[]) => {
    const [low, high] = spares(look);
    low!.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x29 + k, v));
    high!.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x89 + k, v));
  };
  join(MIXED);
  assert.equal(dye(), 0, "no other look is drawn in them");
  n.setLink(1, 4);
  n.frames(30);
  // Hunters never met, heard first: they take the slots nobody was in.
  for (let k = 0; k < 7; k++) n.inbox.push(packet([0x40 + k, 0, 0, 0, 0, 0, 0, 1], MIXED));
  n.frames(1);
  n.inbox.push(packet(THEIR_ID, NARGA));
  n.frames(1);
  assert.equal(dye(), 0x26, "the same look said again, its dyes still to come");
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(1);
  assert.equal(dye(), 0, "another look");
});

test("a look heard has the hall respawn that hunter, with their whole record, and draws them in it", () => {
  const n = netBox();
  n.frames(30);
  assert.equal(n.shown(2), null, "nothing heard yet");
  n.inbox.push(packet(THEIR_ID, [0, 252, 32, 20, 54]));
  n.frames(1);
  const q = n.queue();
  assert.equal(q.type, 1, "a spawn request");
  assert.equal(q.player, 2);
  assert.deepEqual(
    q.record,
    n.cpu.bytes(RECORD(2) + 0x10, 0x7c),
    "+0x10..+0x8B: the ID's last byte too",
  );
  assert.equal(n.cpu.u32(QUEUE + 0x420), 0, "its state from the start");
  assert.deepEqual(n.shown(2), [402, 252, 32, 20, 54]);
});

test("a look heard wins over the member lists; one heard as none shows the real armour", () => {
  const n = netBox();
  const member = NET + 0x89c + 0xc8;
  n.cpu.setU8(member + 5, 0x42);
  THEIR_ID.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x81 + k, v));
  const [low, high] = spares([0, 252, 0, 0, 0]);
  low!.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x29 + k, v));
  high!.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x89 + k, v));
  n.frames(30);
  assert.deepEqual(n.shown(2), [402, 252, 401, 340, 393], "the member's, as they joined");
  n.inbox.push(packet(THEIR_ID, [0, 0, 32, 0, 0]));
  n.frames(1);
  assert.deepEqual(n.shown(2), [402, 362, 32, 340, 393], "the one said since");
  n.inbox.push(packet(THEIR_ID, null));
  n.frames(1);
  assert.equal(n.shown(2), null, "taken off");
});

test("a busy queue holds the respawn to a later frame; the same look heard again respawns nothing", () => {
  const n = netBox();
  n.frames(30);
  n.cpu.setU32(QUEUE, 3);
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(3);
  assert.equal(n.queue().type, 3, "the game's request stays");
  n.cpu.setU32(QUEUE, 0);
  n.frames(1);
  assert.equal(n.queue().type, 1, "then the respawn");
  n.cpu.setU32(QUEUE, 0);
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(1);
  assert.equal(n.queue().type, 0, "unchanged");
  n.cpu.setU32(EXTERNS.rf_wardrobe_queue, 0);
  n.inbox.push(packet(THEIR_ID, [0, 252, 0, 0, 0]));
  n.frames(1);
  n.cpu.setU32(EXTERNS.rf_wardrobe_queue, QUEUE);
  n.frames(1);
  assert.equal(n.queue().type, 1, "no queue yet: it waited");
});

test("the local hunter's own look, a wrong magic and a wrong length are ignored", () => {
  const n = netBox();
  n.frames(30);
  n.inbox.push(
    packet(OWN_ID, MIXED),
    packet(THEIR_ID, MIXED, 0x31445258),
    packet(THEIR_ID, MIXED).subarray(0, 19),
  );
  n.frames(1);
  assert.equal(n.queue().type, 0);
  assert.equal(n.shown(2), null);
  assert.equal(n.shown(1), null, "own: from the save, nothing worn");
});

test("only a hall hunter with the ID is respawned: not the local one, not one in a quest, not one without a unit", () => {
  const n = netBox();
  n.frames(30);
  n.cpu.setU32(UNIT(2), QUEST_CLASS);
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(1);
  assert.equal(n.queue().type, 0, "their unit isn't a lobby hunter");
  n.cpu.setU32(UNIT(2), LOBBY_CLASS);
  n.cpu.setU32(UNITS + 0xc + 2 * 4, 0);
  n.inbox.push(packet(THEIR_ID, [0, 252, 0, 0, 0]));
  n.frames(1);
  assert.equal(n.queue().type, 0, "no unit");
  n.cpu.setU32(UNITS + 0xc + 2 * 4, UNIT(2));
  OWN_ID.forEach((v, k) => n.cpu.setU8(RECORD(2) + 0x81 + k, v));
  THEIR_ID.forEach((v, k) => n.cpu.setU8(RECORD(1) + 0x81 + k, v));
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(1);
  assert.equal(n.queue().type, 0, "the ID is the local hunter's record's");
});

test("in a quest nothing is respawned, and its hunters are drawn in the looks heard", () => {
  const n = netBox();
  n.frames(30);
  n.cpu.setU32(UNIT(1), QUEST_CLASS);
  n.inbox.push(packet(THEIR_ID, [0, 252, 32, 20, 54]));
  n.frames(1);
  assert.equal(n.queue().type, 0);
  assert.deepEqual(n.shown(2), [402, 252, 32, 20, 54]);
  n.cpu.setU32(UNIT(1), LOBBY_CLASS);
  n.frames(1);
  assert.equal(n.queue().type, 0, "back in the hall: the quest's change isn't redrawn");
  n.cpu.setU32(UNITS + 0xc + 4, 0);
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(1);
  assert.equal(n.queue().type, 0, "no local unit: between places, it waits");
  n.cpu.setU32(UNITS + 0xc + 4, UNIT(1));
  n.frames(1);
  assert.equal(n.queue().type, 1, "back in a hall: respawned");
});

test("a first look heard that's the one they joined in respawns nothing; a different one does", () => {
  const n = netBox();
  const member = NET + 0x89c + 0xc8;
  n.cpu.setU8(member + 5, 0x42);
  THEIR_ID.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x81 + k, v));
  const [low, high] = spares([0, 252, 0, 0, 0]);
  low!.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x29 + k, v));
  high!.forEach((v, k) => n.cpu.setU8(member + 0x10 + 0x89 + k, v));
  n.frames(30);
  n.inbox.push(packet(THEIR_ID, [0, 252, 0, 0, 0]));
  n.frames(1);
  assert.equal(n.queue().type, 0, "the member's look: entering a hall respawns nobody");
  n.inbox.push(packet(THEIR_ID, [0, 0, 32, 0, 0]));
  n.frames(1);
  assert.equal(n.queue().type, 1, "changed since");
});

test("a first look heard as none for a hunter who joined in none respawns nothing", () => {
  const n = netBox();
  n.frames(30);
  n.inbox.push(packet(THEIR_ID, null));
  n.frames(1);
  assert.equal(n.queue().type, 0, "no member: joined in none");
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(1);
  assert.equal(n.queue().type, 1, "then a look: respawned");
});

test("a respawn waits while their unit is missing or not a hall hunter, then goes in", () => {
  const n = netBox();
  n.frames(30);
  n.cpu.setU32(UNITS + 0xc + 2 * 4, 0);
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(3);
  assert.equal(n.queue().type, 0, "no unit");
  n.cpu.setU32(UNITS + 0xc + 2 * 4, UNIT(2));
  n.cpu.setU32(UNIT(2), QUEST_CLASS);
  n.frames(3);
  assert.equal(n.queue().type, 0, "another class");
  n.cpu.setU32(UNIT(2), LOBBY_CLASS);
  n.frames(1);
  assert.equal(n.queue().type, 1, "their hall hunter: respawned");
  assert.equal(n.queue().player, 2);
  n.cpu.setU32(QUEUE, 0);
  n.frames(5);
  assert.equal(n.queue().type, 0, "once");
});

test("a look heard for nobody here is done with: a later hunter with the ID isn't respawned", () => {
  const n = netBox();
  n.frames(30);
  const ID = [9, 9, 9, 9, 9, 9, 9, 9];
  n.inbox.push(packet(ID, MIXED));
  n.frames(1);
  assert.equal(n.queue().type, 0);
  ID.forEach((v, k) => n.cpu.setU8(RECORD(2) + 0x81 + k, v));
  n.frames(5);
  assert.equal(n.queue().type, 0, "they spawn in it: their_look has it");
  assert.notEqual(n.shown(2), null);
});

test("the socket closes when the game's net goes down while online stays set, and opens again when it's up", () => {
  const n = netBox();
  n.frames(30);
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(1);
  assert.notEqual(n.shown(2), null);
  n.setLink(2, 4);
  n.frames(1);
  assert.deepEqual(n.deleted, [SOCKET], "going down: closed before the game terms ad hoc");
  assert.equal(n.shown(2), null, "the looks heard forgotten");
  n.setLink(0, 0);
  n.frames(30);
  n.setLink(1, 3);
  n.frames(30);
  assert.equal(n.created.length, 2, "not until it's all up");
  n.setLink(1, 4);
  n.frames(30);
  assert.equal(n.created.length, 4, "up again: opened again");
  assert.deepEqual(n.deleted, [SOCKET], "closed once");
});

test("a receive error other than nothing waiting closes the socket, opened again later", () => {
  const n = netBox();
  n.frames(30);
  assert.equal(n.created.length, 2);
  n.inbox.push(0x80410701, packet(THEIR_ID, MIXED));
  n.frames(1);
  assert.deepEqual(n.deleted, [SOCKET]);
  assert.equal(n.queue().type, 0, "nothing read after it");
  n.frames(30);
  assert.equal(n.created.length, 4, "opened again");
  n.frames(1);
  assert.equal(n.queue().type, 1, "and the packet waiting read");
});

test("8 looks are kept: a ninth hunter's takes the place of the longest unheard", () => {
  const n = netBox();
  n.frames(30);
  const ids = Array.from({ length: 9 }, (_, k) => [0x40 + k, 0, 0, 0, 0, 0, 0, 1]);
  for (const id of ids.slice(0, 8)) {
    n.inbox.push(packet(id, [0, 252, 0, 0, 0]));
    n.frames(1);
  }
  n.inbox.push(packet(ids[0]!, [0, 252, 0, 0, 0])); // the first heard again: now the newest
  n.frames(1);
  n.inbox.push(packet(ids[8]!, [0, 0, 32, 0, 0]));
  n.frames(1);
  const drawnFor = (id: readonly number[]) => {
    id.forEach((v, k) => n.cpu.setU8(RECORD(2) + 0x81 + k, v));
    return n.shown(2);
  };
  assert.deepEqual(drawnFor(ids[8]!), [402, 362, 32, 340, 393], "the ninth");
  assert.deepEqual(drawnFor(ids[0]!), [402, 252, 401, 340, 393], "heard again, kept");
  assert.equal(drawnFor(ids[1]!), null, "the longest unheard, forgotten");
});

test("offline nothing opens; going offline closes the socket and forgets the looks heard", () => {
  const n = netBox({ online: false });
  n.frames(60);
  assert.equal(n.created.length, 0);
  n.setOnline(true);
  n.frames(30);
  n.inbox.push(packet(THEIR_ID, MIXED));
  n.frames(1);
  assert.notEqual(n.shown(2), null);
  n.setOnline(false);
  n.frames(1);
  assert.deepEqual(n.deleted, [SOCKET]);
  assert.equal(n.shown(2), null, "forgotten");
  n.frames(1);
  assert.deepEqual(n.deleted, [SOCKET], "closed once");
  n.cpu.setU32(NET_EXTERNS.rf_net_state, 0);
  n.setOnline(true);
  n.frames(60);
  assert.equal(n.created.length, 2, "no network state: offline");
  n.cpu.setU32(NET_EXTERNS.rf_net_state, STATE);
  n.cpu.setU32(EXTERNS.rf_wardrobe_players, 0);
  n.inbox.push(packet(THEIR_ID, MIXED));
  const said = n.sent.length;
  n.frames(60);
  assert.equal(n.created.length, 4, "the shared socket opens: the net's up");
  assert.equal(n.sent.length, said, "no save loaded: nothing said");
  assert.equal(n.shown(2), null, "nor heard");
});

test("without the net's externs (online play off), the Wardrobe runs nothing on the pad", () => {
  const b = wardrobeBox();
  for (let k = 0; k < 60; k++) b.pad(); // strict: a call to 0 would throw
  assert.deepEqual(
    wardrobeNetExterns({} as never, false).externs,
    Object.fromEntries(Object.keys(NET_EXTERNS).map((name) => [name, 0])),
    "online play off: all 0, and the game isn't searched",
  );
});

for (const name of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(name);
  test(
    `${name}: with online play on, the net's externs are found`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const { externs: net, why } = wardrobeNetExterns(game, true);
      assert.equal(why, undefined);
      for (const [k, v] of Object.entries(net)) assert.notEqual(v, 0, k);
      if (name === "EU") assert.deepEqual(net, { ...NET_EXTERNS, rf_net_online: 0xf7a57c });
    },
  );
}
