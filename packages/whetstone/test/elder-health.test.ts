/** `findElderHealth` (elder-health.ts): the save's elder dragon health table, from the loader's signature. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { findElderHealth } from "../src/patches/elder-health.js";
import { codeSegment } from "../src/patches/mips.js";
import { VADDR, elfWith } from "./game.js";

/** The loader's words as `elder-health.ts` has them. */
const LOADER = [
  0x3c010006, // lui at,6
  0x00c52821, // addu a1,a2,a1
  0x3421a54a, // ori at,at,0xa54a
  0x00a12821, // addu a1,a1,at
  0x84a60000, // lh a2,0(a1)
  0x54c0000b, // bnel a2,zero,…
  0x306300ff, // andi v1,v1,0xff
  0x3c06089b, // lui a2,…
  0x00043900, // sll a3,a0,4
  0x24c6818c, // addiu a2,a2,…
  0x00c73821, // addu a3,a2,a3
  0x306600ff, // andi a2,v1,0xff
  0x00063040, // sll a2,a2,1
  0x00c73021, // addu a2,a2,a3
  0x84c60000, // lh a2,0(a2)
  0xa4a60000, // sh a2,0(a1)
];
/** JP and FUComplete: the same in other registers. */
const LOADER_JP = [
  0x3c010006, // lui at,6
  0x00c31821, // addu v1,a2,v1
  0x3421a54a, // ori at,at,0xa54a
  0x00611821, // addu v1,v1,at
  0x84660000, // lh a2,0(v1)
  0x54c0000b, // bnel a2,zero,…
  0x308400ff, // andi a0,a0,0xff
  0x3c06089a, // lui a2,…
  0x00053900, // sll a3,a1,4
  0x24c6522c, // addiu a2,a2,…
  0x00c73821, // addu a3,a2,a3
  0x308600ff, // andi a2,a0,0xff
  0x00063040, // sll a2,a2,1
  0x00c73021, // addu a2,a2,a3
  0x84c60000, // lh a2,0(a2)
  0xa4660000, // sh a2,0(v1)
];
const AT = VADDR + 0x100;

function withLoader(words: readonly number[], at = AT): Buffer {
  return elfWith([[at, words]]);
}

function withOffset(words: readonly number[], hi: number, lo: number): number[] {
  const copy = [...words];
  copy[0] = 0x3c010000 | (hi & 0xffff);
  copy[2] = 0x34210000 | (lo & 0xffff);
  return copy;
}

function withImmediates(hi: number, lo: number): Buffer {
  return withLoader(withOffset(LOADER, hi, lo));
}

test("findElderHealth returns the save offset from the loader's lui and ori immediates", () => {
  const elf = withLoader(LOADER);
  const segment = codeSegment(elf)!;
  assert.equal(findElderHealth(elf, segment), 0x6a54a);
});

test("findElderHealth follows different lui and ori immediates", () => {
  const elf = withImmediates(0x7, 0xbeef);
  const segment = codeSegment(elf)!;
  assert.equal(findElderHealth(elf, segment), 0x7beef);
});

test("findElderHealth returns a string when the signature is absent", () => {
  const elf = elfWith([]);
  const segment = codeSegment(elf)!;
  const found = findElderHealth(elf, segment);
  assert.equal(typeof found, "string");
  assert.match(String(found), /elder dragons' health wasn't found/);
});

test("findElderHealth finds the JP/FUComplete loader signature and its offset", () => {
  const elf = withLoader(LOADER_JP);
  const segment = codeSegment(elf)!;
  assert.equal(findElderHealth(elf, segment), 0x6a54a);
});

test("findElderHealth uses the first signature when one of each is present", () => {
  const second = AT + 0x80;
  const elf = elfWith([
    [AT, withOffset(LOADER, 0x7, 0xbeef)],
    [second, withOffset(LOADER_JP, 5, 0xabcd)],
  ]);
  const segment = codeSegment(elf)!;
  assert.equal(findElderHealth(elf, segment), 0x7beef);
});

test("findElderHealth returns a string when the signature matches twice", () => {
  const elf = withLoader(LOADER);
  const segment = codeSegment(elf)!;
  const second = AT + 0x80;
  LOADER.forEach((word, k) =>
    elf.writeUInt32LE(word >>> 0, segment.offset + second - segment.vaddr + k * 4),
  );
  const found = findElderHealth(elf, segment);
  assert.equal(typeof found, "string");
  assert.match(String(found), /elder dragons' health wasn't found/);
});
