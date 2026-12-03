import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { assembleHookGate, assembleHooks, writeEntryHook } from "../src/patches/game-hooks.js";
import {
  FLASH_DRAW_SIGNATURE,
  findLightSensitivitySites,
  lightSensitivityObjects,
} from "../src/patches/light-sensitivity.js";
import { codeSegment } from "../src/patches/mips.js";
import { Cpu } from "./mips-cpu.js";

const VADDR = 0x08804000;
const CODE = 0x100;
const FLASH_DRAW = 0x088cbd20;
const BLOB = 0x09d65500;
const GATE = 0x08901d38;
const STUBS = 0x09b00000;
const SAVE = 0x09200000;
const STAGE = 0x09300000;
const SAVE_DATA = 0x666e0;
// Offset of `light_sensitivity` in `struct rf_save_data` (`blob/rf.h`).
const SAVE_LIGHT_SENSITIVITY = 2064;

function eboot(): Buffer {
  const size = 0x100000;
  const elf = Buffer.alloc(CODE + size);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(size, 0x44);
  // Put FLASH_DRAW_SIGNATURE, and at FLASH_DRAW + 16 * 4 put a marker (`addiu v0, zero, 42; jr ra; addiu sp, sp, 16`)
  // and at FLASH_DRAW + 0x3bc (`0x88cc0dc` = beq target for `0x106000ec`? 0x088cbd28 + 4 + 0xec * 4 = 0x088cc0dc)
  // put `addiu v0, zero, 0; jr ra; addiu sp, sp, 16`.
  const put = (at: number, words: number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + at - VADDR + k * 4));
  put(FLASH_DRAW, FLASH_DRAW_SIGNATURE);
  put(FLASH_DRAW + FLASH_DRAW_SIGNATURE.length * 4, [
    0x2402002a, // addiu v0, zero, 42 (drew flash)
    0x03e00008, // jr ra
    0x27bd0010, // addiu sp, sp, 16
  ]);
  put(FLASH_DRAW + 0x3bc, [
    0x24020000, // addiu v0, zero, 0 (skipped flash)
    0x03e00008, // jr ra
    0x27bd0010, // addiu sp, sp, 16
  ]);
  return elf;
}

function setup(on: boolean) {
  const elf = eboot();
  const seg = codeSegment(elf)!;
  const sites = findLightSensitivitySites(elf, seg, on);
  assert.ok(typeof sites !== "string", String(sites));
  const hooks = assembleHooks(
    STUBS,
    BLOB,
    [],
    undefined,
    undefined,
    undefined,
    [],
    undefined,
    sites.hooks,
  );
  const table = STUBS + hooks.code.length * 4;
  const gate = assembleHookGate(
    GATE,
    BLOB,
    table,
    [],
    undefined,
    undefined,
    [],
    [],
    undefined,
    sites.hooks,
  );
  for (let k = 0; k < gate.code.length; k++) {
    elf.writeUInt32LE(gate.code[k]! >>> 0, CODE + GATE - VADDR + k * 4);
  }
  writeEntryHook(elf, seg, sites.hooks[0]!, gate.entryHooks[0]!);

  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...lightSensitivityObjects()], BLOB, {
    ...sites.externs,
    rf_hooks: table,
  });

  const cpu = new Cpu();
  cpu.write(VADDR, elf.subarray(CODE));
  cpu.load(STUBS, [...hooks.code, ...hooks.sites]);
  cpu.write(BLOB, blob.image);
  cpu.fill(SAVE, 0x6af40, 0);
  cpu.fill(STAGE, 0x400, 0);

  // Run rf_init(0, SAVE, BLOB)
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  return cpu;
}

test("findLightSensitivitySites rejects an EBOOT without the flashbang draw routine", () => {
  const empty = Buffer.alloc(CODE + 0x1000);
  empty.writeUInt32LE(0x464c457f, 0);
  empty.writeUInt32LE(0x34, 0x1c);
  empty.writeUInt16LE(1, 0x2c);
  empty.writeUInt32LE(1, 0x34);
  empty.writeUInt32LE(CODE, 0x38);
  empty.writeUInt32LE(VADDR, 0x3c);
  empty.writeUInt32LE(0x1000, 0x44);
  const res = findLightSensitivitySites(empty);
  assert.equal(typeof res, "string");
});

test("light sensitivity mode clears stage +0x3A0 and skips the whiteout when enabled", () => {
  const cpuOn = setup(true);
  cpuOn.setU16(STAGE + 0x3a0, 2);
  assert.equal(cpuOn.call(FLASH_DRAW, [STAGE]), 0, "skipped flash draw");
  assert.equal(cpuOn.u16(STAGE + 0x3a0), 0, "cleared stage +0x3A0");

  const cpuOff = setup(false);
  cpuOff.setU16(STAGE + 0x3a0, 2);
  assert.equal(cpuOff.call(FLASH_DRAW, [STAGE]), 42, "ran flash draw normally");
  assert.equal(cpuOff.u16(STAGE + 0x3a0), 2, "kept stage +0x3A0");
});

test("light sensitivity mode follows the in-game save setting", () => {
  const cpu = setup(false);
  assert.equal(cpu.u32(SAVE + SAVE_DATA + 4), 0x31534652);

  // Switch ON in the save (choice 1 + 1 = 2): overrides disc default (off).
  cpu.setU8(SAVE + SAVE_DATA + SAVE_LIGHT_SENSITIVITY, 2);
  cpu.setU16(STAGE + 0x3a0, 2);
  assert.equal(cpu.call(FLASH_DRAW, [STAGE]), 0, "skipped flash draw when save is ON");
  assert.equal(cpu.u16(STAGE + 0x3a0), 0);

  // Switch OFF in the save (choice 0 + 1 = 1): draws normally.
  cpu.setU8(SAVE + SAVE_DATA + SAVE_LIGHT_SENSITIVITY, 1);
  cpu.setU16(STAGE + 0x3a0, 2);
  assert.equal(cpu.call(FLASH_DRAW, [STAGE]), 42, "ran flash draw when save is OFF");
  assert.equal(cpu.u16(STAGE + 0x3a0), 2);
});
