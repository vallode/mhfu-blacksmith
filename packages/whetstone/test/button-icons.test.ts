import assert from "node:assert/strict";
import { test } from "node:test";
import { swizzle, unswizzle } from "mhfu-extract/src/models/tmh.js";
import {
  BUTTON_ICON_SETS,
  ICON_SET_BYTES,
  SHEETS,
  SheetImage,
  buttonIconsObjects,
  RESIDENT_SETS_WORDS,
  drawSet,
  findResidentSets,
  type ButtonSet,
} from "../src/patches/button-icons.js";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { codeSegment } from "../src/patches/mips.js";
import { bootBlob } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";

const SAVE = 0x09200000;
// Offset of `button_icons` in `struct rf_save_data` (`blob/rf.h`):
// 2064 (light_sensitivity) .. + 1 + 1 + 1 + 1 + 60 + 1 + 1 + 1 + 1 + 125 + 1 + 2 + 1 + 192 + 272 + 1 + 2 + 2 + 1 + 1 + 1 + 13 + 260 = 2792?
// Rather than hardcoding, we also test via rf_button_icons_mode extern and save_data end.
/* The game's resident texture table, as button-icons.c finds the HUD sheet in it. */
const SETS_GLOBAL = 0x08a00000; // the EBOOT's global holding the table's base
const SETS_BASE = 0x09500000;
const SETS_AT = 0x83c030; // the 512 entries of u32 set, file, size, from the base
const TMH = 0x09600000; // resides.tmh: its first image at +0x10, 0x100 bytes
const TEX = TMH + 0x10 + 0x100 + 0x20; // the second image's pixels
const SHEET_SIZE = 0x01000100; // the second image's width and height, just before them
const PICTURE_SIZE = 0x012801e0; // the first image's, likewise
const PAD = 0x09310000;
const DCACHE_WB = 0x08900000;
const ADD_SETTING = 0x08900010;

function makePalette(): [number, number, number, number][] {
  const pal: [number, number, number, number][] = Array.from({ length: 256 }, (_, i) => [
    i,
    i,
    i,
    255,
  ]);
  pal[0] = [0, 0, 0, 0]; // transparent
  pal[1] = [10, 10, 10, 255]; // outline
  pal[2] = [200, 200, 200, 255]; // top/light
  pal[3] = [148, 148, 148, 255]; // shade
  pal[4] = [73, 73, 73, 255]; // dark grey ink
  pal[5] = [60, 60, 60, 255]; // button body
  pal[6] = [90, 200, 40, 255]; // green (A)
  pal[7] = [230, 40, 40, 255]; // red (B / circle)
  pal[8] = [40, 120, 240, 255]; // blue (X / cross)
  pal[9] = [250, 205, 20, 255]; // yellow (Y)
  pal[10] = [220, 120, 170, 255]; // pink (square)
  pal[11] = [70, 210, 170, 255]; // teal (triangle)
  pal[12] = [245, 245, 245, 255]; // white
  return pal;
}

function makeHudSheet(): SheetImage {
  const pixels = Buffer.alloc(256 * 256, 0);
  const pal = makePalette();
  const img = new SheetImage(pixels, 256, pal);
  // Draw PSP-like button bodies with distinct symbols in each cell.
  const fillCell = (cx: number, cy: number, w: number, h: number, sym: number) => {
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) img.set(cx + x, cy + y, 5);
    }
    for (let y = 5; y < h - 5; y++) {
      for (let x = 5; x < w - 5; x++) img.set(cx + x, cy + y, sym);
    }
  };
  fillCell(0, 0, 16, 16, 7); // circle
  fillCell(16, 0, 16, 16, 8); // cross
  fillCell(32, 0, 16, 16, 11); // triangle
  fillCell(48, 0, 16, 16, 10); // square
  fillCell(64, 0, 20, 16, 12); // l
  fillCell(84, 0, 20, 16, 12); // r
  fillCell(0, 16, 20, 16, 12); // start
  fillCell(20, 16, 20, 16, 12); // select
  // Sentinel pixels just outside the icon cells (inside the same 16x8 swizzle blocks and elsewhere).
  img.set(104, 0, 99);
  img.set(40, 16, 88);
  img.set(200, 200, 77);
  return img;
}

function packSet(img: SheetImage): Buffer {
  const out = Buffer.alloc(ICON_SET_BYTES);
  let off = 0;
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 104; x++) out[off++] = img.get(x, y);
  }
  for (let y = 16; y < 32; y++) {
    for (let x = 0; x < 40; x++) out[off++] = img.get(x, y);
  }
  return out;
}

function buildAllSetsData(base: SheetImage): { data: Buffer; packed: Buffer[] } {
  const hudSheet = SHEETS.find((s) => s.name === "HUD")!;
  const packed: Buffer[] = [];
  const data = Buffer.alloc(BUTTON_ICON_SETS.length * ICON_SET_BYTES);
  BUTTON_ICON_SETS.forEach((set, i) => {
    const copy = new SheetImage(Buffer.from(base.pixels), base.width, base.palette);
    if (set !== "psp") drawSet(copy, hudSheet, set as ButtonSet);
    const p = packSet(copy);
    packed.push(p);
    p.copy(data, i * ICON_SET_BYTES);
  });
  return { data, packed };
}

function readIconPixels(cpu: Cpu, texAddr: number): Buffer {
  const raw = cpu.bytes(texAddr, 256 * 256);
  const flat = unswizzle(raw, 256, 256);
  return packSet(new SheetImage(flat, 256, makePalette()));
}

/** A set's pixels with the circle (x 0-15) and cross (16-31) cells exchanged, as the blob writes them. */
function traded(set: Buffer): Buffer {
  const out = Buffer.from(set);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 32; x++) out[y * 104 + x] = set[y * 104 + (x ^ 16)]!;
  }
  return out;
}

/** The game's table: other sets' files in its first `others` entries, then set 0 (resides.tmh) unless `hud` is false. */
function writeSets(cpu: Cpu, others: number, hud = true) {
  cpu.setU32(SETS_GLOBAL, SETS_BASE);
  for (let i = 0; i < 512; i++) {
    const entry = SETS_BASE + SETS_AT + i * 12;
    const other = i < others;
    cpu.setU32(entry, other ? 11 + i : i === others && hud ? 0 : 0xffffffff);
    cpu.setU32(entry + 4, other ? 0x09700000 : TMH);
  }
  cpu.setU32(TMH + 0x10, 0x100);
  cpu.setU32(TMH + 0x2c, PICTURE_SIZE);
  cpu.setU32(TEX - 4, SHEET_SIZE);
}

/** The blob with Button icons, Xbox as the disc's set, and counters of its writes. */
function boot(base: SheetImage, data: Buffer, swapOn?: () => number) {
  const SWAP_ON = 0x08900020;
  const g = bootBlob({
    objects: buttonIconsObjects(),
    externs: {
      sceKernelDcacheWritebackAll: DCACHE_WB,
      rf_add_setting: ADD_SETTING,
      rf_button_icons_mode: 2, // xbox as disc default
      rf_button_icons_sets: SETS_GLOBAL,
      ...(swapOn ? { rf_swap_confirm_on: SWAP_ON } : {}),
    },
    data: { rf_button_icons_data: data },
  });
  const { cpu } = g;
  const counts = { writes: 0 };
  cpu.native.set(DCACHE_WB, () => {
    counts.writes++;
    return 0;
  });
  let settingPtr = 0;
  cpu.native.set(ADD_SETTING, (c) => {
    settingPtr = c.reg[4]! >>> 0;
    return 0;
  });
  if (swapOn) cpu.native.set(SWAP_ON, swapOn);
  cpu.write(TEX, swizzle(base.pixels, 256, 256));
  g.init(0, SAVE);
  return {
    cpu,
    counts,
    frame: (limit?: number) => cpu.call(g.symbol("rf_hook2"), [PAD], limit),
    setting: () => settingPtr,
  };
}

test("button-icons.c leaves the NOW LOADING picture alone when the table lists the file before it's read in", () => {
  const base = makeHudSheet();
  const { data, packed } = buildAllSetsData(base);
  const { cpu, counts, frame } = boot(base, data);
  const picture = Buffer.alloc(0x100 - 0x20, 0x55); // the first image's pixels, from TMH + 0x30

  // Its memory still zero: the "second image" is the first.
  writeSets(cpu, 3);
  cpu.setU32(TMH + 0x10, 0);
  cpu.setU32(TMH + 0x2c, 0);
  frame();
  assert.equal(counts.writes, 0);

  // An earlier file's there, its second image a sheet too, but elsewhere.
  cpu.setU32(TMH + 0x10, 0x40);
  cpu.setU32(TMH + 0x2c, SHEET_SIZE);
  cpu.setU32(TMH + 0x10 + 0x40 + 0x1c, SHEET_SIZE);
  frame();
  assert.equal(counts.writes, 0);

  // Its start read in, the sheet not yet.
  cpu.setU32(TMH + 0x10, 0x100);
  cpu.setU32(TMH + 0x2c, PICTURE_SIZE);
  cpu.setU32(TEX - 4, 0);
  frame();
  assert.equal(counts.writes, 0);

  // All of it: the icons go on its sheet, and the picture stays as it is.
  cpu.write(TMH + 0x30, picture);
  cpu.write(TEX, swizzle(base.pixels, 256, 256));
  cpu.setU32(TEX - 4, SHEET_SIZE);
  frame();
  frame();
  assert.deepEqual(readIconPixels(cpu, TEX), packed[1]);
  assert.deepEqual(cpu.bytes(TMH + 0x30, picture.length), picture);
});

test("button-icons.c draws the chosen set on the HUD sheet it finds in the resident texture table", () => {
  const base = makeHudSheet();
  const { data, packed } = buildAllSetsData(base);
  const { cpu, counts, frame, setting } = boot(base, data);
  const psp = swizzle(base.pixels, 256, 256);

  // The global still 0 (before the game made its table): nothing found, nothing written.
  frame();
  assert.equal(counts.writes, 0);
  assert.deepEqual(readIconPixels(cpu, TEX), packed[0]);

  // A table without set 0 yet (resides.tmh not loaded): nothing.
  writeSets(cpu, 3, false);
  frame();
  assert.equal(counts.writes, 0);

  // Set 0 after other sets' files: found, and the PSP art drawn as the disc's set (Xbox).
  writeSets(cpu, 3);
  frame();
  assert.equal(counts.writes, 1);
  assert.deepEqual(readIconPixels(cpu, TEX), packed[1]);
  // Pixels outside the 8 cells are untouched.
  const after = unswizzle(cpu.bytes(TEX, 256 * 256), 256, 256);
  const drawn = new SheetImage(after, 256, base.palette);
  assert.equal(after[0 * 256 + 104], 99);
  assert.equal(after[16 * 256 + 40], 88);
  assert.equal(after[200 * 256 + 200], 77);

  // Holding the set: a frame writes nothing, and takes little (the game has set 0 first).
  writeSets(cpu, 0);
  frame(400);
  assert.equal(counts.writes, 1);

  // Set 0 gone from the table: its old memory is left alone, whatever's there now.
  writeSets(cpu, 3, false);
  cpu.write(TEX, psp);
  frame();
  assert.equal(counts.writes, 1);
  cpu.write(TEX, swizzle(drawn.pixels, 256, 256));
  writeSets(cpu, 3);

  // The PSP art back in it: drawn again.
  cpu.write(TEX, psp);
  frame();
  assert.equal(counts.writes, 2);
  assert.deepEqual(readIconPixels(cpu, TEX), packed[1]);

  // Only the first sample word, (8, 8), not the set's: drawn again.
  const poke = (x: number, y: number) => {
    const img = new SheetImage(unswizzle(cpu.bytes(TEX, 256 * 256), 256, 256), 256, base.palette);
    img.set(x, y, 200);
    cpu.write(TEX, swizzle(img.pixels, 256, 256));
  };
  poke(9, 8);
  frame();
  assert.equal(counts.writes, 3);
  assert.deepEqual(readIconPixels(cpu, TEX), packed[1]);
  // Only the second, (24, 8): drawn again.
  poke(25, 8);
  frame();
  assert.equal(counts.writes, 4);
  assert.deepEqual(readIconPixels(cpu, TEX), packed[1]);
  // Both the set's, a pixel elsewhere not: left as it is.
  poke(40, 4);
  frame();
  assert.equal(counts.writes, 4);

  // The save's choice changed (a save loaded): the next frame draws it.
  cpu.write(saved("button_icons", SAVE), Buffer.from([3])); // nintendo
  frame();
  assert.deepEqual(readIconPixels(cpu, TEX), packed[2]);

  // The START menu's setting draws its set at once.
  const settingPtr = setting();
  assert.ok(settingPtr !== 0);
  assert.equal(cpu.u32(settingPtr + 12), 5); // count = 5
  const getFn = cpu.u32(settingPtr + 16);
  const setFn = cpu.u32(settingPtr + 20);
  assert.equal(cpu.call(getFn, []), 2);
  for (const choice of [3, 4, 0, 1]) {
    cpu.call(setFn, [choice]);
    assert.equal(cpu.call(getFn, []), choice);
    assert.deepEqual(readIconPixels(cpu, TEX), packed[choice]);
  }
});

test("button-icons.c's START menu setting writes nothing before the sheet is found", () => {
  const base = makeHudSheet();
  const { data, packed } = buildAllSetsData(base);
  const { cpu, counts, setting } = boot(base, data);
  const setFn = cpu.u32(setting() + 20);
  cpu.call(setFn, [3]);
  assert.equal(counts.writes, 0);
  assert.deepEqual(readIconPixels(cpu, TEX), packed[0]);
  // A choice out of range is refused.
  cpu.call(setFn, [5]);
  assert.equal(cpu.call(cpu.u32(setting() + 16), []), 3);
});

test("button-icons.c draws the circle and cross cells traded while Swap X and O is on", () => {
  const base = makeHudSheet();
  const { data, packed } = buildAllSetsData(base);
  let swapped = 1;
  const { cpu, frame, setting } = boot(base, data, () => swapped);
  assert.notDeepEqual(traded(packed[1]!), packed[1]);
  writeSets(cpu, 0);

  // The PSP's art is drawn as the disc's set (Xbox), the two cells traded.
  frame();
  assert.deepEqual(readIconPixels(cpu, TEX), traded(packed[1]!));

  // Choosing another set keeps them traded.
  cpu.call(cpu.u32(setting() + 20), [3]);
  assert.deepEqual(readIconPixels(cpu, TEX), traded(packed[3]!));

  // Turned off, the next frame draws it plain; on again, traded.
  swapped = 0;
  frame();
  assert.deepEqual(readIconPixels(cpu, TEX), packed[3]);
  swapped = 1;
  frame();
  assert.deepEqual(readIconPixels(cpu, TEX), traded(packed[3]!));

  // The PSP art back in it: traded again.
  cpu.write(TEX, swizzle(base.pixels, 256, 256));
  frame();
  assert.deepEqual(readIconPixels(cpu, TEX), traded(packed[3]!));
});

/** findResidentSets over `words`, as code at the EBOOT's address. */
function find(words: number[]): number | null {
  const buf = Buffer.alloc(words.length * 4);
  words.forEach((w, i) => buf.writeUInt32LE(w >>> 0, i * 4));
  return findResidentSets(buf, { offset: 0, vaddr: 0x08804000, size: buf.length });
}

/** The texture lookup's resident path with `global` in its lui/lw, as `RESIDENT_SETS_WORDS` has EU's. */
const lookup = (global: number) =>
  RESIDENT_SETS_WORDS.map((w, k) =>
    k === 4
      ? (w & 0xffff0000) | (((global + 0x8000) >>> 16) & 0xffff)
      : k === 5
        ? (w & 0xffff0000) | (global & 0xffff)
        : w,
  );

test("findResidentSets reads the global from the texture lookup, and only from one", () => {
  assert.equal(find([0, 0, ...lookup(0x09a0b540), 0, 0]), 0x09a0b540);
  assert.equal(find(lookup(0x09a07280)), 0x09a07280);
  // Another branch, local and call, as another disc has them: found.
  const other = lookup(0x09a07280);
  other[2] = 0x10400051;
  other[3] = 0xafa00054;
  other[6] = 0x0e226dc7;
  assert.equal(find(other), 0x09a07280);
  // A bit each word must keep (the andi's immediate, registers, the jal's opcode): not found.
  const kept = [0x8000, 0x8, 0x10000, 0x10000, 0x10000, 0x10000, 0x04000000, 0x8];
  kept.forEach((bit, k) => {
    const words = lookup(0x09a0b540);
    words[k] = (words[k]! ^ bit) >>> 0;
    assert.equal(find(words), null, `word ${k}`);
  });
  // Twice, which is the one isn't known; or not there.
  assert.equal(find([...lookup(0x09a0b540), ...lookup(0x09a0b540)]), null);
  assert.equal(find([0, 0]), null);
});

const GLOBALS: Record<Region, number> = {
  EU: 0x09a0b540,
  US: 0x09a0b680,
  JP: 0x09a07280,
  FUC: 0x09a07280,
};
for (const region of Object.keys(GLOBALS) as Region[]) {
  const disc = realDisc(region);
  test(
    `${region}: findResidentSets finds the resident texture table's global`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(new FileSource(disc.path));
      const game = await loadGame(source, new PatchableImage(source).iso);
      const eboot = game.eboot!;
      assert.equal(findResidentSets(eboot, codeSegment(eboot)!), GLOBALS[region]);
    },
  );
}
