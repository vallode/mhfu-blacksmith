import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOB, elfWith, overlayWith } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { RF, SAVE_DATA, SAVE_FIELDS, saveField, saved } from "./save-data.js";

const CODE = 0x08900000;
const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x03ffffff)) >>> 0;
const JR_RA = 0x03e00008;
/** lw $v0, 0($a0) */
const LW_V0_A0 = 0x8c820000;
/** div $a0, $a1; mflo $v0 */
const DIV = [0x0085001a, 0x00001012];

test("a call to a game function nobody stubbed names it and its caller", () => {
  const cpu = new Cpu({ symbols: { caller: CODE, model: 0x08851000 } });
  cpu.load(CODE, [0x27bdfff8, 0xafbf0004, jal(0x08851000), 0, 0x8fbf0004, JR_RA, 0x27bd0008]);
  assert.throws(
    () => cpu.call(CODE),
    /^Error: call to unstubbed 0x08851000 \(model\), from ra 0x08900010 \(caller\+0x10\)$/,
  );
  cpu.native.set(0x08851000, () => 7);
  assert.equal(cpu.call(CODE), 7, "stubbed, it runs");
});

test("running into zeroed memory on a written page says so, and where it started", () => {
  const cpu = new Cpu();
  cpu.load(CODE, [jal(CODE + 0x100), 0]);
  cpu.setU32(CODE + 0x8000, 1);
  assert.throws(() => cpu.call(CODE), /ran into zeroed memory at 0x08900100 .*from ra 0x08900008/);
});

test("a runaway names its pc and $ra", () => {
  const cpu = new Cpu({ symbols: { spin: CODE } });
  cpu.load(CODE, [0x1000ffff, 0]); // b . ; nop
  assert.throws(() => cpu.call(CODE, [], 1000), /runaway: 1000 steps at 0x0890000[04] \(spin/);
});

test("an opcode the CPU lacks names the function it's in", () => {
  const cpu = new Cpu();
  cpu.nameAll(new Map([["rf_thing", CODE]]));
  cpu.load(CODE, [0x70000000, JR_RA, 0]);
  assert.throws(() => cpu.call(CODE), /op 1c at 0x08900000 \(rf_thing\)/);
});

test("by default a null read is 0 and a division by zero leaves lo alone, as before", () => {
  const cpu = new Cpu();
  cpu.load(CODE, [LW_V0_A0, JR_RA, 0]);
  assert.equal(cpu.call(CODE, [0]), 0);
  cpu.load(CODE + 0x20, [...DIV, JR_RA, 0]);
  cpu.lo = 5;
  assert.equal(cpu.call(CODE + 0x20, [9, 0]), 5);
  assert.equal(cpu.written(0), false, "reading doesn't allocate a page");
});

test("strict: a load or store below the game's memory throws, VRAM and a division by a number don't", () => {
  const cpu = new Cpu({ strict: true, symbols: { reader: CODE } });
  cpu.load(CODE, [LW_V0_A0, JR_RA, 0]);
  assert.throws(() => cpu.call(CODE, [0x10]), /load from 0x00000010 at 0x08900000 \(reader\)/);
  cpu.setU32(0x04010000, 3);
  assert.equal(cpu.call(CODE, [0x04010000]), 3, "VRAM");
  assert.equal(cpu.call(CODE, [CODE]), LW_V0_A0);
  cpu.load(CODE + 0x20, [0xac850000, JR_RA, 0]); // sw $a1, 0($a0)
  assert.throws(() => cpu.call(CODE + 0x20, [4, 1]), /store from 0x00000004/);
  cpu.load(CODE + 0x40, [...DIV, JR_RA, 0]);
  assert.equal(cpu.call(CODE + 0x40, [9, 2]), 4);
  assert.throws(() => cpu.call(CODE + 0x40, [9, 0]), /division by zero at 0x08900040/);
});

test("describe names the nearest symbol below, only within 64 KB", () => {
  const cpu = new Cpu({ symbols: new Map([["a", BLOB]]) });
  assert.equal(cpu.describe(BLOB), "0x09d65500 (a)");
  assert.equal(cpu.describe(BLOB + 0x24), "0x09d65524 (a+0x24)");
  assert.equal(cpu.describe(BLOB - 4), "0x09d654fc");
  assert.equal(cpu.describe(BLOB + 0x10000), "0x09d75500");
});

test("save fields are read from rf.h: the offsets tests used to type", () => {
  assert.equal(SAVE_DATA, 0x666e0);
  assert.equal(saveField("empty"), 0);
  assert.equal(saveField("perks"), 0x7c4);
  assert.equal(saveField("helmet"), 0x811);
  assert.equal(saveField("minimap_size"), 2066);
  assert.equal(saveField("starter_perks"), 0x8d6);
  assert.equal(saveField("new_seeded"), 0x8d8);
  assert.equal(saved("helmet", 0x100), 0x100 + 0x666e0 + 0x811);
  assert.throws(() => saveField("nothing"), /no nothing/);
  const last = Object.values(SAVE_FIELDS).reduce((end, f) => Math.max(end, f.offset + f.bytes), 0);
  assert.ok(last <= RF.RF_SAVE_DATA_BYTES!);
});

test("elfWith and overlayWith put words at their addresses", () => {
  const elf = elfWith([[0x08804010, [1, 2]]], { size: 0x100 });
  assert.equal(elf.length, 0x200);
  assert.equal(elf.readUInt32LE(0x38), 0x100);
  assert.equal(elf.readUInt32LE(0x3c), 0x08804000);
  assert.equal(elf.readUInt32LE(0x40), 0, "no paddr unless given");
  assert.deepEqual([elf.readUInt32LE(0x110), elf.readUInt32LE(0x114)], [1, 2]);
  const o = overlayWith(0x09a5f200, [[0x09a5f204, 5]], { size: 16, index: 3 });
  assert.equal(o.index, 3);
  assert.equal(o.ovl.loadBase, 0x09a5f200);
  assert.equal((o.ovl.reader as unknown as { buf: Buffer }).buf.readUInt32LE(4), 5);
});
