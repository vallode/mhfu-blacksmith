/**
 * The climate perks (`guild.perks`): Desert, Volcano and Snowy Mountains
 * Native, blob code (`blob/perks-climate.c`) on the HUD hook. This finds the
 * quest's map per disc and hands it to the blob; the Acclimation perks are
 * not built (see the blob's comment).
 *
 * What the game does (EU, from live RAM; the JP (FUC) disc's code matches
 * the same signatures):
 *
 * - The stage manager is the global `*0x09A4F060`; its u32 `+0x284` is the
 *   quest's map ID (0 in town, 3/17 Desert day/night, 5/19 Volcano, 11/21
 *   Snowy Mountains, 23 its peak). Its set-up stores the manager in that
 *   global (`lui v0, hi; sw a0, lo(v0)`), the same code `photo.ts` finds
 *   for the rain.
 * - The hunter's `+0x55C` is the area's climate class, `+0x67C` its current
 *   strength and `+0x67D` the strength a drink gave it. The per-map climate
 *   handlers compare the current strength with the target and only then pick
 *   a climate action; at 0 they take their neutral exit. The HUD holds the
 *   hunter at `+0x530`.
 */
import { AMBIENT_SET_SIGNATURE } from "./photo.js";
import { codeSegment, findUnique, hiLo } from "./mips.js";

const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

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
