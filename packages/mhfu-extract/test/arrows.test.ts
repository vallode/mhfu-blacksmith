import assert from "node:assert/strict";
import { test } from "node:test";
import { OVL_HEADER_SIZE, parseOvl } from "../src/container/ovl.js";
import { emitBowArrows } from "../src/emit/arrows.js";
import { MOTION_ROW_SIZE, MotionTableError } from "../src/tables/motion-values.js";
import {
  ARROW_COUNT,
  ARROW_ELEMENT_CODE,
  ARROW_ENTRY_SIZE,
  ARROW_INIT_CODE,
  ARROW_POWER_CODE,
  BOW_CHARGE_IDS,
  DISTANCE_CODE,
  NO_ARROW,
  PIERCE_HITS_CODE,
  readArrows,
  VOLLEY_CODE,
  VOLLEY_SIZE,
} from "../src/tables/arrows.js";

const BASE = 0x09a5f200;
const _ = NO_ARROW;

/** The EU disc's arrows by ID: kind, motion value, and byte 30/31 (flight, pierce hits). */
const ARROWS: [kind: number, mv: number, flight: number, hits: number][] = [
  [0, 12, 1, 30], [0, 4, 1, 30], [0, 3, 1, 30], [0, 2, 1, 30],
  [1, 4, 0, 0], [1, 5, 0, 0], [1, 6, 0, 0],
  [2, 6, 2, 3], [2, 6, 2, 4], [2, 6, 2, 5], [2, 6, 2, 5], [2, 6, 2, 5],
  [0, 4, 1, 30], [0, 3, 1, 30], [0, 3, 1, 30],
]; // prettier-ignore
/** The EU disc's volleys by charge ID, as the bytes lie. */
const VOLLEYS: number[][] = [
  [_, _, _, _, 0], [_, _, _, 1, 0], [_, _, 2, 1, 0], [_, 3, 2, 1, 0], [_, 14, 13, 12, 0],
  [_, _, 4, 4, 5], [_, _, 5, 5, 6], [4, 4, 5, 5, 5], [4, 4, 5, 5, 6], [5, 5, 5, 5, 6],
  [_, _, _, _, 7], [_, _, _, _, 8], [_, _, _, _, 9], [_, _, _, _, 10], [_, _, _, _, 11],
]; // prettier-ignore
const CHARGES = [0.4, 1, 1.5, 1.7, 0.5];
const ELEMENTS = [0.7, 0.85, 1, 1.125];
const DISTANCES = [1, 1.5, 1, 0.8, 0.5];

const floatBits = (v: number) => {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, v);
  return view.getUint32(0);
};

/**
 * A `game_task.ovl` holding the arrows' code (init, volley read, pierce hit
 * count, element, power, distance stage) and their tables, as on the EU
 * disc. `copies` places the code that many times.
 */
function arrowTask({
  copies = 1,
  arrows = ARROWS,
  volleys = VOLLEYS,
}: {
  copies?: number;
  arrows?: typeof ARROWS;
  volleys?: number[][];
} = {}) {
  const codeAt = OVL_HEADER_SIZE + 0x40;
  const codeSize = 0x400;
  const entriesAt = codeAt + 2 * codeSize;
  const rowsAt = entriesAt + ARROW_COUNT * ARROW_ENTRY_SIZE;
  const pointerAt = rowsAt + (ARROW_COUNT + 1) * MOTION_ROW_SIZE;
  const listsAt = pointerAt + 4;
  const volleyTableAt = listsAt + BOW_CHARGE_IDS * 8;
  const floatsAt = volleyTableAt + BOW_CHARGE_IDS * 4;
  const buf = Buffer.alloc(floatsAt + 0x80);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(BASE, 0x08);
  buf.writeUInt32LE(BASE + buf.length, 0x1c);
  buf.write("game_task.ovl", 0x20, "latin1");
  const split = (addr: number) => {
    const lo = addr & 0xffff;
    return { hi: ((addr >>> 16) + (lo & 0x8000 ? 1 : 0)) & 0xffff, lo };
  };
  const place = (
    at: number,
    code: readonly { word: number; mask: number }[],
    words: Record<number, number>,
  ) =>
    code.forEach(({ word, mask }, k) =>
      buf.writeUInt32LE(((word & mask) | (words[k] ?? 0)) >>> 0, at + k * 4),
    );
  const e = split(BASE + entriesAt);
  const p = split(BASE + pointerAt);
  const v = split(BASE + volleyTableAt);
  const charges = split(BASE + floatsAt);
  const elements = split(BASE + floatsAt + 0x20);
  const distances = split(BASE + floatsAt + 0x40);
  const hi = (f: number) => floatBits(f) >>> 16;
  const lo = (f: number) => floatBits(f) & 0xffff;
  for (let c = 0; c < copies; c++) {
    const at = codeAt + c * codeSize;
    place(at, ARROW_INIT_CODE, { 1: e.hi, 3: e.lo, 13: p.hi, 18: p.lo });
    place(at + 0x60, VOLLEY_CODE, { 4: v.hi, 5: v.lo });
    place(at + 0xa0, PIERCE_HITS_CODE, {});
    place(at + 0xc0, ARROW_ELEMENT_CODE, { 3: elements.hi, 4: elements.lo });
    place(at + 0x100, DISTANCE_CODE, { 12: distances.hi, 13: distances.lo });
    place(at + 0x160, ARROW_POWER_CODE, {
      7: hi(1.05),
      8: lo(1.05),
      15: hi(1.5),
      28: 4,
      30: charges.hi,
      31: charges.lo,
      40: hi(1.25),
      50: hi(0.75),
      60: hi(1.1),
      61: lo(1.1),
      67: hi(1.1),
      68: lo(1.1),
      74: hi(1.3),
      75: lo(1.3),
    });
  }
  arrows.forEach(([kind, mv, flight, hits], id) => {
    const entry = entriesAt + id * ARROW_ENTRY_SIZE;
    buf.writeUInt16LE(kind, entry);
    buf.writeUInt8(flight, entry + 30);
    buf.writeUInt8(hits, entry + 31);
    buf.writeUInt8(mv, rowsAt + (id + 1) * MOTION_ROW_SIZE + 2);
  });
  buf.writeUInt32LE(BASE + rowsAt, pointerAt);
  volleys.forEach((list, id) => {
    list.forEach((a, k) => buf.writeUInt8(a, listsAt + id * 8 + k));
    buf.writeUInt32LE(BASE + listsAt + id * 8, volleyTableAt + id * 4);
  });
  const floats = (at: number, list: number[]) =>
    list.forEach((f, i) => buf.writeFloatLE(f, floatsAt + at + i * 4));
  floats(0, CHARGES);
  floats(0x20, ELEMENTS);
  floats(0x40, DISTANCES);
  return parseOvl(buf);
}

test("each charge ID's arrows are read through the volley and arrow tables", () => {
  const t = readArrows(arrowTask());
  assert.equal(t.volleys.length, BOW_CHARGE_IDS);
  assert.equal(VOLLEYS[0]!.length, VOLLEY_SIZE);
  // Spawned from the last byte back: the main arrow first.
  assert.deepEqual(t.volleys[1], {
    kind: "rapid",
    arrows: [
      { motionValue: 12, hits: 1 },
      { motionValue: 4, hits: 1 },
    ],
  });
  assert.deepEqual(
    t.volleys[7]!.arrows.map((a) => a.motionValue),
    [5, 5, 5, 4, 4],
  );
  assert.equal(t.volleys[7]!.kind, "scatter");
  assert.deepEqual(t.volleys[12], { kind: "pierce", arrows: [{ motionValue: 6, hits: 5 }] });
});

test("the multipliers are read from the power, element and distance code", () => {
  const { bow_arrows: out } = emitBowArrows(readArrows(arrowTask()));
  assert.deepEqual(out.charge_multipliers, [0.4, 1, 1.5, 1.7]);
  assert.equal(out.felyne_charge_multiplier, 0.5);
  assert.deepEqual(out.element_multipliers, ELEMENTS);
  assert.deepEqual(out.distance_multipliers, DISTANCES);
  assert.deepEqual(out.multipliers, {
    felyne_temper: 1.05,
    power_coating: 1.5,
    critical: 1.25,
    negative_critical: 0.75,
    normal_up: 1.1,
    pierce_up: 1.1,
    pellet_up: 1.3,
  });
  assert.deepEqual(out.shots[0], {
    type: "Rapd",
    level: 1,
    kind: "rapid",
    arrows: [{ motion_value: 12 }],
  });
  assert.deepEqual(out.shots[14], {
    type: "Prce",
    level: 5,
    kind: "pierce",
    arrows: [{ motion_value: 6, hits: 5 }],
  });
});

test("missing or doubled code, mixed or unknown arrows are errors", () => {
  assert.throws(() => readArrows(arrowTask({ copies: 0 })), MotionTableError);
  assert.throws(() => readArrows(arrowTask({ copies: 2 })), MotionTableError);
  const mixed = VOLLEYS.map((l, i) => (i === 0 ? [_, _, _, 7, 0] : l));
  assert.throws(() => readArrows(arrowTask({ volleys: mixed })), /mixes arrow kinds/);
  const unknown = ARROWS.map((a, i): (typeof ARROWS)[number] => (i === 3 ? [5, 2, 1, 30] : a));
  assert.throws(() => readArrows(arrowTask({ arrows: unknown })), /unknown kind/);
  const flight = ARROWS.map((a, i): (typeof ARROWS)[number] => (i === 7 ? [2, 6, 1, 3] : a));
  assert.throws(() => readArrows(arrowTask({ arrows: flight })), /flight/);
});
