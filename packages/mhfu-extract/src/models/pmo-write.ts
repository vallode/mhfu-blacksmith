/**
 * Writing `.pmo` 1.0 meshes: the inverse of `readPmo` (pmo.ts, which
 * documents the tables).
 *
 * `parsePmo` reads a file into records that keep every field, the vertices
 * as the integers the file stores, and `writePmo` lays them out again, so
 * `writePmo(parsePmo(buf))` gives `buf` back byte for byte (every one of the
 * EU disc's 4,552 meshes does). Because the writer lays every table out from
 * the records, a mesh can gain or lose vertices, triangles, vertex groups,
 * materials or bone palette entries and still be a well-formed file.
 *
 * The layout every EU file has, and this writer reproduces:
 *
 * - Header (0x40), then the mesh table, vertex groups, material map, bone
 *   palette, materials and display lists in that order, each 16-byte
 *   aligned and zero-padded; the file is padded to 16 bytes and its size
 *   is at 0x08. Header 0x38-0x3f is zero.
 * - Meshes take their material slots and vertex groups in order: a mesh's
 *   slot base is the sum of the slot counts before it (mesh +0x10 is its
 *   slot count), its first group the sum of the group counts. Likewise each
 *   group's bone palette entries follow the previous group's.
 * - Each vertex group's display list is 16-byte aligned (relative to the
 *   display-list base) and is always
 *     ORIGIN, BASE 0, IADDR, VADDR, VTYPE, { FFACE, PRIM... }..., OFFSETADDR 0, RET
 *   with its vertices next (16-byte aligned), then its indices (16-byte
 *   aligned). ORIGIN makes VADDR/IADDR relative to the list, so lists need no
 *   relocation. The group record repeats the vertex and index offsets,
 *   relative to the display-list base.
 * - Every draw is indexed; a list's indices cover its vertices with none
 *   unused (the vertex count is the largest index plus one).
 *
 * Not understood, kept as they are: mesh +0x08 (`flags`, 0x8000000N with N
 * 3-7, or 0), material +0x0c (`word12`, 0 or values like 0x340198 that look
 * like leftover pointers).
 */
import { decodeVertexType, type VertexFormat } from "./ge.js";

/** One vertex, each attribute as the file stores it: integers, or floats for 4-byte components. */
export interface PmoVertex {
  weights?: number[];
  uv?: [number, number];
  /** The GE colour as stored (16 or 32 bits, by the vertex type). */
  color?: number;
  normal?: [number, number, number];
  position: [number, number, number];
}

export interface PmoPrim {
  /** GE primitive type: 3 triangles, 4 strip, 5 fan. */
  type: number;
  /** Indices the draw takes. */
  count: number;
}

export interface PmoGroupRecord {
  /** Material slot, relative to the mesh's slot base. */
  slot: number;
  /** (GE bone-matrix slot, skeleton bone) pairs the group loads before drawing. */
  bones: [number, number][];
  /** The VTYPE command's argument. */
  vertexType: number;
  /** Draws, by the FFACE (front face) they're made under. */
  faces: { clockwise: boolean; prims: PmoPrim[] }[];
  vertices: PmoVertex[];
  /** Every draw's indices, in order. */
  indices: number[];
}

export interface PmoMeshRecord {
  uvScale: [number, number];
  /** Mesh +0x08, not understood. */
  flags: number;
  /** The GE ALPHA command the mesh draws with, 0 when opaque (see `meshBlend`). */
  blend: number;
  /** Material slots the mesh has in the material map. */
  slotCount: number;
  groups: PmoGroupRecord[];
}

export interface PmoMaterialRecord {
  diffuse: number;
  ambient: number;
  /** Image index in the model's texture set. */
  textureIndex: number;
  /** Material +0x0c, not understood. */
  word12: number;
}

export interface PmoFile {
  radius: number;
  scale: [number, number, number];
  meshes: PmoMeshRecord[];
  /** Material table index of each material slot, every mesh's slots in order. */
  materialMap: number[];
  materials: PmoMaterialRecord[];
}

const MAGIC = Buffer.from("pmo\x001.0\x00", "latin1");
const HEADER = 0x40;
const MESH_STRIDE = 0x18;
const GROUP_STRIDE = 0x10;
const MATERIAL_STRIDE = 0x10;

const align16 = (n: number) => Math.ceil(n / 16) * 16;

const OP = {
  VADDR: 0x01,
  IADDR: 0x02,
  PRIM: 0x04,
  RET: 0x0b,
  BASE: 0x10,
  VTYPE: 0x12,
  OFFSETADDR: 0x13,
  ORIGIN: 0x14,
  FFACE: 0x9b,
} as const;

function readComponent(buf: Buffer, at: number, size: number, signed: boolean): number {
  if (size === 1) return signed ? buf.readInt8(at) : buf.readUInt8(at);
  if (size === 2) return signed ? buf.readInt16LE(at) : buf.readUInt16LE(at);
  return buf.readFloatLE(at);
}

function writeComponent(buf: Buffer, at: number, size: number, signed: boolean, v: number): void {
  if (size === 1) {
    if (signed) buf.writeInt8(v, at);
    else buf.writeUInt8(v, at);
  } else if (size === 2) {
    if (signed) buf.writeInt16LE(v, at);
    else buf.writeUInt16LE(v, at);
  } else buf.writeFloatLE(v, at);
}

const colorSize = (fmt: VertexFormat) => (fmt.colorFormat === 7 ? 4 : fmt.colorFormat ? 2 : 0);

/** Reads one vertex of format `fmt` at `at`, keeping the stored integers. */
export function readRawVertex(buf: Buffer, at: number, fmt: VertexFormat): PmoVertex {
  const triple = (offset: number, size: number): [number, number, number] => [
    readComponent(buf, at + offset, size, true),
    readComponent(buf, at + offset + size, size, true),
    readComponent(buf, at + offset + 2 * size, size, true),
  ];
  const vertex: PmoVertex = { position: triple(fmt.positionOffset, fmt.positionSize) };
  if (fmt.weightSize) {
    vertex.weights = Array.from({ length: fmt.weightCount }, (_, i) =>
      readComponent(buf, at + fmt.weightOffset + i * fmt.weightSize, fmt.weightSize, false),
    );
  }
  if (fmt.uvSize) {
    vertex.uv = [
      readComponent(buf, at + fmt.uvOffset, fmt.uvSize, false),
      readComponent(buf, at + fmt.uvOffset + fmt.uvSize, fmt.uvSize, false),
    ];
  }
  if (fmt.colorFormat) {
    vertex.color =
      colorSize(fmt) === 4
        ? buf.readUInt32LE(at + fmt.colorOffset)
        : buf.readUInt16LE(at + fmt.colorOffset);
  }
  if (fmt.normalSize) vertex.normal = triple(fmt.normalOffset, fmt.normalSize);
  return vertex;
}

/** The inverse of `readRawVertex`; padding within the vertex is zero. */
export function writeRawVertex(buf: Buffer, at: number, fmt: VertexFormat, v: PmoVertex): void {
  const triple = (offset: number, size: number, values: readonly number[]) =>
    values.forEach((value, k) => writeComponent(buf, at + offset + k * size, size, true, value));
  const need = (present: boolean, what: string) => {
    if (!present) throw new Error(`The vertex type has ${what}; a vertex lacks it`);
  };
  triple(fmt.positionOffset, fmt.positionSize, v.position);
  if (fmt.weightSize) {
    need(v.weights?.length === fmt.weightCount, `${fmt.weightCount} weights`);
    v.weights!.forEach((w, i) =>
      writeComponent(buf, at + fmt.weightOffset + i * fmt.weightSize, fmt.weightSize, false, w),
    );
  }
  if (fmt.uvSize) {
    need(v.uv !== undefined, "UVs");
    v.uv!.forEach((t, k) =>
      writeComponent(buf, at + fmt.uvOffset + k * fmt.uvSize, fmt.uvSize, false, t),
    );
  }
  if (fmt.colorFormat) {
    need(v.color !== undefined, "a colour");
    if (colorSize(fmt) === 4) buf.writeUInt32LE(v.color! >>> 0, at + fmt.colorOffset);
    else buf.writeUInt16LE(v.color!, at + fmt.colorOffset);
  }
  if (fmt.normalSize) {
    need(v.normal !== undefined, "normals");
    triple(fmt.normalOffset, fmt.normalSize, v.normal!);
  }
}

function parseGroup(
  buf: Buffer,
  listAt: number,
  where: string,
): Omit<PmoGroupRecord, "slot" | "bones"> {
  const word = (i: number) => buf.readUInt32LE(listAt + i * 4);
  const op = (i: number) => word(i) >>> 24;
  const arg = (i: number) => word(i) & 0xffffff;
  const fail = (message: string): never => {
    throw new Error(`${where}: ${message}; the writer only knows the layout every EU file has`);
  };
  const prologue = [OP.ORIGIN, OP.BASE, OP.IADDR, OP.VADDR, OP.VTYPE];
  prologue.forEach((expected, i) => {
    if (op(i) !== expected) fail(`command ${i} is 0x${op(i).toString(16)}`);
  });
  if (arg(0) !== 0 || arg(1) !== 0) fail("ORIGIN/BASE with an argument");
  const indexAt = listAt + arg(2);
  const vertexAt = listAt + arg(3);
  const vertexType = arg(4);
  const fmt = decodeVertexType(vertexType);
  if (!fmt.indexSize) fail("an unindexed draw");
  const faces: PmoGroupRecord["faces"] = [];
  let i = prologue.length;
  for (; op(i) === OP.FFACE;) {
    const face = { clockwise: (arg(i) & 1) === 1, prims: [] as PmoPrim[] };
    for (i++; op(i) === OP.PRIM; i++)
      face.prims.push({ type: (arg(i) >> 16) & 7, count: arg(i) & 0xffff });
    faces.push(face);
  }
  if (op(i) !== OP.OFFSETADDR || arg(i) !== 0 || op(i + 1) !== OP.RET)
    fail(`command ${i} is 0x${op(i).toString(16)}`);
  const count = faces.reduce((n, f) => n + f.prims.reduce((m, p) => m + p.count, 0), 0);
  const indices = Array.from({ length: count }, (_, k) =>
    fmt.indexSize === 1 ? buf.readUInt8(indexAt + k) : buf.readUInt16LE(indexAt + k * 2),
  );
  const vertexCount = indices.reduce((max, index) => Math.max(max, index + 1), 0);
  const vertices = Array.from({ length: vertexCount }, (_, k) =>
    readRawVertex(buf, vertexAt + k * fmt.stride, fmt),
  );
  return { vertexType, faces, vertices, indices };
}

export function parsePmo(buf: Buffer): PmoFile {
  if (buf.length < HEADER || !buf.subarray(0, 8).equals(MAGIC))
    throw new Error("Not a PMO 1.0 file");
  const u32 = (at: number) => buf.readUInt32LE(at);
  const u16 = (at: number) => buf.readUInt16LE(at);
  const meshCount = u16(0x1c);
  const materialCount = u16(0x1e);
  const [meshTable, groupTable, materialMap, bonePalette, materialTable, displayLists] = [
    0x20, 0x24, 0x28, 0x2c, 0x30, 0x34,
  ].map(u32) as [number, number, number, number, number, number];

  const meshes: PmoMeshRecord[] = [];
  let slots = 0;
  for (let m = 0; m < meshCount; m++) {
    const at = meshTable + m * MESH_STRIDE;
    const slotCount = u16(at + 0x10);
    const groupCount = u16(at + 0x14);
    const firstGroup = u16(at + 0x16);
    if (u16(at + 0x12) !== slots) throw new Error(`Mesh ${m}: material slots out of order`);
    slots += slotCount;
    const groups: PmoGroupRecord[] = [];
    for (let g = 0; g < groupCount; g++) {
      const groupAt = groupTable + (firstGroup + g) * GROUP_STRIDE;
      const paletteCount = buf[groupAt + 1]!;
      const paletteStart = u16(groupAt + 2);
      const bones = Array.from(
        { length: paletteCount },
        (_, i) =>
          [
            buf[bonePalette + (paletteStart + i) * 2]!,
            buf[bonePalette + (paletteStart + i) * 2 + 1]!,
          ] as [number, number],
      );
      groups.push({
        slot: buf[groupAt]!,
        bones,
        ...parseGroup(buf, displayLists + u32(groupAt + 4), `Mesh ${m} group ${g}`),
      });
    }
    meshes.push({
      uvScale: [buf.readFloatLE(at), buf.readFloatLE(at + 4)],
      flags: u32(at + 8),
      blend: u32(at + 0xc),
      slotCount,
      groups,
    });
  }
  const materials = Array.from({ length: materialCount }, (_, i) => {
    const at = materialTable + i * MATERIAL_STRIDE;
    return {
      diffuse: u32(at),
      ambient: u32(at + 4),
      textureIndex: u32(at + 8),
      word12: u32(at + 12),
    };
  });
  return {
    radius: buf.readFloatLE(0x0c),
    scale: [buf.readFloatLE(0x10), buf.readFloatLE(0x14), buf.readFloatLE(0x18)],
    meshes,
    materialMap: Array.from(buf.subarray(materialMap, materialMap + slots)),
    materials,
  };
}

function validate(file: PmoFile): void {
  const slots = file.meshes.reduce((n, m) => n + m.slotCount, 0);
  if (file.materialMap.length !== slots)
    throw new Error(`${file.materialMap.length} material map entries for ${slots} slots`);
  file.materialMap.forEach((material, slot) => {
    if (material >= file.materials.length)
      throw new Error(
        `Material slot ${slot} maps to material ${material} of ${file.materials.length}`,
      );
  });
  file.meshes.forEach((mesh, m) =>
    mesh.groups.forEach((group, g) => {
      const where = `Mesh ${m} group ${g}`;
      const fmt = decodeVertexType(group.vertexType);
      if (!fmt.indexSize) throw new Error(`${where}: the vertex type must be indexed`);
      if (group.slot >= mesh.slotCount)
        throw new Error(`${where}: slot ${group.slot} of ${mesh.slotCount}`);
      if (group.bones.length > 255) throw new Error(`${where}: more than 255 bone palette entries`);
      for (const [slot] of group.bones)
        if (slot > 7) throw new Error(`${where}: the GE has 8 bone matrices, not ${slot + 1}`);
      const count = group.faces.reduce((n, f) => n + f.prims.reduce((k, p) => k + p.count, 0), 0);
      if (count !== group.indices.length)
        throw new Error(
          `${where}: draws take ${count} indices, the group has ${group.indices.length}`,
        );
      for (const face of group.faces)
        for (const prim of face.prims)
          if (prim.count > 0xffff) throw new Error(`${where}: a draw of more than 65535 indices`);
      const limit = fmt.indexSize === 1 ? 0x100 : 0x10000;
      if (group.vertices.length > limit)
        throw new Error(
          `${where}: ${group.vertices.length} vertices, ${fmt.indexSize}-byte indices reach ${limit}`,
        );
      for (const index of group.indices)
        if (index >= group.vertices.length)
          throw new Error(`${where}: index ${index} past the vertices`);
    }),
  );
}

export function writePmo(file: PmoFile): Buffer {
  validate(file);
  const groups = file.meshes.flatMap((m) => m.groups);
  const bones = groups.reduce((n, g) => n + g.bones.length, 0);

  const meshTable = HEADER;
  const groupTable = align16(meshTable + file.meshes.length * MESH_STRIDE);
  const materialMap = align16(groupTable + groups.length * GROUP_STRIDE);
  const bonePalette = align16(materialMap + file.materialMap.length);
  const materialTable = align16(bonePalette + bones * 2);
  const displayLists = align16(materialTable + file.materials.length * MATERIAL_STRIDE);

  // Display lists: commands, vertices, indices, each 16-byte aligned.
  const lists = groups.map((group) => {
    const fmt = decodeVertexType(group.vertexType);
    const commandCount = 5 + group.faces.reduce((n, f) => n + 1 + f.prims.length, 0) + 2;
    const vertexAt = align16(commandCount * 4);
    const indexAt = align16(vertexAt + group.vertices.length * fmt.stride);
    const length = indexAt + group.indices.length * fmt.indexSize;
    return { group, fmt, commandCount, vertexAt, indexAt, length };
  });
  let at = displayLists;
  const listAt = lists.map((list) => {
    const start = align16(at);
    at = start + list.length;
    return start;
  });
  const out = Buffer.alloc(align16(at));

  MAGIC.copy(out);
  out.writeUInt32LE(out.length, 0x08);
  out.writeFloatLE(file.radius, 0x0c);
  file.scale.forEach((s, k) => out.writeFloatLE(s, 0x10 + k * 4));
  out.writeUInt16LE(file.meshes.length, 0x1c);
  out.writeUInt16LE(file.materials.length, 0x1e);
  [meshTable, groupTable, materialMap, bonePalette, materialTable, displayLists].forEach(
    (offset, k) => out.writeUInt32LE(offset, 0x20 + k * 4),
  );

  let slotBase = 0;
  let groupIndex = 0;
  let paletteIndex = 0;
  file.meshes.forEach((mesh, m) => {
    const meshAt = meshTable + m * MESH_STRIDE;
    out.writeFloatLE(mesh.uvScale[0], meshAt);
    out.writeFloatLE(mesh.uvScale[1], meshAt + 4);
    out.writeUInt32LE(mesh.flags >>> 0, meshAt + 8);
    out.writeUInt32LE(mesh.blend >>> 0, meshAt + 0xc);
    out.writeUInt16LE(mesh.slotCount, meshAt + 0x10);
    out.writeUInt16LE(slotBase, meshAt + 0x12);
    out.writeUInt16LE(mesh.groups.length, meshAt + 0x14);
    out.writeUInt16LE(groupIndex, meshAt + 0x16);
    slotBase += mesh.slotCount;
    for (const group of mesh.groups) {
      const groupAt = groupTable + groupIndex * GROUP_STRIDE;
      const list = lists[groupIndex]!;
      const base = listAt[groupIndex]! - displayLists;
      out.writeUInt8(group.slot, groupAt);
      out.writeUInt8(group.bones.length, groupAt + 1);
      out.writeUInt16LE(paletteIndex, groupAt + 2);
      out.writeUInt32LE(base, groupAt + 4);
      out.writeUInt32LE(base + list.vertexAt, groupAt + 8);
      out.writeUInt32LE(base + list.indexAt, groupAt + 12);
      for (const [slot, bone] of group.bones) {
        out.writeUInt8(slot, bonePalette + paletteIndex * 2);
        out.writeUInt8(bone, bonePalette + paletteIndex * 2 + 1);
        paletteIndex++;
      }
      groupIndex++;
    }
  });
  out.set(file.materialMap, materialMap);
  file.materials.forEach((material, i) => {
    const materialAt = materialTable + i * MATERIAL_STRIDE;
    out.writeUInt32LE(material.diffuse >>> 0, materialAt);
    out.writeUInt32LE(material.ambient >>> 0, materialAt + 4);
    out.writeUInt32LE(material.textureIndex >>> 0, materialAt + 8);
    out.writeUInt32LE(material.word12 >>> 0, materialAt + 12);
  });

  lists.forEach(({ group, fmt, vertexAt, indexAt }, g) => {
    const start = listAt[g]!;
    let pc = start;
    const command = (op: number, arg = 0) => {
      out.writeUInt32LE(((op << 24) | (arg & 0xffffff)) >>> 0, pc);
      pc += 4;
    };
    command(OP.ORIGIN);
    command(OP.BASE);
    command(OP.IADDR, indexAt);
    command(OP.VADDR, vertexAt);
    command(OP.VTYPE, group.vertexType);
    for (const face of group.faces) {
      command(OP.FFACE, face.clockwise ? 1 : 0);
      for (const prim of face.prims) command(OP.PRIM, (prim.type << 16) | prim.count);
    }
    command(OP.OFFSETADDR);
    command(OP.RET);
    group.vertices.forEach((v, k) =>
      writeRawVertex(out, start + vertexAt + k * fmt.stride, fmt, v),
    );
    group.indices.forEach((index, k) => {
      if (fmt.indexSize === 1) out.writeUInt8(index, start + indexAt + k);
      else out.writeUInt16LE(index, start + indexAt + k * 2);
    });
  });
  return out;
}

const positionUnit = (size: number) => (size === 1 ? 0x7f : size === 2 ? 0x7fff : 1);

/** A vertex's position in model units: the stored integers, normalized, times the file's scale. */
export function modelPosition(
  file: PmoFile,
  group: PmoGroupRecord,
  vertex: PmoVertex,
): [number, number, number] {
  const unit = positionUnit(decodeVertexType(group.vertexType).positionSize);
  return vertex.position.map((p, k) => (p / unit) * file.scale[k]!) as [number, number, number];
}

/**
 * Moves every vertex to `move(position)` (model units) and stores the
 * positions again. The file keeps its scale while every moved position still
 * fits it (so the identity gives back every EU file's integers); otherwise,
 * or with `refit`, the scale becomes each axis's largest distance from the
 * origin, as the game's files have it, and the radius the largest of the
 * three scales (true of every EU file).
 */
export function movePositions(
  file: PmoFile,
  move: (position: [number, number, number], group: PmoGroupRecord) => [number, number, number],
  options: { refit?: boolean } = {},
): PmoFile {
  const moved = file.meshes.map((mesh) =>
    mesh.groups.map((group) =>
      group.vertices.map((v) => move(modelPosition(file, group, v), group)),
    ),
  );
  const quantize = (scale: readonly number[], unit: number, p: readonly number[]) =>
    p.map((x, k) =>
      unit === 1 ? x / scale[k]! : scale[k] ? Math.round((x / scale[k]!) * unit) : 0,
    ) as [number, number, number];
  const fits = (scale: readonly number[]) =>
    file.meshes.every((mesh, m) =>
      mesh.groups.every((group, g) => {
        const unit = positionUnit(decodeVertexType(group.vertexType).positionSize);
        return (
          unit === 1 ||
          moved[m]![g]!.every((p) =>
            quantize(scale, unit, p).every((q) => q >= -unit - 1 && q <= unit),
          )
        );
      }),
    );
  let scale = file.scale;
  let radius = file.radius;
  if (options.refit || !fits(scale)) {
    const max: [number, number, number] = [0, 0, 0];
    for (const p of moved.flat(2))
      for (let k = 0; k < 3; k++) max[k] = Math.max(max[k]!, Math.abs(p[k]!));
    scale = max;
    radius = Math.max(...max);
  }
  return {
    ...file,
    radius,
    scale,
    meshes: file.meshes.map((mesh, m) => ({
      ...mesh,
      groups: mesh.groups.map((group, g) => {
        const unit = positionUnit(decodeVertexType(group.vertexType).positionSize);
        return {
          ...group,
          vertices: group.vertices.map((v, i) => ({
            ...v,
            position: quantize(scale, unit, moved[m]![g]![i]!),
          })),
        };
      }),
    })),
  };
}
