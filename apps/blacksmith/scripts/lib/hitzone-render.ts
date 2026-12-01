/**
 * Draws the silhouettes for a monster's hitzone grid: the game's model in its
 * bind pose, projected to 2D, with each pixel assigned to the nearest hitbox
 * capsule and coloured by the hitzone value.
 *
 * Node-only (three, meshopt, sharp). The card layout is in
 * src/lib/hitzone-card.ts; scripts/generate-embeds.ts composes the two.
 */
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import sharp from "sharp";
import { glbWithoutTextures } from "./glb";
import {
  heatColor,
  HITZONE_TYPES,
  type DamageType,
  type HitzoneView,
} from "../../src/lib/hitzone-card";
import type { HitzoneValues } from "../../src/lib/types";

export type Vec3 = [number, number, number];
export interface Tri {
  a: Vec3;
  b: Vec3;
  c: Vec3;
}
export interface Capsule {
  start: Vec3;
  end: Vec3;
  radius: number;
  parts: string[];
}
export type Hitzones = Record<string, HitzoneValues>;

const MODEL_DIR = path.join(process.cwd(), "public/models/monsters");
const cache = new Map<number, Promise<{ tris: Tri[]; capsules: Capsule[] }>>();

async function loadModel(id: number) {
  let promise = cache.get(id);
  if (!promise) {
    promise = (async () => {
      const file = path.join(MODEL_DIR, `em${String(id).padStart(2, "0")}.glb`);
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder as never);
      const gltf = await loader.parseAsync(glbWithoutTextures(file), "");
      gltf.scene.updateMatrixWorld(true);
      const tris: Tri[] = [];
      const v = new THREE.Vector3();
      gltf.scene.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (!m.isMesh) return;
        m.skeleton.update();
        const pos = m.geometry.getAttribute("position") as THREE.BufferAttribute;
        const verts: Vec3[] = [];
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i);
          m.applyBoneTransform(i, v);
          v.applyMatrix4(m.matrixWorld);
          verts.push([v.x, v.y, v.z]);
        }
        const index = m.geometry.index;
        if (!index) return;
        for (let i = 0; i < index.count; i += 3) {
          tris.push({
            a: verts[index.getX(i)],
            b: verts[index.getX(i + 1)],
            c: verts[index.getX(i + 2)],
          });
        }
      });
      const hitboxes = JSON.parse(
        fs.readFileSync(
          path.join(MODEL_DIR, `em${String(id).padStart(2, "0")}.hitboxes.json`),
          "utf8",
        ),
      ) as { capsules: Capsule[] };
      return { tris, capsules: hitboxes.capsules };
    })();
    cache.set(id, promise);
  }
  return promise;
}

interface View {
  /** The 2D point a 3D point projects to, in model units. */
  project: (p: Vec3) => [number, number];
  /** Depth toward the camera: the larger, the nearer. */
  depth: (p: Vec3) => number;
}

/** An orthographic camera at `azimuth` (from +z toward +x) and `elevation` degrees. */
function isoView(azimuth: number, elevation: number): View {
  const az = (azimuth * Math.PI) / 180;
  const el = (elevation * Math.PI) / 180;
  const d: Vec3 = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  // Right = d × up, which keeps the head (+z) pointing right.
  const r: Vec3 = [-d[2], 0, d[0]];
  const rl = Math.hypot(r[0], r[2]);
  r[0] /= rl;
  r[2] /= rl;
  const u: Vec3 = [r[1] * d[2] - r[2] * d[1], r[2] * d[0] - r[0] * d[2], r[0] * d[1] - r[1] * d[0]];
  return {
    project: ([x, y, z]) => [x * r[0] + y * r[1] + z * r[2], -(x * u[0] + y * u[1] + z * u[2])],
    depth: ([x, y, z]) => x * d[0] + y * d[1] + z * d[2],
  };
}

const VIEWS: Record<HitzoneView, View> = {
  // Head is +z, so it faces right; y is up. The camera is at +x.
  side: { project: ([, y, z]) => [z, -y], depth: ([x]) => x },
  // From above: head right, the monster's left at the top. The camera is above (+y).
  top: { project: ([x, , z]) => [z, -x], depth: ([, y]) => y },
  // Front-right and above: the profile with a little depth. The low
  // elevation keeps Rathian's head and belly readable instead of flattening
  // the body into its wings.
  iso: isoView(60, 18),
};

/** A capsule's part as a hitzone key: the first of its parts the table names, preferring a specific one. */
function capsulePart(capsule: Capsule, hitzones: Hitzones): string | undefined {
  const keys = capsule.parts.filter((p) => p in hitzones);
  if (keys.length === 0) return undefined;
  return keys.find((p) => p !== "all") ?? keys[0];
}

interface Layout {
  width: number;
  height: number;
  scale: number;
  ox: number;
  oy: number;
}

function layoutFor(
  tris: Tri[],
  capsules: Capsule[],
  view: View,
  width: number,
  height: number,
  margin: number,
): Layout {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const add = ([x, y]: [number, number]) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const t of tris) {
    add(view.project(t.a));
    add(view.project(t.b));
    add(view.project(t.c));
  }
  for (const c of capsules) {
    add(view.project(c.start));
    add(view.project(c.end));
  }
  const bw = Math.max(1, maxX - minX);
  const bh = Math.max(1, maxY - minY);
  const scale = Math.min((width - 2 * margin) / bw, (height - 2 * margin) / bh);
  return {
    width,
    height,
    scale,
    ox: (width - bw * scale) / 2 - minX * scale,
    oy: (height - bh * scale) / 2 - minY * scale,
  };
}

interface PartMap {
  width: number;
  height: number;
  /** Per pixel: the index into `parts`, or -1 outside the silhouette. */
  map: Int16Array;
  alpha: Uint8Array;
  /** The parts drawn, in table order. */
  parts: { name: string; count: number }[];
}

/** Rasterise the silhouette and assign each inside pixel its nearest capsule. */
function partMap(
  tris: Tri[],
  capsules: Capsule[],
  hitzones: Hitzones,
  view: View,
  width: number,
  height: number,
  ss = 2,
  margin = 6,
): PartMap {
  const W = width * ss;
  const H = height * ss;
  const L = layoutFor(tris, capsules, view, W, H, margin * ss);
  const mask = new Uint8Array(W * H);
  // The nearest visible surface point, for choosing its capsule in 3D.
  const surf = new Float32Array(W * H * 3);
  const depth = new Float32Array(W * H).fill(-Infinity);
  const p2 = (p: Vec3): [number, number] => {
    const [x, y] = view.project(p);
    return [x * L.scale + L.ox, y * L.scale + L.oy];
  };

  // Silhouette: the union of every projected triangle, double-sided, keeping
  // the surface point of the triangle nearest the camera.
  for (const t of tris) {
    const [ax, ay] = p2(t.a);
    const [bx, by] = p2(t.b);
    const [cx, cy] = p2(t.c);
    const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(denom) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const wa = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / denom;
        const wb = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / denom;
        const wc = 1 - wa - wb;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const i = y * W + x;
        mask[i] = 1;
        const sx = wa * t.a[0] + wb * t.b[0] + wc * t.c[0];
        const sy = wa * t.a[1] + wb * t.b[1] + wc * t.c[1];
        const sz = wa * t.a[2] + wb * t.b[2] + wc * t.c[2];
        const d = view.depth([sx, sy, sz]);
        if (d > depth[i]) {
          depth[i] = d;
          surf[i * 3] = sx;
          surf[i * 3 + 1] = sy;
          surf[i * 3 + 2] = sz;
        }
      }
    }
  }

  // The parts the table has, and a capsule for each.
  const order = Object.keys(hitzones);
  const drawn: {
    name: string;
    count: number;
    fallback?: boolean;
    lines: { a: Vec3; b: Vec3; r: number }[];
  }[] = [];
  for (const name of order) {
    const lines: { a: Vec3; b: Vec3; r: number }[] = [];
    for (const c of capsules) {
      if (capsulePart(c, hitzones) !== name) continue;
      lines.push({ a: c.start, b: c.end, r: c.radius });
    }
    if (lines.length) drawn.push({ name, count: lines.length, lines });
  }
  // A part without a capsule ("other" on Conga, "belly" on Khezu) catches the
  // body pixels no capsule claims, rather than letting the nearest capsule
  // paint the whole silhouette.
  for (const name of order) {
    if (!drawn.some((d) => d.name === name))
      drawn.push({ name, count: 0, fallback: true, lines: [] });
  }

  // Each surface point goes to the capsule whose inflated surface is closest,
  // "all" (a catch-all) only when no specific part wins.
  const map = new Int16Array(W * H);
  map.fill(-1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      const px = surf[i * 3];
      const py = surf[i * 3 + 1];
      const pz = surf[i * 3 + 2];
      let best = Infinity;
      let bestPart = -1;
      for (let k = 0; k < drawn.length; k++) {
        const d = drawn[k];
        if (d.fallback) {
          if (1 < best) {
            best = 1;
            bestPart = k;
          }
          continue;
        }
        const penalty = d.name === "all" ? 1000 : 0;
        for (const l of d.lines) {
          const nd = dist3ToSegment(px, py, pz, l.a, l.b) / Math.max(1, l.r);
          if (nd + penalty < best) {
            best = nd + penalty;
            bestPart = k;
          }
        }
      }
      map[i] = bestPart;
    }
  }

  // Box-filter: alpha is coverage, the map is the majority part of the block.
  const alpha = new Uint8Array(width * height);
  const out = new Int16Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let cover = 0;
      const counts = new Map<number, number>();
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const i = (y * ss + sy) * W + x * ss + sx;
          if (mask[i]) {
            cover++;
            const p = map[i];
            counts.set(p, (counts.get(p) ?? 0) + 1);
          }
        }
      }
      alpha[y * width + x] = Math.round((cover / (ss * ss)) * 255);
      let best = -1;
      let n = 0;
      for (const [p, c] of counts) if (c > n) ((n = c), (best = p));
      out[y * width + x] = best;
    }
  }
  return {
    width,
    height,
    map: out,
    alpha,
    parts: drawn.map(({ name, count }) => ({ name, count })),
  };
}

function dist3ToSegment(px: number, py: number, pz: number, a: Vec3, b: Vec3) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = dx * dx + dy * dy + dz * dz;
  const t =
    len === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy + (pz - a[2]) * dz) / len));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy), pz - (a[2] + t * dz));
}

/** One damage type's heat-coloured silhouette, transparent outside, with a dark rim. */
async function heatmap(pm: PartMap, values: Hitzones, type: DamageType): Promise<Buffer> {
  const { width, height, map, alpha } = pm;
  const data = Buffer.alloc(width * height * 4);
  const inMask = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && alpha[y * width + x] > 100;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      if (alpha[i] === 0) continue;
      const part = map[i];
      const name = part >= 0 ? pm.parts[part]?.name : undefined;
      const value = name ? Number(values[name]?.[type] ?? 0) : 0;
      const [r, g, b] = heatColor(value);
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = alpha[i];
      if (!inMask(x - 1, y) && !inMask(x + 1, y)) {
        data[o] = 12;
        data[o + 1] = 14;
        data[o + 2] = 20;
      }
    }
  }
  // A 1px dark rim the coverage mask misses just outside the silhouette.
  const rim = Buffer.from(data);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (alpha[i] > 0) continue;
      if (inMask(x - 1, y) || inMask(x + 1, y) || inMask(x, y - 1) || inMask(x, y + 1)) {
        const o = i * 4;
        rim[o] = 12;
        rim[o + 1] = 14;
        rim[o + 2] = 20;
        rim[o + 3] = 255;
      }
    }
  }
  return sharp(rim, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
}

/**
 * One PNG per damage type for a monster's grid. The part map is computed once;
 * each type only recolours it.
 */
export async function hitzoneImages(
  monsterId: number,
  hitzones: Hitzones,
  view: HitzoneView,
  width = 315,
  height = 100,
): Promise<Record<DamageType, Buffer>> {
  const shape = await loadModel(monsterId);
  const pm = partMap(shape.tris, shape.capsules, hitzones, VIEWS[view], width, height);
  const images = {} as Record<DamageType, Buffer>;
  for (const type of HITZONE_TYPES) images[type] = await heatmap(pm, hitzones, type);
  return images;
}
