import assert from "node:assert/strict";
import { test } from "node:test";
import { damageObjects } from "../src/patches/damage.js";
import { HOOK, MENU, MENU_ENTRIES, type MenuSites } from "../src/patches/game-hooks.js";
import { menuObjects, menuVersion } from "../src/patches/menu.js";
import { WHETSTONE_VERSION } from "../src/version.js";
import { monsterHpObjects } from "../src/patches/monster-hp.js";
import { R } from "../src/patches/mips.js";
import { BUTTON, HUD, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const HUD_UPDATE = 0x0883f270;
const GAUGES = 0x088405e4;
const STATUS_BUILDUP = 0x09c44f08;
const PRINTER = 0x08b10000;
/** `struct rf_save_data`'s damage_numbers (`blob/rf.h`). */
const SAVED_MODE = saved("damage_numbers");
const MESSAGE = 0x09b00000;
const COLOURS = 0x09ff0020;
const S2 = 18;
/** The village's label IDs, in lobby_task: the placeholder's is the 14th. */
const VILLAGE_IDS = 0x09b051a0;
const EXTERNS = {
  rf_game_task: 0x09a5f200,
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
  rf_damage_mode: 2, // total (its mode + 1)
  // Monster health's, which only draws on hook 1 (not called here).
  rf_monsters: 0x09c121b0,
  rf_em_chunks: 0x09bb89b0,
  rf_hud_frame: 0x0882ac18,
  rf_hud_fill: 0x0882d6f0,
  rf_map_shows: 0x08844578,
  rf_hud_sprite: 0x0882af70,
  rf_hud_sprites: 0x089391a8,
  rf_crowns: 0x08930bdc,
  rf_crown_groups: 0x0899bf40,
  rf_monster_hp_mode: 1, // off
  rf_quest_menu_id: 0x78,
  rf_village_menu_id: VILLAGE_IDS + 13 * 2,
};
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
/** Each menu's open flag, state and cursor in the HUD object. */
const FIELDS = [
  { open: 0x52d, state: 0x57c, cursor: 0x57d },
  { open: 0x111d, state: 0x1118, cursor: 0x111c },
];
const B = BUTTON;

/** The blob (with damage numbers, unless `bare`, and monster health), the hooks and a HUD in a CPU, for `menu`. */
function game(menu: number, o: { bare?: boolean; loaded?: boolean; hp?: boolean } = {}) {
  const sites = SITES[menu]!;
  const fields = FIELDS[menu]!;
  const objects = [...menuObjects()];
  if (!o.bare) objects.push(...damageObjects());
  if (o.hp) objects.push(...monsterHpObjects());
  const g = bootBlob({
    objects,
    externs: EXTERNS,
    data: { rf_version: menuVersion() },
    load: o.loaded,
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.hud, target: GAUGES },
      ],
      questLoader: STATUS_BUILDUP,
      menus: SITES,
    },
    stubs: [HUD_UPDATE, GAUGES],
  });
  const { cpu, arg } = g;
  const hooks = g.hooks!;
  const stubs = hooks.menus[menu]!;
  const calls: { fn: string; args: number[] }[] = [];
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(GAUGES, () => 0);
  cpu.native.set(sites.label.target, () => {
    // The game's getter: the label for the ID in $a1. It may use the temporaries.
    for (const r of [R.t0, R.t1, R.t2, R.t3]) cpu.reg[r] = 0x55555555;
    return MESSAGE + arg(1);
  });
  cpu.native.set(sites.select.target, () => {
    calls.push({ fn: "select", args: [arg(0), arg(1)] });
    return 0;
  });
  cpu.native.set(sites.run.target, () => {
    calls.push({ fn: "run", args: [arg(0), arg(1), arg(2)] });
    return 0x2000;
  });
  /** `$t0`–`$t3` at each draw the game got. */
  const drawMore: number[][] = [];
  cpu.native.set(sites.draw.target, () => {
    drawMore.push([...cpu.reg.subarray(R.t0, R.t3 + 1)]);
    calls.push({ fn: "draw", args: [arg(0)] });
    return 0x1234;
  });
  const prints: string[] = [];
  /** Each print's x, by its text. */
  const placed = new Map<string, number>();
  const windows: number[] = [];
  cpu.native.set(EXTERNS.rf_print, () => {
    prints.push(cpu.string(cpu.reg[8]! >>> 0));
    placed.set(prints.at(-1)!, arg(1));
    return 0;
  });
  /** The rows' y, where box() lays them out. */
  const rows: number[] = [];
  const arrows: number[] = [];
  let cursor = -1;
  /** The name in yellow, the cursor's. */
  let named = "";
  const pips: { y: number; on: boolean }[] = [];
  /** The switches' boxes: each its y, and whether it's ticked. */
  const boxes: { y: number; on: boolean }[] = [];
  cpu.native.set(EXTERNS.rf_box, () => {
    const list = arg(1);
    windows.push(cpu.u8(list + 11)); // the frame style
    assert.equal(cpu.u8(HUD + 0x534), 14, "the window draws above the HUD");
    assert.equal(arg(3) | 0, -1, "no cursor bar: the small arrow is the cursor");
    assert.equal(cpu.reg[9], 3, "names as string pointers");
    prints.push(cpu.string(arg(2)));
    const names = cpu.u32(list + 0x14);
    rows.length = 0;
    for (let k = 0; k < cpu.u16(list + 0x12); k++) {
      const name = cpu.string(cpu.u32(names + k * 4));
      if (name.startsWith(" ~C05")) named = name.slice(5, -4);
      prints.push(name.replace(/^ (~C05(.*)~C00$)?/, "$2"));
      rows.push(cpu.u16(list + 0xe) + k * cpu.u16(list + 0x10));
    }
    return 0;
  });
  cpu.native.set(EXTERNS.rf_fill, () => {
    // The small arrow's first column, the tallest.
    if (arg(3) === 1 && arg(4) === 11) cursor = arg(2) - 1;
    if (arg(3) === 3)
      pips.push({ y: arg(2) - 12, on: cpu.reg[9] === 0xff && cpu.reg[11] === 0x50 });
    if (arg(3) === 9) boxes.push({ y: arg(2) - 2, on: false });
    if (arg(3) === 5 && arg(4) === 5) boxes.at(-1)!.on = true;
    return 0;
  });
  cpu.native.set(EXTERNS.rf_arrows, () => {
    arrows.push(arg(2));
    return 0;
  });
  cpu.native.set(EXTERNS.rf_window, () => {
    windows.push(cpu.u8(arg(1) + 11));
    prints.push(cpu.string(arg(2)));
    return 0;
  });
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU8(PRINTER + 0x12f, 3);
  cpu.setU8(HUD + 0x534, 10);
  cpu.setU32(HUD + 0x1230, 90000);
  if (o.loaded !== false) g.init();

  /** The list draw's label call for row `entry`, with its colour byte greyed. */
  const label = (entry: number) => {
    cpu.setU8(COLOURS, 0xa);
    cpu.reg[16] = COLOURS;
    // The quest names a row by its ID in $a1; the village by where the ID is, in $s2.
    const id = menu === MENU.quest ? (entry === sites.entry ? 0x78 : 0x6d + entry) : 0x1bb + entry;
    cpu.reg[S2] = VILLAGE_IDS + entry * 2;
    const v0 = cpu.call(stubs.label, [0x09a44000, id]) >>> 0;
    assert.equal(cpu.reg[16], COLOURS, "$s0 is kept");
    assert.equal(cpu.reg[S2], VILLAGE_IDS + entry * 2, "$s2 is kept");
    return { text: v0 === MESSAGE + id ? "game's" : cpu.string(v0), grey: cpu.u8(COLOURS) };
  };
  const select = (entry: number) => cpu.call(stubs.select, [HUD, entry]) | 0;
  /** A frame of an entry running: the menu's run call, then its layer's draw. */
  const run = (entry: number, buttons: number) => {
    const result = cpu.call(stubs.run, [HUD, entry, buttons]) | 0;
    prints.length = 0;
    windows.length = 0;
    arrows.length = boxes.length = pips.length = 0;
    assert.equal(cpu.call(stubs.draw, [HUD]), 0x1234, "the draw's result is passed back");
    assert.equal(cpu.u8(HUD + 0x534), 10, "the HUD's layer is put back");
    assert.equal(cpu.u8(PRINTER + 0x12f), 3, "the printer's too");
    return result;
  };
  /** The menu as the game keeps it, with `entry` running. */
  const open = (entry = sites.entry) => {
    cpu.setU8(HUD + fields.open, 1);
    cpu.setU8(HUD + fields.state, 1);
    cpu.setU8(HUD + fields.cursor, entry);
  };
  return {
    ...{
      cpu,
      hooks,
      label,
      select,
      run,
      open,
      calls,
      prints,
      placed,
      windows,
      rows,
      arrows,
      boxes,
      pips,
      /** The y of the cursor's row. */
      at: () => cursor,
      named: () => named,
      blob: g.blob,
      init: () => g.init(),
      drawMore,
    },
    entry: sites.entry,
  };
}

const both = (name: string, fn: (menu: number) => void) => {
  for (const [key, menu] of Object.entries(MENU)) test(`${key} menu: ${name}`, () => fn(menu));
};

both("the placeholder entry is Whetstone's: its label, not greyed", (menu) => {
  const g = game(menu);
  assert.deepEqual(g.label(0), { text: "game's", grey: 0xa }, "other rows are the game's");
  assert.deepEqual(g.label(g.entry), { text: "Whetstone", grey: 0 });
});

both("the draw the blob makes itself gets the game's fifth to eighth arguments", (menu) => {
  const g = game(menu);
  g.cpu.reg.set([5, 6, 7, 8], R.t0);
  g.cpu.call(g.hooks.menus[menu]!.draw, [HUD]);
  assert.deepEqual(g.drawMore, [[5, 6, 7, 8]]);
});

both("without the blob, or with nothing to set, the menu is the game's", (menu) => {
  for (const g of [game(menu, { loaded: false }), game(menu, { bare: true })]) {
    assert.deepEqual(g.label(g.entry), { text: "game's", grey: 0xa });
    g.select(g.entry);
    g.open();
    g.run(g.entry, B.cross);
    assert.deepEqual(g.calls, [
      { fn: "select", args: [HUD, g.entry] },
      { fn: "run", args: [HUD, g.entry, B.cross] },
      { fn: "draw", args: [HUD] },
    ]);
    assert.deepEqual(g.windows, []);
  }
});

both("other entries go to the game's select and run, arguments and all", (menu) => {
  const g = game(menu);
  assert.equal(g.select(9), 0);
  g.open(9);
  assert.equal(g.run(9, B.down), 0x2000);
  assert.deepEqual(g.calls, [
    { fn: "select", args: [HUD, 9] },
    { fn: "run", args: [HUD, 9, B.down] },
    { fn: "draw", args: [HUD] },
  ]);
  assert.deepEqual(g.windows, [], "no window of ours");
});

both("the entry opens a window of settings; ○ goes back and START closes", (menu) => {
  const g = game(menu);
  g.cpu.setU8(HUD + 0x5e8, 0x4 | 0x1);
  assert.equal(g.select(g.entry), 0, "it's taken");
  assert.equal(g.cpu.u8(HUD + 0x5e8), 0x1, "its empty help bar goes");
  g.open();
  assert.equal(g.run(g.entry, 0), 0, "it stays open");
  assert.deepEqual(g.windows, [3, 0], "the START menu's frame, and the help's");
  assert.ok(g.prints.includes("Numbers"), "its tab's name on the first row");
  assert.ok(!g.prints.includes("~B04"), "one tab: no L and R");
  assert.deepEqual(g.arrows, [g.rows[1]], "arrows on the setting's row, under the tab's");
  assert.ok(
    g.prints.some((p) => p.startsWith("Show the damage")),
    "its help",
  );
  assert.ok(g.prints.some((p) => p.includes("Whetstone")));
  assert.ok(g.prints.includes(WHETSTONE_VERSION), "the version on the title bar");
  assert.ok(g.prints.some((p) => p.includes("Damage numbers")));
  assert.ok(
    g.prints.some((p) => p.includes("TOTAL")),
    "the disc's mode until it's changed",
  );
  assert.equal(g.run(g.entry, B.circle), 0x2000);
  assert.equal(g.select(g.entry), 0);
  assert.equal(g.run(g.entry, B.start), 0x8);
  assert.ok(
    g.calls.every((c) => c.fn === "draw"),
    "the game's select and run never see it",
  );
});

both("the window goes when the menu does", (menu) => {
  const g = game(menu);
  g.select(g.entry);
  g.open();
  g.cpu.setU8(HUD + FIELDS[menu]!.open, 0); // closed by the game
  g.run(g.entry, 0);
  assert.deepEqual(g.windows, []);
});

both("an entry still running after a draw dropped the window can go back", (menu) => {
  const g = game(menu);
  g.cpu.setU8(HUD + 0x5e8, 0x4);
  g.select(g.entry);
  g.open();
  g.cpu.setU8(HUD + FIELDS[menu]!.open, 0);
  g.run(g.entry, 0); // its draw drops the window
  g.open();
  assert.equal(g.run(g.entry, 0), 0);
  assert.deepEqual(g.windows, [3, 0], "the window is back");
  g.cpu.setU8(HUD + FIELDS[menu]!.open, 0);
  g.run(g.entry, 0);
  g.open();
  assert.equal(g.run(g.entry, B.circle), 0x2000, "no write through a dropped HUD");
  assert.equal(g.cpu.u8(HUD + 0x5e8), 0x4, "and the help bar is back");
});

test("one menu's window doesn't draw in the other's layer", () => {
  const g = game(MENU.quest);
  g.select(g.entry);
  g.open();
  g.windows.length = 0;
  g.cpu.setU8(HUD + FIELDS[MENU.village]!.open, 1);
  g.cpu.native.set(SITES[MENU.village]!.draw.target, () => 0x1234);
  assert.equal(g.cpu.call(g.hooks.menus[MENU.village]!.draw, [HUD]), 0x1234);
  assert.deepEqual(g.windows, []);
  g.cpu.call(g.hooks.menus[MENU.quest]!.draw, [HUD]);
  assert.deepEqual(g.windows, [3, 0], "but does in its own");
});

both("changing damage numbers keeps the choice in the save and is used at once", (menu) => {
  const g = game(menu);
  g.select(g.entry);
  g.open();
  g.run(g.entry, B.right);
  assert.equal(g.cpu.u8(SAVED_MODE), 3, "split, kept as its choice + 1");
  assert.ok(g.prints.includes("SPLIT"));
  g.run(g.entry, B.cross);
  assert.equal(g.cpu.u8(SAVED_MODE), 1, "off, after split");
  g.run(g.entry, B.left);
  assert.equal(g.cpu.u8(SAVED_MODE), 3, "left goes back round");
  // Loaded again (another save load): the choice holds over the disc's.
  g.init();
  g.select(g.entry);
  g.run(g.entry, 0);
  assert.ok(g.prints.includes("SPLIT"));
});

both("each feature's setting is a row; up and down move the arrows and the help", (menu) => {
  const g = game(menu, { hp: true });
  g.select(g.entry);
  g.open();
  g.run(g.entry, 0);
  const names = g.prints.filter((p) => p === "Monster health" || p === "Damage numbers");
  assert.deepEqual(names, ["Monster health", "Damage numbers"], "in the web app's order");
  assert.equal(g.rows.length, 5, "the tab's row, and status and Comrade numbers");
  assert.ok(g.prints.includes("Status numbers"));
  assert.ok(g.prints.includes("Comrade numbers"));
  assert.deepEqual(g.arrows, [g.rows[1]]);
  assert.ok(
    g.prints.some((p) => p.startsWith("A health gauge")),
    "with its help",
  );
  assert.ok(g.prints.includes("OFF"), "the disc's monster health");
  g.run(g.entry, B.right);
  assert.equal(g.cpu.u8(saved("monster_hp")), 2, "on the map, kept as its choice + 1");
  assert.equal(g.cpu.u8(SAVED_MODE), 0, "damage numbers untouched");
  assert.ok(g.prints.includes("ON MAP"));
  g.run(g.entry, B.down);
  assert.deepEqual([g.arrows, g.at(), g.named()], [[g.rows[2]], g.rows[2], "Damage numbers"]);
  assert.ok(
    g.prints.some((p) => p.startsWith("Show the damage")),
    "with its help",
  );
});

both("the entry's help bar describes it, while the bar shows", (menu) => {
  const g = game(menu);
  const fields = FIELDS[menu]!;
  const draw = (cursor: number, bar: number) => {
    g.cpu.setU8(HUD + fields.open, 1);
    g.cpu.setU8(HUD + fields.state, 0);
    g.cpu.setU8(HUD + fields.cursor, cursor);
    g.cpu.setU8(HUD + 0x5e8, bar);
    g.prints.length = 0;
    g.cpu.call(g.hooks.menus[menu]!.draw, [HUD]);
    return g.prints.length;
  };
  assert.equal(draw(g.entry, 0x4), 2);
  assert.equal(draw(g.entry, 0x1), 0, "no bar, no text");
  assert.equal(draw(g.entry - 1, 0x4), 0, "other entries have the game's");
});

both("closing the window puts the help bar back for the list only", (menu) => {
  const g = game(menu);
  const close = (bar: number, button: number) => {
    g.cpu.setU8(HUD + 0x5e8, bar);
    g.select(g.entry);
    g.open();
    g.run(g.entry, button);
    return g.cpu.u8(HUD + 0x5e8);
  };
  assert.equal(close(0x5, B.circle), 0x5);
  assert.equal(close(0x1, B.circle), 0x1, "it wasn't showing");
  assert.equal(close(0x5, B.start), 0x1, "the menu's closing");
});

both("settings go in tabs by group, turned with L and R; a long tab has pages", (menu) => {
  const g = game(menu);
  // Damage and status numbers (Numbers), then 3 Camera settings and 13 Hunter ones.
  const add = g.blob.symbols.get("rf_add_setting")!;
  g.select(g.entry);
  g.open();
  g.run(g.entry, 0);
  const SETTING = 0x09b10000;
  const value = SETTING + 0x40;
  g.cpu.write(value, Buffer.from("ON\0"));
  g.cpu.setU32(value + 8, value);
  const rows = [
    ...[0, 1].map((k) => [`Cam ${k}`, 3] as const),
    ...Array.from({ length: 13 }, (_, k) => [`Hunt ${k}`, 4] as const),
  ];
  rows.forEach(([name, group], k) => {
    const at = SETTING + 0x100 + k * 0x40;
    g.cpu.write(at + 0x24, Buffer.from(`${name}\0`));
    // struct rf_setting: name, help, choices, count, get, set, group, grey, kind.
    [at + 0x24, 0, value + 8, 1, SETTING, SETTING, group, 0, 0].forEach((v, i) =>
      g.cpu.setU32(at + i * 4, v),
    );
    g.cpu.call(add, [at]);
  });
  g.cpu.native.set(SETTING, () => 0);
  const named = new Set(["Damage numbers", "Comrade numbers", ...rows.map(([n]) => n)]);
  /** The tab, its page's first and last row names, and the cursor's row, after `buttons`. */
  const page = (buttons: number) => {
    g.run(g.entry, buttons);
    const tab = g.prints.find((p) => ["Numbers", "Camera", "Hunter"].includes(p));
    const names = g.prints.filter((p) => named.has(p));
    return [tab, names[0], names.at(-1), g.rows.indexOf(g.at()) - 1];
  };
  assert.deepEqual(page(0), ["Numbers", "Damage numbers", "Comrade numbers", 0]);
  assert.ok(g.prints.includes("~B04") && g.prints.includes("~B05"), "L and R on the tab's row");
  assert.ok(!g.prints.some((p) => /^\d+\/\d+$/.test(p)), "a short tab has no page count");
  assert.deepEqual(page(B.down), ["Numbers", "Damage numbers", "Comrade numbers", 1]);
  assert.deepEqual(page(B.r), ["Camera", "Cam 0", "Cam 1", 1], "on the same line");
  assert.deepEqual(page(B.r), ["Hunter", "Hunt 0", "Hunt 10", 1], "11 rows a page");
  assert.equal(g.rows.length, 12);
  assert.ok(g.prints.includes("1/2"), "the title bar counts a long tab's pages");
  assert.deepEqual(page(B.up), ["Hunter", "Hunt 0", "Hunt 10", 0]);
  assert.deepEqual(page(B.up), ["Hunter", "Hunt 11", "Hunt 12", 1], "up wraps to the last");
  assert.ok(g.prints.includes("2/2"));
  assert.deepEqual(
    page(B.r),
    ["Numbers", "Damage numbers", "Comrade numbers", 2],
    "past empty tabs, round, on the tab's last row",
  );
  assert.deepEqual(page(B.l), ["Hunter", "Hunt 0", "Hunt 10", 2], "and back");
  assert.deepEqual(page(B.l), ["Camera", "Cam 0", "Cam 1", 1]);
  assert.deepEqual(page(B.l), ["Numbers", "Damage numbers", "Comrade numbers", 1]);
  assert.deepEqual(page(B.down), ["Numbers", "Damage numbers", "Comrade numbers", 2]);
  assert.deepEqual(page(B.r), ["Camera", "Cam 0", "Cam 1", 1], "a short tab's last row");
});

both(
  "a setting that says it's grey is, and only it; the cursor's name is yellow all the same",
  (menu) => {
    const g = game(menu);
    const GET = 0x09b10000;
    const GREY = GET + 8;
    const value = GET + 0x40;
    g.cpu.write(value, Buffer.from("ON\0"));
    g.cpu.setU32(value + 8, value);
    let grey = 1;
    g.cpu.native.set(GET, () => 0);
    g.cpu.native.set(GREY, () => grey);
    // The HUD tab's, and the Camera tab's: the same rows.
    const rows = [
      ...[0, 3].flatMap((group) => [["First", group, 0] as const]),
      ...[["Twenty columns wide.", 0, GREY] as const, ["Short", 3, GREY] as const],
    ];
    rows.forEach(([name, group, isGrey], k) => {
      const at = GET + 0x100 + k * 0x40;
      g.cpu.write(at + 0x24, Buffer.from(`${name}\0`));
      [at + 0x24, 0, value + 8, 1, GET, GET, group, isGrey, 0].forEach((v, i) =>
        g.cpu.setU32(at + i * 4, v),
      );
      g.cpu.call(g.blob.symbols.get("rf_add_setting")!, [at]);
    });
    g.select(g.entry);
    g.open();
    g.run(g.entry, 0);
    // Its colour ends with it: the next thing printed would keep it.
    assert.ok(g.prints.includes("~C10Twenty columns wide.~C00"));
    g.run(g.entry, B.down);
    assert.equal(g.named(), "Twenty columns wide.");
    g.run(g.entry, B.up);
    for (let k = 0; k < 8 && !g.prints.some((p) => p.includes("Short")); k++) g.run(g.entry, B.r);
    assert.ok(
      g.prints.includes("~C10Short~C00"),
      "with none of the longer name's letters after it",
    );
    grey = 0;
    g.run(g.entry, 0);
    assert.ok(g.prints.includes("Short"));
  },
);

both("the row you're on has a pip for each of its values when they're more than two", (menu) => {
  const g = game(menu, { hp: true });
  g.select(g.entry);
  g.open();
  g.run(g.entry, 0);
  // Monster health and damage numbers have three, status and Comrade numbers are switches.
  const at = (row: number) => g.pips.filter((p) => p.y === g.rows[row]).map((p) => p.on);
  assert.deepEqual([1, 2, 3, 4].map(at), [[true, false, false], [], [], []]);
  g.run(g.entry, B.right);
  assert.deepEqual(at(1), [false, true, false]);
  g.run(g.entry, B.left);
  g.run(g.entry, B.left);
  assert.deepEqual(at(1), [false, false, true], "round to the last");
  g.run(g.entry, B.down);
  assert.deepEqual([1, 2, 3, 4].map(at), [[], [false, true, false], [], []]);
  g.run(g.entry, B.down);
  assert.deepEqual(g.pips, [], "a switch has none");
});

both(
  "a value of 9 columns ends where its row's box or icon starts, and a short one is centred",
  (menu) => {
    const g = game(menu);
    const FN = 0x09b10000;
    // Spanish's Vinculado and RECHAZADO are 9 columns.
    const rows = [
      ["CHOICE999", 0],
      ["SWITCH999", 1],
      ["OPENED999", 2],
      ["SHORT", 1],
    ] as const;
    g.cpu.native.set(FN, () => 0);
    rows.forEach(([value, kind], i) => {
      const at = FN + 0x100 + i * 0x80;
      g.cpu.write(at + 0x24, Buffer.from(`Row ${i}\0`));
      g.cpu.write(at + 0x60, Buffer.from(`${value}\0`));
      g.cpu.setU32(at + 0x40, at + 0x60);
      [at + 0x24, 0, at + 0x40, 1, FN, FN, 0, 0, kind].forEach((v, k) =>
        g.cpu.setU32(at + k * 4, v),
      );
      g.cpu.call(g.blob.symbols.get("rf_add_setting")!, [at]);
    });
    g.select(g.entry);
    g.open();
    g.run(g.entry, 0);
    const icon = g.placed.get("~B01")!;
    const middle = 232 + 191;
    assert.deepEqual(
      rows.map(([value]) => g.placed.get(value)),
      [middle - 31, icon - 63, icon - 63, middle - 17],
    );
  },
);

both("a percentage or a volume has no pips", (menu) => {
  const g = game(menu);
  const FN = 0x09b10000;
  const texts = [
    ["LOW", "MID", "HIGH"],
    ["0%", "50%", "100%"],
    ["0", "1", "2"],
  ];
  g.cpu.native.set(FN, () => 1);
  texts.forEach((choices, i) => {
    const at = FN + 0x100 + i * 0x100;
    g.cpu.write(at + 0x24, Buffer.from(`Row ${i}\0`));
    choices.forEach((c, k) => {
      g.cpu.write(at + 0x60 + k * 8, Buffer.from(`${c}\0`));
      g.cpu.setU32(at + 0x40 + k * 4, at + 0x60 + k * 8);
    });
    [at + 0x24, 0, at + 0x40, 3, FN, FN, 0, 0, 0].forEach((v, k) => g.cpu.setU32(at + k * 4, v));
    g.cpu.call(g.blob.symbols.get("rf_add_setting")!, [at]);
  });
  g.select(g.entry);
  g.open();
  g.run(g.entry, 0);
  assert.deepEqual(
    g.pips.map((p) => p.on),
    [false, true, false],
  );
  for (const _ of [1, 2]) {
    g.run(g.entry, B.down);
    assert.deepEqual(g.pips, []);
  }
});

both("a switch has a tick box, one that opens a window a button, and a choice arrows", (menu) => {
  const g = game(menu);
  const FN = 0x09b10000;
  const text = FN + 0x80;
  g.cpu.write(text, Buffer.from("OFF\0ON\0\0"));
  g.cpu.setU32(text + 8, text);
  g.cpu.setU32(text + 12, text + 4);
  const choice = [0, 0, 0];
  const sets: number[][] = [];
  ["Choice", "Switch", "Opens"].forEach((name, kind) => {
    const at = FN + 0x100 + kind * 0x40;
    const [get, set] = [FN + kind * 8, FN + 0x40 + kind * 8];
    g.cpu.native.set(get, () => choice[kind]!);
    g.cpu.native.set(set, () => {
      choice[kind] = g.cpu.reg[4]!;
      sets.push([kind, choice[kind]]);
      return 0;
    });
    g.cpu.write(at + 0x24, Buffer.from(`${name}\0`));
    [at + 0x24, 0, text + 8, 2, get, set, 0, 0, kind].forEach((v, i) =>
      g.cpu.setU32(at + i * 4, v),
    );
    g.cpu.call(g.blob.symbols.get("rf_add_setting")!, [at]);
  });
  g.select(g.entry);
  g.open();
  g.run(g.entry, 0);
  assert.deepEqual(g.arrows, [g.rows[1]]);
  assert.deepEqual(g.boxes, [{ y: g.rows[2], on: false }]);
  assert.equal(g.prints.filter((p) => p === "~B01").length, 1);
  g.run(g.entry, B.down);
  assert.deepEqual([g.arrows, g.at()], [[], g.rows[2]]);
  for (const b of [B.cross, B.left, B.right]) g.run(g.entry, b);
  assert.deepEqual(g.boxes, [{ y: g.rows[2], on: true }]);
  g.run(g.entry, B.down);
  assert.deepEqual([g.arrows, g.at()], [[], g.rows[3]]);
  assert.deepEqual(sets.splice(0), [
    [1, 1],
    [1, 0],
    [1, 1],
  ]);
  for (const b of [B.left, B.right]) g.run(g.entry, b);
  assert.deepEqual(sets, [], "only the button on its row opens it");
  g.run(g.entry, B.cross);
  assert.equal(sets.length, 1);
  const GREY = FN + 0x60;
  let grey = 1;
  g.cpu.native.set(GREY, () => grey);
  g.cpu.setU32(FN + 0x100 + 2 * 0x40 + 0x1c, GREY);
  g.run(g.entry, 0);
  assert.ok(!g.prints.includes("~B01"), "no button while it's grey");
  grey = 0;
  g.run(g.entry, 0);
  assert.ok(g.prints.includes("~B01"));
});

both(
  "the window opens again on the tab last open, on its first row, until the game loads",
  (menu) => {
    const g = game(menu, { hp: true });
    // Monster health, damage and status numbers (Numbers), and a Camera setting.
    const SETTING = 0x09b10000;
    const value = SETTING + 0x40;
    g.cpu.write(value, Buffer.from("ON\0"));
    g.cpu.setU32(value + 8, value);
    const at = SETTING + 0x100;
    g.cpu.write(at + 0x28, Buffer.from("Cam\0"));
    g.cpu.write(at + 0x30, Buffer.from("Its help\0"));
    g.cpu.native.set(SETTING, () => 0);
    const addCamera = () => g.cpu.call(g.blob.symbols.get("rf_add_setting")!, [at]);
    [at + 0x28, at + 0x30, value + 8, 1, SETTING, SETTING, 3, 0, 0].forEach((v, i) =>
      g.cpu.setU32(at + i * 4, v),
    );
    addCamera();
    const tab = () => g.prints.find((p) => p === "Numbers" || p === "Camera");
    g.select(g.entry);
    g.open();
    g.run(g.entry, B.down);
    assert.equal(tab(), "Numbers");
    assert.equal(g.at(), g.rows[2]);
    g.run(g.entry, B.r);
    assert.equal(tab(), "Camera");
    assert.equal(g.run(g.entry, B.circle), 0x2000, "back to the menu");
    g.select(g.entry);
    g.open();
    g.run(g.entry, 0);
    assert.equal(tab(), "Camera", "the same tab");
    assert.equal(g.at(), g.rows[1], "on its first row");
    // The game loaded again: the features add their settings again, and the first tab opens.
    g.init();
    addCamera();
    g.select(g.entry);
    g.open();
    g.run(g.entry, 0);
    assert.equal(tab(), "Numbers");
    assert.deepEqual(g.arrows, [g.rows[1]]);
  },
);
