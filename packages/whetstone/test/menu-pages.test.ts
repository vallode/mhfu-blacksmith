import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HOOK, MENU, MENU_ENTRIES, type MenuSites } from "../src/patches/game-hooks.js";
import { menuObjects, menuVersion } from "../src/patches/menu.js";
import { ROWS as LOADER_ROWS, UP } from "../src/patches/menu-pages.js";
import { photoObjects, TOWN_SKIPPED } from "../src/patches/photo.js";
import { saveAnywhereObjects } from "../src/patches/save-anywhere.js";
import { BUTTON, GAME_TASK, HUD, bootBlob } from "./game.js";

const HUD_UPDATE = 0x0883f270;
const STATUS_BUILDUP = 0x09c44f08;
const VILLAGE_IDS = 0x09b051a0;
const NAV = 0x0881bf80;
const SOUND = 0x08883988;
const SOUND_OBJECT = 0x08a62d8c;
const POLL = 0x09ab13c0;
const PAD_READ = 0x08856000;
const CTRL = 0x09ff0100;
/** A page's rows of the game's, and all it has room for. */
const PAGE = [6, 7];
const ROWS = [10, 12];
const BOX = 0x0882f580;
const HELP_RECT = 0x0893b16c;
/** The list the game's draw gives box(), on its stack. */
const LIST = 0x09ff0200;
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
const B = BUTTON;
const FIRST_SITE = 8;
const S2 = 18;
const COLOURS = 0x09ff0020;

function game({ town = false } = {}) {
  const all = {
    rf_game_task: GAME_TASK,
    rf_printer: 0x08a631a8,
    rf_print: 0x088920a8,
    rf_camera: 0x089cbbe4,
    rf_project: 0x08814674,
    rf_joint_pos: 0x08865f24,
    rf_status_buildup: 0x09c44f08,
    rf_kitchen_skill: 0x088d6a54,
    rf_damage_status: 1,
    rf_damage_comrade: 1,
    rf_window: 0x0882fc50,
    rf_box: 0x0882f580,
    rf_arrows: 0x0882e6f0,
    rf_fill: 0x0882d000,
    rf_damage_mode: 2,
    rf_monsters: 0x09c121b0,
    rf_em_chunks: 0x09bb89b0,
    rf_hud_frame: 0x0882ac18,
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
    rf_list_quest_site: FIRST_SITE + 3,
    rf_list_village_site: FIRST_SITE + 4,
    rf_help_rect: HELP_RECT,
    rf_menu_sound: SOUND,
    rf_menu_sound_object: SOUND_OBJECT,
    rf_save_poll: POLL,
    rf_save_exit: 0x09a7b870,
    rf_save_town: 0x09b22d70,
    rf_save_pressed: 0x08a62c6c,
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
    // No scene draw or frame found: no looks.
    rf_photo_scene_draw: 1,
    rf_photo_ge_list: 1,
    rf_photo_lists: 1,
  };
  const targets = Buffer.alloc(TOWN_SKIPPED.length * 4);
  if (town) targets.writeUInt32LE(0x09a7a578, 0);
  const g = bootBlob({
    objects: [...menuObjects(), ...saveAnywhereObjects(), ...photoObjects()],
    externs: all,
    data: {
      rf_version: menuVersion(),
      // Without the town's calls, photo mode has no row in the village.
      rf_photo_town: targets,
      rf_photo_buffers: Buffer.alloc(8),
    },
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.pad, target: PAD_READ },
      ],
      hit: STATUS_BUILDUP,
      menus: SITES,
      calls: [
        { call: 0x08848e3c, target: NAV },
        { call: 0x08834b64, target: NAV },
        { call: 0x08834c80, target: 0x08834c90 },
        { call: 0x08818d8c, target: BOX },
        { call: 0x08834954, target: BOX },
      ],
    },
    stubs: [HUD_UPDATE],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const sounds: number[] = [];
  const navs: number[][] = [];
  /** What a menu's own draw does, while `rows` has it draw its list. */
  const drawing: ((() => void) | undefined)[] = [];
  /** What the last list's box() got: its rows, height and cursor's row, and the help bar's place then. */
  let box = { rows: 0, h: 0, row: -1, help: [0, 0] };
  cpu.native.set(BOX, () => {
    box = {
      rows: cpu.u16(arg(1) + 0x12),
      h: cpu.u16(arg(1) + 6),
      row: arg(3),
      help: [cpu.u16(HELP_RECT), cpu.u16(HELP_RECT + 2)],
    };
    return 0;
  });
  cpu.native.set(all.rf_print, () => 0);
  cpu.setU16(HELP_RECT, 216);
  cpu.setU16(HELP_RECT + 2, 200);
  cpu.setU16(HELP_RECT + 12, 224);
  cpu.setU16(HELP_RECT + 14, 209);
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
    cpu.native.set(s.draw.target, () => {
      drawing[s.menu]?.();
      return 0x1234;
    });
  }
  cpu.write(GAME_TASK + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(SOUND_OBJECT, 0x09a00000);
  cpu.setU32(0x08a631a8, 0x08b10000);
  g.init();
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
  /**
   * The menu's draw, as the game's: its list's box, then a label call for each
   * row, from the page the cursor's on. The rows' labels: the game's as the
   * entry they're of.
   */
  const rows = (menu: number) => {
    const out: string[] = [];
    const size = PAGE[menu]!;
    drawing[menu] = () => {
      // The game's own draw saves $s0-$s7 and $ra.
      const saved = cpu.reg.slice(16, 24);
      const ra = cpu.reg[31]!;
      const at = cursor(menu);
      assert.ok(at < 2 * size, "the game draws with a cursor of its own");
      const page = Math.floor(at / size);
      cpu.setU16(LIST + 6, 16 * (size + 1) + 16);
      cpu.setU16(LIST + 0x10, 16);
      cpu.setU16(LIST + 0x12, size);
      cpu.call(hooks.calls[menu === MENU.quest ? 3 : 4]!, [HUD, LIST, 0, at % size]);
      for (let row = 0; row < ROWS[menu]!; row++) {
        const entry = page * size + row;
        cpu.setU8(COLOURS, 0xa);
        cpu.reg[16] = COLOURS;
        cpu.reg[S2] = VILLAGE_IDS + entry * 2;
        const v0 = cpu.call(stubs(menu).label, [0x09a44000, 0x1000 + entry]) >>> 0;
        const own = v0 === 0x09b00000 + 0x1000 + entry;
        assert.equal(cpu.u8(COLOURS), own ? 0xa : 0, "only the game's rows keep its grey");
        out.push(own ? `game ${entry}` : cpu.string(v0));
      }
      cpu.reg.set(saved, 16);
      cpu.reg[31] = ra;
    };
    cpu.setU8(HUD + FIELDS[menu]!.open, 1);
    cpu.setU8(HUD + FIELDS[menu]!.state, 0);
    const before = cursor(menu);
    assert.equal(cpu.call(stubs(menu).draw, [HUD]), 0x1234);
    drawing[menu] = undefined;
    assert.equal(cursor(menu), before, "the cursor is put back");
    assert.deepEqual(
      [0, 2, 12, 14].map((at) => cpu.u16(HELP_RECT + at)),
      [216, 200, 224, 209],
      "and the help bar, for the screens without the list",
    );
    return { labels: out, box };
  };
  /** A frame of the town HUD's layer-11 draw, where Save game polls its dialogs. */
  const frame = () => cpu.call(hooks.calls[2]!, [HUD]);
  /** A pad read with `buttons` held. */
  const pad = (buttons: number) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.call(hooks.stubs[1]!, [CTRL]);
  };
  /** A draw with the menu open or not, in `state`: the cursor the game draws with. */
  const drawnWith = (menu: number, open: number, state: number) => {
    cpu.setU8(HUD + FIELDS[menu]!.open, open);
    cpu.setU8(HUD + FIELDS[menu]!.state, state);
    let at = -1;
    drawing[menu] = () => (at = cursor(menu));
    cpu.call(stubs(menu).draw, [HUD]);
    drawing[menu] = undefined;
    return at;
  };
  return { drawnWith, cpu, stubs, cursor, nav, rows, frame, pad, sounds, navs };
}

const gameRows = (from: number, n: number) =>
  Array.from({ length: n }, (_, k) => `game ${from + k}`);

test("the village's added entries go under the first page's, and the cursor goes round them all", () => {
  const g = game({ town: true });
  const village = MENU.village;
  g.pad(0);
  g.pad(0);
  g.cursor(village, 6);
  assert.equal(g.nav(village, B.down), 0, "the game's nav never sees a move");
  assert.equal(g.cursor(village), 14, "Save game, under the game's last");
  g.nav(village, B.down);
  assert.equal(g.cursor(village), 15, "Photo mode");
  g.nav(village, B.down);
  assert.equal(g.cursor(village), 0, "and round");
  g.nav(village, B.up);
  assert.equal(g.cursor(village), 15);
  assert.deepEqual(g.sounds, [0x17, 0x17, 0x17, 0x17], "with the cursor's sound");
  g.nav(village, B.up);
  g.nav(village, B.up);
  assert.equal(g.cursor(village), 6);
  g.nav(village, 0);
  assert.equal(g.cursor(village), 6, "no buttons, no move");
});

test("left and right turn the two pages, on the same row or the page's last", () => {
  const g = game();
  const village = MENU.village;
  g.cursor(village, 2);
  g.nav(village, B.right);
  assert.equal(g.cursor(village), 9);
  g.nav(village, B.right);
  assert.equal(g.cursor(village), 2, "round, with no third page");
  g.nav(village, B.left);
  assert.equal(g.cursor(village), 9);
  assert.deepEqual(g.sounds, [0x11, 0x11, 0x11], "with the page's sound");
  g.cursor(village, 14);
  g.nav(village, B.right);
  assert.equal(g.cursor(village), 13, "from Save game to the second page's last");
  g.nav(village, B.down);
  assert.equal(g.cursor(village), 7, "whose rows are the game's alone");
});

test("the village's list: 12 rows tall, the added entries named and the rest blank", () => {
  const g = game();
  const village = MENU.village;
  const blank = ["", "", "", ""];
  g.cursor(village, 2);
  const first = g.rows(village);
  assert.deepEqual(first.labels, [...gameRows(0, 7), "Save game", ...blank]);
  assert.deepEqual(first.box, { rows: 8, h: 224, row: 2, help: [8, 184] });
  g.cursor(village, 14);
  const on = g.rows(village);
  assert.deepEqual(on.labels, first.labels, "the same page with the cursor on Save game");
  assert.deepEqual(on.box, { rows: 8, h: 224, row: 7, help: [8, 184] });
  assert.equal(g.cpu.u16(HUD + 0x5fc), 13, "the game's help is the placeholder's, which is empty");
  g.cursor(village, 7);
  const second = g.rows(village);
  assert.deepEqual(second.labels, [...gameRows(7, 6), "Whetstone", "", ...blank]);
  assert.deepEqual(second.box, { rows: 7, h: 224, row: 0, help: [8, 184] });
});

for (const [name, menu, entry] of [
  ["village", MENU.village, 14],
  ["quest", MENU.quest, 12],
] as const) {
  test(`${name}: an added entry that's chosen draws no screen of the game's before it runs`, () => {
    const g = game();
    g.cursor(menu, entry);
    g.cpu.setU8(HUD + 0x5e8, 0x5);
    assert.equal(g.drawnWith(menu, 1, 0), 0, "in the list, the page's first stands in");
    assert.equal(g.cpu.call(g.stubs(menu).select, [HUD, entry]) | 0, 0);
    assert.equal(g.cpu.u8(HUD + 0x5e8), 0x1, "its help bar goes with the list");
    assert.equal(g.drawnWith(menu, 1, 1), entry, "past the game's screens");
  });

  test(`${name}: with the menu closed on an added entry, another screen's help is left alone`, () => {
    const g = game();
    g.cursor(menu, entry);
    g.cpu.setU16(HUD + 0x5fc, 3);
    assert.equal(g.drawnWith(menu, 0, 0), entry);
    assert.equal(g.cpu.u16(HUD + 0x5fc), 3);
  });
}

test("a screen that shows the help bar without the list has it where the game puts it", () => {
  const g = game();
  g.cpu.call(g.stubs(MENU.village).draw, [HUD]);
  assert.equal(g.cpu.u16(HELP_RECT), 216);
});

test("the village's list: Photo mode under Save game, where it works in town", () => {
  const g = game({ town: true });
  const village = MENU.village;
  g.pad(0);
  g.pad(0);
  g.cursor(village, 14);
  assert.deepEqual(g.rows(village).labels.slice(7, 10), ["Save game", "Photo mode", ""]);
});

test("choosing the village's added entries: Save game runs it and closes the menu", () => {
  const g = game();
  const village = MENU.village;
  assert.equal(g.cpu.call(g.stubs(village).select, [HUD, 14]) | 0, 0, "it opens");
  assert.equal(g.cpu.call(g.stubs(village).select, [HUD, 15]) | 0, 1, "one past them buzzes");
  assert.equal(g.cpu.call(g.stubs(village).run, [HUD, 14, 0]) | 0, 8, "and closes at once");
});

test("Save game: the save window then the Exit game question, every time it's chosen", () => {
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

test("the quest's list: 10 rows, Photo mode under the first page's", () => {
  const g = game();
  const quest = MENU.quest;
  g.cursor(quest, 5);
  g.nav(quest, B.right);
  assert.equal(g.cursor(quest), 11, "the second page's last row");
  g.nav(quest, B.left);
  g.nav(quest, B.down);
  assert.equal(g.cursor(quest), 12, "Photo mode");
  const { labels, box } = g.rows(quest);
  assert.deepEqual(labels, [...gameRows(0, 6), "Photo mode", "", "", ""]);
  assert.deepEqual(box, { rows: 7, h: 192, row: 6, help: [8, 184] });
  assert.equal(g.cpu.call(g.stubs(quest).select, [HUD, 12]) | 0, 0);
});

test("menu.c's rows and its row up are the loader's", () => {
  const c = readFileSync(new URL("../blob/menu.c", import.meta.url), "utf8");
  assert.match(c, new RegExp(`11, 6, ${LOADER_ROWS[MENU.quest]}\\}`));
  assert.match(c, new RegExp(`13, 7, ${LOADER_ROWS[MENU.village]}\\}`));
  assert.deepEqual([...LOADER_ROWS], ROWS);
  assert.match(c, new RegExp(`#define MENU_UP ${UP}\\n`));
});
