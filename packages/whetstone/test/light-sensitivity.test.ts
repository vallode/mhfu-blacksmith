import assert from "node:assert/strict";
import { test } from "node:test";
import { writeEntryHook } from "../src/patches/game-hooks.js";
import {
  FLASH_DRAW_SIGNATURE,
  findLightSensitivitySites,
  lightSensitivityObjects,
} from "../src/patches/light-sensitivity.js";
import { codeSegment } from "../src/patches/mips.js";
import { VADDR, bootBlob, elfWith } from "./game.js";
import { SAVE_DATA, saved } from "./save-data.js";

const CODE = 0x100;
const FLASH_DRAW = 0x088cbd20;
const STUBS = 0x09b00000;
const SAVE = 0x09200000;
const STAGE = 0x09300000;
const SAVED = saved("light_sensitivity", SAVE);

function eboot(): Buffer {
  // FLASH_DRAW_SIGNATURE, then at FLASH_DRAW + 16 * 4 a marker (`addiu v0, zero, 42; jr ra; addiu sp, sp, 16`)
  // and at FLASH_DRAW + 0x3bc (`0x88cc0dc` = beq target for `0x106000ec`? 0x088cbd28 + 4 + 0xec * 4 = 0x088cc0dc)
  // `addiu v0, zero, 0; jr ra; addiu sp, sp, 16`.
  return elfWith(
    [
      [FLASH_DRAW, FLASH_DRAW_SIGNATURE],
      [
        FLASH_DRAW + FLASH_DRAW_SIGNATURE.length * 4,
        [
          0x2402002a, // addiu v0, zero, 42 (drew flash)
          0x03e00008, // jr ra
          0x27bd0010, // addiu sp, sp, 16
        ],
      ],
      [
        FLASH_DRAW + 0x3bc,
        [
          0x24020000, // addiu v0, zero, 0 (skipped flash)
          0x03e00008, // jr ra
          0x27bd0010, // addiu sp, sp, 16
        ],
      ],
    ],
    { size: 0x100000 },
  );
}

function setup(on: boolean) {
  const elf = eboot();
  const seg = codeSegment(elf)!;
  const sites = findLightSensitivitySites(elf, seg, on);
  assert.ok(typeof sites !== "string", String(sites));
  const g = bootBlob({
    objects: lightSensitivityObjects(),
    externs: sites.externs,
    hooks: { at: STUBS, entryHooks: sites.hooks },
    // The stand-in flash draw reads a null pointer that the game's own code never would.
    strict: false,
  });
  writeEntryHook(elf, seg, sites.hooks[0]!, g.hooks!.entryHooks[0]!);

  const { cpu } = g;
  cpu.write(VADDR, elf.subarray(CODE));
  cpu.fill(SAVE, 0x6af40, 0);
  cpu.fill(STAGE, 0x400, 0);

  g.init(0, SAVE);
  return cpu;
}

test("findLightSensitivitySites rejects an EBOOT without the flashbang draw routine", () => {
  const empty = elfWith([], { size: 0x1000 });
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
  cpu.setU8(SAVED, 2);
  cpu.setU16(STAGE + 0x3a0, 2);
  assert.equal(cpu.call(FLASH_DRAW, [STAGE]), 0, "skipped flash draw when save is ON");
  assert.equal(cpu.u16(STAGE + 0x3a0), 0);

  // Switch OFF in the save (choice 0 + 1 = 1): draws normally.
  cpu.setU8(SAVED, 1);
  cpu.setU16(STAGE + 0x3a0, 2);
  assert.equal(cpu.call(FLASH_DRAW, [STAGE]), 42, "ran flash draw when save is OFF");
  assert.equal(cpu.u16(STAGE + 0x3a0), 2);
});
