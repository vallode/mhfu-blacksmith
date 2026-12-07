import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  buildGhostMeshes,
  GHOST_LOD_HEADER,
  GHOST_MAX_STRIPS,
  GHOST_MAX_VERTS,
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
    const lw = (k: number) => t.readUInt32LE((GHOST_LOD_HEADER + sex * 4 + k) * 4);
    const [lstrips, lindices, llens, lidx] = [0, 1, 2, 3].map(lw) as number[];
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
      for (const v of strip) assert.ok(v < nv!);
      for (let k = 2; k < n; k++) {
        assert.equal(new Set(strip.slice(k - 2, k + 1)).size, 3, "degenerate LOD triangle");
        tris++;
      }
    }
    assert.equal(lodTotal, lindices);
    assert.equal(tris, lindices! - 2 * lstrips!);
    assert.ok(tris <= LOD_TRIANGLES + 2 && tris > LOD_TRIANGLES / 2);
  }
});
