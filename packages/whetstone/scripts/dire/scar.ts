/**
 * Scars for Dire monsters, painted where they are on the body: each texel of a
 * hide's texture is put back on the model, and a stroke there colours it or cuts
 * it away. So a cut crosses the texture's seams, and one side of a body whose
 * two sides share their texels can have its own (`split`).
 */
import type { TmhImage } from "mhfu-extract/src/models/tmh.js";
import type { Body, Triangle, V3 } from "./render.js";

/** Gives the triangles `mine` picks a copy of their texture, which it returns the number of. */
export function split(body: Body, texture: number, mine: (t: Triangle) => boolean): number {
  const own = body.textures[texture]!;
  const copy = body.textures.push({ ...own, rgba: Buffer.from(own.rgba) }) - 1;
  for (const t of body.triangles) if (t.texture === texture && mine(t)) t.texture = copy;
  return copy;
}

export type Brush = (at: V3, texel: { x: number; y: number; rgba: Buffer }) => void;

/** Calls `brush` once for each texel `texture`'s triangles (those `mine` picks) show, with its place on the body. */
export function paint(
  body: Body,
  texture: number,
  brush: Brush,
  mine?: (t: Triangle) => boolean,
): void {
  const image: TmhImage = body.textures[texture]!;
  const { width: w, height: h } = image;
  const place = new Map<number, V3>();
  for (const t of body.triangles) {
    if (t.texture !== texture || (mine && !mine(t))) continue;
    const [a, b, c] = t.uv.map(([u, v]) => [u * w, v * h]) as [number, number][];
    const area = (b![0]! - a![0]!) * (c![1]! - a![1]!) - (c![0]! - a![0]!) * (b![1]! - a![1]!);
    if (Math.abs(area) < 1e-6) continue;
    const span = (k: 0 | 1) => [Math.floor(Math.min(a![k]!, b![k]!, c![k]!)), Math.ceil(Math.max(a![k]!, b![k]!, c![k]!))]; // prettier-ignore
    for (let y = span(1)[0]!; y < span(1)[1]!; y++)
      for (let x = span(0)[0]!; x < span(0)[1]!; x++) {
        const px = x + 0.5, py = y + 0.5; // prettier-ignore
        const q = ((px - a![0]!) * (c![1]! - a![1]!) - (c![0]! - a![0]!) * (py - a![1]!)) / area;
        const r = ((b![0]! - a![0]!) * (py - a![1]!) - (px - a![0]!) * (b![1]! - a![1]!)) / area;
        // A little past the edge too, as a triangle shows part of the texels it crosses.
        if (q < -0.06 || r < -0.06 || q + r > 1.06) continue;
        const at = (((y % h) + h) % h) * w + (((x % w) + w) % w);
        const p = t.p;
        if (!place.has(at)) place.set(at, [0, 1, 2].map((k) => p[0]![k]! * (1 - q - r) + p[1]![k]! * q + p[2]![k]! * r) as V3); // prettier-ignore
      }
  }
  for (const [at, p] of place)
    brush(p, { x: at % w, y: Math.floor(at / w), rgba: image.rgba.subarray(at * 4, at * 4 + 4) });
}

/** Mixes `rgb` into a texel, `much` of 1. */
export function mix(rgba: Buffer, rgb: readonly number[], much: number): void {
  const m = Math.max(0, Math.min(1, much));
  for (let k = 0; k < 3; k++) rgba[k] = Math.round(rgba[k]! * (1 - m) + rgb[k]! * m);
}

const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
/** Smooth noise along a line, -1 to 1. */
export function wobble(x: number, seed: number): number {
  const i = Math.floor(x), f = x - i, s = f * f * (3 - 2 * f); // prettier-ignore
  return (hash(i + seed * 57) * (1 - s) + hash(i + 1 + seed * 57) * s) * 2 - 1;
}

type P2 = readonly [number, number];
/**
 * How far a point is into a stroke along `line`: over 0 inside it, 0 at its
 * edge, in the model's units. Its width goes from `wide[0]` to `wide[1]`, its
 * edge ragged by `rough`.
 */
export function stroke(
  p: P2,
  line: readonly P2[],
  wide: readonly number[],
  rough: number,
  seed: number,
): number {
  // prettier-ignore
  const lengths = line.slice(1).map((q, i) => Math.hypot(q[0] - line[i]![0], q[1] - line[i]![1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  let best = -Infinity, gone = 0; // prettier-ignore
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const d = [b[0] - a[0], b[1] - a[1]] as const;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (lengths[i]! ** 2))); // prettier-ignore
    const along = (gone + t * lengths[i]!) / total;
    const side = (p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0] > 0 ? 1 : 2;
    const at = along * (wide.length - 1), k = Math.min(wide.length - 2, Math.floor(at)); // prettier-ignore
    const half = (wide[k]! + (wide[k + 1]! - wide[k]!) * (at - k)) / 2;
    const far = Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t);
    best = Math.max(best, half + rough * wobble(along * 9, seed * 3 + side) - far);
    gone += lengths[i]!;
  }
  return best;
}
