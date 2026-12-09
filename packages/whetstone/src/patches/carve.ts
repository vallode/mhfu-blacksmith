/**
 * The game's carve test, which Easier gathering (`blob/gather.c`) and the
 * gather cue (`blob/perks-gathering.c`) ask through `rf_carve_in_reach`
 * (`blob/rf-util.h`), so that ○ carves where the game would.
 *
 * What the game does (EU):
 *
 * - `use_at_spot(hunter, mode)` (`game_task` 0x09AA6D70) handles the gathering
 *   point first. Then, for every mode but 2 (□, the item in hand), it carves
 *   when `carve_kind(*carves, hunter)` finds a carve spot in reach and
 *   `hunter+0x48C` bit 0x100 is clear, the bit that also bars a hand gather.
 *   A carve replaces any hand gather the point started, so ○ carves first
 *   wherever it can.
 * - The test (EU 0x09AA72BC): `lui $v0; lw $a0, carves($v0); jal carve_kind;
 *   move $a1, $s2; andi $a0, $v0, 0xffff`. `carve_kind` (EBOOT 0x0886CF78)
 *   only reads: of the 20 carve spots at `carves` (0x08A62C7C) it gives the
 *   kind of the first in reach in the hunter's area, or 0xFFFF for none.
 */
import type { LoadedOverlay } from "../game/load.js";
import { findUnique, hiLo, jumpTarget, maskImmediates } from "./mips.js";
import { USE_AT_SPOT_SIGNATURE } from "./perks-kits.js";

/** How far into `use_at_spot` the test is looked for (EU: 0x54C). */
export const CARVE_WITHIN = 0x800;
const LUI_V0 = 0x3c02;
const LW_A0_V0 = 0x8c44;
const JAL = 0x03;
const MOVE_A1_S2 = 0x02402821;
const ANDI_A0_V0_FFFF = 0x3044ffff;

const isCarveTest = (w: readonly number[]) =>
  w[0]! >>> 16 === LUI_V0 &&
  w[1]! >>> 16 === LW_A0_V0 &&
  w[2]! >>> 26 === JAL &&
  w[3] === MOVE_A1_S2 &&
  w[4] === ANDI_A0_V0_FFFF;

/** `rf_carve_kind` and `rf_carve_spots`, or why they can't be found. */
export function findCarveTest(gameTask: LoadedOverlay): Record<string, number> | string {
  const { reader, loadBase } = gameTask.ovl;
  const game = reader.buf;
  const [spot] = findUnique(
    game,
    { offset: 0, vaddr: loadBase, size: game.length },
    [USE_AT_SPOT_SIGNATURE],
    maskImmediates,
  );
  if (spot == null) return "this game's gathering point code doesn't match";
  const word = (vaddr: number) => game.readUInt32LE(vaddr - loadBase);
  const end = Math.min(spot + CARVE_WITHIN, loadBase + game.length);
  const found: number[] = [];
  for (let pc = spot; pc + 20 <= end; pc += 4) {
    if (isCarveTest([0, 4, 8, 12, 16].map((k) => word(pc + k)))) found.push(pc);
  }
  if (found.length !== 1) return "this game's carve test doesn't match";
  const at = found[0]!;
  return {
    rf_carve_kind: jumpTarget(word(at + 8), at + 8),
    rf_carve_spots: hiLo(word(at), word(at + 4)),
  };
}
