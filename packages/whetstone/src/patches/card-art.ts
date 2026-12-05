/**
 * New art on the quest card's sprite sheet, for the endless hunts' top and
 * bottom rows.
 *
 * - The rows' sprites (431-436 of the HUD sprite table: Slaying, Hunting's
 *   two, Gathering, Treasure, Special) are 22x22 cells of `cockpit/stgicon.tmh`
 *   (EU and US file 80, JP 60): one 256x256, 8-bit swizzled image with an
 *   RGBA8888 palette, loaded as texture 0x8000 set 14 while the card shows.
 * - The art goes in cells the sheet leaves empty (the one right of 436). A
 *   sprite record of the same sheet and size (Hunting's 432) is pointed at
 *   the cell while the blob draws it, and put back after.
 * - Every palette entry is used: each sprite is one colour at a run of alpha
 *   steps, its transparent entry included. The steps closest in alpha (a few
 *   of 255 apart) are merged to make room for the art's colours and its own
 *   transparent entry, so its edges don't take another sprite's colour.
 */
import { isTmh, locateIndexedImage, swizzle, unswizzle } from "mhfu-extract/src/models/tmh.js";

export const CARD_SHEET = "cockpit/stgicon.tmh";
/** The card sheet's sprite the art borrows: its texture, set and size are the art's. */
export const CARD_ART_SPRITE = 432;
const CELL = 22;
const SIZE = 256;
/** The furthest apart two alpha steps may be to merge. */
const MERGE_ALPHA = 12;

type Rgba = readonly [number, number, number, number];

export interface CardArt {
  name: string;
  /** Its cell's top left on the sheet. */
  at: readonly [u: number, v: number];
  /** Its colours: `rows` names them 1-9, `.` is transparent. */
  colours: readonly Rgba[];
  rows: readonly string[];
}

/** An hourglass, for the endless hunts. */
export const HOURGLASS: CardArt = {
  name: "hourglass",
  at: [212, 214],
  colours: [
    [0x30, 0x36, 0x5b, 0xff],
    [0x30, 0x36, 0x5b, 0x23],
    [0x30, 0x36, 0x5b, 0xc4],
    [0x30, 0x36, 0x5b, 0x5f],
    [0x30, 0x36, 0x5b, 0xe0],
  ],
  rows: [
    ".11111111.....11111111",
    "..23111113...31111132.",
    "....231111111111132...",
    "......31111111113.....",
    ".......311111113......",
    "........3111113.......",
    "........2111112.......",
    ".........31113........",
    ".........21112........",
    "..........111.........",
    "......................",
    "..........111.........",
    ".........41114........",
    ".........51115........",
    "........4111114.......",
    "........5111115.......",
    ".......511111115......",
    "......51111111115.....",
    "....451111111111154...",
    "..45111115...51111154.",
    ".11111111.....11111111",
    "......................",
  ],
};

export const CARD_ART: readonly CardArt[] = [HOURGLASS];

/**
 * Frees `need` palette entries by merging the pair of entries of one colour
 * closest in alpha, again and again, the one with fewer pixels into the
 * other. Transparent entries stay: merging one would show a sprite's
 * background. Returns the freed entries, or null if too few are close enough.
 */
export function freeEntries(pixels: Buffer, palette: Rgba[], need: number): number[] | null {
  const counts = new Array<number>(palette.length).fill(0);
  for (const p of pixels) counts[p]!++;
  const freed = palette.map((_, k) => k).filter((k) => counts[k] === 0);
  while (freed.length < need) {
    let best: { cost: number; from: number; to: number } | null = null;
    for (let a = 0; a < palette.length; a++) {
      if (freed.includes(a) || palette[a]![3] === 0) continue;
      for (let b = a + 1; b < palette.length; b++) {
        if (freed.includes(b) || palette[b]![3] === 0) continue;
        const [pa, pb] = [palette[a]!, palette[b]!];
        if (pa[0] !== pb[0] || pa[1] !== pb[1] || pa[2] !== pb[2]) continue;
        const cost = Math.abs(pa[3] - pb[3]);
        if (cost > MERGE_ALPHA || (best && cost >= best.cost)) continue;
        const [from, to] = counts[a]! < counts[b]! ? [a, b] : [b, a];
        best = { cost, from, to };
      }
    }
    if (!best) return null;
    // Moved now: a later merge may move `to` on in turn.
    for (let i = 0; i < pixels.length; i++) if (pixels[i] === best.from) pixels[i] = best.to;
    counts[best.to]! += counts[best.from]!;
    counts[best.from] = 0;
    freed.push(best.from);
  }
  return freed.slice(0, need);
}

/** The card sheet with the art drawn in its empty cells, or why it can't be. */
export function drawCardArt(file: Buffer, art: readonly CardArt[] = CARD_ART): Buffer | string {
  if (!isTmh(file)) return `${CARD_SHEET} isn't a texture`;
  const found = locateIndexedImage(file);
  if (
    !found?.swizzled ||
    found.paletteFormat !== 3 ||
    found.width !== SIZE ||
    found.height !== SIZE
  )
    return `${CARD_SHEET} isn't the 256x256 sheet this knows`;
  const pixels = unswizzle(file.subarray(found.pixels, found.pixels + SIZE * SIZE), SIZE, SIZE);
  const palette: Rgba[] = Array.from({ length: 256 }, (_, k) => {
    const o = found.palette + k * 4;
    return [file[o]!, file[o + 1]!, file[o + 2]!, file[o + 3]!];
  });
  for (const a of art) {
    const [u, v] = a.at;
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++)
        if (palette[pixels[(v + y) * SIZE + u + x]!]![3] !== 0)
          return `${CARD_SHEET}'s cell at (${u}, ${v}) for the ${a.name} isn't empty`;
  }
  // Each art's colours, then its own transparent entry in its first colour.
  const clear = ([r, g, b]: Rgba): Rgba => [r, g, b, 0];
  const want = art.flatMap((a) => [...a.colours, clear(a.colours[0]!)]);
  const entries = freeEntries(pixels, palette, want.length);
  if (!entries) return `${CARD_SHEET}'s palette has no room for the art`;
  const out = Buffer.from(file);
  let next = 0;
  for (const a of art) {
    const own = entries.slice(next, next + a.colours.length + 1);
    own.forEach((k, i) => out.set(want[next + i]!, found.palette + k * 4));
    next += own.length;
    const [u, v] = a.at;
    a.rows.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        pixels[(v + y) * SIZE + u + x] = ch === "." ? own[a.colours.length]! : own[Number(ch) - 1]!;
      }),
    );
  }
  swizzle(pixels, SIZE, SIZE).copy(out, found.pixels);
  return out;
}
