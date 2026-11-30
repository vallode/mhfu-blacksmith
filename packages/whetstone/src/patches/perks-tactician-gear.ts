/**
 * The tactician's gear (`guild.perks`): Weighted Knives and Quick Trapper.
 * The blob code is `blob/perks-tactician-gear.c`; this finds the game's calls
 * and state per disc.
 *
 * What the game does (EU addresses; found by signature on the JP (FUC) disc
 * too):
 *
 * - Trap Master is asked for with `has_skill(hunter, 0xC2)` in the trap-tool
 *   code (EU 0x09AAD290). When it answers 1 the code reads the tool in use
 *   (`hunter +0x694`) and, unless it is one of the barrel bombs (84, 85, 88,
 *   89), sets 2.0 at `+0x69C` and 4.0 at the animation speeds `+0x94` and
 *   `+0xD4`: the game's own faster trap setting. Quick Trapper answers 1 only
 *   for the traps (78, 79 and the supply 868 and 871), so the same code runs.
 * - A thrown item keeps its item id at its attack's `+0x18` (the bomb spawner
 *   writes it there; a melee attack leaves it 0). The hit hook (RF_HOOK_HIT)
 *   is the status buildup call in `game_sub` (`findHitSite`), so Weighted
 *   Knives needs no call of its own; this checks only that the hit code is
 *   there.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { findHitSite } from "./game-hooks.js";
import { jumpTarget } from "./mips.js";

/** Trap Master's activation value. */
export const TRAP_MASTER = 0xc2;
/** The barrel bombs the game excludes from Trap Master's speed-up. */
const BOMBS = [84, 85, 88, 89];
const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

export interface TacticianGear {
  /** Hook 8's calls: the trap tool's has_skill check. */
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The track's calls and externs, or why they can't be found. */
export function prepareTacticianGear(
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  hasSkill: number,
): TacticianGear | string {
  const task = gameTask.ovl.reader.buf;
  const base = gameTask.ovl.loadBase;
  // The one has_skill(hunter, 0xC2) call whose function then reads the tool in
  // use and excludes the four barrel bombs.
  const quick: number[] = [];
  for (let at = 0; at + 8 <= task.length; at += 4) {
    const pc = base + at;
    const call = word(task, at);
    if (call >>> 26 !== 0x03 || jumpTarget(call, pc) !== hasSkill) continue;
    if (word(task, at + 4) !== ((0x09 << 26) | (5 << 16) | TRAP_MASTER)) continue;
    let tool = false;
    const bombs = new Set<number>();
    for (let k = 1; k <= 24 && at + k * 4 + 4 <= task.length; k++) {
      const w = word(task, at + k * 4);
      if (w >>> 26 === 0x25 && (w & 0xffff) === 0x694) tool = true;
      if (w >>> 26 === 0x09 && ((w >>> 21) & 31) === 0) bombs.add(w & 0xffff);
    }
    if (tool && BOMBS.every((id) => bombs.has(id))) quick.push(pc);
  }
  if (quick.length > 1) return "this game's trap tool code is ambiguous";

  const hit = findHitSite(gameSub.ovl.reader.buf, gameSub.ovl.loadBase);
  const knives = typeof hit !== "string";

  if (quick.length === 0 && !knives) return "this game's trap tool code doesn't match";

  const calls: HookCall[] =
    quick.length === 0 ? [] : [{ call: quick[0]!, target: hasSkill, overlay: gameTask }];
  return {
    calls,
    externs: {
      rf_perks_tactician_gear: 1,
      rf_perks_tactician_gear_quick: quick.length > 0 ? 1 : 0,
      rf_perks_tactician_gear_knives: knives ? 1 : 0,
      rf_perks_tactician_gear_calls: calls.length,
    },
  };
}
