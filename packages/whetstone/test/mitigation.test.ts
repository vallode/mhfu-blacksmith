import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import {
  DEFENSE_ROW_SIGNATURE,
  WEAPON_ROW_SIGNATURE,
  mitigationObjects,
  prepareMitigation,
} from "../src/patches/mitigation.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const PAD_READ = 0x0890e120;
const HUD = 0x09a04ba0;
const HUNTER = 0x09a10000;
const PRINTER = 0x09a20000;
/** EU's addresses, but for the printer's global. */
const EXTERNS = {
  rf_status_printer: 0x089cbbf0,
  rf_status_print: 0x08891474,
  rf_status_weapon: 0x0881b384,
};
const OTHER = 0x08812340;
const GLYPH_W = 0x12c;
const COLOUR = 0x12e;
const YELLOW = 5;
const WHITE = 0;

/** Status's page: its Weapon row's call through hook 8, for a hunter of `defense`. */
function page(defense: number, printer = PRINTER) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...mitigationObjects()], BLOB, EXTERNS);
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
      { call: 0x0881ada4, target: EXTERNS.rf_status_weapon },
      { call: 0x0881ae00, target: OTHER },
    ],
  );
  cpu.load(HOOKS, hooks.code);
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  const text = (at: number) => {
    let s = "";
    for (let c; (c = cpu.u8(at + s.length));) s += String.fromCharCode(c);
    return s;
  };
  const calls: number[][] = [];
  cpu.native.set(EXTERNS.rf_status_weapon, () => {
    calls.push([reg(4), reg(5), reg(6), reg(7)]);
    return 0x77;
  });
  cpu.native.set(OTHER, () => 0x55);
  const prints: { x: number; y: number; text: string; glyph: number; colour: number }[] = [];
  cpu.native.set(EXTERNS.rf_status_print, () => {
    assert.equal(reg(4), PRINTER);
    const values = [reg(8), reg(9)];
    prints.push({
      x: reg(5),
      y: reg(6),
      text: text(reg(7)).replace(/%(\d*)d|%%/g, (m, width: string) =>
        m === "%%" ? "%" : String(values.shift()).padStart(Number(width)),
      ),
      glyph: cpu.u8(PRINTER + GLYPH_W),
      colour: cpu.u8(PRINTER + COLOUR),
    });
    return 0;
  });
  cpu.setU32(EXTERNS.rf_status_printer, printer);
  cpu.setU8(PRINTER + GLYPH_W, 12);
  cpu.setU8(PRINTER + COLOUR, 3);
  cpu.setU16(HUNTER + 0x422, defense);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const draw = (k = 0) => cpu.call(hooks.calls[k]!, [HUD, 0x146, 0x30, HUNTER + 0x4e8]) >>> 0;
  return { cpu, draw, prints, calls };
}

const shown = (defense: number) => {
  const p = page(defense);
  p.draw();
  return p.prints.at(-1)!.text;
};

test("the line is printed under Defense, and the page's own call made", () => {
  const p = page(597);
  assert.equal(p.draw(), 0x77, "the call's result");
  assert.deepEqual(p.calls, [[HUD, 0x146, 0x30, HUNTER + 0x4e8]]);
  const y = 0x30 + 160;
  assert.deepEqual(p.prints, [
    { x: 0x100, y, text: "DMG Mit", glyph: 14, colour: YELLOW },
    { x: 0x13c, y, text: ":", glyph: 14, colour: YELLOW },
    { x: 0x14a, y, text: "78.9%", glyph: 16, colour: WHITE },
  ]);
  assert.equal(p.cpu.u8(PRINTER + GLYPH_W), 12, "the printer's glyph width is put back");
  assert.equal(p.cpu.u8(PRINTER + COLOUR), 3, "and its colour");
});

test("it's defense / (defense + 160), to a tenth", () => {
  assert.equal(shown(160), "50.0%");
  assert.equal(shown(367), "69.6%");
  assert.equal(shown(10), " 5.9%");
  assert.equal(shown(0), " 1.2%", "the game counts at least 2");
  assert.equal(shown(1), " 1.2%");
});

test("other calls on the hook, and a page without a printer, get no line", () => {
  const p = page(597);
  assert.equal(p.draw(1), 0x55);
  assert.deepEqual(p.prints, []);
  const none = page(597, 0);
  assert.equal(none.draw(), 0x77);
  assert.deepEqual(none.prints, []);
});

const VADDR = 0x08804000;
const ROW_AT = 0x100;
const DEFENSE_AT = 0x400;
const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x3ffffff)) >>> 0;

/** An ELF of one code segment with Status's two sites, each word as `edit` leaves it. */
function eboot(edit: (words: Map<number, number>) => void = () => {}): Buffer {
  const words = new Map<number, number>();
  WEAPON_ROW_SIGNATURE.forEach((w, k) => words.set(ROW_AT + k * 4, w));
  DEFENSE_ROW_SIGNATURE.forEach((w, k) => words.set(DEFENSE_AT + k * 4, w));
  words.set(ROW_AT, 0x3c02089d); // lui $v0, 0x089d
  words.set(ROW_AT + 0x04, 0x8c44bbf0); // lw $a0, -0x4410($v0)
  words.set(ROW_AT + 0x1c, 0x24840046);
  words.set(ROW_AT + 0x34, jal(EXTERNS.rf_status_weapon));
  words.set(ROW_AT + 0x38, 0x268704e8);
  words.set(DEFENSE_AT, 0x96880422);
  words.set(DEFENSE_AT + 0x0c, jal(EXTERNS.rf_status_print));
  edit(words);
  const code = 0x800;
  const elf = Buffer.alloc(0x60 + code);
  elf.write("\x7fELF", 0, "latin1");
  elf.writeUInt32LE(0x34, 0x1c); // program headers
  elf.writeUInt16LE(0x20, 0x2a);
  elf.writeUInt16LE(1, 0x2c);
  [1, 0x60, VADDR, VADDR, code, code, 5, 0x10].forEach((v, k) =>
    elf.writeUInt32LE(v, 0x34 + k * 4),
  );
  for (const [at, w] of words) elf.writeUInt32LE(w >>> 0, 0x60 + at);
  return elf;
}

test("the addresses come from the status page's code", () => {
  assert.deepEqual(prepareMitigation(eboot()), {
    externs: EXTERNS,
    calls: [{ call: VADDR + ROW_AT + 0x34, target: EXTERNS.rf_status_weapon }],
  });
});

test("an EBOOT whose page is another is left alone", () => {
  const why = "this EBOOT's status page doesn't match";
  assert.equal(prepareMitigation(eboot((w) => w.set(ROW_AT + 0x38, 0x268704ec))), why);
  assert.equal(prepareMitigation(eboot((w) => w.set(DEFENSE_AT, 0x96880424))), why);
  assert.equal(prepareMitigation(eboot((w) => w.delete(DEFENSE_AT + 0x0c))), why);
  assert.equal(prepareMitigation(Buffer.alloc(64)), "the EBOOT isn't an ELF");
});
