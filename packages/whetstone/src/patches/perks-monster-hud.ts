/**
 * The Bestiary's monster HUD perks (`guild.perks`): Sighting, Tracks and
 * Captor. `blob/perks-monster-hud.c` answers two kinds of hook 8 call:
 *
 * - The map's per-monster test (EU 0x08844578), which each map view calls
 *   once per monster. The blob answers 1 for a species whose Sighting or
 *   Tracks is owned, so its icon shows as if Psychoserum had been drunk.
 *   Its three callers are the map views (EU 0x08843100, 0x088437E4 and
 *   0x08843F28); all are hooked, so whichever the game draws shows it.
 * - The capture icon's Capture Guru check, `has_skill(hunter, 0x5A)` inside
 *   the map icon's colour routine (EU 0x08844A78; the call at 0x08844B90).
 *   The routine only reaches it once the game's own capture check
 *   (`0x09AD8358`, from game_task) said the monster can be captured, so
 *   answering 1 makes its icon pulse for the species, as the skill does.
 *   The routine keeps the monster in `$s0`, which the hook's call stub hands
 *   over.
 *
 * Only EBOOT code is needed; the quest's clock and the monster's fields are
 * read where they are. The JP (FUC) disc matches the signatures below at
 * its own addresses.
 */
import type { HookCall } from "./game-hooks.js";
import { findUnique, jumpTarget, maskImmediates, type Segment } from "./mips.js";
import { MAP_SHOWS_SIGNATURE } from "./monster-hp.js";

/** The map views that call the map's test: the blob's `MAP_CALLS`. */
export const MONSTER_HUD_MAP_CALLS = 3;

/**
 * The capture icon's check (EU 0x08844B74), immediate fields zeroed:
 * `jal is_capturable; nop; andi v1,v0,0xff; li v0,1; bnel v1,v0,
 * (the HUD state); lbu v0,0x5e7(s1); lw a0,0x530(s1); jal has_skill;
 * li a1,0x5A; andi v0,v0,0xff; beqz v0,(the normal colour)`.
 */
export const CAPTOR_SIGNATURE = [
  0x0c000000, 0x00000000, 0x30430000, 0x24020000, 0x54620000, 0x92220000, 0x8e240000, 0x0c000000,
  0x24050000, 0x30420000, 0x10400000, 0x00000000,
];
/** The words that pin it beyond the masked signature: the HUD's state, hunter and the skill. */
const CAPTOR_WORDS: readonly [number, number][] = [
  [0x14, 0x922205e7], // lbu v0, 0x5e7(s1): the HUD's reveal state
  [0x18, 0x8e240530], // lw a0, 0x530(s1): the hunter
  [0x20, 0x2405005a], // li a1, 0x5A: Capture Guru's tree id
];
/** Where the window's `jal has_skill` is. */
const CAPTOR_CALL = 0x1c;

/** The blob's calls and externs for the track, or why they can't be found. */
export interface MonsterHud {
  calls: HookCall[];
  externs: Record<string, number>;
}

export function prepareMonsterHud(vanillaEboot: Buffer, segment: Segment): MonsterHud | string {
  const [mapShows] = findUnique(vanillaEboot, segment, [MAP_SHOWS_SIGNATURE]);
  const [captor] = findUnique(vanillaEboot, segment, [CAPTOR_SIGNATURE], maskImmediates);
  const mismatch = "this EBOOT's monster map code doesn't match";
  if (mapShows == null || captor == null) return mismatch;
  const at = segment.offset + (captor - segment.vaddr);
  const word = (offset: number) => vanillaEboot.readUInt32LE(at + offset);
  if (CAPTOR_WORDS.some(([offset, w]) => word(offset) !== w)) return mismatch;
  const seesCall = word(CAPTOR_CALL);
  if (seesCall >>> 26 !== 0x03) return mismatch;
  const sees = jumpTarget(seesCall, captor + CAPTOR_CALL);

  // The map views' calls to the test: each one is a hook site.
  const mapCalls: number[] = [];
  for (let offset = segment.offset; offset + 4 <= segment.offset + segment.size; offset += 4) {
    const w = vanillaEboot.readUInt32LE(offset);
    if (w >>> 26 !== 0x03) continue;
    const call = segment.vaddr + (offset - segment.offset);
    if (jumpTarget(w, call) === mapShows) mapCalls.push(call);
  }
  if (mapCalls.length !== MONSTER_HUD_MAP_CALLS) return mismatch;

  return {
    externs: { rf_perks_monster_hud: 1 },
    calls: [
      ...mapCalls.map((call) => ({ call, target: mapShows })),
      { call: captor + CAPTOR_CALL, target: sees },
    ],
  };
}
