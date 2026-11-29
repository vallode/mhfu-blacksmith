import assert from "node:assert/strict";
import { test } from "node:test";
import { OVL_HEADER_SIZE, parseOvl } from "../src/container/ovl.js";
import { emitGunlanceShells } from "../src/emit/shells.js";
import { MOTION_ROW_SIZE, MotionTableError } from "../src/tables/motion-values.js";
import {
  readShells,
  SHELL_ENTRIES,
  SHELL_LEVELS,
  SHELL_POWER_CODE,
  SHELL_ROWS_CALL,
  WYVERN_FIRE_POWER_CODE,
} from "../src/tables/shells.js";

const BASE = 0x09a5f200;

/** The EU disc's shots by `NoteGLType` (Normal, Spread, Long by level), and Wyvern's Fire by level. */
const SHOTS: [number, number][] = [
  [12, 4], [24, 6], [18, 9], [15, 5], [32, 8], [22, 11], [18, 6], [40, 10],
  [28, 14], [21, 7], [44, 11], [32, 16], [24, 8], [48, 12], [36, 18],
]; // prettier-ignore
const WYVERN_FIRE: [number, number][] = [[30, 10], [36, 12], [42, 14], [45, 15], [48, 16]]; // prettier-ignore

/**
 * A `game_task.ovl` holding the shell object's code (the shots' and Wyvern's
 * Fire's power reads, the row copy), the two power tables and its five
 * attack rows with their pointer after them, as on the EU disc.
 */
function shellTask({
  copies = 1,
  shots = SHOTS,
  rehits = 0x13,
}: { copies?: number; shots?: [number, number][]; rehits?: number } = {}) {
  const codeAt = OVL_HEADER_SIZE + 0x40;
  const shotsAt = 0x400;
  const fireAt = shotsAt + 0x20;
  const rowsAt = fireAt + 0x10;
  const pointerAt = rowsAt + 5 * MOTION_ROW_SIZE;
  const buf = Buffer.alloc(pointerAt + 0x10);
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
  const s = split(BASE + shotsAt);
  const f = split(BASE + fireAt);
  const p = split(BASE + pointerAt);
  for (let c = 0; c < copies; c++) {
    const at = codeAt + c * 0x100;
    place(at, SHELL_POWER_CODE, { 1: s.hi, 2: s.lo });
    place(at + 0x40, WYVERN_FIRE_POWER_CODE, { 7: f.hi, 9: f.lo });
    place(at + 0x80, SHELL_ROWS_CALL, { 0: p.hi, 5: p.lo });
  }
  const pairs = (at: number, list: [number, number][]) =>
    list.forEach(([power, fire], i) => {
      buf.writeUInt8(power, at + i * 2);
      buf.writeUInt8(fire, at + i * 2 + 1);
    });
  pairs(shotsAt, shots);
  pairs(fireAt, WYVERN_FIRE);
  // Rows 1–3 the shots (no extra hits), row 4 Wyvern's Fire.
  buf.writeUInt8(rehits, rowsAt + 4 * MOTION_ROW_SIZE + 18);
  buf.writeUInt32LE(BASE + rowsAt, pointerAt);
  return parseOvl(buf);
}

test("shots and Wyvern's Fire are read through their code, with Wyvern's Fire's hits", () => {
  const tables = readShells(shellTask());
  assert.equal(tables.shots.length, SHELL_ENTRIES);
  assert.equal(tables.wyvernFire.length, SHELL_LEVELS);
  assert.deepEqual(tables.shots[0], { power: 12, fire: 4 });
  assert.deepEqual(tables.wyvernFire[4], { power: 48, fire: 16 });
  assert.deepEqual(tables.shotHits, [1, 1, 1]);
  assert.equal(tables.wyvernFireHits, 4);
});

test("emitted shots carry their shelling type and level, by NoteGLType", () => {
  const { gunlance_shells: out } = emitGunlanceShells(readShells(shellTask()));
  assert.deepEqual(out.shots[0], { type: "Normal", level: 1, power: 12, fire: 4 });
  assert.deepEqual(out.shots[1], { type: "Spread", level: 1, power: 24, fire: 6 });
  assert.deepEqual(out.shots[14], { type: "Long", level: 5, power: 36, fire: 18 });
  assert.deepEqual(out.wyvern_fire[0], { level: 1, power: 30, fire: 10, hits: 4 });
  assert.equal(out.low_sharpness_multiplier, 0.75);
  assert.equal(out.low_sharpness_below, 2);
});

test("missing or doubled code, or an empty shot, is an error", () => {
  assert.throws(() => readShells(shellTask({ copies: 2 })), MotionTableError);
  assert.throws(() => readShells(shellTask({ copies: 0 })), MotionTableError);
  const shots = SHOTS.map((s, i): [number, number] => (i === 7 ? [0, 0] : s));
  assert.throws(() => readShells(shellTask({ shots })), /empty entry/);
});
