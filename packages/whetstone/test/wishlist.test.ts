/**
 * Wishlist (`smithy.wishlist`): Smithy START pinning, wishlist-first list
 * sorting, Smithy 4th bar + START menu full UI (Items & Materials tabs),
 * Weapon Tree SELECT wishlist filter & auto-clear, mid-hunt pickup toast, and
 * Quest Reward screen gold star pips.
 */
import assert from "node:assert/strict";
import { limitForBlobString } from "../src/locale-limits.js";
import { test } from "node:test";
import { HOOK } from "../src/patches/game-hooks.js";
import { rewardColorsObjects } from "../src/patches/reward-colors.js";
import { weaponTreeObjects } from "../src/patches/weapon-tree.js";
import { findWishlistTables, wishlistObjects } from "../src/patches/wishlist.js";
import { BLOB, GAME_TASK, HUD, SAVE, bootBlob } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { RF } from "./save-data.js";

const SAVE_MORE = SAVE + RF.RF_SAVE_DATA! - 2 * RF.RF_SAVE_DATA_BYTES!;
const WL_KIND = SAVE_MORE + 1160;
const WL_FLAGS = SAVE_MORE + 1192;
const WL_ID = SAVE_MORE + 1224;
const WL_AUX = SAVE_MORE + 1288;
const SAVE_EQUIPMENT = SAVE + 0x548;
const SAVE_ITEM_BOX = SAVE + 0x3428;
const SAVE_LIVE_POUCH = SAVE + 0x6aea6;
const SAVE_ZENNY = SAVE + RF.RF_SAVE_ZENNY!;
const SAVE_REWARDS = SAVE + 0x390;

const TOWN = 0x09b0ffc0;
const OBJECT = TOWN + 0x40;
const LIST = OBJECT + 0x6c;
const ARG = 0x08b00000;
const PRINTER = 0x08b10000;
const PAD_OBJ = 0x08b20000;
const CTRL = 0x08b21000;
const CARD_OBJ = 0x08b22000;

/* Stand-in EBOOT tables in RAM. */
const CREATE_WEAPONS = 0x08c00000;
const MELEE_UPGRADE = 0x08c10000;
const RANGED_UPGRADE = 0x08c20000;
const MELEE_VALUES = 0x08c30000;
const RANGED_VALUES = 0x08c40000;
const ARMOR_CREATE = 0x08c50000;
const DECO_CREATE = 0x08c70000;
const ITEM_TABLE = 0x08c80000;
const ARMOR_LEG = 0x08c90000;
const ARMOR_HEAD = 0x08ca0000;
const ARMOR_CHEST = 0x08cb0000;
const ARMOR_ARM = 0x08cc0000;
const ARMOR_WAIST = 0x08cd0000;
const STRINGS = 0x08ce0000;

/* Stub addresses. */
const SMITHY_TASK = 0x09aa1a18;
const SMITHY_DRAW = 0x09a80560;
const SMITHY_DRAW_OVER = 0x09a80968;
const TOWN_DRAW = 0x088346d8;
const TRIGGER = 0x0884fb6c;
const SFX = 0x09a7ba50;
const SOUND = 0x08883988;
const MELEE_NAME = 0x08851540;
const RANGED_NAME = 0x0885156c;
const ITEM_NAME = 0x08851528;
const WEAPON_CLASS = 0x0885cd18;
const CARD_NAME = 0x0885c968;
const TITLE_BAR = 0x08830fac;
const FRAME = 0x0882dca0;
const ZENNY = 0x0883e400;
const WINDOW = 0x0882fc50;
const BOX = 0x0882fa24;
const FILL = 0x0882d8dc;
const PRINT = 0x088920a8;
const ITEM_ICON = 0x0882e500;
const EQUIP_ICON = 0x0882e800;
const HUD_UPDATE = 0x0883f270;
const GAUGES = 0x088405e4;
const CTRL_READ = 0x0890e120;
const PAGES = 0x088b0000;
const ARROWS = 0x088b1000;
/** `rf_add_entry`, which the blob gives its START menu row. */
const ADD_ENTRY = 0x09a71000;
const GEAR_LIST = 0x09aa3d48;
const VIEWER = 0x09aa0000;
const CHOOSE = 0x09aa5000;
const TARGET = 0x09aa5800;
const DECO_LIST = 0x09aa71f8;
const DECO_CHOOSE = 0x09aa8110;
const MENU_WEAPON = 0x09b04e80;
const MENU_ARMOR = 0x09b04e88;
const MENU_DECO = 0x09b04e90;

const PAD_GLOBAL = 0x089cc400;
const HUD_GLOBAL = 0x089dbbec;
const PRINTER_GLOBAL = 0x08a631a8;
const SOUND_GLOBAL = 0x08a631b0;
const CARD_OBJ_GLOBAL = 0x08a631b4;

const BTN_SELECT = 0x0001;
const BTN_START = 0x0008;
const BTN_UP = 0x0010;
const BTN_RIGHT = 0x0020;
const BTN_DOWN = 0x0040;
const BTN_LEFT = 0x0080;
const BTN_L = 0x0100;
const BTN_R = 0x0200;
const BTN_TRIANGLE = 0x1000;
const BTN_CIRCLE = 0x2000;
const BTN_CROSS = 0x4000;

function writeCString(cpu: Cpu, addr: number, text: string) {
  for (let i = 0; i < text.length; i++) cpu.setU8(addr + i, text.charCodeAt(i));
  cpu.setU8(addr + text.length, 0);
}

function readCString(cpu: Cpu, addr: number): string {
  const out: number[] = [];
  for (let i = 0; i < 96; i++) {
    const b = cpu.u8(addr + i);
    if (!b) break;
    out.push(b);
  }
  return Buffer.from(out).toString("utf8");
}

function writeCreateEntry(
  cpu: Cpu,
  base: number,
  index: number,
  boxKind: number,
  id: number,
  mats: [number, number][],
) {
  const off = base + index * 26;
  cpu.setU8(off, boxKind);
  cpu.setU16(off + 2, id);
  for (let k = 0; k < 4; k++) {
    const [item, amt] = mats[k] ?? [0, 0];
    cpu.setU16(off + 4 + k * 4, item);
    cpu.setU16(off + 6 + k * 4, amt);
  }
}

function writeUpgradeEntry(cpu: Cpu, base: number, id: number, mats: [number, number][]) {
  const off = base + id * 28;
  for (let k = 0; k < 4; k++) {
    const [item, amt] = mats[k] ?? [0, 0];
    cpu.setU16(off + k * 4, item);
    cpu.setU16(off + 2 + k * 4, amt);
  }
}

interface Harness {
  cpu: Cpu;
  prints: string[];
  /** Where each was printed. */
  xs: number[];
  fills: { x: number; y: number; w: number; h: number; rgb: number }[];
  sfx: number[];
  setTrigger: (buttons: number) => void;
  setQuest: (inQuest: boolean) => void;
  callMenu: (game: number, a0?: number) => { handled: number; result: number };
  questTick: () => void;
  hudDraw: () => void;
  padFrame: (buttons?: number) => void;
  /** Wishlist picked on the START menu. */
  pickEntry: () => void;
  hookAddr: (name: string) => number;
}

function makeHarness(
  extraObjects: ReturnType<typeof wishlistObjects> = [],
  extraExterns: Record<string, number> = {},
): Harness {
  let trig = 0;
  const prints: string[] = [];
  const xs: number[] = [];
  const fills: { x: number; y: number; w: number; h: number; rgb: number }[] = [];
  const sfx: number[] = [];
  const itemNames = new Map<number, string>([
    [10, "Rathalos Ruby"],
    [11, "Rathalos Scale+"],
    [12, "Firecell Stone"],
    [13, "Carbalite Ore"],
    [950, "Artisan Jewel"],
  ]);
  const weaponNames = new Map<number, string>([
    [5, "Rathalos Firesword"],
    [6, "Red Wing"],
  ]);
  const armorNames = new Map<string, string>([
    ["1:7", "Rathalos Soul Helm"],
    ["3:9", "Ceanataur Braces S"],
  ]);
  const stringAddrs = new Map<string, number>();
  let nextStr = STRINGS;

  const externs: Record<string, number> = {
    rf_tree_smithy: SMITHY_TASK,
    rf_tree_draw: SMITHY_DRAW,
    rf_tree_draw_over: SMITHY_DRAW_OVER,
    rf_tree_trigger: TRIGGER,
    rf_tree_pad: PAD_GLOBAL,
    rf_tree_sfx: SFX,
    rf_tree_hud: HUD_GLOBAL,
    rf_tree_class: WEAPON_CLASS,
    rf_tree_create: CREATE_WEAPONS,
    rf_tree_melee_upgrade: MELEE_UPGRADE,
    rf_tree_ranged_upgrade: RANGED_UPGRADE,
    rf_tree_melee_values: MELEE_VALUES,
    rf_tree_ranged_values: RANGED_VALUES,
    rf_tree_melee_name: MELEE_NAME,
    rf_tree_ranged_name: RANGED_NAME,
    rf_tree_item_name: ITEM_NAME,
    rf_tree_title_bar: TITLE_BAR,
    rf_tree_frame: FRAME,
    rf_tree_zenny: ZENNY,
    rf_add_entry: ADD_ENTRY,
    rf_tree_pages: PAGES,
    rf_arrows: ARROWS,
    rf_tree_list: GEAR_LIST,
    rf_tree_viewer: VIEWER,
    rf_tree_choose: CHOOSE,
    rf_tree_target: TARGET,
    rf_wl_deco_list: DECO_LIST,
    rf_wl_deco_choose: DECO_CHOOSE,
    rf_wl_menu_weapon: MENU_WEAPON,
    rf_wl_menu_armor: MENU_ARMOR,
    rf_wl_menu_deco: MENU_DECO,
    rf_new_armor_create: ARMOR_CREATE,
    rf_card_name: CARD_NAME,
    rf_card_name_object: CARD_OBJ_GLOBAL,
    rf_wl_deco_create: DECO_CREATE,
    rf_wl_item_table: ITEM_TABLE,
    rf_wl_armor_leg: ARMOR_LEG,
    rf_wl_armor_head: ARMOR_HEAD,
    rf_wl_armor_chest: ARMOR_CHEST,
    rf_wl_armor_arm: ARMOR_ARM,
    rf_wl_armor_waist: ARMOR_WAIST,
    rf_wl_town_draw: TOWN_DRAW,
    rf_printer: PRINTER_GLOBAL,
    rf_print: PRINT,
    rf_window: WINDOW,
    rf_box: BOX,
    rf_fill: FILL,
    rf_item_icon: ITEM_ICON,
    rf_equipment_icon: EQUIP_ICON,
    rf_pad: PAD_GLOBAL,
    rf_sound: SOUND,
    rf_sound_object: SOUND_GLOBAL,
    rf_game_task: GAME_TASK,
    ...extraExterns,
  };

  const g = bootBlob({
    objects: [...wishlistObjects(), ...extraObjects],
    externs,
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.hud, target: GAUGES },
        { hook: HOOK.pad, target: CTRL_READ },
      ],
    },
    stubs: [
      HUD_UPDATE,
      GAUGES,
      CTRL_READ,
      SMITHY_TASK,
      SMITHY_DRAW,
      SMITHY_DRAW_OVER,
      TOWN_DRAW,
      TITLE_BAR,
      FRAME,
      ZENNY,
      WINDOW,
      BOX,
      ITEM_ICON,
      EQUIP_ICON,
      SOUND,
      PAGES,
      ARROWS,
      GEAR_LIST,
      VIEWER,
      CHOOSE,
      TARGET,
      DECO_LIST,
      DECO_CHOOSE,
    ],
  });
  const { cpu } = g;

  const intern = (s: string) => {
    let a = stringAddrs.get(s);
    if (a === undefined) {
      a = nextStr;
      writeCString(cpu, a, s);
      nextStr += s.length + 1;
      stringAddrs.set(s, a);
    }
    return a;
  };

  cpu.setU32(PAD_GLOBAL, PAD_OBJ);
  cpu.setU32(HUD_GLOBAL, HUD);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(SOUND_GLOBAL, 0x08b23000);
  cpu.setU32(CARD_OBJ_GLOBAL, CARD_OBJ);

  /* Populate sample recipes and prices:
   * - Weapon melee id=5 (Rathalos Firesword): price 70000 (fee 35000)
   *     improve: 1x Ruby(10), 3x Firecell(12)
   *     create entry 2: 2x Ruby(10), 4x Scale+(11)
   * - Armor head id=7 (create entry 4, Rathalos Soul Helm): price 25000 (fee 12500)
   *     create: 1x Ruby(10), 4x Scale+(11)
   * - Armor arms id=9 (create entry 8, Ceanataur Braces S): price 30000 (fee 15000)
   *     create: 10x Carbalite Ore(13)
   * - Decoration item=950 (create entry 3, Artisan Jewel): price 6000 (fee 3000)
   *     create: 2x Firecell(12)
   */
  cpu.setU32(MELEE_VALUES + 5 * 24 + 4, 70000);
  writeUpgradeEntry(cpu, MELEE_UPGRADE, 5, [
    [10, 1],
    [12, 3],
  ]);
  writeCreateEntry(cpu, CREATE_WEAPONS, 2, 5, 5, [
    [10, 2],
    [11, 4],
  ]);

  cpu.setU32(ARMOR_HEAD + 7 * 40 + 8, 25000);
  writeCreateEntry(cpu, ARMOR_CREATE, 4, 1, 7, [
    [10, 1],
    [11, 4],
  ]);

  cpu.setU32(ARMOR_ARM + 9 * 40 + 8, 30000);
  writeCreateEntry(cpu, ARMOR_CREATE, 8, 3, 9, [[13, 10]]);

  cpu.setU32(ITEM_TABLE + 950 * 24 + 12, 6000);
  writeCreateEntry(cpu, DECO_CREATE, 3, 0, 950, [[12, 2]]);

  cpu.setU32(SAVE_ZENNY, 50000);

  cpu.native.set(TRIGGER, () => trig);
  cpu.native.set(SFX, (c) => {
    sfx.push(c.reg[5]!);
    return 0;
  });
  cpu.native.set(ITEM_NAME, (c) => intern(itemNames.get(c.reg[5]!) ?? `Item${c.reg[5]}`));
  cpu.native.set(MELEE_NAME, (c) => intern(weaponNames.get(c.reg[5]!) ?? `Melee${c.reg[5]}`));
  cpu.native.set(RANGED_NAME, (c) => intern(`Ranged${c.reg[5]}`));
  // Ranged weapon 4 is a Light Bowgun (5), the others bows (10).
  cpu.native.set(WEAPON_CLASS, (c) => (c.reg[5] !== 6 ? 0 : c.reg[6] === 4 ? 5 : 10));
  cpu.native.set(CARD_NAME, (c) => {
    const key = `${c.reg[5]}:${c.reg[6]}`;
    return intern(armorNames.get(key) ?? `Armor${key}`);
  });
  cpu.native.set(PRINT, (c) => {
    const fmt = readCString(c, c.reg[7]!);
    xs.push(c.reg[5]!);
    prints.push(fmt === "%s" ? readCString(c, c.reg[8]!) : fmt);
    return 0;
  });
  cpu.native.set(FILL, (c) => {
    const rgb = (c.reg[9]! << 16) | (c.reg[10]! << 8) | c.reg[11]!;
    fills.push({ x: c.reg[5]!, y: c.reg[6]!, w: c.reg[7]!, h: c.reg[8]!, rgb });
    return 0;
  });

  let entry = 0;
  cpu.native.set(ADD_ENTRY, (c) => {
    entry = c.reg[5]!;
    return 0;
  });

  g.init();

  const callMenu = (game: number, a0 = OBJECT) => {
    cpu.setU32(ARG + 0, a0);
    cpu.setU32(ARG + 4, 0);
    cpu.setU32(ARG + 8, 0);
    cpu.setU32(ARG + 12, 0);
    cpu.setU32(ARG + 16, 0);
    cpu.setU32(ARG + 20, 0);
    cpu.setU32(ARG + 24, 0);
    cpu.setU32(ARG + 28, game);
    cpu.setU32(ARG + 32, 0);
    cpu.setU32(ARG + 36, 0);
    cpu.call(g.symbol("rf_hook8"), [ARG]);
    return { handled: cpu.u32(ARG + 32), result: cpu.u32(ARG + 36) };
  };

  const setQuest = (inQuest: boolean) => {
    const tag = inQuest ? "game_tas" : "\0\0\0\0\0\0\0\0";
    for (let i = 0; i < 8; i++) cpu.setU8(GAME_TASK + 0x20 + i, tag.charCodeAt(i));
  };

  return {
    cpu,
    prints,
    xs,
    fills,
    sfx,
    setTrigger: (b) => {
      trig = b;
    },
    setQuest,
    callMenu,
    questTick: () => cpu.call(g.symbol("rf_hook0"), [HUD]),
    hudDraw: () => cpu.call(g.symbol("rf_hook1"), [HUD]),
    padFrame: (buttons = 0) => {
      cpu.setU32(CTRL + 4, buttons);
      cpu.call(g.symbol("rf_hook2"), [CTRL]);
    },
    pickEntry: () => cpu.call(cpu.u32(entry + 8), []),
    hookAddr: (name) => g.symbol(name),
  };
}

function setBoxItem(cpu: Cpu, slot: number, item: number, amt: number) {
  cpu.setU16(SAVE_ITEM_BOX + slot * 4, item);
  cpu.setU16(SAVE_ITEM_BOX + slot * 4 + 2, amt);
}

function setLivePouchItem(cpu: Cpu, slot: number, item: number, amt: number) {
  cpu.setU16(SAVE_LIVE_POUCH + slot * 4, item);
  cpu.setU16(SAVE_LIVE_POUCH + slot * 4 + 2, amt);
}

function writeSmithyRow(
  cpu: Cpu,
  index: number,
  price: number,
  kind: number,
  id: number,
  entry: number,
) {
  const off = LIST + index * 16;
  cpu.setU32(off + 0, price);
  cpu.setU16(off + 10, kind);
  cpu.setU16(off + 12, id);
  cpu.setU16(off + 14, entry);
}

test("wishlist: START pins and unpins armor in Create Armor and sorts wishlisted rows first on entry", () => {
  const h = makeHarness();
  const { cpu } = h;

  // Set up Create Armor list with 2 pieces: row 0 = entry 8 (arms), row 1 = entry 4 (helm).
  cpu.setU8(OBJECT + 0x20, 2); // SMITHY_TASK_RUNNING
  cpu.setU8(OBJECT + 0x21, 6); // SMITHY_STEP_LIST
  cpu.setU8(OBJECT + 0x23, 2);
  cpu.setU8(OBJECT + 0x24, 1); // Armorcraft
  cpu.setU8(OBJECT + 0x25, 0); // Create
  cpu.setU32(OBJECT + 0x18, 6); // slid in
  cpu.setU32(OBJECT + 0x10, LIST);
  cpu.setU32(OBJECT + 0x48, 2);
  cpu.setU32(OBJECT + 0x40, 1); // cursor on row 1 (entry 4 = Rathalos Soul Helm)
  writeSmithyRow(cpu, 0, 15000, 3, 9, 8);
  writeSmithyRow(cpu, 1, 12500, 1, 7, 4);

  // Press START to pin entry 4.
  h.setTrigger(BTN_START);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_KIND), 3); // WL_ARMOR
  assert.equal(cpu.u8(WL_FLAGS), 1); // head
  assert.equal(cpu.u16(WL_ID), 7);
  assert.equal(cpu.u16(WL_AUX), 4);
  assert.equal(h.sfx.at(-1), 0); // confirm

  // Draw over should stamp gold star pixels (0xffd21e) for row 1.
  h.fills.length = 0;
  h.callMenu(SMITHY_DRAW_OVER);
  assert.ok(h.fills.some((f) => f.rgb === 0xffd21e));

  // Leave list (step 3) and re-enter Create Armor list: row 1 (wishlisted) must sort to row 0!
  h.setTrigger(0);
  cpu.setU8(OBJECT + 0x21, 3);
  h.callMenu(SMITHY_TASK);
  cpu.setU8(OBJECT + 0x21, 6);
  writeSmithyRow(cpu, 0, 15000, 3, 9, 8);
  writeSmithyRow(cpu, 1, 12500, 1, 7, 4);
  h.callMenu(SMITHY_TASK);
  h.callMenu(SMITHY_DRAW);
  assert.equal(cpu.u16(LIST + 14), 4, "wishlisted armor moved to top row");
  assert.equal(cpu.u16(LIST + 16 + 14), 8, "other armor moved below it");

  // Crafting the wishlisted piece auto-removes it when equipment box gains it after step 8.
  cpu.setU32(OBJECT + 0x40, 0);
  h.setTrigger(BTN_CROSS);
  h.callMenu(SMITHY_TASK); // arms watch
  cpu.setU8(OBJECT + 0x21, 8); // STEP_ASK
  h.setTrigger(0);
  h.callMenu(SMITHY_TASK);
  // Put crafted helmet into equipment box slot 0 and return to step 6.
  cpu.setU8(SAVE_EQUIPMENT + 0, 1);
  cpu.setU8(SAVE_EQUIPMENT + 1, 1);
  cpu.setU16(SAVE_EQUIPMENT + 2, 7);
  cpu.setU8(OBJECT + 0x21, 6);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_KIND), 0, "crafted armor cleared from wishlist");
});

test("wishlist: Smithy 4th bar opens UI with Items and aggregated Materials tabs, qty/recipe toggles, and remove", () => {
  const h = makeHarness();
  const { cpu } = h;

  // Give hunter 1 Ruby, 4 Scale+, 2 Firecell Stone in box.
  setBoxItem(cpu, 0, 10, 1);
  setBoxItem(cpu, 1, 11, 4);
  setBoxItem(cpu, 2, 12, 2);

  // Seed 3 wishlist entries directly via C helpers:
  // 0: Rathalos Soul Helm (armor head id=7, entry=4) -> needs 1 Ruby, 4 Scale+ -> READY!
  // 1: Rathalos Firesword (melee id=5, improve) -> needs 1 Ruby, 3 Firecell -> 1/2
  // 2: Artisan Jewel (deco id=950, entry=3, qty=1) -> needs 2 Firecell -> READY!
  cpu.setU8(WL_KIND + 0, 3);
  cpu.setU8(WL_FLAGS + 0, 1);
  cpu.setU16(WL_ID + 0, 7);
  cpu.setU16(WL_AUX + 0, 4);
  cpu.setU8(WL_KIND + 1, 1);
  cpu.setU8(WL_FLAGS + 1, 0);
  cpu.setU16(WL_ID + 2, 5);
  cpu.setU16(WL_AUX + 2, 0);
  cpu.setU8(WL_KIND + 2, 4);
  cpu.setU8(WL_FLAGS + 2, 1);
  cpu.setU16(WL_ID + 4, 950);
  cpu.setU16(WL_AUX + 4, 3);

  // Open Wishlist from Smithy 1st menu row 3.
  cpu.setU8(OBJECT + 0x20, 2);
  cpu.setU8(OBJECT + 0x21, 1); // STEP_MENU1
  cpu.setU8(OBJECT + 0x23, 2);
  cpu.setU8(OBJECT + 0x24, 3); // row 3 = Wishlist
  h.setTrigger(BTN_CROSS);
  const res = h.callMenu(SMITHY_TASK);
  assert.equal(res.handled, 1);
  assert.ok(h.prints.includes("Wishlist 3/32"));
  assert.ok(h.prints.includes("Rathalos Soul Helm"));
  assert.ok(h.prints.includes("READY"));

  // Move down to Firesword and press △ to switch Improve -> Create (entry 2).
  h.prints.length = 0;
  h.setTrigger(BTN_DOWN);
  h.callMenu(SMITHY_TASK);
  h.setTrigger(BTN_TRIANGLE);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_FLAGS + 1), 1, "weapon toggled from Improve to Create");
  assert.equal(cpu.u16(WL_AUX + 2), 2);

  // Toggle back to Improve so combined materials include Ruby (need 2, have 1) and Firecell (need 5, have 2).
  h.setTrigger(BTN_TRIANGLE);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_FLAGS + 1), 0);

  // Move down to Artisan Jewel and press △ to bump qty 1 -> 2.
  h.setTrigger(BTN_DOWN);
  h.callMenu(SMITHY_TASK);
  h.setTrigger(BTN_TRIANGLE);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_FLAGS + 2), 2, "decoration quantity incremented to 2");

  // Press R to switch to Materials tab: total Firecell needed = 3 + 4 = 7 (have 2), Ruby = 2 (have 1).
  h.prints.length = 0;
  h.xs.length = 0;
  h.setTrigger(BTN_R);
  h.callMenu(SMITHY_TASK);
  assert.ok(h.prints.includes("1/2"), "Ruby summed across Helm + Firesword as 1/2");
  assert.ok(h.prints.includes("2/7"), "Firecell summed across Firesword + Jewel x2 as 2/7");
  assert.ok(h.prints.includes("4/4"), "Scale+ shown as met 4/4");
  // With the tabs' and the count's longest translations, the count starts right of R's icon.
  const limit = (word: string) => limitForBlobString("wishlist.o", word).maxCols;
  const longer = limit("Items") - "Items".length + limit("Mats") - "Mats".length;
  const iconEnd = h.xs[h.prints.indexOf("~B05")]! + 12 + longer * 6;
  const short = h.prints.findIndex((p) => p.endsWith(" short"));
  const countEnd = h.xs[short]! + h.prints[short]!.length * 6;
  assert.ok(
    iconEnd <= countEnd - ("99".length + limit(" short")) * 6,
    `R's icon ends at ${iconEnd}`,
  );

  // Press SELECT to filter Missing Only: Scale+ (4/4) disappears.
  h.prints.length = 0;
  h.setTrigger(BTN_SELECT);
  h.callMenu(SMITHY_TASK);
  assert.ok(!h.prints.includes("4/4"), "completed material hidden in Missing Only filter");
  assert.ok(h.prints.includes("1/2"));

  // Press L back to Items tab and SELECT to remove entry 0 (Rathalos Soul Helm).
  h.setTrigger(BTN_L);
  h.callMenu(SMITHY_TASK);
  h.prints.length = 0;
  h.setTrigger(BTN_SELECT);
  h.callMenu(SMITHY_TASK);
  assert.ok(h.prints.includes("Remove from the wishlist?"));
  assert.equal(cpu.u8(WL_KIND + 0), 3, "asks before it removes");

  // ○ is No: the entry stays and the list is still open.
  h.prints.length = 0;
  h.setTrigger(BTN_CIRCLE);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_KIND + 0), 3);
  assert.ok(h.prints.includes("Rathalos Soul Helm"));
  assert.ok(!h.prints.includes("Remove from the wishlist?"));

  // × is Yes.
  h.setTrigger(BTN_SELECT);
  h.callMenu(SMITHY_TASK);
  h.setTrigger(BTN_CROSS);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_KIND + 0), 1, "second entry shifted into slot 0");
  assert.equal(cpu.u8(WL_KIND + 2), 0, "last slot cleared");

  // Press ○ to close.
  h.setTrigger(BTN_CIRCLE);
  h.callMenu(SMITHY_TASK);
  assert.equal(h.cpu.u32(BLOB), 0x31554652); // sanity check blob still intact
});

test("wishlist: a material's Used by lists seven entries, or six and how many more", () => {
  for (const [entries, listed, more] of [
    [7, 7, undefined],
    [8, 6, "+2 more"],
    [32, 6, "+26 more"],
  ] as const) {
    const h = makeHarness();
    const { cpu } = h;
    for (let k = 0; k < entries; k++) {
      writeUpgradeEntry(cpu, MELEE_UPGRADE, 100 + k, [[13, k + 1]]);
      cpu.setU8(WL_KIND + k, 1);
      cpu.setU16(WL_ID + k * 2, 100 + k);
    }
    cpu.setU8(OBJECT + 0x20, 2);
    cpu.setU8(OBJECT + 0x21, 1);
    cpu.setU8(OBJECT + 0x23, 2);
    cpu.setU8(OBJECT + 0x24, 3);
    h.setTrigger(BTN_CROSS);
    h.callMenu(SMITHY_TASK);
    h.prints.length = 0;
    h.setTrigger(BTN_R);
    h.callMenu(SMITHY_TASK);
    assert.equal(h.prints.filter((p) => /^Melee1\d\d$/.test(p)).length, listed);
    assert.equal(
      h.prints.find((p) => p.endsWith(" more")),
      more,
    );
  }
});

test("wishlist: mid-hunt pickup toast fires when a needed material increases and shows Ready when met", () => {
  const MIDDLE = 0x0933f000;
  const SONGS = MIDDLE + 8;
  const h = makeHarness([], { rf_show_items_top: MIDDLE, rf_horn_songs_open: SONGS });
  const { cpu } = h;
  let middle = 0;
  let songs = 0;
  cpu.native.set(SONGS, () => songs);
  cpu.native.set(MIDDLE, () => middle);
  h.setQuest(true);

  // Pin Rathalos Soul Helm: needs 1 Ruby(10) and 4 Scale+(11). Hunter starts with 0 Ruby, 4 Scale+.
  cpu.setU8(WL_KIND + 0, 3);
  cpu.setU8(WL_FLAGS + 0, 1);
  cpu.setU16(WL_ID + 0, 7);
  cpu.setU16(WL_AUX + 0, 4);
  setBoxItem(cpu, 0, 11, 4);

  // First quest frame seeds tracker; no toast yet.
  h.questTick();
  h.prints.length = 0;
  h.hudDraw();
  assert.equal(h.prints.length, 0);

  // Hunter carves 1 Rathalos Ruby into the live quest pouch (W); advance 6 ticks to trigger check.
  setLivePouchItem(cpu, 0, 10, 1);
  for (let i = 0; i < 6; i++) h.questTick();

  h.prints.length = 0;
  h.fills.length = 0;
  h.hudDraw();
  assert.ok(h.prints.includes("Rathalos Ruby"), "toast prints picked-up material name");
  assert.ok(h.prints.includes("1/1"), "toast prints live progress");
  assert.ok(h.prints.includes("Ready: Rathalos Soul Helm"), "toast announces newly craftable gear");
  assert.ok(
    h.fills.some((f) => f.rgb === 0xffd21e),
    "toast draws gold star",
  );
  const lowest = () => Math.max(...h.fills.filter((f) => f.rgb === 0xffd21e).map((f) => f.y));
  const corner = lowest();
  middle = 200;
  h.fills.length = 0;
  h.hudDraw();
  // Its bottom from 238 to 198, over an item bar in the middle.
  assert.equal(corner - lowest(), 40);
  // A gunner's ammo is over the bar, and the toast over that.
  middle = 184;
  h.fills.length = 0;
  h.hudDraw();
  assert.equal(corner - lowest(), 56);
  // With L their list takes the room, or a horn's songs do: the toast waits, however long that is.
  for (const [top, open] of [
    [122, 0],
    [0, 1],
  ] as const) {
    [middle, songs] = [top, open];
    h.fills.length = 0;
    for (let i = 0; i < 400; i++) (h.hudDraw(), h.questTick());
    assert.equal(h.fills.length, 0);
  }
  [middle, songs] = [184, 0];
  h.hudDraw();
  assert.equal(corner - lowest(), 56, "and shows once they're closed");
  for (let i = 0; i < 200; i++) (h.hudDraw(), h.questTick());
  h.fills.length = 0;
  h.hudDraw();
  assert.equal(h.fills.length, 0, "then goes when its time is up");
});

test("wishlist: Quest Reward screen stamps gold star on needed rewards and draws hover Wishlist box", () => {
  const h = makeHarness();
  const { cpu } = h;
  h.setQuest(true);

  // Pin Rathalos Firesword (improve): needs 1 Ruby(10), 3 Firecell(12). Hunter has 0 Ruby, 3 Firecell.
  cpu.setU8(WL_KIND + 0, 1);
  cpu.setU8(WL_FLAGS + 0, 0);
  cpu.setU16(WL_ID + 0, 5);
  setBoxItem(cpu, 0, 12, 3);

  // Put Ruby (item 10, qty 1) in reward slot 2 and Firecell (already met) in slot 3.
  cpu.setU16(SAVE_REWARDS + 2 * 4, 10);
  cpu.setU16(SAVE_REWARDS + 2 * 4 + 2, 1);
  cpu.setU16(SAVE_REWARDS + 3 * 4, 12);
  cpu.setU16(SAVE_REWARDS + 3 * 4 + 2, 1);

  cpu.setU8(HUD + 0x120a, 1); // STATE_TAKE
  cpu.setU8(HUD + 0x120c, 2); // hovering slot 2 (Ruby)

  h.prints.length = 0;
  h.fills.length = 0;
  const drawRewards = h.hookAddr("rf_wishlist_draw_rewards");
  cpu.call(drawRewards, [HUD, SAVE_REWARDS, 2, 0xff]);

  // Gold star stamped at top-right of slot 2: x = 0xe8 + 2*0x1c + 0x16 - 8 = 0x12e (302), y = 0x2c + 1 = 45.
  assert.ok(
    h.fills.some((f) => f.rgb === 0xffd21e && f.x >= 302 && f.x <= 309 && f.y >= 45 && f.y <= 52),
    "gold star stamped on needed reward cell",
  );
  // Slot 3 (Firecell, already met 3/3) should NOT get a star at x = 0xe8 + 3*0x1c + 0x16 - 8 = 330.
  assert.ok(
    !h.fills.some((f) => f.rgb === 0xffd21e && f.x >= 330 && f.x <= 337 && f.y >= 45 && f.y <= 52),
    "met material does not get a reward star",
  );
  assert.ok(h.prints.includes("Wishlist: 0+1/1"), "hover box shows live Wishlist progress");
});

test("wishlist: 32-entry cap refuses the 33rd weapon pin cleanly", () => {
  const h = makeHarness();
  const toggle = h.hookAddr("rf_wishlist_toggle_weapon");
  for (let id = 1; id <= 32; id++) {
    assert.equal(h.cpu.call(toggle, [0, id, -1]), 1);
  }
  assert.equal(h.cpu.call(toggle, [0, 33, -1]) | 0, -1, "33rd entry refused");
  // Unpinning id=5 frees a slot so id=33 fits.
  assert.equal(h.cpu.call(toggle, [0, 5, -1]), 0);
  assert.equal(h.cpu.call(toggle, [0, 33, -1]), 1);
});

test("wishlist: Create Decoration pins with START, sorts wishlisted first, and decrements qty on craft", () => {
  const h = makeHarness();
  const { cpu } = h;

  // Set up Decorations Create list: row 0 = item 951 (unpinned), row 1 = item 950 (Artisan Jewel).
  cpu.setU8(OBJECT + 0x20, 2); // SMITHY_TASK_RUNNING
  cpu.setU8(OBJECT + 0x21, 6);
  cpu.setU8(OBJECT + 0x23, 3); // SMITHY_DECORATIONS
  cpu.setU8(OBJECT + 0x25, 0); // Create Decoration
  cpu.setU8(OBJECT + 0x29, 3); // S_DRAWN_LIST
  cpu.setU32(OBJECT + 0x18, 6); // slid in
  cpu.setU32(OBJECT + 0x10, LIST);
  cpu.setU32(OBJECT + 0x48, 2);
  cpu.setU32(OBJECT + 0x40, 1);
  writeSmithyRow(cpu, 0, 1000, 0, 951, 0);
  writeSmithyRow(cpu, 1, 3000, 0, 950, 3);

  // Pin item 950 with START.
  h.setTrigger(BTN_START);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_KIND), 4); // WL_DECO
  assert.equal(cpu.u8(WL_FLAGS), 1); // qty = 1
  assert.equal(cpu.u16(WL_ID), 950);
  assert.equal(cpu.u16(WL_AUX), 3);

  // Bump qty to 2 so crafting 1 decrements rather than removes.
  cpu.setU8(WL_FLAGS, 2);

  // Leave and re-enter Decorations screen: wishlisted item 950 sorts to row 0!
  h.setTrigger(0);
  cpu.setU8(OBJECT + 0x23, 2);
  h.callMenu(SMITHY_TASK);
  cpu.setU8(OBJECT + 0x23, 3);
  writeSmithyRow(cpu, 0, 1000, 0, 951, 0);
  writeSmithyRow(cpu, 1, 3000, 0, 950, 3);
  h.callMenu(SMITHY_TASK);
  h.callMenu(SMITHY_DRAW);
  assert.equal(cpu.u16(LIST + 12), 950, "wishlisted decoration moved to top row");

  // Confirm crafting 1 decoration across a non-8 confirmation step -> box gains 1 -> qty decrements 2 -> 1.
  cpu.setU32(OBJECT + 0x40, 0);
  h.setTrigger(BTN_CROSS);
  h.callMenu(SMITHY_TASK);
  cpu.setU8(OBJECT + 0x21, 12); // Decorations confirmation step (not STEP_ASK == 8)
  cpu.setU8(OBJECT + 0x29, 5);
  h.setTrigger(0);
  h.callMenu(SMITHY_TASK);
  setBoxItem(cpu, 0, 950, 1);
  cpu.setU8(OBJECT + 0x21, 6);
  cpu.setU8(OBJECT + 0x29, 3);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_KIND), 4);
  assert.equal(cpu.u8(WL_FLAGS), 1, "crafting 1 decoration decrements wanted count from 2 to 1");

  // Dual-recipe decoration pins the exact create entry in row + L_ENTRY.
  writeCreateEntry(cpu, DECO_CREATE, 7, 0, 950, [[13, 4]]);
  cpu.setU8(WL_KIND, 0);
  writeSmithyRow(cpu, 0, 3000, 0, 950, 7);
  cpu.setU32(OBJECT + 0x40, 0);
  h.setTrigger(BTN_START);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u16(WL_AUX), 7, "pins exact alt decoration create entry from row + L_ENTRY");
});

test("wishlist: Improve Weapon targets pin with START and auto-clear on craft", () => {
  const h = makeHarness();
  const { cpu } = h;

  cpu.setU8(OBJECT + 0x20, 2); // SMITHY_TASK_RUNNING
  cpu.setU8(OBJECT + 0x21, 7); // STEP_TARGETS
  cpu.setU8(OBJECT + 0x23, 2);
  cpu.setU8(OBJECT + 0x24, 0); // Weaponcraft
  cpu.setU8(OBJECT + 0x25, 1); // Improve
  cpu.setU32(OBJECT + 0x18, 6);
  cpu.setU32(OBJECT + 0x10, LIST);
  cpu.setU32(OBJECT + 0x48, 1);
  cpu.setU32(OBJECT + 0x40, 0);
  writeSmithyRow(cpu, 0, 35000, 5, 5, 0); // melee id 5 (Rathalos Firesword)

  h.setTrigger(BTN_START);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_KIND), 1); // WL_MELEE
  assert.equal(cpu.u8(WL_FLAGS), 0); // improve recipe
  assert.equal(cpu.u16(WL_ID), 5);

  // Confirm improvement -> step 8 -> box gains weapon -> back to step 7 clears wishlist.
  h.setTrigger(BTN_CROSS);
  h.callMenu(SMITHY_TASK);
  cpu.setU8(OBJECT + 0x21, 8);
  h.setTrigger(0);
  h.callMenu(SMITHY_TASK);
  cpu.setU8(SAVE_EQUIPMENT + 0, 1);
  cpu.setU8(SAVE_EQUIPMENT + 1, 5);
  cpu.setU16(SAVE_EQUIPMENT + 2, 5);
  cpu.setU8(OBJECT + 0x21, 7);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_KIND), 0, "improved weapon cleared from wishlist");
});

test("wishlist: a bow's Improve list pins with START, a bowgun's levels and parts don't", () => {
  for (const [id, pins] of [
    [4, false],
    [14, true],
  ] as const) {
    const { cpu, setTrigger, callMenu } = makeHarness();
    cpu.setU8(OBJECT + 0x20, 2);
    cpu.setU8(OBJECT + 0x21, 7); // STEP_TARGETS
    cpu.setU8(OBJECT + 0x23, 2);
    cpu.setU8(OBJECT + 0x24, 0);
    cpu.setU8(OBJECT + 0x25, 1);
    cpu.setU32(OBJECT + 0x18, 6);
    cpu.setU32(OBJECT + 0x10, LIST);
    cpu.setU32(OBJECT + 0x48, 1);
    cpu.setU32(OBJECT + 0x40, 0);
    writeSmithyRow(cpu, 0, 240, 6, id, 0);
    setTrigger(BTN_START);
    callMenu(SMITHY_TASK);
    assert.equal(cpu.u8(WL_KIND), pins ? 2 : 0);
  }
});

test("wishlist: weapon-tree + reward-colors link cleanly with wishlist without undefined symbols", () => {
  assert.ok(weaponTreeObjects().length > 0);
  assert.ok(rewardColorsObjects().length > 0);
  assert.equal(
    findWishlistTables({ eboot: Buffer.alloc(16), resolver: undefined }),
    "the EBOOT isn't an ELF",
  );
});

test("wishlist: mid-hunt toast reads rf_pouch_live at default 24 slots and ignores stale counts after mutation", () => {
  const POUCH_LIVE_FN = 0x08b30000;
  const POUCH_SIZE_FN = 0x08b30010;
  const MOVED_POUCH = SAVE + RF.RF_SAVE_DATA! + 3466;
  const h = makeHarness([], { rf_pouch_live: POUCH_LIVE_FN, rf_pouch_size: POUCH_SIZE_FN });
  const { cpu } = h;
  cpu.native.set(POUCH_LIVE_FN, () => MOVED_POUCH);
  cpu.native.set(POUCH_SIZE_FN, () => 24);
  h.setQuest(true);

  // Pin entry 0 (Rathalos Soul Helm: 1 Ruby, 4 Scale+) and entry 1 (Ceanataur Braces S: 10 Carbalite).
  cpu.setU8(WL_KIND + 0, 3);
  cpu.setU8(WL_FLAGS + 0, 1);
  cpu.setU16(WL_ID + 0, 7);
  cpu.setU16(WL_AUX + 0, 4);
  cpu.setU8(WL_KIND + 1, 3);
  cpu.setU8(WL_FLAGS + 1, 3);
  cpu.setU16(WL_ID + 2, 9);
  cpu.setU16(WL_AUX + 2, 8);
  setBoxItem(cpu, 0, 11, 4);
  setBoxItem(cpu, 1, 13, 5); // 5/10 Carbalite Ore

  // Seed tracker.
  h.questTick();

  // Pick up 1 Ruby into the moved 24-slot pouch -> fires toast!
  cpu.setU16(MOVED_POUCH + 0, 10);
  cpu.setU16(MOVED_POUCH + 2, 1);
  for (let i = 0; i < 6; i++) h.questTick();
  h.prints.length = 0;
  h.hudDraw();
  assert.ok(h.prints.includes("Rathalos Ruby"), "reads rf_pouch_live even at 24 slots");
  assert.ok(h.prints.includes("Ready: Rathalos Soul Helm"), "announces ready from moved pouch");

  // Expire toast, then mutate wishlist mid-quest (remove entry 0 so mats[] shifts): must NOT fire a false toast!
  for (let i = 0; i < 160; i++) h.questTick();
  cpu.call(h.hookAddr("rf_wishlist_crafted_weapon"), [0, 999]); // no-op sanity
  // Open Wishlist via Smithy/Quest toggle by removing entry 0 through toggle_weapon or UI SELECT:
  // Re-pin weapon 5 then unpin it? Even better: pin melee 5 (Ruby + Firecell) then remove entry 0 via UI!
  cpu.setU8(OBJECT + 0x20, 2);
  cpu.setU8(OBJECT + 0x21, 1);
  cpu.setU8(OBJECT + 0x23, 2);
  cpu.setU8(OBJECT + 0x24, 3);
  h.setTrigger(BTN_CROSS);
  h.callMenu(SMITHY_TASK);
  h.setTrigger(BTN_SELECT);
  h.callMenu(SMITHY_TASK);
  h.setTrigger(BTN_CROSS); // Yes: removes entry 0 (Rathalos Soul Helm), shifting Carbalite Ore to mats[0]
  h.callMenu(SMITHY_TASK);
  h.setTrigger(BTN_CIRCLE);
  h.callMenu(SMITHY_TASK);

  // Advance 12 quest ticks with no new pickups -> tracker re-seeds cleanly and fires NO toast.
  for (let i = 0; i < 12; i++) h.questTick();
  h.prints.length = 0;
  h.hudDraw();
  assert.equal(h.prints.length, 0, "mutating wishlist mid-quest does not fire a spurious toast");
});

test("wishlist: weapon △ cycles through Improve -> Create #1 -> Alt Create #2 -> Improve", () => {
  const h = makeHarness();
  const { cpu } = h;
  // Add an alternate create entry (index 6) for melee weapon id=5 alongside entry 2 and improve.
  writeCreateEntry(cpu, CREATE_WEAPONS, 6, 5, 5, [[13, 8]]);

  // Start pinned on Improve (flags=0, aux=0).
  cpu.setU8(WL_KIND + 0, 1);
  cpu.setU8(WL_FLAGS + 0, 0);
  cpu.setU16(WL_ID + 0, 5);
  cpu.setU16(WL_AUX + 0, 0);

  // Open Wishlist via Smithy 4th bar.
  cpu.setU8(OBJECT + 0x20, 2);
  cpu.setU8(OBJECT + 0x21, 1);
  cpu.setU8(OBJECT + 0x23, 2);
  cpu.setU8(OBJECT + 0x24, 3);
  h.setTrigger(BTN_CROSS);
  h.callMenu(SMITHY_TASK);

  // △ #1: Improve -> Create #1 (aux=2)
  h.setTrigger(BTN_TRIANGLE);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_FLAGS + 0), 1);
  assert.equal(cpu.u16(WL_AUX + 0), 2);

  // △ #2: Create #1 -> Alt Create #2 (aux=6)
  h.setTrigger(BTN_TRIANGLE);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_FLAGS + 0), 1);
  assert.equal(cpu.u16(WL_AUX + 0), 6);

  // △ #3: Alt Create #2 -> back to Improve (flags=0, aux=0)
  h.setTrigger(BTN_TRIANGLE);
  h.callMenu(SMITHY_TASK);
  assert.equal(cpu.u8(WL_FLAGS + 0), 0);
  assert.equal(cpu.u16(WL_AUX + 0), 0);
});

test("wishlist: △ takes a bow to its Improve recipe, and never a bowgun, whatever's in its row", () => {
  for (const [id, improves] of [
    [4, false],
    [14, true],
  ] as const) {
    const h = makeHarness();
    const { cpu } = h;
    writeUpgradeEntry(cpu, RANGED_UPGRADE, id, [[improves ? 13 : 64458, 5]]);
    writeCreateEntry(cpu, CREATE_WEAPONS, 511, 6, id, [[11, 6]]);
    cpu.setU8(WL_KIND, 2); // WL_RANGED
    cpu.setU8(WL_FLAGS, 1);
    cpu.setU16(WL_ID, id);
    cpu.setU16(WL_AUX, 511);
    cpu.setU8(OBJECT + 0x20, 2);
    cpu.setU8(OBJECT + 0x21, 1);
    cpu.setU8(OBJECT + 0x23, 2);
    cpu.setU8(OBJECT + 0x24, 3);
    h.setTrigger(BTN_CROSS);
    h.callMenu(SMITHY_TASK);
    h.setTrigger(BTN_TRIANGLE);
    h.callMenu(SMITHY_TASK);
    assert.equal(cpu.u8(WL_FLAGS), improves ? 0 : 1);
    // One pinned to improve all the same takes nothing.
    cpu.setU8(WL_FLAGS, 0);
    h.prints.length = 0;
    h.setTrigger(BTN_R); // Materials
    h.callMenu(SMITHY_TASK);
    assert.equal(
      h.prints.some((p) => p.startsWith("Item64458")),
      false,
    );
    assert.equal(h.prints.includes("Carbalite Ore"), improves);
  }
});

test("wishlist: a piece just pinned stays under the cursor after No, and goes first once the list's made again", () => {
  const h = makeHarness();
  const { cpu } = h;
  cpu.setU8(OBJECT + 0x20, 2);
  cpu.setU8(OBJECT + 0x23, 2);
  cpu.setU8(OBJECT + 0x24, 1);
  cpu.setU8(OBJECT + 0x25, 0);
  cpu.setU32(OBJECT + 0x18, 6);
  cpu.setU32(OBJECT + 0x10, LIST);
  cpu.setU32(OBJECT + 0x48, 2);
  cpu.setU32(OBJECT + 0x40, 1);
  writeSmithyRow(cpu, 0, 15000, 3, 9, 8);
  writeSmithyRow(cpu, 1, 12500, 1, 7, 4);
  const frame = (step: number, pressed = 0) => {
    cpu.setU8(OBJECT + 0x21, step);
    h.setTrigger(pressed);
    h.callMenu(SMITHY_TASK);
    h.callMenu(SMITHY_DRAW);
    return [cpu.u16(LIST + 14), cpu.u16(LIST + 16 + 14)];
  };
  frame(6);
  assert.deepEqual(frame(6, BTN_START), [8, 4]);
  frame(6, BTN_CROSS);
  frame(8); // "make this?"
  assert.deepEqual(frame(6), [8, 4], "after No");
  assert.deepEqual(frame(6), [8, 4]);
  // Yes: made (9), then the list made again (13).
  for (const step of [8, 9, 13]) frame(step);
  assert.deepEqual(frame(6), [4, 8], "after Yes");
});

test("wishlist: Create Armor re-sorts wishlist-first when SELECT changes Blademaster/Gunner filter", () => {
  const h = makeHarness();
  const { cpu } = h;

  // Pin armor entry 4 (Rathalos Soul Helm).
  cpu.setU8(WL_KIND + 0, 3);
  cpu.setU8(WL_FLAGS + 0, 1);
  cpu.setU16(WL_ID + 0, 7);
  cpu.setU16(WL_AUX + 0, 4);

  cpu.setU8(OBJECT + 0x20, 2);
  cpu.setU8(OBJECT + 0x21, 6);
  cpu.setU8(OBJECT + 0x23, 2);
  cpu.setU8(OBJECT + 0x24, 1);
  cpu.setU8(OBJECT + 0x25, 0);
  cpu.setU8(OBJECT + 0x30, 0); // S_WHO = All
  cpu.setU32(OBJECT + 0x18, 6);
  cpu.setU32(OBJECT + 0x10, LIST);
  cpu.setU32(OBJECT + 0x48, 2);
  writeSmithyRow(cpu, 0, 15000, 3, 9, 8);
  writeSmithyRow(cpu, 1, 12500, 1, 7, 4);
  h.callMenu(SMITHY_TASK);
  h.callMenu(SMITHY_DRAW);
  assert.equal(cpu.u16(LIST + 14), 4, "sorted wishlist-first on initial entry");

  // Simulate SELECT changing S_WHO (All -> Blademaster) and game rebuilding list without changing step.
  cpu.setU8(OBJECT + 0x30, 1);
  writeSmithyRow(cpu, 0, 15000, 3, 9, 8);
  writeSmithyRow(cpu, 1, 12500, 1, 7, 4);
  h.callMenu(SMITHY_TASK);
  h.callMenu(SMITHY_DRAW);
  assert.equal(cpu.u16(LIST + 14), 4, "re-sorted wishlist-first after SELECT filter rebuild");
});

/** Puts entries of [kind, flags, id, create entry] in the wishlist. */
function seed(cpu: Cpu, entries: [number, number, number, number][]) {
  entries.forEach(([kind, flags, id, aux], k) => {
    cpu.setU8(WL_KIND + k, kind);
    cpu.setU8(WL_FLAGS + k, flags);
    cpu.setU16(WL_ID + k * 2, id);
    cpu.setU16(WL_AUX + k * 2, aux);
  });
}

/** The wishlist open at the smithy; `press` runs one frame of its task and gives what it printed. */
function atSmithy(h: Harness, screen = 2) {
  const { cpu } = h;
  cpu.setU8(OBJECT + 0x20, 2);
  cpu.setU8(OBJECT + 0x21, 1);
  cpu.setU8(OBJECT + 0x23, screen);
  cpu.setU8(OBJECT + 0x24, 3);
  cpu.setU32(OBJECT + 0x10, LIST);
  const press = (buttons: number) => {
    h.prints.length = 0;
    h.setTrigger(buttons);
    h.callMenu(SMITHY_TASK);
    return [...h.prints];
  };
  press(BTN_CROSS);
  return press;
}
const menuFields = (cpu: Cpu) =>
  Array.from({ length: 0x4a }, (_, k) => k + 8)
    .filter((k) => k !== 0x20 && k !== 0x2b && k !== 0x2c)
    .map((k) => cpu.u8(OBJECT + k));
const step = (cpu: Cpu) => cpu.u8(OBJECT + 0x21);
/** The smithy's list as its routine fills it: rows of [kind, id, create entry]. */
const listing =
  (rows: [number, number, number][], grey: number[] = []) =>
  (c: Cpu) => {
    rows.forEach(([kind, id, entry], k) => {
      writeSmithyRow(c, k, 100, kind, id, entry);
      c.setU16(LIST + k * 16 + 8, grey.includes(k) ? 1 : 0);
    });
    c.setU32(OBJECT + 0x48, rows.length);
    return 0;
  };

test("wishlist: the row is on the first menu after backing out of Decorations too", () => {
  const h = makeHarness();
  seed(h.cpu, [[3, 1, 7, 4]]);
  atSmithy(h, 3);
  assert.ok(h.prints.includes("Wishlist 1/32"));
});

test("wishlist: pages of twelve, which up and down run on over and left and right turn", () => {
  const h = makeHarness();
  seed(
    h.cpu,
    Array.from({ length: 14 }, (_, k) => [1, 0, 100 + k, 0]),
  );
  const pages: number[][] = [];
  h.cpu.native.set(PAGES, (c) => {
    pages.push([c.reg[7]!, c.reg[8]!]);
    return 0;
  });
  const press = atSmithy(h);
  const names = (prints: string[]) => new Set(prints.filter((p) => /^Melee1\d\d$/.test(p)));
  assert.deepEqual(pages.at(-1), [0, 2]);
  assert.equal(names(press(0)).size, 12);
  assert.ok(names(press(BTN_UP)).has("Melee113"), "up from the first goes to the last");
  assert.deepEqual(pages.at(-1), [1, 2]);
  assert.equal(names(press(0)).size, 2);
  press(BTN_DOWN);
  assert.deepEqual(pages.at(-1), [0, 2], "and round again");
  for (let k = 0; k < 5; k++) press(BTN_DOWN);
  assert.ok(!names(press(BTN_RIGHT)).has("Melee100"));
  assert.deepEqual(pages.at(-1), [1, 2], "right: the next page, on its last row");
  press(BTN_LEFT);
  assert.deepEqual(pages.at(-1), [0, 2]);
});

test("wishlist: in a quest, its pages are its own, and nothing of the town's is called", () => {
  // What's in lobby_task, or calls into it (the smithy's pages do): game_task has its place in a quest.
  const town = [
    SMITHY_TASK,
    SMITHY_DRAW,
    SMITHY_DRAW_OVER,
    TOWN_DRAW,
    TRIGGER,
    SFX,
    PAGES,
    GEAR_LIST,
    VIEWER,
    CHOOSE,
    TARGET,
    DECO_LIST,
    DECO_CHOOSE,
  ];
  const kinds = [
    [0, 0, 0],
    [1, 5, 2], // Create Weapon
    [1, 5, 0],
    [2, 6, 0],
    [3, 7, 4],
    [4, 950, 3],
  ] as const;
  for (const count of [0, 1, 5, 14]) {
    const h = makeHarness();
    h.setQuest(true);
    for (let k = 0; k < count; k++) {
      const [kind, id, aux] = kinds[1 + (k % 5)]!;
      h.cpu.setU8(WL_KIND + k, kind);
      h.cpu.setU8(WL_FLAGS + k, k % 5 === 0 || kind >= 3 ? 1 : 0);
      h.cpu.setU16(WL_ID + k * 2, id);
      h.cpu.setU16(WL_AUX + k * 2, aux);
    }
    h.cpu.calls.length = 0;
    const frame = (buttons = 0) => {
      h.padFrame(buttons);
      h.prints.length = 0;
      h.hudDraw();
      return h.prints;
    };
    h.pickEntry();
    const pages = count > 12 ? 2 : 1;
    assert.ok(frame().includes(`1/${pages}`), `${count} entries`);
    const arrows = () => h.cpu.calls.filter((c) => c.address === ARROWS).length;
    assert.equal(arrows() > 0, pages > 1, "arrows only with a page to turn to");
    frame();
    // Every button, on both tabs.
    for (const button of [BTN_DOWN, BTN_TRIANGLE, BTN_UP, BTN_CROSS, BTN_SELECT, BTN_CIRCLE]) {
      frame(button);
      frame();
    }
    // With nothing to remove, SELECT asked nothing and ○ closed the screen.
    if (!count) h.pickEntry();
    frame();
    frame(BTN_R);
    const materials = count ? "Used by:" : "No materials needed.";
    assert.ok(frame().includes(materials), `${count} entries: the Materials tab`);
    for (const button of [BTN_DOWN, BTN_UP, BTN_SELECT]) {
      frame(button);
      frame();
    }
    h.pickEntry();
    frame();
    if (pages > 1) {
      frame(BTN_L);
      assert.ok(frame(BTN_RIGHT).includes("2/2"));
    }
    const called = h.cpu.calls
      .filter((c) => town.includes(c.address))
      .map((c) => c.address.toString(16));
    assert.deepEqual(called, []);
  }
});

test("wishlist: a direction held in the START menus' list goes on by itself", () => {
  const h = makeHarness();
  seed(
    h.cpu,
    Array.from({ length: 14 }, (_, k) => [1, 0, 100 + k, 0]),
  );
  let row = 0;
  h.cpu.native.set(BOX, (c) => {
    row = c.reg[7]!;
    return 0;
  });
  h.setQuest(true);
  h.pickEntry();
  const frames = (n: number, buttons: number) => {
    for (let k = 0; k < n; k++) {
      h.padFrame(buttons);
      h.hudDraw();
    }
    return row;
  };
  assert.equal(frames(2, 0), 0);
  assert.equal(frames(8, BTN_DOWN), 1, "one press, for a moment");
  assert.equal(frames(8, BTN_DOWN), 4, "then on by itself");
  assert.equal(frames(8, 0), 4, "until it's let go");
  assert.equal(frames(1, BTN_DOWN), 5);
  // There's no smith there: × makes nothing.
  h.prints.length = 0;
  frames(1, 0);
  assert.ok(!h.prints.some((p) => p.includes("Craft")));
  frames(1, BTN_CROSS);
  assert.ok(!h.prints.some((p) => p.startsWith("Not ")));
});

test("wishlist: an improvement needs what it improves from in the box", () => {
  const h = makeHarness();
  const { cpu } = h;
  // Red Wing (6) improves into Rathalos Firesword (5).
  cpu.setU16(MELEE_UPGRADE + 6 * 28 + 16, 5);
  setBoxItem(cpu, 0, 10, 1);
  setBoxItem(cpu, 1, 12, 3);
  seed(cpu, [[1, 0, 5, 0]]);
  const press = atSmithy(h);
  let prints = press(0);
  assert.ok(!prints.includes("READY"));
  assert.ok(prints.includes("2/3"), "counted with the materials");
  assert.ok(prints.includes("Red Wing") && prints.includes("0/1"));
  prints = press(BTN_CROSS);
  assert.ok(prints.includes("Needs Red Wing"));
  assert.equal(h.sfx.at(-1), 7);
  assert.ok(!press(0).length || h.prints.includes("Needs Red Wing"), "until a button's pressed");
  assert.ok(!press(BTN_DOWN).includes("Needs Red Wing"));
});

test("wishlist: × says what's short, and asks nothing", () => {
  const h = makeHarness();
  const { cpu } = h;
  seed(cpu, [[3, 1, 7, 4]]);
  const press = atSmithy(h);
  const before = menuFields(cpu);
  assert.ok(press(BTN_CROSS).includes("Not enough materials"));
  press(BTN_CIRCLE);
  setBoxItem(cpu, 0, 10, 1);
  setBoxItem(cpu, 1, 11, 4);
  cpu.setU32(SAVE_ZENNY, 12499);
  atSmithy(h);
  assert.ok(press(BTN_CROSS).includes("Not enough zenny"));
  // The smithy's list greys it out: with no slot free, and for some other reason.
  cpu.setU32(SAVE_ZENNY, 50000);
  cpu.native.set(GEAR_LIST, listing([[1, 7, 4]], [0]));
  assert.ok(press(BTN_CROSS).includes("Not available yet"));
  for (let k = 0; k < 1000; k++) cpu.setU8(SAVE_EQUIPMENT + k * 12, 1);
  assert.ok(press(BTN_CROSS).includes("Your box is full"));
  assert.equal(step(cpu), 1);
  assert.deepEqual(menuFields(cpu), before, "the menu's as it was");
});

test("wishlist: × has the smithy make a piece of armor, and the list is back after No and Yes", () => {
  const h = makeHarness();
  const { cpu } = h;
  setBoxItem(cpu, 0, 10, 1);
  setBoxItem(cpu, 1, 11, 4);
  seed(cpu, [
    [3, 1, 7, 4],
    [3, 3, 9, 8],
  ]);
  cpu.native.set(
    GEAR_LIST,
    listing([
      [1, 3, 1],
      [1, 7, 4],
    ]),
  );
  const press = atSmithy(h);
  const before = menuFields(cpu);
  press(BTN_CROSS);
  assert.equal(step(cpu), 8, "make this?");
  assert.equal(cpu.u8(OBJECT + 0x23), 2);
  assert.equal(cpu.u8(OBJECT + 0x24), 1, "Armorcraft");
  assert.equal(cpu.u8(OBJECT + 0x25), 0, "Create");
  assert.equal(cpu.u8(OBJECT + 0x26), 0, "Helmet");
  assert.equal(cpu.u32(OBJECT + 0x0c), MENU_ARMOR);
  assert.equal(cpu.u32(OBJECT + 0x40), 1, "on the piece");

  // While it asks, the smithy runs and the wishlist isn't drawn over it.
  let ran = 0;
  cpu.native.set(SMITHY_TASK, () => (ran++, 0));
  assert.deepEqual(press(0), []);
  assert.equal(ran, 1);
  assert.equal(h.callMenu(SMITHY_DRAW).handled, 0);

  // No.
  cpu.native.set(SMITHY_TASK, (c) => (c.setU8(OBJECT + 0x21, 6), 0));
  assert.ok(press(BTN_CIRCLE).includes("Rathalos Soul Helm"));
  assert.deepEqual(menuFields(cpu), before);
  assert.equal(cpu.u8(WL_KIND + 1), 3, "nothing removed");
  cpu.native.set(SMITHY_TASK, () => assert.fail("the list, not the smithy"));
  press(0);

  // Yes.
  press(BTN_CROSS);
  cpu.native.set(SMITHY_TASK, (c) => {
    c.setU8(SAVE_EQUIPMENT, 1);
    c.setU8(SAVE_EQUIPMENT + 1, 1);
    c.setU16(SAVE_EQUIPMENT + 2, 7);
    c.setU8(OBJECT + 0x21, 6);
    return 0;
  });
  const prints = press(BTN_CROSS);
  assert.ok(!prints.includes("Rathalos Soul Helm") && prints.includes("Ceanataur Braces S"));
  assert.equal(cpu.u16(WL_ID), 9);
  assert.equal(cpu.u8(WL_KIND + 1), 0);
  assert.deepEqual(menuFields(cpu), before);
});

test("wishlist: × improves the copy without decorations, asking first when the new one has no room", () => {
  const h = makeHarness();
  const { cpu } = h;
  cpu.setU16(MELEE_UPGRADE + 6 * 28 + 16, 5);
  setBoxItem(cpu, 0, 10, 1);
  setBoxItem(cpu, 1, 12, 3);
  // Two Red Wings: slot 2 with a decoration, slot 5 without.
  for (const slot of [2, 5]) {
    cpu.setU8(SAVE_EQUIPMENT + slot * 12, 1);
    cpu.setU8(SAVE_EQUIPMENT + slot * 12 + 1, 5);
    cpu.setU16(SAVE_EQUIPMENT + slot * 12 + 2, 6);
  }
  cpu.setU16(SAVE_EQUIPMENT + 2 * 12 + 6, 950);
  seed(cpu, [[1, 0, 5, 0]]);
  let slot = -1;
  cpu.native.set(CHOOSE, (c) => {
    slot = c.u32(OBJECT + 0x1c);
    return listing([[5, 5, 0]])(c);
  });
  const press = atSmithy(h);
  press(BTN_CROSS);
  assert.equal(slot, 5);
  assert.equal(step(cpu), 8);
  assert.equal(cpu.u8(OBJECT + 0x25), 1, "Improve");
  assert.equal(cpu.u32(OBJECT + 0x0c), MENU_WEAPON);
  cpu.native.set(SMITHY_TASK, (c) => (c.setU8(OBJECT + 0x21, 7), 0));
  assert.ok(press(BTN_CIRCLE).includes("Rathalos Firesword"));

  cpu.native.set(TARGET, (c) => (c.setU8(OBJECT + 0x2a, 2), 0));
  press(BTN_CROSS);
  assert.equal(step(cpu), 11);
  assert.equal(cpu.u8(OBJECT + 0x28), 1, "on No");
});

test("wishlist: × makes one decoration of the number wanted", () => {
  const h = makeHarness();
  const { cpu } = h;
  setBoxItem(cpu, 0, 12, 2); // enough for one of the two
  seed(cpu, [[4, 2, 950, 3]]);
  cpu.native.set(DECO_LIST, listing([[0, 950, 3]]));
  const press = atSmithy(h);
  assert.ok(!h.prints.includes("READY"));
  press(BTN_CROSS);
  assert.equal(step(cpu), 8);
  assert.equal(cpu.u8(OBJECT + 0x23), 3);
  assert.equal(cpu.u32(OBJECT + 0x44), 1);
  assert.equal(cpu.u32(OBJECT + 0x0c), MENU_DECO);
  assert.ok(cpu.calls.some((c) => c.address === DECO_CHOOSE));
  cpu.native.set(SMITHY_TASK, (c) => {
    setBoxItem(c, 5, 950, 1);
    c.setU8(OBJECT + 0x21, 6);
    return 0;
  });
  press(BTN_CROSS);
  assert.equal(cpu.u8(WL_FLAGS), 1, "one left to make");
});
