/** The marks a skin is made of (`skins.ts`), drawn with `scar.ts`. */
import type { Body, Triangle, V3 } from "./render.js";
import { mix, paint, split, stroke } from "./scar.js";
import type { Layer } from "./skins.js";

export type P2 = readonly [number, number];
export interface Tear {
  line: P2[];
  wide: number[];
  rough?: number;
}
export const middle = (t: Triangle, k: 0 | 1 | 2) => (t.p[0]![k] + t.p[1]![k] + t.p[2]![k]) / 3;

/** A hole in a membrane: from `x, z`, `long` across and `tilt` along it, `wide` at its middle. */
export const hole = (x: number, z: number, long: number, wide: number, tilt: number): Tear => ({
  line: [
    [x - long / 2, z - tilt / 2],
    [x + long / 2, z + tilt / 2],
  ],
  wide: [wide * 0.6, wide, wide * 0.6],
  rough: wide * 0.18,
});

/** Tears one wing: cut through where the membrane is, its edges `rim`, `thin` of the model's units wide. */
export function tear(
  body: Body,
  texture: number,
  side: "left" | "right",
  tears: Tear[],
  look: {
    rim: V3;
    thin: number;
    seed: number;
    membrane: (at: V3, x: number, y: number) => boolean;
  },
): Layer {
  // prettier-ignore
  const sign = side === "left" ? 1 : -1;
  const own = split(body, texture, (t) => Math.sign(middle(t, 0)) === sign);
  paint(body, own, (at, { x, y, rgba }) => {
    if (!rgba[3] || !look.membrane(at, x, y)) return;
    const d = Math.max(
      ...tears.map(({ line, wide, rough = 5 }, i) =>
        stroke([Math.abs(at[0]), at[2]], line, wide, rough, look.seed + i),
      ),
    );
    if (d > -look.thin) mix(rgba, look.rim, 0.75);
    else if (d > -look.thin * 2.2) mix(rgba, look.rim, 0.25);
    if (d > 0) rgba[3] = 0;
  });
  return { of: texture, texture: own, where: side };
}

/**
 * Breaks off what's past `gone` of the points `on` has, and closes it with the
 * triangles of `stump`, each on three points that one draw still has, of a colour
 * of its own. Those are in a copy of the texture for a patch, `into` if it has one already.
 */
export function snap(
  body: Body,
  texture: number,
  part: { on: (p: V3) => boolean; gone: (p: V3) => boolean; stump: [V3, V3, V3][]; rgb: V3; into?: number }, // prettier-ignore
): Layer[] {
  const { on, gone, stump, rgb, into } = part;
  const off = body.triangles.filter(
    (t) => t.texture === texture && t.p.every(on) && t.p.some(gone),
  );
  body.triangles = body.triangles.filter((t) => !off.includes(t));
  const groups = new Set(off.map((t) => t.group));
  const normal = ([a, b, c]: V3[]): V3 => {
    const [d, e] = [b!, c!].map((q) => q.map((v, k) => v - a![k]!)) as [V3, V3];
    return [d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]];
  };
  const centre = (points: V3[]) => [0, 1, 2].map((k) => points.reduce((sum, p) => sum + p[k]!, 0) / points.length) as V3; // prettier-ignore
  const out = (p: V3[], from: V3) => normal(p).reduce((sum, n, k) => sum + n * (centre(p)[k]! - from[k]!), 0); // prettier-ignore
  // Which way round the part's triangles go, seen from outside it, so the stump's do too.
  const middleOf = centre(off.flatMap((t) => t.p));
  const way = Math.sign(off.reduce((sum, t) => sum + Math.sign(out(t.p, middleOf)), 0));
  const tip = centre(off.flatMap((t) => t.p.filter(gone)));
  const caps = stump.map((points): Triangle => {
    for (const group of groups) {
      const of = off.filter((t) => t.group === group);
      const at = points.map((to) => of.flatMap((t) => t.p.map((p, i) => ({ t, p, i }))).find(({ p }) => Math.hypot(...p.map((c, k) => c - to[k]!)) < 3)); // prettier-ignore
      if (at.some((a) => !a)) continue;
      const found = at as { t: Triangle; p: V3; i: number }[];
      // Its front is where the part was.
      if (-out(found.map((a) => a.p), tip) * way < 0) found.reverse(); // prettier-ignore
      return { ...of[0]!, p: found.map((a) => a.p), uv: found.map(({ t, i }) => t.uv[i]!), corners: found.map(({ t, i }) => t.corners[i]!) as Triangle["corners"] }; // prettier-ignore
    }
    throw new Error(`no draw has the stump's points ${points.join(" | ")}`);
  });
  body.triangles.push(...caps);
  const own = into ?? split(body, texture, (t) => caps.includes(t));
  caps.forEach((t) => (t.texture = own));
  paint(body, own, (_, { rgba }) => mix(rgba, rgb, 0.8), (t) => caps.includes(t)); // prettier-ignore
  const cut: Layer = { of: texture, texture, where: "cut", groups };
  return into === undefined ? [cut, { of: texture, texture: own, where: "patch", on: (t) => t.texture === own }] : [cut]; // prettier-ignore
}

export interface Cut {
  line: P2[];
  wide: number[];
  seed: number;
}
/** Old cuts, closed: a dark seam, pale skin grown over it and a paler edge. `flat` is the side they're seen from. */
export function healed(body: Body, texture: number, flat: (at: V3) => P2 | null, cuts: Cut[]) {
  paint(body, texture, (at, { rgba }) => {
    const p = flat(at);
    if (!p || !rgba[3]) return;
    const d = Math.max(...cuts.map(({ line, wide, seed }) => stroke(p, line, wide, 2, seed)));
    if (d > 5) mix(rgba, [152, 88, 78], 0.8);
    else if (d > 0) mix(rgba, [222, 176, 158], 0.85);
    else if (d > -3.5) mix(rgba, [190, 146, 128], 0.4);
  });
}
