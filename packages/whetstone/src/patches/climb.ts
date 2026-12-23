/**
 * Faster climbing (`hunter.climbSpeed`): climbing ivy and vines up or down
 * is faster, and holding R, the game's own quick climb, is much faster.
 *
 * What the game does (`game_task`, EU addresses; the patch finds the code by
 * its words on each disc):
 *
 * - On a wall the hunter is in group 0's climbing actions: 39 holding on, 40
 *   climbing up (EU 0x09A9ECD8) and 41 down (EU 0x09A9EEF8), each playing
 *   the hunter bank's motions 34 and 35 (`motion/plcom_tbl.bin`) in turn.
 * - The climb's input check (EU 0x09AA99B0) reads the hunter's copy of the
 *   pad (`+0x480`): up starts action 40 and down 41, or, with R held (and
 *   `+0x410` bit 3 clear), 119 and 120, which run the same two routines
 *   with `$a1` 1. Stamina (`+0x55A`) running out drops the hunter off the
 *   wall (action 48).
 * - Each routine stores the animator's rates (`+0x94` and `+0xD4`) every
 *   frame, first thing: 1.6 for the plain climb, 2.5 up and 2.6 down for the
 *   quick one. The animator leaves motions 34 and 35 at the rate the action
 *   set, and the hunter rises or drops as the motion plays, so the rate is
 *   the climb's speed.
 * - The quick climb costs stamina as the motion plays, so for the height
 *   climbed, not for the time on the wall.
 *
 * Headless on EU (a quest savestate, the hunter put into action 39 with up
 * held), 4.2 seconds of climbing: the game's climb rose 298, at 2.4 429; its
 * quick climb rose 433 for 120 stamina, at 5.0 870 for 225.
 *
 * The patch writes the rates' words: the plain climb 1.6 to 2.4, 1.5 times
 * as fast, and the quick climb twice as fast, 2.5 to 5.0 up and 2.6 to 5.2
 * down.
 */
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import { OVL_HEADER_SIZE } from "mhfu-extract/src/container/ovl.js";
import { findAll, floatBits, LUI, ORI } from "./mips.js";

/**
 * The start of the climb up (action 40) and down (41), exactly, through the
 * rates: the prologue, `sh 2, 0x2BA(a0)`, then the plain climb's
 * `lui v0, 0x3FCC; ori v0, 0xCCCD` (1.6) and the quick climb's rate, each
 * stored to `+0x94` and `+0xD4`. Up's quick rate is a `lui` alone (2.5), down's
 * a `lui` and `ori` (2.6).
 */
export const CLIMB_UP = [
  0x27bdffe0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x24020002, 0x00a08021, 0x00808821, 0x16000006,
  0xa48202ba, 0x3c023fcc, 0x3442cccd, 0xae220094, 0x10000004, 0xae2200d4, 0x3c024020, 0xae220094,
  0xae2200d4,
];
export const CLIMB_DOWN = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x24020002, 0x00a08021, 0x00808821, 0x16000006,
  0xa48202ba, 0x3c023fcc, 0x3442cccd, 0xae220094, 0x10000005, 0xae2200d4, 0x3c024026, 0x34426666,
  0xae220094, 0xae2200d4,
];
/** The plain climb's `lui` and `ori`, in words from either's start. */
export const PLAIN_RATE = 9;
/** The quick climb's `lui` (and down's `ori` after it). */
export const QUICK_RATE = 14;

/** Whetstone's rates (the game's 1.6, 2.5 and 2.6). Up's quick rate has no `ori`, so it must fit a `lui`. */
export const PLAIN = 2.4;
export const QUICK_UP = 5.0;
export const QUICK_DOWN = 5.2;

const V0 = 2;
const lui = (value: number) => ((LUI << 26) | (V0 << 16) | (floatBits(value) >>> 16)) >>> 0;
const ori = (value: number) =>
  ((ORI << 26) | (V0 << 21) | (V0 << 16) | (floatBits(value) & 0xffff)) >>> 0;

/** Where `words` start in `file` (a file offset), or why not. */
function findOnce(file: Buffer, words: readonly number[], name: string): number | string {
  const hits = findAll(file, words, OVL_HEADER_SIZE);
  if (hits.length === 1) return hits[0]!;
  return `game_task's climb ${name} ${hits.length > 1 ? "is there twice" : "doesn't match"}`;
}

/** Makes climbing faster in `game_task`; null if it did, else why not. */
export function patchClimbSpeed(gameTask: LoadedOverlay, edits: Edits): string | null {
  const file = gameTask.ovl.reader.buf;
  const up = findOnce(file, CLIMB_UP, "up");
  if (typeof up === "string") return up;
  const down = findOnce(file, CLIMB_DOWN, "down");
  if (typeof down === "string") return down;
  const out = edits.overlay(gameTask);
  for (const at of [up, down]) {
    out.writeUInt32LE(lui(PLAIN), at + PLAIN_RATE * 4);
    out.writeUInt32LE(ori(PLAIN), at + (PLAIN_RATE + 1) * 4);
  }
  out.writeUInt32LE(lui(QUICK_UP), up + QUICK_RATE * 4);
  out.writeUInt32LE(lui(QUICK_DOWN), down + QUICK_RATE * 4);
  out.writeUInt32LE(ori(QUICK_DOWN), down + (QUICK_RATE + 1) * 4);
  return null;
}

export function climbReport(problem: string | null): Report {
  if (problem) {
    return {
      title: "Faster climbing",
      notes: [`Climbing is the game's on this image: ${problem}.`],
      lines: [],
      summary: `Faster climbing: not applied (${problem})`,
    };
  }
  return {
    title: "Faster climbing",
    notes: [
      "Climbing ivy and vines is 1.5 times as fast, and twice as fast with R held (the game's quick climb), for the same stamina per height.",
    ],
    lines: [],
    summary: "Faster climbing: on",
  };
}
