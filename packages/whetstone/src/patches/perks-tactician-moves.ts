/**
 * The tactician perks (`guild.perks`): Provoker, Hold the Line and Long Roll.
 * The blob code is `blob/perks-tactician-moves.c`; this finds the game's
 * calls and state per disc.
 *
 * What the game does (EU addresses; found by signature on the JP (FUC) disc
 * too):
 *
 * - Evade Distance Up is a skill the evade code asks for with
 *   `has_skill(hunter, 0xBC)` (EU 0x09A9DCBC, 0x09A9F914 and 0x09AA43A4):
 *   when it's there the code adds 10 and 20 units of displacement along the
 *   roll (EU 0x09A9DD50-0x09A9DD88). Long Roll answers 1 at those calls, so
 *   the game's own distance code runs.
 * - A hunter's damage is added up at the hunter's `+0x3B8` in `game_sub`
 *   (EU 0x09C42F00). The function asks `has_skill(hunter, 0x5B)` with the
 *   damage store in the call's delay slot (EU 0x09C43268): the call's delay
 *   is `sh $2, 0x3B8($s2)`. Hold the Line scales that value down when a
 *   monster in the hunter's area is after them.
 * - A monster's target is the hunter index in `+0x511` (`0xFF` none), its
 *   engagement a bit per hunter in `+0x503`, and its aggro `+0x554[h]` (s16,
 *   set at 9000 it stays engaged). Enrage is requested by `+0x638` bit
 *   `0x400`, which the AI checks and turns into a rage (EU 0x09AC5EE4,
 *   `jal` EU 0x09AD23D0). Provoker writes the target and asks for a rage
 *   after the monster has gone for the hunter for a while.
 * - The monster manager is behind `game_task`'s global (`+0x1220` slots);
 *   the hunter is the renderer's subject at `+0xA84`, and its index is
 *   `+0x1E6`, its area `+0x29A`.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { findRendererGlobal } from "./hitboxes.js";
import { findMonsterExterns } from "./monster-hp.js";
import { codeSegment, jumpTarget } from "./mips.js";

/** The skills the game checks: Evade Distance Up, and the damage function's HG Earplug. */
export const EVADE_SKILL = 0xbc;
export const DAMAGE_SKILL = 0x5b;
/** The damage function's `sh $2, 0x3B8($s2)` in the `has_skill` call's delay slot. */
const DAMAGE_STORE = 0xa64203b8;
const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

export interface TacticianMoves {
  /** Hook 8's calls, in order: the damage check, then the evade checks. */
  calls: HookCall[];
  externs: Record<string, number>;
}

/**
 * The tactician perks' calls and externs, or why they can't be found.
 * `hasSkill` is the EBOOT's `has_skill`, which `preparePerks` finds with the
 * Nerve perks.
 */
export function prepareTacticianMoves(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  hasSkill: number,
): TacticianMoves | string {
  const task = gameTask.ovl.reader.buf;
  const taskBase = gameTask.ovl.loadBase;
  const sub = gameSub.ovl.reader.buf;
  const subBase = gameSub.ovl.loadBase;
  // Hold the Line: the damage function's `has_skill`, with the damage store in its delay slot.
  const hold: number[] = [];
  for (let at = 0; at + 8 <= sub.length; at += 4) {
    const pc = subBase + at;
    if (word(sub, at) >>> 26 !== 0x03 || jumpTarget(word(sub, at), pc) !== hasSkill) continue;
    if (word(sub, at + 4) !== DAMAGE_STORE) continue;
    hold.push(pc);
  }
  if (hold.length !== 1) return "this game's hunter damage code doesn't match";

  // Long Roll: every `has_skill(hunter, 0xBC)` call in game_task.
  const evade: HookCall[] = [];
  for (let at = 0; at + 8 <= task.length; at += 4) {
    const pc = taskBase + at;
    if (word(task, at) >>> 26 !== 0x03 || jumpTarget(word(task, at), pc) !== hasSkill) continue;
    if (word(task, at + 4) !== ((0x09 << 26) | (5 << 16) | EVADE_SKILL)) continue;
    evade.push({ call: pc, target: hasSkill, overlay: gameTask });
  }
  if (evade.length === 0) return "this game's evade code doesn't match";
  const calls: HookCall[] = [{ call: hold[0]!, target: hasSkill, overlay: gameSub }, ...evade];

  // Provoker: the monster manager, its species table, and the renderer's hunter.
  const monsters = findMonsterExterns(task, gameTask.ovl);
  if (typeof monsters === "string") return monsters;
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const renderer = findRendererGlobal(vanillaEboot, segment);
  if (typeof renderer === "string") return renderer;

  return {
    calls,
    externs: {
      rf_perks_tactician: 1,
      rf_perks_monsters: monsters.rf_monsters!,
      rf_perks_em_chunks: monsters.rf_em_chunks!,
      rf_perks_camera: renderer,
    },
  };
}
