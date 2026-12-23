/**
 * Lao-Shan Lung, Ashen Lao-Shan Lung and Shen Gaoren can be slain anywhere, on
 * every disc: there's no option. docs/sieges.md.
 *
 * What the game does (`game_task`, the monsters' answer to a hit; EU
 * addresses, read statically): a hit that leaves one of them under 1000
 * health outside area 12, the Fortress's last, puts it back to 1000. Lao-Shan
 * Lung and Ashen (emID 7, 50) at 0x09AC7E78, Shen Gaoren (55), on the
 * Fortress's map only, at 0x09AC7EF4: `lh v0, health; slti at, v0, 1000;
 * beqz at, +3; nop; li v0, 1000; sh v0, health`.
 *
 * The four words between the load and the store go, so the health is stored
 * as it was. FUComplete does the same with the same words as they load (its
 * "Lao/Shen cap removal", a setting, off as it ships), so on its disc either
 * way the words are these.
 */
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import { notApplied, type Report } from "../report.js";

const TITLE = "Siege monsters can be slain anywhere";

export const CAP = [
  0x86a202e4, // lh v0, 0x2E4(s5): its health
  0x284103e8, // slti at, v0, 1000
  0x10200003, // beqz at, past the store
  0x00000000,
  0x240203e8, // li v0, 1000
  0xa6a202e4, // sh v0, 0x2E4(s5)
] as const;
/** From Lao-Shan Lung's to Shen Gaoren's, on every disc. */
export const CAP_STEP = 0x7c;

/** Takes both caps out; where they were (load addresses of their first word), or why not. */
export function patchSiegeCap(gameTask: LoadedOverlay, edits: Edits): number[] | string {
  const { reader, loadBase } = gameTask.ovl;
  const file = reader.buf;
  const found: number[] = [];
  for (let at = 0; at + CAP.length * 4 <= file.length; at += 4) {
    if (CAP.every((word, k) => file.readUInt32LE(at + k * 4) === word)) found.push(at);
  }
  if (found.length !== 2 || found[1]! - found[0]! !== CAP_STEP) {
    return "game_task's code for it doesn't match";
  }
  const out = edits.overlay(gameTask);
  for (const at of found) out.fill(0, at + 4, at + 20);
  return found.map((at) => loadBase + at);
}

export function siegeCapReport(result: number[] | string): Report {
  if (typeof result === "string") return notApplied(TITLE, result);
  return {
    title: TITLE,
    notes: [
      "Lao-Shan Lung and Shen Gaoren can be slain in any area: a hit no longer puts them back to 1000 health before the last one.",
    ],
    lines: [],
    summary: TITLE,
  };
}
