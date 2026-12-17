/**
 * Writes blob/duel-pan.h: the frying pan the Chef cook-off's ingredients are served in. It's drawn
 * here on a grid of big square pixels, a letter a colour, and kept as the rectangles of one colour
 * that make it up, since the blob draws it with the HUD's fills (as scripts/mark-icons.mjs does the
 * hunter marks).
 *
 *   pnpm --filter whetstone exec tsx scripts/duel-pan.ts
 */
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** How many of the screen's pixels each of the grid's is across. */
const PIXEL = 4;

/** In the order they're filled, so a colour may run under those after it. */
const COLOURS = {
  "#": 0x1c1410, // ink
  s: 0x7c828c, // steel
  i: 0x2c3036, // iron
  w: 0x946030, // wood
} as const;
const LETTERS = Object.keys(COLOURS);

/** A dot is see-through. The ingredient's icon goes in the middle. */
const PAN = `
.............###.
............#www#
....######.#www#.
..##ssssss##ww#..
.#ssiiiiiiss##...
.#siiiiiiiis#....
#siiiiiiiiiis#...
#siiiiiiiiiis#...
#siiiiiiiiiis#...
#siiiiiiiiiis#...
#siiiiiiiiiis#...
#siiiiiiiiiis#...
.#siiiiiiiis#....
.#ssiiiiiiss#....
..##ssssss##.....
....######.......`;
const rows = PAN.trim().split("\n");
export const W = rows[0]!.length;
export const H = rows.length;

/** The pan's pixels: which of LETTERS each is, or -1. */
export const pixels = [...rows.join("")].map((c) => LETTERS.indexOf(c));

type Rect = { x: number; y: number; w: number; h: number; colour: number };

/**
 * Its fills, few: a colour at a time, each covered by the rectangles that take in the most of it,
 * which may run under what a later colour fills.
 */
export function rects(): Rect[] {
  const out: Rect[] = [];
  LETTERS.forEach((_, colour) => {
    const need = pixels.map((of) => of === colour);
    while (need.includes(true)) {
      let best = { x: 0, y: 0, w: 0, h: 0, covers: 0 };
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const covers = new Array<number>(W).fill(0);
          let w = W - x;
          for (let h = 1; y + h <= H && w; h++) {
            let n = 0;
            for (let sum = 0; n < w && pixels[(y + h - 1) * W + x + n]! >= colour; n++) {
              sum += need[(y + h - 1) * W + x + n] ? 1 : 0;
              covers[n]! += sum;
            }
            w = n;
            if (w && covers[w - 1]! > best.covers) best = { x, y, w, h, covers: covers[w - 1]! };
          }
        }
      }
      const { x, y, w, h } = best;
      out.push({ x, y, w, h, colour });
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) need[(y + j) * W + x + i] = false;
    }
  });
  return out;
}

export function duelPanHeader(): string {
  const hex = (rgb: number) => `0x${rgb.toString(16).padStart(6, "0")}`;
  return `/* Written by scripts/duel-pan.ts; don't edit. */
#define PAN_PIXEL ${PIXEL}
#define PAN_W (${W} * PAN_PIXEL)
#define PAN_H (${H} * PAN_PIXEL)
enum { PAN_INK }; /* the first of its colours, all round it */
static const u32 pan_colours[] = {${Object.values(COLOURS).map(hex).join(", ")}};
static const struct {
  u8 x, y, w, h, colour;
} pan_rects[] = {
${rects()
  .map((r) => `  {${r.x}, ${r.y}, ${r.w}, ${r.h}, ${r.colour}},`)
  .join("\n")}
};
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  writeFileSync(new URL("../blob/duel-pan.h", import.meta.url), duelPanHeader());
  console.log(`${rects().length} fills`);
}
