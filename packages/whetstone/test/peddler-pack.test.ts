import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { assembleHooks } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import {
  findPeddler,
  peddlerPackObjects,
  splitStraps,
  STRAP_COLORS,
  STITCH_COLUMN,
  strapParts,
  STRAPS,
  tintEntries,
} from "../src/patches/peddler-pack.js";
import { channels, closest } from "./colour-vision.js";
import { Cpu } from "./mips-cpu.js";

const inStraps = (at: number) =>
  at % 64 >= STRAPS.left &&
  at % 64 < STRAPS.right &&
  at >> 6 >= STRAPS.top &&
  at >> 6 < STRAPS.bottom;

test("peddler straps: they get palette entries of their own, and only those are tinted", () => {
  // Every entry in use, and the straps sharing 20 of them with the rest.
  const palette = Buffer.alloc(512);
  for (let i = 0; i < 256; i++) palette.writeUInt16LE(0x8000 | (i * 97), i * 2);
  const pixels = Buffer.from(
    [...Array(4096).keys()].map((at) => (inStraps(at) ? at % 20 : at % 256)),
  );
  const before = Buffer.from(pixels);
  const original = Buffer.from(palette);
  const straps = splitStraps(pixels, palette);
  const strapSet = new Set(straps);
  assert.equal(straps.length, 20);
  pixels.forEach((index, at) => {
    assert.equal(strapSet.has(index), inStraps(at), `texel ${at}`);
    // The straps look as they did.
    if (inStraps(at))
      assert.equal(palette.readUInt16LE(index * 2), original.readUInt16LE(before[at]! * 2));
  });
  const red = tintEntries(palette, pixels, straps, STRAP_COLORS[1]);
  for (let i = 0; i < 256; i++) {
    if (strapSet.has(i)) assert.equal(red.readUInt16LE(i * 2) & 0x8000, 0x8000);
    else assert.equal(red.readUInt16LE(i * 2), palette.readUInt16LE(i * 2));
  }
});

test("peddler straps: the weave's parts are told apart by color and column", () => {
  const palette = Buffer.alloc(512);
  const colour = (r: number, g: number, b: number) => 0x8000 | (b << 10) | (g << 5) | r;
  [colour(31, 15, 14), colour(6, 18, 17), colour(0, 19, 27)].forEach((c, i) =>
    palette.writeUInt16LE(c, i * 2),
  );
  const pixels = Buffer.alloc(4096, 1);
  pixels[64 + STITCH_COLUMN] = 2;
  pixels[64 + STRAPS.left] = 0;
  assert.deepEqual(
    [...strapParts(palette, pixels, [0, 1, 2]).values()],
    ["edge", "band", "stitch"],
  );
});

test("peddler straps: no two stocks' bands look alike, color blind or not", () => {
  const bands = Object.fromEntries(STRAP_COLORS.map((c) => [c.name, channels(c.band)]));
  const { distance, pair } = closest(bands, ["normal", "protan", "deutan", "tritan"]);
  assert.ok(distance >= 12, `${pair}: ${distance.toFixed(1)}`);
});

const LOBBY = 0x09a5f200;
const SETUP = 0x09adb550;
const SAVE_AT = 0x089cc438;
const GAME_SAVE = 0x09900000;
const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const WRITEBACK = 0x0890e000;
const TMH = 0x09500000;
const PIXELS = 0x1000;

test("peddler straps: the finder takes the file, the stock and the model setup call", () => {
  const buf = Buffer.alloc(0x200);
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
  words(0x20, [0x27bdfff0, 0x30a400ff, 0x24030004, 0, 0, 0x24850010, 0x2482150b]);
  words(0x60, [0x3c02089d, 0x8c42c438, 0x904244bd, 0x28410005, 0, 0, 0x24020001, 0, 0x00021880]);
  // lbu $a2, 0x1e8($s2); jal setup; move $a1, $s2
  words(0xa0, [0x924601e8, jalTo(SETUP), 0x02402821]);
  assert.deepEqual(findPeddler(buf, LOBBY), {
    file: 5388,
    save: SAVE_AT,
    stock: 0x44bd,
    setup: SETUP,
    call: LOBBY + 0xa4,
  });
  // Another register moved into $a1 isn't the person.
  words(0xa8, [0x02202821]);
  assert.equal(findPeddler(buf, LOBBY), null);
});

test("peddler straps: only the Peddling Granny's backpack is repointed", () => {
  // The stock's offset, the pixels', blank texels, then a palette a stock filled with its number.
  const data = Buffer.alloc(8 + 4096 + 5 * 512);
  data.writeUInt32LE(0x44bd, 0);
  data.writeUInt32LE(PIXELS, 4);
  for (let stock = 0; stock < 5; stock++) data.fill(stock + 1, 8 + 4096 + stock * 512);
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...peddlerPackObjects()],
    BLOB,
    {
      rf_peddler_setup: SETUP,
      rf_peddler_save: SAVE_AT,
      sceKernelDcacheWritebackAll: WRITEBACK,
    },
    Infinity,
    { rf_peddler_pack: data },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [],
    undefined,
    undefined,
    [],
    [{ call: LOBBY, target: SETUP }],
  );
  cpu.load(HOOKS, hooks.code);
  let setups = 0;
  cpu.native.set(SETUP, () => {
    setups++;
    return 0;
  });
  cpu.native.set(WRITEBACK, () => 0);
  cpu.setU32(SAVE_AT, GAME_SAVE);
  cpu.setU8(GAME_SAVE + 0x44bd, 2);
  cpu.load(TMH, [0x484d542e, 0, 9]);
  cpu.call(blob.symbols.get("rf_init")!, [0, GAME_SAVE, BLOB]);

  /** A person in town with their own descriptors, set up; gives their backpack's words. */
  const person = (at: number, role: number, model: number) => {
    const descriptors = at + 0x1000;
    const backpack = descriptors + 5 * 32;
    cpu.setU32(at + 0x70, TMH);
    cpu.setU32(at + 0x74, descriptors);
    cpu.setU8(at + 0x480, role);
    cpu.setU8(at + 0x1e8, model);
    const pixels = TMH + PIXELS;
    const own = [0xc3000005, 0xa0000000 | (pixels & 0xffffff), 0xa8090040, 3, 4, 5, 6, 7].map(
      (w) => w >>> 0,
    );
    cpu.load(backpack, own);
    cpu.call(hooks.calls[0]!, [0, at, model]);
    const now = () => own.map((_, k) => cpu.bytes(backpack + k * 4, 4).readUInt32LE(0));
    return { own, now };
  };

  for (const [role, model] of [
    [5, 1], // the Felyne Granny
    [4, 0], // another model file
  ] as const) {
    const other = person(0x09600000 + role * 0x10000 + model * 0x4000, role, model);
    assert.deepEqual(other.now(), other.own, `role ${role}, model ${model}`);
  }
  const peddler = person(0x09700000, 4, 1);
  assert.equal(setups, 3);
  const words = peddler.now();
  const address = (low: number, high: number) =>
    ((words[low]! & 0xffffff) | ((words[high]! & 0xff0000) << 8)) >>> 0;
  const texels = address(1, 2);
  const palette = address(5, 6);
  assert.ok(texels >= BLOB && texels % 16 === 0 && palette >= BLOB && palette % 16 === 0);
  assert.equal(words[2]! & 0xffff, 0x40);
  assert.deepEqual(cpu.bytes(palette, 512), Buffer.alloc(512, 3));
  // The stock changes: the pad hook recolors the same palette.
  cpu.setU8(GAME_SAVE + 0x44bd, 4);
  cpu.call(blob.symbols.get("rf_hook2")!, [0]);
  assert.deepEqual(cpu.bytes(palette, 512), Buffer.alloc(512, 5));
});
