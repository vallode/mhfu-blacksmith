import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSiteTurns, sweepMonsterTurns } from "../src/monsters/turns.js";

// A few MIPS encoders, enough to hand-assemble test code.
const R = { zero: 0, v1: 3, a0: 4, a1: 5, a2: 6, t0: 8, t1: 9, t2: 10, sp: 29, ra: 31 };
const imm = (op: number, rs: number, rt: number, value: number) =>
  ((op << 26) | (rs << 21) | (rt << 16) | (value & 0xffff)) >>> 0;
const addiu = (rt: number, rs: number, v: number) => imm(0x09, rs, rt, v);
const andi = (rt: number, rs: number, v: number) => imm(0x0c, rs, rt, v);
const lui = (rt: number, v: number) => imm(0x0f, 0, rt, v);
const lw = (rt: number, offset: number, base: number) => imm(0x23, base, rt, offset);
const lbu = (rt: number, offset: number, base: number) => imm(0x24, base, rt, offset);
const lhu = (rt: number, offset: number, base: number) => imm(0x25, base, rt, offset);
const sw = (rt: number, offset: number, base: number) => imm(0x2b, base, rt, offset);
const sh = (rt: number, offset: number, base: number) => imm(0x29, base, rt, offset);
const sb = (rt: number, offset: number, base: number) => imm(0x28, base, rt, offset);
const bne = (rs: number, rt: number, skip: number) => imm(0x05, rs, rt, skip);
const j = (target: number) => ((2 << 26) | ((target >>> 2) & 0x3ffffff)) >>> 0;
const jal = (target: number) => ((3 << 26) | ((target >>> 2) & 0x3ffffff)) >>> 0;
const jr = (rs: number) => ((rs << 21) | 0x08) >>> 0;
const jrRa = jr(R.ra);
const nop = 0;

/**
 * A made-up game in which emID 1's class plays motion record 0 (slot 5) when
 * action 1.3 starts, and whose runner turns it 0x200 a tick, whatever the
 * target, until that motion ends.
 */
function tinyGame() {
  const CLASS = 0x09c00000;
  const CASE = 0x09c01000;
  const RECORDS = 0x09c03000;
  const UPDATE = 0x09b70000;
  const RUNNER = 0x09b71000;
  const BODY = 0x09b72000;
  const START = 0x09b73000;
  const base = 0x09b60000;
  const words: Record<number, number[]> = {
    [0x09c0ccf8 + 4]: [CASE],
    [CASE]: [lui(R.t0, CLASS >>> 16), addiu(R.t0, R.t0, CLASS & 0xffff), sw(R.t0, 0, 16)],
    [CLASS + 0x7c]: [UPDATE],
    [CLASS + 0x88]: [START],
    [RECORDS]: [0x0000ff05],
    // The per-tick update calls the runner.
    [UPDATE]: [
      addiu(R.sp, R.sp, -16),
      sw(R.ra, 0, R.sp),
      jal(RUNNER),
      nop,
      lw(R.ra, 0, R.sp),
      jrRa,
      addiu(R.sp, R.sp, 16),
    ],
    // Switches on the group: here every group goes to BODY.
    [RUNNER]: [
      addiu(R.sp, R.sp, -8),
      lbu(R.v1, 0x298, R.a0),
      lui(R.t2, BODY >>> 16),
      addiu(R.t2, R.t2, BODY & 0xffff),
      jr(R.t2),
      nop,
    ],
    [BODY]: [
      addiu(R.sp, R.sp, 8),
      lw(R.t0, 0x1f4, R.a0),
      addiu(R.t0, R.t0, -0x200),
      sw(R.t0, 0x1f4, R.a0),
      lhu(R.t1, 0xbc, R.a0),
      andi(R.t1, R.t1, 1),
      bne(R.t1, R.zero, 2),
      addiu(R.t2, R.zero, 1),
      sb(R.t2, 0x4b5, R.a0),
      jrRa,
      nop,
    ],
    // Action 1.3 plays record 0 (PLAY_MOTION isn't in this game, so it sets the motion itself).
    [START]: [
      addiu(R.sp, R.sp, -16),
      sw(R.ra, 0, R.sp),
      addiu(R.t0, R.zero, 1),
      bne(R.a1, R.t0, 8),
      addiu(R.t0, R.zero, 3),
      bne(R.a2, R.t0, 6),
      nop,
      jal(0x09ac5228),
      addiu(R.a1, R.zero, 0),
      addiu(R.t0, R.zero, 1005),
      j(START + 0x30),
      sh(R.t0, 0x324, R.a0),
      lw(R.ra, 0, R.sp),
      jrRa,
      addiu(R.sp, R.sp, 16),
    ],
  };
  const bytes = new Uint8Array(0xb0000);
  const view = new DataView(bytes.buffer);
  for (const [at, list] of Object.entries(words))
    list.forEach((w, i) => view.setUint32(Number(at) - base + i * 4, w, true));
  // The emID's record table, in the EBOOT's data.
  const table = new Uint8Array(0x100);
  new DataView(table.buffer).setUint32(4, RECORDS, true);
  return [
    { base, bytes },
    { base: 0x09bd3780, bytes: table },
  ];
}

test("sweepMonsterTurns runs an action's runner tick by tick and keeps the turn per motion", () => {
  const timings = [
    { slot: 1, frames: 60, loop: true, loopStart: 0 },
    { slot: 5, frames: 10, loop: false, loopStart: 0 },
  ];
  const sweep = sweepMonsterTurns(tinyGame(), new Map(), 1, timings);
  assert.ok(!("error" in sweep), JSON.stringify(sweep));
  assert.equal(sweep.runner, 0x09b71000);
  // Slot 5 turns the same wherever the target is; the idle the other
  // actions leave playing (and turn) was never played by them, so it's left out.
  assert.deepEqual([...sweep.turns.keys()], [5]);
  assert.deepEqual(sweep.turns.get(5), {
    aimed: false,
    yaw: [0, -0x200, -0x400, -0x600, -0x800, -0xa00],
  });
  assert.deepEqual(buildSiteTurns(sweep.turns), {
    turns: [{ slot: 5, yaw: [0, -2.8, -5.6, -8.4, -11.2, -14.1] }],
  });
  assert.deepEqual(sweepMonsterTurns(tinyGame(), new Map(), 2, timings), {
    error: "no class vtable in its spawn case",
  });
});
