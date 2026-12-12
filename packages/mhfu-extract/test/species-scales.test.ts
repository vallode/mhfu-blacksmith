import assert from "node:assert/strict";
import { test } from "node:test";
import { OVL_HEADER_SIZE, parseOvl } from "../src/container/ovl.js";
import {
  readKingShakalakaScale,
  readSpeciesScales,
  readVespidScale,
} from "../src/monsters/species-scales.js";

const LOAD_BASE = 0x09a5f200;
const CODE = OVL_HEADER_SIZE;
const TABLE = 0x100;

const XORI_VESPOID = 0x38820013;
const XORI_HORNETAUR = 0x38820018;
const LH_VARIANT = 0x862204ae;

interface Shape {
  code?: number[];
  scale?: number;
  /** Where the lui/addiu pair points, as a file offset. */
  tableAt?: number;
  /** Variants 1 and 2's scales. */
  later?: [number, number];
}

/** King Shakalaka's setup on EU (0x09B51DC8), storing 1.3. */
const KING = [
  0xc6200200, // lwc1  f0, 0x200(s1)
  0x2402004f, // addiu v0, zero, 0x4F
  0xe6000010,
  0xae000014,
  0xc6200208,
  0xe6000018,
  0xa2000043,
  0xa22003d0,
  0x922301e8, // lbu   v1, 0x1E8(s1)
  0x5462000c, // bnel  v1, v0, ...
  0x862204ae, // lh    v0, 0x4AE(s1)
  0x3c023fa6, // lui   v0, 0x3FA6
  0x34426666, // ori   v0, v0, 0x6666
  0xae220228,
  0xae220224,
  0xae220220,
  0xae220270, // sw    v0, 0x270(s1)
];
const KING_LI = 1;
const KING_LBU = 8;
const KING_BNEL = 9;
const KING_LUI = 11;
const KING_ORI = 12;
const KING_STORE = 16;

/** The EU setup's shape: the two species tests, then the variant table load. */
function setup(tableAt: number): number[] {
  const vaddr = LOAD_BASE + tableAt;
  const lo = vaddr & 0xffff;
  const hi = ((vaddr >>> 16) + (lo & 0x8000 ? 1 : 0)) & 0xffff;
  return [
    XORI_VESPOID,
    0x2c420001,
    0x50430006,
    LH_VARIANT,
    XORI_HORNETAUR,
    0x2c420001,
    0x54430019,
    0x24020001,
    LH_VARIANT,
    0x3c030000 | hi,
    0x24630000 | lo,
  ];
}

function build({
  tableAt = CODE + TABLE,
  code = setup(tableAt),
  scale = 0.8,
  later = [1.2, 2.8],
}: Shape = {}) {
  const buf = Buffer.alloc(CODE + TABLE + 0x10);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOAD_BASE, 0x08);
  buf.writeUInt32LE(LOAD_BASE + buf.length, 0x1c);
  code.forEach((word, i) => buf.writeUInt32LE(word >>> 0, CODE + 4 * i));
  buf.writeFloatLE(scale, CODE + TABLE);
  buf.writeFloatLE(later[0], CODE + TABLE + 4);
  buf.writeFloatLE(later[1], CODE + TABLE + 8);
  return parseOvl(buf);
}

const rounded = (scales: Map<number, number> | null) =>
  scales && [...scales.entries()].map(([id, s]) => [id, Math.round(s * 1e4) / 1e4]);

test("readSpeciesScales gives Vespoid, Hornetaur and King Shakalaka their own scales", () => {
  const code = [...setup(CODE + TABLE), ...KING];
  assert.deepEqual(rounded(readSpeciesScales(build({ code }))), [
    [0x13, 0.8],
    [0x18, 0.8],
    [0x4f, 1.3],
  ]);
});

test("readSpeciesScales keeps the setups it finds", () => {
  assert.deepEqual(rounded(readSpeciesScales(build())), [
    [0x13, 0.8],
    [0x18, 0.8],
  ]);
  assert.deepEqual(rounded(readSpeciesScales(build({ code: KING }))), [[0x4f, 1.3]]);
});

test("readSpeciesScales finds nothing without either setup", () => {
  assert.equal(readSpeciesScales(build({ code: [0, 0, 0] })), null);
});

test("readKingShakalakaScale reads the scale it stores", () => {
  assert.equal(Math.round(readKingShakalakaScale(build({ code: KING }))! * 1e4) / 1e4, 1.3);
});

for (const [what, at, word] of [
  ["the species load", KING_LBU, 0x922401e8],
  ["the branch on it", KING_BNEL, 0x1462000c],
  ["King Shakalaka's emID", KING_LI, 0x24020039],
  ["the scale's lui", KING_LUI, 0x3c033fa6],
  ["the scale's ori", KING_ORI, 0x34436666],
  ["the base scale store", KING_STORE, 0xae220274],
] as const) {
  test(`readKingShakalakaScale finds nothing without ${what}`, () => {
    const code = [...KING];
    code[at] = word;
    assert.equal(readKingShakalakaScale(build({ code })), null);
  });
}

test("readKingShakalakaScale finds nothing when the species is set too far back", () => {
  const code = [...KING];
  code.splice(KING_LI + 1, 0, ...Array(12).fill(0));
  assert.equal(readKingShakalakaScale(build({ code })), null);
});

test("readKingShakalakaScale finds nothing when the scale isn't sane", () => {
  const code = [...KING];
  code[KING_LUI] = 0x3c024248; // 0x42486666: about 50
  assert.equal(readKingShakalakaScale(build({ code })), null);
});

test("readVespidScale handles a table whose %lo is negative", () => {
  const ovl = build({ tableAt: CODE + TABLE });
  // LOAD_BASE + offset has bit 15 set here, so %hi was rounded up.
  assert.ok(((LOAD_BASE + CODE + TABLE) & 0x8000) !== 0);
  assert.ok(readVespidScale(ovl));
});

test("readVespidScale finds nothing without the Vespoid test", () => {
  const code = setup(CODE + TABLE);
  code[0] = 0x38820014;
  assert.equal(readVespidScale(build({ code })), null);
});

test("readVespidScale finds nothing when Hornetaur's test is too far away", () => {
  const code = setup(CODE + TABLE);
  code.splice(1, 0, ...Array(8).fill(0));
  assert.equal(readVespidScale(build({ code })), null);
});

test("readVespidScale finds nothing without the table's lui", () => {
  const code = setup(CODE + TABLE);
  code[9] = 0x3c040000;
  assert.equal(readVespidScale(build({ code })), null);
});

test("readVespidScale finds nothing when the lui isn't followed by its addiu", () => {
  const code = setup(CODE + TABLE);
  code[10] = 0x24640000;
  assert.equal(readVespidScale(build({ code })), null);
});

test("readVespidScale finds nothing when the table is outside the overlay", () => {
  assert.equal(readVespidScale(build({ tableAt: 0x100000 })), null);
});

test("readVespidScale finds nothing when the table's scale isn't sane", () => {
  assert.equal(readVespidScale(build({ scale: 0 })), null);
  assert.equal(readVespidScale(build({ scale: 50 })), null);
});

test("readVespidScale finds nothing without the variant load before the table", () => {
  const code = setup(CODE + TABLE);
  code[8] = 0;
  assert.equal(readVespidScale(build({ code })), null);
});

test("readVespidScale finds nothing when the table isn't loaded right after the variant", () => {
  const code = setup(CODE + TABLE);
  code.splice(9, 0, 0);
  assert.equal(readVespidScale(build({ code })), null);
});

test("readVespidScale finds nothing when the table runs past the overlay's end", () => {
  // Inside the overlay, but with fewer than three f32s left in it.
  const end = CODE + TABLE + 0x10;
  assert.equal(readVespidScale(build({ tableAt: end - 2 })), null);
  assert.equal(readVespidScale(build({ tableAt: end - 8 })), null);
});

test("readVespidScale finds nothing when a later variant's scale isn't sane", () => {
  assert.equal(readVespidScale(build({ later: [1.2, 0] })), null);
  assert.equal(readVespidScale(build({ later: [50, 2.8] })), null);
});
