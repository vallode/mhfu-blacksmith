/**
 * The gather spot cue's background (`guild.perks`, `blob/perks-gathering.c`):
 * a 30x30 hexagon in the item pouch's lattice, drawn into the HUD sheet.
 *
 * - The sheet (button-icons.ts: 256x256, 8-bit, the second image of
 *   `system/resides.tmh`) has no free 30x30, so the art goes in as five 30x6
 *   strips on places that, with a pixel all round, are clear on the EU, US and
 *   FUC (JP) discs and that no row of their HUD sprite tables covers. The
 *   pixel above and below a strip repeats its neighbour's row, so a filtered or
 *   squashed draw shows no seam. The blob draws them from sprite records of
 *   its own.
 * - Colours are the nearest in the sheet's palette.
 * - Only a sheet with the PSP art on the disc as read, and those places clear,
 *   is drawn on.
 */
import { swizzle } from "mhfu-extract/src/models/tmh.js";
import type { Edits } from "../edits.js";
import type { GameData } from "../game/load.js";
import {
  PSP_ART,
  SCAN_FILES,
  SHEETS,
  SHEET_FILES,
  iconsHash,
  sheetImages,
} from "./button-icons.js";

export const CUE_SIZE = 30;
export const CUE_STRIP = 6;
/** Where each strip goes, top to bottom (the blob's order). */
export const CUE_PLACES: readonly (readonly [x: number, y: number])[] = [
  [31, 151],
  [9, 159],
  [41, 159],
  [1, 201],
  [33, 201],
];

const COLOURS: readonly (readonly [number, number, number])[] = [
  [11, 11, 11],
  [45, 67, 78],
  [42, 63, 74],
  [41, 61, 72],
  [41, 62, 73],
  [22, 33, 40],
  [24, 35, 43],
  [44, 66, 77],
  [16, 19, 21],
  [40, 60, 71],
  [29, 47, 54],
  [43, 64, 74],
  [24, 32, 36],
  [16, 19, 20],
  [26, 36, 40],
  [35, 52, 59],
  [43, 64, 75],
  [43, 65, 76],
  [12, 13, 13],
  [39, 57, 66],
  [18, 22, 24],
  [25, 38, 45],
  [44, 65, 76],
];

/** The art, a letter a pixel (`COLOURS`, A first, then a); "." is clear. */
export const CUE_ART: readonly string[] = [
  "..........AAAAAAAAAA..........",
  "........AABBCBDEBBBBAA........",
  "......AABBDBBFBBFBBBBBAA......",
  ".....ABBBBBFFFBBFFGBBBBBA.....",
  "....ABHBBBBFFFBBFFFBBBBBBA....",
  "...ABCBFBFBBFFBBFFBBFBFBEBA...",
  "..IBJBKFBFKBBFBBFBBFFBFFBJBA..",
  "..LJBFFFBFFFBBJJBBFFFBFFFBJM..",
  ".NJJBBFFBFFBBFBBFBBFFBFFBBJEA.",
  ".OJPFBBFBFBBFFBBFFBBFBFBBFPDA.",
  "ABJPFFBBBBBFFFBBFFFBBBBBFFPDBA",
  "ABJPFFBBBBBFFFBBFFFBBBBBFFPDBA",
  "ABJPFBBFBFBBFFBBFFBBFBFBBFPDBA",
  "ABFPBBFFBFFBBFBBFBBFFBFFBBPFBA",
  "ABFFBFFFBFFFBBBBBBFFFBFFFBFFBA",
  "ABFFBFFFBFFFBBJJBBFFFBFFFBFFBA",
  "ABFJBBFFBFFBBFBBFBBFFBFFBBJFBA",
  "ABJPFBBFBFBBFFBBFFBBFBFBBFPQBA",
  "ABJPFFBBBBBFFFBBFFFBBBBBFFPRBA",
  "ABJPFFBBBBBFFFBBFFFBBBBBFFPQBA",
  ".SJPFBBFBFBBFFBBFFBBFBFBBFPCA.",
  ".AQPBBKFBFKBBFBBFBBKFBFKBBPDA.",
  "..ABBFFFBFFFBBJJBBFFFBFFFBBT..",
  "..ABBBFFBFFBBFBBFBBFFBFFBBBU..",
  "...ABBBVBFBBFFBBFFBBFBFBBBA...",
  "....ABBBBBBFFFBBFFFBBBBBBA....",
  ".....ABBBBBFFFBBFFFBBBBBA.....",
  "......AABBBBBFBBFBBBBBAA......",
  "........AABBBBBBBBBWAA........",
  "..........AAAAAAAAAA..........",
];

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** The file with the art on its HUD sheets, found on `vanilla`; false if it has none. */
export function drawCueArt(vanilla: Buffer, file: Buffer, known = PSP_ART): boolean {
  const hud = SHEETS.find((s) => s.name === "HUD")!;
  const clearAt = new Set<number>();
  for (const { image, pixelsAt } of sheetImages(vanilla)) {
    if (!known.HUD?.includes(iconsHash(image, hud))) continue;
    const free = CUE_PLACES.every(([x, y]) =>
      image
        .copy(x - 1, y - 1, CUE_SIZE + 2, CUE_STRIP + 2)
        .every((row) => row.every((i) => image.palette[i]![3] === 0)),
    );
    if (free) clearAt.add(pixelsAt);
  }
  for (const { image, pixelsAt } of sheetImages(file)) {
    if (!clearAt.has(pixelsAt)) continue;
    CUE_PLACES.forEach(([px, py], strip) => {
      // A row more above and below: the neighbouring strip's.
      for (let y = -1; y <= CUE_STRIP; y++)
        for (let x = 0; x < CUE_SIZE; x++) {
          const letter = CUE_ART[strip * CUE_STRIP + y]?.[x] ?? ".";
          if (letter !== ".")
            image.set(px + x, py + y, image.nearest(COLOURS[LETTERS.indexOf(letter)]!));
        }
    });
    swizzle(image.pixels, 256, 256).copy(file, pixelsAt);
  }
  return clearAt.size > 0;
}

/** Draws the art on every HUD sheet of the disc; whether any took it. */
export function addCueArt(game: GameData, edits: Edits): boolean {
  const files = SHEET_FILES[game.region] ?? Array.from({ length: SCAN_FILES }, (_, index) => index);
  let drawn = false;
  for (const index of files.filter((index) => index < game.dataBin.fileCount)) {
    const vanilla = game.dataBin.read(index);
    const copy = Buffer.from(edits.dataFileNow(index));
    if (!drawCueArt(vanilla, copy)) continue;
    copy.copy(edits.dataFile(index));
    drawn = true;
  }
  return drawn;
}
