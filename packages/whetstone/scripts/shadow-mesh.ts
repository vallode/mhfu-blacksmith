// Works out which triangles each monster's shadow needs (src/shadow-mesh-data.ts, read by
// src/patches/shadow-mesh.ts). Its model is posed by its own motions and laid flat along light
// from all round; a triangle goes when every point it covers, in every one of them, is
// covered by another that stays. Then the mesh is held to poses and light it wasn't fitted to.
//
//   pnpm --filter whetstone exec tsx scripts/shadow-mesh.ts [<emID>...] [--from <data-bin dir>] [--check] [--picture out.png]
//
// Every monster takes some minutes; with emIDs, those and the others in their shape. --picture is one's, and
// writes nothing else.
//
// The data-bin dir is an `unpack` output (default: mhfu-extract's .cache). --check fails if the
// data on disk isn't what it finds. The data is only bits, a triangle each: no part of the model.
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { format, resolveConfig } from "prettier";
import {
  bindMatrices,
  composeMatrix,
  eulerToQuat,
  invertAffine,
  multiplyMatrices,
  type Clip,
  type Mat4,
} from "mhfu-extract/src/models/animation.js";
import { detachedBoneCounterparts } from "mhfu-extract/src/models/attach.js";
import { readPac } from "mhfu-extract/src/models/pac.js";
import { isPmo, readPmo } from "mhfu-extract/src/models/pmo.js";
import { packageModel as rigged } from "mhfu-extract/src/models/rig.js";
import { encodePng } from "mhfu-extract/src/models/png.js";
import {
  lookOf,
  modelHash,
  packKept,
  parts,
  SHADOW_MESH_POOL,
  shadowMesh,
  shadowMeshCost,
  shadowModel,
  type ShadowKept,
} from "../src/patches/shadow-mesh.js";
import { ShadowMaterials } from "./shadow-materials.js";
import { SHADOW_MESHES } from "../src/shadow-mesh-data.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, "../src/shadow-mesh-data.ts");
/** A shadow's points, each way. */
const SIZE = 384;
/** Fitted to this many, or up to FITTED_MOST if it falls short; and held to so many others. */
const FITTED = 120;
const HELD = 240;
const FITTED_MOST = 480;
/** The most light leans: SLANT and a soft one's SPREAD in blob/monster-shadows.c, and a little. */
const LEAN = 0.65;
/** The least of its shadow it has to keep, in each it's held to. */
const LEAST = 0.98;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    from: {
      type: "string",
      default: path.join(here, "../../mhfu-extract/.cache/mhfu/data-bin"),
    },
    check: { type: "boolean" },
    picture: { type: "string" },
    part: { type: "boolean" }, // prints one shape's for the run that started this one
  },
});

type Point = readonly [number, number];
type Box = readonly [number, number, number];

/** Each bone's matrix at `t` seconds into a clip: the game's skinning matrix, less the model's scale. */
function pose(bones: Parameters<typeof bindMatrices>[0], inverse: Mat4[], clip: Clip, t: number) {
  const local = bones.map((b) => ({
    translation: [...b.translation],
    rotation: [...eulerToQuat(b.rotation)] as number[],
    scale: [...b.scale] as number[],
  }));
  for (const track of clip.tracks) {
    const n = track.path === "rotation" ? 4 : 3;
    const times = track.times;
    let i = 0;
    while (i + 1 < times.length && times[i + 1]! <= t) i++;
    const j = Math.min(i + 1, times.length - 1);
    const f = j === i ? 0 : Math.min(1, Math.max(0, (t - times[i]!) / (times[j]! - times[i]!)));
    const a = track.values.slice(i * n, i * n + n);
    const b = track.values.slice(j * n, j * n + n);
    const way = n === 4 && a.reduce((s, v, k) => s + v * b[k]!, 0) < 0 ? -1 : 1;
    let v = a.map((x, k) => x * (1 - f) + way * b[k]! * f);
    if (n === 4) {
      const length = Math.hypot(...v);
      v = v.map((x) => x / length);
    }
    local[track.bone]![track.path] = v;
  }
  const world: Mat4[] = [];
  const resolve = (id: number): Mat4 => {
    if (world[id]) return world[id];
    const { translation, rotation, scale } = local[id]!;
    const own = composeMatrix(
      translation as [number, number, number],
      rotation as [number, number, number, number],
      scale as [number, number, number],
    );
    const parent = bones[id]!.parent;
    return (world[id] = parent >= 0 ? multiplyMatrices(resolve(parent), own) : own);
  };
  return bones.map((_, id) => multiplyMatrices(resolve(id), inverse[id]!));
}

/** The points of the grid a triangle covers. */
function covers(at: readonly Point[], [x0, y0, size]: Box, t: readonly number[], out: number[]) {
  const scale = (SIZE - 4) / size;
  const [a, b, c] = t.map((v) => [(at[v]![0] - x0) * scale + 2, (at[v]![1] - y0) * scale + 2]) as [
    number[],
    number[],
    number[],
  ];
  const side = (p: number[], q: number[], x: number, y: number) =>
    (q[0]! - p[0]!) * (y - p[1]!) - (q[1]! - p[1]!) * (x - p[0]!);
  const span = (k: number) => [
    Math.max(0, Math.floor(Math.min(a[k]!, b[k]!, c[k]!))),
    Math.min(SIZE - 1, Math.ceil(Math.max(a[k]!, b[k]!, c[k]!))),
  ];
  const [left, right] = span(0) as [number, number];
  const [top, bottom] = span(1) as [number, number];
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const [p, q, r] = [
        side(a, b, x + 0.5, y + 0.5),
        side(b, c, x + 0.5, y + 0.5),
        side(c, a, x + 0.5, y + 0.5),
      ];
      if ((p >= 0 && q >= 0 && r >= 0) || (p <= 0 && q <= 0 && r <= 0)) out.push(y * SIZE + x);
    }
  }
}

/**
 * Monsters whose model casts their shadow: the Rocks, a model with every kind in it and one shown; Kirin,
 * whose shadow stays the game's glow; and em56, all of whose few triangles show.
 */
const LEFT_OUT = new Set([29, 33, 56]);

/** Meshes the game hides at times besides a severed tail (game_task.ovl's stores to a monster's +0x2FF on). */
const HIDDEN: Record<number, readonly number[]> = { 18: [0, 1], 81: [0, 1] };

/** Those, and a tail's tip, which is on bones of its own and at the model's middle until the game puts it on. */
function apartOf(id: number, pmo: Buffer, bones: Parameters<typeof detachedBoneCounterparts>[0]) {
  const tip = detachedBoneCounterparts(bones);
  const apart = readPmo(pmo).meshes.flatMap(({ primitives }, m) => {
    const own = primitives.some((p) =>
      p.geometry.vertices.some((v) => v.weights?.some((w, k) => w > 0 && tip.has(p.bones[k]!))),
    );
    return own || HIDDEN[id]?.includes(m) ? [m] : [];
  });
  return apart;
}

const materials = new ShadowMaterials(opt.from);

/**
 * The looks the game hides, by those hidden together; less any that's most of the model, as of one that
 * goes unseen: with that gone the blob has the monster's own draw cast what's left.
 */
function hiddenOf(id: number, { meshOf, materialOf }: ReturnType<typeof shadowModel>) {
  const looks = materialOf.map((material, i) => lookOf(meshOf[i]!, material));
  return materials
    .hidden(id)
    .filter((of) => looks.filter((look) => of.includes(look)).length * 2 < looks.length);
}

function load(id: number) {
  const file = readFileSync(path.join(opt.from, `emmodel/em${String(id).padStart(2, "0")}.pac`));
  const entries = readPac(file);
  const at = entries.findIndex((entry) => isPmo(entry.data));
  const data = entries[at]!.data;
  const { rig } = rigged(entries, at);
  if (!rig) throw new Error(`em${id} has no bones`);
  const clips = (rig.clips ?? []).filter((c) => !c.bones && c.duration > 0.2);
  return { data, bones: rig.bones, clips };
}

/** One shape's, posed by the motions of every monster that has it. */
function build(species: number[], picture?: string, poses = FITTED): ShadowKept {
  const [id] = species as [number];
  const { data, bones } = load(id);
  const model = shadowModel(data);
  const { scale } = readPmo(data);
  const apart = apartOf(id, data, bones);
  const hidden = hiddenOf(id, model);
  const of = parts(model, { apart, hidden });
  /** One of the model's own meshes, seen with all that's always there; else by itself. */
  const among = (k: number) => k > 0 && !apart.includes(of[k]!.mesh);
  const inverse = bindMatrices(bones).map(invertAffine);
  const whole = species.flatMap((s) => load(s).clips);
  if (!whole.length) throw new Error(`em${id} has no motions`);
  /** The shadows `from`, `step` apart in golden steps, so none of one count is among another's. */
  const flat = (n: number, from: number): Point[][] =>
    Array.from({ length: n }, (_, k) => {
      const turn = (step: number) => (from + k * step) % 1;
      const clip = whole[Math.floor(((k + from) / n) * whole.length) % whole.length]!;
      const matrices = pose(bones, inverse, clip, turn(0.618034) * clip.duration);
      const way = turn(0.7548777) * 2 * Math.PI;
      const lean = Math.sqrt(turn(0.5698403)) * LEAN;
      const [lx, lz] = [Math.cos(way) * lean, Math.sin(way) * lean];
      return model.vertices.map(({ position, weights }) => {
        const p = position.map((c, i) => (c / 0x8000) * scale[i]!);
        let [x, y, z] = [0, 0, 0];
        for (const [bone, w] of weights) {
          const m = matrices[bone]!;
          const row = (r: number) =>
            m[r]! * p[0]! + m[4 + r]! * p[1]! + m[8 + r]! * p[2]! + m[12 + r]!;
          x += (row(0) * w) / 0x80;
          y += (row(1) * w) / 0x80;
          z += (row(2) * w) / 0x80;
        }
        return [x + lx * y, z + lz * y] as const;
      });
    });
  const boxOf = (points: readonly Point[]): Box => {
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    return [x, y, Math.max(Math.max(...xs) - x, Math.max(...ys) - y)];
  };

  // How many triangles cover each point of each shadow; then each goes that no point needs, the least first. What's
  // always there first, which the parts that aren't may be behind; a mesh apart by itself, as it may be shown
  // where it isn't in the model.
  const { triangles } = model;
  const kept = triangles.map(() => true);
  const fitted = flat(poses, 0).map((points) => {
    const box = boxOf(points);
    return {
      together: new Uint16Array(SIZE * SIZE),
      of: triangles.map((t) => {
        const list: number[] = [];
        covers(points, box, t, list);
        return Uint32Array.from(list);
      }),
    };
  });
  const area = triangles.map((_, i) => fitted.reduce((s, f) => s + f.of[i]!.length, 0));
  of.forEach((part, k) => {
    const shadows = fitted.map(({ together, of }) => {
      const cover = !k ? together : among(k) ? together.slice() : new Uint16Array(SIZE * SIZE);
      for (const i of part.triangles) for (const p of of[i]!) cover[p]!++;
      return { cover, of };
    });
    for (const i of [...part.triangles].sort((a, b) => area[a]! - area[b]!)) {
      if (shadows.some(({ cover, of }) => of[i]!.some((p) => cover[p] === 1))) continue;
      kept[i] = false;
      for (const { cover, of } of shadows) for (const p of of[i]!) cover[p]!--;
    }
  });

  const fill = (points: readonly Point[], box: Box, every: boolean, k: number) => {
    const list: number[] = [];
    for (const part of among(k) ? [of[0]!, of[k]!] : [of[k]!]) {
      for (const i of part.triangles)
        if (every || kept[i]) covers(points, box, triangles[i]!, list);
    }
    const out = new Uint8Array(SIZE * SIZE);
    for (const p of list) out[p] = 1;
    return out;
  };
  const pictures: Uint8Array[] = [];
  const held = flat(HELD, 0.41).flatMap((points) => {
    const box = boxOf(points);
    const count = (g: Uint8Array) => g.reduce((s, v) => s + v, 0);
    return of.map((_, k) => {
      const [all, ours] = [fill(points, box, true, k), fill(points, box, false, k)];
      if (!k && pictures.length < 8) pictures.push(all, ours);
      return count(all) ? count(ours) / count(all) : 1;
    });
  });
  const mesh: ShadowKept = {
    species,
    hash: modelHash(model),
    joints: bones.length,
    apart,
    hidden,
    kept: packKept(kept),
  };
  if (Math.min(...held) < LEAST) {
    if (poses >= FITTED_MOST) throw new Error(`em${id}: under ${100 * LEAST}% of a shadow is left`);
    return build(species, picture, poses * 2);
  }
  if (shadowMesh(model, mesh).length > SHADOW_MESH_POOL) throw new Error(`em${id}: over the pool`);
  const every = shadowMeshCost(model, { ...mesh, kept: packKept(kept.map(() => true)) });
  const cost = shadowMeshCost(model, mesh);
  console.log(
    `em${species.join("/")}: ${kept.filter(Boolean).length} of ${kept.length} triangles, ${cost.vertices} vertices ` +
      `(${every.vertices} whole) in ${cost.draws} draws on ${cost.bones} bones, ${cost.weights} weights; ` +
      `apart [${apart.join()}], ${hidden.length} kinds of looks, ${(shadowMesh(model, mesh).length / 1024).toFixed(1)} KB; its shadow is ${((100 * held.reduce((s, v) => s + v, 0)) / held.length).toFixed(2)}% there, ` +
      `${(100 * Math.min(...held)).toFixed(2)}% at least`,
  );
  if (picture) {
    const [w, h] = [SIZE * 4, SIZE * 2];
    const rgba = Buffer.alloc(w * h * 4, 255);
    pictures.forEach((g, k) =>
      g.forEach((v, p) => {
        if (!v) return;
        const x = (k >> 1) * SIZE + (p % SIZE),
          y = (k & 1) * SIZE + Math.floor(p / SIZE);
        rgba.fill(40, (y * w + x) * 4, (y * w + x) * 4 + 3);
      }),
    );
    writeFileSync(picture, encodePng(w, h, rgba));
  }
  return mesh;
}

/** The monsters by their shape, each with those that are it in other colours. */
function shapes(): number[][] {
  const by = new Map<string, number[]>();
  for (const name of readdirSync(path.join(opt.from, "emmodel")).sort()) {
    const id = Number(/^em(\d+)\.pac$/.exec(name)?.[1] ?? 0);
    if (!id || LEFT_OUT.has(id)) continue;
    const { data, bones } = load(id);
    const model = shadowModel(data);
    const key = JSON.stringify([
      modelHash(model),
      bones.length,
      apartOf(id, data, bones),
      hiddenOf(id, model),
    ]);
    by.set(key, [...(by.get(key) ?? []), id]);
  }
  return [...by.values()];
}

/** Runs this script on each, as many at once as there are cores to spare. */
async function each(groups: number[][]): Promise<ShadowKept[]> {
  const out: ShadowKept[] = [];
  const next = groups.entries();
  const work = async () => {
    for (const [k, ids] of next) {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          ...process.execArgv,
          fileURLToPath(import.meta.url),
          "--part",
          "--from",
          opt.from,
          ...ids.map(String),
        ],
        { maxBuffer: 1 << 24 },
      );
      const [line, json] = stdout.trim().split("\n") as [string, string];
      console.log(line);
      out[k] = JSON.parse(json) as ShadowKept;
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(8, availableParallelism() - 2)) }, work),
  );
  return out;
}

const ids = positionals.map(Number);
if (opt.part) {
  console.log(JSON.stringify(build(ids)));
} else if (opt.picture) {
  const group = shapes().find((species) => species.includes(ids[0]!));
  if (!group) throw new Error("--picture is of one monster that has a mesh: give its emID");
  build(group, opt.picture);
} else {
  const all = shapes();
  const unknown = positionals.filter((id) => !all.flat().includes(Number(id)));
  if (unknown.length) throw new Error(`no monster that has a mesh: ${unknown.join(", ")}`);
  const wanted = all.filter((group) => !ids.length || group.some((id) => ids.includes(id)));
  const made = await each(wanted);
  const others = SHADOW_MESHES.filter(
    ({ species }) => !species.some((id) => wanted.flat().includes(id)),
  );
  const meshes = [...(ids.length ? others : []), ...made].sort(
    (a, b) => a.species[0]! - b.species[0]!,
  );
  const text = await format(
    `// Written by scripts/shadow-mesh.ts: which triangles each monster's shadow needs, a bit each.
import type { ShadowKept } from "./patches/shadow-mesh.js";

export const SHADOW_MESHES: readonly ShadowKept[] = [
${meshes
  .map(
    (m) =>
      `{ species: [${m.species.join(", ")}], hash: 0x${m.hash.toString(16).padStart(8, "0")}, joints: ${m.joints}, apart: [${m.apart.join(", ")}], hidden: ${JSON.stringify(m.hidden)}, kept: "${m.kept}" },\n`,
  )
  .join("")}];
`,
    { ...(await resolveConfig(OUT)), filepath: OUT },
  );
  if (!opt.check) writeFileSync(OUT, text);
  else if (readFileSync(OUT, "utf8") !== text) {
    throw new Error("src/shadow-mesh-data.ts isn't what the models give");
  }
}
