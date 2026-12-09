/**
 * Cat Overboard, an uncharted Guild perk (`perks.ts`): a hunter's hit on a
 * Felyne Comrade sends it flying, still with no damage. The blob code is
 * `blob/felyne-fling.c`, on a call of hook 8, linked with the perks; this
 * finds that call and the unit manager's global, and checks the Comrade's
 * reactions are the ones it knows.
 *
 * What the game does (EU `game_task` and `game_sub`; read, and run in PPSSPP
 * from a savestate):
 *
 * - A quest frame that isn't paused is two calls (EU 0x09A6266C,
 *   0x09A62674): the step, which updates the units, the monsters and the
 *   rest, and ends with the HUD's update (hook 0); then the check of the
 *   attacks against the units (`game_sub`, EU 0x09C41D78).
 * - A hunter's attack hits the Comrade (a unit with `+0x1E8` 12, slot 1 of
 *   the unit table offline) like anything else, with no damage: the hit
 *   (EU 0x09C42F00) sets its `+0x285` to 2 and who hit it at `+0x2F4`.
 *   Nothing hits it while its `+0x35E` counts down, which its rest in camp
 *   holds at 30000.
 * - In the next frame's step the Comrade picks its reaction (EU 0x09A75CBC):
 *   paralysis (action 0x22) while `+0x458` is above 0, then its other
 *   statuses, then by the hit's reaction, the u16 at `+0x3CA` the attack
 *   gave it, through a jump table (EU 0x09A75EC0, table 0x09C0C3C8): 2, 3
 *   and 4, a monster's blow, send it flying (action 0x1F, about 800 units
 *   in PPSSPP); 0, 1, 8-10, 12, 13, 17 and 18 stagger it (action 0x20,
 *   about 200 units). A hunter's hit is 1.
 *
 * So the blob goes ahead of the step: a hit is waiting there, and the
 * Comrade hasn't reacted yet. A hunter's hit gets reaction 2. The HUD's hook would be too late, after the
 * reaction and before the next hit.
 */
import { decodeObjects } from "../blob/link.js";
import { FELYNE_FLING_OBJECTS } from "../blob/felyne-fling-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall } from "../mods.js";
import type { HookSites } from "./game-hooks.js";
import { findUnique, jumpTarget, luiLwAddress, maskImmediates } from "./mips.js";
import { findUnitManager } from "./two-comrades.js";

/**
 * The Comrade's reaction picker, from its start (EU 0x09A75CBC): a hit waiting
 * (`+0x285`), not while it can't be hit (`+0x35E`), and paralysis, action
 * 0x22, when `+0x458` is above 0. Masked with `maskBranches`.
 */
export const REACTION_SIGNATURE = [
  0x92230285, 0x50600000, 0x922415cc, 0x9623035e, 0x14600000, 0x00000000, 0x86230458, 0x58600000,
  0x86230446, 0x02202021, 0x0c000000, 0x24050022,
] as const;

/** Jump targets and branch offsets masked, every other word as it is. */
export function maskBranches(word: number): number {
  const op = word >>> 26;
  if (op === 0x02 || op === 0x03) return (word & 0xfc000000) >>> 0;
  if (op === 0x01 || (op >= 0x04 && op <= 0x07) || (op >= 0x14 && op <= 0x17))
    return (word & 0xffff0000) >>> 0;
  return word >>> 0;
}

/**
 * A quest frame (EU 0x09A62640), masked: whether the game is paused, then the
 * step (`STEP_CALL`) and the attacks' check, or the paused frame's own call.
 */
export const FRAME_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb00000, 0x0c000000, 0x00808021, 0x3c020000, 0x0c000000, 0x8c440000,
  0x30420000, 0x54400000, 0x02002021, 0x0c000000, 0x02002021, 0x0c000000, 0x00000000, 0x10000000,
  0x02002021, 0x0c000000, 0x00000000,
] as const;
/** The step's call, in words. */
const STEP_CALL = 11;

/**
 * The picker's jump on the hit's reaction (EU 0x09A75EC0), within
 * `DISPATCH_REACH` of its start, masked with `maskImmediates`: under 31,
 * `lui`/`addiu` the table, and `jr` to its entry.
 */
export const DISPATCH_SIGNATURE = [
  0x2c610000, 0x50200000, 0x86230000, 0x3c040000, 0x00031880, 0x24840000, 0x00641821, 0x8c630000,
  0x00600008, 0x00000000,
] as const;
const DISPATCH_REACH = 0x400;
/** The reaction blob/felyne-fling.c gives a hunter's hit (`SENT_FLYING` there). */
export const SENT_FLYING = 2;
/** `move $a0, $s1; jal action; addiu $a1, $zero, 0x1F`: its entry sends the Comrade flying. */
export const FLYING_WORDS = [0x02202021, 0x0c000000, 0x2405001f] as const;
/** How far into the step the HUD's update is called, at most. */
const STEP_LENGTH = 0x400;

export interface FelyneFlingSites {
  externs: Record<string, number>;
  /** Hook 8's call: the step's. */
  calls: LoaderCall[];
}

/** The blob's call and externs on this disc, or why it can't go in. */
export function findFelyneFlingSites(
  gameTask: LoadedOverlay,
  sites: Pick<HookSites, "questFrame">,
): FelyneFlingSites | string {
  const { reader, loadBase } = gameTask.ovl;
  const buf = reader.buf;
  const segment = { offset: 0, vaddr: loadBase, size: buf.length };
  const [reaction] = findUnique(buf, segment, [REACTION_SIGNATURE], maskBranches);
  if (reaction == null || !sendsFlying(buf, loadBase, reaction))
    return "this game's Comrade reactions don't match";
  const units = findUnitManager(gameTask);
  if (units === null) return "this game's quest Comrade code doesn't match";
  const [frame] = findUnique(buf, segment, [FRAME_SIGNATURE], maskImmediates);
  if (frame == null) return "this game's quest frame doesn't match";
  const call = frame + STEP_CALL * 4;
  const step = jumpTarget(buf.readUInt32LE(call - loadBase), call);
  // The step is the one that ends with the HUD's update.
  const hud = sites.questFrame.map((offset) => loadBase + offset);
  if (!hud.some((at) => at > step && at < step + STEP_LENGTH))
    return "this game's quest frame doesn't match";
  return {
    externs: { rf_felyne_units: units, rf_felyne_step: step },
    calls: [{ call, target: step, overlay: gameTask }],
  };
}

/** Whether the picker at `reaction` answers reaction `SENT_FLYING` by sending the Comrade flying. */
function sendsFlying(buf: Buffer, base: number, reaction: number): boolean {
  const word = (at: number) =>
    at >= base && at + 4 <= base + buf.length ? buf.readUInt32LE(at - base) : 0;
  for (let at = reaction; at < reaction + DISPATCH_REACH; at += 4) {
    if (!DISPATCH_SIGNATURE.every((w, k) => maskImmediates(word(at + k * 4)) === w)) continue;
    const entry = word(luiLwAddress(word(at + 12), word(at + 20)) + SENT_FLYING * 4);
    return FLYING_WORDS.every((w, k) => maskBranches(word(entry + k * 4)) === w);
  }
  return false;
}

export const felyneFlingObjects = () => decodeObjects(FELYNE_FLING_OBJECTS);
