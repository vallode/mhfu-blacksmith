import assert from "node:assert/strict";
import { test } from "node:test";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { findImports } from "../src/patches/code-loader.js";
import { codeSegment, jTo, segmentOffset } from "../src/patches/mips.js";
import {
  clockStub,
  findPowerImport,
  powerClockWords,
  POWER_CLOCK_WORDS,
  SET_CLOCK_NID,
  writePowerImport,
} from "../src/patches/power-clock.js";
import { realDisc } from "./real-discs.js";

const BASE = 0x08804000;
const FILE = 0x100;
const TABLE = BASE + 0x40;
const CAVE = BASE + 0x100;
const CALLBACK = 0x04b7766e;

/** An EBOOT with two libraries' imports: `first`'s, then one after it. */
function elf(first: number[]): Buffer {
  const out = Buffer.alloc(FILE + 0x200);
  const u32 = (at: number, ...words: number[]) =>
    words.forEach((w, k) => out.writeUInt32LE(w >>> 0, at + k * 4));
  const file = (vaddr: number) => vaddr - BASE + FILE;
  u32(0, 0x464c457f);
  u32(0x1c, 0x34);
  out.writeUInt16LE(1, 0x2c);
  // The code segment, whose p_paddr is the module info's file offset.
  u32(0x34, 1, FILE, BASE, FILE, 0x200, 0x200, 5);
  u32(FILE + 0x2c, TABLE, TABLE + 40);
  const nids = BASE + 0x80;
  const stubs = BASE + 0xa0;
  const counts = (n: number) => ((n << 16) | 5) >>> 0;
  u32(file(TABLE), 0, 0x40010011, counts(first.length), nids, stubs);
  u32(
    file(TABLE + 20),
    0,
    0x40010011,
    counts(1),
    nids + first.length * 4,
    stubs + first.length * 8,
  );
  u32(file(nids), ...first, 0xc69bebce);
  return out;
}

test("the clock call joins the game's scePower import, and nothing else moves", () => {
  const game = elf([CALLBACK]);
  const segment = codeSegment(game)!;
  const before = findImports(game, segment);
  const found = findPowerImport(game);
  assert.ok(typeof found !== "string", String(found));
  assert.equal(powerClockWords().length, POWER_CLOCK_WORDS);
  const offsetOf = segmentOffset(segment);
  powerClockWords().forEach((w, k) => game.writeUInt32LE(w, offsetOf(CAVE + k * 4)));
  writePowerImport(game, segment, found, CAVE);

  const after = findImports(game, segment);
  assert.equal(after.get(SET_CLOCK_NID), clockStub(CAVE));
  assert.equal(after.get(0xc69bebce), before.get(0xc69bebce), "the next library's own");
  // The game's callers keep their stub, which goes on to the one that's filled in.
  assert.equal(game.readUInt32LE(offsetOf(before.get(CALLBACK)!)), jTo(after.get(CALLBACK)!));
  assert.equal(game.readUInt32LE(offsetOf(before.get(CALLBACK)!) + 4), 0);
});

test("an import table it doesn't know is left alone", () => {
  assert.match(String(findPowerImport(elf([CALLBACK, 0x12345678]))), /scePower/, "more calls");
  assert.match(String(findPowerImport(elf([0x12345678]))), /scePower/, "none");
  assert.match(String(findPowerImport(Buffer.alloc(0x40))), /ELF/);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: the game's scePower import takes the clock call`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(new FileSource(disc.path));
      const { eboot } = await loadGame(source, new PatchableImage(source).iso);
      const found = findPowerImport(eboot!);
      assert.ok(typeof found !== "string", String(found));
      const imports = findImports(eboot!, codeSegment(eboot!)!);
      assert.equal(found.stub, imports.get(CALLBACK));
      assert.equal(imports.get(SET_CLOCK_NID), undefined, "the game never sets its clock");
    },
  );
}
