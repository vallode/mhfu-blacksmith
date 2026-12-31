/**
 * The bare hunters' meshes for the blob's crowd (`rf_ghost_meshes`), built
 * from the user's own disc at patch time: the male and female hunter as the
 * site draws it with nothing on but clothes (the default hair, face and
 * leggings' skeleton), skinned to the player's 21 bones, with one 256x128
 * 8-bit texture atlas each.
 *
 * Table layout (little-endian; offsets are bytes from the table's start):
 * - a header of two entries (0 male, 1 female), nine words each: `nv`,
 *   `nstrips`, `nindices`, then the offsets of `verts`, `lens`, `indices`,
 *   `inv`, `clut`, `tex`; then, from word `GHOST_LOD_HEADER` (18), two
 *   entries of five words: `lod_nstrips`, `lod_nindices`, the offsets of
 *   `lod_lens`, `lod_indices` (see below), and `far_verts`;
 * - `verts`: `nv` records of 32 bytes: f32 x y z (bind position), s16 nx ny
 *   nz (smooth normal times 32767), u16 u v (atlas UV, 0x8000 is 1.0), four
 *   u8 joints, four u8 weights (sorted descending, summing to 255), 2 zero.
 *   The `far_verts` the far strips index come first, so a pose only far
 *   copies use is skinned that far and no further;
 * - `lens`: u16 indices of each triangle strip; `indices`: the strips one
 *   after the other, u16 (the strips are drawn with culling off, so the
 *   winding doesn't matter);
 * - `lod_lens`, `lod_indices`: a second, coarser set of strips over the
 *   same vertices (about `LOD_TRIANGLES` triangles, by edge collapses that
 *   merge a vertex into a neighbour), for far copies; laid out as the full
 *   set;
 * - `inv`: the 21 inverse bind matrices, 16 f32 each;
 * - `clut`: 256 RGBA5551 colours (0 is transparent), and `tex`: the 256x128
 *   atlas as palette indices. Both start on a 16-byte boundary of the
 *   address the table is linked at.
 */
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { bindMatrices, invertAffine } from "mhfu-extract/src/models/animation.js";
import {
  composeHunter,
  HUNTER_ARMOR,
  readHunterPiece,
  type ArmorSlot,
  type HunterModel,
} from "mhfu-extract/src/models/hunter.js";
import {
  dyeHair,
  facePath,
  hairstylePath,
  HUNTER_FACE,
  HUNTER_HAIR_COLOR,
  HUNTER_HAIRSTYLE,
  maskFace,
} from "mhfu-extract/src/models/look.js";
import { readPac } from "mhfu-extract/src/models/pac.js";
import { skinTexturePath } from "mhfu-extract/src/models/skin.js";
import { readTmh, type TmhImage } from "mhfu-extract/src/models/tmh.js";
import { armorModelPath } from "mhfu-extract/src/tables/armor-models.js";
import type { GameData } from "../game/load.js";

/**
 * Room the blob keeps for one hunter's vertices and strips. The larger mesh has
 * 1727 vertices, and room for one more takes 140 bytes of the town bank.
 */
export const GHOST_MAX_VERTS = 1760;
export const GHOST_MAX_STRIPS = 1024;

const ATLAS_W = 256;
const ATLAS_H = 128;
const CELL = 64;
const COLUMNS = ATLAS_W / CELL;
const BONES = 21;
const VERT_BYTES = 32;
const HEADER_WORDS = 9;
/** The word where the LOD entries (`GHOST_LOD_WORDS` words each) start. */
export const GHOST_LOD_HEADER = 18;
export const GHOST_LOD_WORDS = 5;
/** About how many triangles a far copy draws. */
export const LOD_TRIANGLES = 600;

type Sex = "m" | "f";

/** One sex's mesh as the table holds it, apart from where it lands. */
export interface GhostMesh {
  nv: number;
  verts: Buffer;
  lens: number[];
  indices: number[];
  lodLens: number[];
  lodIndices: number[];
  /** The records `lodIndices` reaches: the first `farVerts` once `farFirst` has run, else all. */
  farVerts: number;
  inv: Float32Array;
  clut: Buffer;
  tex: Buffer;
}

interface Flat {
  pos: number[];
  uv: number[];
  joints: number[];
  weights: number[];
  texOfVert: number[];
  tris: number[];
  nv: number;
}

const SKIN_PENALTY = 0.01;
const UV_PENALTY = 0.01;

/** The bare hunter's meshes joined into one: positions, UVs, top four bone weights, triangles. */
function flatten(hunter: HunterModel): Flat {
  const f: Flat = { pos: [], uv: [], joints: [], weights: [], texOfVert: [], tris: [], nv: 0 };
  const scale = hunter.pmo.scale;
  for (const mesh of hunter.pmo.meshes) {
    for (const prim of mesh.primitives) {
      const base = f.nv;
      const tex = hunter.pmo.materials[prim.materialIndex]!.textureIndex;
      for (const v of prim.geometry.vertices) {
        f.pos.push(
          Math.fround(v.position[0] * scale[0]),
          Math.fround(v.position[1] * scale[1]),
          Math.fround(v.position[2] * scale[2]),
        );
        const [u, w] = v.uv ?? [0, 0];
        f.uv.push(u * mesh.uvScale[0], w * mesh.uvScale[1]);
        const byBone = new Map<number, number>();
        v.weights?.forEach((weight: number, slot: number) => {
          const bone = prim.bones[slot] ?? -1;
          if (bone >= 0 && weight > 0) byBone.set(bone, (byBone.get(bone) ?? 0) + weight);
        });
        let top = [...byBone].sort((a, b) => b[1] - a[1]).slice(0, 4);
        if (!top.length) top = [[0, 1]];
        const total = top.reduce((s, [, w]) => s + w, 0);
        for (let k = 0; k < 4; k++) {
          f.joints.push(top[k]?.[0] ?? 0);
          f.weights.push(top[k] ? top[k]![1] / total : 0);
        }
        f.texOfVert.push(tex);
        f.nv++;
      }
      for (const t of prim.geometry.triangles) f.tris.push(base + t[0], base + t[1], base + t[2]);
    }
  }
  return f;
}

/** RGBA5551 of an 8-bit RGBA colour (alpha bit set for alpha >= 128). */
const to5551 = (r: number, g: number, b: number, a: number) =>
  ((a >= 128 ? 1 : 0) << 15) | ((b >> 3) << 10) | ((g >> 3) << 5) | (r >> 3);

/**
 * The textures the mesh uses, 64x64 each, side by side in a 256x128 atlas
 * of palette indices (0 transparent). Colours are cut to 5551 first; more
 * than 255 of those are reduced by median cut.
 */
function buildAtlas(textures: readonly TmhImage[], used: readonly number[]) {
  if (used.length > COLUMNS * (ATLAS_H / CELL)) throw new Error("too many textures for the atlas");
  const cell = new Map<number, [number, number]>();
  const colour = new Int32Array(ATLAS_W * ATLAS_H).fill(-1); // 5-bit-per-channel RGB, or -1
  used.forEach((t, i) => {
    const ox = (i % COLUMNS) * CELL;
    const oy = Math.floor(i / COLUMNS) * CELL;
    cell.set(t, [ox, oy]);
    const im = textures[t];
    if (!im || im.width !== CELL || im.height !== CELL) throw new Error("expected 64x64 textures");
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const o = (y * CELL + x) * 4;
        if (im.rgba[o + 3]! < 128) continue;
        const c5 = to5551(im.rgba[o]!, im.rgba[o + 1]!, im.rgba[o + 2]!, 255) & 0x7fff;
        colour[(oy + y) * ATLAS_W + ox + x] = c5;
      }
  });
  const counts = new Map<number, number>();
  for (const c of colour) if (c >= 0) counts.set(c, (counts.get(c) ?? 0) + 1);
  const palette: number[] = []; // 5551 colours with the opaque bit, entry 1 on
  const indexOf = new Map<number, number>();
  if (counts.size <= 255) {
    for (const c of counts.keys()) indexOf.set(c, palette.push(c | 0x8000));
  } else {
    // Median cut over the 5-bit colours, weighted by use.
    const channel = (c: number, k: number) => ((c >> (5 * k)) & 31) * 8 + 4;
    const boxes: [number, number][][] = [[...counts]];
    while (boxes.length < 255) {
      let best = -1;
      let bestScore = 0;
      let bestChannel = 0;
      boxes.forEach((box, i) => {
        if (box.length < 2) return;
        let size = 0;
        for (const [, n] of box) size += n;
        for (let k = 0; k < 3; k++) {
          let lo = 255;
          let hi = 0;
          for (const [c] of box) {
            lo = Math.min(lo, channel(c, k));
            hi = Math.max(hi, channel(c, k));
          }
          const score = (hi - lo) * Math.sqrt(size);
          if (score > bestScore) {
            bestScore = score;
            best = i;
            bestChannel = k;
          }
        }
      });
      if (best < 0) break;
      const box = boxes[best]!.sort(
        (a, b) => channel(a[0], bestChannel) - channel(b[0], bestChannel),
      );
      let half = 0;
      let size = 0;
      for (const [, n] of box) size += n;
      let run = 0;
      while (half < box.length - 1 && run + box[half]![1] <= size / 2) run += box[half++]![1];
      half = Math.max(1, half);
      boxes.splice(best, 1, box.slice(0, half), box.slice(half));
    }
    boxes.forEach((box, i) => {
      const sum = [0, 0, 0];
      let n = 0;
      for (const [c, w] of box) {
        for (let k = 0; k < 3; k++) sum[k]! += ((c >> (5 * k)) & 31) * w;
        n += w;
        indexOf.set(c, i + 1);
      }
      const q = sum.map((s) => Math.min(31, Math.round(s / n)));
      palette.push(q[0]! | (q[1]! << 5) | (q[2]! << 10) | 0x8000);
    });
  }
  const clut = Buffer.alloc(256 * 2);
  palette.forEach((c, i) => clut.writeUInt16LE(c, (i + 1) * 2));
  const tex = Buffer.alloc(ATLAS_W * ATLAS_H);
  colour.forEach((c, i) => {
    if (c >= 0) tex[i] = indexOf.get(c)!;
  });
  return { clut, tex, cell };
}

/**
 * Greedy triangle strips: from the triangles with the fewest unused
 * neighbours first, each strip grows across shared edges (any shared edge
 * continues a strip, since the winding is ignored), starting from the
 * rotation of its first triangle that runs longest.
 */
function stripify(tris: readonly (readonly [number, number, number])[]): number[][] {
  const edges = new Map<number, number[]>();
  const key = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a);
  const edgesOf = (t: readonly [number, number, number]) => [
    key(t[0], t[1]),
    key(t[1], t[2]),
    key(t[2], t[0]),
  ];
  tris.forEach((t, i) => {
    for (const e of edgesOf(t)) (edges.get(e) ?? edges.set(e, []).get(e)!).push(i);
  });
  const used = new Uint8Array(tris.length);
  const free = (t: number) => {
    let n = 0;
    for (const e of edgesOf(tris[t]!)) for (const u of edges.get(e)!) if (u !== t && !used[u]) n++;
    return n;
  };
  const order = tris.map((_, i) => i).sort((a, b) => free(a) - free(b) || a - b);
  const strips: number[][] = [];
  for (const first of order) {
    if (used[first]) continue;
    let best: { strip: number[]; seen: number[] } | undefined;
    for (let rot = 0; rot < 3; rot++) {
      const t = tris[first]!;
      const strip = [t[rot % 3]!, t[(rot + 1) % 3]!, t[(rot + 2) % 3]!];
      const seen = [first];
      used[first] = 1;
      for (;;) {
        const e = key(strip[strip.length - 2]!, strip[strip.length - 1]!);
        const next = edges.get(e)!.find((u) => !used[u]);
        if (next === undefined) break;
        used[next] = 1;
        seen.push(next);
        const apex = tris[next]!.find(
          (v) => v !== strip[strip.length - 2] && v !== strip[strip.length - 1],
        );
        strip.push(apex ?? strip[strip.length - 1]!);
      }
      for (const u of seen) used[u] = 0;
      if (!best || seen.length > best.seen.length) best = { strip, seen };
    }
    for (const u of best!.seen) used[u] = 1;
    strips.push(best!.strip);
  }
  return strips;
}

/**
 * Decimates `tris` over the vertex records `verts` to about `target`
 * triangles by half-edge collapses, cheapest first by the quadric error
 * (Garland and Heckbert) plus penalties for joining different skinning or
 * texture coordinates. It works on the mesh welded by position, so a UV seam
 * (one position, several records) collapses as one: every record of the
 * vanishing position takes the record of the target position next to it, in
 * its own texture island, and a collapse some island can't follow is skipped.
 * Nothing new is made, only records the table already has. Open borders
 * never move, and a collapse that flips a triangle or pinches the surface is
 * skipped.
 */
export function decimate(
  verts: Buffer,
  tris: readonly (readonly [number, number, number])[],
  target: number,
): [number, number, number][] {
  const nv = verts.length / VERT_BYTES;
  const rp = (v: number, i: number) => verts.readFloatLE(v * VERT_BYTES + i * 4);
  const uvDist = (a: number, b: number) =>
    Math.hypot(
      ((verts.readUInt16LE(a * VERT_BYTES + 18) - verts.readUInt16LE(b * VERT_BYTES + 18)) /
        0x8000) *
        2,
      (verts.readUInt16LE(a * VERT_BYTES + 20) - verts.readUInt16LE(b * VERT_BYTES + 20)) / 0x8000,
    );
  const skinDiff = (a: number, b: number) => {
    const m = new Map<number, number>();
    for (let k = 0; k < 4; k++) {
      const ja = verts[a * VERT_BYTES + 22 + k]!;
      const jb = verts[b * VERT_BYTES + 22 + k]!;
      m.set(ja, (m.get(ja) ?? 0) + verts[a * VERT_BYTES + 26 + k]!);
      m.set(jb, (m.get(jb) ?? 0) - verts[b * VERT_BYTES + 26 + k]!);
    }
    let sum = 0;
    for (const x of m.values()) sum += Math.abs(x);
    return sum / 510;
  };
  // Welding: group = a position (to 0.01).
  const groupOf = new Int32Array(nv);
  const gpos: number[][] = [];
  const recs: number[][] = [];
  const byPos = new Map<string, number>();
  for (let v = 0; v < nv; v++) {
    const p = [rp(v, 0), rp(v, 1), rp(v, 2)];
    const k = p.map((x) => x.toFixed(2)).join();
    let g = byPos.get(k);
    if (g === undefined) {
      g = gpos.length;
      byPos.set(k, g);
      gpos.push(p);
      recs.push([]);
    }
    groupOf[v] = g;
    recs[g]!.push(v);
  }
  const ng = gpos.length;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of gpos)
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i]!, p[i]!);
      hi[i] = Math.max(hi[i]!, p[i]!);
    }
  const diag = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);

  const rt = tris.map((t) => [...t] as [number, number, number]); // records
  const gt = rt.map((t) => t.map((v) => groupOf[v]!) as [number, number, number]); // groups
  const alive = new Uint8Array(rt.length).fill(1);
  const of: Set<number>[] = Array.from({ length: ng }, () => new Set());
  gt.forEach((t, i) => t.forEach((g) => of[g]!.add(i)));
  const normal = (t: readonly number[], moved = -1, to = -1) => {
    const p = (g: number) => gpos[g === moved ? to : g]!;
    const [a, b, c] = [p(t[0]!), p(t[1]!), p(t[2]!)];
    const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
    const w = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
    return [
      u[1]! * w[2]! - u[2]! * w[1]!,
      u[2]! * w[0]! - u[0]! * w[2]!,
      u[0]! * w[1]! - u[1]! * w[0]!,
    ];
  };
  // Quadrics (symmetric 4x4, ten numbers) from the planes of each position's triangles.
  const q = new Float64Array(ng * 10);
  const edgeCount = new Map<number, number>();
  const key = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a);
  gt.forEach((t) => {
    const n = normal(t);
    const len = Math.hypot(n[0]!, n[1]!, n[2]!);
    if (len > 0) {
      const un = n.map((x) => x / len);
      const d = -(un[0]! * gpos[t[0]]![0]! + un[1]! * gpos[t[0]]![1]! + un[2]! * gpos[t[0]]![2]!);
      const m = [
        un[0]! ** 2,
        un[0]! * un[1]!,
        un[0]! * un[2]!,
        un[0]! * d,
        un[1]! ** 2,
        un[1]! * un[2]!,
        un[1]! * d,
        un[2]! ** 2,
        un[2]! * d,
        d * d,
      ];
      for (const g of t) for (let i = 0; i < 10; i++) q[g * 10 + i]! += (m[i]! * len) / 2;
    }
    for (let k = 0; k < 3; k++) {
      const e = key(t[k]!, t[(k + 1) % 3]!);
      edgeCount.set(e, (edgeCount.get(e) ?? 0) + 1);
    }
  });
  const locked = new Uint8Array(ng);
  for (const [e, n] of edgeCount)
    if (n !== 2) {
      locked[Math.floor(e / 65536)] = 1;
      locked[e % 65536] = 1;
    }

  /** For each record of `u` in a live triangle, the record of `v` beside it; undefined if one has none. */
  const follow = (u: number, v: number): Map<number, number> | undefined => {
    const out = new Map<number, number>();
    for (const t of of[u]!) {
      const tri = rt[t]!;
      const a = tri[gt[t]!.indexOf(u)]!;
      for (const b of tri) {
        if (groupOf[b] !== v) continue;
        const cur = out.get(a);
        if (cur === undefined || uvDist(a, b) < uvDist(a, cur)) out.set(a, b);
      }
    }
    // A triangle holding both ends vanishes, so only records in surviving ones must follow.
    for (const t of of[u]!) {
      if (gt[t]!.includes(v)) continue;
      if (!out.has(rt[t]![gt[t]!.indexOf(u)]!)) return undefined;
    }
    return out;
  };
  const cost = (u: number, v: number) => {
    const [x, y, z] = gpos[v]! as [number, number, number];
    const m = (i: number) => q[u * 10 + i]! + q[v * 10 + i]!;
    const e =
      m(0) * x * x +
      2 * m(1) * x * y +
      2 * m(2) * x * z +
      2 * m(3) * x +
      m(4) * y * y +
      2 * m(5) * y * z +
      2 * m(6) * y +
      m(7) * z * z +
      2 * m(8) * z +
      m(9);
    const to = follow(u, v);
    if (!to) return Infinity;
    let skin = 0;
    let uv = 0;
    for (const [a, b] of to) {
      skin = Math.max(skin, skinDiff(a, b));
      uv = Math.max(uv, uvDist(a, b));
    }
    return Math.max(0, e) + diag * diag * (SKIN_PENALTY * skin * skin + UV_PENALTY * uv * uv);
  };
  const neighbours = (g: number) => {
    const out = new Set<number>();
    for (const t of of[g]!) for (const w of gt[t]!) if (w !== g) out.add(w);
    return out;
  };
  const stamp = new Uint32Array(ng);
  // A binary heap of [cost, u, v, stamp u, stamp v]: u merges into v.
  type Item = [number, number, number, number, number];
  const heap: Item[] = [];
  const push = (item: Item) => {
    let i = heap.push(item) - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent]![0] <= heap[i]![0]) break;
      [heap[parent], heap[i]] = [heap[i]!, heap[parent]!];
      i = parent;
    }
  };
  const pop = (): Item => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        let s = i;
        for (const c of [2 * i + 1, 2 * i + 2])
          if (c < heap.length && heap[c]![0] < heap[s]![0]) s = c;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i]!, heap[s]!];
        i = s;
      }
    }
    return top;
  };
  const offer = (u: number, v: number) => {
    if (locked[u]) return;
    const c = cost(u, v);
    if (c < Infinity) push([c, u, v, stamp[u]!, stamp[v]!]);
  };
  for (let g = 0; g < ng; g++) for (const w of neighbours(g)) offer(g, w);
  let count = rt.length;
  while (count > target && heap.length) {
    const [, u, v, su, sv] = pop();
    if (stamp[u] !== su || stamp[v] !== sv || !of[u]!.size || !of[v]!.size) continue;
    const shared = [...of[u]!].filter((t) => of[v]!.has(t));
    if (!shared.length) continue;
    const nu = neighbours(u);
    const nvs = neighbours(v);
    let common = 0;
    for (const w of nu) if (nvs.has(w)) common++;
    if (common !== shared.length) continue; // would pinch the surface
    let flips = false;
    for (const t of of[u]!) {
      if (shared.includes(t)) continue;
      const before = normal(gt[t]!);
      const after = normal(gt[t]!, u, v);
      const dot = before[0]! * after[0]! + before[1]! * after[1]! + before[2]! * after[2]!;
      const lb = Math.hypot(before[0]!, before[1]!, before[2]!);
      const la = Math.hypot(after[0]!, after[1]!, after[2]!);
      if (la < 1e-9 || dot / (lb * la) < 0.3) {
        flips = true;
        break;
      }
    }
    if (flips) continue;
    const to = follow(u, v);
    if (!to) continue;
    for (const t of shared) {
      alive[t] = 0;
      for (const w of gt[t]!) of[w]!.delete(t);
      count--;
    }
    for (const t of [...of[u]!]) {
      const k = gt[t]!.indexOf(u);
      gt[t]![k] = v;
      rt[t]![k] = to.get(rt[t]![k]!)!;
      of[v]!.add(t);
    }
    of[u]!.clear();
    for (let i = 0; i < 10; i++) q[v * 10 + i]! += q[u * 10 + i]!;
    stamp[v]!++;
    stamp[u]!++;
    for (const w of neighbours(v)) {
      offer(v, w);
      offer(w, v);
    }
  }
  return rt.filter((_, i) => alive[i]);
}

/** Splits `weights` (floats summing to 1, sorted descending) into bytes summing to 255. */
function quantise(weights: readonly number[]): number[] {
  const out = weights.map((w) => Math.floor(w * 255));
  const rest = 255 - out.reduce((s, n) => s + n, 0);
  const byRemainder = weights
    .map((w, i) => i)
    .filter((i) => weights[i]! > 0)
    .sort((a, b) => weights[b]! * 255 - out[b]! - (weights[a]! * 255 - out[a]!) || a - b);
  for (let i = 0; i < rest; i++) out[byRemainder[i % byRemainder.length]!]!++;
  return out;
}

function pieceFiles(game: GameData) {
  const names = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
  return (path: string): Buffer => {
    const index = names.get(path);
    if (index === undefined || index >= game.dataBin.fileCount)
      throw new Error(`no ${path} on the disc`);
    return game.dataBin.read(index);
  };
}

/** The bare hunter of `sex`: clothes, default hair and face, on the leggings' skeleton. */
function loadBare(read: (path: string) => Buffer, sex: Sex): HunterModel {
  const skin = readTmh(read(skinTexturePath(sex)));
  const piece = (slot: Parameters<typeof readHunterPiece>[0], file: string) =>
    readHunterPiece(slot, readPac(read(file)), skin);
  const skeleton = piece("leggings", armorModelPath("leggings", sex, 0)).bones;
  const armor = (Object.keys(HUNTER_ARMOR) as ArmorSlot[]).map((slot) =>
    slot === "helmet"
      ? dyeHair(piece(slot, hairstylePath(sex, HUNTER_HAIRSTYLE)), HUNTER_HAIR_COLOR)
      : piece(slot, armorModelPath(slot, sex, 0)),
  );
  const face = maskFace(piece("face", facePath(sex, HUNTER_FACE)), 0);
  return composeHunter(face ? [...armor, face] : armor, skeleton);
}

function buildMesh(read: (path: string) => Buffer, sex: Sex): GhostMesh {
  const hunter = loadBare(read, sex);
  const f = flatten(hunter);
  const used = [...new Set(f.texOfVert)].sort((a, b) => a - b);
  const { clut, tex, cell } = buildAtlas(hunter.textures, used);

  // Smooth normals over vertices at the same position (to 0.01).
  const posKey = (v: number) =>
    `${f.pos[v * 3]!.toFixed(2)},${f.pos[v * 3 + 1]!.toFixed(2)},${f.pos[v * 3 + 2]!.toFixed(2)}`;
  const sums = new Map<string, number[]>();
  for (let t = 0; t < f.tris.length; t += 3) {
    const [a, b, c] = [f.tris[t]!, f.tris[t + 1]!, f.tris[t + 2]!];
    const p = (v: number, i: number) => f.pos[v * 3 + i]!;
    const u = [0, 1, 2].map((i) => p(b, i) - p(a, i));
    const w = [0, 1, 2].map((i) => p(c, i) - p(a, i));
    const n = [
      u[1]! * w[2]! - u[2]! * w[1]!,
      u[2]! * w[0]! - u[0]! * w[2]!,
      u[0]! * w[1]! - u[1]! * w[0]!,
    ];
    for (const v of [a, b, c]) {
      const g = sums.get(posKey(v)) ?? sums.set(posKey(v), [0, 0, 0]).get(posKey(v))!;
      for (let i = 0; i < 3; i++) g[i]! += n[i]!;
    }
  }

  // Vertices are the source vertices told apart by position, skinning and atlas texel.
  const dedupe = new Map<string, number>();
  const records: Buffer[] = [];
  const remap = (v: number): number => {
    const [ox, oy] = cell.get(f.texOfVert[v]!)!;
    const clamp = (x: number, o: number) => Math.min(63, Math.max(0, Math.round(x))) + o;
    const iu = clamp(f.uv[v * 2]! * CELL, ox);
    const iv = clamp(f.uv[v * 2 + 1]! * CELL, oy);
    const key = `${f.pos.slice(v * 3, v * 3 + 3)}|${f.joints.slice(v * 4, v * 4 + 4)}|${f.weights.slice(v * 4, v * 4 + 4).map((x) => x.toFixed(3))}|${iu},${iv}`;
    let n = dedupe.get(key);
    if (n !== undefined) return n;
    n = records.length;
    dedupe.set(key, n);
    const rec = Buffer.alloc(VERT_BYTES);
    for (let i = 0; i < 3; i++) rec.writeFloatLE(f.pos[v * 3 + i]!, i * 4);
    const g = sums.get(posKey(v)) ?? [0, 1, 0];
    const len = Math.hypot(g[0]!, g[1]!, g[2]!) || 1;
    for (let i = 0; i < 3; i++) rec.writeInt16LE(Math.round((g[i]! / len) * 32767), 12 + i * 2);
    rec.writeUInt16LE(Math.round(((f.uv[v * 2]! * CELL + ox) / ATLAS_W) * 0x8000), 18);
    rec.writeUInt16LE(Math.round(((f.uv[v * 2 + 1]! * CELL + oy) / ATLAS_H) * 0x8000), 20);
    const order = [0, 1, 2, 3].sort(
      (a, b) => f.weights[v * 4 + b]! - f.weights[v * 4 + a]! || a - b,
    );
    const w = quantise(order.map((k) => f.weights[v * 4 + k]!));
    order.forEach((k, i) => {
      rec[22 + i] = f.joints[v * 4 + k]!;
      rec[26 + i] = w[i]!;
    });
    records.push(rec);
    return n;
  };
  const tris: [number, number, number][] = [];
  for (let t = 0; t < f.tris.length; t += 3)
    tris.push([remap(f.tris[t]!), remap(f.tris[t + 1]!), remap(f.tris[t + 2]!)]);

  const strips = stripify(tris);
  const verts = Buffer.concat(records);
  const lod = stripify(decimate(verts, tris, LOD_TRIANGLES));
  const inv = new Float32Array(BONES * 16);
  invBinds(hunter).forEach((m, i) => inv.set(m, i * 16));
  return {
    nv: records.length,
    verts,
    lens: strips.map((s) => s.length),
    indices: strips.flat(),
    lodLens: lod.map((s) => s.length),
    lodIndices: lod.flat(),
    farVerts: records.length,
    inv,
    clut,
    tex,
  };
}

function invBinds(hunter: HunterModel): number[][] {
  return bindMatrices(hunter.bones).map((m) => invertAffine(m) as number[]);
}

/**
 * `m` with the records its far strips index first, in their old order, then
 * the rest in theirs, and both strip sets renumbered to match: the same
 * triangles over the same records.
 */
export function farFirst(m: GhostMesh): GhostMesh {
  const far = new Uint8Array(m.nv);
  for (const v of m.lodIndices) {
    if (v >= m.nv) throw new Error(`a far strip indexes vertex ${v} of ${m.nv}`);
    far[v] = 1;
  }
  const order: number[] = [];
  for (let v = 0; v < m.nv; v++) if (far[v]) order.push(v);
  const farVerts = order.length;
  for (let v = 0; v < m.nv; v++) if (!far[v]) order.push(v);
  const to = new Uint32Array(m.nv);
  order.forEach((v, i) => (to[v] = i));
  return {
    ...m,
    verts: Buffer.concat(order.map((v) => m.verts.subarray(v * VERT_BYTES, (v + 1) * VERT_BYTES))),
    indices: m.indices.map((v) => to[v]!),
    lodIndices: m.lodIndices.map((v) => to[v]!),
    farVerts,
  };
}

/** Both sexes' meshes (male, female), far vertices first unless told not to, or why not. */
export function ghostMeshes(game: GameData, reorder = true): GhostMesh[] | string {
  try {
    const read = pieceFiles(game);
    return (["m", "f"] as const).map((sex) => {
      const m = buildMesh(read, sex);
      return reorder ? farFirst(m) : m;
    });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * The bare hunters' mesh table (see the module comment) as a function of the
 * address it's linked at, or why they can't be built from this disc.
 */
export function buildGhostMeshes(game: GameData): ((at: number) => Buffer) | string {
  const meshes = ghostMeshes(game);
  if (typeof meshes === "string") return meshes;
  for (const [i, m] of meshes.entries()) {
    if (m.nv > GHOST_MAX_VERTS)
      return `the hunter mesh ${i} has ${m.nv} vertices (room for ${GHOST_MAX_VERTS})`;
    if (m.lens.length > GHOST_MAX_STRIPS)
      return `the hunter mesh ${i} has ${m.lens.length} strips (room for ${GHOST_MAX_STRIPS})`;
  }
  return (at) => layoutGhostMeshes(meshes, at);
}

/** The table for `meshes` linked at `at`. */
export function layoutGhostMeshes(meshes: readonly GhostMesh[], at: number): Buffer {
  const align = (n: number, to: number) => Math.ceil(n / to) * to;
  const header = meshes.length * (HEADER_WORDS + GHOST_LOD_WORDS) * 4;
  const entries: number[][] = [];
  const lodEntries: number[][] = [];
  const parts: { offset: number; data: Buffer }[] = [];
  let cursor = header;
  const put = (data: Buffer, to = 4) => {
    cursor = align(at + cursor, to) - at;
    const offset = cursor;
    parts.push({ offset, data });
    cursor += data.length;
    return offset;
  };
  for (const m of meshes) {
    const lens = Buffer.alloc(align(m.lens.length * 2, 4));
    m.lens.forEach((n, i) => lens.writeUInt16LE(n, i * 2));
    const indices = Buffer.alloc(align(m.indices.length * 2, 4));
    m.indices.forEach((n, i) => indices.writeUInt16LE(n, i * 2));
    const inv = Buffer.from(m.inv.buffer, m.inv.byteOffset, m.inv.byteLength);
    entries.push([
      m.nv,
      m.lens.length,
      m.indices.length,
      put(m.verts),
      put(lens),
      put(indices),
      put(inv),
      put(m.clut, 16),
      put(m.tex, 16),
    ]);
    const lodLens = Buffer.alloc(align(m.lodLens.length * 2, 4));
    m.lodLens.forEach((n, i) => lodLens.writeUInt16LE(n, i * 2));
    const lodIndices = Buffer.alloc(align(m.lodIndices.length * 2, 4));
    m.lodIndices.forEach((n, i) => lodIndices.writeUInt16LE(n, i * 2));
    lodEntries.push([
      m.lodLens.length,
      m.lodIndices.length,
      put(lodLens),
      put(lodIndices),
      m.farVerts,
    ]);
  }
  const out = Buffer.alloc(align(cursor, 4));
  entries.forEach((e, i) =>
    e.forEach((word, k) => out.writeUInt32LE(word, (i * HEADER_WORDS + k) * 4)),
  );
  lodEntries.forEach((e, i) =>
    e.forEach((word, k) =>
      out.writeUInt32LE(word, (GHOST_LOD_HEADER + i * GHOST_LOD_WORDS + k) * 4),
    ),
  );
  for (const { offset, data } of parts) data.copy(out, offset);
  return out;
}
