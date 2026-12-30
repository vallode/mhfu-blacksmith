/**
 * Blue crab blood (`monsterAi.blueCrabBlood`): the blood a carapaceon sheds
 * when it's hit is blue.
 *
 * What the game does (`game_sub.ovl`, EU addresses):
 *
 * - A hit's blood is an effect that keeps the species of the monster it came
 *   from. Its draws ask `colour(_, species)` (EU 0x09C34250) for a row of a
 *   table of RGB colours (EU 0x09CD3388, 4 bytes a row). Row 0, red, is nearly
 *   everyone's, row 2 green the insects', row 6 the Cephalos'.
 * - Row 7, a faint blue-grey, is the seven carapaceons' and no one else's:
 *   Hermitaur, Daimyo and Plum Daimyo Hermitaur, Ceanataur, Shogun and Terra
 *   Shogun Ceanataur, and Shen Gaoren.
 *
 * So the patch is that one row. Nothing else draws with it: other effects use
 * row 0 or the rows from 8 on, and a hunter's own blood is row 0, whatever
 * hits them. Carving draws no blood. Monster wounds draws its own drops, which
 * `blob/wounds.c` colours by the same option.
 */
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import { notApplied, type Report } from "../report.js";
import { findUnique } from "./mips.js";

const TITLE = "Blue crab blood";

/** The species-to-row lookup, whole: it names every species with its own colour, the carapaceons' as row 7. */
export const COLOUR_LOOKUP = [
  0x30a300ff, 0x24020057, 0x5062002e, 0x24020007, 0x24020043, 0x1062002a, 0x00000000, 0x24020049,
  0x10620027, 0x00000000, 0x24020042, 0x10620024, 0x00000000, 0x24020037, 0x10620021, 0x00000000,
  0x24020056, 0x1062001e, 0x00000000, 0x24020030, 0x1062001b, 0x00000000, 0x24020022, 0x50620019,
  0x24020006, 0x24020008, 0x10620012, 0x00000000, 0x24020038, 0x50620013, 0x24020002, 0x24020018,
  0x10620009, 0x00000000, 0x24020050, 0x10620006, 0x00000000, 0x24020013, 0x10620003, 0x00000000,
  0x10000008, 0x00001021, 0x24020002, 0x10000005, 0x00000000, 0x24020006, 0x10000002, 0x00000000,
  0x24020007, 0x03e00008, 0x00000000,
];

/** The table's rows 0 to 8, a word each: red, green, blue. */
export const BLOOD_COLOURS = [
  0x00000064, 0x000000c8, 0x00006400, 0x00ff00bf, 0x0000bfff, 0x00ffff00, 0x00000032, 0x00584040,
  0xff80909e,
];

export const CRAB_ROW = 7;
/** The navy: red 0, green 50, blue 120. `blob/wounds.c` has the same (CRAB_BLOOD). */
export const CRAB_BLUE = 0x00783200;

/** Where the blood colour table is in `game_sub`, when it and its lookup are the ones above. */
export function findBloodColours(gameSub: LoadedOverlay): number | undefined {
  const { reader, loadBase } = gameSub.ovl;
  const segment = { offset: 0, vaddr: loadBase, size: reader.buf.length & ~3 };
  const [lookup, table] = findUnique(
    reader.buf,
    segment,
    [COLOUR_LOOKUP, BLOOD_COLOURS],
    (word) => word,
  );
  return lookup == null || table == null ? undefined : table - loadBase;
}

export function patchCrabBlood(gameSub: LoadedOverlay, edits: Edits): Report {
  const table = findBloodColours(gameSub);
  if (table === undefined) {
    return notApplied(TITLE, "this game's blood colours don't match");
  }
  edits.overlay(gameSub).writeUInt32LE(CRAB_BLUE, table + CRAB_ROW * 4);
  return {
    title: TITLE,
    notes: ["Crabs bleed blue when hit."],
    lines: [],
    summary: `${TITLE}: on`,
  };
}
