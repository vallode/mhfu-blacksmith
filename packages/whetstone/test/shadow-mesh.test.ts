import assert from "node:assert/strict";
import { test } from "node:test";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { runDisplayList } from "mhfu-extract/src/models/ge.js";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { type GameData, loadGame } from "../src/game/load.js";
import { fnv1a } from "../src/hash.js";
import { SHADOW_MESH_SPECIES, shadowMeshes } from "../src/patches/monster-shadows.js";
import {
  batches,
  keptOf,
  lookOf,
  packageModel,
  packKept,
  parts,
  SHADOW_MESH_BATCH,
  SHADOW_MESH_HEAD,
  SHADOW_MESH_LOOK,
  SHADOW_MESH_POOL,
  shadowMesh,
  shadowModel,
  strips,
  type ShadowKept,
  type ShadowModel,
} from "../src/patches/shadow-mesh.js";
import { SHADOW_MESHES } from "../src/shadow-mesh-data.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

/** A strip of `n` squares along x, a bone each and a little of the next, all of one mesh or the last of `tail` of another. */
function ribbon(n: number, tail = 0): ShadowModel {
  const vertices: ShadowModel["vertices"] = [];
  const triangles: ShadowModel["triangles"] = [];
  for (let k = 0; k <= n; k++) {
    for (const y of [0, 100]) {
      const bone = Math.min(k, n - 1);
      const weights: [number, number][] = [[bone, 0x50 + y / 10]];
      if (bone < n - 1) weights.push([bone + 1, 0x30 - y / 10]);
      else weights[0]![1] = 0x80;
      vertices.push({ position: [k * 100, y, -k], weights });
    }
    if (k < n) {
      const v = k * 2;
      triangles.push([v, v + 1, v + 2], [v + 1, v + 3, v + 2]);
    }
  }
  const meshOf = triangles.map((_, i) => (i >= (n - tail) * 2 ? 1 : 0));
  const materialOf = meshOf.map(() => 0);
  return { vertices, triangles, meshOf, meshes: tail ? 2 : 1, materialOf };
}

const sorted = (triangles: readonly (readonly number[])[]) =>
  triangles.map((t) => [...t].sort((a, b) => a - b).join()).sort();

/** The triangles a table's lists draw, as the GE reads them, by their corners' places and bones. */
function drawn(table: Buffer, of?: number): string[] {
  const out: string[] = [];
  for (let k = 0; k < table.readUInt32LE(8); k++) {
    const at = SHADOW_MESH_HEAD + k * SHADOW_MESH_BATCH;
    const list = table.readUInt32LE(at);
    assert.equal(list % 4, 0);
    const count = table.readUInt8(at + 4);
    if (of !== undefined && table.readUInt8(at + 5) !== of) continue;
    assert.ok(count >= 1 && count <= 8);
    const { vertices, triangles } = runDisplayList(new BinaryReader(table), list);
    const corner = (v: number) => {
      const { position, weights } = vertices[v]!;
      const bones = weights!.flatMap((w, i) =>
        w ? [`${table[at + 8 + i]}:${Math.round(w * 0x80)}`] : [],
      );
      return `${position.map((c) => Math.round(c * 0x7fff))} ${bones}`;
    };
    for (const t of triangles) out.push(t.map(corner).sort().join(" / "));
  }
  return out.sort();
}

test("strips cover every triangle once", () => {
  const { triangles } = ribbon(12);
  const long = strips(triangles);
  assert.equal(long.length, 1);
  const again = long.flatMap((s) => s.slice(2).map((v, i) => [s[i]!, s[i + 1]!, v]));
  assert.deepEqual(sorted(again), sorted(triangles));
  assert.deepEqual(strips([]), []);
});

test("a draw has no more bones than the GE does", () => {
  const model = ribbon(20);
  const all = batches(model, parts(model, { apart: [], hidden: [] }));
  assert.ok(all.length >= 3);
  for (const b of all) assert.ok(b.bones.length <= 8);
});

/** A model's triangles that `which` picks, as `drawn` gives them. */
const corners = (model: ShadowModel, which: (i: number) => unknown) =>
  model.triangles
    .filter((_, i) => which(i))
    .map((t) =>
      t
        .map((v) => {
          const { position, weights } = model.vertices[v]!;
          return `${position} ${weights.map(([bone, w]) => `${bone}:${w}`)}`;
        })
        .sort()
        .join(" / "),
    )
    .sort();
const picked = (apart: number[], kept: string, hidden: number[][] = []): ShadowKept => ({
  species: [48],
  hash: 0,
  joints: 20,
  apart,
  hidden,
  kept,
});

test("a mesh draws the triangles that are kept, on their own bones, and no others", () => {
  const model = ribbon(20);
  const packed = packKept(model.triangles.map((_, i) => i % 3 !== 0));
  const table = shadowMesh(model, picked([], packed));
  assert.deepEqual(
    [0, 4, 12, 16].map((at) => table.readUInt32LE(at)),
    [20, 1, 1, 1],
  );
  const kept = keptOf(model, packed);
  assert.deepEqual(
    drawn(table),
    corners(model, (i) => kept[i]),
  );
});

test("a mesh the game may hide has draws of its own", () => {
  const model = ribbon(20, 3);
  const packed = packKept(model.triangles.map(() => true));
  const table = shadowMesh(model, picked([1], packed));
  assert.equal(table.readUInt32LE(12), 1, "the first alone is always there");
  assert.deepEqual(
    drawn(table, 1),
    corners(model, (i) => model.meshOf[i] === 1),
  );
  assert.deepEqual(
    drawn(table, 0),
    corners(model, (i) => model.meshOf[i] === 0),
  );
});

test("looks the game may hide have draws of their own, those hidden at once together", () => {
  const model = ribbon(20, 3);
  model.materialOf = model.triangles.map((_, i) => [40, 1, 2, 3][i % 4]!);
  // The first mesh's 1 and 2 together with the second's 2, and the first's 3: not the second's 1 or 3.
  const hidden = [[lookOf(0, 1), lookOf(0, 2), lookOf(1, 2)], [lookOf(0, 3)], [lookOf(0, 9)]];
  const table = shadowMesh(model, picked([], packKept(model.triangles.map(() => true)), hidden));
  assert.equal(table.readUInt32LE(12), 3);
  const at = SHADOW_MESH_HEAD + table.readUInt32LE(8) * SHADOW_MESH_BATCH;
  const looks = Array.from({ length: table.readUInt32LE(16) }, (_, k) => {
    const from = at + k * SHADOW_MESH_LOOK;
    return [0, 4]
      .map((o) => table.readUInt32LE(from + o))
      .concat(table[from + 8]!, table[from + 9]!);
  });
  assert.deepEqual(looks, [
    [0, 1 << 8, 0, 0],
    [(1 << 1) | (1 << 3), 1 << 8, 1, 0],
    [(1 << 1) | (1 << 2), 0, 0, 1],
    [1 << 2, 0, 1, 1],
    [1 << 3, 0, 0, 2],
  ]);
  for (const part of [0, 1, 2]) {
    const its = (i: number) =>
      looks.some(
        ([low, high, mesh, of]) =>
          of === part &&
          mesh === model.meshOf[i] &&
          (model.materialOf[i]! < 32 ? low! >>> model.materialOf[i]! : high! >>> 8) & 1,
      );
    assert.deepEqual(drawn(table, part), corners(model, its));
  }
});

test("a mesh apart has parts of its own", () => {
  const model = ribbon(20, 3);
  const own = parts(model, { apart: [1], hidden: [[lookOf(0, 0), lookOf(1, 0)]] });
  assert.deepEqual(
    own.map(({ mesh, triangles }) => [mesh, triangles.length]),
    [
      [0xff, 0],
      [0xff, 34],
      [1, 6],
    ],
  );
});

test("another model's triangles are refused", () => {
  const packed = packKept(ribbon(4).triangles.map(() => true));
  assert.throws(() => keptOf(ribbon(40), packed));
});

test("a monster whose model can't be read has no mesh", () => {
  const files = [...loadFileList("eu")];
  const game = { region: "eu", dataBin: { fileCount: files.length } } as unknown as GameData;
  const broken = Buffer.alloc(64);
  broken.writeUInt32LE(1, 0);
  broken.writeUInt32LE(16, 4);
  broken.writeUInt32LE(48, 8);
  broken.write("pmo\0" + "1.0\0", 16, "latin1");
  broken.writeUInt16LE(40, 16 + 0x1c);
  assert.throws(() => shadowModel(packageModel(broken)!));
  for (const pac of [broken, Buffer.alloc(0)]) {
    const edits = { dataFileOnce: () => pac } as unknown as Edits;
    const { species, file } = shadowMeshes({ game, edits });
    assert.deepEqual([species, file.length], [0, 0]);
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  test(`${region}: every monster picked has its shadow mesh`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const edits = new Edits(game);
    const { table, file, species } = shadowMeshes({ game, edits });
    assert.equal(species, SHADOW_MESHES.flatMap((m) => m.species).length);
    const files = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
    SHADOW_MESHES.forEach(({ species: [id], joints, kept: packed }, k) => {
      assert.equal(table[id!], k + 1);
      const [from, bytes, check] = [0, 4, 8].map((at) =>
        table.readUInt32LE(SHADOW_MESH_SPECIES + k * 12 + at),
      ) as [number, number, number];
      assert.ok(bytes <= SHADOW_MESH_POOL, `em${id}: ${bytes} bytes`);
      const mesh = file.subarray(from, from + bytes);
      assert.equal(fnv1a(mesh), check);
      assert.equal(mesh.readUInt32LE(0), joints);
      if (region !== "EU") return;
      const model = shadowModel(
        packageModel(
          edits.dataFileOnce(files.get(`emmodel/em${String(id).padStart(2, "0")}.pac`)!),
        )!,
      );
      const kept = keptOf(model, packed);
      assert.deepEqual(
        drawn(mesh),
        corners(model, (i) => kept[i]),
      );
    });
    const index = files.get("emmodel/em56.pac")!;
    const other = { dataFileOnce: () => edits.dataFileOnce(index) } as unknown as Edits;
    assert.equal(shadowMeshes({ game, edits: other }).species, 0, "another model");
  });
}
