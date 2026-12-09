import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { FIRST_CALL_SITE, assembleHooks } from "../src/patches/game-hooks.js";
import {
  findHallBoxInit,
  HALL_STAGE,
  hallEquipmentObjects,
  HUNTER_STAGE,
} from "../src/patches/hall-equipment.js";
import { hi16, jalTo, jTo } from "../src/patches/mips.js";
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
const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
/** EU's (src/patches/harvest.ts's prompt hunter on the EU disc). */
const EXTERNS = {
  rf_hall_box_site: FIRST_CALL_SITE,
  rf_hall_box_hunter: 0x088dcebc,
  rf_hall_box_players: 0x09a4f0c4,
};
const PLAYERS = 0x09a20000;
/** FUComplete's two checks, put where its code goes. */
const FUC_CHECK = 0x09e00000;
const FUC_ROTATION = 0x09e00100;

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

/**
 * FUComplete's "Full chest guildhall (offline)" as its loader writes it over
 * the type 7 case when `lobby_task` loads (FUComplete/Patch, modloader/fileops.asm
 * and mods/guildhall.asm), offline: in the hall `farm` 0 and the house's state.
 */
function fucChests(cpu: Cpu) {
  const word = (at: number, w: number) => cpu.setU32(at, w >>> 0);
  word(OTHER + 4, cpu.u32(OTHER));
  word(OTHER, jTo(FUC_CHECK));
  word(OTHER + 0xc, 0);
  word(OTHER + 0x10, jTo(FUC_ROTATION));
  word(OTHER + 0x14, 0);
  // addiu $a0, $a0, 0x7ff8; li $a1, 0x55; lb $a2, 0x29a($s1); bne $a1, $a2, +2; li $a1, 1;
  // li $a1, 0; j init's call; nop.
  [
    0x24847ff8,
    0x24050055,
    0x8226029a,
    0x14a60002,
    0x24050001,
    0x24050000,
    jTo(OTHER + 8),
    0,
  ].forEach((w, k) => word(FUC_CHECK + k * 4, w));
  // li $a0, 0x55; lb $a1, 0x29a($s1); bne $a0, $a1, +2; li $v1, 0x19; li $v1, 0x17;
  // sw $v1, 0($s0); j the case's sixth word; nop.
  [
    0x24040055,
    0x8225029a,
    0x14850002,
    0x24030019,
    0x24030017,
    0xae030000,
    jTo(OTHER + 0x18),
    0,
  ].forEach((w, k) => word(FUC_ROTATION + k * 4, w));
}

/**
 * The lobby with the blob's hook on the type 7 case's `init` (and, with
 * `house`, the house case's under another site), as the loader puts it in.
 */
function town({ house = false, hunter = HUNTER as number | 0 } = {}) {
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...hallEquipmentObjects()],
    BLOB,
    EXTERNS,
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const calls = [{ call: OTHER + 8, target: INIT }];
  if (house) calls.push({ call: HOUSE + 8, target: INIT });
  const hooks = assembleHooks(HOOKS, BLOB, [], undefined, undefined, [], calls);
  cpu.load(HOOKS, hooks.code);
  const file = lobbyTask();
  cpu.write(LOBBY, file);
  hooks.calls.forEach((stub, k) => cpu.setU32(calls[k]!.call, jalTo(stub)));
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.setU32(EXTERNS.rf_hall_box_players, PLAYERS);
  cpu.setU8(SAVE + 0x28, 1);
  cpu.native.set(EXTERNS.rf_hall_box_hunter, () => {
    assert.deepEqual([reg(4), reg(5)], [PLAYERS, 1]);
    return hunter;
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  /** Opens a point of `type` with the hunter on `stage`: init's `farm`, then the town's state and its byte. */
  const open = (type: number, stage: number) => {
    let farm = -1;
    cpu.native.set(INIT, (c) => {
      assert.equal(c.reg[4]! >>> 0, TOWN + 0xa888);
      farm = c.reg[5]!;
      return 0;
    });
    cpu.setU32(TOWN, 0);
    cpu.setU8(TOWN + 8, 0);
    cpu.setU32(HUNTER + 0x554, POINT);
    cpu.setU16(POINT + 2, type);
    cpu.setU16(HUNTER + HUNTER_STAGE, stage);
    cpu.reg[16] = TOWN;
    cpu.reg[17] = HUNTER;
    cpu.reg[29] = STACK;
    cpu.setU32(STACK, 0x0bad0000); // Cpu.call's return address
    cpu.call(SWITCH);
    return { farm, state: cpu.u32(TOWN), started: cpu.u8(TOWN + 8) };
  };
  return { cpu, file, open, blob };
}

test("hall equipment: the Gathering Hall's box opens as the house's, the farm's as before", () => {
  const { open } = town();
  assert.deepEqual(open(7, HALL_STAGE), { farm: 0, state: 0x19, started: 1 });
  assert.deepEqual(open(7, FARM_STAGE), { farm: 1, state: 0x19, started: 1 });
  // The house's box is as it was.
  assert.deepEqual(open(6, 0), { farm: 0, state: 0x17, started: 1 });
});

test("hall equipment: with FUComplete's chest jumps over the case, every box still opens", () => {
  const { cpu, open } = town();
  fucChests(cpu);
  // init is made either way: it's FUComplete's jumps' way back.
  assert.deepEqual(open(7, HALL_STAGE), { farm: 0, state: 0x17, started: 1 });
  assert.deepEqual(open(7, FARM_STAGE), { farm: 1, state: 0x19, started: 1 });
  assert.deepEqual(open(6, 0), { farm: 0, state: 0x17, started: 1 });
});

test("hall equipment: another call of init, or no hunter, is the game's", () => {
  // The house case's call, hooked under another site, keeps the game's `farm` (made 1 here so
  // the blob's 0 would show), while the type 7 case's call is still the blob's.
  const { cpu, open } = town({ house: true });
  cpu.setU32(HOUSE + 12, 0x24050001);
  assert.deepEqual(open(6, HALL_STAGE), { farm: 1, state: 0x17, started: 1 });
  assert.deepEqual(open(7, HALL_STAGE), { farm: 0, state: 0x19, started: 1 });
  // hunter() finds none: the game's call.
  assert.deepEqual(town({ hunter: 0 }).open(7, HALL_STAGE), { farm: 1, state: 0x19, started: 1 });
});

test("hall equipment: a call an earlier callback handled is left to it", () => {
  const { cpu, open, blob } = town();
  // A callback that handles every call, registered after rf_init's, then moved before it.
  const EARLIER = 0x09e10000;
  cpu.native.set(EARLIER, (c) => {
    const menu = c.reg[4]! >>> 0;
    c.setU32(menu + 32, 1); // handled
    c.setU32(menu + 36, 0); // result
    return 0;
  });
  cpu.call(blob.symbols.get("rf_on")!, [8, EARLIER]);
  let at = BLOB;
  while (cpu.u32(at) !== EARLIER) at += 4;
  cpu.setU32(at, cpu.u32(at - 4));
  cpu.setU32(at - 4, EARLIER);
  // init isn't made, by the blob or the game: the earlier callback took the call.
  assert.deepEqual(open(7, HALL_STAGE), { farm: -1, state: 0x19, started: 1 });
});

test("hall equipment: finds the type 7 case's init call, or says why not", () => {
  const file = lobbyTask();
  const found = findHallBoxInit({ index: 0, ovl: parseOvl(file) });
  assert.ok(typeof found !== "string");
  assert.deepEqual([found.call, found.target, found.site], [OTHER + 8, INIT, "rf_hall_box_site"]);
  // The house's case with another state.
  file.writeUInt32LE(0x24030018, HOUSE - LOBBY + 4 * 4);
  assert.equal(
    findHallBoxInit({ index: 0, ovl: parseOvl(file) }),
    "this game's Item Box opening doesn't match",
  );
});
