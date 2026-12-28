/**
 * Which of an armor texture's colors are the piece's body and which its trim,
 * so each can take a dye of its own.
 *
 * The palette is sorted into eight groups of like color, shading aside. The
 * body is the color a set's five pieces have the most of between them. Every
 * way to share the groups out is tried, for the one that keeps what looks like
 * the body in it, and cuts through the texture where its colors meet hard, not
 * where one shades into the other: a highlight is part of what it lies on.
 */
import {
  clamp,
  COLORS,
  hueApart,
  hueOf,
  SIDE,
  smoothstep,
  toLab,
  type Lab,
  type Texture,
} from "./color.js";

export const GROUPS = 8;
/** A group of like colors: its share of the piece, then its mean color. */
export interface Group {
  share: number;
  L: number;
  chroma: number;
  hue: number;
  /** Chroma for its lightness: what a color keeps in the light and in the shade. */
  strength: number;
}

export interface Piece {
  texture: Texture;
  labs: readonly Lab[];
  groups: readonly Group[];
  /** Each palette entry's group. */
  groupOf: readonly number[];
  /** How much each pair of groups shades into each other. */
  soft: readonly (readonly number[])[];
  features: readonly (readonly number[])[];
  centers: readonly (readonly number[])[];
}

/** Two colors this near to each other (OKLab) shade into each other. */
const SOFT_STEP = 0.075;
/** Below this strength a color counts as gray. */
const GRAY = 0.07;

const squared = (a: readonly number[], b: readonly number[]) =>
  a.reduce((s, x, i) => s + (x - b[i]!) ** 2, 0);
const labApart = (a: Lab, b: Lab) => Math.sqrt(squared(a, b));

export function sortPiece(texture: Texture): Piece {
  const { rgb, uses } = texture.palette;
  const labs = rgb.map(toLab);
  const features = labs.map(([L, a, b]) => [a / (L + 0.12), b / (L + 0.12), L * 0.22]);
  const nearest = (x: readonly number[], centers: readonly (readonly number[])[]) => {
    let best = 0;
    centers.forEach((c, k) => {
      if (squared(x, c) < squared(x, centers[best]!)) best = k;
    });
    return best;
  };
  // The most used color, then whichever is farthest from those picked, by how much it's used.
  let centers: number[][] = [features[uses.indexOf(Math.max(...uses))]!];
  while (centers.length < GROUPS) {
    let [most, pick] = [-1, 0];
    features.forEach((x, i) => {
      const v = uses[i]! * Math.min(...centers.map((c) => squared(x, c)));
      if (v > most) [most, pick] = [v, i];
    });
    centers.push(features[pick]!);
  }
  let groupOf: number[] = [];
  for (let round = 0; round < 30; round++) {
    groupOf = features.map((x) => nearest(x, centers));
    centers = centers.map((center, k) => {
      const sum = [0, 0, 0];
      let n = 0;
      features.forEach((x, i) => {
        if (groupOf[i] !== k) return;
        n += uses[i]!;
        x.forEach((v, j) => (sum[j]! += v * uses[i]!));
      });
      return n ? sum.map((v) => v / n) : center;
    });
  }
  const groups = centers.map((center, k): Group => {
    const sum = [0, 0, 0];
    let n = 0;
    labs.forEach((lab, i) => {
      if (groupOf[i] !== k) return;
      n += uses[i]!;
      lab.forEach((v, j) => (sum[j]! += v * uses[i]!));
    });
    const [L, a, b] = sum.map((v) => v / (n || 1e-9)) as [number, number, number];
    return {
      share: n / texture.texels.length,
      L,
      chroma: Math.hypot(a, b),
      hue: hueOf(a, b),
      strength: Math.hypot(center[0]!, center[1]!),
    };
  });
  const soft = centers.map(() => centers.map(() => 0));
  forNeighbors(texture.texels, (i, j) => {
    const [a, b] = [groupOf[i]!, groupOf[j]!];
    if (a === b || Math.min(labs[i]![0], labs[j]![0]) <= 0.2) return;
    const near = 1 - labApart(labs[i]!, labs[j]!) / SOFT_STEP;
    if (near <= 0) return;
    soft[a]![b]! += near;
    soft[b]![a]! += near;
  });
  return { texture, labs, groups, groupOf, soft, features, centers };
}

/** Each texel beside the one to its right, and the one below it. */
function forNeighbors(texels: Uint8Array, visit: (i: number, j: number) => void) {
  for (let y = 0; y < SIDE; y++)
    for (let x = 0; x < SIDE; x++) {
      const at = y * SIDE + x;
      if (x < SIDE - 1) visit(texels[at]!, texels[at + 1]!);
      if (y < SIDE - 1) visit(texels[at]!, texels[at + SIDE]!);
    }
}

/** A color that stands for a body: a hue, or gray. */
export type Body = Pick<Group, "hue" | "strength">;

/** A set's body: the hue, or gray, its pieces have the most of; real color counts for more. */
export function bodyOf(pieces: readonly Piece[]): Body {
  const all = pieces.flatMap((p) => p.groups);
  let most = -1;
  let body: Body = all[0]!;
  for (const g of all) {
    let sum = 0;
    for (const o of all) {
      if (!alike(o, g)) continue;
      sum += o.share * (o.strength > GRAY ? 1 : 0.45) * (o.L < 0.16 ? 0.3 : 1);
    }
    if (sum > most) [most, body] = [sum, g];
  }
  return body;
}

const alike = (o: Group, body: Body) =>
  body.strength > GRAY ? o.strength > GRAY && hueApart(o.hue, body.hue) < 28 : o.strength <= GRAY;

/** How much of a piece has the body's color. */
export const bodyShare = (piece: Piece, body: Body) =>
  piece.groups.reduce((s, g) => s + (alike(g, body) ? g.share : 0), 0);

/** The piece's own main color, whatever its set's is. */
export function ownBody(piece: Piece): Body {
  const weight = piece.groups.map(
    (g) => g.share * (0.7 + Math.min(0.3, g.strength) * 3) * (g.L < 0.16 ? 0.4 : 1),
  );
  return piece.groups[weight.indexOf(Math.max(...weight))]!;
}

/** How much a group looks like the body: 1 surely, -1 surely not, 0 in the deep shade. */
function likeness(g: Group, body: Body): number {
  const lit = clamp((g.L - 0.1) / 0.15);
  if (body.strength <= GRAY) return lit * clamp((0.085 - g.strength) / 0.04, -1);
  const hue = clamp((44 - hueApart(g.hue, body.hue)) / 18, -1);
  return lit * Math.min(hue, clamp((g.strength - 0.055) / 0.04, -1));
}

/** `Split.bits` of one that isn't made of groups. */
export const BY_COLOR = -1;

export interface Split {
  /** The groups that are body, a bit each, or BY_COLOR. */
  bits: number;
  /** Each palette entry's part in the body, 0 to 1. */
  mask: readonly number[];
  /** The body's share of the piece. */
  share: number;
  /** The splotches it leaves (`splotches`). */
  splotch: number;
}

/** The groups that are body, for a weight on cutting through smooth texture. */
export function chooseGroups(piece: Piece, body: Body, smooth: number): number {
  let like = piece.groups.map((g) => likeness(g, body));
  const found = piece.groups.reduce((s, g, k) => s + Math.max(0, like[k]!) * g.share, 0);
  if (found < 0.08) like = piece.groups.map((g) => likeness(g, ownBody(piece)));
  let [best, pick] = [Infinity, 0];
  for (let bits = 1; bits < 1 << GROUPS; bits++) {
    let cost = 0;
    for (let k = 0; k < GROUPS; k++) {
      const side = (bits >> k) & 1;
      cost -= (side ? 1 : -1) * like[k]! * piece.groups[k]!.share;
      for (let j = k + 1; j < GROUPS; j++)
        if (((bits >> j) & 1) !== side)
          cost += (smooth * 4 * piece.soft[k]![j]!) / piece.texture.texels.length;
    }
    if (cost < best) [best, pick] = [cost, bits];
  }
  return pick;
}

/**
 * The split with these groups as body. A deep shadow has no color to tell it
 * by, so it goes with whatever it lies in.
 */
export function splitWith(piece: Piece, bits: number, body: Body): Split {
  const { labs, features, centers, groupOf, texture } = piece;
  const isBody = (k: number) => ((bits >> k) & 1) === 1;
  const hard = features.map((x, i) => {
    let [inside, outside] = [0, 0];
    centers.forEach((c, k) => {
      const e = Math.exp(-squared(x, c) / 0.0006);
      if (isBody(k)) inside += e;
      else outside += e;
    });
    if (inside + outside < 1e-12) return isBody(groupOf[i]!) ? 1 : 0;
    return inside / (inside + outside);
  });
  const dark = labs.map(([L], i) =>
    body.strength <= GRAY && isBody(groupOf[i]!) ? 0 : 1 - smoothstep(L, 0.13, 0.3),
  );
  const sum = new Float64Array(COLORS);
  const weight = new Float64Array(COLORS);
  for (let y = 0; y < SIDE; y++)
    for (let x = 0; x < SIDE; x++) {
      const i = texture.texels[y * SIDE + x]!;
      if (dark[i]! <= 0) continue;
      for (let v = Math.max(-3, -y); v <= Math.min(3, SIDE - 1 - y); v++)
        for (let u = Math.max(-3, -x); u <= Math.min(3, SIDE - 1 - x); u++) {
          const j = texture.texels[(y + v) * SIDE + x + u]!;
          const w = (1 - dark[j]!) / (1 + u * u + v * v);
          sum[i]! += w * hard[j]!;
          weight[i]! += w;
        }
    }
  const mask = hard.map((m, i) =>
    dark[i]! > 0 && weight[i]! > 0.5 ? m * (1 - dark[i]!) + (dark[i]! * sum[i]!) / weight[i]! : m,
  );
  return {
    bits,
    mask,
    share: piece.groups.reduce((s, g, k) => s + (isBody(k) ? g.share : 0), 0),
    splotch: splotches(piece, mask),
  };
}

/** A split made color by color, by hand, where no choice of groups will do. */
export function splitByColor(piece: Piece, isBody: (i: number) => boolean): Split {
  const mask = piece.labs.map((_, i) => (isBody(i) ? 1 : 0));
  const { uses } = piece.texture.palette;
  return {
    bits: BY_COLOR,
    mask,
    share: uses.reduce((s, n, i) => s + n * mask[i]!, 0) / piece.texture.texels.length,
    splotch: splotches(piece, mask),
  };
}

/** Neighboring texels nearly the same to the eye that a split puts on different sides, a share of the piece. */
export function splotches({ labs, texture }: Piece, mask: readonly number[]): number {
  let n = 0;
  forNeighbors(texture.texels, (i, j) => {
    const [a, b] = [labs[i]!, labs[j]!];
    if (Math.min(a[0], b[0]) < 0.22 || labApart(a, b) >= 0.06) return;
    n += Math.abs(mask[i]! - mask[j]!);
  });
  return n / texture.texels.length;
}

const SPLOTCHY = 0.04;
/** The usual weight, and the smoother ones tried when it leaves splotches. */
export const SMOOTH = 1.1;
export const SMOOTHER = [1.6, 2.4, 3.5, 5] as const;

/** The usual split, or a smoother one where that leaves splotches, as long as it keeps the trim. */
export function splitPiece(piece: Piece, body: Body): Split {
  const at = (smooth: number) => splitWith(piece, chooseGroups(piece, body, smooth), body);
  const first = at(SMOOTH);
  let best = first;
  for (const smooth of SMOOTHER) {
    if (best.splotch < SPLOTCHY) break;
    const next = at(smooth);
    if (Math.abs(next.share - first.share) > 0.22 || next.share > 0.93 || next.share < 0.12)
      continue;
    if (next.splotch < best.splotch * 0.8) best = next;
  }
  return best;
}
