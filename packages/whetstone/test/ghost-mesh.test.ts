import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  buildGhostMeshes,
  farFirst,
  ghostMeshes,
  GHOST_LOD_HEADER,
  GHOST_LOD_WORDS,
  GHOST_MAX_STRIPS,
  GHOST_MAX_VERTS,
  type GhostMesh,
  layoutGhostMeshes,
  LOD_TRIANGLES,
} from "../src/patches/ghost-mesh.js";
import { memorySource } from "./fixtures.js";

const EU = "/Applications/Games/PSP/Monster Hunter Freedom Unite (Europe) (En,Fr,De,Es,It).iso";

test("the bare hunters' meshes", { skip: !existsSync(EU) }, async () => {
  const overlay = new OverlaySource(memorySource(readFileSync(EU)));
  const game = await loadGame(overlay, new PatchableImage(overlay).iso);
  const build = buildGhostMeshes(game);
  assert.equal(typeof build, "function");
  const at = 0x08800004;
  const t = (build as (at: number) => Buffer)(at);
  assert.equal(t.length % 4, 0);
  for (let sex = 0; sex < 2; sex++) {
    const w = (k: number) => t.readUInt32LE((sex * 9 + k) * 4);
    const [nv, nstrips, nindices, verts, lens, indices, inv, clut, tex] = [
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ].map(w) as number[];
    assert.ok(nv! > 1000 && nv! <= GHOST_MAX_VERTS);
    assert.ok(nstrips! <= GHOST_MAX_STRIPS);
    assert.equal((at + clut!) % 16, 0);
    assert.equal((at + tex!) % 16, 0);
    assert.ok(inv! >= 0 && tex! + 256 * 128 <= t.length);
    // The strips index only real vertices and the weights add up.
    let total = 0;
    for (let i = 0; i < nstrips!; i++) total += t.readUInt16LE(lens! + i * 2);
    assert.equal(total, nindices);
    for (let i = 0; i < nindices!; i++) assert.ok(t.readUInt16LE(indices! + i * 2) < nv!);
    for (let v = 0; v < nv!; v++) {
      const r = verts! + v * 32;
      assert.equal(t[r + 26]! + t[r + 27]! + t[r + 28]! + t[r + 29]!, 255);
      for (let k = 0; k < 4; k++) assert.ok(t[r + 22 + k]! < 21);
    }
    // The LOD: strips over the same vertices, each triangle real and with a few left.
    const lw = (k: number) => t.readUInt32LE((GHOST_LOD_HEADER + sex * GHOST_LOD_WORDS + k) * 4);
    const [lstrips, lindices, llens, lidx, farVerts] = [0, 1, 2, 3, 4].map(lw) as number[];
    assert.ok(farVerts! > 0 && farVerts! < nv!);
    assert.ok(lstrips! < nstrips!);
    assert.ok(llens! + lstrips! * 2 <= t.length && lidx! + lindices! * 2 <= t.length);
    let lodTotal = 0;
    let tris = 0;
    let offset = lidx!;
    for (let i = 0; i < lstrips!; i++) {
      const n = t.readUInt16LE(llens! + i * 2);
      lodTotal += n;
      const strip = Array.from({ length: n }, (_, k) => t.readUInt16LE(offset + k * 2));
      offset += n * 2;
      for (const v of strip) assert.ok(v < farVerts!, "a far index past far_verts");
      for (let k = 2; k < n; k++) {
        assert.equal(new Set(strip.slice(k - 2, k + 1)).size, 3, "degenerate LOD triangle");
        tris++;
      }
    }
    assert.equal(lodTotal, lindices);
    assert.equal(tris, lindices! - 2 * lstrips!);
    assert.ok(tris <= LOD_TRIANGLES + 2 && tris > LOD_TRIANGLES / 2);
    // far_verts is the number of vertices the far strips reach, and the whole mesh reaches them all.
    const lodIndices = Array.from({ length: lindices! }, (_, k) => t.readUInt16LE(lidx! + k * 2));
    assert.equal(new Set(lodIndices).size, farVerts);
    const fullIndices = Array.from({ length: nindices! }, (_, k) =>
      t.readUInt16LE(indices! + k * 2),
    );
    assert.equal(new Set(fullIndices).size, nv);
  }
});

/** Each strip's triangles as sorted tuples of their corners' position and UV, counted. */
function triangles(m: GhostMesh, lens: number[], indices: number[]): Map<string, number> {
  const corner = (v: number) => {
    const r = v * 32;
    const p = [0, 1, 2].map((i) => m.verts.readFloatLE(r + i * 4));
    return `${p}|${m.verts.readUInt16LE(r + 18)},${m.verts.readUInt16LE(r + 20)}`;
  };
  const out = new Map<string, number>();
  let at = 0;
  for (const n of lens) {
    for (let k = 2; k < n; k++) {
      const key = [indices[at + k - 2]!, indices[at + k - 1]!, indices[at + k]!]
        .map(corner)
        .sort()
        .join(";");
      out.set(key, (out.get(key) ?? 0) + 1);
    }
    at += n;
  }
  return out;
}

test(
  "far vertices first leaves both meshes' triangles as they were",
  { skip: !existsSync(EU) },
  async () => {
    const overlay = new OverlaySource(memorySource(readFileSync(EU)));
    const game = await loadGame(overlay, new PatchableImage(overlay).iso);
    const raw = ghostMeshes(game, false);
    const ordered = ghostMeshes(game);
    assert.ok(typeof raw !== "string" && typeof ordered !== "string");
    assert.deepEqual(
      layoutGhostMeshes(ordered, 0x08800004),
      (buildGhostMeshes(game) as (at: number) => Buffer)(0x08800004),
    );
    for (const [i, m] of raw.entries()) {
      const o: GhostMesh = ordered[i]!;
      assert.equal(m.farVerts, m.nv); // unordered, every vertex is skinned
      assert.equal(o.nv, m.nv);
      assert.ok(o.farVerts < o.nv);
      assert.deepEqual(triangles(o, o.lens, o.indices), triangles(m, m.lens, m.indices));
      assert.deepEqual(
        triangles(o, o.lodLens, o.lodIndices),
        triangles(m, m.lodLens, m.lodIndices),
      );
    }
  },
);

/** A small mesh: four records told apart by x, and strips over them. */
function small(indices: number[], lodIndices: number[]): GhostMesh {
  const verts = Buffer.alloc(4 * 32);
  for (let v = 0; v < 4; v++) verts.writeFloatLE(v, v * 32);
  return {
    nv: 4,
    verts,
    lens: [indices.length],
    indices,
    lodLens: [lodIndices.length],
    lodIndices,
    farVerts: 4,
    inv: new Float32Array(0),
    clut: Buffer.alloc(0),
    tex: Buffer.alloc(0),
  };
}
const xs = (m: GhostMesh, list: number[]) => list.map((v) => m.verts.readFloatLE(v * 32));

test("farFirst moves the far strips' vertices to the front, in order", () => {
  const m = farFirst(small([0, 1, 2, 3], [3, 1, 3]));
  assert.equal(m.farVerts, 2);
  assert.deepEqual(xs(m, [0, 1, 2, 3]), [1, 3, 0, 2]); // far ones, then the rest, each in its old order
  assert.deepEqual(m.lodIndices, [1, 0, 1]);
  assert.deepEqual(xs(m, m.indices), [0, 1, 2, 3]);
  assert.deepEqual(xs(m, m.lodIndices), [3, 1, 3]);
});

test("farFirst keeps the order when the far strips reach every vertex", () => {
  const before = small([0, 1, 2, 3], [2, 0, 3, 1]);
  const m = farFirst(before);
  assert.equal(m.farVerts, 4);
  assert.deepEqual(m.verts, before.verts);
  assert.deepEqual(m.indices, before.indices);
  assert.deepEqual(m.lodIndices, before.lodIndices);
});

test("farFirst refuses a far strip past the vertices", () => {
  assert.throws(() => farFirst(small([0, 1, 2, 3], [0, 1, 4])), /vertex 4 of 4/);
});
