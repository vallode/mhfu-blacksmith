/**
 * The climate acclimation perks (`guild.perks`): Desert Acclimation, Volcano
 * Acclimation and Snowy Mountains Acclimation. Blob code is
 * `blob/perks-acclimation.c`; this finds the two item-use calls per disc and
 * the stage manager the blob tests the map with.
 *
 * What the game does (EU addresses; the JP (FUC) disc has the same switch and
 * calls at other addresses):
 *
 * - `game_task`'s item-use switch compares the used item's ID with Cool Drink
 *   (0x15) and Hot Drink (0x16) in one run:
 *   `addiu $3,$zero,0x15; beql $4,$3,cool; addiu $3,$zero,0x16;
 *   beql $4,$3,hot`. The branch targets are the drinks' calls.
 * - Each target calls the item-duration helper (EU 0x09AACCF8) with 0x4650
 *   (18000 frames: 10 minutes at 30 a second), then stores its answer in
 *   hunter+0x624 (Cool Drink) or hunter+0x626 (Hot Drink). The per-frame
 *   hunter update counts those down and plays the ending sound.
 * - The perk takes those two calls, calls the helper with the game's own
 *   arguments, and doubles its answer when the owned perk's map is current.
 *   The map is the stage manager's u32 at +0x284 (the Natives' stage global;
 *   found by the EBOOT's stage set-up, as `perks-climate.ts` does).
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { findUnique, jumpTarget } from "./mips.js";
import { prepareClimate } from "./perks-climate.js";

/** Keep the item IDs; the branch offsets are the only thing that may move between discs. */
const maskBranches = (w: number): number => (w >>> 26 === 0x14 ? w & 0xffff0000 : w);
/** The item-use switch's Cool Drink (0x15) and Hot Drink (0x16) comparisons. */
const SWITCH_SIGNATURE = [
  0x24030015, 0x5083013e, 0x02202021, 0x24030016, 0x5083011a, 0x02202021,
].map(maskBranches);
/** The helper's frame argument, in the call's delay slot. */
const DRINK_FRAMES = 0x24054650;
/** The stores its answer goes to: Cool Drink, then Hot Drink. */
const COOL_STORE = 0xa6220624;
const HOT_STORE = 0xa6220626;
const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

/** A branch's target: `(pc + 4) + sign_extend(imm) << 2`. */
function branchTarget(w: number, pc: number): number {
  const imm = ((w & 0xffff) << 16) >> 16;
  return (pc + 4 + imm * 4) >>> 0;
}

/** The drink's `jal` at `call`, a call of the duration helper, or null. */
function drinkCall(
  task: Buffer,
  base: number,
  gameTask: LoadedOverlay,
  call: number,
  store: number,
): HookCall | null {
  const at = call - base;
  if (at < 0 || at + 12 > task.length) return null;
  if (word(task, at) >>> 26 !== 0x03) return null;
  if (word(task, at + 4) !== DRINK_FRAMES) return null;
  if (word(task, at + 8) !== store) return null;
  return { call, target: jumpTarget(word(task, at), call), overlay: gameTask };
}

export interface Acclimation {
  /** Hook 8's calls, in order: the Hot Drink's, then the Cool Drink's. */
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The acclimation perks' calls and externs, or why they can't be found. */
export function prepareAcclimation(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
): Acclimation | string {
  const task = gameTask.ovl.reader.buf;
  const base = gameTask.ovl.loadBase;
  const [found] = findUnique(
    task,
    { offset: 0, vaddr: base, size: task.length },
    [SWITCH_SIGNATURE],
    maskBranches,
  );
  if (found == null) return "this game's item-use switch doesn't match";
  const at = found - base;
  if (word(task, at) !== 0x24030015 || word(task, at + 12) !== 0x24030016) {
    return "this game's item-use switch doesn't match";
  }

  const cool = drinkCall(
    task,
    base,
    gameTask,
    branchTarget(word(task, at + 4), found + 4),
    COOL_STORE,
  );
  const hot = drinkCall(
    task,
    base,
    gameTask,
    branchTarget(word(task, at + 16), found + 16),
    HOT_STORE,
  );
  if (!hot || !cool) return "this game's drink code doesn't match";

  const climate = prepareClimate(vanillaEboot);
  if (typeof climate === "string") return climate;
  const stage = climate.externs.rf_stage ?? 0;
  if (!stage) return "this EBOOT's stage manager doesn't match";

  return {
    calls: [hot, cool],
    externs: { rf_perks_acclimation: 1, rf_perks_acclimation_stage: stage },
  };
}
