import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import type { Edits } from "../src/edits.js";
import {
  findHallEquipment,
  HALL_STAGE,
  hallEquipmentReport,
  HUNTER_STAGE,
  patchHallEquipment,
} from "../src/patches/hall-equipment.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import { Cpu } from "./mips-cpu.js";

const LOBBY = 0x09a5f200;
const SWITCH = LOBBY + 0x400;
const TABLE = LOBBY + 0x800;
const HOUSE = LOBBY + 0x900;
const OTHER = LOBBY + 0x940;
const OUT = LOBBY + 0xa00;
const INIT = 0x09adc998;
const HUNTER = 0x090b3440;
const POINT = 0x09d634d8;
const TOWN = 0x09b30000;
const FARM_STAGE = 0x2e;
const STACK = 0x09fff000;

const branch = (from: number, to: number) =>
  (0x10000000 | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;

/** A box case as the game has it (EU's words): init(town + 0xA888, farm), then the town's state. */
const boxCase = (at: number, farm: number, state: number) => [
  0x26042890,
  0x24847ff8,
  jalTo(INIT),
  farm ? 0x24050001 : 0x00002821,
  0x24030000 | state,
  0xae030000,
  0x24030001,
  branch(at + 7 * 4, OUT),
  0xa2030008,
];

/** A synthetic `lobby_task` with the interaction switch and its two Item Box cases. */
function lobbyTask(): Buffer {
  const buf = Buffer.alloc(0xc00);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));
  // lw $s2, 0x554($s1); lhu $v1, 2($s2); sltiu $at, $v1, 0x16; beqz $at, out; nop;
  // lui $a0, hi; sll $v1, $v1, 2; addiu $a0, $a0, lo; addu $v1, $v1, $a0; lw $v1, 0($v1); jr $v1; nop.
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
  words(TABLE + 6 * 4, [HOUSE]);
  words(TABLE + 7 * 4, [OTHER]);
  words(HOUSE, boxCase(HOUSE, 0, 0x17));
  words(OTHER, boxCase(OTHER, 1, 0x19));
  // The function's way out: `lw $ra, 0($sp); jr $ra` (init's jal took $ra).
  words(OUT, [0x8fbf0000, 0x03e00008, 0]);
  return buf;
}

function patched(file: Buffer): { out: Buffer; problem: string | null } {
  const out = Buffer.from(file);
  const edits = { overlay: () => out } as unknown as Edits;
  return { out, problem: patchHallEquipment({ index: 0, ovl: parseOvl(file) }, edits) };
}

/** Opens a point of `type` with the hunter on `stage`: init's `farm`, then the town's state and its byte. */
function open(file: Buffer, type: number, stage: number) {
  const cpu = new Cpu();
  cpu.write(LOBBY, file);
  let farm = -1;
  cpu.native.set(INIT, (c) => {
    assert.equal(c.reg[4]! >>> 0, TOWN + 0xa888);
    farm = c.reg[5]!;
    return 0;
  });
  cpu.setU32(HUNTER + 0x554, POINT);
  cpu.setU16(POINT + 2, type);
  cpu.setU16(HUNTER + HUNTER_STAGE, stage);
  cpu.reg[16] = TOWN;
  cpu.reg[17] = HUNTER;
  cpu.reg[29] = STACK;
  cpu.setU32(STACK, 0x0bad0000); // Cpu.call's return address
  cpu.call(SWITCH);
  return { farm, state: cpu.u32(TOWN), started: cpu.u8(TOWN + 8) };
}

test("hall equipment: the Gathering Hall's box opens as the house's, the farm's as before", () => {
  const file = lobbyTask();
  // The game: every type 7 box is the farm's.
  assert.deepEqual(open(file, 7, HALL_STAGE), { farm: 1, state: 0x19, started: 1 });

  const { out, problem } = patched(file);
  assert.equal(problem, null);
  assert.deepEqual(open(out, 7, HALL_STAGE), { farm: 0, state: 0x19, started: 1 });
  assert.deepEqual(open(out, 7, FARM_STAGE), { farm: 1, state: 0x19, started: 1 });
  // The house's box is as it was.
  assert.deepEqual(open(out, 6, 0), { farm: 0, state: 0x17, started: 1 });
  // Only the type 7 case's words change.
  for (let at = 0; at < file.length; at += 4) {
    if (at >= OTHER - LOBBY && at < OTHER - LOBBY + 8 * 4) continue;
    assert.equal(out.readUInt32LE(at), file.readUInt32LE(at), `0x${(LOBBY + at).toString(16)}`);
  }
});

test("hall equipment: a game whose box cases differ is left alone", () => {
  const file = lobbyTask();
  // The house's case with another state.
  file.writeUInt32LE(0x24030018, HOUSE - LOBBY + 4 * 4);
  const found = findHallEquipment({ index: 0, ovl: parseOvl(file) });
  assert.equal(found, "this game's Item Box opening doesn't match");
  const { out, problem } = patched(file);
  assert.equal(problem, found);
  assert.ok(out.equals(file));
  assert.match(hallEquipmentReport(problem).summary ?? "", /not applied/);
});
