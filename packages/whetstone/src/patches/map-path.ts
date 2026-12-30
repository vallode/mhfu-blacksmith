/**
 * Draws a path between two areas on an area map (`cockpit/mapN.tmh`, 160 by
 * 160, a byte a pixel), as the map's own are drawn: two pixels wide, one of
 * them dashed, with a dark edge. It takes its colours from pixels already there.
 */
import { locateIndexedImage, swizzle, unswizzle } from "mhfu-extract/src/models/tmh.js";

type Pixel = readonly [x: number, y: number];

export interface MapPath {
  texture: string;
  /** Pixels to copy a colour from: the edge, and each end's dark and light. */
  edge: Pixel;
  from: { dark: Pixel; light: Pixel };
  to: { dark: Pixel; light: Pixel };
  /** The corners of its upper left pixel's way, each straight across or down from the last. */
  corners: readonly Pixel[];
  /** Where the first end's colours give way to the second's: the x they start at. */
  turns: number;
  /** Paths it goes under: columns left as they are, first and last. */
  under: readonly [number, number];
}

/** Draws the path into the texture, in place, or says why it can't. */
export function drawPath(file: Buffer, path: MapPath): string | null {
  const image = locateIndexedImage(file);
  if (!image) return "its map isn't an indexed picture";
  const { width, height, pixels } = image;
  const stored = file.subarray(pixels, pixels + width * height);
  const flat = image.swizzled ? unswizzle(stored, width, height) : Buffer.from(stored);
  const at = ([x, y]: Pixel) => y * width + x;
  const colour = (p: Pixel) => flat[at(p)]!;
  const [edge, first, second] = [
    colour(path.edge),
    [colour(path.from.dark), colour(path.from.light)] as const,
    [colour(path.to.dark), colour(path.to.light)] as const,
  ];

  /** Each pixel of the path, and whether it's a dash. */
  const filled = new Map<number, Pixel>();
  const dashes = new Set<number>();
  for (let k = 0; k + 1 < path.corners.length; k++) {
    const [[x0, y0], [x1, y1]] = [path.corners[k]!, path.corners[k + 1]!];
    const [dx, dy] = [Math.sign(x1 - x0), Math.sign(y1 - y0)];
    const steps = Math.abs(x1 - x0) + Math.abs(y1 - y0);
    for (let s = 0; s <= steps; s++) {
      const [x, y] = [x0 + dx * s, y0 + dy * s];
      for (const p of [
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x + 1, y + 1],
      ] as const) {
        filled.set(at(p), p);
      }
      if ((x + y) % 2) dashes.add(at(dx ? [x, y + 1] : [x + 1, y]));
    }
  }
  const under = (x: number) => x >= path.under[0] && x <= path.under[1];
  // An index the map draws nothing with: the corner's.
  const empty = flat[0]!;
  for (const [x, y] of filled.values()) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const p = at([x + dx, y + dy]);
        if (!filled.has(p) && flat[p] === empty) flat[p] = edge;
      }
    }
  }
  for (const [p, [x]] of filled) {
    if (under(x)) continue;
    flat[p] = (x < path.turns ? first : second)[dashes.has(p) ? 1 : 0];
  }
  (image.swizzled ? swizzle(flat, width, height) : flat).copy(file, pixels);
  return null;
}
