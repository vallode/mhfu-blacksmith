/**
 * Enter house on a quest (`house.onQuest`): after taking a village quest, the
 * hunter can still walk into their House (and from there into the Felyne
 * Kitchen) and back out to Pokke Village, so they can change equipment, grab
 * items or eat a meal without cancelling the quest.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - Interaction point type 1 (area doors) looks up the destination entry
 *   (`$s2`, whose `+0` u16 is the destination stage and `+2` bit 0 marks the
 *   Gathering Hall door with Offline/Online choices) right before the main
 *   interaction switch (EU 0x09AAD950).
 * - For every other door (House, Pokke Village, Felyne Kitchen, Pokke Farm,
 *   Gathering Hall exit), pressing □ (EU 0x09AAD888) calls `isQuestAccepted`
 *   (EU 0x09A7BFA8) and, if a quest is contracted, shows "Quest under
 *   contract." (`showToast(town, 0)`, EU 0x09A7B100) and returns instead of
 *   calling `startWarp` (EU 0x09A7B7F0).
 * - Offline stage transitions (EU 0x09A71338) only swap the stage overlay and
 *   map pack and update the save's stage ID; `lobby_task.ovl` stays resident
 *   and the offline quest-accepted flag (`town + 0x12D91`), quest ID
 *   (`save + 0x6AF12`) and town quest buffer remain intact.
 *
 * The patch rewrites those 12 words (EU 0x09AAD888..0x09AAD8B4) in place so
 * that doors entering or leaving the House (`stage == 0x42`, i.e. Village <->
 * House and House <-> Felyne Kitchen) bypass `isQuestAccepted` and go straight
 * to `startWarp`. Every other door (Pokke Farm, Gathering Hall entrance/exit,
 * Training School) still checks `isQuestAccepted` and branches into the △
 * quick-travel branch's identical `showToast(town, 0)` tail (using `do_warp`'s
 * `move $a0, $town` as the branch delay slot).
 */
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import { HUNTER_STAGE } from "./hall-equipment.js";
import { signed16 } from "./mips.js";

/** The hunter's interaction point (`lw $x, 0x554($hunter)`), and buttons (`0x484`). */
const POINT = 0x554;
const BUTTONS = 0x484;
/** Interaction type 1: area doors. */
const DOOR_TYPE = 1;
/** Hunter's House stage ID (`stage066.ovl`). */
export const HOUSE_STAGE = 0x42;

const op = (w: number) => w >>> 26;
const rs = (w: number) => (w >>> 21) & 31;
const rt = (w: number) => (w >>> 16) & 31;
const rd = (w: number) => (w >>> 11) & 31;
const fn = (w: number) => w & 63;
const imm = (w: number) => w & 0xffff;
const branchTarget = (pc: number, w: number) => (pc + 4 + signed16(imm(w)) * 4) >>> 0;
const isMoveA0 = (w: number, src: number) =>
  op(w) === 0 && rt(w) === 0 && rd(w) === 4 && fn(w) === 0x21 && rs(w) === src;
const isLwPointV0 = (w: number, hunter: number) =>
  op(w) === 0x23 && rs(w) === hunter && rt(w) === 2 && imm(w) === POINT;

export interface HouseQuest {
  /** Start of the 12-word quest check block (EU 0x09AAD888), and its replacement words. */
  at: number;
  words: number[];
}

/** Finds the door quest-accepted check in `lobby_task` and builds its patch, or says why not. */
export function findHouseQuest(lobbyTask: LoadedOverlay): HouseQuest | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const inOverlay = (vaddr: number) => vaddr >= base && vaddr + 4 <= base + code.length;
  const at = (vaddr: number) => (inOverlay(vaddr) ? code.readUInt32LE(vaddr - base) : 0);
  const mismatch = "this game's door quest check doesn't match";

  // Anchor on the interaction switch (`lw $x, 0x554($hunter); lhu $y, 2($x); sltiu $at, $y, n`).
  const switches: { at: number; hunter: number }[] = [];
  for (let pc = base; pc + 0x24 <= base + code.length; pc += 4) {
    const point = at(pc);
    const type = at(pc + 4);
    const bound = at(pc + 8);
    if (op(point) !== 0x23 || imm(point) !== POINT) continue;
    if (op(type) !== 0x25 || imm(type) !== 2 || rs(type) !== rt(point)) continue;
    if (op(bound) !== 0x0b || rs(bound) !== rt(type) || imm(bound) <= 7) continue;
    const lui = at(pc + 0x14);
    const lo = at(pc + 0x1c);
    if (op(lui) !== 0x0f || op(lo) !== 0x09 || rs(lo) !== rt(lui)) continue;
    switches.push({ at: pc, hunter: rs(point) });
  }
  if (switches.length !== 1) return mismatch;
  const { at: switchAt, hunter } = switches[0]!;

  // Walk backward from the switch for the non-online door's □ check:
  // `lw $a0, 0x484($hunter); andi $v1, $a0, 0x8000; beql $v1, $zero, tri; andi $v1, $a0, 0x1000`.
  const windowStart = Math.max(base, switchAt - 0x300);
  const lwButtons = (0x8c040000 | (hunter << 21) | BUTTONS) >>> 0;
  let checkAt = 0;
  let triAt = 0;
  for (let pc = switchAt - 0x50; pc >= windowStart; pc -= 4) {
    if (at(pc) !== lwButtons) continue;
    if (at(pc + 4) !== 0x30838000) continue; // andi $v1, $a0, 0x8000
    const beql = at(pc + 8);
    if (op(beql) !== 0x14 || rs(beql) !== 3 || rt(beql) !== 0) continue;
    if (at(pc + 12) !== 0x30831000) continue; // andi $v1, $a0, 0x1000
    checkAt = pc + 16;
    triAt = branchTarget(pc + 8, beql);
    break;
  }
  if (!checkAt) return mismatch;

  // Find `$dest` from the `lbu $v1, 2($dest); andi $v1, $v1, 1; beql $v1, $zero, checkAt-12` above it.
  let dest = -1;
  for (let pc = checkAt - 0x14; pc >= windowStart; pc -= 4) {
    const lbu = at(pc);
    const andi = at(pc + 4);
    const beql = at(pc + 8);
    if (
      op(lbu) === 0x24 &&
      rt(lbu) === 3 &&
      imm(lbu) === 2 &&
      andi === 0x30630001 &&
      op(beql) === 0x14 &&
      rs(beql) === 3 &&
      rt(beql) === 0 &&
      branchTarget(pc + 8, beql) === checkAt - 12 &&
      at(pc + 12) === lwButtons
    ) {
      dest = rs(lbu);
      break;
    }
  }
  if (dest < 0) return mismatch;

  // Verify the 12-word quest-accepted check block and the start of `do_warp` right after it.
  const w = Array.from({ length: 16 }, (_, k) => at(checkAt + k * 4));
  const town = rs(w[1]!);
  const doWarp = checkAt + 12 * 4;
  const blockOk =
    op(w[0]!) === 0x03 && // jal isQuestAccepted
    isMoveA0(w[1]!, town) && // move $a0, $town
    w[2] === 0x304300ff && // andi $v1, $v0, 0xff
    w[3] === 0x24020001 && // addiu $v0, $zero, 1
    op(w[4]!) === 0x15 && // bnel $v1, $v0, do_warp
    rs(w[4]!) === 3 &&
    rt(w[4]!) === 2 &&
    branchTarget(checkAt + 4 * 4, w[4]!) === doWarp &&
    isLwPointV0(w[5]!, hunter) && // lw $v0, 0x554($hunter)
    isMoveA0(w[6]!, town) && // move $a0, $town
    op(w[7]!) === 0x03 && // jal showToast
    w[8] === 0x00002821 && // move $a1, $zero
    w[9]! >>> 16 === 0x1000 && // b out
    w[10] === 0 && // nop
    isLwPointV0(w[11]!, hunter) && // lw $v0, 0x554($hunter)
    isMoveA0(w[12]!, town) && // do_warp: move $a0, $town (reused as delay slot!)
    w[13] === 0x94450016 && // lhu $a1, 0x16($v0)
    op(w[14]!) === 0x03 && // jal startWarp
    w[15] === 0x00003021; // move $a2, $zero
  if (!blockOk) return mismatch;

  // Find the △ branch's identical `jal showToast; move $a1, $zero; b out` tail to share.
  const outTarget = branchTarget(checkAt + 9 * 4, w[9]!);
  let toastJal = 0;
  for (let pc = triAt; pc + 12 <= switchAt; pc += 4) {
    if (
      at(pc) === w[7] &&
      at(pc + 4) === 0x00002821 &&
      at(pc + 8) >>> 16 === 0x1000 &&
      branchTarget(pc + 8, at(pc + 8)) === outTarget
    ) {
      toastJal = pc;
      break;
    }
  }
  if (!toastJal) return mismatch;

  const beql = (from: number, r1: number, r2: number, to: number) =>
    ((0x14 << 26) | (r1 << 21) | (r2 << 16) | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;
  const branch = (from: number, to: number) =>
    (0x10000000 | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;
  const lwPoint = w[5]!;

  return {
    at: checkAt,
    words: [
      (0x94020000 | (dest << 21)) >>> 0, // lhu $v0, 0($dest): destination stage
      0x24030000 | HOUSE_STAGE, // addiu $v1, $zero, 0x42
      beql(checkAt + 2 * 4, 2, 3, doWarp), // beql $v0, $v1, do_warp (entering House)
      lwPoint, // lw $v0, 0x554($hunter)
      (0x94020000 | (hunter << 21) | HUNTER_STAGE) >>> 0, // lhu $v0, 0x29a($hunter): current stage
      beql(checkAt + 5 * 4, 2, 3, doWarp), // beql $v0, $v1, do_warp (leaving House)
      lwPoint, // lw $v0, 0x554($hunter)
      w[0]!, // jal isQuestAccepted
      w[1]!, // move $a0, $town
      beql(checkAt + 9 * 4, 2, 0, doWarp), // beql $v0, $zero, do_warp (no quest accepted)
      lwPoint, // lw $v0, 0x554($hunter)
      branch(checkAt + 11 * 4, toastJal), // b toastJal (delay slot at do_warp sets $a0 = $town)
    ],
  };
}

/** Allows entering/leaving the House while on a quest; null if applied, else why not. */
export function patchHouseQuest(lobbyTask: LoadedOverlay, edits: Edits): string | null {
  const found = findHouseQuest(lobbyTask);
  if (typeof found === "string") return found;
  const file = edits.overlay(lobbyTask);
  const base = lobbyTask.ovl.loadBase;
  found.words.forEach((w, k) => file.writeUInt32LE(w, found.at - base + k * 4));
  return null;
}

export function houseQuestReport(problem: string | null): Report {
  if (problem) {
    return {
      title: "House on a quest",
      notes: [`Entering the house on a quest is as the game has it on this image: ${problem}.`],
      lines: [],
      summary: `House on a quest: not applied (${problem})`,
    };
  }
  return {
    title: "House on a quest",
    notes: [
      "The hunter can enter the house (and Felyne Kitchen) and come back out to Pokke Village while a quest is under contract, to change equipment, manage items or eat without cancelling the quest.",
    ],
    lines: [],
    summary: "House on a quest: enter the house and kitchen while a quest is contracted",
  };
}

export { DOOR_TYPE };
