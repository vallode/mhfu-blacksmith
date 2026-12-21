/**
 * Sharpening strokes (`weapons.sharpenStrokes`): each stroke of the
 * whetstone sharpens a little, and the finish the rest, so a sharpening cut
 * short still counts (`blob/sharpen-strokes.c`; docs/hunter.md,
 * "Sharpening strokes").
 *
 * What the game does (EU; found by signature on every disc):
 *
 * - Using a whetstone is `game_task`'s action 97 (EU 0x09AA39B0). Its first
 *   frame starts motion 413 (`plcom_tbl.bin` group 2, slot 13: 362 frames at
 *   the rate 2.0, one frame a vblank). Every frame after that it asks
 *   `has_skill(hunter, 0x26)`, Speed Sharpening, at `+0x74`; with it, the
 *   motion jumps from frame 98 to 238. When the motion reaches frame 260 (a
 *   float, `lui 0x4382`), and unless the game's mode check `(save, 1)` at
 *   `+0xE8` says items do nothing here, it uses one of the item in hand
 *   (`use(hunter, item, -1, 0)` at `+0x108`), takes the amount by the item
 *   (`hunter + 0x694`: 0x363, the Mini Whetstone, 100; 0xE5 and 0x99, the
 *   Whetstone, 150), halves it with Sharpening Half (`has_skill` 0x27 at
 *   `+0x148`), and calls `sharpen(hunter, amount, 0)` at `+0x180` once. The
 *   motion runs on to its end, and the hunter stands up.
 * - `sharpen` adds the amount to what's left (`hunter + 0x10F2`), keeps it
 *   between 0 and the bar's length (`+0x60C`) and shows the game's message
 *   when the colour changes or the bar is full. It and `use` return at once
 *   for any hunter but the console's own (`+0x1E6` against the save's
 *   `+0x28`).
 * - In the motion the hunter draws the weapon and kneels (frames 0 to 65),
 *   makes four strokes along the blade, each a push of the right forearm
 *   with its own sound (ending about frames 108, 152, 204 and 244), and
 *   raises the blade at 260, where it flashes.
 *
 * Its three calls are hook 8's: the Speed Sharpening check, every frame, gives
 * the first three strokes their share as the motion passes them (with the
 * skill, at the same points of its shorter motion); the use at
 * the finish is skipped when the first stroke already used the whetstone;
 * the finish sharpens by what the strokes left.
 */
import { SHARPEN_STROKES_OBJECTS } from "../blob/sharpen-strokes-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import { findUnique, jumpTarget, maskWord } from "./mips.js";

export const sharpenStrokesObjects = () => decodeObjects(SHARPEN_STROKES_OBJECTS);

/**
 * The whetstone action's first words (EU 0x09AA39B0), masked: its prologue,
 * the step byte (`+0x1D5`) and its first frame, which starts the motion.
 */
export const SHARPEN_ACTION_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x908301d5, 0x24020001, 0x10620015, 0x00808821,
  0x50600003, 0x24620001, 0x10000012, 0x02202021, 0xa22201d5, 0x00002821, 0x00003021, 0x0e69bd30,
  0x00003821, 0x8e230410, 0x2402fff7, 0x02202021, 0x00621024, 0xae220410, 0x2405019d, 0x24060004,
].map(maskWord);

/** The Speed Sharpening check, every frame after the first. */
export const SPEED_CHECK = 0x74;
/** The mode check before the finish: `(save, 1)`, nonzero where a whetstone does nothing. */
export const MODE_CHECK = 0xe8;
/** The finish's use of the item in hand. */
export const USE_CALL = 0x108;
/** Sharpening Half's check. */
export const HALF_CHECK = 0x148;
/** The finish's `sharpen(hunter, amount, 0)`. */
export const SHARPEN_CALL = 0x180;

/**
 * Words the blob depends on, from the action's start: the motion, the
 * skills, the finish's frame, the calls' arguments, and each item's amount
 * (`blob/sharpen-strokes.c` has the same amounts).
 */
export const SHARPEN_WORDS: readonly (readonly [number, number])[] = [
  [0x58, 0x2405019d], // li $a1, 413: the motion
  [0x78, 0x24050026], // li $a1, 0x26: Speed Sharpening
  [0xc0, 0x3c024382], // lui $v0, 0x4382: frame 260.0, the finish
  [0xec, 0x24050001], // li $a1, 1: the mode check's
  [0xfc, 0x96250694], // lhu $a1, 0x694($s1): the item in hand
  [0x104, 0x2406ffff], // li $a2, -1: one of it
  [0x10c, 0x00003821], // move $a3, $zero
  [0x114, 0x24020363], // the Mini Whetstone...
  [0x11c, 0x24100064], // ...100
  [0x120, 0x240200e5], // a Whetstone...
  [0x128, 0x24100096], // ...150
  [0x12c, 0x24020099], // the Whetstone...
  [0x140, 0x24100096], // ...150
  [0x14c, 0x24050027], // li $a1, 0x27: Sharpening Half
  [0x17c, 0x02202021], // move $a0, $s1: the hunter
  [0x184, 0x00003021], // move $a2, $zero
];
const JAL = 0x03;

export interface SharpenCalls {
  calls: LoaderCall[];
  externs: Record<string, number>;
}

/** The whetstone action's three calls, as hook 8's, and the routines the blob calls, or why not. */
export function findSharpenCalls(gameTask: LoadedOverlay): SharpenCalls | string {
  const { reader, loadBase } = gameTask.ovl;
  const buf = reader.buf;
  const [action] = findUnique(
    buf,
    { offset: 0, vaddr: loadBase, size: buf.length },
    [SHARPEN_ACTION_SIGNATURE],
    maskWord,
  );
  const mismatch = "this game's whetstone code doesn't match";
  if (action == null) return mismatch;
  const word = (at: number) => buf.readUInt32LE(action - loadBase + at);
  const target = (at: number): number | null => {
    const w = word(at);
    return w >>> 26 === JAL ? jumpTarget(w, action + at) : null;
  };
  const hasSkill = target(SPEED_CHECK);
  const mode = target(MODE_CHECK);
  const use = target(USE_CALL);
  const sharpen = target(SHARPEN_CALL);
  if (
    hasSkill == null ||
    mode == null ||
    use == null ||
    sharpen == null ||
    target(HALF_CHECK) !== hasSkill ||
    SHARPEN_WORDS.some(([at, w]) => word(at) !== w)
  ) {
    return mismatch;
  }
  const call = (at: number, to: number, site: string): LoaderCall => ({
    call: action + at,
    target: to,
    overlay: gameTask,
    site,
  });
  return {
    calls: [
      call(SPEED_CHECK, hasSkill, "rf_sharpen_check_site"),
      call(USE_CALL, use, "rf_sharpen_use_site"),
      call(SHARPEN_CALL, sharpen, "rf_sharpen_finish_site"),
    ],
    externs: { rf_sharpen_mode: mode, rf_sharpen_use: use, rf_sharpen_fn: sharpen },
  };
}

export const sharpenStrokes: LoaderFeature = {
  title: "Sharpening strokes",
  on: (settings) => settings["weapons.sharpenStrokes"],
  prepare: ({ game }) => {
    const found = findSharpenCalls(game.gameTask);
    if (typeof found === "string") return found;
    return {
      objects: sharpenStrokesObjects(),
      externs: found.externs,
      calls: found.calls,
      report: {
        title: "Sharpening strokes",
        notes: [
          "Each stroke of the whetstone sharpens a little: the first a fifth of the sharpness the blade is missing, the next two a tenth each, and the finish the rest. A sharpening cut short keeps what its strokes gave.",
        ],
        lines: [],
        summary: "Sharpening strokes: on",
      },
    };
  },
};
