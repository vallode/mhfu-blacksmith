/**
 * Change Equipment in the Gathering Hall (`hall.equipment`): the hall's Item
 * Box opens as the house's does, with Change Equipment, so the hunter can
 * change weapon and armor without going home.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - Opening an interaction point switches on its type (`+2` of the point at
 *   the hunter's `+0x554`): `lw $s2, 0x554($s1); lhu $v1, 2($s2); sltiu $at,
 *   $v1, 0x16` (EU 0x09AAD950), then a jump table. Type 6 is the house's Item
 *   Box, type 7 one without Change Equipment: the farm's and the Gathering
 *   Hall's.
 * - Both cases are `init(menu, farm)` (EU 0x09ADC998) on the town's menu
 *   object (`$s0 + 0xA888`), then the town's state: 0x17 for the house's
 *   box, 0x19 for the other. Each state waits a frame (0x18, 0x1A) and then
 *   runs the same menu task, so the two only differ by `farm`.
 * - `init` keeps `farm` at the menu's `+0x34`. It makes confirm on Change
 *   Equipment (row 3) a refused sound, has the list take the farm's row
 *   names, and leaves out what the house adds around the hunter: the camera
 *   and screen effect on opening and closing (the EBOOT's object at
 *   `*0x089CBBE4`), the side window beside the list and START hiding the
 *   menu. Change Equipment's own run and draw don't read it.
 * - The hunter's stage is its u16 `+0x29A` (`harvest.ts`): 0x55 the Gathering
 *   Hall, 0x2E Pokke Farm.
 *
 * The patch rewrites the type 7 case so that `farm` is the hunter's stage
 * isn't the hall's: `lhu $a1, 0x29a($s1); addiu $a0, $s0, 0x2890; addiu $a1,
 * $a1, -0x55; sltu $a1, $zero, $a1; jal init; addiu $a0, $a0, 0x7ff8`, then
 * branches into the type 6 case's tail with the state 0x19 in the delay slot.
 * The farm's box stays as it was. The hall is offline on every Whetstone disc
 * (`no-online.ts`), so the hunter changes there alone.
 */
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import { hiLo } from "./mips.js";

/** The hunter's point: `lw $x, 0x554($hunter)`, then `lhu $y, 2($x)` and `sltiu $at, $y, n`. */
const POINT = 0x554;
/** The house's Item Box and the other one, by point type. */
const HOUSE_BOX = 6;
const OTHER_BOX = 7;
/** The hunter's stage, and the Gathering Hall's. */
export const HUNTER_STAGE = 0x29a;
export const HALL_STAGE = 0x55;
/** The town's states for each box. */
const HOUSE_STATE = 0x17;
const OTHER_STATE = 0x19;

const op = (w: number) => w >>> 26;
const rs = (w: number) => (w >>> 21) & 31;
const rt = (w: number) => (w >>> 16) & 31;
const imm = (w: number) => w & 0xffff;

/** A box case: `addiu $a0, $s, 0x2890; addiu $a0, $a0, 0x7ff8; jal init; li $a1, farm; li $v1, state; sw $v1, 0($s); li $v1, 1; b out; sb $v1, 8($s)`. */
function caseWords(at: (vaddr: number) => number, pc: number, farm: number, state: number) {
  const w = Array.from({ length: 9 }, (_, k) => at(pc + k * 4));
  const object = rs(w[0]!);
  const ok =
    op(w[0]!) === 0x09 &&
    rt(w[0]!) === 4 &&
    imm(w[0]!) === 0x2890 &&
    w[1] === 0x24847ff8 &&
    op(w[2]!) === 3 &&
    w[3] === (farm ? 0x24050001 : 0x00002821) &&
    w[4] === (0x24030000 | state) &&
    w[5] === (0xac030000 | (object << 21)) >>> 0 &&
    w[6] === 0x24030001 &&
    w[7]! >>> 16 === 0x1000 &&
    w[8] === (0xa0030008 | (object << 21)) >>> 0;
  return ok ? { words: w, object, init: w[2]! } : null;
}

export interface HallEquipment {
  /** The type 7 case, and the words it gets. */
  at: number;
  words: number[];
}

/** The type 7 Item Box case in `lobby_task` and its new words, or why not. */
export function findHallEquipment(lobbyTask: LoadedOverlay): HallEquipment | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const inOverlay = (vaddr: number) => vaddr >= base && vaddr + 4 <= base + code.length;
  const at = (vaddr: number) => (inOverlay(vaddr) ? code.readUInt32LE(vaddr - base) : 0);
  const mismatch = "this game's Item Box opening doesn't match";

  const switches: { hunter: number; table: number }[] = [];
  for (let pc = base; pc + 0x24 <= base + code.length; pc += 4) {
    const point = at(pc);
    const type = at(pc + 4);
    const bound = at(pc + 8);
    if (op(point) !== 0x23 || imm(point) !== POINT) continue;
    if (op(type) !== 0x25 || imm(type) !== 2 || rs(type) !== rt(point)) continue;
    if (op(bound) !== 0x0b || rs(bound) !== rt(type) || imm(bound) <= OTHER_BOX) continue;
    // beqz $at, out; nop; lui $r, hi; sll; addiu $r, $r, lo; addu; lw; jr.
    const lui = at(pc + 0x14);
    const lo = at(pc + 0x1c);
    if (op(lui) !== 0x0f || op(lo) !== 0x09 || rs(lo) !== rt(lui)) continue;
    switches.push({ hunter: rs(point), table: hiLo(lui, lo) });
  }
  if (switches.length !== 1) return mismatch;
  const { hunter, table } = switches[0]!;
  const house = caseWords(at, at(table + HOUSE_BOX * 4), 0, HOUSE_STATE);
  const otherAt = at(table + OTHER_BOX * 4);
  const other = caseWords(at, otherAt, 1, OTHER_STATE);
  if (!house || !other || house.object !== other.object || house.init !== other.init) {
    return mismatch;
  }
  const houseAt = at(table + HOUSE_BOX * 4);
  const tail = houseAt + 5 * 4; // sw $v1, 0($s): the state, then the house case's way out
  const branch = otherAt + 6 * 4;
  const offset = (tail - (branch + 4)) >> 2;
  return {
    at: otherAt,
    words: [
      (0x94050000 | (hunter << 21) | HUNTER_STAGE) >>> 0, // lhu $a1, 0x29a($hunter)
      other.words[0]!, // addiu $a0, $s, 0x2890
      (0x24a50000 | (-HALL_STAGE & 0xffff)) >>> 0, // addiu $a1, $a1, -0x55
      0x0005282b, // sltu $a1, $zero, $a1: 0 in the hall
      other.init, // jal init
      other.words[1]!, // addiu $a0, $a0, 0x7ff8
      (0x10000000 | (offset & 0xffff)) >>> 0, // b tail
      other.words[4]!, // li $v1, 0x19
    ],
  };
}

/** Opens the Gathering Hall's Item Box as the house's; null if it did, else why not. */
export function patchHallEquipment(lobbyTask: LoadedOverlay, edits: Edits): string | null {
  const found = findHallEquipment(lobbyTask);
  if (typeof found === "string") return found;
  const file = edits.overlay(lobbyTask);
  const base = lobbyTask.ovl.loadBase;
  found.words.forEach((w, k) => file.writeUInt32LE(w, found.at - base + k * 4));
  return null;
}

export function hallEquipmentReport(problem: string | null): Report {
  if (problem) {
    return {
      title: "Hall equipment",
      notes: [`The Gathering Hall's Item Box is as the game has it on this image: ${problem}.`],
      lines: [],
      summary: `Hall equipment: not applied (${problem})`,
    };
  }
  return {
    title: "Hall equipment",
    notes: [
      "The Gathering Hall's Item Box opens as the house's, with Change Equipment: weapon and armor can be changed in the hall.",
    ],
    lines: [],
    summary: "Hall equipment: Change Equipment at the Gathering Hall's Item Box",
  };
}
