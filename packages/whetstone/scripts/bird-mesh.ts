// Builds blob/bird-mesh.h, the little bird of village.bird (blob/village-bird.c), from the
// songbird the game draws in the Hunter's House: it perches on the window sill when you
// walk in. Its meshes are in the effect pack (effect/ef_00.pac, the same on every disc):
// mesh 28 is it perched. It becomes a pose of vertex colours with the light baked in, in
// 1/32 of a game unit, feet at the origin, facing +z, +y up.
//
// The game paints the bird with a texture; the blob draws with vertex colours only, so
// each vertex takes the colour of the texture where the model's UVs put it, recoloured
// to the palette below (blue back, cream belly, orange beak and feet).
//
//   pnpm --filter whetstone exec tsx scripts/bird-mesh.ts [--from <data-bin dir>] [--check]
//
// The data-bin dir is an `unpack` output (default: mhfu-extract's .cache). --check fails
// if the header on disk differs from what the game's files make. Then
// `pnpm --filter whetstone blob`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readPac } from "mhfu-extract/src/models/pac.js";
import { readPmo } from "mhfu-extract/src/models/pmo.js";
import { isTmh, readTmh } from "mhfu-extract/src/models/tmh.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, "../blob/bird-mesh.h");
const UNIT = 32;

/** The effect pack's meshes, in the order the blob numbers its poses. */
const POSES = [{ name: "perched", mesh: 28 }];

type Rgb = [number, number, number];
const hex = (s: string): Rgb => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as Rgb;
const BACK = hex("#4a78b8");
const BELLY = hex("#f4e8cc");
const BEAK = hex("#f4a73a");

const LIGHT = ((v: Rgb): Rgb => {
  const l = Math.hypot(...v);
  return v.map((x) => x / l) as Rgb;
})([0.35, 0.85, 0.45]);

/** A colour with the baked light on it: a warm key from above and a cool floor. */
function lit(rgb: Rgb, n: Rgb): Rgb {
  const k = Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
  const shade = 0.72 + 0.4 * k;
  return rgb.map((c, i) => Math.min(1, c * shade * (i === 2 ? 1.0 : 1.02))) as Rgb;
}

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

const dataBin = arg("--from") ?? path.join(here, "../../mhfu-extract/.cache/mhfu/data-bin");
const entries = readPac(readFileSync(path.join(dataBin, "effect/ef_00.pac")));
const pmo = readPmo(entries.find((e) => e.magic === "pmo")!.data);
const textures = readTmh(entries.find((e) => isTmh(e.data))!.data);

/** The texture's colour at (u, v), bilinear, 0..1. */
function sample(texture: number, u: number, v: number): Rgb {
  const t = textures[texture]!;
  const x = Math.min(t.width - 1.001, Math.max(0, u * t.width - 0.5));
  const y = Math.min(t.height - 1.001, Math.max(0, v * t.height - 0.5));
  const x0 = Math.floor(x),
    y0 = Math.floor(y),
    fx = x - x0,
    fy = y - y0;
  const at = (px: number, py: number, c: number) => t.rgba[(py * t.width + px) * 4 + c]! / 255;
  return [0, 1, 2].map((c) => {
    const top = at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx;
    const bottom = at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx;
    return top * (1 - fy) + bottom * fy;
  }) as Rgb;
}

/** The game's brown sparrow, in our palette: pale bits cream, the yellow bits orange, the rest blue. */
function recolour([r, g, b]: Rgb): Rgb {
  const lum = 0.3 * r + 0.59 * g + 0.11 * b;
  const sat = Math.max(r, g, b) - Math.min(r, g, b);
  if (r > 0.75 && g > 0.55 && b < 0.6 && sat > 0.3) return BEAK;
  if (lum > 0.58) return BELLY.map((c) => Math.min(1, c * (0.92 + 0.5 * (lum - 0.58)))) as Rgb;
  const k = Math.min(1.25, Math.max(0.55, 0.55 + 1.6 * lum));
  return BACK.map((c) => Math.min(1, c * k)) as Rgb;
}

interface Built {
  name: string;
  verts: { rgb: Rgb; p: Rgb }[];
  index: number[];
}

const built: Built[] = POSES.map(({ name, mesh }) => {
  const verts: Built["verts"] = [];
  const index: number[] = [];
  for (const prim of pmo.meshes[mesh]!.primitives) {
    const texture = pmo.materials[prim.materialIndex]!.textureIndex;
    const base = verts.length;
    for (const v of prim.geometry.vertices) {
      const p = v.position.map((c, a) => c * pmo.scale[a]!) as Rgb;
      const rgb = v.uv ? recolour(sample(texture, v.uv[0], v.uv[1])) : BACK;
      const n = (v.normal ?? [0, 1, 0]) as Rgb;
      verts.push({ rgb: lit(rgb, n), p });
    }
    for (const t of prim.geometry.triangles) index.push(base + t[0], base + t[1], base + t[2]);
  }
  return { name, verts, index };
});

// Feet at the origin: the perched pose's lowest vertices set where that is, and every pose
// moves by the same amount, so a wingbeat stays about the same bird.
const perched = built[0]!.verts.map((v) => v.p);
const floor = Math.min(...perched.map((p) => p[1]));
const feet = perched.filter((p) => p[1] < floor + 1.5);
const centre: Rgb = [
  feet.reduce((s, p) => s + p[0], 0) / feet.length,
  floor,
  feet.reduce((s, p) => s + p[2], 0) / feet.length,
];
for (const pose of built)
  for (const v of pose.verts) v.p = v.p.map((c, a) => c - centre[a]!) as Rgb;

const to16 = (x: number) => {
  const n = Math.round(x * UNIT);
  if (n < -32768 || n > 32767) throw new Error(`a vertex is out of the s16 range: ${x}`);
  return n;
};
const abgr = ([r, g, b]: Rgb) =>
  ((0xff << 24) |
    (Math.round(b * 255) << 16) |
    (Math.round(g * 255) << 8) |
    Math.round(r * 255)) >>>
  0;

let top = 0;
const verts: string[] = [];
const index: string[] = [];
const poseRows: string[] = [];
let vertAt = 0;
let indexAt = 0;
for (const pose of built) {
  for (const v of pose.verts) {
    top = Math.max(top, v.p[1]);
    verts.push(
      `  {0x${abgr(v.rgb).toString(16).padStart(8, "0")}u, ${v.p.map(to16).join(", ")}, 0},`,
    );
  }
  index.push(`  ${pose.index.join(", ")},`);
  poseRows.push(`  {${vertAt}u, ${indexAt}u, ${pose.index.length}u}, /* ${pose.name} */`);
  vertAt += pose.verts.length;
  indexAt += pose.index.length;
}

const text = `/* Generated by scripts/bird-mesh.ts: village.bird's bird, from the game's own songbird. Do not edit. */
#ifndef RF_BIRD_MESH_H
#define RF_BIRD_MESH_H

struct bird_vert {
  u32 colour; /* ABGR8888 */
  s16 x, y, z;
  u16 pad;
};

/* Where a pose's vertices and its triangle indices (local to its vertices) begin in the tables below. */
struct bird_pose {
  u16 first_vert;
  u16 first_index;
  u16 indices;
};

/* A model unit is 1/32 of a game unit. */
#define BIRD_UNIT ${UNIT}
/* The perched bird's height, in model units: the arrow goes above it. */
#define BIRD_TOP ${to16(built[0]!.verts.reduce((m, v) => Math.max(m, v.p[1]), 0))}

#define BIRD_POSES ${built.length}u
#define BIRD_VERTS ${vertAt}u
#define BIRD_INDICES ${indexAt}u
#define POSE_PERCHED 0u


static const struct bird_pose bird_poses[BIRD_POSES] = {
${poseRows.join("\n")}
};

static const struct bird_vert bird_verts[BIRD_VERTS] = {
${verts.join("\n")}
};

static const u16 bird_index[BIRD_INDICES] = {
${index.join("\n")}
};

#endif
`;

if (process.argv.includes("--check")) {
  const now = readFileSync(OUT, "utf8");
  if (now !== text) {
    console.error("blob/bird-mesh.h is not what scripts/bird-mesh.ts makes: run it");
    process.exit(1);
  }
  console.log("blob/bird-mesh.h matches");
} else {
  writeFileSync(OUT, text);
  console.log(
    `wrote blob/bird-mesh.h: ${built.map((p) => `${p.name} ${p.verts.length} verts, ${p.index.length / 3} triangles`).join("; ")}; ${top.toFixed(1)} units tall`,
  );
}
