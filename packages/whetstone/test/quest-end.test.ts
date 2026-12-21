import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { Edits } from "../src/edits.js";
import { loadGame, type GameData, type LoadedOverlay } from "../src/game/load.js";
import { applyMods } from "../src/mods.js";
import { BLOB_ISO_PATH } from "../src/patches/code-loader.js";
import {
  GAUGES_SIGNATURE,
  HUD_UPDATE_SIGNATURE,
  MENU_DRAW_SIGNATURE,
  MENU_LABEL_SIGNATURE,
  MENU_RUN_SIGNATURE,
  MENU_SELECT_SIGNATURE,
  PAD_READ_SIGNATURE,
  VILLAGE_DRAW_SIGNATURE,
  VILLAGE_LABEL_SIGNATURE,
  VILLAGE_LIST_SIGNATURE,
  VILLAGE_RUN_SIGNATURE,
  VILLAGE_SELECT_SIGNATURE,
  findMenuSites,
  type HookSites,
} from "../src/patches/game-hooks.js";
import {
  EQUIPMENT_ICON_SIGNATURE,
  FILL_SIGNATURE,
  ITEM_ICON_SIGNATURE,
  ITEM_ICON_SIGNATURE_AT,
  TEXT_SETTERS,
  WINDOW_SIGNATURE,
} from "../src/patches/hud-text.js";
import { ARROWS_SIGNATURE, BOX_SIGNATURE } from "../src/patches/menu.js";
import { codeSegment, hi16, jalTo } from "../src/patches/mips.js";
import {
  ICON_PANEL_SIGNATURE,
  ICON_PANEL_SPRITE_CALL,
  SPRITE_TABLE_WORDS,
} from "../src/patches/monster-hp.js";
import { QUEST_REWARD_SIGNATURE } from "../src/patches/poogie-luck.js";
import { findQuestEndExterns, questEndObjects, STEPS, SYNC } from "../src/patches/quest-end.js";
import { HELP_DRAW_SIGNATURE, REWARD_UPDATE_SIGNATURE } from "../src/patches/send-all.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { buildFixtureDisc, patchInMemory } from "./fixtures.js";
import { BUTTON, HUD, QUEST, SAVE, VADDR, bootBlob } from "./game.js";
import { syntheticGame } from "./synthetic-game.js";

// --- Finding the game's code ---

const CODE = 0x100;
const SIZE = 0x10000;
/** Where the game's code goes, clear of `syntheticGame`'s own 0x1000 bytes. */
const AT = {
  setters: VADDR + 0x2000,
  fill: VADDR + 0x2400,
  window: VADDR + 0x2800,
  itemIcon: VADDR + 0x2c00,
  equipmentIcon: VADDR + 0x3000,
  print: VADDR + 0x3400,
  pad: VADDR + 0x3800,
  padRead: VADDR + 0x3c00,
  hudUpdate: VADDR + 0x4000,
  gauges: VADDR + 0x4400,
  rewardRoll: VADDR + 0x4800,
  calls: VADDR + 0x4c00,
  steps: VADDR + 0x5000,
  help: VADDR + 0x5400,
  helpRect: VADDR + 0x5800,
  box: VADDR + 0x5c00,
  arrows: VADDR + 0x6000,
  menus: VADDR + 0x6400,
  /** What the START menus' calls go to. */
  menuCalls: VADDR + 0x7000,
  menuIds: VADDR + 0x7800,
  rewardUpdate: VADDR + 0x8000,
  sound: VADDR + 0x8c00,
  sync: VADDR + 0x9000,
  iconPanel: VADDR + 0x9400,
  sprite: VADDR + 0x9800,
};
/** The HUD's sprite table, as the stretched-sprite routine loads it. */
const SPRITE_TABLE = 0x089391a8;
/** The quest menu's label IDs: Items to Abandon Quest, and the placeholder. */
const MENU_IDS = Array.from({ length: 12 }, (_, k) => 0x6d + k);
const ABANDON_ID = 0x77;

/** JP's steps: EU's with its own addresses. */
const JP_STEPS = STEPS.map((word, k) => {
  const own: Record<number, number> = {
    ...{ 6: 0x244295a0, 9: 0x3c02089c, 10: 0x0e21450f, 11: 0x8c447508, 13: 0x3c02089c },
    ...{ 14: 0x0e20c280, 15: 0x8c446cbc, 37: 0x0e21cace, 43: 0x3c02089c, 44: 0x8c447508 },
    ...{ 46: 0x0e21450f, 47: 0x944595a2, 49: 0x3c02089c, 50: 0x0e20c280, 51: 0x8c446cbc },
  };
  return own[k] ?? word;
});
/** Not the game's: step 0 sets a banner of another length. */
const OTHER_STEPS = STEPS.map((word, k) => (k === 17 ? 0x24020097 : word));

/** `syntheticGame`'s EBOOT (the code loader's sites) over `onto`, with `steps`, the hooks' sites and the prompt's. */
function eboot(
  steps: readonly number[],
  onto: Buffer = Buffer.alloc(CODE + SIZE),
  sync: readonly number[] = SYNC,
): Buffer {
  const elf = Buffer.from(onto);
  syntheticGame().elf.copy(elf);
  elf.writeUInt32LE(SIZE, 0x44);
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + vaddr - VADDR + k * 4));
  put(AT.setters, TEXT_SETTERS);
  put(AT.fill, FILL_SIGNATURE);
  put(AT.window, WINDOW_SIGNATURE);
  put(AT.window + 0xfc, [jalTo(AT.print)]);
  put(AT.itemIcon, [0x27bdffb0]);
  put(AT.itemIcon + ITEM_ICON_SIGNATURE_AT, ITEM_ICON_SIGNATURE);
  put(AT.equipmentIcon, EQUIPMENT_ICON_SIGNATURE);
  // The main loop: `lui; jal padRead; lw`, then `lui; jal reset; lw` with the printer.
  put(AT.pad - 4, [0x3c0208a6, jalTo(AT.padRead), 0x8c442c64]);
  put(AT.pad + 8, [0x3c0208a6, jalTo(AT.print), 0x8c4431a8]);
  put(AT.padRead, PAD_READ_SIGNATURE);
  put(AT.padRead + 0x14, [jalTo(AT.print + 0x100)]);
  put(AT.hudUpdate, HUD_UPDATE_SIGNATURE);
  put(AT.gauges, GAUGES_SIGNATURE);
  put(AT.gauges + 0x14, [0x8c831194]);
  put(AT.rewardRoll, [0x27bdffd0]);
  put(AT.rewardRoll + 0x40, QUEST_REWARD_SIGNATURE);
  put(AT.calls, [jalTo(AT.gauges), 0, jalTo(AT.rewardRoll), 0]);
  put(AT.steps, steps);
  // The monster icon panel, whose sprite call is the stretched-sprite routine, which loads the table.
  put(AT.iconPanel, ICON_PANEL_SIGNATURE);
  put(AT.iconPanel + ICON_PANEL_SPRITE_CALL, [jalTo(AT.sprite)]);
  put(AT.sprite + SPRITE_TABLE_WORDS.sprite[0], [0x3c020000 | hi16(SPRITE_TABLE)]);
  put(AT.sprite + SPRITE_TABLE_WORDS.sprite[1], [0x24420000 | (SPRITE_TABLE & 0xffff)]);
  put(AT.sync, sync);
  put(AT.help, HELP_DRAW_SIGNATURE);
  put(AT.help + 0x25c, [0x3c100000 | hi16(AT.helpRect), 0x26100000 | (AT.helpRect & 0xffff)]);
  // The reward screen's update, for the menus' sound.
  put(AT.rewardUpdate, REWARD_UPDATE_SIGNATURE);
  for (const [offset, word] of [
    ...[[0x6c, 0x3c0208a6] as const, [0x70, 0x8c442d8c] as const, [0x8c, jalTo(AT.sound)] as const],
    ...[
      [0xf4, 0x3c0208a6] as const,
      [0x14c, 0x8c442d80] as const,
      [0x150, jalTo(AT.sound)] as const,
    ],
    ...[
      [0x1a0, jalTo(AT.sound)] as const,
      [0x1c0, 0x30624000] as const,
      [0x1c8, 0x30622000] as const,
    ],
    ...[[0x260, 0x92830000] as const, [0x268, 0x10620000] as const, [0x270, 0xa2820000] as const],
    ...[[0x72c, jalTo(AT.sound)] as const, [0x74c, jalTo(AT.sound)] as const],
  ]) {
    put(AT.rewardUpdate + offset, [word]);
  }
  put(AT.box, BOX_SIGNATURE);
  put(AT.arrows, ARROWS_SIGNATURE);
  // The START menus' code, 0x100 bytes each, with its calls.
  const menu = (k: number, words: readonly number[], own: readonly [number, number][]) => {
    put(AT.menus + k * 0x100, words);
    for (const [offset, word] of own) put(AT.menus + k * 0x100 + offset, [word]);
  };
  const called = (k: number) => jalTo(AT.menuCalls + k * 0x40);
  menu(0, MENU_LABEL_SIGNATURE, [
    [0x0, 0x3c020000 | hi16(AT.menuIds)],
    [0x8, 0x24420000 | (AT.menuIds & 0xffff)],
    [0x24, called(0)],
  ]);
  menu(1, MENU_SELECT_SIGNATURE, [[0x10, called(1)]]);
  put(AT.menuCalls + 0x40 + 8, [0x2c61000c]);
  menu(2, MENU_RUN_SIGNATURE, [[0x4, called(2)]]);
  menu(3, MENU_DRAW_SIGNATURE, [[0x24, called(3)]]);
  menu(4, VILLAGE_LIST_SIGNATURE, []);
  menu(5, VILLAGE_LABEL_SIGNATURE, [[0x10, called(5)]]);
  menu(6, VILLAGE_SELECT_SIGNATURE, [
    [0x8, 0x30624000],
    [0x18, called(6)],
  ]);
  menu(7, VILLAGE_RUN_SIGNATURE, [[0, called(7)]]);
  put(AT.menuCalls + 7 * 0x40 + 0x10, [0x2c41000d]);
  menu(8, VILLAGE_DRAW_SIGNATURE, [[0x2c, called(8)]]);
  MENU_IDS.forEach((id, k) => elf.writeUInt16LE(id, CODE + AT.menuIds - VADDR + k * 2));
  return elf;
}

const externsOf = (elf: Buffer) => {
  const segment = codeSegment(elf)!;
  const menus = findMenuSites(elf, segment);
  if (typeof menus === "string") return menus;
  return findQuestEndExterns(elf, { segment, pad: AT.pad } as unknown as HookSites, menus);
};

test("the quest START menu's Combine is its table's second label ID", () => {
  const elf = eboot(STEPS);
  const menus = findMenuSites(elf, codeSegment(elf)!);
  assert.ok(typeof menus !== "string");
  assert.equal(menus[0]!.combine, MENU_IDS[1]);
});

test("the quest end steps are found, with Abandon Quest and what the prompt is drawn with, on EU and JP", () => {
  for (const steps of [STEPS, JP_STEPS]) {
    assert.deepEqual(externsOf(eboot(steps)), {
      rf_abandon_id: ABANDON_ID,
      rf_help_rect: AT.helpRect,
      rf_sound: AT.sound,
      rf_sound_object: 0x08a62d8c,
      rf_window: AT.window,
      rf_printer: 0x08a631a8,
      rf_print: AT.print,
      rf_hud_sprite: AT.sprite,
      rf_hud_sprites: SPRITE_TABLE,
    });
  }
});

test("an EBOOT without the game's quest end steps is left out", () => {
  assert.match(String(externsOf(eboot([]))), /quest end doesn't match/);
  assert.match(String(externsOf(eboot(OTHER_STEPS))), /quest end doesn't match/);
});

test("an EBOOT without the HUD's sprite code is left out", () => {
  const elf = eboot(STEPS);
  elf.fill(
    0,
    CODE + AT.iconPanel - VADDR,
    CODE + AT.iconPanel - VADDR + ICON_PANEL_SIGNATURE.length * 4,
  );
  assert.match(String(externsOf(elf)), /HUD sprite code doesn't match/);
});

test("an EBOOT whose party sync isn't the game's is left out", () => {
  assert.match(String(externsOf(eboot(STEPS, undefined, []))), /party sync doesn't match/);
  const other = SYNC.map((word, k) => (k === 1 ? 0x2402000e : word)); // waits for three hunters
  assert.match(String(externsOf(eboot(STEPS, undefined, other))), /party sync doesn't match/);
  const twice = eboot(STEPS);
  SYNC.forEach((w, k) => twice.writeUInt32LE(w, CODE + AT.sync + 0x20 - VADDR + k * 4));
  assert.match(String(externsOf(twice)), /party sync doesn't match/);
});

test("a help bar whose window isn't where it should be is left out", () => {
  const at = CODE + AT.help + 0x25c - VADDR;
  for (const [lui, addiu] of [
    [0, 0], // other code
    [0x3c1009a0, 0x26100000], // an address outside the EBOOT's code
  ]) {
    const elf = eboot(STEPS);
    elf.writeUInt32LE(lui!, at);
    elf.writeUInt32LE(addiu!, at + 4);
    assert.match(String(externsOf(elf)), /help bar doesn't match/);
  }
});

/** The fixture's game, with the code above in its EBOOT and overlays when `steps` is given. */
async function fixtureGame(steps?: readonly number[]): Promise<GameData> {
  const image = patchInMemory(buildFixtureDisc());
  const game = await loadGame(image.source, image.iso);
  if (!steps) return game;
  const grown = (overlay: LoadedOverlay, words: readonly number[]) => {
    const { buf } = overlay.ovl.reader;
    const start = (buf.length + 3) & ~3;
    const out = Buffer.alloc(start + words.length * 4);
    buf.copy(out);
    words.forEach((w, k) => out.writeUInt32LE(w >>> 0, start + k * 4));
    return { ...overlay, ovl: parseOvl(out) };
  };
  const gameTask = grown(game.gameTask, [jalTo(AT.hudUpdate), 0, jalTo(AT.hudUpdate), 0]);
  const gameSub = grown(game.gameSub, [0x2a020060, 0x26731078]); // a loop over the 96 Guild Cards
  const overlays = new Map([gameTask, gameSub].map((o) => [o.index, o.ovl.reader.buf]));
  const dataBin = Object.create(game.dataBin, {
    read: { value: (index: number) => overlays.get(index) ?? game.dataBin.read(index) },
  }) as GameData["dataBin"];
  return { ...game, gameTask, gameSub, dataBin, eboot: eboot(steps, game.eboot) };
}

test("the quest end goes on every disc whose code matches, and the log says when it can't", async () => {
  const run = async (steps?: readonly number[]) => {
    const game = await fixtureGame(steps);
    const edits = new Edits(game);
    const { reports } = applyMods(game, edits, defaultWhetstoneSettings());
    const own = reports.filter((r) => r.title === "Quest end");
    assert.equal(own.length, 1);
    return { summary: own[0]!.summary ?? "", blob: edits.discFiles.get(BLOB_ISO_PATH) };
  };
  const on = await run(STEPS);
  assert.match(on.summary, /^Quest end: After a quest there are two minutes/);
  assert.ok(on.blob?.includes("End Quest"), "the prompt is in the blob");
  const other = await run(OTHER_STEPS);
  assert.match(other.summary, /not applied \(this EBOOT's quest end doesn't match\)/);
  assert.ok(!other.blob?.includes("End Quest"));
  // The fixture's own EBOOT has none of the game's code.
  assert.match((await run()).summary, /^Quest end: not applied/);
});

// --- The blob ---

const PAUSE = SAVE + 0x6af1a;
/** The START menu: open, its state (0 the list, 1 an entry running) and cursor; the help bar's flags and message. */
const MENU_OPEN = HUD + 0x52d;
const MENU_STATE = HUD + 0x57c;
const MENU_CURSOR = HUD + 0x57d;
const HELP_SHOWS = HUD + 0x5e8;
const HELP_MESSAGE = HUD + 0x5fc;
/** Bit 1 hides the gauges. */
const HUD_FLAGS = HUD + 0x1194;
/** The quest, in the HUD object: its state, step, flags and countdown. */
const STEP = QUEST + 1;
const FLAGS = QUEST + 0x28;
const COUNTDOWN = QUEST + 0x710;
const PRINTER = 0x08a70000;
const PRINTER_GLOBAL = 0x08a631a8;
const WINDOW = 0x0882fc50;
const PRINT = 0x088920a8;
const SPRITE = 0x0882c000;
/** The printer's glyph width and height (blob/game.h), and the HUD's own size, put back after the prompt. */
const PRINTER_GLYPH_W = 0x12c;
const PRINTER_GLYPH_H = 0x12d;
const HUD_GLYPH = 20;
const HELP_RECT = 0x0893b16c;
const SOUND = 0x08883988;
const SOUND_OBJECT = 0x08a62d8c;
const HUNT = 0x2;
const TREASURE = 0x80012;
/** A `struct rf_menu`, the stack's, and the game's functions it names. */
const CALL = 0x09ffd000;
const COLOUR = 0x09ffd100;
const GAME_CALL = 0x08848000;
const LABEL_CALL = 0;
const SELECT_CALL = 1;
const RUN_CALL = 2;
const DRAW_CALL = 3;
const ABANDON = 10;
const { cross: CROSS, circle: CIRCLE, start: START, left: LEFT, right: RIGHT } = BUTTON;

/**
 * The blob, and a frame of the game: the HUD, then the quest's state 1 as the game runs it.
 * `hud.on` is whether the HUD is drawn: the game skips its hook when it isn't.
 */
function game(flags = HUNT, confirm: number = CROSS) {
  const back = CROSS + CIRCLE - confirm;
  const g = bootBlob({
    objects: questEndObjects(),
    externs: {
      rf_window: WINDOW,
      rf_print: PRINT,
      rf_printer: PRINTER_GLOBAL,
      rf_hud_sprite: SPRITE,
      rf_hud_sprites: SPRITE_TABLE,
      rf_help_rect: HELP_RECT,
      rf_abandon_id: ABANDON_ID,
      rf_menu_confirm: confirm,
      rf_menu_back: back,
      rf_sound: SOUND,
      rf_sound_object: SOUND_OBJECT,
    },
  });
  const { cpu } = g;
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU8(PRINTER + PRINTER_GLYPH_W, HUD_GLYPH);
  cpu.setU8(PRINTER + PRINTER_GLYPH_H, HUD_GLYPH);
  cpu.setU32(FLAGS, flags);
  const texts: string[] = [];
  /** Each print's glyph size, as the printer has it then. */
  const sizes: number[] = [];
  /** The HUD sprites drawn: where, how wide and which. */
  const sprites: { x: number; y: number; w: number; h: number; id: number }[] = [];
  cpu.native.set(SPRITE, (c) => {
    const [x, y, w, h, id] = [5, 6, 7, 8, 9].map((r) => c.reg[r]! >>> 0) as [
      number,
      number,
      number,
      number,
      number,
    ];
    sprites.push({ x, y, w, h, id });
    return 0;
  });
  const helps: string[] = [];
  const questions: string[] = [];
  let sounds = 0;
  cpu.native.set(SOUND, () => (sounds++, 0));
  cpu.native.set(WINDOW, (c) => {
    const text = c.reg[6]! >>> 0;
    if (c.reg[5]! >>> 0 === HELP_RECT) helps.push(c.string(text));
    else questions.push(c.string(text));
    return 0;
  });
  cpu.native.set(PRINT, (c) => {
    texts.push(c.string(c.reg[8]! >>> 0));
    sizes.push(c.u8(PRINTER + PRINTER_GLYPH_W));
    return 0;
  });
  /** The menu's state and help message, as the game's own layer draw sees them. */
  const drawn: { state: number; message: number }[] = [];
  cpu.native.set(GAME_CALL, (c) => {
    drawn.push({ state: c.u8(MENU_STATE), message: c.u16(HELP_MESSAGE) });
    return 0;
  });
  const hook = (n: number, arg: number) => g.hook(n, arg);
  g.init();
  /** A call of the START menu's hook: its result, or null when it's left to the game. */
  const menuCall = (site: number, ...args: number[]) => {
    [0, 1, 2, 3].forEach((k) => cpu.setU32(CALL + k * 4, args[k] ?? 0));
    cpu.setU32(CALL + 16, COLOUR);
    cpu.setU32(CALL + 24, site);
    cpu.setU32(CALL + 28, GAME_CALL);
    cpu.setU32(CALL + 32, 0);
    hook(8, CALL);
    return cpu.u32(CALL + 32) ? cpu.u32(CALL + 36) | 0 : null;
  };
  /** The row's label and colour, or null when it's the game's own. */
  const label = (id: number, menu = 0) => {
    cpu.setU8(COLOUR, 0xa);
    const text = menuCall(menu * 4 + LABEL_CALL, 0, id);
    return text === null ? null : { text: cpu.string(text >>> 0), colour: cpu.u8(COLOUR) };
  };
  /** The menu's input, as the game's: what its list and a running entry do with `buttons`. */
  const input = (buttons: number) => {
    const cursor = cpu.u8(MENU_CURSOR);
    if (cpu.u8(MENU_STATE) === 0) {
      cpu.setU16(HELP_MESSAGE, cursor);
      if (buttons & confirm) {
        // Left to the game, Abandon Quest opens in a hunt and is refused after it.
        const result = menuCall(SELECT_CALL, HUD, cursor) ?? (cpu.u8(QUEST) ? -1 : 0);
        if (result === 0) cpu.setU8(MENU_STATE, 1);
        return result;
      }
      if (buttons & (back | START)) close();
      return 0;
    }
    const result = menuCall(RUN_CALL, HUD, cursor, buttons) ?? (cpu.u8(QUEST) ? START : 0);
    if (result & START) close();
    else if (result & back) open();
    return result;
  };
  const open = () => {
    cpu.setU8(MENU_OPEN, 1);
    cpu.setU8(MENU_STATE, 0);
    cpu.setU32(HELP_SHOWS, 4);
  };
  const close = () => {
    cpu.setU8(MENU_OPEN, 0);
    cpu.setU8(MENU_STATE, 0);
    cpu.setU32(HELP_SHOWS, 0);
  };
  const messages: number[] = [];
  const hud = { on: true };
  const state1 = () => {
    if (cpu.u8(QUEST) !== 1) return;
    const step = cpu.u8(STEP);
    if (step === 0) {
      cpu.setU8(STEP, 1);
      cpu.setU32(COUNTDOWN, 150);
      return;
    }
    const left = (cpu.u32(COUNTDOWN) | 0) - 1;
    cpu.setU32(COUNTDOWN, left);
    if (left > 0) return;
    if (step === 1) {
      const wait = cpu.u32(FLAGS) & 0x80000 ? 600 : 1800;
      messages.push(wait / 30);
      cpu.setU32(COUNTDOWN, wait);
      cpu.setU8(STEP, 2);
    } else {
      cpu.setU8(QUEST, 2);
      cpu.setU8(STEP, 0);
    }
  };
  /** A frame with `buttons` pressed in the menu, if it's open; what's drawn. */
  const frame = (buttons = 0) => {
    texts.length =
      sizes.length =
      sprites.length =
      helps.length =
      questions.length =
      drawn.length =
      sounds =
        0;
    hook(0, HUD);
    if (cpu.u8(MENU_OPEN)) input(buttons);
    if (cpu.u8(MENU_OPEN) && menuCall(DRAW_CALL, HUD) === null) cpu.call(GAME_CALL, [HUD]);
    if (hud.on) hook(1, HUD);
    if (!cpu.u8(PAUSE)) state1();
    return {
      ...{ texts: [...texts], sizes: [...sizes], sprites: [...sprites], sounds },
      ...{ helps: [...helps], questions: [...questions], drawn: [...drawn] },
    };
  };
  /** Frames until the rewards; 0 if it's still waiting after `most`. */
  const until = (most: number) => {
    for (let n = 1; n <= most; n++) {
      frame();
      if (cpu.u8(QUEST) === 2) return n;
    }
    return 0;
  };
  const end = () => {
    cpu.setU8(QUEST, 1);
    cpu.setU8(STEP, 0);
  };
  return { cpu, frame, until, end, open, close, label, menuCall, messages, hud, confirm };
}

test("a hunt under way shows nothing and leaves Abandon Quest to the game", () => {
  const g = game();
  g.cpu.setU8(MENU_CURSOR, 3);
  for (let n = 0; n < 60; n++) {
    const { texts, sprites, helps, drawn } = g.frame();
    assert.deepEqual([texts, sprites, helps, drawn], [[], [], [], []]);
  }
  assert.equal(g.cpu.u8(MENU_CURSOR), 3);
  g.cpu.setU8(MENU_CURSOR, ABANDON);
  g.open();
  assert.equal(g.label(ABANDON_ID), null);
  for (const site of [SELECT_CALL, RUN_CALL, DRAW_CALL]) {
    assert.equal(g.menuCall(site, HUD, ABANDON, CROSS), null);
  }
  assert.equal(g.cpu.u8(QUEST), 0);
});

test("a finished quest waits two minutes, without the game's message", () => {
  for (const flags of [HUNT, 0x80002]) {
    const g = game(flags);
    g.frame();
    g.end();
    const frames = g.until(4000);
    assert.ok(frames >= 3600 && frames <= 3603, `${frames} frames`);
    assert.deepEqual(g.messages, []);
  }
});

test("the prompt is the item bar's name strip in the bottom left corner, START End Quest in it as the item's name is", () => {
  const g = game();
  g.frame();
  g.end();
  g.frame();
  const { texts, sizes, sprites } = g.frame();
  assert.deepEqual(texts, ["~B06 End Quest"]);
  assert.deepEqual(sizes, [14], "the item's name's size");
  assert.deepEqual(
    sprites.map(({ id, w, h }) => [id, w, h]),
    [
      [33, 10, 20],
      [34, 124, 20],
      [35, 10, 20],
    ],
    "the ring caps and the stretched middle",
  );
  const [left, middle, right] = sprites as [
    (typeof sprites)[0],
    (typeof sprites)[0],
    (typeof sprites)[0],
  ];
  assert.deepEqual([left.x + left.w, middle.x + middle.w], [middle.x, right.x], "the pieces meet");
  assert.equal(
    left.x,
    480 - 463,
    "as far in from the left as the item bar's strip is from the right",
  );
  assert.ok(
    sprites.every(({ y }) => y === 240),
    "level with the item bar's strip",
  );
  assert.deepEqual(
    [g.cpu.u8(PRINTER + PRINTER_GLYPH_W), g.cpu.u8(PRINTER + PRINTER_GLYPH_H)],
    [HUD_GLYPH, HUD_GLYPH],
    "the printer's size is put back",
  );
  for (let n = 0; n < 1700; n++) g.frame();
  assert.deepEqual(g.frame().texts, ["~B06 End Quest"], "no time left on it");
});

test("once it's over, the START menu's Abandon Quest is End Quest, and only that row", () => {
  const g = game();
  g.end();
  g.frame();
  g.open();
  assert.deepEqual(g.label(ABANDON_ID), { text: "End Quest", colour: 0 });
  for (const id of MENU_IDS) if (id !== ABANDON_ID) assert.equal(g.label(id), null);
  assert.equal(g.label(ABANDON_ID, 1), null, "the village's menu is the game's");
  for (const row of [0, 5, 9, 11]) {
    assert.equal(g.menuCall(SELECT_CALL, HUD, row), null);
    assert.equal(g.menuCall(RUN_CALL, HUD, row, CROSS), null);
    g.cpu.setU8(MENU_CURSOR, row);
    assert.equal(g.menuCall(DRAW_CALL, HUD), null);
  }
});

const NO_CHOSEN = " Yes    ~C02[No]~C00";
const YES_CHOSEN = "~C02[Yes]~C00    No ";

test("START opens on End Quest, which asks first, and Yes goes on to the rewards", () => {
  for (const confirm of [CROSS, CIRCLE]) {
    const g = game(HUNT, confirm);
    g.cpu.setU8(MENU_CURSOR, 3);
    g.end();
    for (let n = 0; n < 60; n++) g.frame();
    assert.equal(g.cpu.u8(MENU_CURSOR), ABANDON);
    g.open();
    const list = g.frame();
    assert.deepEqual(list.helps, ["Finish the quest now and\ngo on to the rewards."]);
    assert.deepEqual(list.drawn, [{ state: 0, message: 0xffff }], "without the game's help");
    assert.equal(g.cpu.u16(HELP_MESSAGE), ABANDON);
    const asked = g.frame(confirm);
    assert.deepEqual(asked.drawn, [{ state: 2, message: 0xffff }], "without the game's question");
    assert.deepEqual(asked.helps, []);
    assert.equal(asked.questions.length, 1);
    assert.deepEqual(asked.texts, ["~C05End Quest~C00", NO_CHOSEN]);
    assert.equal(g.cpu.u8(MENU_STATE), 1);
    for (let n = 0; n < 60; n++) g.frame();
    assert.equal(g.cpu.u8(QUEST), 1, "it waits for an answer");
    const yes = g.frame(LEFT);
    assert.deepEqual([yes.texts[1], yes.sounds], [YES_CHOSEN, 1]);
    assert.equal(g.frame(LEFT).sounds, 0, "already there");
    g.frame(confirm);
    assert.equal(g.cpu.u8(MENU_OPEN), 0, "the menu closes");
    assert.equal(g.until(3), 1);
    g.frame();
    assert.equal(g.cpu.u8(MENU_CURSOR), 3, "and the cursor goes back");
    assert.equal(g.label(ABANDON_ID), null);
  }
});

test("No and the back button go back to the list, START closes the menu, and the quest goes on", () => {
  for (const confirm of [CROSS, CIRCLE]) {
    const back = CROSS + CIRCLE - confirm;
    const g = game(HUNT, confirm);
    g.end();
    g.frame();
    g.open();
    for (const answer of [[confirm], [back], [LEFT, back], [LEFT, RIGHT, confirm]]) {
      g.frame(confirm);
      assert.equal(g.frame().texts[1], NO_CHOSEN, "from No each time");
      for (const button of answer) g.frame(button);
      assert.equal(g.cpu.u8(MENU_OPEN), 1);
      assert.equal(g.cpu.u8(MENU_STATE), 0);
      assert.equal(g.frame().helps.length, 1);
    }
    g.frame(confirm);
    g.frame(START);
    assert.equal(g.cpu.u8(MENU_OPEN), 0);
    assert.equal(g.until(300), 0);
  }
});

test("the wait running out with the question up goes on to the rewards", () => {
  const g = game();
  g.end();
  g.frame();
  g.frame();
  g.open();
  g.frame(CROSS);
  g.cpu.setU32(COUNTDOWN, 5);
  assert.equal(g.until(10), 5);
  g.frame();
  assert.equal(g.cpu.u8(MENU_OPEN), 0, "the game closes it");
});

test("the menu opens on End Quest each time, and the player's own place is kept for after", () => {
  const g = game();
  g.end();
  g.frame();
  for (const row of [4, 7]) {
    g.open();
    g.cpu.setU8(MENU_CURSOR, row);
    g.frame();
    assert.equal(g.cpu.u8(MENU_CURSOR), row, "not while it's open");
    g.frame(START);
    g.frame();
    assert.equal(g.cpu.u8(MENU_CURSOR), ABANDON);
  }
  assert.equal(g.until(300), 0);
  g.cpu.setU8(QUEST, 2);
  g.frame();
  assert.equal(g.cpu.u8(MENU_CURSOR), 7);
});

test("Abandon Quest's question, open as the quest ends, is the game's to close", () => {
  const g = game();
  g.cpu.setU8(MENU_CURSOR, ABANDON);
  g.open();
  g.frame(CROSS);
  assert.equal(g.cpu.u8(MENU_STATE), 1);
  g.end();
  const { helps, drawn } = g.frame(CROSS);
  assert.deepEqual([helps, drawn], [[], []]);
  assert.equal(g.cpu.u8(MENU_OPEN), 0);
  assert.equal(g.until(300), 0, "and it doesn't end the quest");
});

test("a menu that was open as the quest ended has its cursor moved once it's closed", () => {
  const g = game();
  g.cpu.setU8(MENU_CURSOR, 2);
  g.open();
  g.end();
  for (let n = 0; n < 10; n++) g.frame();
  assert.equal(g.cpu.u8(MENU_CURSOR), 2);
  g.close();
  g.frame();
  assert.equal(g.cpu.u8(MENU_CURSOR), ABANDON);
});

test("the START menu, the pause and hidden gauges hide the prompt", () => {
  for (const [flag, on] of [
    [MENU_OPEN, 1],
    [PAUSE, 1],
    [HUD_FLAGS, 0x33],
  ] as const) {
    const g = game();
    g.end();
    for (let n = 0; n < 10; n++) g.frame();
    g.cpu.setU8(flag, on);
    for (let n = 0; n < 60; n++) {
      const { texts, sprites } = g.frame();
      assert.deepEqual([texts, sprites], [[], []]);
    }
    g.cpu.setU8(flag, 0);
    g.frame();
    assert.equal(g.frame().sprites.length, 3);
    assert.equal(g.cpu.u8(QUEST), 1);
  }
});

/** Ends the quest from the menu: frames from opening it to the rewards. */
function endFromMenu(g: ReturnType<typeof game>): number {
  g.open();
  g.frame(CROSS);
  g.frame(LEFT);
  g.frame(CROSS);
  return 3 + g.until(60);
}

test("a Treasure Hunting quest keeps the game's wait, its time to deliver, and can end early", () => {
  const g = game(TREASURE);
  g.end();
  g.frame();
  assert.deepEqual(g.frame().texts, ["~B06 End Quest"], "it can end early during the banner");
  const frames = g.until(1000);
  assert.ok(frames >= 747 && frames <= 751, `${frames} frames`);
  assert.deepEqual(g.messages, [20]);
  const early = game(TREASURE);
  early.end();
  early.frame();
  assert.equal(endFromMenu(early), 4);
});

test("with the HUD off, the game's own message and wait run, and End Quest still ends it", () => {
  for (const [flags, wait] of [
    [HUNT, 1800],
    [0x80002, 600],
  ] as const) {
    const g = game(flags);
    g.hud.on = false;
    g.end();
    const frames = g.until(4000);
    assert.ok(frames >= 150 + wait && frames <= 153 + wait, `${frames} frames`);
    assert.deepEqual(g.messages, [wait / 30]);
  }
  const early = game();
  early.hud.on = false;
  early.end();
  early.frame();
  assert.equal(endFromMenu(early), 4);
});

test("the HUD coming back during the banner brings the prompt, two minutes from the quest's end", () => {
  const g = game();
  g.hud.on = false;
  g.end();
  for (let n = 0; n < 60; n++) g.frame();
  g.hud.on = true;
  g.frame();
  assert.deepEqual(g.frame().texts, ["~B06 End Quest"]);
  const frames = 62 + g.until(4000);
  assert.ok(frames >= 3600 && frames <= 3603, `${frames} frames`);
  assert.deepEqual(g.messages, []);
});

test("the next quest starts over", () => {
  const g = game();
  g.end();
  g.frame();
  assert.equal(endFromMenu(g), 4);
  g.cpu.setU8(QUEST, 0);
  for (let n = 0; n < 5; n++) g.frame();
  g.end();
  assert.equal(g.until(300), 0);
  assert.equal(g.cpu.u8(MENU_CURSOR), ABANDON);
});

// --- Online: End Quest leaves the party ---

const READY = QUEST + 0x110;

/**
 * The game's state 2, as it runs online with other hunters who haven't ended:
 * step 0 sets this hunter's bit (place 0), steps 1 and 2 wait for every
 * hunter's bits; the rewards (state 3) after.
 */
function sync(g: ReturnType<typeof game>) {
  if (g.cpu.u8(QUEST) !== 2) return;
  const step = g.cpu.u8(STEP);
  const bits = g.cpu.u32(READY);
  if (step === 0) {
    g.cpu.setU32(READY, bits | 1);
    g.cpu.setU8(STEP, 1);
  } else if (step === 1 && (bits & 0xf) === 0xf) {
    g.cpu.setU32(READY, bits | 0x10);
    g.cpu.setU8(STEP, 2);
  } else if (step === 2 && (bits & 0xff) === 0xff) {
    g.cpu.setU8(QUEST, 3);
  }
}

/** Frames, the sync run after each, until the rewards; 0 if it's still waiting after `most`. */
function rewards(g: ReturnType<typeof game>, most: number) {
  for (let n = 1; n <= most; n++) {
    g.frame();
    sync(g);
    if (g.cpu.u8(QUEST) === 3) return n;
  }
  return 0;
}

test("online, End Quest goes on to the rewards without waiting for the other hunters", () => {
  const g = game();
  g.end();
  g.frame();
  g.open();
  g.frame(CROSS);
  g.frame(LEFT);
  g.frame(CROSS);
  const frames = rewards(g, 60);
  assert.ok(frames > 0 && frames <= 6, `${frames} frames`);
});

test("online, a wait that runs out is the game's: it waits for the other hunters", () => {
  const g = game();
  g.end();
  g.frame();
  g.frame();
  g.cpu.setU32(COUNTDOWN, 2);
  assert.equal(rewards(g, 300), 0);
  assert.equal(g.cpu.u8(QUEST), 2);
  assert.equal(g.cpu.u32(READY), 1, "only its own bit");
});

test("leaving is for that quest only", () => {
  const g = game();
  g.end();
  g.frame();
  g.open();
  g.frame(CROSS);
  g.frame(LEFT);
  g.frame(CROSS);
  assert.ok(rewards(g, 60) > 0);
  g.cpu.setU8(QUEST, 0);
  g.cpu.setU32(READY, 0);
  g.frame();
  g.end();
  g.frame();
  g.frame();
  g.cpu.setU32(COUNTDOWN, 2);
  assert.equal(rewards(g, 300), 0);
});
