/**
 * Guild perks' gates (`guild.perks`): the counts the tree's conditions read,
 * made real on a normal disc (before, only the design board made them up).
 * The blob code is `blob/perks-gates.c`; this finds the game's cleared-quest
 * test per disc.
 *
 * What the game does (EU, from the EBOOT; the JP (FUC) disc's code matches
 * the signature below, at another address):
 *
 * - `quest_cleared(save, id)` (EU 0x0884FE80) turns a quest ID into its bit
 *   in the save's cleared-quest bitfield (64 bytes at save + 0x4428) through
 *   the game's quest-flag table, and returns 1 when the bit is set. Its
 *   argument is the save struct the blob has; the bitfield offset is the
 *   `lw $4, 0x4428($2)` the signature checks.
 * - The game's Hunter Rank routine (EU 0x0884FCB0) is just this test for
 *   eight urgent quests, highest first, returning 0-8; a caller adds 1
 *   (`apps/blacksmith/src/lib/hunter-rank.ts`, `save-worker.js`). The blob
 *   runs the same list over `quest_cleared`, so HR is the game's own.
 * - The Village Elder's key quests are cleared per star by the star's
 *   urgent quest (`data/quests/village.json`'s `urgent` entries): clearing
 *   one proves the key quests it needed were done. The blob's table has the
 *   Village urgents by star; a cleared 5★ urgent means Village 5★'s key
 *   quests are done.
 * - The rest are read at `RF_HOOK_REWARDS`, whose `arg` is the quest object
 *  : its `+0x68` is the loaded header's
 *   `+0x4C`, where the quest type is the u32 at +0 (key quests are bit 26,
 *   `key-quests.ts`), the quest ID the u16 at +0x18, and the map the u8 at
 *   +0x1C. The save's Item Box is 1000 four-byte slots at +0x3428, and its
 *   equipped armour the five 12-byte records from +0x4CC (ID at +2).
 */
import type { HookCall } from "./game-hooks.js";
import { codeSegment, findUnique, masked, maskImmediates, word, type Segment } from "./mips.js";

/**
 * `quest_cleared(save, id)` (EU 0x0884FE80), every immediate masked. The
 * `lw $4, 0x4428($2)` that reads the save's cleared bits is checked apart.
 */
export const CLEARED_SIGNATURE = masked([
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0c000000, 0x00808021, 0x304300ff, 0x3402ffff, 0x50620000,
  0x00001021, 0x7c627940, 0x00021080, 0x00501021, 0x8c444428,
]);
/** Where the signature's `lw $4, 0x4428($2)` is, in bytes. */
const CLEARED_BITS = 0x30;

export interface Gates {
  externs: Record<string, number>;
  calls: HookCall[];
}

export const CLEARED_MISMATCH = "this EBOOT's cleared-quest code doesn't match";

/** Whether `CLEARED_SIGNATURE`'s match at `cleared` reads the save's cleared bits. */
export const readsClearedBits = (eboot: Buffer, segment: Segment, cleared: number): boolean =>
  word(eboot, segment.offset + (cleared - segment.vaddr) + CLEARED_BITS) === 0x8c444428;

/** The gates' externs, or why they can't be found. */
export function prepareGates(vanillaEboot: Buffer): Gates | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return CLEARED_MISMATCH;
  const [cleared] = findUnique(vanillaEboot, segment, [CLEARED_SIGNATURE], maskImmediates);
  if (cleared == null || !readsClearedBits(vanillaEboot, segment, cleared)) return CLEARED_MISMATCH;
  return {
    externs: { rf_gates_cleared: cleared, rf_perks_gates: 1 },
    calls: [],
  };
}
