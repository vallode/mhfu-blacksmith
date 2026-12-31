import assert from "node:assert/strict";
import { test } from "node:test";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { findImports } from "../src/patches/code-loader.js";
import { codeSegment, jTo, segmentOffset } from "../src/patches/mips.js";
import {
  ADHOC_JOIN,
  ADHOC_STAT,
  findLibrary,
  type MoreImports,
  moreImportsCode,
  moreImportsWords,
  moreStubs,
  onePerLibrary,
  writeMoreImports,
} from "../src/patches/more-imports.js";
import { POWER_CLOCK } from "../src/patches/power-clock.js";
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

const SECOND = 0x0c622081;
for (const [what, imported, more] of [
  ["the clock call joins the game's one of scePower", [CALLBACK], POWER_CLOCK],
  ["two calls join a library of two", [SECOND, ADHOC_JOIN.beside], ADHOC_JOIN],
] as [string, number[], MoreImports][]) {
  test(`${what}, and nothing else moves`, () => {
    const game = elf(imported);
    const segment = codeSegment(game)!;
    const before = findImports(game, segment);
    const found = findLibrary(game, more);
    assert.ok(typeof found !== "string", String(found));
    const code = moreImportsCode(found, more);
    assert.equal(code.length, moreImportsWords(found, more));
    const offsetOf = segmentOffset(segment);
    code.forEach((w, k) => game.writeUInt32LE(w, offsetOf(CAVE + k * 4)));
    writeMoreImports(game, segment, found, more, CAVE);

    const after = findImports(game, segment);
    const stubs = moreStubs(found, more, CAVE);
    for (const [name, nid] of Object.entries(more.add)) assert.equal(after.get(nid), stubs[name]);
    assert.equal(after.get(0xc69bebce), before.get(0xc69bebce), "the next library's own");
    // The game's callers keep their stubs, which go on to the ones that are filled in.
    for (const nid of imported) {
      const old = offsetOf(before.get(nid)!);
      assert.equal(game.readUInt32LE(old), jTo(after.get(nid)!));
      assert.equal(game.readUInt32LE(old + 4), 0);
    }
  });
}

test("a library takes one list of calls, which features may share", () => {
  const both = [POWER_CLOCK, ADHOC_JOIN];
  assert.deepEqual(onePerLibrary([...both, ADHOC_JOIN]), both);
  assert.throws(() => onePerLibrary([...both, { ...ADHOC_JOIN, add: {} }]), /sceNetAdhocctl/);
});

test("an import table it doesn't know is left alone", () => {
  const had = POWER_CLOCK.add.scePowerSetClockFrequency!;
  assert.match(String(findLibrary(elf([CALLBACK, had]), POWER_CLOCK)), /scePower/, "has it");
  assert.match(String(findLibrary(elf([0x12345678]), POWER_CLOCK)), /scePower/, "none");
  assert.match(String(findLibrary(Buffer.alloc(0x40), POWER_CLOCK)), /ELF/);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the game's imports take the calls`, { skip: disc.skip }, async () => {
    const source = new OverlaySource(new FileSource(disc.path));
    const { eboot } = await loadGame(source, new PatchableImage(source).iso);
    const imports = findImports(eboot!, codeSegment(eboot!)!);
    for (const more of [POWER_CLOCK, ADHOC_JOIN, ADHOC_STAT]) {
      const found = findLibrary(eboot!, more);
      assert.ok(typeof found !== "string", String(found));
      found.nids.forEach((nid, k) => assert.equal(imports.get(nid), found.stubs + k * 8));
      for (const nid of Object.values(more.add)) assert.equal(imports.get(nid), undefined);
    }
  });
}
