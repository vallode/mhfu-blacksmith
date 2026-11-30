/**
 * The Guild perks' Felyne track: the Comrade's Bell, the comrade's Attack and
 * Defense, and the Kitchen's three steps. The blob code is
 * `blob/perks-felyne.c`, on four calls of hook 8; this finds them per disc.
 *
 * What the game does (EU; the JP (FUC) disc's code matches the signatures,
 * at other addresses):
 *
 * - The meal's per-chef roll is in `game_sub.ovl` (EU 0x09C1DBA0), which is
 *   loaded in town and in a quest (the callers are in `lobby_task` and
 *   `game_task`). For each working chef it works out a chance from the
 *   chef's type and level, then calls the EBOOT's `rand()` (EU 0x088900C4)
 *   and triggers the skill when chance >= rand() % 10000. The `jal rand` is
 *   the hook: answering it with a smaller roll scales the chance.
 * - A comrade's stats are refreshed in `game_task` (EU 0x09A869C8 attack,
 *   0x09A86C10 defense). It asks `has_skill(owner, 0xC0)` and adds 0x28
 *   (+40) to the attack, and `has_skill(owner, 0xC1)` and adds 0x3C (+60) to
 *   the defense. Answering those with 1 is the hook.
 * - When a comrade's faint is checked (EU 0x09A87118), it calls the
 *   EBOOT's animation check (EU 0x08864348) on its downed motion (comrade
 *   + 0x324 == 0x44C) and, on a non-zero answer, clears the fainted flag
 *   (+0x15CB) and the revive latch (+0x15D0). Answering that check with 1
 *   for a comrade (its species, +0x1E8, is 0x0C) ends the faint then.
 *
 * The calls go after the Nerve calls (`perks.ts`), so `rf_perks_felyne_site`
 * is their first site. If any signature is missing the track stays out and
 * the caller sets `rf_perks_felyne` to 0.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { findUnique, jumpTarget, maskImmediates } from "./mips.js";

const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

/**
 * The meal's per-chef roll (EU 0x09C1DBA0), masked: the prologue, the five
 * result bytes cleared, then the first chef's record and type looked up.
 */
export const KITCHEN_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb30000, 0xafb20000, 0xafb10000, 0xafb00000, 0xa0800000, 0xa0800000,
  0xa0800000, 0xa0800000, 0xa0800000, 0x00809021, 0x00008821, 0x00008021, 0x02402021, 0x0c000000,
  0x02202821, 0x30440000, 0x24030000, 0x54830000, 0x26310000, 0x3c030000, 0x8c630000, 0x3c010000,
  0x34210000, 0x00701821, 0x00611821, 0x80650000,
];
/** The roll's `jal rand`, from the function's start. */
const KITCHEN_CALL = 0x138;
/** Words around it that pin the chance and the compare: chance < rand() % 10000 activates. */
const KITCHEN_WORDS = [
  [0x134, 0x24050001],
  [0x13c, 0x3053ffff],
  [0x140, 0x3045ffff],
  [0x14c, 0x3263ffff],
  [0x158, 0x0064182a],
  [0x15c, 0x14600004],
  [0x16c, 0xa06400d8],
] as const;

/** The comrade's attack refresh (EU 0x09A869C8), masked around its `jal has_skill(owner, 0xC0)`. */
export const COMRADE_ATTACK_SIGNATURE = [
  0x54620000, 0x8e240000, 0x82230000, 0x00031080, 0x00431021, 0x00021040, 0x02028021, 0x8e240000,
  0x0c000000, 0x24050000, 0x30430000, 0x24020000, 0x54620000, 0x8e240000, 0x26100000, 0x8e240000,
];
/** The comrade's defense refresh (EU 0x09A86C10), masked the same way for `has_skill(owner, 0xC1)`. */
export const COMRADE_DEFENSE_SIGNATURE = [
  0x00000000, 0x45020000, 0x8e240000, 0x7c041620, 0x18400000, 0x00000000, 0x26100000, 0x8e240000,
  0x0c000000, 0x24050000, 0x30430000, 0x24020000, 0x54620000, 0x8e240000, 0x26100000, 0x8e240000,
];
/** Where their `jal has_skill` is, in words from each window's start. */
const COMRADE_CALL = 8;
/** The skill each asks and the bonus its answer adds. */
const COMRADE = [
  { skill: 0x240500c0, bonus: 0x26100028 },
  { skill: 0x240500c1, bonus: 0x2610003c },
] as const;

/** The comrade faint's downed-motion check (EU 0x09A87118), masked around its `jal`. */
export const COMRADE_FAINT_SIGNATURE = [
  0x24030000, 0x54830000, 0x8fbf0000, 0x96040000, 0x24030000, 0x14830000, 0x00000000, 0x3c020000,
  0x44820000, 0x26040000, 0x0c000000, 0x00002821, 0x10400000, 0x00000000, 0xa2000000, 0xa2000000,
];
/** Where its `jal` is, in words from the window's start. */
const FAINT_CALL = 10;
/** The downed state, motion and the flags the game clears on the answer. */
const FAINT_WORDS = [
  [-44, 0x908415d0],
  [-28, 0x96040324],
  [-24, 0x2403044c],
  [0x10, 0xa20015cb],
  [0x14, 0xa20015d0],
] as const;

export interface Felyne {
  externs: Record<string, number>;
  /** Its calls of hook 8: the Kitchen roll's rand(), then attack, defense and the faint check. */
  calls: HookCall[];
}

/** The Felyne track's calls, or why they can't be found on this disc. */
export function prepareFelyne(
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  hasSkill: number,
): Felyne | string {
  const sub = gameSub.ovl.reader.buf;
  const subBase = gameSub.ovl.loadBase;
  const subAt = (vaddr: number) => vaddr - subBase;
  const [meal] = findUnique(
    sub,
    { offset: 0, vaddr: subBase, size: sub.length },
    [KITCHEN_SIGNATURE],
    maskImmediates,
  );
  if (meal == null) return "this game's Kitchen roll doesn't match";
  const mealAt = subAt(meal);
  if (KITCHEN_WORDS.some(([offset, w]) => word(sub, mealAt + offset) !== w)) {
    return "this game's Kitchen roll doesn't match";
  }
  const roll = word(sub, mealAt + KITCHEN_CALL);
  if (roll >>> 26 !== 0x03) return "this game's Kitchen roll doesn't match";
  const rand = jumpTarget(roll, meal + KITCHEN_CALL);

  const task = gameTask.ovl.reader.buf;
  const taskBase = gameTask.ovl.loadBase;
  const taskAt = (vaddr: number) => vaddr - taskBase;
  const [attack, defense, faint] = findUnique(
    task,
    { offset: 0, vaddr: taskBase, size: task.length },
    [COMRADE_ATTACK_SIGNATURE, COMRADE_DEFENSE_SIGNATURE, COMRADE_FAINT_SIGNATURE],
    maskImmediates,
  );
  const mismatch = "this game's comrade code doesn't match";
  if (attack == null || defense == null || faint == null) return mismatch;
  const comradeCalls: HookCall[] = [];
  for (const [k, window] of [attack, defense].entries()) {
    const call = window + COMRADE_CALL * 4;
    const at = taskAt(call);
    if (word(task, at) >>> 26 !== 0x03) return mismatch;
    if (jumpTarget(word(task, at), call) !== hasSkill) return mismatch;
    if (word(task, at + 4) !== COMRADE[k]!.skill) return mismatch;
    if (word(task, at + 0x18) !== COMRADE[k]!.bonus) return mismatch;
    comradeCalls.push({ call, target: hasSkill, overlay: gameTask });
  }
  const faintCall = faint + FAINT_CALL * 4;
  const faintAt = taskAt(faintCall);
  if (word(task, faintAt) >>> 26 !== 0x03) return mismatch;
  if (FAINT_WORDS.some(([offset, w]) => word(task, faintAt + offset) !== w)) return mismatch;
  const faintTarget = jumpTarget(word(task, faintAt), faintCall);

  return {
    externs: {},
    calls: [
      { call: meal + KITCHEN_CALL, target: rand, overlay: gameSub },
      ...comradeCalls,
      { call: faintCall, target: faintTarget, overlay: gameTask },
    ],
  };
}
