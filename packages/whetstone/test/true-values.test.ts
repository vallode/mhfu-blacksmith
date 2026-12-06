import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import {
  ELEMENT_PRINT_SIGNATURE,
  SECOND_PRINT_SIGNATURE,
  findPrintCalls,
  prepareTrueValues,
  trueValuesObjects,
} from "../src/patches/true-values.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const PAD_READ = 0x0890e120;
const MODS = 0x0893abbc;
const PRINT = 0x0880e8f0;
const OTHER = 0x08812340;
const BUFFER = 0x09a30000;
const FORMAT = 0x09a30100;
const ORIGINAL = [480, 120, 520, 230, 140, 120, 140, 480, 520, 230, 120];

function setup(on: boolean) {
  const original = Buffer.alloc(44);
  ORIGINAL.forEach((v, k) => original.writeUInt32LE(v, k * 4));
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...trueValuesObjects()],
    BLOB,
    { rf_true_mods: MODS, rf_true_print: PRINT, rf_true_values: on ? 2 : 1 },
    Infinity,
    { rf_true_original: original },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [{ hook: HOOK.pad, target: PAD_READ }],
    undefined,
    undefined,
    [],
    [
      { call: 0x08823784, target: PRINT },
      { call: 0x08823858, target: OTHER },
    ],
  );
  cpu.load(HOOKS, hooks.code);
  ORIGINAL.forEach((v, k) => cpu.setU32(MODS + k * 4, v));
  cpu.native.set(OTHER, () => 0x55);
  const text = (at: number) => {
    let s = "";
    for (let c; (c = cpu.u8(at + s.length));) s += String.fromCharCode(c);
    return s;
  };
  /** What the game's sprintf leaves: the format with the value in. */
  cpu.native.set(PRINT, () => {
    const format = text(cpu.reg[5]! >>> 0);
    const value = String(cpu.reg[7]! | 0).padStart(3);
    const out = format.replace("%02d", String(cpu.reg[6]!).padStart(2, "0")).replace("%3d", value);
    cpu.write(cpu.reg[4]! >>> 0, Buffer.from(out + "\0"));
    return out.length;
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const mods = () => ORIGINAL.map((_, k) => cpu.u32(MODS + k * 4));
  const print = (format: string, site = 0) => {
    cpu.write(FORMAT, Buffer.from(format + "\0"));
    const result = cpu.call(hooks.calls[site]!, [BUFFER, FORMAT, 5, 24]) >>> 0;
    return { result, shown: text(BUFFER) };
  };
  return { cpu, mods, print };
}

test("off, the class multipliers and the element's 0 are the game's", () => {
  const p = setup(false);
  assert.deepEqual(p.mods(), ORIGINAL);
  assert.equal(p.print("~C%02d%3d0").shown, "~C05 240");
});

test("on, every class is 100 percent and the 0 after the value goes", () => {
  const p = setup(true);
  assert.deepEqual(
    p.mods(),
    ORIGINAL.map(() => 100),
  );
  const { result, shown } = p.print("~C%02d%3d0");
  assert.equal(shown, "~C05 24");
  assert.equal(result, 7, "the game's result, less the 0");
});

test("on, a message without that 0 keeps its text, and other calls are left", () => {
  const p = setup(true);
  assert.equal(p.print("~C%02d%3d").shown, "~C05 24");
  assert.equal(p.print("~C%02d%3d0", 1).result, 0x55);
});

test("the format's literal 0 goes whatever text follows it, and the length with it", () => {
  const p = setup(true);
  const { result, shown } = p.print("~C%02d%3d0~C00");
  assert.equal(shown, "~C05 24~C00");
  assert.equal(result, 11);
});

const VADDR = 0x08804000;
const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x3ffffff)) >>> 0;

/** An ELF of one code segment with the weapon window's two prints, each word as `edit` leaves it. */
function eboot(edit: (words: Map<number, number>) => void = () => {}): Buffer {
  const words = new Map<number, number>();
  [
    [0x100, ELEMENT_PRINT_SIGNATURE],
    [0x300, SECOND_PRINT_SIGNATURE],
  ].forEach(([at, signature]) => {
    (signature as number[]).forEach((w, k) => words.set((at as number) + k * 4, w));
    words.set((at as number) + (signature as number[]).length * 4 - 8, jal(PRINT));
  });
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
  return elf;
}

test("the two calls come from the weapon window's code", () => {
  const image = eboot();
  const segment = { offset: 0x60, vaddr: VADDR, size: 0x800 };
  assert.deepEqual(findPrintCalls(image, segment), [
    { call: VADDR + 0x100 + 3 * 4, target: PRINT },
    { call: VADDR + 0x300 + 4 * 4, target: PRINT },
  ]);
});

test("a window that isn't the same code, or calls two functions, is left alone", () => {
  const segment = { offset: 0x60, vaddr: VADDR, size: 0x800 };
  assert.equal(
    findPrintCalls(
      eboot((w) => w.set(0x104, 0)),
      segment,
    ),
    null,
  );
  assert.equal(
    findPrintCalls(
      eboot((w) => w.set(0x300 + 16, jal(OTHER))),
      segment,
    ),
    null,
  );
});

test("an EBOOT that isn't an ELF is left alone", () => {
  const game = { eboot: Buffer.alloc(64), resolver: undefined as never };
  assert.equal(prepareTrueValues(game, false), "the EBOOT isn't an ELF");
});
