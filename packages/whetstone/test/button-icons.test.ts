import assert from "node:assert/strict";
import { test } from "node:test";
import { swizzle, unswizzle } from "mhfu-extract/src/models/tmh.js";
import {
  BUTTON_ICON_SETS,
  ICON_SET_BYTES,
  SHEETS,
  SheetImage,
  buttonIconsObjects,
  drawSet,
  type ButtonSet,
} from "../src/patches/button-icons.js";
import { bootBlob } from "./game.js";
import { Cpu } from "./mips-cpu.js";

const SAVE = 0x09200000;
// Offset of `button_icons` in `struct rf_save_data` (`blob/rf.h`):
// 2064 (light_sensitivity) .. + 1 + 1 + 1 + 1 + 60 + 1 + 1 + 1 + 1 + 125 + 1 + 2 + 1 + 192 + 272 + 1 + 2 + 2 + 1 + 1 + 1 + 13 + 260 = 2792?
// Rather than hardcoding, we also test via rf_button_icons_mode extern and save_data end.
const CMDS = 0x09300000;
const TEX = 0x09400000;
const VRAM_TEX = 0x04010000;
const OTHER_TEX = 0x09420000;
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

function geCommands(texAddr: number, tbw = 256, tsize = 0x0808, tpsm = 5): number[] {
  return [
    (0xa0 << 24) | (texAddr & 0xffffff),
    (0xa8 << 24) | (((texAddr >>> 24) & 0xff) << 16) | (tbw & 0xffff),
    (0xb8 << 24) | tsize,
    (0xc3 << 24) | tpsm,
    (0x04 << 24) | 2, // GE_PRIM
  ];
}

function writeCmds(cpu: Cpu, addr: number, cmds: number[]) {
  cmds.forEach((w, i) => cpu.setU32(addr + i * 4, w >>> 0));
}

function readIconPixels(cpu: Cpu, texAddr: number): Buffer {
  const raw = cpu.bytes(texAddr, 256 * 256);
  const flat = unswizzle(raw, 256, 256);
  return packSet(new SheetImage(flat, 256, makePalette()));
}

test("button-icons.c switches the 256x256 swizzled texture in RAM and VRAM and preserves surrounding pixels", () => {
  const base = makeHudSheet();
  const { data, packed } = buildAllSetsData(base);
  const g = bootBlob({
    objects: buttonIconsObjects(),
    externs: {
      sceKernelDcacheWritebackAll: DCACHE_WB,
      rf_add_setting: ADD_SETTING,
      rf_button_icons_mode: 2, // xbox as disc default
    },
    data: { rf_button_icons_data: data },
  });
  const { cpu } = g;
  let wbCount = 0;
  cpu.native.set(DCACHE_WB, () => {
    wbCount++;
    return 0;
  });
  let settingPtr = 0;
  cpu.native.set(ADD_SETTING, (c) => {
    settingPtr = c.reg[4]! >>> 0;
    return 0;
  });

  // Start with PSP pixels in RAM texture.
  const pspSwizzled = swizzle(base.pixels, 256, 256);
  cpu.write(TEX, pspSwizzled);
  cpu.write(VRAM_TEX, pspSwizzled);
  cpu.write(OTHER_TEX, Buffer.alloc(256 * 256, 123));

  g.init(0, SAVE);

  const drawFn = g.symbol("rf_button_icons_draw");
  const cmds = geCommands(TEX);
  writeCmds(cpu, CMDS, cmds);

  // First draw: detects PSP pixels in TEX and rewrites them to disc default (Xbox = index 1).
  cpu.call(drawFn, [CMDS, cmds.length]);
  assert.equal(wbCount, 1);
  assert.deepEqual(readIconPixels(cpu, TEX), packed[1]);

  // Surrounding pixels outside the 8 cells are untouched.
  const after = unswizzle(cpu.bytes(TEX, 256 * 256), 256, 256);
  assert.equal(after[0 * 256 + 104], 99);
  assert.equal(after[16 * 256 + 40], 88);
  assert.equal(after[200 * 256 + 200], 77);

  // Second draw: fast path, no extra writeback.
  cpu.call(drawFn, [CMDS, cmds.length]);
  assert.equal(wbCount, 1);

  // Unrelated 256x256 texture is left untouched.
  const otherCmds = geCommands(OTHER_TEX);
  writeCmds(cpu, CMDS, otherCmds);
  cpu.call(drawFn, [CMDS, otherCmds.length]);
  assert.equal(wbCount, 1);
  assert.ok(cpu.bytes(OTHER_TEX, 256 * 256).every((b) => b === 123));

  // Scene reload resets TEX back to PSP: next draw restores Xbox.
  cpu.write(TEX, pspSwizzled);
  writeCmds(cpu, CMDS, cmds);
  cpu.call(drawFn, [CMDS, cmds.length]);
  assert.equal(wbCount, 2);
  assert.deepEqual(readIconPixels(cpu, TEX), packed[1]);

  // Also works when texture is in VRAM (0x04010000).
  const vramCmds = geCommands(VRAM_TEX);
  writeCmds(cpu, CMDS, vramCmds);
  cpu.call(drawFn, [CMDS, vramCmds.length]);
  assert.equal(wbCount, 3);
  assert.deepEqual(readIconPixels(cpu, VRAM_TEX), packed[1]);

  // Switching via the START menu setting's set() immediately updates cached texture and persists.
  assert.ok(settingPtr !== 0);
  assert.equal(cpu.u32(settingPtr + 12), 5); // count = 5
  const getFn = cpu.u32(settingPtr + 16);
  const setFn = cpu.u32(settingPtr + 20);
  assert.equal(cpu.call(getFn, []), 1); // disc default: xbox

  for (const choice of [2, 3, 4, 0, 1]) {
    cpu.call(setFn, [choice]);
    assert.equal(cpu.call(getFn, []), choice);
    assert.deepEqual(readIconPixels(cpu, VRAM_TEX), packed[choice]);
  }
});

test("button-icons.c draws the circle and cross cells traded while Swap X and O is on", () => {
  const base = makeHudSheet();
  const { data, packed } = buildAllSetsData(base);
  // swap-confirm.c's answer, as the blob asks it (weak: 0 when that isn't linked).
  const SWAP_ON = 0x08900020;
  const g = bootBlob({
    objects: buttonIconsObjects(),
    externs: {
      sceKernelDcacheWritebackAll: DCACHE_WB,
      rf_add_setting: ADD_SETTING,
      rf_swap_confirm_on: SWAP_ON,
      rf_button_icons_mode: 2, // xbox as disc default
    },
    data: { rf_button_icons_data: data },
  });
  const { cpu } = g;
  cpu.native.set(DCACHE_WB, () => 0);
  let settingPtr = 0;
  cpu.native.set(ADD_SETTING, (c) => {
    settingPtr = c.reg[4]! >>> 0;
    return 0;
  });
  let swapped = 1;
  cpu.native.set(SWAP_ON, () => swapped);

  /** A set's pixels with the circle (x 0-15) and cross (16-31) cells exchanged, as a blob writes them. */
  const traded = (set: Buffer): Buffer => {
    const out = Buffer.from(set);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 32; x++) out[y * 104 + x] = set[y * 104 + (x ^ 16)]!;
    }
    return out;
  };
  assert.notDeepEqual(traded(packed[1]!), packed[1]);

  cpu.write(TEX, swizzle(base.pixels, 256, 256));
  g.init(0, SAVE);
  const drawFn = g.symbol("rf_button_icons_draw");
  const cmds = geCommands(TEX);
  writeCmds(cpu, CMDS, cmds);

  // The PSP's art is drawn as the disc's set (Xbox), the two cells traded.
  cpu.call(drawFn, [CMDS, cmds.length]);
  assert.deepEqual(readIconPixels(cpu, TEX), traded(packed[1]!));

  // Choosing another set keeps them traded.
  const setFn = cpu.u32(settingPtr + 20);
  cpu.call(setFn, [3]);
  assert.deepEqual(readIconPixels(cpu, TEX), traded(packed[3]!));

  // A texture already holding a swapped set is told from a plain one: turned off, it's redrawn plain.
  swapped = 0;
  cpu.call(drawFn, [CMDS, cmds.length]);
  assert.deepEqual(readIconPixels(cpu, TEX), packed[3]);
  swapped = 1;
  cpu.call(drawFn, [CMDS, cmds.length]);
  assert.deepEqual(readIconPixels(cpu, TEX), traded(packed[3]!));

  // A scene reload restores the PSP art: the next draw swaps it again.
  cpu.write(TEX, swizzle(base.pixels, 256, 256));
  cpu.call(drawFn, [CMDS, cmds.length]);
  assert.deepEqual(readIconPixels(cpu, TEX), traded(packed[3]!));
});

test("button-icons.c hashes a 256x256 8-bit texture only when its sample pixels are a set's", () => {
  const base = makeHudSheet();
  const { data } = buildAllSetsData(base);
  const g = bootBlob({
    objects: buttonIconsObjects(),
    externs: {
      sceKernelDcacheWritebackAll: DCACHE_WB,
      rf_add_setting: ADD_SETTING,
      rf_button_icons_mode: 2, // xbox as disc default
    },
    data: { rf_button_icons_data: data },
  });
  const { cpu } = g;
  let wbCount = 0;
  cpu.native.set(DCACHE_WB, () => {
    wbCount++;
    return 0;
  });
  cpu.native.set(ADD_SETTING, () => 0);
  g.init(0, SAVE);
  const drawFn = g.symbol("rf_button_icons_draw");
  /** A draw of `tex` that fails as a runaway past `limit` steps: a hash takes tens of thousands. */
  const draw = (tex: number, limit: number) => {
    const cmds = geCommands(tex);
    writeCmds(cpu, CMDS, cmds);
    cpu.call(drawFn, [CMDS, cmds.length], limit);
  };
  const QUICK = 2_000;
  const sheet = (edit: (img: SheetImage) => void) => {
    const img = new SheetImage(Buffer.from(base.pixels), base.width, base.palette);
    edit(img);
    return swizzle(img.pixels, 256, 256);
  };

  // Neither sample word a set's (another sheet, as the quest card's): no hash, untouched.
  cpu.write(OTHER_TEX, Buffer.alloc(256 * 256, 123));
  draw(OTHER_TEX, QUICK);
  assert.equal(wbCount, 0);
  assert.ok(cpu.bytes(OTHER_TEX, 256 * 256).every((b) => b === 123));

  // The first sample word a set's, the second not: no hash.
  cpu.write(
    OTHER_TEX,
    sheet((img) => img.set(25, 8, 200)),
  );
  draw(OTHER_TEX, QUICK);
  assert.equal(wbCount, 0);

  // The second a set's, the first not: no hash.
  cpu.write(
    OTHER_TEX,
    sheet((img) => img.set(9, 8, 200)),
  );
  draw(OTHER_TEX, QUICK);
  assert.equal(wbCount, 0);

  // Both a set's but the sheet isn't one (a pixel elsewhere differs): hashed, and left alone.
  const lookalike = sheet((img) => img.set(40, 4, 200));
  cpu.write(OTHER_TEX, lookalike);
  assert.throws(() => draw(OTHER_TEX, QUICK), /runaway/);
  draw(OTHER_TEX, 50_000_000);
  assert.equal(wbCount, 0);
  assert.deepEqual(cpu.bytes(OTHER_TEX, 256 * 256), lookalike);

  // The PSP's own sheet: hashed, found and drawn as the disc's set.
  cpu.write(TEX, swizzle(base.pixels, 256, 256));
  draw(TEX, 50_000_000);
  assert.equal(wbCount, 1);
  // Once it holds the set, a draw of it is quick again.
  draw(TEX, QUICK);
  assert.equal(wbCount, 1);
});
