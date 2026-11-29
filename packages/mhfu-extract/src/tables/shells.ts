/**
 * The Gunlance's shells and Wyvern's Fire (found on the EU disc, static
 * read, not checked in game).
 *
 * How the game uses them (EU `game_task`):
 *
 * - Fire (○, the Gunlance's action at 0x09BB3138) and Wyvern's Fire (its
 *   action 3, 0x09BB3938, after 50 frames of charging) spawn a shell object
 *   through `0x09B65EA0(attacks, hunter, kind)`: kind 1–3 for a shot, by the
 *   weapon's shelling type (`NoteGLType % 3`, + 1), and 4 for Wyvern's Fire.
 * - On its first frame (0x09B9C178) the object copies attack row `kind`
 *   from its own table through the row copier (`SHELL_ROWS_CALL`), then
 *   overwrites the row's power and element: a shot's power and fire are the
 *   byte pair at `NoteGLType` in `SHELL_POWER_CODE`'s table, Wyvern's Fire's
 *   the pair at `NoteGLType / 3` (its level) in `WYVERN_FIRE_POWER_CODE`'s.
 *   Gunnery Master (skill 184) raises the power by × 1.1, Gunnery King (185)
 *   by × 1.2, not the fire. A shot fired in red or orange sharpness (hunter
 *   `+0x5F2` below 2) then takes × 0.75 on both, truncated; Wyvern's Fire
 *   doesn't.
 * - The object's attack has neither the melee nor the shot flag, so the hit
 *   code deals its power as it is (no attack, raw hitzone or sharpness
 *   multiplier) plus trunc(fire × the part's fire hitzone / 100).
 * - Row byte 18's low nibble is how many more times the attack can hit (it
 *   re-arms after the high nibble's frames, 0x09C44E70): 0 for the shots,
 *   3 for Wyvern's Fire, which so hits 4 times.
 */
import type { OvlFile } from "../container/ovl.js";
import { findCode, MOTION_ROW_SIZE, MotionTableError } from "./motion-values.js";

type Code = readonly { word: number; mask: number }[];

const ANY_HI = 0xffff0000;
const ALL = 0xffffffff;
const JAL = 0xfc000000;

/**
 * `lbu v1,0x5f5(s0); lui v0,HI; addiu v0,v0,LO; sll v1,v1,1; addu v0,v0,v1;
 * lbu v0,0(v0); move a0,s0; li a1,184; jal <hasSkill>; sb v0,0x1e(s1)`: a
 * shot's power read from its table by `NoteGLType`, then the Gunnery Master
 * check. Words 1 and 2 give the table; each entry is (power, fire).
 */
export const SHELL_POWER_CODE: Code = [
  { word: 0x920305f5, mask: ALL },
  { word: 0x3c020000, mask: ANY_HI },
  { word: 0x24420000, mask: ANY_HI },
  { word: 0x00031840, mask: ALL },
  { word: 0x00431021, mask: ALL },
  { word: 0x90420000, mask: ALL },
  { word: 0x02002021, mask: ALL },
  { word: 0x240500b8, mask: ALL },
  { word: 0x0c000000, mask: JAL },
  { word: 0xa222001e, mask: ALL },
];

/**
 * `lui v0,0x5555; ori v0,v0,0x5556; mult v0,v1; srl a2,v1,31; move a0,s0;
 * li a1,184; mfhi v1; lui v0,HI; addu v1,v1,a2; addiu v0,v0,LO; sll v1,v1,1;
 * addu v0,v0,v1; lbu v0,0(v0); jal <hasSkill>; sb v0,0x1e(s1)`: Wyvern's
 * Fire's power read by `NoteGLType / 3`. Words 7 and 9 give the table.
 */
export const WYVERN_FIRE_POWER_CODE: Code = [
  { word: 0x3c025555, mask: ALL },
  { word: 0x34425556, mask: ALL },
  { word: 0x00430018, mask: ALL },
  { word: 0x000337c2, mask: ALL },
  { word: 0x02002021, mask: ALL },
  { word: 0x240500b8, mask: ALL },
  { word: 0x00001810, mask: ALL },
  { word: 0x3c020000, mask: ANY_HI },
  { word: 0x00661821, mask: ALL },
  { word: 0x24420000, mask: ANY_HI },
  { word: 0x00031840, mask: ALL },
  { word: 0x00431021, mask: ALL },
  { word: 0x90420000, mask: ALL },
  { word: 0x0c000000, mask: JAL },
  { word: 0xa222001e, mask: ALL },
];

/**
 * `lui a3,HI; lbu a2,0xd(s1); move a0,s1; move a1,s0; jal <copier>;
 * addiu a3,a3,LO`: the shell object handing the row copier its kind and its
 * rows' pointer. Words 0 and 5 give the pointer.
 */
export const SHELL_ROWS_CALL: Code = [
  { word: 0x3c070000, mask: ANY_HI },
  { word: 0x9226000d, mask: ALL },
  { word: 0x02202021, mask: ALL },
  { word: 0x02002821, mask: ALL },
  { word: 0x0c000000, mask: JAL },
  { word: 0x24e70000, mask: ANY_HI },
];

/** Shelling types × levels: `NoteGLType` runs 0–14. */
export const SHELL_ENTRIES = 15;
export const SHELL_LEVELS = 5;
/** The shell object's rows: 0 empty, 1–3 the shots by type, 4 Wyvern's Fire. */
const WYVERN_FIRE_KIND = 4;
/** Row byte holding the extra hits (low nibble) and the frames before each (high). */
const REHITS = 18;

/** A shell's power, dealt as it is, and its fire. */
export interface ShellPower {
  power: number;
  fire: number;
}

export interface ShellTables {
  /** By `NoteGLType`: type `n % 3` (Normal, Spread, Long), level `n / 3 + 1`. */
  shots: ShellPower[];
  /** By level − 1. */
  wyvernFire: ShellPower[];
  /** How many times each shot type hits, by type. */
  shotHits: number[];
  wyvernFireHits: number;
}

function address(ovl: OvlFile, at: number, hiWord: number, loWord: number) {
  const hi = ovl.reader.u32(at + hiWord * 4) & 0xffff;
  const lo = (ovl.reader.u32(at + loWord * 4) << 16) >> 16;
  return ((hi << 16) + lo) >>> 0;
}

function readPairs(ovl: OvlFile, table: number, count: number, what: string): ShellPower[] {
  if (!ovl.isOwnVaddr(table) || !ovl.isOwnVaddr(table + count * 2 - 1))
    throw new MotionTableError(`${what} at 0x${table.toString(16)} are outside the overlay`);
  const at = ovl.vaddrToOffset(table);
  const pairs = Array.from({ length: count }, (_, i) => ({
    power: ovl.reader.u8(at + i * 2),
    fire: ovl.reader.u8(at + i * 2 + 1),
  }));
  if (pairs.some((p) => p.power === 0)) throw new MotionTableError(`${what} have an empty entry`);
  return pairs;
}

export function readShells(ovl: OvlFile): ShellTables {
  const shotCode = findCode(ovl, SHELL_POWER_CODE, "gunlance shell power read");
  const shots = readPairs(ovl, address(ovl, shotCode, 1, 2), SHELL_ENTRIES, "gunlance shells");
  const fireCode = findCode(ovl, WYVERN_FIRE_POWER_CODE, "Wyvern's Fire power read");
  const wyvernFire = readPairs(
    ovl,
    address(ovl, fireCode, 7, 9),
    SHELL_LEVELS,
    "Wyvern's Fire's powers",
  );

  const call = findCode(ovl, SHELL_ROWS_CALL, "gunlance shell row copy");
  const pointer = address(ovl, call, 0, 5);
  if (!ovl.isOwnVaddr(pointer))
    throw new MotionTableError(
      `gunlance shell rows' pointer 0x${pointer.toString(16)} is outside the overlay`,
    );
  const rows = ovl.reader.u32(ovl.vaddrToOffset(pointer));
  if (pointer - rows !== (WYVERN_FIRE_KIND + 1) * MOTION_ROW_SIZE || !ovl.isOwnVaddr(rows))
    throw new MotionTableError(
      `gunlance shell rows at 0x${rows.toString(16)} don't end at their pointer`,
    );
  const hitsOf = (kind: number) =>
    (ovl.reader.u8(ovl.vaddrToOffset(rows) + kind * MOTION_ROW_SIZE + REHITS) & 0x0f) + 1;
  return {
    shots,
    wyvernFire,
    shotHits: [1, 2, 3].map(hitsOf),
    wyvernFireHits: hitsOf(WYVERN_FIRE_KIND),
  };
}
