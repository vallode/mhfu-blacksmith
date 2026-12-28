/**
 * Monsters following the hunter between areas (`blob/chase.c`), for elites
 * and the Hunter's Pact's Hunted.
 *
 * It takes the AI ops that pick an area to leave for
 * (`06` and `3F`), the stages' day and night twins, and the map's stages, to
 * keep out of Base Camp and tell which areas a species can get to.
 *
 * It also lifts a hold of the game's. Most species' updates call EU
 * `game_task` 0x09AD4FC0 (from 5 places there and 13 in the `emNN.ovl`s) every
 * frame: a monster aware of hunters (`+0x4B9` is 1), none of whom are in its
 * area, is put back where it was (`+0x210` over `+0x200`) and walks on the
 * spot. So one made aware of a hunter in another area never got to its exit,
 * unless it flew. The test of `+0x4B9` is rewritten in place to leave alone a
 * monster whose `+0x747` is 2 or 3 (MONSTER_FOLLOWS, `blob/game.h`), a byte no
 * code on the disc touches.
 */
import { OVL_HEADER_SIZE } from "mhfu-extract/src/container/ovl.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall } from "./game-hooks.js";
import { findUnique, maskWord, type Segment } from "./mips.js";
import { findStageGlobals } from "./perks-charts.js";
import { findPlateExterns } from "./monster-hp.js";
import { type ChaseOps, findChaseOps } from "./roam.js";

/**
 * The hold's test: `lbu a0,0x4b9(s3); li v1,1; bne a0,v1,out; nop;
 * move s0,zero`, then its loop over the four hunters: `lui v0; lw a0,lo(v0);
 * jal unit; seb a1,s0; beql v0,zero,next; addiu v1,s0,1`.
 */
export const HOLD_WORDS = [
  0x926404b9, 0x24030001, 0x14830029, 0x00000000, 0x00008021, 0x3c020000, 0x8c440000, 0x0c000000,
  0x7c102c20, 0x5040000f, 0x26030001,
] as const;
/**
 * `lbu a0,0x4b9(s3); lbu v1,0x747(s3); xori a0,a0,1; bne a0,v1,out`: held
 * where it's aware (1, as the game tests: em58 also stores 0xFF) and doesn't
 * follow (0, not FOLLOWS' 2 or FOLLOWS_NONE's 3). `move s0,zero` is then the branch's delay slot,
 * before the way out loads `s0` again.
 */
export const HOLD_PATCH = [0x926404b9, 0x92630747, 0x38840001, 0x14830028] as const;

/** Where the hold's test is in game_task, a vaddr, or why it wasn't found. */
export function findHold(gameTask: LoadedOverlay): number | string {
  const { ovl } = gameTask;
  const buf = ovl.reader.buf;
  const segment = {
    offset: OVL_HEADER_SIZE,
    vaddr: ovl.loadBase + OVL_HEADER_SIZE,
    size: (buf.length - OVL_HEADER_SIZE) & ~3,
  };
  const [at] = findUnique(buf, segment, [HOLD_WORDS.map(maskWord)]);
  const same =
    at != null &&
    HOLD_WORDS.slice(0, 5).every((w, k) => buf.readUInt32LE(at - ovl.loadBase + k * 4) === w);
  return same ? at : "game_task's hold on aware monsters doesn't match";
}

/** Rewrites the hold's test in game_task's copy `file`. */
export function patchHold(file: Buffer, gameTask: LoadedOverlay, at: number): void {
  HOLD_PATCH.forEach((w, k) => file.writeUInt32LE(w, at - gameTask.ovl.loadBase + k * 4));
}

export interface ChaseSites {
  /** The hold's test (`findHold`). */
  hold: number;
  /** The ops' calls, for hook 8. */
  calls: LoaderCall[];
  externs: Record<string, number>;
}

/** The chase's externs from what was found: all of them, as `chase.c` needs every one. */
export function chaseExterns(
  stages: { manager: number; lists: number },
  ops: ChaseOps,
): Record<string, number> {
  return {
    rf_chase_stage_manager: stages.manager,
    rf_chase_stage_lists: stages.lists,
    rf_chase_op_route: ops.opRoute,
    rf_chase_op_move: ops.opMove,
    rf_chase_stage_twins: ops.stageTwins,
  };
}

/** The chase's calls and externs, or why not. */
export function findChase(
  eboot: Buffer,
  segment: Segment,
  gameTask: LoadedOverlay,
): ChaseSites | string {
  const stages = findStageGlobals(eboot, segment);
  if (typeof stages === "string") return stages;
  const ops = findChaseOps(gameTask);
  if (typeof ops === "string") return ops;
  const hold = findHold(gameTask);
  if (typeof hold === "string") return hold;
  // Without the party, a flyer over no floor is slid to each console's own hunter (monsters.c).
  const { rf_party_players, rf_party_unit } = findPlateExterns(eboot, segment);
  const party: Record<string, number> =
    rf_party_players && rf_party_unit ? { rf_party_players, rf_party_unit } : {};
  return { hold, calls: ops.calls, externs: { ...chaseExterns(stages, ops), ...party } };
}
