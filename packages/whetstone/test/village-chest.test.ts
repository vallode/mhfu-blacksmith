import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHEST_COLLISION_BOUNDS,
  CHEST_INTERACT_ANGLE,
  CHEST_INTERACT_POS,
  CHEST_INTERACT_RADIUS,
  CHEST_INTERACT_TYPE,
  CHEST_DRAW_ENTRY,
  CHEST_MODEL_POS,
  buildChestHits,
  CHEST_PROP_MESH,
  applyChestPack,
  applyStage139Ovl,
  chestPlacement,
  findHouseDoors,
  inspectChestHits,
  inspectChestPack,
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

/** Entry 0: the static model, with the House Item Box as mesh 19 group 1. */
function makeStaticPmo(): Buffer {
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

  return pmo;
}

const PROPS_SCALE: [number, number, number] = [54922, 17513, 56466];
const PROPS_MESHES = 20;
const PROPS_MESH_TABLE = 0x40;
const PROPS_GROUPS = PROPS_MESH_TABLE + PROPS_MESHES * 0x18;
const PROPS_MATERIAL_MAP = PROPS_GROUPS + PROPS_MESHES * 0x10;
const PROPS_MATERIALS = (PROPS_MATERIAL_MAP + PROPS_MESHES + 15) & ~15;
const PROPS_DL_BASE = PROPS_MATERIALS + PROPS_MESHES * 0x10;
/** Each prop mesh's display list, from `dlBase`: 0x20 bytes each. */
const propDl = (mesh: number) => mesh * 0x20;

/** Entry 2: the props, 20 meshes of one group each, every one with its own material. */
function makePropsPmo(): Buffer {
  const size = PROPS_DL_BASE + propDl(PROPS_MESHES - 1) + 0x20;
  const pmo = Buffer.alloc(size);
  pmo.write("pmo\x001.0\x00", 0, "latin1");
  pmo.writeUInt32LE(size, 0x08);
  pmo.writeFloatLE(50000, 0x0c);
  PROPS_SCALE.forEach((v, k) => pmo.writeFloatLE(v, 0x10 + k * 4));
  pmo.writeUInt16LE(PROPS_MESHES, 0x1c);
  pmo.writeUInt16LE(PROPS_MESHES, 0x1e);
  pmo.writeUInt32LE(PROPS_MESH_TABLE, 0x20);
  pmo.writeUInt32LE(PROPS_GROUPS, 0x24);
  pmo.writeUInt32LE(PROPS_MATERIAL_MAP, 0x28);
  pmo.writeUInt32LE(PROPS_MATERIALS, 0x2c);
  pmo.writeUInt32LE(PROPS_MATERIALS, 0x30);
  pmo.writeUInt32LE(PROPS_DL_BASE, 0x34);
  for (let m = 0; m < PROPS_MESHES; m++) {
    const h = PROPS_MESH_TABLE + m * 0x18;
    pmo.writeFloatLE(2, h);
    pmo.writeFloatLE(2, h + 4);
    pmo.writeUInt32LE(0x80000001 + m, h + 8);
    pmo.writeUInt32LE(0xdf000000 + m, h + 12);
    pmo.writeUInt16LE(1, h + 0x10);
    pmo.writeUInt16LE(m, h + 0x12);
    pmo.writeUInt16LE(1, h + 0x14);
    pmo.writeUInt16LE(m, h + 0x16);
    const g = PROPS_GROUPS + m * 0x10;
    pmo.writeUInt32LE(propDl(m), g + 4);
    pmo.writeUInt32LE(propDl(m) + 0x10, g + 8);
    pmo.writeUInt32LE(propDl(m) + 0x18, g + 12);
    pmo[PROPS_MATERIAL_MAP + m] = m;
    pmo.fill(0x40 + m, PROPS_MATERIALS + m * 0x10, PROPS_MATERIALS + (m + 1) * 0x10);
    pmo.writeUInt32LE(0x0b000000, PROPS_DL_BASE + propDl(m));
  }
  return pmo;
}

const HITS_CELL = 501;
const HITS_CELLS = 40;
const HITS_GRID = 0x28;
const HITS_LISTS = HITS_GRID + HITS_CELLS * HITS_CELLS * 4;
const CHEST_SLOTS = [20 * HITS_CELLS + 17, 20 * HITS_CELLS + 18];
/** The non-empty cells: two in the House, the chest's two in the village, one elsewhere in the village. */
const HITS_LISTS_BY_SLOT = new Map<number, number[]>([
  [3 * HITS_CELLS + 1, [0, 1, 2]],
  [4 * HITS_CELLS + 1, [3, 4, 5]],
  [CHEST_SLOTS[0]!, [6, 7]],
  [CHEST_SLOTS[1]!, [8]],
  [25 * HITS_CELLS + 25, [9]],
]);
const HITS_TRIS = 10;

/** The walls' `HITS`: every empty cell with its own end mark (as on the disc), or all sharing one. */
function makeHits(sharedEnd = false): { hits: Buffer; triangles: Buffer } {
  const lists: number[] = [];
  const slots: number[] = [];
  const at = () => HITS_LISTS + lists.length * 4;
  const sharedAt = at();
  if (sharedEnd) lists.push(0xffffffff);
  for (let slot = 0; slot < HITS_CELLS * HITS_CELLS; slot++) {
    const tris = HITS_LISTS_BY_SLOT.get(slot);
    if (!tris && sharedEnd) {
      slots.push(sharedAt);
      continue;
    }
    slots.push(at());
    for (const t of tris ?? []) lists.push(t * 0x38);
    lists.push(0xffffffff);
  }
  const triStart = at();
  const triangles = Buffer.alloc(HITS_TRIS * 0x38);
  for (let i = 0; i < triangles.length; i++) triangles[i] = (i * 7 + 3) & 0xff;
  const hits = Buffer.alloc(triStart + triangles.length);
  hits.writeUInt32LE(0x53544948, 0x00);
  hits.writeUInt32LE(hits.length, 0x04);
  hits.writeUInt32LE(HITS_CELL, 0x08);
  hits.writeUInt32LE(HITS_CELL, 0x0c);
  hits.writeUInt32LE(HITS_CELLS, 0x10);
  hits.writeUInt32LE(HITS_CELLS, 0x14);
  hits.writeUInt32LE(HITS_GRID - 8, 0x20);
  hits.writeUInt32LE(triStart - 8, 0x24);
  slots.forEach((list, slot) => hits.writeUInt32LE(list - 8, HITS_GRID + slot * 4));
  lists.forEach((w, i) => hits.writeUInt32LE(w, HITS_LISTS + i * 4));
  triangles.copy(hits, triStart);
  return { hits, triangles };
}

const COLLISION_HEAD = 0x14;
/** Entry 5's second file, the floor. */
const FLOOR = Buffer.alloc(0x40, 0x5a);
/** Entries 3 and 4, told apart. */
const LIGHTS = Buffer.alloc(0x1a, 0x33);
const EFFECTS = Buffer.alloc(0x10, 0x44);

/** A map pack: entry 0 the static model, entry 2 the props, entry 5 the collision (walls first). */
function makePack(
  opts: { sharedEnd?: boolean; entries?: number; props?: (pmo: Buffer) => void } = {},
): { pac: Buffer; offsets: number[]; hitsAt: number } {
  const props = makePropsPmo();
  opts.props?.(props);
  const { hits } = makeHits(opts.sharedEnd);
  const collision = Buffer.alloc(COLLISION_HEAD + hits.length + FLOOR.length);
  collision.writeUInt32LE(2, 0);
  collision.writeUInt32LE(COLLISION_HEAD, 4);
  collision.writeUInt32LE(hits.length, 8);
  collision.writeUInt32LE(COLLISION_HEAD + hits.length, 12);
  collision.writeUInt32LE(FLOOR.length, 16);
  hits.copy(collision, COLLISION_HEAD);
  FLOOR.copy(collision, COLLISION_HEAD + hits.length);
  const all = [makeStaticPmo(), Buffer.alloc(0x10), props, LIGHTS, EFFECTS, collision];
  const entries = all.slice(0, opts.entries ?? all.length);
  const offsets: number[] = [];
  let off = 0x40;
  for (const e of entries) {
    offsets.push(off);
    off = (off + e.length + 15) & ~15;
  }
  const pac = Buffer.alloc(off);
  pac.writeUInt32LE(entries.length, 0);
  entries.forEach((e, i) => {
    pac.writeUInt32LE(offsets[i]!, 4 + i * 8);
    pac.writeUInt32LE(e.length, 8 + i * 8);
    e.copy(pac, offsets[i]!);
  });
  return { pac, offsets, hitsAt: (offsets[5] ?? 0) + COLLISION_HEAD };
}

/** Turns `[x, y, z]` about Y as type 5 does: x' = x cos + z sin, z' = -x sin + z cos. */
function turnY([x, y, z]: number[], angle: number): [number, number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [x! * c + z! * s, y!, -x! * s + z! * c];
}

test("stage139.ovl adds a type-6 Item Box interaction point and a type-5 draw of prop mesh 20", () => {
  const placement = {
    angle: 2.25,
    position: [1, -2, 3] as [number, number, number],
    scale: [1.5, 2, 2.5] as [number, number, number],
  };
  for (const loadBase of [0x09d63000, 0x09d5df80]) {
    const { buf, emitters, dynXform, staticRender } = makeStage139Ovl(loadBase);
    const info = inspectStage139Ovl(buf);
    assert.notEqual(typeof info, "string", String(info));
    if (typeof info === "string") continue;

    applyStage139Ovl(buf, info, placement);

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

    // The static list is the stage's own.
    assert.equal(buf.readUInt16LE(0x688), 15);
    assert.equal(buf.readUInt32LE(0x68c), (loadBase + 0x578) >>> 0);
    for (let i = 0; i < 15; i++) assert.equal(buf.readUInt32LE(0x578 + i * 8), staticRender[i]);

    // Relocated emitters and dynamic parameters remain byte-for-byte intact
    assert.equal(buf.readUInt32LE(0x564), (loadBase + 0x5f0) >>> 0);
    assert.deepEqual(buf.subarray(0x5f0, 0x670), emitters);
    assert.deepEqual(buf.subarray(0x4c0, 0x530), dynXform);

    // The dynamic list moves to the slack, retargeted, with the chest's entry 6th.
    assert.equal(buf.readUInt16LE(0x68a), 6);
    assert.equal(buf.readUInt32LE(0x690), (loadBase + 0x7a0) >>> 0);
    const expectedDynPtrs = [0x4c0, 0x4d0, 0x4f0, 0x510, 0x4c6].map((o) => (loadBase + o) >>> 0);
    for (let i = 0; i < 5; i++) {
      assert.equal(buf.readUInt32LE(0x7a0 + i * 8), (0x00000006 + (i << 24)) >>> 0);
      assert.equal(buf.readUInt32LE(0x7a0 + i * 8 + 4), expectedDynPtrs[i]);
    }
    assert.equal(buf.readUInt32LE(0x7a0 + 5 * 8), CHEST_DRAW_ENTRY);
    assert.equal(CHEST_DRAW_ENTRY, 0x14800005);
    const params = buf.readUInt32LE(0x7a0 + 5 * 8 + 4) - loadBase;
    assert.equal(params, 0x7d0);
    assert.equal(buf.readUInt16LE(params), 2, "turned about Y");
    assert.equal(buf.readFloatLE(params + 4), Math.fround(placement.angle));
    for (let k = 0; k < 3; k++) {
      assert.equal(buf.readFloatLE(params + 0x10 + k * 4), placement.position[k]);
      assert.equal(buf.readFloatLE(params + 0x20 + k * 4), placement.scale[k]);
    }

    // Static ctor at 0x800 is untouched, and re-inspecting rejects an already-patched overlay
    assert.equal(buf.readUInt32LE(0x800), 0x27bdfff0);
    assert.equal(typeof inspectStage139Ovl(buf), "string");
  }
});

test("stage139.ovl is refused when its layout or slack doesn't match", () => {
  const bad = (edit: (buf: Buffer) => void) => {
    const { buf } = makeStage139Ovl();
    edit(buf);
    return String(inspectStage139Ovl(buf));
  };
  assert.match(
    bad((b) => b.writeUInt32LE(0, 0)),
    /not a valid MWo3/,
  );
  assert.match(
    bad((b) => (b[0x56e] = 7)),
    /StageInfo/,
  );
  assert.match(
    bad((b) => b.writeUInt16LE(16, 0x688)),
    /RenderInfo/,
  );
  assert.match(
    bad((b) => b.writeUInt32LE(0x09d63000 + 0x700, 0x664)),
    /dynamic render pointers/,
  );
  assert.match(
    bad((b) => (b[0x7ff] = 1)),
    /slack/,
  );
});

test("a map pack draws the House Item Box again as prop mesh 20, closed on its back and sides, and leaves the House alone", () => {
  const { pac, offsets } = makePack();
  const before = Buffer.from(pac);
  const info = inspectChestPack(pac, "st139.pac");
  assert.ok(typeof info !== "string", String(info));
  assert.equal(info.chest.vertexCount, 9);

  applyChestPack(pac, info);
  assert.equal(pac.length, before.length);

  // Entry 2 grows by what the walls give up; what lies between them moves, unchanged.
  const { growth } = info.props;
  assert.equal(growth % 16, 0);
  const at = (buf: Buffer, i: number) => buf.readUInt32LE(4 + i * 8);
  const size = (buf: Buffer, i: number) => buf.readUInt32LE(8 + i * 8);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((i) => at(pac, i) - at(before, i)),
    [0, 0, 0, growth, growth, growth],
  );
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((i) => size(pac, i) - size(before, i)),
    [0, 0, growth, 0, 0, -growth],
  );
  const file = (i: number) => pac.subarray(at(pac, i), at(pac, i) + size(pac, i));
  assert.ok(file(3).equals(LIGHTS));
  assert.ok(file(4).equals(EFFECTS));
  const collision = file(5);
  assert.equal(size(collision, 0), collision.readUInt32LE(4 + 8) - at(collision, 0));
  const walls = collision.subarray(at(collision, 0), at(collision, 0) + size(collision, 0));
  assert.equal(walls.readUInt32LE(0), 0x53544948);
  assert.equal(walls.readUInt32LE(4), walls.length);
  assert.ok(
    collision.subarray(at(collision, 1), at(collision, 1) + size(collision, 1)).equals(FLOOR),
  );

  // Entry 0, which the House draws, is unchanged.
  const staticLen = pac.readUInt32LE(8);
  assert.ok(
    pac
      .subarray(offsets[0]!, offsets[0]! + staticLen)
      .equals(before.subarray(offsets[0]!, offsets[0]! + staticLen)),
  );

  const pmo = pac.subarray(offsets[2]!, offsets[2]! + pac.readUInt32LE(24));
  const staticPmo = pac.subarray(offsets[0]!, offsets[0]! + staticLen);
  const old = before.subarray(offsets[2]!, offsets[2]! + before.readUInt32LE(24));
  const u32 = (k: number) => pmo.readUInt32LE(k);
  const [meshes, groups, map, materials, dlBase] = [0x20, 0x24, 0x28, 0x30, 0x34].map(u32) as [
    number,
    number,
    number,
    number,
    number,
  ];
  assert.equal(u32(0x08), pmo.length);
  assert.equal(u32(0x2c), materials);
  assert.equal(pmo.readUInt16LE(0x1c), PROPS_MESHES + 1);
  assert.equal(pmo.readUInt16LE(0x1e), PROPS_MESHES + 1);
  assert.equal(dlBase % 16, 0);

  // The 20 props both stages draw keep their meshes, groups, materials and display lists. The House
  // draws 11 and 12, the screen across the kitchen's doorway, until a Felyne chef is hired.
  const same = (now: number, was: number, length: number) =>
    assert.ok(pmo.subarray(now, now + length).equals(old.subarray(was, was + length)));
  same(meshes, PROPS_MESH_TABLE, PROPS_MESHES * 0x18);
  same(groups, PROPS_GROUPS, PROPS_MESHES * 0x10);
  same(map, PROPS_MATERIAL_MAP, PROPS_MESHES);
  same(materials, PROPS_MATERIALS, PROPS_MESHES * 0x10);
  same(dlBase, PROPS_DL_BASE, old.length - PROPS_DL_BASE);

  const mesh20 = meshes + CHEST_PROP_MESH * 0x18;
  assert.equal(CHEST_PROP_MESH, PROPS_MESHES);
  const mesh19 = info.chest.meshHeaderOffset;
  // Mesh 20 takes the chest's UV scale, flags and blend, with two groups and two slots of its own.
  assert.ok(pmo.subarray(mesh20, mesh20 + 0x10).equals(staticPmo.subarray(mesh19, mesh19 + 0x10)));
  assert.deepEqual(
    [0x10, 0x12, 0x14, 0x16].map((k) => pmo.readUInt16LE(mesh20 + k)),
    [2, PROPS_MESHES, 2, PROPS_MESHES],
  );

  // Group 0 reaches the House chest's display list back through the VRAM copies: entry 2's follows entry 0's.
  const g0 = groups + PROPS_MESHES * 0x10;
  assert.equal(pmo[g0], 0);
  const fromDl = (k: number) => (pmo.readUInt32LE(g0 + k) | 0) + staticLen;
  assert.equal(fromDl(4), info.chest.dlStart);
  assert.equal(fromDl(8), info.chest.vertexOffset);
  assert.equal(fromDl(12), info.chest.indexOffset);

  // Group 1 draws the panels from the end, with the chest's vertex format.
  const g1 = g0 + 0x10;
  assert.equal(pmo[g1], 1);
  const [dl, vaddr, iaddr] = [4, 8, 12].map((k) => dlBase + pmo.readUInt32LE(g1 + k));
  assert.equal(dl, dlBase + old.length - PROPS_DL_BASE);
  const words: number[] = [];
  for (let p = dl!; ; p += 4) {
    words.push(pmo.readUInt32LE(p));
    if (words.at(-1)! >>> 24 === 0x0b) break;
  }
  assert.equal(words[0], 0x14000000, "ORIGIN_ADDR first, so VADDR and IADDR are from the list");
  assert.equal(dl! + (words.find((w) => w >>> 24 === 0x01)! & 0xffffff), vaddr);
  assert.equal(dl! + (words.find((w) => w >>> 24 === 0x02)! & 0xffffff), iaddr);
  assert.equal(words.find((w) => w >>> 24 === 0x12)! & 0xffffff, info.chest.vtype);
  const indexCount = words.find((w) => w >>> 24 === 0x04)! & 0xffff;
  assert.equal(indexCount % 3, 0);
  assert.ok(iaddr! + indexCount <= pmo.length, "the panels are in entry 2");
  const panelVerts = (iaddr! - vaddr!) / info.chest.stride;
  const panelTris: number[][] = [];
  for (let i = 0; i < indexCount; i += 3) {
    const tri = [0, 1, 2].map((k) => pmo[iaddr! + i + k]!);
    assert.ok(tri.every((v) => v < panelVerts));
    panelTris.push(tri);
  }

  // Both of mesh 20's materials are the chest's.
  const chestMaterial = staticPmo.subarray(
    info.chest.materialOffset,
    info.chest.materialOffset + 0x10,
  );
  for (const slot of [0, 1]) {
    const m = pmo[map + PROPS_MESHES + slot]!;
    assert.ok(pmo.subarray(materials + m * 0x10, materials + (m + 1) * 0x10).equals(chestMaterial));
  }

  // Placed as type 5 draws it (entry 2's positions scaled, turned, moved), the chest stands at
  // CHEST_MODEL_POS with its lock on the West (-X) face, and the panels close its back (+X) and south (+Z).
  const placement = chestPlacement(info.chest, info.props);
  assert.equal(placement.angle, (3 * Math.PI) / 4);
  const world = (buf: Buffer, at: number, scale: readonly number[]) => {
    const p = at + info.chest.positionOffset;
    const local = [0, 1, 2].map(
      (k) => (buf.readInt16LE(p + k * 2) / 0x7fff) * scale[k]! * placement.scale[k]!,
    );
    const turned = turnY(local, placement.angle);
    return turned.map((v, k) => v + placement.position[k]!);
  };
  const chestPts = Array.from({ length: info.chest.vertexCount }, (_, i) =>
    world(staticPmo, info.chest.vertexOffset + i * info.chest.stride, info.props.scale),
  );
  const xs = chestPts.map((p) => p[0]!);
  const ys = chestPts.map((p) => p[1]!);
  const zs = chestPts.map((p) => p[2]!);
  const mid = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2;
  assert.ok(Math.abs(mid(xs) - CHEST_MODEL_POS[0]) < 3, `center X ${mid(xs)}`);
  assert.ok(Math.abs(Math.min(...ys) - CHEST_MODEL_POS[1]) < 3, `bottom Y ${Math.min(...ys)}`);
  assert.ok(Math.abs(mid(zs) - CHEST_MODEL_POS[2]) < 3, `center Z ${mid(zs)}`);
  const lock = chestPts.find((p) => Math.abs(p[1]! - (CHEST_MODEL_POS[1] + 73.4)) < 5);
  assert.ok(lock, "lock vertex present");
  assert.ok(lock[0]! < CHEST_MODEL_POS[0] - 40, `lock X ${lock[0]} on the West (-X) front face`);
  assert.ok(Math.abs(lock[2]! - CHEST_MODEL_POS[2]) < 4, `lock Z ${lock[2]} centered`);

  const panelPts = Array.from({ length: panelVerts }, (_, i) =>
    world(pmo, vaddr! + i * info.chest.stride, info.props.scale),
  );
  let backTris = 0;
  let southTris = 0;
  for (const [i0, i1, i2] of panelTris) {
    const [a, b, c] = [panelPts[i0!]!, panelPts[i1!]!, panelPts[i2!]!];
    const u = [0, 1, 2].map((k) => b[k]! - a[k]!);
    const v = [0, 1, 2].map((k) => c[k]! - a[k]!);
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const len = Math.hypot(...n);
    if (len < 1e-4) continue;
    if (n[0]! / len > 0.8) backTris++;
    if (n[2]! / len > 0.8) southTris++;
  }
  assert.ok(backTris >= 4, `expected >= 4 back (+X) triangles, got ${backTris}`);
  assert.ok(southTris >= 2, `expected >= 2 south (+Z) triangles, got ${southTris}`);

  // Re-inspecting rejects an already-patched pack.
  assert.equal(typeof inspectChestPack(pac, "st139.pac"), "string");
});

test("a map pack is refused when the chest, the props or the walls don't match", () => {
  const why = (opts: Parameters<typeof makePack>[0]) =>
    String(inspectChestPack(makePack(opts).pac, "st066.pac"));
  assert.match(why({ entries: 2 }), /st066\.pac has no entry 2/);
  assert.match(why({ entries: 5 }), /doesn't have 6 entries/);
  assert.match(why({ props: (p) => p.writeUInt16LE(19, 0x1c) }), /doesn't have Pokke's 20 props/);
  for (const k of [0x24, 0x2c, 0x34]) {
    assert.match(
      why({ props: (p) => p.writeUInt32LE(p.readUInt32LE(k) + 0x10, k) }),
      /tables don't follow one another/,
    );
  }
  assert.match(
    why({ props: (p) => p.writeUInt16LE(2, PROPS_MESH_TABLE + 19 * 0x18 + 0x14) }),
    /groups don't fill their table/,
  );
  assert.match(
    why({ props: (p) => p.writeUInt16LE(12, PROPS_MESH_TABLE + 19 * 0x18 + 0x10) }),
    /material map has no room/,
  );
  assert.match(why({ sharedEnd: true }), /HITS has no room for the chest/);

  const moved = (edit: (pac: Buffer, offsets: number[]) => void) => {
    const { pac, offsets } = makePack();
    edit(pac, offsets);
    return String(inspectChestPack(pac, "st066.pac"));
  };
  assert.match(
    moved((p, o) => p.writeUInt32LE(o[2]!, 4 + 3 * 8)),
    /entries aren't in order/,
  );
  assert.match(
    moved((p, o) => p.writeUInt32LE(COLLISION_HEAD, o[5]! + 12)),
    /walls aren't its first file/,
  );
  assert.match(
    moved((p) => p.writeUInt32LE(p.readUInt32LE(8 + 2 * 8) - 4, 8 + 2 * 8)),
    /entry 2's display lists don't end on 16 bytes/,
  );
});

test("the walls share one end mark among empty cells and add the chest's front and sides to its cells", () => {
  const { pac, hitsAt } = makePack();
  const info = inspectChestPack(pac, "st139.pac");
  assert.ok(typeof info !== "string", String(info));
  assert.equal(info.hits.hitsOffset, hitsAt);
  assert.deepEqual(info.hits.targetSlots, CHEST_SLOTS);
  const { triangles } = makeHits();

  const hits = buildChestHits(pac, info.hits);
  assert.equal(info.hits.spare, info.props.growth);
  assert.equal(hits.length, info.hits.hitsLength - info.props.growth);
  assert.equal(hits.readUInt32LE(0x04), hits.length);

  // The triangles move up, unchanged, with the chest's 6 after them.
  const triStart = hits.readUInt32LE(0x24) + 8;
  assert.equal(triStart, hits.length - (HITS_TRIS + 6) * 0x38);
  assert.ok(hits.subarray(triStart, triStart + triangles.length).equals(triangles));
  const walls = Array.from({ length: 6 }, (_, i) => (HITS_TRIS + i) * 0x38);

  const list = (slot: number) => {
    const refs: number[] = [];
    for (let p = hits.readUInt32LE(HITS_GRID + slot * 4) + 8; ; p += 4) {
      assert.ok(p < triStart, "every list ends before the triangles");
      const v = hits.readUInt32LE(p);
      if (v === 0xffffffff) break;
      refs.push(v);
    }
    return refs;
  };
  for (let slot = 0; slot < HITS_CELLS * HITS_CELLS; slot++) {
    const tris = (HITS_LISTS_BY_SLOT.get(slot) ?? []).map((t) => t * 0x38);
    const expected = CHEST_SLOTS.includes(slot) ? [...tris, ...walls] : tris;
    assert.deepEqual(list(slot), expected, `cell ${slot}`);
    if (expected.length === 0) {
      assert.equal(
        hits.readUInt32LE(HITS_GRID + slot * 4) + 8,
        HITS_LISTS,
        "an empty cell names the shared end mark",
      );
    }
  }

  // The 6 walls: front (-X), north (-Z), south (+Z).
  const expectedNormals: [number, number, number, number][] = [
    [-1, 0, 0, CHEST_COLLISION_BOUNDS.minX],
    [-1, 0, 0, CHEST_COLLISION_BOUNDS.minX],
    [0, 0, -1, CHEST_COLLISION_BOUNDS.minZ],
    [0, 0, -1, CHEST_COLLISION_BOUNDS.minZ],
    [0, 0, 1, -CHEST_COLLISION_BOUNDS.maxZ],
    [0, 0, 1, -CHEST_COLLISION_BOUNDS.maxZ],
  ];
  walls.forEach((rel, i) => {
    const o = triStart + rel;
    const [nx, ny, nz, d] = expectedNormals[i]!;
    assert.equal(hits.readUInt32LE(o), 0);
    assert.ok(Math.abs(hits.readFloatLE(o + 40) - nx) < 1e-4);
    assert.ok(Math.abs(hits.readFloatLE(o + 44) - ny) < 1e-4);
    assert.ok(Math.abs(hits.readFloatLE(o + 48) - nz) < 1e-4);
    assert.ok(Math.abs(hits.readFloatLE(o + 52) - d) < 1e-2);
  });

  // The rewritten walls still read back as a grid.
  assert.notEqual(typeof inspectChestHits(Buffer.from(hits), 0), "string");
});

test("the walls are refused when their grid doesn't read", () => {
  const { hits } = makeHits();
  const bad = (edit: (b: Buffer) => void) => {
    const b = Buffer.from(hits);
    edit(b);
    return String(inspectChestHits(b, 0));
  };
  assert.match(
    bad((b) => b.writeUInt32LE(0, 0)),
    /not a HITS file/,
  );
  assert.match(
    bad((b) => b.writeUInt32LE(0, 0x08)),
    /header is out of range/,
  );
  assert.match(
    bad((b) => b.writeUInt32LE(b.readUInt32LE(0x24) + 4, 0x24)),
    /header is out of range/,
  );
  assert.match(
    bad((b) => b.writeUInt32LE(b.length, HITS_GRID)),
    /cell list is malformed/,
  );
  assert.match(
    bad((b) => b.writeUInt32LE(0x39, HITS_LISTS)),
    /names no triangle/,
  );
  assert.match(
    bad((b) => b.writeUInt32LE(10, 0x10)),
    /chest cell out of bounds/,
  );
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

test("the Village <-> House doors are found by the stage overlays' door points, and left as they are", () => {
  const lobby = makeLobbyTask();
  const before = Buffer.from(lobby);
  // Village: Gathering Hall (4), House (2), Farm (1); House: Village (3), Kitchen (0).
  const doors = findHouseDoors(lobby, makeStageOvl([4, 2, 1]), makeStageOvl([3, 0]));
  assert.ok(typeof doors !== "string", String(doors));
  assert.deepEqual(doors.flagOffsets, [0x400 + 2 * 20 + 2, 0x400 + 3 * 20 + 2]);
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
