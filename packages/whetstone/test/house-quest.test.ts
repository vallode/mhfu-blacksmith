import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import type { Edits } from "../src/edits.js";
import { HALL_STAGE, HUNTER_STAGE } from "../src/patches/hall-equipment.js";
import {
  findHouseQuest,
  HOUSE_STAGE,
  houseQuestReport,
  patchHouseQuest,
} from "../src/patches/house-quest.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import { GAME_TASK as LOBBY, HUNTER } from "./game.js";
import { Cpu } from "./mips-cpu.js";

const DOOR = LOBBY + 0x400; // lbu $v1, 2($s2); andi 1; beql -> NON_ONLINE+4; lw $a0, 0x484($s1)
const NON_ONLINE = LOBBY + 0x440; // lw $a0, 0x484($s1); andi 0x8000; beql -> TRI; andi 0x1000
const CHECK = NON_ONLINE + 0x10;
const DO_WARP = CHECK + 12 * 4;
const TRI = DO_WARP + 6 * 4;
const TRI_TOAST = TRI + 8 * 4;
const SWITCH = TRI_TOAST + 8 * 4;
const TABLE = LOBBY + 0x800;
const OUT = LOBBY + 0x900;

const IS_ACCEPTED = 0x09a7bfa8;
const SHOW_TOAST = 0x09a7b100;
const START_WARP = 0x09a7b7f0;

const TOWN = 0x09b30000;
const POINT = 0x09d634d8;
const DEST = 0x09b03f78;
const STACK = 0x09fff000;

const VILLAGE_STAGE = 0x8b;
const KITCHEN_STAGE = 0x0d;
const FARM_STAGE = 0x2e;

const branch = (from: number, to: number) =>
  (0x10000000 | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;
const beql = (from: number, rs: number, rt: number, to: number) =>
  ((0x14 << 26) | (rs << 21) | (rt << 16) | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;
const bnel = (from: number, rs: number, rt: number, to: number) =>
  ((0x15 << 26) | (rs << 21) | (rt << 16) | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;

/** A synthetic `lobby_task` matching EU's type-1 door handler and interaction switch. */
function lobbyTask(): Buffer {
  const buf = Buffer.alloc(0xa00);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));

  words(DOOR, [
    0x92430002, // lbu $v1, 2($s2)
    0x30630001, // andi $v1, $v1, 1
    beql(DOOR + 8, 3, 0, NON_ONLINE + 4), // beql $v1, $zero, NON_ONLINE+4
    0x8e240484, // lw $a0, 0x484($s1)
    branch(DOOR + 16, OUT),
    0,
  ]);
  words(NON_ONLINE, [
    0x8e240484, // lw $a0, 0x484($s1)
    0x30838000, // andi $v1, $a0, 0x8000
    beql(NON_ONLINE + 8, 3, 0, TRI),
    0x30831000, // andi $v1, $a0, 0x1000
    // CHECK (12 words)
    jalTo(IS_ACCEPTED),
    0x02002021, // move $a0, $s0
    0x304300ff, // andi $v1, $v0, 0xff
    0x24020001, // addiu $v0, $zero, 1
    bnel(CHECK + 4 * 4, 3, 2, DO_WARP),
    0x8e220554, // lw $v0, 0x554($s1)
    0x02002021, // move $a0, $s0
    jalTo(SHOW_TOAST),
    0x00002821, // move $a1, $zero
    branch(CHECK + 9 * 4, OUT),
    0,
    0x8e220554, // lw $v0, 0x554($s1)
    // DO_WARP
    0x02002021, // move $a0, $s0
    0x94450016, // lhu $a1, 0x16($v0)
    jalTo(START_WARP),
    0x00003021, // move $a2, $zero
    branch(DO_WARP + 4 * 4, SWITCH),
    0,
  ]);
  words(TRI, [
    0x10600000 | (((OUT - (TRI + 4)) >> 2) & 0xffff), // beq $v1, $zero, OUT
    0,
    jalTo(IS_ACCEPTED),
    0x02002021,
    0,
    0,
    0,
    0x02002021, // move $a0, $s0
  ]);
  words(TRI_TOAST, [
    jalTo(SHOW_TOAST),
    0x00002821, // move $a1, $zero
    branch(TRI_TOAST + 8, OUT),
    0,
  ]);
  words(SWITCH, [
    0x8e320554,
    0x96430002,
    0x2c610016,
    0x10200000 | ((OUT - (SWITCH + 0x10)) >> 2),
    0,
    0x3c040000 | hi16(TABLE),
    0x00031880,
    0x24840000 | (TABLE & 0xffff),
    0x00641821,
    0x8c630000,
    0x00600008,
    0,
  ]);
  for (let k = 0; k < 0x16; k++) words(TABLE + k * 4, [OUT]);
  words(OUT, [0x8fbf0000, 0x03e00008, 0]);
  return buf;
}

function patched(file: Buffer) {
  const out = Buffer.from(file);
  const edits = { overlay: () => out } as unknown as Edits;
  return { out, problem: patchHouseQuest({ index: 0, ovl: parseOvl(file) }, edits) };
}

/** Presses □ at a non-online door from `curStage` to `destStage` with `accepted` quest state. */
function pressDoor(
  file: Buffer,
  curStage: number,
  destStage: number,
  accepted: boolean,
  param = 2,
) {
  const cpu = new Cpu();
  cpu.write(LOBBY, file);
  let warped: { town: number; param: number; online: number } | null = null;
  let toasted: { town: number; msg: number } | null = null;
  cpu.native.set(IS_ACCEPTED, (c) => {
    assert.equal(c.reg[4]! >>> 0, TOWN);
    return accepted ? 1 : 0;
  });
  cpu.native.set(START_WARP, (c) => {
    warped = { town: c.reg[4]! >>> 0, param: c.reg[5]!, online: c.reg[6]! };
    return 0;
  });
  cpu.native.set(SHOW_TOAST, (c) => {
    toasted = { town: c.reg[4]! >>> 0, msg: c.reg[5]! };
    return 0;
  });
  cpu.setU32(HUNTER + 0x554, POINT);
  cpu.setU32(HUNTER + 0x484, 0x8000); // □
  cpu.setU16(HUNTER + HUNTER_STAGE, curStage);
  cpu.setU16(POINT + 2, 1);
  cpu.setU16(POINT + 0x16, param);
  cpu.setU16(DEST + 0, destStage);
  cpu.setU8(DEST + 2, 0); // non-online door
  cpu.reg[16] = TOWN;
  cpu.reg[17] = HUNTER;
  cpu.reg[18] = DEST;
  cpu.reg[29] = STACK;
  cpu.setU32(STACK, 0x0bad0000);
  cpu.call(DOOR);
  return { warped, toasted };
}

test("house on a quest: Village <-> House <-> Kitchen warp while contracted, other doors still block", () => {
  const file = lobbyTask();
  // Vanilla: Village -> House is blocked with toast 0 when contracted.
  assert.deepEqual(pressDoor(file, VILLAGE_STAGE, HOUSE_STAGE, true, 2), {
    warped: null,
    toasted: { town: TOWN, msg: 0 },
  });

  const { out, problem } = patched(file);
  assert.equal(problem, null);

  // Village -> House allowed while contracted.
  assert.deepEqual(pressDoor(out, VILLAGE_STAGE, HOUSE_STAGE, true, 2), {
    warped: { town: TOWN, param: 2, online: 0 },
    toasted: null,
  });
  // House -> Village allowed while contracted.
  assert.deepEqual(pressDoor(out, HOUSE_STAGE, VILLAGE_STAGE, true, 3), {
    warped: { town: TOWN, param: 3, online: 0 },
    toasted: null,
  });
  // House -> Kitchen and Kitchen -> House allowed while contracted.
  assert.deepEqual(pressDoor(out, HOUSE_STAGE, KITCHEN_STAGE, true, 6), {
    warped: { town: TOWN, param: 6, online: 0 },
    toasted: null,
  });
  assert.deepEqual(pressDoor(out, KITCHEN_STAGE, HOUSE_STAGE, true, 7), {
    warped: { town: TOWN, param: 7, online: 0 },
    toasted: null,
  });

  // Village -> Farm still blocked when contracted, allowed when not.
  assert.deepEqual(pressDoor(out, VILLAGE_STAGE, FARM_STAGE, true, 8), {
    warped: null,
    toasted: { town: TOWN, msg: 0 },
  });
  assert.deepEqual(pressDoor(out, VILLAGE_STAGE, FARM_STAGE, false, 8), {
    warped: { town: TOWN, param: 8, online: 0 },
    toasted: null,
  });

  // Gathering Hall -> Village still blocked when contracted, allowed when not.
  assert.deepEqual(pressDoor(out, HALL_STAGE, VILLAGE_STAGE, true, 5), {
    warped: null,
    toasted: { town: TOWN, msg: 0 },
  });
  assert.deepEqual(pressDoor(out, HALL_STAGE, VILLAGE_STAGE, false, 5), {
    warped: { town: TOWN, param: 5, online: 0 },
    toasted: null,
  });

  // Only the 12 words of CHECK changed.
  for (let at = 0; at < file.length; at += 4) {
    if (at >= CHECK - LOBBY && at < CHECK - LOBBY + 12 * 4) continue;
    assert.equal(out.readUInt32LE(at), file.readUInt32LE(at), `0x${(LOBBY + at).toString(16)}`);
  }
});

test("house on a quest: a game whose door check differs is left alone", () => {
  const file = lobbyTask();
  file.writeUInt32LE(0, CHECK - LOBBY + 2 * 4);
  const found = findHouseQuest({ index: 0, ovl: parseOvl(file) });
  assert.equal(found, "this game's door quest check doesn't match");
  const { out, problem } = patched(file);
  assert.equal(problem, found);
  assert.ok(out.equals(file));
  assert.match(houseQuestReport(problem).summary ?? "", /not applied/);
});
