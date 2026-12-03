import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { Edits } from "../src/edits.js";
import { loadGame, type GameData, type LoadedOverlay } from "../src/game/load.js";
import { applyMods } from "../src/mods.js";
import { BLOB_ISO_PATH } from "../src/patches/code-loader.js";
import {
  GAUGES_SIGNATURE,
  HUD_UPDATE_SIGNATURE,
  PAD_READ_SIGNATURE,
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
import { codeSegment, jalTo } from "../src/patches/mips.js";
import { QUEST_REWARD_SIGNATURE } from "../src/patches/poogie-luck.js";
import { findQuestEndExterns, questEndObjects, STEPS } from "../src/patches/quest-end.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { buildFixtureDisc, patchInMemory } from "./fixtures.js";
import { Cpu } from "./mips-cpu.js";
import { syntheticGame } from "./synthetic-game.js";

// --- Finding the game's code ---

const VADDR = 0x08804000;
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
};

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
function eboot(steps: readonly number[], onto: Buffer = Buffer.alloc(CODE + SIZE)): Buffer {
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
  return elf;
}

const externsOf = (elf: Buffer) =>
  findQuestEndExterns(elf, { segment: codeSegment(elf)!, pad: AT.pad } as HookSites);

test("the quest end steps are found, with what the prompt is drawn with, on EU and JP", () => {
  for (const steps of [STEPS, JP_STEPS]) {
    assert.deepEqual(externsOf(eboot(steps)), {
      rf_window: AT.window,
      rf_fill: AT.fill,
      rf_printer: 0x08a631a8,
      rf_print: AT.print,
    });
  }
});

test("an EBOOT without the game's quest end steps is left out", () => {
  assert.match(String(externsOf(eboot([]))), /quest end doesn't match/);
  assert.match(String(externsOf(eboot(OTHER_STEPS))), /quest end doesn't match/);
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
  assert.ok(on.blob?.includes("End quest"), "the prompt is in the blob");
  const other = await run(OTHER_STEPS);
  assert.match(other.summary, /not applied \(this EBOOT's quest end doesn't match\)/);
  assert.ok(!other.blob?.includes("End quest"));
  const game = await fixtureGame(STEPS);
  const demo = applyMods(game, new Edits(game), defaultWhetstoneSettings(), { loaderDemo: true });
  assert.match(
    demo.reports.find((r) => r.title === "Quest end")?.summary ?? "",
    /not applied \(the loader demo/,
  );
  // The fixture's own EBOOT has none of the game's code.
  assert.match((await run()).summary, /^Quest end: not applied/);
});

// --- The blob ---

const BLOB = 0x099a1820;
const SAVE = 0x09999c60;
const PAUSE = SAVE + 0x6af1a;
const HUD = 0x09a04ba0;
const MENU_OPEN = HUD + 0x52d;
/** Bit 1 hides the gauges. */
const HUD_FLAGS = HUD + 0x1194;
/** The quest, in the HUD object: its state, step, flags and countdown. */
const QUEST = HUD + 0x1220;
const STEP = QUEST + 1;
const FLAGS = QUEST + 0x28;
const COUNTDOWN = QUEST + 0x710;
const CTRL = 0x09ffe000;
const PRINTER = 0x08a70000;
const PRINTER_GLOBAL = 0x08a631a8;
const WINDOW = 0x0882fc50;
const FILL = 0x0882d8dc;
const PRINT = 0x088920a8;
const SELECT = 1;
const CIRCLE = 0x2000;
const HUNT = 0x2;
const TREASURE = 0x80012;

/**
 * The blob, and a frame of the game: the pad, the HUD, then the quest's state 1 as the game runs it.
 * `hud.on` is whether the HUD is drawn: the game skips its hook when it isn't.
 */
function game(flags = HUNT) {
  const runtime = RUNTIME_OBJECTS.map((o) => ({
    name: o.name,
    data: Buffer.from(o.base64, "base64"),
  }));
  const blob = linkBlob([...runtime, ...questEndObjects()], BLOB, {
    rf_window: WINDOW,
    rf_fill: FILL,
    rf_print: PRINT,
    rf_printer: PRINTER_GLOBAL,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(FLAGS, flags);
  const texts: string[] = [];
  let bar = 0;
  let windows = 0;
  cpu.native.set(WINDOW, () => (windows++, 0));
  cpu.native.set(FILL, (c) => ((bar = c.reg[7]!), 0)); // its width
  cpu.native.set(PRINT, (c) => (texts.push(c.string(c.reg[8]! >>> 0)), 0));
  const hook = (n: number, arg: number) => cpu.call(blob.symbols.get(`rf_hook${n}`)!, [arg]);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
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
  /** A frame with `buttons` down; what the game gets of them, and what's drawn. */
  const frame = (buttons = 0) => {
    cpu.setU32(CTRL + 4, buttons);
    texts.length = bar = windows = 0;
    hook(2, CTRL);
    hook(0, HUD);
    if (hud.on) hook(1, HUD);
    if (!cpu.u8(PAUSE)) state1();
    return { buttons: cpu.u32(CTRL + 4), texts: [...texts], bar, windows };
  };
  /** Frames until the rewards, with `buttons` down; 0 if it's still waiting after `most`. */
  const until = (most: number, buttons = 0) => {
    for (let n = 1; n <= most; n++) {
      frame(buttons);
      if (cpu.u8(QUEST) === 2) return n;
    }
    return 0;
  };
  const end = () => {
    cpu.setU8(QUEST, 1);
    cpu.setU8(STEP, 0);
  };
  return { cpu, frame, until, end, messages, hud };
}

test("a hunt under way shows nothing and leaves SELECT to the game", () => {
  const g = game();
  for (let n = 0; n < 60; n++) {
    const f = g.frame(SELECT);
    assert.deepEqual(f, { buttons: SELECT, texts: [], bar: 0, windows: 0 });
  }
  assert.equal(g.cpu.u8(QUEST), 0);
});

test("a finished quest waits two minutes, without the game's message", () => {
  for (const flags of [HUNT, 0x80002]) {
    const g = game(flags);
    g.end();
    const frames = g.until(4000);
    assert.ok(frames >= 3600 && frames <= 3603, `${frames} frames`);
    assert.deepEqual(g.messages, []);
  }
});

test("the prompt names the button and counts the time left", () => {
  const g = game();
  g.end();
  g.frame();
  const { texts, windows, bar } = g.frame();
  assert.deepEqual(texts, ["Hold ~B07 ~C05End quest~C00", "2:00"]);
  assert.deepEqual([windows, bar], [1, 0]);
  for (let n = 0; n < 1700; n++) g.frame();
  assert.equal(g.frame().texts[1], "1:04");
});

test("holding SELECT for a second ends it, the bar filling and the kick held back", () => {
  const g = game();
  g.end();
  for (let n = 0; n < 60; n++) g.frame();
  let last = 0;
  for (let n = 1; n < 30; n++) {
    const f = g.frame(SELECT | CIRCLE);
    assert.equal(f.buttons, CIRCLE, "only SELECT is kept from the game");
    assert.ok(f.bar >= last, "the bar only grows");
    last = f.bar;
  }
  assert.ok(last > 150);
  assert.equal(g.cpu.u8(QUEST), 1);
  assert.equal(g.until(3, SELECT), 1);
  assert.equal(g.frame(SELECT).buttons, 0, "still held back on the way to the rewards");
  assert.deepEqual(g.frame(0), { buttons: 0, texts: [], bar: 0, windows: 0 });
  assert.equal(g.frame(SELECT).buttons, SELECT);
});

test("a press let go before it ends the quest is still a kick", () => {
  const g = game();
  g.end();
  for (let n = 0; n < 10; n++) g.frame();
  for (const frames of [1, 4, 15, 29]) {
    for (let n = 0; n < frames; n++) assert.equal(g.frame(SELECT).buttons, 0);
    assert.deepEqual(
      [0, 0, 0].map(() => g.frame().buttons),
      [SELECT, SELECT, 0],
      `${frames} frames`,
    );
  }
  assert.equal(g.until(60), 0, "and none of them ended it");
});

test("SELECT already down when the quest ends doesn't count", () => {
  const g = game();
  g.frame(SELECT);
  g.end();
  assert.equal(g.until(90, SELECT), 0);
});

test("the START menu, the pause and hidden gauges hide the prompt and keep SELECT from ending it", () => {
  for (const [flag, on] of [
    [MENU_OPEN, 1],
    [PAUSE, 1],
    [HUD_FLAGS, 0x33],
  ] as const) {
    const g = game();
    g.end();
    for (let n = 0; n < 10; n++) g.frame();
    g.cpu.setU8(flag, on);
    g.frame();
    for (let n = 0; n < 60; n++) {
      assert.deepEqual(g.frame(SELECT), { buttons: SELECT, texts: [], bar: 0, windows: 0 });
    }
    g.cpu.setU8(flag, 0);
    g.frame();
    assert.equal(g.frame().windows, 1);
    assert.equal(g.cpu.u8(QUEST), 1);
  }
});

test("a Treasure Hunting quest keeps the game's wait, its time to deliver, and can end early", () => {
  const g = game(TREASURE);
  g.end();
  g.frame();
  assert.equal(g.frame().texts.length, 1, "no time during the banner: the game picks the wait");
  const frames = g.until(1000);
  assert.ok(frames >= 747 && frames <= 751, `${frames} frames`);
  assert.deepEqual(g.messages, [20]);
  const early = game(TREASURE);
  early.end();
  early.frame();
  assert.equal(early.until(60, SELECT), 30);
});

test("with the HUD off, the game's own message and wait run, and SELECT still ends it", () => {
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
  assert.equal(early.until(60, SELECT), 30);
});

test("the HUD coming back during the banner brings the prompt, two minutes from the quest's end", () => {
  const g = game();
  g.hud.on = false;
  g.end();
  for (let n = 0; n < 60; n++) g.frame();
  g.hud.on = true;
  g.frame();
  assert.equal(g.frame().texts[1], "1:58");
  const frames = 62 + g.until(4000);
  assert.ok(frames >= 3600 && frames <= 3603, `${frames} frames`);
  assert.deepEqual(g.messages, []);
});

test("the next quest starts over", () => {
  const g = game();
  g.end();
  g.frame();
  assert.equal(g.until(60, SELECT), 30);
  g.cpu.setU8(QUEST, 0);
  for (let n = 0; n < 5; n++) g.frame();
  g.end();
  assert.equal(g.until(300), 0);
});
