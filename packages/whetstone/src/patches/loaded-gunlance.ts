/**
 * Loaded Gunlance (`weapons.loadedGunlance`): a Gunlance starts a quest with
 * its shells loaded.
 *
 * What the game does (`game_task`, EU addresses; the patch finds the code by
 * its words on each disc):
 *
 * - A hunter's shells are the byte at `+0x67C`, and how many the Gunlance
 *   holds the one at `+0x67D`. Both are a Bowgun's shots and clip too.
 * - The hunter's `vfunc_40` (EU 0x09A654F0) puts a hunter into a quest, by
 *   the byte at `+0x2A4`: 0 as the quest starts, 1 from another area, 2 and 3
 *   after a faint. Only 0 writes the two: it zeroes both, then for a
 *   Gunlance (weapon class 9, `+0x1E8`) works out what it holds from the
 *   shelling (`+0x5F5` % 3: Normal 5, Long 2, Spread 3), with one more for
 *   Capacity Up (skill 0xAA, "Load Up" to many players), and stores it to
 *   `+0x67D`. The shells stay 0.
 * - A reload (EU 0x09BB3FA8) copies `+0x67D` to `+0x67C`, and a shot takes
 *   one.
 *
 * Capacity Up's branch ends by reading back the halfword it has just stored,
 * which is in `$v0` already. That word becomes the store to the shells, and
 * the branch without the skill, which skipped it, lands on it.
 */
import { OVL_HEADER_SIZE } from "mhfu-extract/src/container/ovl.js";
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import { notApplied, type Report } from "../report.js";
import { findAll, maskCall } from "./mips.js";

const TITLE = "Loaded Gunlance";

/**
 * A Gunlance's part of `vfunc_40` (EU 0x09A65830), from the shelling's
 * `div` by 3 to the store of what it holds, with its one call, to
 * `has_skill`, masked.
 */
export const GUNLANCE = [
  0x24020003, 0x24030002, 0x0082001a, 0x00002010, 0x50830009, 0xa6020646, 0x24020001, 0x50820006,
  0xa6030646, 0x50800003, 0x24020005, 0x10000003, 0x02002021, 0xa6020646, 0x02002021, 0x0c000000,
  0x240500aa, 0x304300ff, 0x24020001, 0x54620005, 0x86020646, 0x86020646, 0x24420001, 0xa6020646,
  0x86020646, 0x1000000e, 0xa202067d,
];
/** In words from its start: `bnel v1,v0`, taken without Capacity Up; and the read back of what was stored. */
export const WITHOUT_SKILL = 19;
export const READ_BACK = 24;
/** `bnel v1,v0` to the read back's word rather than the one after it. */
const TO_READ_BACK = 0x54620004;
/** `sb v0,0x67c(s0)`: the shells. */
const LOAD_SHELLS = 0xa202067c;

/** Has a Gunlance start a quest loaded, in `game_task`; null if it did, else why not. */
export function patchLoadedGunlance(gameTask: LoadedOverlay, edits: Edits): string | null {
  const file = gameTask.ovl.reader.buf;
  const [at, second] = findAll(file, GUNLANCE, OVL_HEADER_SIZE, file.length, maskCall);
  if (at === undefined) return "game_task's Gunlance setup doesn't match";
  if (second !== undefined) return "game_task's Gunlance setup is there twice";
  const out = edits.overlay(gameTask);
  out.writeUInt32LE(TO_READ_BACK, at + WITHOUT_SKILL * 4);
  out.writeUInt32LE(LOAD_SHELLS, at + READ_BACK * 4);
  return null;
}

export function loadedGunlanceReport(problem: string | null): Report {
  if (problem) return notApplied(TITLE, problem);
  return {
    title: TITLE,
    notes: ["A Gunlance starts a quest with all its shells loaded, Capacity Up's one included."],
    lines: [],
    summary: `${TITLE}: on`,
  };
}
