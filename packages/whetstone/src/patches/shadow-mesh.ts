/**
 * A monster's shadow mesh (`hud.monsterShadows`, `blob/monster-shadows.c`): its
 * model with only the triangles its shadow needs, and only what places them.
 * Laid flat, a body covers nearly every point twice or more, so about half of
 * its triangles never show. Which to keep is worked out ahead, from the
 * monster's own motions (`scripts/shadow-mesh.ts`), a bit a triangle; the
 * mesh is built from them and the disc's own model.
 */
import { isPac, readPac } from "mhfu-extract/src/models/pac.js";
import { isPmo, readPmo } from "mhfu-extract/src/models/pmo.js";
import { fnv1a } from "../hash.js";

/** Bones the GE has at once. */
const BONES = 8;
/**
 * What a draw costs, and a bone of it, against one bone's part of one vertex: its call, and the 13
 * commands a bone's matrix is, which the blob writes and the GE reads.
 */
const DRAW_COST = 80;
const BONE_COST = 40;
/** Vertices drawn a triangle, about, in strips. */
const CORNERS = 1.5;
const PRIM = 0x04;
const STRIP = 4;
/** A draw of the meshes that are always there. */
const TOGETHER = 0xff;
/** The most of them the blob has in memory at once, in bytes: `POOL` in blob/monster-shadows.c. */
export const SHADOW_MESH_POOL = 80 * 1024;
/** A mesh's head: its joints, its meshes, its draws, a bit a mesh that's drawn together and its looks; then for each draw its list, its bones and its part. */
export const SHADOW_MESH_HEAD = 20;
export const SHADOW_MESH_BATCH = 16;
/** After the draws, for each part and mesh it's of: that mesh's materials in it, a bit each, the mesh and the part. */
export const SHADOW_MESH_LOOK = 12;
/** As many parts as the blob has bits for, and materials. */
const PARTS = 32;
const MATERIALS = 64;

export interface ShadowVertex {
  /** As the model has it, 16 bits each: the skinning matrix scales it. */
  position: [number, number, number];
  /** A bone and its weight, of 0x80. */
  weights: [number, number][];
}

export interface ShadowModel {
  vertices: ShadowVertex[];
  triangles: [number, number, number][];
  /** The mesh each triangle is of: the game shows and hides them whole, as parts break. */
  meshOf: number[];
  meshes: number;
  /** And its material: the game leaves out those whose alpha is 0, as a horn's once it's broken. */
  materialOf: number[];
}

/** What the committed bits were worked out from, and them. */
export interface ShadowKept {
  /** The monsters of this shape: one, and those that are it in other colours. */
  species: readonly number[];
  /** `modelHash` of the model. */
  hash: number;
  joints: number;
  /** Meshes the game may hide, as a severed tail: drawn by themselves, and nothing goes for being behind them. */
  apart: readonly number[];
  /** Looks (`lookOf`) the game may hide, those hidden at once together: each of these is drawn by itself too. */
  hidden: readonly (readonly number[])[];
  kept: string;
}

/** The model of a monster's package (`emmodel/emNN.pac`), its first. */
export function packageModel(pac: Buffer): Buffer | null {
  if (!isPac(pac)) return null;
  return readPac(pac).find((entry) => isPmo(entry.data))?.data ?? null;
}

/** Of its shape alone: a monster's other colours are the same. */
export function modelHash({
  vertices,
  triangles,
  meshOf,
  meshes,
  materialOf,
}: ShadowModel): number {
  const words = [meshes];
  for (const { position, weights } of vertices) {
    words.push(...position, weights.length);
    for (const w of weights) words.push(...w);
  }
  for (const t of triangles) words.push(...t);
  words.push(...meshOf, ...materialOf);
  return fnv1a(new Uint8Array(Int32Array.from(words).buffer));
}

/**
 * Every triangle of a model, on vertices joined wherever only their look differs. In an order of their
 * places' own, as a monster's other colours have the same in another.
 */
export function shadowModel(pmo: Buffer): ShadowModel {
  const vertices: ShadowVertex[] = [];
  const triangles: ShadowModel["triangles"] = [];
  const meshOf: number[] = [];
  const materialOf: number[] = [];
  const known = new Map<string, number>();
  const model = readPmo(pmo);
  model.meshes.forEach((mesh, m) => {
    // A glow, added to what's behind it or taken from it, casts none.
    if (mesh.blend === "add" || mesh.blend === "revsub") return;
    for (const { bones, geometry, materialIndex } of mesh.primitives) {
      // The game leaves out what's clear.
      if (model.materials[materialIndex]!.diffuse >>> 24 === 0) continue;
      const at = geometry.vertices.map((v) => {
        if (v.sizes.position !== 2 || !v.weights) throw new Error("a vertex the shadow can't take");
        const position = v.position.map((c) => Math.round(c * 0x7fff)) as [number, number, number];
        const weights = v.weights
          .map((w, k): [number, number] => [bones[k]!, Math.round(w * 0x80)])
          .filter(([, w]) => w > 0)
          .sort((a, b) => a[0] - b[0]);
        // Whole again after the rounding, as the GE takes them as they come.
        const most = weights.reduce((a, b) => (b[1] > a[1] ? b : a), weights[0] ?? [0, 0]);
        most[1] += 0x80 - weights.reduce((n, [, w]) => n + w, 0);
        if (!weights.length || weights.some(([bone]) => bone === undefined || bone < 0)) {
          throw new Error("a vertex with no bone");
        }
        const key = `${position}/${weights}`;
        let index = known.get(key);
        if (index === undefined) {
          index = vertices.length;
          known.set(key, index);
          vertices.push({ position, weights });
        }
        return index;
      });
      for (const t of geometry.triangles) {
        const corners = [at[t[0]]!, at[t[1]]!, at[t[2]]!] as [number, number, number];
        if (new Set(corners).size < 3) continue;
        triangles.push(corners);
        meshOf.push(m);
        materialOf.push(materialIndex);
      }
    }
  });
  return inOrder({ vertices, triangles, meshOf, materialOf, meshes: model.meshes.length });
}

function inOrder({ vertices, triangles, meshOf, materialOf, meshes }: ShadowModel): ShadowModel {
  const words = vertices.map((v) => [...v.position, ...v.weights.flat()]);
  const compare = (a: readonly number[], b: readonly number[]) => {
    for (let k = 0; k < a.length && k < b.length; k++) if (a[k] !== b[k]) return a[k]! - b[k]!;
    return a.length - b.length;
  };
  const order = [...vertices.keys()].sort((a, b) => compare(words[a]!, words[b]!));
  const place: number[] = [];
  order.forEach((v, k) => (place[v] = k));
  // From its lowest corner on, so it faces the way it did.
  const all = triangles.map((t, i) => {
    const [a, b, c] = t.map((v) => place[v]!) as [number, number, number];
    const low = Math.min(a, b, c);
    const turned = low === a ? [a, b, c] : low === b ? [b, c, a] : [c, a, b];
    return [meshOf[i]!, ...turned, materialOf[i]!] as [number, number, number, number, number];
  });
  all.sort(compare);
  return {
    vertices: order.map((v) => vertices[v]!),
    triangles: all.map(([, a, b, c]) => [a, b, c]),
    meshOf: all.map(([m]) => m),
    materialOf: all.map((t) => t[4]),
    meshes,
  };
}

/** The triangles as strips, the longest from each start. Which way they face is lost: a shadow has no back. */
export function strips(triangles: readonly (readonly [number, number, number])[]): number[][] {
  const edge = (a: number, b: number) => Math.min(a, b) * 0x10000 + Math.max(a, b);
  const byEdge = new Map<number, number[]>();
  triangles.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const e = edge(t[k]!, t[(k + 1) % 3]!);
      const list = byEdge.get(e);
      if (list) list.push(i);
      else byEdge.set(e, [i]);
    }
  });
  const used = new Uint8Array(triangles.length);
  const across = (a: number, b: number) => {
    const list = byEdge.get(edge(a, b));
    if (list) for (const i of list) if (!used[i]) return i;
    return undefined;
  };
  /** How many triangles it goes on to: a strip started at the loneliest leaves fewer strays. */
  const goesOn = (i: number) => {
    const [a, b, c] = triangles[i]!;
    used[i] = 1;
    const n =
      Number(across(a, b) !== undefined) +
      Number(across(b, c) !== undefined) +
      Number(across(c, a) !== undefined);
    used[i] = 0;
    return n;
  };
  const ways = Uint8Array.from(triangles, (_, i) => goesOn(i));
  const out: number[][] = [];
  for (;;) {
    let start = -1,
      fewest = 4;
    for (let i = 0; i < triangles.length && fewest; i++) {
      if (used[i]) continue;
      if (ways[i]! < fewest) {
        start = i;
        fewest = ways[i]!;
      }
    }
    if (start < 0) return out;
    let best: { strip: number[]; from: number[] } = { strip: [], from: [] };
    for (let turn = 0; turn < 3; turn++) {
      const t = triangles[start]!;
      const strip = [t[turn]!, t[(turn + 1) % 3]!, t[(turn + 2) % 3]!];
      const from = [start];
      used[start] = 1;
      for (;;) {
        const [a, b] = [strip[strip.length - 2]!, strip[strip.length - 1]!];
        const next = across(a, b);
        if (next === undefined) break;
        used[next] = 1;
        from.push(next);
        strip.push(triangles[next]!.find((v) => v !== a && v !== b)!);
      }
      for (const i of from) used[i] = 0;
      if (from.length > best.from.length) best = { strip, from };
    }
    for (const i of best.from) used[i] = 1;
    for (const i of best.from) {
      const t = triangles[i]!;
      for (let k = 0; k < 3; k++)
        for (const j of byEdge.get(edge(t[k]!, t[(k + 1) % 3]!))!)
          if (!used[j]) ways[j] = goesOn(j);
    }
    out.push(best.strip);
  }
}

/** A mesh's material, as one number: what the game shows or hides. */
export const lookOf = (mesh: number, material: number) => mesh * MATERIALS + material;

/** What's shown or hidden at once: all but what's apart is the first. */
export interface Part {
  /** The mesh it's of, when that's drawn apart; TOGETHER for the rest. */
  mesh: number;
  triangles: number[];
}

/** A model's triangles by the part they're in. */
export function parts(
  { meshOf, materialOf }: Pick<ShadowModel, "meshOf" | "materialOf">,
  { apart, hidden }: Pick<ShadowKept, "apart" | "hidden">,
): Part[] {
  const all = new Map<string, Part>([["255/-1", { mesh: TOGETHER, triangles: [] }]]);
  meshOf.forEach((m, i) => {
    const mesh = apart.includes(m) ? m : TOGETHER;
    const key = `${mesh}/${hidden.findIndex((of) => of.includes(lookOf(m, materialOf[i]!)))}`;
    const part = all.get(key) ?? { mesh, triangles: [] };
    part.triangles.push(i);
    all.set(key, part);
  });
  return [...all.values()];
}

interface Batch {
  /** Its place among the parts. */
  part: number;
  bones: number[];
  strips: number[][];
}

/** The triangles that are kept in the draws that cost the GE least, each on the bones it has at once: each part's by themselves. */
export function batches(model: ShadowModel, of: readonly Part[]): Batch[] {
  return of.flatMap(({ triangles }, part) =>
    draws(
      model,
      triangles.map((i) => model.triangles[i]!),
      part,
    ),
  );
}

/** The parts of the triangles that are kept, less those with none left: what one covers, others do. */
function keptParts(model: ShadowModel, mesh: ShadowKept): Part[] {
  const own = keptOf(model, mesh.kept);
  return parts(model, mesh)
    .map((part) => ({ ...part, triangles: part.triangles.filter((i) => own[i]) }))
    .filter((part, k) => !k || part.triangles.length);
}

/** Triangles on the same bones. */
interface Kind {
  triangles: number[];
  bones: number[];
}

function draws(model: ShadowModel, kept: ShadowModel["triangles"], part: number): Batch[] {
  // By the bones they're on, of which there are far fewer kinds than triangles.
  const kinds = new Map<string, Kind>();
  kept.forEach((t, i) => {
    const bones: number[] = [];
    for (const v of t)
      for (const [bone] of model.vertices[v]!.weights) if (!bones.includes(bone)) bones.push(bone);
    bones.sort((a, b) => a - b);
    const kind = kinds.get(`${bones}`);
    if (kind) kind.triangles.push(i);
    else kinds.set(`${bones}`, { triangles: [i], bones });
  });
  // Two are one draw when that costs less. Every vertex of a draw is worked out over all of its bones.
  const cost = (bones: number, n: number) => DRAW_COST + bones * (BONE_COST + n * CORNERS);
  const all: (Kind | null)[] = [...kinds.values()];
  const saves = (one: Kind, two: Kind) => {
    let bones = one.bones.length;
    for (const bone of two.bones) if (!one.bones.includes(bone)) bones++;
    if (bones > BONES) return 0;
    const [m, n] = [one.triangles.length, two.triangles.length];
    return cost(one.bones.length, m) + cost(two.bones.length, n) - cost(bones, m + n);
  };
  // Each one's best of those after it, found again only when that's gone.
  const best = all.map(() => ({ saves: 0, with: -1 }));
  const find = (a: number) => {
    best[a] = { saves: 0, with: -1 };
    for (let b = a + 1; b < all.length; b++) {
      const two = all[b];
      const own = two ? saves(all[a]!, two) : 0;
      if (own > best[a].saves) best[a] = { saves: own, with: b };
    }
  };
  all.forEach((kind, a) => {
    if (kind!.bones.length > BONES) throw new Error("a triangle on more bones than the GE has");
    find(a);
  });
  for (;;) {
    let a = -1;
    best.forEach((own, k) => {
      if (all[k] && own.saves > (a < 0 ? 0 : best[a]!.saves)) a = k;
    });
    if (a < 0) break;
    const b = best[a]!.with;
    const [one, two] = [all[a]!, all[b]!];
    const joined = {
      triangles: [...one.triangles, ...two.triangles],
      bones: [...new Set([...one.bones, ...two.bones])].sort((x, y) => x - y),
    };
    all[a] = all[b] = null;
    all.push(joined);
    best.push({ saves: 0, with: -1 });
    all.forEach((kind, k) => {
      if (!kind || k === all.length - 1) return;
      if (best[k]!.with === a || best[k]!.with === b) find(k);
      const own = saves(kind, joined);
      if (own > best[k]!.saves) best[k] = { saves: own, with: all.length - 1 };
    });
  }
  return all
    .flatMap((kind) => kind ?? [])
    .map(({ bones, triangles }) => ({
      part,
      bones,
      strips: strips(triangles.sort((a, b) => a - b).map((i) => kept[i]!)),
    }));
}

/** The bits, a triangle each, and back. */
export const packKept = (kept: readonly boolean[]): string => {
  const out = Buffer.alloc(Math.ceil(kept.length / 8));
  kept.forEach((k, i) => k && (out[i >> 3]! |= 1 << (i & 7)));
  return out.toString("base64");
};
export function keptOf(model: ShadowModel, packed: string): Uint8Array {
  const bits = Buffer.from(packed, "base64");
  if (bits.length !== Math.ceil(model.triangles.length / 8)) throw new Error("another model's");
  return Uint8Array.from(model.triangles, (_, i) => (bits[i >> 3]! >> (i & 7)) & 1);
}

/** One batch's display list, then its indices and vertices, which it finds from its own place. */
function batchData(model: ShadowModel, { bones, strips }: Batch): Buffer {
  const used = [...new Set(strips.flat())];
  const place = new Map(used.map((v, i) => [v, i]));
  const wide = used.length > 256;
  const format =
    ((bones.length - 1) << 14) | // weights a vertex
    ((wide ? 2 : 1) << 11) | // indices of 16 or 8 bits
    (1 << 9) | // weights of 8 bits
    (2 << 7); // a position of 16
  const count = strips.reduce((n, s) => n + s.length, 0);
  const weights = bones.length + (bones.length & 1);
  const stride = weights + 6;
  const listBytes = (5 + strips.length + 2) * 4;
  const indexBytes = (count * (wide ? 2 : 1) + 3) & ~3;
  const out = Buffer.alloc((listBytes + indexBytes + used.length * stride + 3) & ~3);
  let at = 0;
  const put = (word: number) => (at = out.writeUInt32LE(word >>> 0, at));
  put(0x14000000); // ORIGIN: addresses are from here
  put(0x10000000);
  put(0x12000000 | format);
  put(0x02000000 | listBytes);
  put(0x01000000 | (listBytes + indexBytes));
  for (const s of strips) put((PRIM << 24) | (STRIP << 16) | s.length);
  put(0x13000000); // as the game's own lists end
  put(0x0b000000);
  for (const v of strips.flat()) {
    at = wide ? out.writeUInt16LE(place.get(v)!, at) : out.writeUInt8(place.get(v)!, at);
  }
  used.forEach((v, i) => {
    const from = listBytes + indexBytes + i * stride;
    const { position, weights: own } = model.vertices[v]!;
    for (const [bone, w] of own) out.writeUInt8(w, from + bones.indexOf(bone));
    position.forEach((c, k) => out.writeInt16LE(c, from + weights + k * 2));
  });
  return out;
}

/** A monster's mesh as the blob reads it: SHADOW_MESH_HEAD, SHADOW_MESH_BATCH a draw, SHADOW_MESH_LOOK a part's mesh, then the draws' lists. */
export function shadowMesh(model: ShadowModel, kept: ShadowKept): Buffer {
  const of = keptParts(model, kept);
  const all = batches(model, of);
  const lists = all.map((b) => batchData(model, b));
  if (model.meshes > 32 || of.length > PARTS || Math.max(...model.materialOf) >= MATERIALS) {
    throw new Error("more meshes, parts or materials than the blob has bits for");
  }
  const looks = of.flatMap(({ triangles }, part) =>
    [...new Set(triangles.map((i) => model.meshOf[i]!))].map((mesh) => {
      const look = Buffer.alloc(SHADOW_MESH_LOOK);
      for (const i of triangles) {
        const m = model.materialOf[i]!;
        if (model.meshOf[i] === mesh) look[m >> 3]! |= 1 << (m & 7);
      }
      look.set([mesh, part], 8);
      return look;
    }),
  );
  const looksAt = SHADOW_MESH_HEAD + all.length * SHADOW_MESH_BATCH;
  const head = Buffer.alloc(looksAt + looks.length * SHADOW_MESH_LOOK);
  const together = new Set(
    of.flatMap(({ mesh, triangles }) =>
      mesh === TOGETHER ? triangles.map((i) => model.meshOf[i]!) : [],
    ),
  );
  const bits = [...together].reduce((n, m) => n | (1 << m), 0) >>> 0;
  [kept.joints, model.meshes, all.length, bits, looks.length].forEach((v, k) =>
    head.writeUInt32LE(v, k * 4),
  );
  let at = head.length;
  all.forEach(({ bones, part }, k) => {
    const from = SHADOW_MESH_HEAD + k * SHADOW_MESH_BATCH;
    head.writeUInt32LE(at, from);
    head.writeUInt8(bones.length, from + 4);
    head.writeUInt8(part, from + 5);
    bones.forEach((b, i) => head.writeUInt8(b, from + 8 + i));
    at += lists[k]!.length;
  });
  Buffer.concat(looks).copy(head, looksAt);
  return Buffer.concat([head, ...lists]);
}

/** What the GE is given for a mesh: for its script. */
export function shadowMeshCost(model: ShadowModel, mesh: ShadowKept) {
  const all = batches(model, keptParts(model, mesh));
  const drawn = all.map((b) => b.strips.reduce((n, s) => n + s.length, 0));
  return {
    draws: all.length,
    /** A vertex is worked out over each bone of its draw. */
    weights: all.reduce((n, b, k) => n + drawn[k]! * b.bones.length, 0),
    bones: all.reduce((n, b) => n + b.bones.length, 0),
    vertices: drawn.reduce((n, v) => n + v, 0),
  };
}
