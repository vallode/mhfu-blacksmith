import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import {
  assembleHooks,
  FIRST_CALL_SITE,
  MENU,
  type HookSites,
  type MenuSites,
} from "../src/patches/game-hooks.js";
import { introObjects, prepareIntro } from "../src/patches/intro.js";
import { jalTo } from "../src/patches/mips.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const SAVE_DATA = 0x666e0;
/** `struct rf_save_data`'s magic and intro (`blob/rf.h`). */
const MAGIC = SAVE + SAVE_DATA + 4;
const INTRO = SAVE + SAVE_DATA + 0x856;
const DUE = 1;
const SEEN = 2;
const HUD = 0x09a04ba0;
const PRINTER = 0x09a20000;
const PAD = 0x09a30000;
const CTRL = 0x09a31000;
const VERSION = 0x08a00000;
/** The town HUD's layer 11 (EU). */
const LAYER_11 = 0x088346d8;
const CALL = 0x088343dc;
const EXTERNS = {
  rf_intro_site: FIRST_CALL_SITE,
  rf_pad: 0x089cbbe8,
  rf_printer: 0x089cbbf0,
  rf_print: 0x08891474,
  rf_window: 0x0882e2a0,
  rf_version: VERSION,
};
const CROSS = 0x4000;
const CALM = 45;

/** A town drawing its HUD, over a save with (`magic`) or without Whetstone's data. */
function town({ magic = false, intro = 0 } = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...introObjects()], BLOB, EXTERNS);
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [],
    undefined,
    undefined,
    [],
    [{ call: CALL, target: LAYER_11 }],
  );
  cpu.load(HOOKS, hooks.code);
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.write(VERSION, Buffer.from("2026.12.04\0", "latin1"));
  cpu.setU32(EXTERNS.rf_pad, PAD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  if (magic) cpu.setU32(MAGIC, 0x31534652);
  cpu.setU8(INTRO, intro);
  let layers = 0;
  cpu.native.set(LAYER_11, () => {
    assert.equal(reg(4), HUD);
    layers++;
    return 0x11;
  });
  const windows: { x: number; y: number; w: number; h: number; text: string; layer: number }[] = [];
  cpu.native.set(EXTERNS.rf_window, () => {
    assert.equal(reg(4), HUD);
    const rect = reg(5);
    windows.push({
      x: cpu.u16(rect),
      y: cpu.u16(rect + 2),
      w: cpu.u16(rect + 4),
      h: cpu.u16(rect + 6),
      text: cpu.string(reg(6)),
      layer: cpu.u8(HUD + 0x534),
    });
    return 0;
  });
  const prints: string[] = [];
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(reg(4), PRINTER);
    prints.push(cpu.string(reg(7)).replace("%s", cpu.string(reg(8))));
    return 0;
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  /** A frame: the pad read with `buttons` held, then the town's HUD. */
  const frame = (buttons = 0, drawn = true) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.call(blob.symbols.get("rf_hook2")!, [CTRL]);
    return drawn ? cpu.call(hooks.calls[0]!, [HUD]) >>> 0 : 0;
  };
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) frame();
  };
  return { cpu, frame, frames, windows, prints, layers: () => layers };
}

test("a save new to Whetstone gets the window once the town is calm, over the rest", () => {
  const t = town();
  assert.equal(t.cpu.u8(INTRO), DUE);
  t.frames(CALM - 1);
  assert.equal(t.windows.length, 0, "not while the town fades in");
  assert.equal(t.frame(), 0x11, "the game's call is made, and its result kept");
  assert.equal(t.layers(), CALM);
  assert.equal(t.windows.length, 1);
  const [w] = t.windows;
  assert.equal(w!.layer, 14, "in the top layer");
  assert.equal(t.cpu.u8(HUD + 0x534), 0, "the HUD's layer is put back");
  assert.match(w!.text, /^~C05Welcome to Whetstone~C00\n/);
  assert.match(w!.text, /Press ~B06 and choose ~C05Whetstone~C00/);
  assert.ok(w!.y + w!.h <= 272 && w!.x + w!.w <= 480, "on screen");
  for (const line of w!.text.split("\n")) {
    const columns = line.replace(/~C\d\d/g, "").replace(/~B\d\d/g, "  ").length;
    assert.ok(columns <= 60, `"${line}" fits`);
  }
  assert.deepEqual(t.prints, ["~C10Whetstone 2026.12.04~C00", "~B01 :Close"]);
  assert.equal(t.cpu.u8(PAD + 0x17), 1, "the hunter keeps still");
});

test("the confirm button closes it for good, and the hunter moves once it's let go", () => {
  const t = town();
  t.frames(CALM);
  t.frame(CROSS);
  assert.equal(t.cpu.u8(INTRO), SEEN);
  const shown = t.windows.length;
  t.frame(CROSS);
  assert.equal(t.cpu.u8(PAD + 0x17), 1, "the button that closed it stays the window's");
  t.frame(0);
  assert.equal(t.cpu.u8(PAD + 0x17), 0);
  t.frames(3 * CALM);
  assert.equal(t.windows.length, shown, "not again");
});

test("it waits for the game's dialogues and menus", () => {
  const t = town();
  t.cpu.setU8(PAD + 0x17, 1);
  t.frames(3 * CALM);
  assert.equal(t.windows.length, 0, "the pad is locked: a dialogue");
  t.cpu.setU8(PAD + 0x17, 0);
  t.cpu.setU8(HUD + 0x111d, 1);
  t.frames(3 * CALM);
  assert.equal(t.windows.length, 0, "the START menu is open");
  t.cpu.setU8(HUD + 0x111d, 0);
  t.frames(CALM);
  assert.equal(t.windows.length, 1);
});

test("frames without the town's HUD start the wait again", () => {
  const t = town();
  t.frames(CALM - 5);
  for (let k = 0; k < 10; k++) t.frame(0, false);
  t.frames(CALM);
  assert.equal(t.windows.length, 0);
  t.frame();
  assert.equal(t.windows.length, 1);
});

test("a save that had Whetstone's data before is taken as having seen it", () => {
  const t = town({ magic: true });
  assert.equal(t.cpu.u8(INTRO), SEEN);
  t.frames(3 * CALM);
  assert.equal(t.windows.length, 0);
  assert.equal(t.layers(), 3 * CALM, "the game's call is still made");
  const due = town({ magic: true, intro: DUE });
  due.frames(CALM);
  assert.equal(due.windows.length, 1, "one that hasn't closed it yet gets it");
});

const VADDR = 0x08804000;
/** An ELF of one code segment with the town HUD's update and layers 10 and 11. */
function eboot(edit: (words: Map<number, number>) => void = () => {}) {
  const UPDATE = 0x100;
  const L10 = 0x300;
  const L11 = 0x400;
  const PAD_CALL = 0x600;
  const words = new Map<number, number>();
  words.set(UPDATE, jalTo(VADDR + L10));
  words.set(UPDATE + 4, 0x02202021);
  words.set(UPDATE + 8, jalTo(VADDR + L11));
  words.set(UPDATE + 12, 0x02202021);
  words.set(L10, 0x27bdfff0);
  words.set(L10 + 0x5c, jalTo(0x08834730)); // the village menu's draw
  words.set(L11, 0x27bdfff0);
  words.set(L11 + 0x0c, 0x2402000b);
  words.set(L11 + 0x10, 0xa0820534);
  words.set(PAD_CALL - 4, 0x3c0208a6); // lui $v0, 0x08a6
  words.set(PAD_CALL + 4, 0x8c4431a8); // lw $a0, 0x31a8($v0)
  edit(words);
  const code = 0x800;
  const elf = Buffer.alloc(0x60 + code);
  elf.write("\x7fELF", 0, "latin1");
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(0x20, 0x2a);
  elf.writeUInt16LE(1, 0x2c);
  [1, 0x60, VADDR, VADDR, code, code, 5, 0x10].forEach((v, k) =>
    elf.writeUInt32LE(v, 0x34 + k * 4),
  );
  for (const [at, w] of words) elf.writeUInt32LE(w >>> 0, 0x60 + at);
  const sites = { segment: { offset: 0x60, vaddr: VADDR, size: code }, pad: VADDR + PAD_CALL };
  const menus = [
    { menu: MENU.village, draw: { call: VADDR + L10 + 0x5c, target: 0x08834730 } },
  ] as unknown as MenuSites[];
  return {
    elf,
    sites: sites as unknown as HookSites,
    menus,
    call: VADDR + UPDATE + 8,
    layer11: VADDR + L11,
  };
}

test("the call is the town HUD's layer 11, after layer 10's", () => {
  const e = eboot();
  assert.deepEqual(prepareIntro(e.elf, e.sites, e.menus), {
    externs: { rf_pad: 0x08a631a8 },
    calls: [{ call: e.call, target: e.layer11, site: "rf_intro_site" }],
  });
});

test("a town HUD that isn't the one known is left alone", () => {
  const why = "this EBOOT's town HUD doesn't match";
  const changed = (edit: (w: Map<number, number>) => void) => {
    const e = eboot(edit);
    return prepareIntro(e.elf, e.sites, e.menus);
  };
  assert.equal(
    changed((w) => w.set(0x10c, 0x02002021)),
    why,
    "another argument",
  );
  assert.equal(
    changed((w) => w.set(0x410, 0xa0820535)),
    why,
    "another layer",
  );
  assert.equal(
    changed((w) => w.set(0x200, jalTo(VADDR + 0x300))),
    why,
    "layer 10 called twice",
  );
  const e = eboot();
  assert.equal(prepareIntro(e.elf, e.sites, []), why, "no village menu");
});
