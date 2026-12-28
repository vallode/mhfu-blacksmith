/**
 * Climb by running (`hunter.autoClimb`): running or dashing into a ledge, ivy
 * or a vine climbs it, without pressing ○ (`blob/auto-climb.c`; docs/moving.md,
 * "Climb by running"). The START menu's Whetstone window switches it between
 * off, a dash only, and a run too.
 *
 * What the game does (`game_task`, EU addresses; `findAutoClimb` finds the
 * code per disc):
 *
 * - The pad's code for the console's own hunter (EU 0x09AA5170) has a part
 *   for the weapon away. There ○, pressed, or held while dashing, calls the
 *   climb (EU 0x09AA8868) with the hunter.
 * - The climb first looks for ivy or a vine (EU 0x09AA89C8), which needs a wall touched
 *   within about 34 degrees of dead ahead (`+0x278`, a bit for each 32nd of a
 *   turn), and starts action 43. Otherwise it asks for the ground 55 ahead of
 *   the hunter (EU 0x09AA8CB0): 60 to 180 higher starts action 30, up to 210
 *   action 27 and up to 300 action 21. It asks nothing of the wall, so on its
 *   own it would also take a steep slope the hunter can run up.
 * - Every way through ○'s part then makes a call (EU 0x09AA5C38, of
 *   0x09AA83D8) with the hunter in `$a0`. That call is hook 8's here.
 * - On ivy, holding on and the climb up and down each ask one input check (EU
 *   0x09AA99B0) with the hunter in `$a0`: up on the screen climbs, down climbs
 *   down. Those three calls, the only ones, are hook 8's too.
 */
import { AUTO_CLIMB_OBJECTS } from "../blob/auto-climb-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import { OVL_HEADER_SIZE } from "mhfu-extract/src/container/ovl.js";
import { findAll, findUnique, hiLo, jalTo, jumpTarget, maskImmediates, masked } from "./mips.js";

export const autoClimbObjects = () => decodeObjects(AUTO_CLIMB_OBJECTS);

/**
 * ○'s test and the climb's call: `li $v0, 1; bnel $v1, $v0; lw $v0,
 * 0x484($s1); jal climb; move $a0, $s1; lw $v0, 0x484($s1); andi $v0, $v0, 1;
 * beqzl`.
 */
export const CLIMB_CALL_SIGNATURE = [
  0x24020001, 0x54620004, 0x8e220484, 0x0c000000, 0x02202021, 0x8e220484, 0x30420001, 0x50400009,
] as const;
/** The climb's call, from the signature's start. */
export const CLIMB_CALL = 0xc;
/** The call after ○'s part, from there: `jal; move $a1, $zero`, with `move $a0, $s1` before it. */
export const AFTER_CALL = 0xc4;
export const AFTER_CALL_WORDS: readonly (readonly [number, number])[] = [
  [AFTER_CALL - 4, 0x02202021],
  [AFTER_CALL + 4, 0x00002821],
];
/**
 * Ivy's input check: its prologue, then `lw $v1, 0x480($a0); lui $v0, 0x10;
 * move $s0, $a1; and $v0, $v1, $v0`, up's bit.
 */
export const INPUT_CHECK = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x8c830480, 0x3c020010, 0x00a08021, 0x00621024,
] as const;
/** Its calls, in the order of their addresses: holding on, up, down. */
export const INPUT_CALLS = 3;
const JAL = 0x03;
/**
 * The climb's first look for a ledge, a call from its start, and in what it
 * calls the `lui`/`lw` of the global holding the area's collision.
 */
export const LOOK_CALL = 0x88;
export const GROUND_LUI = 0x184;
export const GROUND_LW = 0x1a4;

/** The climb, the area's collision and the calls, or why they can't be found. */
export function findAutoClimb(
  gameTask: LoadedOverlay,
): { climb: number; ground: number; calls: LoaderCall[] } | string {
  const mismatch = "this game's climbing code doesn't match";
  const { reader, loadBase } = gameTask.ovl;
  const file = reader.buf;
  const code = { offset: 0, vaddr: loadBase, size: file.length };
  const [at] = findUnique(file, code, [masked(CLIMB_CALL_SIGNATURE)], maskImmediates);
  if (at == null || at + AFTER_CALL + 8 > loadBase + file.length) return mismatch;
  const word = (offset: number) => file.readUInt32LE(at + offset - loadBase);
  const after = word(AFTER_CALL);
  if (
    CLIMB_CALL_SIGNATURE.some((w, k) => k * 4 !== CLIMB_CALL && word(k * 4) !== w) ||
    after >>> 26 !== JAL ||
    AFTER_CALL_WORDS.some(([offset, w]) => word(offset) !== w)
  ) {
    return mismatch;
  }
  const call = at + AFTER_CALL;
  const climb = jumpTarget(word(CLIMB_CALL), at + CLIMB_CALL);
  const wordAt = (vaddr: number) =>
    vaddr >= loadBase && vaddr + 4 <= loadBase + file.length
      ? file.readUInt32LE(vaddr - loadBase)
      : 0;
  const look = wordAt(climb + LOOK_CALL);
  if (look >>> 26 !== JAL) return mismatch;
  const lookAt = jumpTarget(look, climb + LOOK_CALL);
  const [lui, lw] = [wordAt(lookAt + GROUND_LUI), wordAt(lookAt + GROUND_LW)];
  // `lui $v0; lw $a0, …($v0)`
  if (lui >>> 16 !== 0x3c02 || lw >>> 16 !== 0x8c44) return mismatch;
  const [check, second] = findAll(file, INPUT_CHECK, OVL_HEADER_SIZE);
  if (check == null || second != null) return mismatch;
  const input = loadBase + check;
  const inputCalls = findAll(file, [jalTo(input)], OVL_HEADER_SIZE);
  if (inputCalls.length !== INPUT_CALLS) return mismatch;
  return {
    climb,
    ground: hiLo(lui, lw),
    calls: [
      {
        call,
        target: jumpTarget(after, call),
        overlay: gameTask,
        site: "rf_auto_climb_site",
      },
      ...inputCalls.map((offset, k) => ({
        call: loadBase + offset,
        target: input,
        overlay: gameTask,
        ...(k === 0 && { site: "rf_auto_climb_input" }),
      })),
    ],
  };
}

/** The modes, in the blob's order, and their names in its window (`blob/auto-climb.c`). */
const MODES = ["off", "dash", "run"] as const;
const MODE_NAMES = { off: "off", dash: "dash", run: "always" } as const;
/** What a disc starts with, for its report. */
const STARTS = {
  off: "Only ○ climbs, as in the game.",
  dash: "Dashing into a ledge, ivy or a vine climbs it, as pressing ○ there does, and holding on goes up it.",
  run: "Running or dashing into a ledge, ivy or a vine climbs it, as pressing ○ there does, and holding on goes up it.",
} as const;

export const autoClimb: LoaderFeature = {
  title: "Climb by running",
  on: (settings) => settings["hunter.autoClimb"] !== "off",
  inGame: true,
  prepare: ({ game, settings }) => {
    const mode = settings["hunter.autoClimb"];
    const found = findAutoClimb(game.gameTask);
    if (typeof found === "string") return found;
    return {
      objects: autoClimbObjects(),
      externs: {
        rf_auto_climb: found.climb,
        rf_auto_climb_ground: found.ground,
        // The disc's mode + 1: an extern's address is never 0.
        rf_auto_climb_mode: MODES.indexOf(mode) + 1,
      },
      calls: found.calls,
      report: {
        title: "Climb by running",
        notes: [
          `${STARTS[mode]} START → Whetstone → Climb by running switches it: OFF, DASH (a dash only) or ALWAYS.`,
        ],
        lines: [],
        summary: `Climb by running: ${MODE_NAMES[mode]} (switch it in game)`,
      },
    };
  },
};
