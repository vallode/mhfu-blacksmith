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
 *   (0xA2) in the roll's code; answering those calls is the grant.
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
import { findUnique, jumpTarget, maskImmediates } from "./mips.js";

const masked = (words: readonly number[]) => words.map(maskImmediates);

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

/** The `jal`s to `target` in `buf` (code loaded at `base`, from file offset `from`): their offsets. */
function callsTo(buf: Buffer, base: number, target: number, from = 0, size = buf.length): number[] {
  const calls: number[] = [];
  for (let at = from; at + 4 <= from + size; at += 4) {
    const word = buf.readUInt32LE(at);
    if (word >>> 26 === 0x03 && jumpTarget(word, base + (at - from)) === target) calls.push(at);
  }
  return calls;
}

export interface BareIsle {
  calls: HookCall[];
  externs: Record<string, number>;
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
  const [roll] = findUnique(
    game,
    { offset: 0, vaddr: gameBase, size: game.length },
    [ROLL_SIGNATURE],
    maskImmediates,
  );
  if (roll == null) return "this game's roll invincibility code doesn't match";

  // The has_skill calls that ask one of our skills (the skill in the delay slot).
  const skills = new Set<number>();
  const skillCalls: HookCall[] = [];
  const addSkills = (
    buf: Buffer,
    calls: readonly number[],
    vaddrOf: (offset: number) => number,
    overlay?: LoadedOverlay,
  ) => {
    for (const at of calls) {
      const delay = buf.readUInt32LE(at + 4);
      const skill = delay & 0xffff;
      if ((delay & 0xffff0000) !== 0x24050000 || !BARE_ISLE_SKILLS.includes(skill)) continue;
      skills.add(skill);
      skillCalls.push({ call: vaddrOf(at), target: hasSkill, ...(overlay ? { overlay } : {}) });
    }
  };
  addSkills(
    vanillaEboot,
    callsTo(vanillaEboot, segment.vaddr, hasSkill, segment.offset, segment.size),
    (at) => segment.vaddr + (at - segment.offset),
  );
  addSkills(
    game,
    callsTo(game, gameBase, hasSkill, 0, game.length),
    (at) => gameBase + at,
    gameTask,
  );
  if (BARE_ISLE_SKILLS.some((skill) => !skills.has(skill))) {
    return "this game's stamina, potential or evade skill checks don't match";
  }

  // The roll's calls: the blob makes each, then raises the timer for Skin and Bone.
  const rollCalls = callsTo(game, gameBase, roll, 0, game.length);
  if (rollCalls.length === 0) return "this game's roll invincibility code isn't called";

  return {
    calls: [
      ...skillCalls,
      ...rollCalls.map((at) => ({ call: gameBase + at, target: roll, overlay: gameTask })),
    ],
    externs: {
      rf_has_skill: hasSkill,
      rf_roll: roll,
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
