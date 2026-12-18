/**
 * Guild perks, Bare Isle (`guild.perks`): hunting with no armor on. The blob
 * code is `blob/perks-bare-isle.c`, on calls of hook 8; this finds the game's
 * checks per disc.
 *
 * What the game does (EU, from the decrypted EBOOT and `game_task.ovl`; the
 * JP (FUC) code matches the signatures below at other addresses):
 *
 * - The hunter's armor is five 12-byte records at the hunter's +0x4F4, each
 *   piece's ID a u16 at +2 (0 empty); the weapon is a sixth record before
 *   them and doesn't matter. The roll's invincibility is the u16 at +0x35E.
 * - `has_skill(hunter, skill)` (EU 0x088D6A1C) scans the hunter's six active
 *   skill bytes at +0x676. The game's own code asks it for Runner (0xA8) in
 *   the stamina code, Adrenaline +1 (0xA3) in the potential code and Evade +2
 *   (0xA2) in the roll's code; answering those calls is the grant. The
 *   stamina code's two Runner calls (EU 0x09A6A2F0 and 0x09A6A40C) have a nop
 *   in their own delay slot, their `$a1` set earlier at 0x09A6A2B4 and
 *   0x09A6A3D8 in the delay slot of a branch-likely, so the skill is read
 *   from the nearest earlier write of `$a1` for those.
 * - The roll's invincibility (EU 0x09A8B618) sets +0x35E to its base frames
 *   plus 6 with Evade +2, 4 with Evade +1, 0 without. It's called with base
 *   0x10 or 6 from five places.
 *
 * Our calls of hook 8, in order: the `has_skill` calls for 0xA8, 0xA3 and
 * 0xA2, then the calls to the roll's code. The blob answers the first 1 for
 * an owned perk while the hunter is unarmored, and after making the roll's
 * call raises the timer to base + 8 for Skin and Bone (a true Evade +3).
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall, HookSites } from "./game-hooks.js";
import {
  ADDIU,
  findUnique,
  imm,
  jalsTo,
  JR_RA,
  masked,
  maskImmediates,
  ORI,
  R,
  rs,
  rt,
  type Segment,
  word,
  writesReg,
} from "./mips.js";

/** `has_skill(hunter, skill)` (EU 0x088D6A1C), immediates masked. */
export const HAS_SKILL_SIGNATURE = masked([
  0x30a300ff, 0x00002821, 0x00851021, 0x90420676, 0x54430003, 0x24a50001, 0x10000005, 0x24020001,
  0x28a20006, 0x5440fff9, 0x00851021, 0x00001021, 0x03e00008, 0x00000000,
]);

/**
 * The roll's invincibility (EU 0x09A8B618), immediates masked: Evade +2 adds
 * 6 to its base frames, Evade +1 adds 4.
 */
export const ROLL_SIGNATURE = masked([
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x30b1ffff, 0x00808021, 0x0e235a87, 0x240500a2,
  0x304400ff, 0x24030001, 0x54830004, 0x02002021, 0x26230006, 0x10000009, 0x3071ffff,
]);

/** The skills the Bare Isle perks grant: Runner, Adrenaline +1 and Evade +2. */
export const BARE_ISLE_SKILLS: readonly number[] = [0xa8, 0xa3, 0xa2];

export interface BareIsle {
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The roll's invincibility code and its calls, or why they can't be found. */
export function findRollCalls(gameTask: LoadedOverlay): HookCall[] | string {
  const game = gameTask.ovl.reader.buf;
  const gameCode = { offset: 0, vaddr: gameTask.ovl.loadBase, size: game.length };
  const [roll] = findUnique(game, gameCode, [ROLL_SIGNATURE], maskImmediates);
  if (roll == null) return "this game's roll invincibility code doesn't match";
  const calls = jalsTo(game, gameCode, roll);
  if (calls.length === 0) return "this game's roll invincibility code isn't called";
  return calls.map((call) => ({ call, target: roll, overlay: gameTask }));
}

/** The Bare Isle perks' calls and externs, or why they can't be found. */
export function prepareBareIsle(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  sites: HookSites,
): BareIsle | string {
  const { segment } = sites;
  const [hasSkill] = findUnique(vanillaEboot, segment, [HAS_SKILL_SIGNATURE], maskImmediates);
  if (hasSkill == null) return "this game's skill check doesn't match";

  const game = gameTask.ovl.reader.buf;
  const gameBase = gameTask.ovl.loadBase;
  const gameCode = { offset: 0, vaddr: gameBase, size: game.length };
  // The roll's calls: the blob makes each, then raises the timer for Skin and Bone.
  const rollCalls = findRollCalls(gameTask);
  if (typeof rollCalls === "string") return rollCalls;

  // The has_skill calls that ask one of our skills. The skill is usually the
  // `li $a1` in the call's delay slot; the EU stamina code's two Runner
  // calls have a nop there, so for those the skill comes from the nearest
  // earlier write of $a1, taken only as another `li`.
  const skills = new Set<number>();
  const skillCalls: HookCall[] = [];
  /** `li $a1, skill` (`addiu` or `ori`), or null. */
  const liSkill = (w: number): number | null =>
    (w >>> 26 === ADDIU || w >>> 26 === ORI) && rs(w) === 0 && rt(w) === R.a1 ? imm(w) : null;
  /**
   * The skill the `has_skill` call at `call` asks, or null: the `li $a1` in
   * its delay slot, or the nearest earlier write of `$a1` in the same
   * function, which must be another `li`.
   */
  const askedSkill = (buf: Buffer, code: Segment, call: number): number | null => {
    const at = (vaddr: number) => word(buf, code.offset + (vaddr - code.vaddr));
    const delay = liSkill(at(call + 4));
    if (delay != null) return delay;
    for (let vaddr = call - 4; vaddr >= code.vaddr; vaddr -= 4) {
      const w = at(vaddr);
      const li = liSkill(w);
      if (li != null) return li;
      // Out of this function: its own prologue, or the return ending the one before.
      if (w === JR_RA || (w >>> 16 === 0x27bd && (w & 0x8000) !== 0)) return null;
      if (writesReg(w, R.a1)) return null;
    }
    return null;
  };
  const addSkills = (buf: Buffer, code: Segment, overlay?: LoadedOverlay) => {
    for (const call of jalsTo(buf, code, hasSkill)) {
      const skill = askedSkill(buf, code, call);
      if (skill == null || !BARE_ISLE_SKILLS.includes(skill)) continue;
      skills.add(skill);
      skillCalls.push({ call, target: hasSkill, ...(overlay ? { overlay } : {}) });
    }
  };
  addSkills(vanillaEboot, segment);
  addSkills(game, gameCode, gameTask);
  if (BARE_ISLE_SKILLS.some((skill) => !skills.has(skill))) {
    return "this game's stamina, potential or evade skill checks don't match";
  }

  return {
    calls: [...skillCalls, ...rollCalls],
    externs: {
      rf_has_skill: hasSkill,
      rf_roll: rollCalls[0]!.target,
      rf_perks_bare_isle: 1,
      rf_perks_bare_isle_skills: skillCalls.length,
      rf_perks_bare_isle_rolls: rollCalls.length,
    },
  };
}

/** The externs a disc without the Bare Isle code needs: the perks stay off. */
export const BARE_ISLE_OFF: Record<string, number> = {
  rf_has_skill: 0,
  rf_roll: 0,
  rf_perks_bare_isle: 0,
  rf_perks_bare_isle_skills: 0,
  rf_perks_bare_isle_rolls: 0,
};
