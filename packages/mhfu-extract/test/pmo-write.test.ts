import assert from "node:assert/strict";
import { test } from "node:test";
import { readPac, writePac } from "../src/models/pac.js";
import { readPmo } from "../src/models/pmo.js";
import { movePositions, parsePmo, writePmo } from "../src/models/pmo-write.js";

/** VTYPE 0xb22: 1 u8 weight, u16 UV, s8 normal, s16 position (stride 16), u8 indices. */
const VTYPE = 0xb22;

/**
 * A PMO laid out byte by byte as every EU file is: one mesh of two vertex
 * groups, a strip quad on material slot 0 and a clockwise triangle on slot 1.
 */
function fixture(): Buffer {
  const buf = Buffer.alloc(0x1b0);
  buf.write("pmo\x001.0\x00", 0, "latin1");
  buf.writeUInt32LE(buf.length, 0x08);
  buf.writeFloatLE(8, 0x0c); // radius: the largest scale
  [2, 4, 8].forEach((s, k) => buf.writeFloatLE(s, 0x10 + k * 4));
  buf.writeUInt16LE(1, 0x1c); // meshes
  buf.writeUInt16LE(2, 0x1e); // materials
  [0x40, 0x60, 0x80, 0x90, 0xa0, 0xc0].forEach((o, k) => buf.writeUInt32LE(o, 0x20 + k * 4));
  // Mesh: UV scale, flags, blend, 2 slots from 0, 2 groups from 0.
  buf.writeFloatLE(1, 0x40);
  buf.writeFloatLE(1, 0x44);
  buf.writeUInt32LE(0x80000003, 0x48);
  buf.writeUInt16LE(2, 0x50);
  buf.writeUInt16LE(2, 0x54);
  // Groups: slot, palette count, palette start, list, vertices, indices (from the list base).
  buf.set([0, 2], 0x60);
  [0x00, 0x30, 0x70].forEach((o, k) => buf.writeUInt32LE(o, 0x64 + k * 4));
  buf.set([1, 1], 0x70);
  buf.writeUInt16LE(2, 0x72);
  [0x80, 0xb0, 0xe0].forEach((o, k) => buf.writeUInt32LE(o, 0x74 + k * 4));
  buf.set([1, 0], 0x80); // material map: slot 0 -> material 1, slot 1 -> material 0
  buf.set([0, 1, 1, 2, 0, 3], 0x90); // bone palette
  buf.writeUInt32LE(0xffffffff, 0xa0);
  buf.writeUInt32LE(0x7f7f7f, 0xa4);
  buf.writeUInt32LE(0, 0xa8);
  buf.writeUInt32LE(0xffffffff, 0xb0);
  buf.writeUInt32LE(1, 0xb8);
  buf.writeUInt32LE(0x340198, 0xbc);

  const list = (at: number, indexAt: number, clockwise: boolean, prim: number) =>
    [
      0x14000000,
      0x10000000,
      0x02000000 | indexAt,
      0x01000030,
      0x12000000 | VTYPE,
      0x9b000000 | (clockwise ? 1 : 0),
      prim,
      0x13000000,
      0x0b000000,
    ].forEach((w, k) => buf.writeUInt32LE(w >>> 0, 0xc0 + at + k * 4));
  const vertex = (
    at: number,
    weight: number,
    uv: [number, number],
    normal: number[],
    position: number[],
  ) => {
    buf.writeUInt8(weight, at);
    buf.writeUInt16LE(uv[0], at + 2);
    buf.writeUInt16LE(uv[1], at + 4);
    normal.forEach((n, k) => buf.writeInt8(n, at + 6 + k));
    position.forEach((p, k) => buf.writeInt16LE(p, at + 10 + k * 2));
  };
  list(0x00, 0x70, false, 0x04040004);
  [
    [0, 0, 0],
    [32767, 0, 0],
    [0, 32767, 0],
    [32767, 32767, -32768],
  ].forEach((p, k) => vertex(0xc0 + 0x30 + k * 16, 0x80, [k * 0x2000, 0x8000], [0, 0, 127], p));
  buf.set([0, 1, 2, 3], 0xc0 + 0x70);
  list(0x80, 0x60, true, 0x04030003);
  [
    [-100, 0, 0],
    [0, -32767, 0],
    [0, 0, 32767],
  ].forEach((p, k) => vertex(0xc0 + 0xb0 + k * 16, 0x80, [0, k * 0x4000], [127, 0, 0], p));
  buf.set([2, 1, 0], 0xc0 + 0xe0);
  return buf;
}

test("the fixture reads as a PMO", () => {
  const model = readPmo(fixture());
  assert.deepEqual(
    model.meshes[0]!.primitives.map((p) => [p.materialIndex, p.bones, p.geometry.triangles.length]),
    [
      [1, [1, 2], 2],
      [0, [3, 2], 1],
    ],
  );
});

test("writePmo(parsePmo(buf)) gives the file back byte for byte", () => {
  const buf = fixture();
  const file = parsePmo(buf);
  assert.equal(file.meshes[0]!.groups[0]!.vertices.length, 4);
  assert.deepEqual(file.meshes[0]!.groups[1]!.bones, [[0, 3]]);
  assert.equal(file.materials[1]!.word12, 0x340198);
  assert.ok(writePmo(file).equals(buf));
});

test("movePositions keeps the integers with the identity, and refits the scale when a model grows", () => {
  const buf = fixture();
  const file = parsePmo(buf);
  assert.ok(writePmo(movePositions(file, (p) => p)).equals(buf));

  const grown = writePmo(movePositions(file, ([x, y, z]) => [x * 3, y, z]));
  assert.equal(grown.length, buf.length);
  const before = readPmo(buf);
  const after = readPmo(grown);
  // Each axis's largest distance: z's is the -32768 vertex, a little past 8.
  [6, 4, 8 * (32768 / 32767)].forEach((s, k) => assert.ok(Math.abs(after.scale[k]! - s) < 1e-5));
  assert.equal(after.radius, Math.max(...after.scale));
  const x = (model: typeof before, g: number, v: number) =>
    model.meshes[0]!.primitives[g]!.geometry.vertices[v]!.position[0] * model.scale[0];
  assert.ok(Math.abs(x(after, 0, 1) - 3 * x(before, 0, 1)) < 1e-3);
  assert.ok(Math.abs(x(after, 1, 0) - 3 * x(before, 1, 0)) < 1e-3);
});

test("a vertex group can be given new geometry, and the file is laid out again around it", () => {
  const file = parsePmo(fixture());
  const group = file.meshes[0]!.groups[1]!;
  const corner = (x: number, y: number) => ({
    weights: [0x80],
    uv: [0, 0] as [number, number],
    normal: [0, 0, 127] as [number, number, number],
    position: [x, y, 0] as [number, number, number],
  });
  group.vertices = [
    corner(0, 0),
    corner(1000, 0),
    corner(0, 1000),
    corner(1000, 1000),
    corner(2000, 2000),
  ];
  group.faces = [
    {
      clockwise: false,
      prims: [
        { type: 3, count: 6 },
        { type: 4, count: 3 },
      ],
    },
  ];
  group.indices = [0, 1, 2, 2, 1, 3, 3, 1, 4];
  file.materials[0]!.textureIndex = 4;
  const out = writePmo(file);
  const model = readPmo(out);
  const [quad, triangles] = model.meshes[0]!.primitives;
  assert.equal(quad!.geometry.triangles.length, 2); // untouched
  assert.equal(triangles!.geometry.vertices.length, 5);
  assert.equal(triangles!.geometry.triangles.length, 3);
  assert.equal(model.materials[0]!.textureIndex, 4);
  assert.ok(writePmo(parsePmo(out)).equals(out));
});

test("writePmo refuses indices past the vertices and draws that don't match the indices", () => {
  const file = parsePmo(fixture());
  file.meshes[0]!.groups[0]!.indices[3] = 9;
  assert.throws(() => writePmo(file), /index 9 past the vertices/);
  file.meshes[0]!.groups[0]!.indices.pop();
  assert.throws(() => writePmo(file), /draws take 4 indices, the group has 3/);
});

test("writePac lays entries out 16-byte aligned, as the game's packages are", () => {
  const entries = [fixture(), Buffer.alloc(0), Buffer.from("odd length")];
  const pac = writePac(entries);
  assert.deepEqual(
    [0, 1, 2].map((i) => [pac.readUInt32LE(4 + i * 8), pac.readUInt32LE(8 + i * 8)]),
    [
      [0x20, 0x1b0],
      [0, 0],
      [0x1d0, 10],
    ],
  );
  assert.ok(writePac(readPac(pac).map((e) => e.data)).equals(pac));
});
