/**
 * Online play (`online.play`): the disc keeps the game's network, and plays
 * only with other Whetstone discs on Whetstone's ad hoc server
 * (`docs/online-play.md`).
 *
 * - The product code the game brings the network up with (EU 0x089B2840,
 *   "ULES01213", read only by its `begin(1, product)`) becomes
 *   `WHETSTONE_PRODUCT`, so an ad hoc server keeps Whetstone discs apart
 *   from the game's own: they never meet a disc without Whetstone's changes.
 * - Village ghosts (`village-ghosts.ts`) and the Online Gathering Hall
 *   (`hall-marks.ts`) each scan first, and go on only where the scan lists
 *   Whetstone's beacon group, which only `apps/adhoc-server` lists.
 *
 * Online is kept only when both go in with the START menu entry (the row
 * that turns ghosts on); otherwise the disc is offline, as every other is.
 */
import type { Edits } from "../edits.js";
import type { GameData } from "../game/load.js";
import type { Report } from "../report.js";
import { codeSegment } from "./mips.js";

const PRODUCT = 0x089b2840;
const GAME_PRODUCT = "ULES01213";
/** "WHST" and a version: a disc of one version only meets discs of the same version. */
export const WHETSTONE_PRODUCT = "WHST00001";

/**
 * Where the game's product code is in the EBOOT, or why it isn't: checked
 * before online play's parts are linked, so a disc it doesn't match gets none.
 */
export function findProduct(game: GameData): number | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segment.offset + (PRODUCT - segment.vaddr);
  if (game.eboot.toString("latin1", at, at + 9) !== GAME_PRODUCT)
    return "the product code doesn't match";
  return at;
}

/** Writes Whetstone's product code over the game's, at `findProduct`'s offset. */
export function patchProduct(edits: Edits, at: number): void {
  edits.eboot().write(WHETSTONE_PRODUCT, at, "latin1");
}

/** The discs online play is known on: EU's only, for now. */
export function onlineRegion(region: GameData["region"]): boolean {
  return region === "eu";
}

/** On another disc: online play isn't one of its options, and it's offline. */
export function onlineElsewhereReport(): Report {
  return {
    title: "Online play",
    notes: ["Online play is for the EU disc only, for now: this disc is offline."],
    lines: [],
    summary: "Online play: EU disc only",
  };
}

export function onlineReport(): Report {
  return {
    title: "Online play",
    notes: [
      `The network is kept, as ${WHETSTONE_PRODUCT}: Online in the START menu's Whetstone window and the Online Gathering Hall work only on Whetstone's ad hoc server (adhoc.vallode.com), with other Whetstone discs of this version.`,
    ],
    lines: [],
    summary: "Online play: Whetstone's server only",
  };
}
