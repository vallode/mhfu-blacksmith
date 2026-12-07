/**
 * True raw and element (`hunter.trueValues`, and a setting in Whetstone's
 * START menu entry): the game's menus show a weapon's raw times its class's
 * multiplier and its element and status ten times over. With this on they
 * show the values the damage uses. The blob code is `blob/true-values.c`;
 * this finds the game's addresses it reads, per disc.
 *
 * What the game does (EU addresses):
 *
 * - A weapon's record (24 bytes, the table at 0x08959FCC + 24 × ID in RAM)
 *   holds its true raw at `+10` and its element and status at `+15` and
 *   `+17`. The hit uses these; `+0x380` of the hunter is the true attack.
 * - Status (0x0881AAA4) and the weapon window (the smithy, the Item Box and
 *   the shop, 0x0881F0A0) show the raw as `raw * mod / 100`, `mod` being the
 *   weapon class's percent from a table of eleven u32s (EU 0x0893ABBC: 480
 *   for the Great Sword and Long Sword, 140 for Sword and Shield and Dual
 *   Blades, 520 for the Hammer and Horn, 230 for the Lance and Gunlance, 120
 *   for the bowguns and Bow). Seven loads read it, all in those two windows;
 *   nothing that hits does. The blob writes 100 over each entry while this is
 *   on, and the disc's own back when it's off.
 * - The weapon window's element and status lines (`weaponCard`, 0x088232A0)
 *   print the getter's value (the true one, skills included) with a message
 *   whose format ends in a literal `0`, `~C%02d%3d0`, in two `sprintf`s
 *   (0x08823784, 0x08823858). The blob makes the call and takes the `0` off.
 */
import { decodeObjects } from "../blob/link.js";
import { TRUE_VALUES_OBJECTS } from "../blob/true-values-object.js";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { resolveTableOffset } from "mhfu-extract/src/tables/offsets.js";
import type { GameData } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import type { LoaderFeature } from "../mods.js";
import { codeSegment, findUnique, jumpTarget, maskImmediates, type Segment } from "./mips.js";

/** The class multipliers: eleven u32 percents. */
export const CLASSES = 11;
/** What the table holds when it's on. */
export const TRUE_PERCENT = 100;

/**
 * The weapon window's element line (EU 0x08823778, `lh $a3, 0x9c($sp)` to
 * `addiu $a0, $sp, 0x6c`), masked: the value, the colour, the message, then
 * `sprintf(buffer, message, colour, value)`.
 */
export const ELEMENT_PRINT_SIGNATURE = [0x87a7009c, 0x7c103420, 0x00402821, 0x0c000000, 0x27a4006c];
/** The second line's (EU 0x08823848): the same for the second value. */
export const SECOND_PRINT_SIGNATURE = [
  0x87a3003c, 0x7c113420, 0x00402821, 0x00603821, 0x0c000000, 0x27a40044,
];
const SIGNATURES = [ELEMENT_PRINT_SIGNATURE, SECOND_PRINT_SIGNATURE];
const MASKED = SIGNATURES.map((s) => s.map(maskImmediates));

export interface TrueValuesSites {
  externs: Record<string, number>;
  calls: HookCall[];
  /** The table's disc values, as u32s. */
  original: Buffer;
}

/** The weapon window's two `sprintf` calls, or null when its code isn't this EBOOT's. */
export function findPrintCalls(eboot: Buffer, segment: Segment): HookCall[] | null {
  const prints = findUnique(eboot, segment, MASKED, maskImmediates);
  if (prints.some((p) => p == null)) return null;
  const at = (vaddr: number) => eboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr));
  const calls = prints.map((p, k) => {
    const call = p! + (SIGNATURES[k]!.length - 2) * 4;
    return { call, target: jumpTarget(at(call), call) };
  });
  return calls[0]!.target === calls[1]!.target ? calls : null;
}

/** The sites in the vanilla EBOOT, or why not. */
export function prepareTrueValues(
  game: Pick<GameData, "eboot" | "resolver">,
  on: boolean,
): TrueValuesSites | string {
  const eboot = game.eboot;
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  let table: number;
  try {
    table = resolveTableOffset("weaponClassModifiers", new BinaryReader(eboot), game.resolver);
  } catch {
    return "this EBOOT's weapon class table can't be read";
  }
  const original = Buffer.alloc(CLASSES * 4);
  if (table < segment.offset || table + original.length > segment.offset + segment.size) {
    return "this EBOOT's weapon class table isn't where expected";
  }
  eboot.copy(original, 0, table, table + original.length);
  for (let k = 0; k < CLASSES; k++) {
    const percent = original.readUInt32LE(k * 4);
    if (percent < 100 || percent > 1000) return "this EBOOT's weapon class table doesn't match";
  }
  const calls = findPrintCalls(eboot, segment);
  if (!calls) return "this EBOOT's weapon window doesn't match";
  return {
    externs: {
      rf_true_mods: segment.vaddr + (table - segment.offset),
      rf_true_print: calls[0]!.target,
      rf_true_values: on ? 2 : 1,
    },
    calls,
    original,
  };
}

export const trueValuesObjects = () => decodeObjects(TRUE_VALUES_OBJECTS);

export const trueValues: LoaderFeature = {
  title: "True raw and element",
  on: (settings) => settings["hunter.trueValues"],
  inGame: true,
  prepare: ({ game, settings }) => {
    const on = settings["hunter.trueValues"];
    const found = prepareTrueValues(game, on);
    if (typeof found === "string") return found;
    const { original, calls, externs } = found;
    return {
      objects: trueValuesObjects(),
      externs,
      data: { rf_true_original: original },
      calls,
      ...(on && {
        report: {
          title: "True raw and element",
          notes: [
            "Raw, element and status show the values the damage uses, not the game's multiplied ones; START → Whetstone → True raw and element turns it off.",
          ],
          lines: [],
          summary: "True raw and element: on (change it in game)",
        },
      }),
    };
  },
};
