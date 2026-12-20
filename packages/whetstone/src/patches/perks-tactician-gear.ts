/**
 * The tactician's gear (`guild.perks`): Weighted Knives, Remote Detonation and
 * Quick Trapper. The blob code is `blob/perks-tactician-gear.c`; this finds
 * the game's calls and state per disc.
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
 * - The bombs live in the manager's list at `manager + 0x502C` (the manager
 *   is the EBOOT global EU 0x09C18FD0, FUC 0x09C14250): each is an object
 *   with kind `+0x0C` 0x0A, subtype `+0x0D`, owner `+0x10`, area `+0x18` (not
 *   an item), active `+0x140` and set-off `+0x3C`. The placing code
 *   (EU 0x09AAB080) gives a Lg Barrel-Bomb subtype 0 or 1 (a trap 4, an
 *   Anti-Dragon Bomb 5, a Polytan Bomb 6, a JUMP Barrel-Bomb 7). A bomb at
 *   rest has `+0x3C` and `+0x76` 0. The attack code's trigger for a bomb near
 *   a hit (EU 0x09B66D50) sets the nearest matching bomb's `+0x76` and
 *   `+0x3C` to 1, which sets it off (headless on EU: `+0x3C` alone does,
 *   `+0x76` alone doesn't); its `+0xC2` is the fuse the update counts. Remote
 *   Detonation writes both for every Large Barrel-Bomb the hunter owns that
 *   isn't set off yet.
 */
import type { LoadedOverlay } from "../game/load.js";
import { findHitSite, type HookCall } from "./game-hooks.js";
import { findRendererGlobal } from "./hitboxes.js";
import { jumpTarget, type Segment, word } from "./mips.js";

/** Trap Master's activation value. */
export const TRAP_MASTER = 0xc2;
/** The barrel bombs the game excludes from Trap Master's speed-up. */
const BOMBS = [84, 85, 88, 89];
const stores = (w: number, off: number) => w >>> 26 === 0x28 && (w & 0xffff) === off;

/**
 * The EBOOT global holding the bomb manager: the base of a `lw` of the list
 * head at `+0x502C`, traced back through its own `lw` and `lui`. The bomb
 * code reads it in many places, so the commonest answer wins.
 */
function findBombManager(task: Buffer, base: number): number | null {
  const counts = new Map<number, number>();
  for (let at = 0; at + 4 <= task.length; at += 4) {
    const load = word(task, at);
    if (load >>> 26 !== 0x23 || (load & 0xffff) !== 0x502c) continue;
    const manager = (load >>> 21) & 31;
    for (let k = 1; k <= 32 && at - k * 4 >= 0; k++) {
      const inner = word(task, at - k * 4);
      if (inner >>> 26 !== 0x23 || ((inner >>> 16) & 31) !== manager) continue;
      const global = (inner >>> 21) & 31;
      const lo = ((inner & 0xffff) << 16) >> 16;
      let hi: number | null = null;
      for (let m = 1; m <= 16 && at - (k + m) * 4 >= 0; m++) {
        const lui = word(task, at - (k + m) * 4);
        if (lui >>> 26 === 0x0f && ((lui >>> 16) & 31) === global) {
          hi = (lui & 0xffff) << 16;
          break;
        }
      }
      if (hi != null) {
        const value = (hi + lo) >>> 0;
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
      break;
    }
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (!best || best[0] < base || best[0] >= 0x0a000000) return null;
  return best[0];
}

/** Whether the bomb hit trigger's `+0x76` then `+0x3C` store is on the disc. */
function hasBombHitTrigger(task: Buffer): boolean {
  for (let at = 0; at + 8 <= task.length; at += 4) {
    if (stores(word(task, at), 0x76) && stores(word(task, at + 4), 0x3c)) return true;
  }
  return false;
}

export interface TacticianGear {
  /** Hook 8's calls: the trap tool's has_skill check. */
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The track's calls and externs, or why they can't be found. */
export function prepareTacticianGear(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  hasSkill: number,
  segment: Segment,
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

  // The bomb manager, the hit trigger and the renderer's hunter.
  const manager = findBombManager(task, base);
  const trigger = hasBombHitTrigger(task);
  const renderer = findRendererGlobal(vanillaEboot, segment);
  const bombs = manager != null && trigger && typeof renderer !== "string";

  if (quick.length === 0 && !knives && !bombs) {
    return "this game's trap tool, hit or bomb code doesn't match";
  }

  const calls: HookCall[] =
    quick.length === 0 ? [] : [{ call: quick[0]!, target: hasSkill, overlay: gameTask }];
  return {
    calls,
    externs: {
      rf_perks_tactician_gear: 1,
      rf_perks_tactician_gear_quick: quick.length > 0 ? 1 : 0,
      rf_perks_tactician_gear_knives: knives ? 1 : 0,
      rf_perks_tactician_gear_bombs: bombs ? 1 : 0,
      rf_perks_tactician_gear_bomb_manager: bombs ? manager! : 0,
      rf_perks_tactician_gear_camera: bombs ? (renderer as number) : 0,
      rf_perks_tactician_gear_calls: calls.length,
    },
  };
}
