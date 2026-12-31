/**
 * A monster's body drawn without the game: triangles from its package and a
 * plain rasterizer, to try scars on (`dire preview`).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { decodeVertexType } from "mhfu-extract/src/models/ge.js";
import { readPac } from "mhfu-extract/src/models/pac.js";
import { meshBlend } from "mhfu-extract/src/models/pmo.js";
import { parsePmo, type PmoGroupRecord } from "mhfu-extract/src/models/pmo-write.js";
import { spawnHidden } from "mhfu-extract/src/models/spawn-parts.js";
import { readTmh, type TmhImage } from "mhfu-extract/src/models/tmh.js";

export type V3 = [number, number, number];
export interface Triangle {
  p: V3[];
  uv: [number, number][];
  mesh: number;
  texture: number;
  blend: string;
  /** Not drawn while the monster is whole and calm. */
  hidden: boolean;
  /** The draw it's in, and its corners there. */
  group: PmoGroupRecord;
  corners: [number, number, number];
}
export interface Body {
  triangles: Triangle[];
  textures: TmhImage[];
  /** The texture set as the disc has it. */
  tmh: Buffer;
}
const DATA = path.resolve(
  import.meta.dirname,
  "../../../mhfu-extract/.cache/mhfu/data-bin/emmodel",
);

/** A draw's triangles, as its strips and lists go; `indices` run on from draw to draw. */
function trianglesOf(group: PmoGroupRecord): [number, number, number][] {
  const out: [number, number, number][] = [];
  let at = 0;
  for (const { type, count } of group.faces.flatMap((f) => f.prims)) {
    const ids = group.indices.slice(at, (at += count));
    if (type !== 3 && type !== 4) throw new Error(`a primitive of type ${type}`);
    for (let i = 0; i + 2 < count; i += type === 3 ? 3 : 1) {
      const [a, b, c] = [ids[i]!, ids[i + 1]!, ids[i + 2]!];
      if (a !== b && b !== c && a !== c) out.push(type === 4 && i % 2 ? [b, a, c] : [a, b, c]);
    }
  }
  return out;
}

/** Package `emNN`'s body in its bind pose, its parts not shown at first too (`hidden`). */
export function loadBody(em: string): Body {
  const entries = readPac(readFileSync(path.join(DATA, `${em}.pac`)));
  const pmo = parsePmo(entries[1]!.data);
  const hidden = new Set(spawnHidden(em).map(([mesh, material]) => `${mesh}/${material}`));
  let slots = 0;
  const triangles = pmo.meshes.flatMap((mesh, m) => {
    const base = slots;
    slots += mesh.slotCount;
    return mesh.groups.flatMap((group) => {
      const material = pmo.materialMap[base + group.slot]!;
      const { uvSize } = decodeVertexType(group.vertexType);
      const one = uvSize === 1 ? 0x80 : 0x8000;
      return trianglesOf(group).map((corners): Triangle => {
        const at = corners.map((i) => group.vertices[i]!);
        return {
          p: at.map((v) => v.position.map((c, k) => (c / 0x7fff) * pmo.scale[k]!) as V3),
          uv: at.map(({ uv = [0, 0] }) => [(uv[0] / one) * mesh.uvScale[0], (uv[1] / one) * mesh.uvScale[1]]), // prettier-ignore
          mesh: m,
          texture: pmo.materials[material]!.textureIndex,
          blend: meshBlend(mesh.blend),
          hidden: hidden.has(`${m}/${material}`),
          group,
          corners,
        };
      });
    });
  });
  // What's drawn first gives a texel its place, so the parts shown at first go first.
  triangles.sort((a, b) => Number(a.hidden) - Number(b.hidden));
  return { triangles, textures: readTmh(entries[2]!.data), tmh: entries[2]!.data };
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface View {
  from: V3;
  to: V3;
  /** Half the picture's height at `to`, in the model's units. */
  span: number;
  width: number;
  height: number;
  /** Draws the textures' own grid over them, for finding a place. */
  grid?: boolean;
}

/** Draws `body` seen from `from`, flat (no perspective), as RGBA. Texels with no alpha are holes, as the game has them. */
export function draw({ triangles, textures }: Body, view: View): Buffer {
  const { width, height, span } = view;
  const out = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) out.set([94, 108, 112, 255], i * 4);
  const depth = new Float64Array(width * height).fill(Infinity);
  const ahead = unit(sub(view.to, view.from));
  const right = unit(cross(ahead, [0, 1, 0]));
  const up = cross(right, ahead);
  const light = unit([0.4, 1, 0.5]);
  for (const t of triangles) {
    const image = textures[t.texture];
    if (!image || t.hidden || t.blend === "add" || t.blend === "revsub") continue;
    const s = t.p.map((p) => {
      const d = sub(p, view.to);
      return [
        width / 2 + (dot(d, right) / span) * (height / 2),
        height / 2 - (dot(d, up) / span) * (height / 2),
        dot(d, ahead),
      ] as V3;
    });
    const [a, b, c] = s as [V3, V3, V3];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (!area) continue;
    const n = unit(cross(sub(t.p[1]!, t.p[0]!), sub(t.p[2]!, t.p[0]!)));
    const shade = 0.55 + 0.45 * Math.abs(dot(n, light));
    for (
      let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
      y <= Math.min(height - 1, Math.max(a[1], b[1], c[1]));
      y++
    )
      // prettier-ignore
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(width - 1, Math.max(a[0], b[0], c[0])); x++) { // prettier-ignore
        const px = x + 0.5, py = y + 0.5; // prettier-ignore
        const w1 = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / area;
        const w2 = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / area;
        const w0 = 1 - w1 - w2;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const at = y * width + x;
        if (z >= depth[at]!) continue;
        const u = w0 * t.uv[0]![0] + w1 * t.uv[1]![0] + w2 * t.uv[2]![0];
        const v = w0 * t.uv[0]![1] + w1 * t.uv[1]![1] + w2 * t.uv[2]![1];
        const tx = Math.floor((u - Math.floor(u)) * image.width);
        const ty = Math.floor((v - Math.floor(v)) * image.height);
        const o = (ty * image.width + tx) * 4;
        if (!image.rgba[o + 3]) continue;
        depth[at] = z;
        const tint = view.grid && (!(tx % 16) || !(ty % 16)) ? (!(tx % 64) || !(ty % 64) ? 2 : 1) : 0;
        for (let k = 0; k < 3; k++) out[at * 4 + k] = tint ? (tint === 2 ? [255, 0, 0] : [0, 255, 255])[k]! : image.rgba[o + k]! * shade; // prettier-ignore
      }
  }
  return out;
}
