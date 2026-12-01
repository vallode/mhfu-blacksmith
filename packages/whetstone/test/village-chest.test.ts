import assert from "node:assert/strict";
import { test } from "node:test";
import { readPac } from "mhfu-extract/src/models/pac.js";
import { readPmo } from "mhfu-extract/src/models/pmo.js";
import {
  CHEST_COLLISION_BOUNDS,
  CHEST_INTERACT_ANGLE,
  CHEST_INTERACT_POS,
  CHEST_INTERACT_RADIUS,
  CHEST_INTERACT_TYPE,
  CHEST_MODEL_POS,
  applyChestHits,
  applyHouseDoors,
  applySt139Pac,
  applyStage139Ovl,
  findHouseDoors,
  inspectChestHits,
  inspectSt139Pac,
  inspectStage139Ovl,
} from "../src/patches/village-chest.js";

function makeStage139Ovl(loadBase = 0x09d63000): {
  buf: Buffer;
  emitters: Buffer;
  dynXform: Buffer;
  staticRender: number[];
} {
  const buf = Buffer.alloc(0x1000);
  const vaddr = (off: number) => (loadBase + off) >>> 0;

  // MWo3 header
  buf.writeUInt32LE(0x336f574d, 0x00);
  buf.writeUInt32LE(loadBase, 0x08);
  buf.writeUInt32LE(0x308, 0x0c);
  buf.writeUInt32LE(0x538, 0x10);
  buf.writeUInt32LE(0x500, 0x14);

  // 6 original interaction points at 0x418..0x4a8
  for (let i = 0; i < 6; i++) {
    const o = 0x418 + i * 0x18;
    buf.writeUInt16LE(i, o);
    buf.writeUInt16LE(1, o + 2);
    buf.writeFloatLE(9000 + i * 100, o + 4);
    buf.writeFloatLE(-700, o + 8);
    buf.writeFloatLE(8500 + i * 100, o + 12);
    buf.writeFloatLE(300, o + 16);
  }

  // 4 emitter structs at 0x4b0..0x530 (distinct bytes so relocation can be checked verbatim)
  const emitters = Buffer.alloc(0x80);
  for (let i = 0; i < emitters.length; i++) emitters[i] = (0x20 + i) & 0xff;
  emitters.copy(buf, 0x4b0);

  // StageInfo at 0x530
  buf.writeUInt32LE(vaddr(0x418), 0x540);
  buf.writeUInt32LE(vaddr(0x4b0), 0x564);
  buf[0x56e] = 6;

  // 15 static mesh render entries at 0x578..0x5f0
  const staticRender = [
    0x00800601, 0x04c00001, 0x05800001, 0x06800001, 0x07800001, 0x08800001, 0x09800001, 0x0a800001,
    0x0b800001, 0x0c800001, 0x0d800001, 0x0e800001, 0x01800201, 0x02000201, 0x03a00001,
  ];
  for (let i = 0; i < staticRender.length; i++) {
    buf.writeUInt32LE(staticRender[i]!, 0x578 + i * 8);
  }

  // Dynamic PMO transforms at 0x5f0..0x660
  const dynXform = Buffer.alloc(0x70);
  for (let i = 0; i < dynXform.length; i++) dynXform[i] = (0x90 + i) & 0xff;
  dynXform.copy(buf, 0x5f0);

  // 5 dynamic render entries at 0x660..0x688 pointing into 0x5f0..0x660
  const dynTargets = [0x5f0, 0x600, 0x620, 0x640, 0x5f6];
  for (let i = 0; i < dynTargets.length; i++) {
    buf.writeUInt32LE(0x00000006 + (i << 24), 0x660 + i * 8);
    buf.writeUInt32LE(vaddr(dynTargets[i]!), 0x660 + i * 8 + 4);
  }

  // RenderInfo at 0x688
  buf.writeUInt16LE(15, 0x688);
  buf.writeUInt16LE(5, 0x68a);
  buf.writeUInt32LE(vaddr(0x578), 0x68c);
  buf.writeUInt32LE(vaddr(0x660), 0x690);

  // Non-zero static ctor sentinel at 0x800
  buf.writeUInt32LE(0x27bdfff0, 0x800);

  return { buf, emitters, dynXform, staticRender };
}

function makeSt139Pac(): Buffer {
  const scale: [number, number, number] = [58921, 34614, 77450];
  const meshCount = 20;
  const materialCount = 40;
  const firstGroup = 67;
  const totalGroups = firstGroup + 3;

  const meshTable = 0x40;
  const vgTable = meshTable + meshCount * 0x18;
  const materialMap = vgTable + totalGroups * 0x10;
  const materialTable = (materialMap + totalGroups + 15) & ~15;
  const dlBase = materialTable + materialCount * 0x10;

  // Reserve unused group 0 buffer space before group 1's display list (just like real st139.pac).
  const unusedSize = 0x400;
  const dlStart = dlBase + unusedSize;

  // Minimal House chest geometry: base corners + front wall quad (+w) + SE side quad (+u) + lock.
  const verts: [number, number, number][] = [
    [1909.7, 1.1, 1344.9], // 0: west base corner (u=-96, w=-57)
    [1988.8, 1.1, 1264.6], // 1: north base corner (u=-96, w=+57)
    [2125.5, 1.1, 1399.3], // 2: east base corner (u=+96, w=+57)
    [2048.1, 132.0, 1479.7], // 3: south top corner (u=+96, w=-57)
    [2053.5, 74.5, 1336.5], // 4: lock (front NE face)
    [1988.8, 81.0, 1264.6], // 5: north upper front (u=-96, y=81, w=+57)
    [2125.5, 81.0, 1399.3], // 6: east upper front (u=+96, y=81, w=+57)
    [2048.1, 1.1, 1479.7], // 7: south base corner (u=+96, y=1.1, w=-57)
    [2048.1, 81.0, 1479.7], // 8: south upper back (u=+96, y=81, w=-57)
  ];
  // CCW triangles: front wall (1,5,6) & (1,6,2) face +w; SE side (2,6,8) & (2,8,7) face +u; plus base/lock.
  const indices = [0, 1, 2, 0, 2, 3, 1, 5, 6, 1, 6, 2, 2, 6, 8, 2, 8, 7, 1, 2, 4];

  const dlCmds = [
    0x14000000, // ORIGIN_ADDR
    0x10000000, // BASE 0
    0x02000000 | (0x30 + verts.length * 12), // IADDR (relative to dlStart)
    0x01000030, // VADDR = dlStart + 0x30
    0x1200091a, // VTYPE: uv=u16, color=4444, normal=0, pos=s16, index=u8 (stride 12, pos @ +6)
    0x9b000000, // FFACE
    0x04030000 | indices.length, // PRIM TRIANGLES
    0x13000000, // OFFSET_ADDR
    0x0b000000, // RET
  ];
  const pmoSize = (dlStart + 0x30 + verts.length * 12 + indices.length + 15) & ~15;
  const pmo = Buffer.alloc(pmoSize);

  pmo.write("pmo\x001.0\x00", 0, "latin1");
  pmo.writeUInt32LE(pmoSize, 0x08);
  pmo.writeFloatLE(50000, 0x0c);
  pmo.writeFloatLE(scale[0], 0x10);
  pmo.writeFloatLE(scale[1], 0x14);
  pmo.writeFloatLE(scale[2], 0x18);
  pmo.writeUInt16LE(meshCount, 0x1c);
  pmo.writeUInt16LE(materialCount, 0x1e);
  pmo.writeUInt32LE(meshTable, 0x20);
  pmo.writeUInt32LE(vgTable, 0x24);
  pmo.writeUInt32LE(materialMap, 0x28);
  pmo.writeUInt32LE(0, 0x2c); // no bone palette
  pmo.writeUInt32LE(materialTable, 0x30);
  pmo.writeUInt32LE(dlBase, 0x34);

  // Mesh 19 header (3 groups starting at firstGroup)
  const m19 = meshTable + 19 * 0x18;
  pmo.writeFloatLE(1, m19);
  pmo.writeFloatLE(1, m19 + 4);
  pmo.writeUInt32LE(0x80000006, m19 + 8);
  pmo.writeUInt32LE(0xdf000032, m19 + 12);
  pmo.writeUInt16LE(3, m19 + 0x10);
  pmo.writeUInt16LE(firstGroup, m19 + 0x12);
  pmo.writeUInt16LE(3, m19 + 0x14);
  pmo.writeUInt16LE(firstGroup, m19 + 0x16);

  // Material map for mesh 19's 3 groups
  pmo[materialMap + firstGroup] = 34;
  pmo[materialMap + firstGroup + 1] = 37;
  pmo[materialMap + firstGroup + 2] = 38;

  // Group 68 (prim[1]): matSlot=1, listOffset=unusedSize
  const g1 = vgTable + (firstGroup + 1) * 0x10;
  pmo[g1] = 1;
  pmo.writeUInt32LE(unusedSize, g1 + 4);

  // Group 67 starts at dlBase (unused space before group 68); group 69 points to RET at end of group 68
  pmo.writeUInt32LE(0x0b000000, dlBase);
  pmo[vgTable + firstGroup * 0x10] = 0;
  pmo.writeUInt32LE(0, vgTable + firstGroup * 0x10 + 4);
  const emptyDlOff = unusedSize + dlCmds.length * 4;
  pmo.writeUInt32LE(0x0b000000, dlBase + emptyDlOff);
  pmo[vgTable + (firstGroup + 2) * 0x10] = 2;
  pmo.writeUInt32LE(emptyDlOff, vgTable + (firstGroup + 2) * 0x10 + 4);

  for (let i = 0; i < dlCmds.length; i++) pmo.writeUInt32LE(dlCmds[i]!, dlStart + i * 4);
  for (let i = 0; i < verts.length; i++) {
    const o = dlStart + 0x30 + i * 12;
    pmo.writeInt16LE(Math.round((verts[i]![0] / scale[0]) * 0x7fff), o + 6);
    pmo.writeInt16LE(Math.round((verts[i]![1] / scale[1]) * 0x7fff), o + 8);
    pmo.writeInt16LE(Math.round((verts[i]![2] / scale[2]) * 0x7fff), o + 10);
  }
  const iStart = dlStart + 0x30 + verts.length * 12;
  for (let i = 0; i < indices.length; i++) pmo[iStart + i] = indices[i]!;

  // Wrap in a 1-entry PAC archive
  const pac = Buffer.alloc(0x40 + pmoSize);
  pac.writeUInt32LE(1, 0);
  pac.writeUInt32LE(0x40, 4);
  pac.writeUInt32LE(pmoSize, 8);
  pmo.copy(pac, 0x40);
  return pac;
}

test("stage139.ovl adds a type-6 Item Box interaction point and mesh 19 render entry cleanly", () => {
  for (const loadBase of [0x09d63000, 0x09d5df80]) {
    const { buf, emitters, dynXform, staticRender } = makeStage139Ovl(loadBase);
    const info = inspectStage139Ovl(buf);
    assert.notEqual(typeof info, "string", String(info));
    if (typeof info === "string") continue;

    applyStage139Ovl(buf, info);

    // Interaction points: 6 original + 7th full Item Box
    assert.equal(buf[0x56e], 7);
    assert.equal(buf.readUInt32LE(0x540), (loadBase + 0x418) >>> 0);
    const pt7 = 0x418 + 6 * 0x18;
    assert.equal(buf.readUInt16LE(pt7), 0);
    assert.equal(buf.readUInt16LE(pt7 + 2), CHEST_INTERACT_TYPE);
    assert.equal(buf.readFloatLE(pt7 + 4), CHEST_INTERACT_POS[0]);
    assert.equal(buf.readFloatLE(pt7 + 8), CHEST_INTERACT_POS[1]);
    assert.equal(buf.readFloatLE(pt7 + 12), CHEST_INTERACT_POS[2]);
    assert.equal(buf.readFloatLE(pt7 + 16), CHEST_INTERACT_RADIUS);
    assert.equal(buf.readUInt16LE(pt7 + 20), CHEST_INTERACT_ANGLE);
    assert.equal(buf.readUInt16LE(pt7 + 22), 0);

    // Static render list: mesh 19 inserted between opaque mesh 14 and blended meshes 1..3
    assert.equal(buf.readUInt16LE(0x688), 16);
    const gotRender: number[] = [];
    for (let i = 0; i < 16; i++) gotRender.push(buf.readUInt32LE(0x578 + i * 8));
    assert.deepEqual(gotRender, [
      ...staticRender.slice(0, 12),
      0x13800001,
      ...staticRender.slice(12),
    ]);

    // Relocated emitters and dynamic transforms remain byte-for-byte intact
    assert.equal(buf.readUInt32LE(0x564), (loadBase + 0x600) >>> 0);
    assert.deepEqual(buf.subarray(0x600, 0x680), emitters);
    assert.deepEqual(buf.subarray(0x4c0, 0x530), dynXform);

    // Relocated dynamic render entries point into the moved transforms
    assert.equal(buf.readUInt32LE(0x690), (loadBase + 0x7a0) >>> 0);
    const expectedDynPtrs = [0x4c0, 0x4d0, 0x4f0, 0x510, 0x4c6].map((o) => (loadBase + o) >>> 0);
    for (let i = 0; i < 5; i++) {
      assert.equal(buf.readUInt32LE(0x7a0 + i * 8 + 4), expectedDynPtrs[i]);
    }

    // Static ctor at 0x800 is untouched, and re-inspecting rejects an already-patched overlay
    assert.equal(buf.readUInt32LE(0x800), 0x27bdfff0);
    assert.equal(typeof inspectStage139Ovl(buf), "string");
  }
});

test("st139.pac relocates mesh 19 group 1 to Pokke Village square facing West (-X) with closed back/sides", () => {
  const pac = makeSt139Pac();
  const originalLen = pac.length;
  const info = inspectSt139Pac(pac);
  assert.notEqual(typeof info, "string", String(info));
  if (typeof info === "string") return;
  assert.equal(info.vertexCount, 9);

  applySt139Pac(pac, info);
  assert.equal(pac.length, originalLen, "PAC byte length stays identical");

  // Round-trip through the real PMO decoder
  const pmo = readPmo(readPac(pac)[0]!.data);
  const mesh19 = pmo.meshes[19]!;
  assert.equal(mesh19.primitives.length, 1, "House furniture groups 0 and 2 are excluded");
  assert.equal(mesh19.primitives[0]!.materialIndex, 37, "chest material index is preserved");

  const geom = mesh19.primitives[0]!.geometry;
  const pts = geom.vertices.map((v) => [
    v.position[0] * pmo.scale[0],
    v.position[1] * pmo.scale[1],
    v.position[2] * pmo.scale[2],
  ]);
  const xs = pts.map((p) => p[0]!);
  const ys = pts.map((p) => p[1]!);
  const zs = pts.map((p) => p[2]!);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const midZ = (Math.min(...zs) + Math.max(...zs)) / 2;

  assert.ok(Math.abs(midX - CHEST_MODEL_POS[0]) < 3, `center X ${midX} near ${CHEST_MODEL_POS[0]}`);
  assert.ok(
    Math.abs(Math.min(...ys) - CHEST_MODEL_POS[1]) < 3,
    `bottom Y ${Math.min(...ys)} near ${CHEST_MODEL_POS[1]}`,
  );
  assert.ok(Math.abs(midZ - CHEST_MODEL_POS[2]) < 3, `center Z ${midZ} near ${CHEST_MODEL_POS[2]}`);

  // Lock (the only vertex around y = base + 73.4) should be on the West (-X) front face and centered in Z
  const lock = pts.find((p) => Math.abs(p[1]! - (CHEST_MODEL_POS[1] + 73.4)) < 5)!;
  assert.ok(lock, "lock vertex present");
  assert.ok(lock[0]! < CHEST_MODEL_POS[0] - 40, `lock X ${lock[0]} on the West (-X) front face`);
  assert.ok(Math.abs(lock[2]! - CHEST_MODEL_POS[2]) < 4, `lock Z ${lock[2]} centered`);

  // Closing faces should add outward-facing Back (+X) and South (+Z) triangles
  let backTris = 0;
  let southTris = 0;
  for (const [i0, i1, i2] of geom.triangles) {
    const a = pts[i0]!,
      b = pts[i1]!,
      c = pts[i2]!;
    const ux = b[0]! - a[0]!,
      uy = b[1]! - a[1]!,
      uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!,
      vy = c[1]! - a[1]!,
      vz = c[2]! - a[2]!;
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-4) continue;
    if (nx / len > 0.8) backTris++;
    if (nz / len > 0.8) southTris++;
  }
  assert.ok(backTris >= 4, `expected >= 4 back (+X) triangles, got ${backTris}`);
  assert.ok(southTris >= 2, `expected >= 2 south (+Z) triangles, got ${southTris}`);

  // Re-inspecting rejects an already-patched PAC
  assert.equal(typeof inspectSt139Pac(pac), "string");
});

test("HITS wall collision adds a 3-sided solid box in the chest grid cells using unused House slots", () => {
  const cw = 501,
    nx = 40,
    nz = 40;
  const gridBase = 0x28;
  const listPoolStart = gridBase + nx * nz * 4; // 0x1928
  const emptyListOff = listPoolStart; // 0x1928 (rel = 0x1920)
  const donor1Off = emptyListOff + 4; // 12 entries + END = 52 bytes (for slot 20,17)
  const donor2Off = donor1Off + 52; // 14 entries + END = 60 bytes (for slot 20,18)
  const target1Off = donor2Off + 60; // 2 entries + END = 12 bytes
  const target2Off = target1Off + 12; // 1 entry + END = 8 bytes
  const triOff = target2Off + 8 - 8;
  const triStart = triOff + 8;
  const totalTris = 10; // 6 House tris (#0..#5) + 4 Village tris (#6..#9)
  const hits = Buffer.alloc(triStart + totalTris * 0x38);

  hits.writeUInt32LE(0x53544948, 0x00); // "HITS"
  hits.writeUInt32LE(hits.length, 0x04);
  hits.writeUInt32LE(cw, 0x08);
  hits.writeUInt32LE(cw, 0x0c);
  hits.writeUInt32LE(nx, 0x10);
  hits.writeUInt32LE(nz, 0x14);
  hits.writeUInt32LE(0x20, 0x20);
  hits.writeUInt32LE(triOff, 0x24);

  // Fill every grid slot with emptyListRel
  const emptyRel = emptyListOff - 8;
  for (let i = 0; i < nx * nz; i++) hits.writeUInt32LE(emptyRel, gridBase + i * 4);
  hits.writeUInt32LE(0xffffffff, emptyListOff);

  // Donor House cells (3,1) and (4,1) with 12 and 14 refs
  hits.writeUInt32LE(donor1Off - 8, gridBase + (3 * nz + 1) * 4);
  for (let i = 0; i < 12; i++) hits.writeUInt32LE((i % 6) * 0x38, donor1Off + i * 4);
  hits.writeUInt32LE(0xffffffff, donor1Off + 12 * 4);

  hits.writeUInt32LE(donor2Off - 8, gridBase + (4 * nz + 1) * 4);
  for (let i = 0; i < 14; i++) hits.writeUInt32LE((i % 6) * 0x38, donor2Off + i * 4);
  hits.writeUInt32LE(0xffffffff, donor2Off + 14 * 4);

  // Existing Pokke Village cells (20,17) and (20,18)
  hits.writeUInt32LE(target1Off - 8, gridBase + (20 * nz + 17) * 4);
  hits.writeUInt32LE(6 * 0x38, target1Off);
  hits.writeUInt32LE(7 * 0x38, target1Off + 4);
  hits.writeUInt32LE(0xffffffff, target1Off + 8);

  hits.writeUInt32LE(target2Off - 8, gridBase + (20 * nz + 18) * 4);
  hits.writeUInt32LE(8 * 0x38, target2Off);
  hits.writeUInt32LE(0xffffffff, target2Off + 4);

  // House triangles (#0..#5) at x=2000; Village triangles (#6..#9) at x=10279
  for (let i = 0; i < 6; i++) hits.writeFloatLE(2000, triStart + i * 0x38 + 4);
  for (let i = 6; i < totalTris; i++) hits.writeFloatLE(10279, triStart + i * 0x38 + 4);

  const info = inspectChestHits(hits, 0);
  assert.notEqual(typeof info, "string", String(info));
  if (typeof info === "string") return;
  assert.equal(info.cells.length, 2);

  applyChestHits(hits, info);

  // Donor House cells are now empty
  assert.equal(hits.readUInt32LE(gridBase + (3 * nz + 1) * 4), emptyRel);
  assert.equal(hits.readUInt32LE(gridBase + (4 * nz + 1) * 4), emptyRel);

  // Both Pokke Village cells now contain their original tris + all 6 chest wall tris
  for (const [gz, expectedOrig] of [
    [17, [6 * 0x38, 7 * 0x38]],
    [18, [8 * 0x38]],
  ] as const) {
    const rel = hits.readUInt32LE(gridBase + (20 * nz + gz) * 4);
    const refs: number[] = [];
    for (let p = rel + 8; ; p += 4) {
      const v = hits.readUInt32LE(p);
      if (v === 0xffffffff) break;
      refs.push(v);
    }
    assert.deepEqual(refs, [...expectedOrig, ...info.houseTriRels]);
  }

  // Verify the 6 written wall triangles match front (-X), north (-Z), south (+Z) planes
  const expectedNormals: [number, number, number, number][] = [
    [-1, 0, 0, CHEST_COLLISION_BOUNDS.minX],
    [-1, 0, 0, CHEST_COLLISION_BOUNDS.minX],
    [0, 0, -1, CHEST_COLLISION_BOUNDS.minZ],
    [0, 0, -1, CHEST_COLLISION_BOUNDS.minZ],
    [0, 0, 1, -CHEST_COLLISION_BOUNDS.maxZ],
    [0, 0, 1, -CHEST_COLLISION_BOUNDS.maxZ],
  ];
  for (let i = 0; i < 6; i++) {
    const o = triStart + info.houseTriRels[i]!;
    const [nx, ny, nzExp, d] = expectedNormals[i]!;
    assert.ok(Math.abs(hits.readFloatLE(o + 40) - nx) < 1e-4);
    assert.ok(Math.abs(hits.readFloatLE(o + 44) - ny) < 1e-4);
    assert.ok(Math.abs(hits.readFloatLE(o + 48) - nzExp) < 1e-4);
    assert.ok(Math.abs(hits.readFloatLE(o + 52) - d) < 1e-2);
  }
});

/** A stage overlay with `StageInfo` at +0x530 pointing at door points (type 1) leading to `entries`. */
function makeStageOvl(entries: number[], loadBase = 0x09d63000): Buffer {
  const buf = Buffer.alloc(0x800);
  buf.writeUInt32LE(0x336f574d, 0x00);
  buf.writeUInt32LE(loadBase, 0x08);
  buf.writeUInt32LE(loadBase + 0x418, 0x540);
  // A non-door point first, then the doors.
  buf.writeUInt16LE(6, 0x418 + 2);
  entries.forEach((entry, i) => {
    const o = 0x418 + (i + 1) * 0x18;
    buf.writeUInt16LE(1, o + 2);
    buf.writeUInt16LE(entry, o + 0x16);
  });
  buf[0x56e] = entries.length + 1;
  return buf;
}

/** `lobby_task` with the door lookup function at +0x100 and its table at +0x400 (EU's entries 0..4). */
function makeLobbyTask(loadBase = 0x09a5f200): Buffer {
  const buf = Buffer.alloc(0x800);
  buf.writeUInt32LE(0x336f574d, 0x00);
  buf.writeUInt32LE(loadBase, 0x08);
  const table = loadBase + 0x400;
  const hi = ((table + 0x8000) >>> 16) & 0xffff;
  const lo = table & 0xffff;
  [
    0x00051080,
    0x00451021,
    0x00021880,
    0x3c020000 | hi,
    0x24420000 | lo,
    0x03e00008,
    0x00431021,
  ].forEach((w, k) => buf.writeUInt32LE(w >>> 0, 0x100 + k * 4));
  const doors: [number, number][] = [
    [0x11, 0x0c],
    [0x2e, 0x0c],
    [0x42, 0x0c], // Village -> House
    [0x8b, 0x0c], // House -> Village
    [0x55, 0x03],
  ];
  doors.forEach(([stage, flags], i) => {
    buf.writeUInt16LE(stage, 0x400 + i * 20);
    buf[0x400 + i * 20 + 2] = flags;
  });
  return buf;
}

test("the Village <-> House doors stop keeping the shared map pack, so the House loads its own", () => {
  const lobby = makeLobbyTask();
  // Village: Gathering Hall (4), House (2), Farm (1); House: Village (3), Kitchen (0).
  const doors = findHouseDoors(lobby, makeStageOvl([4, 2, 1]), makeStageOvl([3, 0]));
  assert.ok(typeof doors !== "string", String(doors));
  assert.deepEqual(doors.flagOffsets, [0x400 + 2 * 20 + 2, 0x400 + 3 * 20 + 2]);

  const before = Buffer.from(lobby);
  applyHouseDoors(lobby, doors);
  assert.equal(lobby[0x400 + 2 * 20 + 2], 0x04);
  assert.equal(lobby[0x400 + 3 * 20 + 2], 0x04);
  // Nothing else changes, the Kitchen and Farm doors included.
  lobby[0x400 + 2 * 20 + 2] = 0x0c;
  lobby[0x400 + 3 * 20 + 2] = 0x0c;
  assert.ok(lobby.equals(before));
});

test("the House doors are refused when they don't match", () => {
  const lobby = makeLobbyTask();
  assert.match(
    String(findHouseDoors(lobby, makeStageOvl([4, 1]), makeStageOvl([3]))),
    /no single door to stage 0x42/,
  );
  lobby[0x400 + 3 * 20 + 2] = 0x04;
  assert.match(
    String(findHouseDoors(lobby, makeStageOvl([2]), makeStageOvl([3]))),
    /doesn't keep the map pack/,
  );
  assert.match(
    String(findHouseDoors(Buffer.alloc(0x800), makeStageOvl([2]), makeStageOvl([3]))),
    /not a valid MWo3/,
  );
});
