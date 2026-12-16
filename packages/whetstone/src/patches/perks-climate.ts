/**
 * The climate perks (`guild.perks`): the stage manager shared by the climate
 * tracks. This finds the quest's map manager per disc and hands it to the
 * blob. Desert, Volcano and Snowy Mountains Native are not built for now:
 * their heat and cold effect isn't known (see `blob/perks-climate.c`). The
 * Acclimation perks are in `perks-acclimation.ts`.
 *
 * What the game does (EU, from live RAM; the JP (FUC) disc's code matches
 * the same signatures):
 *
 * - The stage manager is the global `*0x09A4F060`; its u32 `+0x284` is the
 *   quest's map ID (0 in town, 3/17 Desert day/night, 27 Old Desert, 5/19
 *   Volcano day/night, 29 Old Volcano, 11/21 Snowy Mountains day/night, 23
 *   its peak). Its set-up stores the manager in that global (`lui v0, hi; sw
 *   a0, lo(v0)`), the same code `photo.ts` finds for the rain.
 */
import { AMBIENT_SET_SIGNATURE } from "./photo.js";
import { codeSegment, findUnique, hiLo, word } from "./mips.js";

export interface Climate {
  calls: [];
  externs: Record<string, number>;
}

/** The blob's externs for the climate perks, or why they can't be found. */
export function prepareClimate(vanillaEboot: Buffer): Climate | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [set] = findUnique(vanillaEboot, segment, [AMBIENT_SET_SIGNATURE]);
  if (set == null) return "this EBOOT's stage manager doesn't match";
  const at = segment.offset + (set - segment.vaddr);
  // The set-up's `lui v0, hi` then `sw a0, lo(v0)`.
  const stage = hiLo(word(vanillaEboot, at), word(vanillaEboot, at + 4));
  return { calls: [], externs: { rf_stage: stage, rf_perks_climate: 1 } };
}
