// Draws the Bestiary's cutaways (src/bestiary-art.ts): each large monster
// seen side on, as the site's model (apps/blacksmith/public/models/monsters/
// emNN.glb) stands in its bind pose, every pixel labelled with the hitzone
// row of the nearest hitbox capsule (emNN.hitboxes.json). The blob draws
// them with fills (blob/bestiary.c), colouring each row by its hitzone value.
//
//   node packages/whetstone/scripts/bestiary-art.mjs [--png <dir>]
//
// --png also writes a preview of each, rows in distinct colours.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const models = path.join(root, "apps/blacksmith/public/models/monsters");
const { MeshoptDecoder } = await import(
  path.join(root, "apps/blacksmith/node_modules/three/examples/jsm/libs/meshopt_decoder.module.js")
);
await MeshoptDecoder.ready;

/** The cutaway's grid: W x H cells, each CELL pixels square in game. */
const W = 104;
const H = 44;
/** A cell no capsule is near: the body. */
const BODY = 15;

// --- Matrices (column-major, as glTF) ---
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}
function trs(node) {
  if (node.matrix) return node.matrix.slice();
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}
const apply = (m, [x, y, z]) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
];

// --- GLB ---
function readGlb(file) {
  const f = readFileSync(file);
  const json = JSON.parse(f.subarray(20, 20 + f.readUInt32LE(12)).toString());
  const binAt = 20 + f.readUInt32LE(12);
  const bin = f.subarray(binAt + 8, binAt + 8 + f.readUInt32LE(binAt));
  const views = json.bufferViews.map((v) => {
    const ext = v.extensions?.EXT_meshopt_compression;
    if (!ext)
      return v.buffer === 0
        ? bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)
        : null;
    const out = new Uint8Array(ext.count * ext.byteStride);
    const src = new Uint8Array(bin.buffer, bin.byteOffset + (ext.byteOffset ?? 0), ext.byteLength);
    MeshoptDecoder.decodeGltfBuffer(
      out,
      ext.count,
      ext.byteStride,
      src,
      ext.mode,
      ext.filter ?? "NONE",
    );
    return Buffer.from(out.buffer);
  });
  const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const accessor = (i) => {
    const a = json.accessors[i];
    const v = json.bufferViews[a.bufferView];
    const data = views[a.bufferView];
    const n = SIZE[a.type];
    const bytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType];
    const stride = v.byteStride ?? v.extensions?.EXT_meshopt_compression?.byteStride ?? n * bytes;
    const read = {
      5120: (o) => data.readInt8(o),
      5121: (o) => data.readUInt8(o),
      5122: (o) => data.readInt16LE(o),
      5123: (o) => data.readUInt16LE(o),
      5125: (o) => data.readUInt32LE(o),
      5126: (o) => data.readFloatLE(o),
    }[a.componentType];
    const norm = a.normalized
      ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType]
      : 1;
    const out = [];
    for (let k = 0; k < a.count; k++) {
      const e = [];
      for (let c = 0; c < n; c++) e.push(read((a.byteOffset ?? 0) + k * stride + c * bytes) / norm);
      out.push(e);
    }
    return out;
  };
  return { json, accessor };
}

/** The model's triangles in its bind pose, in model space. */
function triangles(file) {
  const { json, accessor } = readGlb(file);
  const world = new Array(json.nodes.length);
  const walk = (i, parent) => {
    world[i] = mul(parent, trs(json.nodes[i]));
    for (const c of json.nodes[i].children ?? []) walk(c, world[i]);
  };
  for (const r of json.scenes[json.scene ?? 0].nodes) walk(r, ident());
  const tris = [];
  json.nodes.forEach((node, ni) => {
    if (node.mesh == null) return;
    const skin = node.skin != null ? json.skins[node.skin] : null;
    const joints = skin
      ? skin.joints.map((j, k) => {
          const ibm =
            skin.inverseBindMatrices != null ? accessor(skin.inverseBindMatrices)[k] : ident();
          return mul(world[j], ibm);
        })
      : null;
    for (const p of json.meshes[node.mesh].primitives) {
      if ((p.mode ?? 4) !== 4) continue;
      const pos = accessor(p.attributes.POSITION);
      let pts;
      if (joints && p.attributes.JOINTS_0 != null) {
        const J = accessor(p.attributes.JOINTS_0);
        const Wt = accessor(p.attributes.WEIGHTS_0);
        pts = pos.map((v, k) => {
          const o = [0, 0, 0];
          for (let c = 0; c < 4; c++) {
            const w = Wt[k][c];
            if (!w) continue;
            const q = apply(joints[J[k][c]], v);
            ((o[0] += q[0] * w), (o[1] += q[1] * w), (o[2] += q[2] * w));
          }
          return o;
        });
      } else pts = pos.map((v) => apply(world[ni], v));
      const idx = p.indices != null ? accessor(p.indices).map((e) => e[0]) : pts.map((_, k) => k);
      for (let k = 0; k + 2 < idx.length; k += 3)
        tris.push([pts[idx[k]], pts[idx[k + 1]], pts[idx[k + 2]]]);
    }
  });
  return tris;
}

/** Distance from p to a capsule's surface (negative inside). */
function capsuleDistance(p, c) {
  const [ax, ay, az] = c.start;
  const d = [c.end[0] - ax, c.end[1] - ay, c.end[2] - az];
  const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  let t = len2 ? ((p[0] - ax) * d[0] + (p[1] - ay) * d[1] + (p[2] - az) * d[2]) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const q = [ax + d[0] * t - p[0], ay + d[1] * t - p[1], az + d[2] * t - p[2]];
  return Math.hypot(...q) - c.radius;
}

/**
 * The cutaway: the model seen from its left (+x), head to the left, fitted to
 * the grid. Each cell is the row of the nearest capsule to the nearest
 * surface point there, or BODY, or 0xff for none.
 */
function cutaway(emId) {
  const id = String(emId).padStart(2, "0");
  const tris = triangles(path.join(models, `em${id}.glb`));
  const capsules = JSON.parse(
    readFileSync(path.join(models, `em${id}.hitboxes.json`), "utf8"),
  ).capsules;
  // Side on: screen x from model z (head +z to the left), y from model y (up).
  let minZ = Infinity,
    maxZ = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const t of tris)
    for (const [, y, z] of t) {
      ((minZ = Math.min(minZ, z)),
        (maxZ = Math.max(maxZ, z)),
        (minY = Math.min(minY, y)),
        (maxY = Math.max(maxY, y)));
    }
  const SS = 3; // supersampling per cell
  const scale = Math.min((W * SS - 2) / (maxZ - minZ), (H * SS - 2) / (maxY - minY));
  const gw = W * SS,
    gh = H * SS;
  const ox = (gw - (maxZ - minZ) * scale) / 2,
    oy = (gh - (maxY - minY) * scale) / 2;
  const depth = new Float32Array(gw * gh).fill(-Infinity);
  const point = new Array(gw * gh);
  for (const t of tris) {
    const s = t.map(([x, y, z]) => [ox + (maxZ - z) * scale, oy + (maxY - y) * scale, x]);
    const x0 = Math.max(0, Math.floor(Math.min(s[0][0], s[1][0], s[2][0])));
    const x1 = Math.min(gw - 1, Math.ceil(Math.max(s[0][0], s[1][0], s[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(s[0][1], s[1][1], s[2][1])));
    const y1 = Math.min(gh - 1, Math.ceil(Math.max(s[0][1], s[1][1], s[2][1])));
    const area =
      (s[1][0] - s[0][0]) * (s[2][1] - s[0][1]) - (s[2][0] - s[0][0]) * (s[1][1] - s[0][1]);
    if (Math.abs(area) < 1e-9) continue;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const w0 = ((s[1][0] - px) * (s[2][1] - py) - (s[2][0] - px) * (s[1][1] - py)) / area;
        const w1 = ((s[2][0] - px) * (s[0][1] - py) - (s[0][0] - px) * (s[2][1] - py)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const d = w0 * s[0][2] + w1 * s[1][2] + w2 * s[2][2];
        const k = y * gw + x;
        if (d <= depth[k]) continue;
        depth[k] = d;
        point[k] = [0, 1, 2].map((c) => w0 * t[0][c] + w1 * t[1][c] + w2 * t[2][c]);
      }
  }
  // Each cell: covered if most of its samples are; its row by vote of its samples' nearest capsule.
  const grid = new Uint8Array(W * H).fill(0xff);
  const near = Math.max(30, (maxZ - minZ) * 0.04);
  for (let cy = 0; cy < H; cy++)
    for (let cx = 0; cx < W; cx++) {
      const votes = new Map();
      let covered = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const p = point[(cy * SS + sy) * gw + cx * SS + sx];
          if (!p) continue;
          covered++;
          let best = BODY,
            bestD = near;
          for (const c of capsules) {
            const d = capsuleDistance(p, c);
            if (d < bestD) ((bestD = d), (best = c.row));
          }
          votes.set(best, (votes.get(best) ?? 0) + 1);
        }
      if (covered * 2 < SS * SS) continue;
      grid[cy * W + cx] = [...votes].sort((a, b) => b[1] - a[1])[0][0];
    }
  return grid;
}

/** Each cell's row, with EDGE set where a neighbour is empty or another row: an outline. */
const EDGE = 0x10;
function edged(grid) {
  const out = new Uint8Array(grid);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = grid[y * W + x];
      if (v === 0xff) continue;
      const at = (dx, dy) => {
        const nx = x + dx,
          ny = y + dy;
        return nx < 0 || ny < 0 || nx >= W || ny >= H ? 0xff : grid[ny * W + nx];
      };
      if ([at(1, 0), at(-1, 0), at(0, 1), at(0, -1)].some((n) => n !== v))
        out[y * W + x] = v | EDGE;
    }
  return out;
}

/** Runs per line: [x, length, cell], left to right. */
function runs(grid) {
  const lines = [];
  for (let y = 0; y < H; y++) {
    const line = [];
    for (let x = 0; x < W;) {
      const v = grid[y * W + x];
      let e = x + 1;
      while (e < W && grid[y * W + e] === v) e++;
      if (v !== 0xff) line.push([x, e - x, v]);
      x = e;
    }
    lines.push(line);
  }
  return lines;
}

// --- PNG preview ---
function png(file, grid) {
  const colours = [
    [220, 60, 60],
    [240, 160, 40],
    [230, 220, 60],
    [90, 190, 90],
    [60, 160, 230],
    [150, 90, 220],
    [230, 100, 200],
  ];
  const S = 4,
    w = W * S,
    h = H * S;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const v = grid[Math.floor(y / S) * W + Math.floor(x / S)];
      const r = v & 15;
      let c = v === 0xff ? [245, 235, 210] : r === BODY ? [140, 120, 100] : colours[r % 7];
      if (v !== 0xff && v & EDGE) c = c.map((n) => n * 0.6);
      raw.set(c, y * (w * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, "latin1");
    data.copy(b, 8);
    let c = ~0;
    for (const byte of b.subarray(4, 8 + data.length)) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    b.writeUInt32BE(~c >>> 0, 8 + data.length);
    return b;
  };
  const head = Buffer.alloc(13);
  (head.writeUInt32BE(w, 0), head.writeUInt32BE(h, 4), (head[8] = 8), (head[9] = 2));
  writeFileSync(
    file,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", head),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

// --- Which monsters: every large one the site has hitzones and a model for ---
const overlay = JSON.parse(
  readFileSync(path.join(root, "packages/mhfu-extract/src/overlay/monsters.json"), "utf8"),
).monsters;
/** The site's monster families, in the Bestiary's order, with their names. */
const FAMILIES = {
  "flying-wyvern": "Flying Wyverns",
  "bird-wyvern": "Bird Wyverns",
  "piscine-wyvern": "Piscine Wyverns",
  pelagus: "Pelagi",
  carapaceon: "Carapaceons",
  neopteron: "Neopterons",
  lynian: "Lynians",
  "elder-dragon": "Elder Dragons",
};
const families = {};
for (const file of Object.keys(FAMILIES)) {
  for (const m of JSON.parse(readFileSync(path.join(root, `data/monsters/${file}.json`), "utf8"))
    .monsters)
    if (!m.small && m.hitzones && Object.keys(m.hitzones).length) families[m.id] = file;
}
const args = process.argv.slice(2);
const pngDir = args.includes("--png") ? args[args.indexOf("--png") + 1] : null;
if (pngDir) mkdirSync(pngDir, { recursive: true });
const FAMILY_ORDER = Object.keys(FAMILIES);
const out = [];
let total = 0;
for (const m of overlay) {
  if (!(m.id in families)) continue;
  const id = String(m.id).padStart(2, "0");
  if (
    !existsSync(path.join(models, `em${id}.glb`)) ||
    !existsSync(path.join(models, `em${id}.hitboxes.json`))
  ) {
    console.warn(`em${id} ${m.name}: no model or hitboxes`);
    continue;
  }
  const grid = edged(cutaway(m.id));
  if (pngDir) png(path.join(pngDir, `em${id}.png`), grid);
  const lines = runs(grid);
  const bytes = [];
  for (const line of lines) bytes.push(line.length, ...line.flat());
  total += bytes.length;
  out.push({
    id: m.id,
    family: FAMILY_ORDER.indexOf(families[m.id]),
    art: Buffer.from(bytes).toString("base64"),
  });
}
const ts = `/**
 * The Bestiary's cutaways and families (\`blob/bestiary.c\`), written by
 * \`scripts/bestiary-art.mjs\` from the site's models and hitboxes: don't edit.
 * Each large monster seen side on, ${W} x ${H} cells, as runs per line: a
 * count, then (x, length, cell) for each, where a cell is its hitzone row (${BODY}
 * for none near) plus 0x${EDGE.toString(16)} on its outline. Monsters are in the
 * site's order; \`family\` indexes \`BESTIARY_FAMILIES\`.
 */
export const BESTIARY_ART_SIZE = { width: ${W}, height: ${H}, body: ${BODY}, edge: 0x${EDGE.toString(16)} } as const;

export const BESTIARY_FAMILIES = ${JSON.stringify(Object.values(FAMILIES))} as const;

export const BESTIARY_ART: readonly { id: number; family: number; art: string }[] = [
${out.map((o) => `  { id: ${o.id}, family: ${o.family}, art: "${o.art}" },`).join("\n")}
];
`;
writeFileSync(path.join(here, "../src/bestiary-art.ts"), ts);
console.log(`${out.length} monsters, ${total} bytes of runs`);
