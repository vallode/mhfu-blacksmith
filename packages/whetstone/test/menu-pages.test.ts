import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import {
  HOOK,
  MENU,
  MENU_ENTRIES,
  assembleHooks,
  type MenuSites,
} from "../src/patches/game-hooks.js";
import { menuObjects, menuVersion } from "../src/patches/menu.js";
import { photoObjects, TOWN_SKIPPED } from "../src/patches/photo.js";
import { saveAnywhereObjects } from "../src/patches/save-anywhere.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const HUD_UPDATE = 0x0883f270;
const STATUS_BUILDUP = 0x09c44f08;
const HUD = 0x09a04ba0;
const SAVE = 0x09999c60;
const VILLAGE_IDS = 0x09b051a0;
const NAV = 0x0881bf80;
const SOUND = 0x08883988;
const SOUND_OBJECT = 0x08a62d8c;
const POLL = 0x09ab13c0;
const PAD_READ = 0x08856000;
const CTRL = 0x09ff0100;
const INTRO_SITE = 0x08834c80;
const PLACEHOLDER = [11, 13];
const PAGE = [6, 7];
const FIELDS = [
  { open: 0x52d, state: 0x57c, cursor: 0x57d },
  { open: 0x111d, state: 0x1118, cursor: 0x111c },
];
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
  {
    menu: MENU.village,
    entry: MENU_ENTRIES.village - 1,
    label: { call: 0x08834a9c, target: 0x09a7b790 },
    placeholder: VILLAGE_IDS + 13 * 2,
    select: { call: 0x08834b84, target: 0x08834d3c },
    run: { call: 0x08834c4c, target: 0x08835098 },
    draw: { call: 0x088346c0, target: 0x08834730 },
  },
];
const B = { right: 0x20, left: 0x80, up: 0x10, down: 0x40, cross: 0x4000 };
const FIRST_SITE = 8;
const S2 = 18;
const COLOURS = 0x09ff0020;

function game({ town = false } = {}) {
  const objects = [
    ...decodeObjects(RUNTIME_OBJECTS),
    ...menuObjects(),
    ...saveAnywhereObjects(),
    ...photoObjects(),
  ];
  const all = {
    rf_game_task: 0x09a5f200,
    rf_printer: 0x08a631a8,
    rf_print: 0x088920a8,
    rf_camera: 0x089cbbe4,
    rf_project: 0x08814674,
    rf_joint_pos: 0x08865f24,
    rf_window: 0x0882fc50,
    rf_box: 0x0882f580,
    rf_arrows: 0x0882e6f0,
    rf_damage_mode: 2,
    rf_monsters: 0x09c121b0,
    rf_em_chunks: 0x09bb89b0,
    rf_hud_frame: 0x0882ac18,
    rf_hud_cap: 0x0882a9dc,
    rf_hud_fill: 0x0882d6f0,
    rf_map_shows: 0x08844578,
    rf_hud_sprite: 0x0882af70,
    rf_hud_sprites: 0x089391a8,
    rf_crowns: 0x08930bdc,
    rf_crown_groups: 0x0899bf40,
    rf_monster_hp_mode: 1,
    rf_quest_menu_id: 0x78,
    rf_village_menu_id: VILLAGE_IDS + 13 * 2,
    rf_nav_quest_site: FIRST_SITE,
    rf_nav_village_site: FIRST_SITE + 1,
    rf_menu_sound: SOUND,
    rf_menu_sound_object: SOUND_OBJECT,
    rf_save_poll: POLL,
    rf_save_exit: 0x09a7b870,
    rf_save_town: 0x09b22d70,
    rf_intro_site: FIRST_SITE + 2,
    rf_pad: 0x08a62c00,
    rf_pause: 0x088567b0,
    rf_unpause: 0x088567c0,
    rf_no_pause: 0x0884fa5c,
    rf_look: 0x08815384,
    rf_ambient: 0x09a4f060,
    rf_ambient_list: 0x09a4f070,
    rf_ambient_next: 0x09a4f080,
    rf_ambient_slot: 8,
    rf_photo_mode: 1,
  };
  const targets = Buffer.alloc(TOWN_SKIPPED.length * 4);
  if (town) targets.writeUInt32LE(0x09a7a578, 0);
  const blob = linkBlob(objects, BLOB, all, Infinity, {
    rf_version: menuVersion(),
    // Without the town's calls, photo mode has no row in the village.
    rf_photo_town: targets,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [
      { hook: HOOK.questFrame, target: HUD_UPDATE },
      { hook: HOOK.pad, target: PAD_READ },
    ],
    undefined,
    STATUS_BUILDUP,
    SITES,
    [
      { call: 0x08848e3c, target: NAV },
      { call: 0x08834b64, target: NAV },
      { call: 0x08834c80, target: 0x08834c90 },
    ],
  );
  cpu.load(HOOKS, hooks.code);
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const sounds: number[] = [];
  const navs: number[][] = [];
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(PAD_READ, () => 1);
  cpu.native.set(SOUND, () => {
    sounds.push(arg(2));
    return 0;
  });
  cpu.native.set(NAV, () => {
    navs.push([arg(1), arg(2), arg(3)]);
    return 0;
  });
  for (const s of SITES) {
    cpu.native.set(s.label.target, () => 0x09b00000 + arg(1));
    cpu.native.set(s.select.target, () => 0);
    cpu.native.set(s.run.target, () => 0);
    cpu.native.set(s.draw.target, () => 0x1234);
  }
  cpu.write(0x09a5f200 + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(SOUND_OBJECT, 0x09a00000);
  cpu.setU32(0x08a631a8, 0x08b10000);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const stubs = (menu: number) => hooks.menus[menu]!;
  const cursor = (menu: number, at?: number) => {
    if (at !== undefined) cpu.setU8(HUD + FIELDS[menu]!.cursor, at);
    return cpu.u8(HUD + FIELDS[menu]!.cursor);
  };
  /** The menu's cursor move with `buttons`: the game's nav if the blob lets it. */
  const nav = (menu: number, buttons: number) => {
    navs.length = 0;
    cpu.call(hooks.calls[menu === MENU.quest ? 0 : 1]!, [HUD, HUD + FIELDS[menu]!.cursor, buttons]);
    return navs.length;
  };
  /** A list draw, then its six or seven label calls: the rows' labels, as drawn. */
  const rows = (menu: number) => {
    cpu.call(stubs(menu).draw, [HUD]);
    const out: string[] = [];
    for (let row = 0; row < PAGE[menu]!; row++) {
      cpu.setU8(COLOURS, 0xa);
      cpu.reg[16] = COLOURS;
      cpu.reg[S2] = VILLAGE_IDS + row * 2;
      const v0 = cpu.call(stubs(menu).label, [0x09a44000, 0x6d + row]) >>> 0;
      out.push(v0 === 0x09b00000 + 0x6d + row ? "game's" : cpu.string(v0));
    }
    return out;
  };
  /** A frame of the town HUD's layer-11 draw, where Save game polls its dialogs. */
  const frame = () => cpu.call(hooks.calls[2]!, [HUD]);
  /** A pad read with `buttons` held: the buttons the game is left with. */
  const pad = (buttons: number) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.call(hooks.stubs[1]!, [CTRL]);
    return cpu.u32(CTRL + 4);
  };
  return { cpu, stubs, cursor, nav, rows, frame, pad, sounds, navs };
}

test("the village's third page: Save game, with the cursor going round three pages", () => {
  const g = game();
  const village = MENU.village;
  g.cursor(village, 0);
  assert.equal(g.nav(village, B.right), 0, "the game's nav doesn't see a page change");
  assert.equal(g.cursor(village), 7);
  assert.equal(g.nav(village, B.right), 0);
  assert.equal(g.cursor(village), 14, "the third page, on its first row");
  assert.deepEqual(g.sounds, [0x11, 0x11], "with the page sound");
  assert.equal(g.nav(village, B.right), 0);
  assert.equal(g.cursor(village), 0, "and round to the first");
  assert.equal(g.nav(village, B.left), 0);
  assert.equal(g.cursor(village), 14, "left from the first is the third");
  g.cursor(village, 17 - 3);
  assert.equal(g.nav(village, B.down), 0, "one row: down stays");
  assert.equal(g.cursor(village), 14);
  g.cursor(village, 3);
  assert.equal(g.nav(village, B.down), 1, "on the game's pages, up and down are the game's");
});

test("the village's third page: the rows are Save game and blank, and the help is ours", () => {
  const g = game();
  const village = MENU.village;
  g.cursor(village, 14);
  const rows = g.rows(village);
  assert.equal(rows[0], "Save game");
  assert.deepEqual(rows.slice(1), ["", "", "", "", "", ""]);
  assert.equal(g.cpu.u16(HUD + 0x5fc), 13, "the game's help is the placeholder's, which is empty");
  g.cursor(village, 2);
  assert.ok(
    g.rows(village).every((r) => r === "game's"),
    "the other pages are the game's",
  );
});

test("the village's third page: Photo mode under Save game, where it works in town", () => {
  const g = game({ town: true });
  const village = MENU.village;
  g.pad(0);
  g.pad(0);
  g.cursor(village, 14);
  assert.deepEqual(g.rows(village).slice(0, 3), ["Save game", "Photo mode", ""]);
});

test("the village's third page: choosing Save game runs it and closes the menu", () => {
  const g = game();
  const village = MENU.village;
  assert.equal(g.cpu.call(g.stubs(village).select, [HUD, 14]) | 0, 0, "it opens");
  assert.equal(g.cpu.call(g.stubs(village).select, [HUD, 15]) | 0, 1, "a blank row buzzes");
  assert.equal(g.cpu.call(g.stubs(village).run, [HUD, 14, 0]) | 0, 8, "and closes at once");
});

test("Save game: the save prompt then the Exit game question, every time it's chosen", () => {
  const g = game();
  const village = MENU.village;
  let steps: number[] = [];
  let answer = 1; // No
  const exits: number[] = [];
  g.cpu.setU32(0x09b22d70, 0x09a10000); // the town object
  g.cpu.native.set(0x09a7b870, () => {
    exits.push(g.cpu.reg[4]! >>> 0);
    return 0;
  });
  // The game's poll as far as the blob can tell: save prompt (0, 1), then Exit
  // game (3), which waits while the byte at +0x111C is set.
  g.cpu.native.set(POLL, () => {
    const hunter = g.cpu.reg[4]! >>> 0;
    const step = g.cpu.u32(hunter + 0x1114);
    steps.push(step);
    if (step < 3) {
      g.cpu.setU32(hunter + 0x1114, step === 0 ? 1 : 3);
      return 0;
    }
    return g.cpu.u8(hunter + 0x111c) ? 0 : answer;
  });
  g.cpu.native.set(0x08834c90, () => 0);
  for (const time of ["first", "second"]) {
    steps = [];
    g.cpu.call(g.stubs(village).run, [HUD, 14, 0]);
    for (let k = 0; k < 6; k++) g.frame();
    assert.deepEqual(steps, [0, 1, 3], `the ${time} time, answered and done`);
  }
  assert.deepEqual(exits, [], "No stays in the game");
  answer = 2; // Yes
  g.cpu.call(g.stubs(village).run, [HUD, 14, 0]);
  for (let k = 0; k < 6; k++) g.frame();
  assert.deepEqual(exits, [0x09a10000], "Yes runs the bed's exit on the town object, once");
});

test("Save game: only the dialogs' buttons reach the game while they're up", () => {
  const g = game();
  g.cpu.native.set(POLL, () => (g.cpu.u32((g.cpu.reg[4]! >>> 0) + 0x1114) ? 1 : 0));
  g.cpu.native.set(0x08834c90, () => 0);
  const all = 0xf3f9; // every face button, shoulder, arrow, START and SELECT
  const dialogs = 0x60f0; // the arrows, × and ○
  assert.equal(g.pad(all), all, "before Save game, the pad is the game's");
  g.cpu.call(g.stubs(MENU.village).run, [HUD, 14, 0]);
  assert.equal(g.pad(all), dialogs, "asked for");
  g.frame();
  assert.equal(g.pad(all), dialogs, "no □ at a door, no START over the dialog");
  g.cpu.native.set(POLL, () => 1);
  g.frame();
  assert.equal(g.pad(all), all, "and the game's again once answered");
});

test("the quest's third page: Photo mode, six rows a page", () => {
  const g = game();
  const quest = MENU.quest;
  g.cursor(quest, 5);
  assert.equal(g.nav(quest, B.right), 0);
  assert.equal(g.cursor(quest), 11, "the second page's last row");
  g.cursor(quest, 11);
  assert.equal(g.nav(quest, B.right), 0);
  assert.equal(g.cursor(quest), 12, "the third page's only row");
  g.cursor(quest, 12);
  const rows = g.rows(quest);
  assert.equal(rows[0], "Photo mode");
  assert.equal(rows.length, 6);
  assert.equal(g.cpu.call(g.stubs(quest).select, [HUD, 12]) | 0, 0);
});
