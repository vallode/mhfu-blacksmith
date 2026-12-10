/**
 * Quick equipment change (`box.quickEquip`): Change Equipment puts a piece on
 * without asking, and the hunter's model is rebuilt in a few frames, not
 * twenty. The blob code is `blob/quick-equip.c`, on two calls of hook 8;
 * this finds them per disc.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - Every change to the hunter's look in town (Change Equipment, Equipment
 *   Sets, Hair & Clothes) asks the rebuild queue (`*0x09B23690`, eight
 *   requests of 0x84 bytes) for a rebuild, request 3. The queue's frame (EU
 *   0x09A7C8xx) runs the first request's case: for 3, `step(queue)` (EU
 *   0x09A7D900, its call EU 0x09A7C96C), one step a frame of 24, the step at
 *   the queue's `+0x420`, from a jump table (`sltiu $at, $a1, 0x18`).
 * - Steps 0 to 11 are the six armor parts, two each: the first moves on two
 *   when the part's model is the one loaded, else asks for its file and moves
 *   on one; the second waits for the file. 12 and 13 are the weapon's. 14 to
 *   16 and 20 to 22 only move on (`addiu $v1, $a1, 1; b; sw $v1,
 *   0x420($s0)`), while the step's byte of a table (EU 0x09B04118: ff ff ff
 *   c0 80 40 00 00 40 80 c0 ff from 12) fades the hunter (its `+0x230`) out
 *   and in. 17 hides the hunter (`+4` bit 2), 18 takes its model apart and
 *   builds it again, 19 shows it, 23 ends the request. So a rebuild takes 20
 *   frames at the town's 30 a second even when only one part loads: about two
 *   thirds of a second, which Change Equipment waits out ("Equipping...") for
 *   every piece.
 * - Change Equipment's run (EU 0x09ADF650) runs its open row from a jump
 *   table of six; the first, the equipment grid, is `run(menu, buttons)` (EU
 *   0x09ADFB30, its call EU 0x09ADFA1C). Its step is the menu's `+0x3A`: 0 the
 *   grid, 1 a confirmation, 2 equipping. The confirm button on a piece the
 *   hunter can put on opens the confirmation (`+0x3A` 1) and falls into its
 *   code on the same frame, without the button. The confirmation's message is
 *   "Remove Equipment." when the cursor's piece (the box slot at `+0x50`) is
 *   0, which takes off what's worn; "Changing to this weapon will unequip
 *   your current armor. OK?" when `+0x35` is 2, a weapon of another kind;
 *   otherwise "Change Equipment." or "Equip.". There the confirm button
 *   equips the piece and asks for the rebuild, and step 2 waits for it.
 *
 * The blob runs the rebuild's steps one after another while they move on,
 * without the fade's, stopping at a wait, the end, or after step 17, so the
 * hidden hunter is out of a frame's drawing before step 18 takes the model
 * apart. A rebuild with one new part then takes about five frames, most of
 * them the file's. And where the grid has just opened the confirmation for
 * putting a piece on, it runs the grid again with the confirm button. While
 * the grid waits in step 2 (no buttons until the queue is idle, `+0x3B` 1 once
 * the stats are worked out again), the blob runs it as step 0 with only the
 * d-pad, L and R, so the cursor moves while the piece loads; favorites.c
 * steers its filtered list then too.
 */
import { QUICK_EQUIP_OBJECTS } from "../blob/quick-equip-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { hiLo, jumpTarget, maskImmediates, codeWordsOr0 } from "./mips.js";

/**
 * The queue's frame: `li $v1, 3; beql $a0, $v1, rebuild; move $a0, $s0; li
 * $v1, 1; beql $a0, $v1, other; move $a0, $s0; b out; nop; jal other; nop; b
 * out; nop; jal step; nop`.
 */
export const QUEUE_CASES = [
  0x24030003, 0x5083000a, 0x02002021, 0x24030001, 0x50830003, 0x02002021, 0x1000000f, 0x00000000,
  0x0c000000, 0x00000000, 0x1000000b, 0x00000000, 0x0c000000, 0x00000000,
] as const;
const STEP_CALL = 0x30;
/**
 * In the step: `lw $a1, 0x420($s0); sltiu $at, $a1, 0x18; beqz $at, out; move
 * $s4, $v0; lui $a0, hi; addiu $a0, $a0, lo; sll $v1, $a1, 2; addu $v1, $v1,
 * $a0; lw $v1, 0($v1); jr $v1; nop`, from its start.
 */
export const STEP_SWITCH = [
  0x8e050420, 0x2ca10018, 0x10200000, 0x0040a021, 0x3c040000, 0x24840000, 0x00051880, 0x00641821,
  0x8c630000, 0x00600008, 0x00000000,
] as const;
const STEP_SWITCH_AT = 0x48;
const STEPS = 24;
/** A step that only moves on: `addiu $v1, $a1, 1; b out; sw $v1, 0x420($s0)`. */
export const WAIT_STEP = [0x24a30001, 0x10000000, 0xae030420] as const;
/** The step that hides the hunter: `lw $v1, 4($s4); ori $v1, $v1, 4; sw $v1, 4($s4)`. */
export const HIDE_STEP = [0x8e830004, 0x34630004, 0xae830004] as const;
/** The waits the blob skips: the fade out and in, 14 to 16 and 20 to 22, on every disc. */
export const FADE_STEPS = [14, 15, 16, 20, 21, 22] as const;
export const HIDE = 17;

/**
 * Change Equipment's rows: `sltiu $at, $v0, 6; beqzl $at, out; andi $v0, $s3,
 * 0xffff; lui $v1, hi; sll $v0, $v0, 2; addiu $v1, $v1, lo; addu $v0, $v0,
 * $v1; lw $v0, 0($v0); jr $v0; nop`, then the first case, the grid's: `move
 * $a1, $s4; jal grid; move $a0, $s0; b; andi $s3, $v0, 0xffff`.
 */
export const ROW_SWITCH = [
  0x2c410006, 0x50200000, 0x3262ffff, 0x3c030000, 0x00021080, 0x24630000, 0x00431021, 0x8c420000,
  0x00400008, 0x00000000, 0x02802821, 0x0c000000, 0x02002021, 0x10000000, 0x3053ffff,
] as const;
const GRID_CASE = 0x28;
const GRID_CALL = 0x2c;
/**
 * In the grid's run, the confirm button on a piece: `andi $v0, $s1, 0xffff;
 * andi $v0, $v0, confirm; beqz $v0, out; nop; andi $v1, $s0, 0xff; li $v0, 1;
 * beq $v1, $v0, open; move $s1, $zero`, a refusal's sound, then the
 * confirmation's opening (`lbu $v1, 0x3a($s2)`... `sb $v1, 0x3a($s2)`), its
 * sound, and its code: `lw $v0, 0x50($s2)`, the piece.
 */
export const CONFIRM_OPEN = [
  0x3222ffff, 0x30420000, 0x10400000, 0x00000000, 0x320300ff, 0x24020001, 0x10620000, 0x00008821,
  0xafa00000, 0x3c020000, 0x8c440000, 0x00002821, 0x24060000, 0x00003821, 0x00004021, 0x00004821,
  0x00005021, 0x0c000000, 0x00005821, 0x10000000, 0x00000000, 0x9243003a, 0x3c020000, 0x00002821,
  0x24630001, 0xa243003a, 0xa240005d, 0xafa00000, 0x8c440000, 0x24060000, 0x00003821, 0x00004021,
  0x00004821, 0x00005021, 0x0c000000, 0x00005821, 0x8e420050,
] as const;
/** The confirm button's test, `andi $v0, $v0, confirm`, and in the confirmation, `andi $v0, $s0, confirm`. */
const CONFIRM_TEST = 0x4;
const CONFIRMATION_TEST = 0x158;
const ANDI_V0_S0 = 0x32020000;
/** `li $v0, 2; sb $v0, 0x35($s2)`: a weapon of another kind. */
const OTHER_KIND = [0x24020002, 0xa2420035] as const;
const GRID_BYTES = 0x800;

export interface QuickEquip {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** The rebuild's step call and Change Equipment's grid call, or why not. */
export function prepareQuickEquip(lobbyTask: LoadedOverlay): QuickEquip | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const end = base + code.length;
  const at = codeWordsOr0(code, base, end);
  const matches = (pc: number, words: readonly number[]) =>
    words.every((w, k) => maskImmediates(at(pc + k * 4)) === maskImmediates(w));
  const find = (words: readonly number[], from = base, to = end) => {
    const hits: number[] = [];
    for (let pc = from; pc + words.length * 4 <= to; pc += 4) if (matches(pc, words)) hits.push(pc);
    return hits;
  };

  // The rebuild: the queue's frame, its step and the step's table.
  const rebuild = "this game's hunter rebuild in town doesn't match";
  const cases = find(QUEUE_CASES);
  if (cases.length !== 1) return rebuild;
  const stepCall = cases[0]! + STEP_CALL;
  const step = jumpTarget(at(stepCall), stepCall);
  const switchAt = step + STEP_SWITCH_AT;
  if (!matches(switchAt, STEP_SWITCH) || at(switchAt) !== STEP_SWITCH[0]) return rebuild;
  if (at(switchAt + 4) !== STEP_SWITCH[1]) return rebuild;
  const table = hiLo(at(switchAt + 0x10), at(switchAt + 0x14));
  let waits = 0;
  let hide = -1;
  for (let s = 0; s < STEPS; s++) {
    const handler = at(table + s * 4);
    if (handler < step || handler >= end) return rebuild;
    const is = (words: readonly number[]) =>
      words.every((w, k) =>
        k === 1 ? at(handler + 4) >>> 16 === 0x1000 : at(handler + k * 4) === w,
      );
    if (is(WAIT_STEP)) waits |= 1 << s;
    else if (HIDE_STEP.every((w, k) => at(handler + k * 4) === w)) hide = hide === -1 ? s : -2;
  }
  // Only the fade's waits: the parts' and the weapon's steps really wait.
  const fade = FADE_STEPS.reduce((bits, s) => bits | (1 << s), 0);
  if (waits !== fade || hide !== HIDE) return rebuild;

  // Change Equipment: its grid's call, and the grid's confirm button.
  const grid = "this game's Change Equipment doesn't match";
  const rows = find(ROW_SWITCH);
  if (rows.length !== 1) return grid;
  const rowSwitch = rows[0]!;
  const rowTable = hiLo(at(rowSwitch + 0xc), at(rowSwitch + 0x14));
  if (at(rowTable) !== rowSwitch + GRID_CASE) return grid;
  const gridCall = rowSwitch + GRID_CALL;
  const gridRun = jumpTarget(at(gridCall), gridCall);
  const opens = find(CONFIRM_OPEN, gridRun, gridRun + GRID_BYTES);
  if (opens.length !== 1) return grid;
  const open = opens[0]!;
  const confirm = at(open + CONFIRM_TEST) & 0xffff;
  const confirmation = at(open + CONFIRMATION_TEST);
  if (!confirm || confirmation !== (ANDI_V0_S0 | confirm) >>> 0) return grid;
  if (find(OTHER_KIND, gridRun, open).length !== 1) return grid;

  return {
    externs: {
      rf_quick_waits: waits,
      // + 1: an extern's address is never 0 (`blob/quick-equip.c`).
      rf_quick_hide: hide + 1,
      rf_quick_confirm: confirm,
    },
    calls: [
      { call: stepCall, target: step, overlay: lobbyTask, site: "rf_quick_rebuild_site" },
      { call: gridCall, target: gridRun, overlay: lobbyTask, site: "rf_quick_change_site" },
    ],
  };
}

export const quickEquipObjects = () => decodeObjects(QUICK_EQUIP_OBJECTS);

export const quickEquip: LoaderFeature = {
  title: "Quick equipment change",
  on: (settings) => settings["box.quickEquip"],
  prepare: ({ game }) => {
    const found = prepareQuickEquip(game.lobbyTask);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: quickEquipObjects(),
      report: {
        title: "Quick equipment change",
        notes: [
          "Change Equipment puts a piece on without asking first (taking one off, and a weapon that takes the armor off, still ask), and the hunter's new look loads in a few frames in town instead of two thirds of a second, after Equipment Sets and Hair & Clothes too.",
        ],
        lines: [],
        summary: "Quick equipment change: no confirmation, fast rebuild in town",
      },
    };
  },
};
