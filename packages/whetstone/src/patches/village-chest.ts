/**
 * Item Box in Pokke Village (`village.chest`): places a full Item Box
 * (including Change Equipment) in Pokke Village square, against the eastern
 * wall opposite the Gathering Hall, between the Village Chief and the
 * Peddling Granny, so the hunter can swap gear and manage items after taking
 * a quest without walking back to the House.
 *
 * It draws the House's own Item Box a second time, so the House keeps it and
 * the Village ↔ House doors keep the shared map pack. No code hooks and no
 * growth (same layout on EU, US, JP and FUC):
 *
 * 1. `stage/st139.pac` (Pokke Village) and `stage/st066.pac` (Hunter's House)
 *    ship identical: one map pack holding both stages. Entry 0 is the static
 *    model (village meshes 0..14, House meshes 15..21; the House Item Box is
 *    `mesh[19]` group 1), entry 2 the model of props the stage's dynamic draw
 *    list places. The Village ↔ House doors (bit 3 of their `lobby_task` door
 *    entries) keep whichever pack is loaded, so after walking in from the
 *    village the House draws from `st139.pac`, and after the Gathering Hall
 *    or the Farm the village draws from `st066.pac`. Both get the same edits,
 *    none of them to anything either stage already draws.
 * 2. Entry 2 gets a 21st mesh (20), the village chest: its first group points
 *    at the House chest's display list, unchanged in entry 0, and its second
 *    holds new back and side panels, which the House never needed. Its own 20
 *    are all drawn: the village and the House share them, and the House draws
 *    11 and 12, the screen across the Felyne Kitchen's doorway, only until a
 *    Felyne chef is hired. At stage load each model copies its display lists,
 *    from `dlBase` to its end, to VRAM, entry 2's straight after entry 0's,
 *    and the GE draws from those copies: so the first group's offset, from
 *    entry 2's display lists, is `dlStart - entry 0's length`.
 * 3. `overlay/stage139.ovl` gets a 6th dynamic draw entry: type 5 draws a
 *    mesh of entry 2 scaled, turned about one axis and moved. Scaling entry
 *    2's normalised positions by entry 0's scale over entry 2's gives back
 *    the House coordinates; the turn and move set the chest in the square.
 *    It also gets a 7th interaction point (type 6, the full Item Box). The
 *    emitters, the dynamic entries' parameters and the dynamic draw list move
 *    to make room (their only references are `StageInfo` and `RenderInfo`).
 * 4. The wall collision (`HITS`, entry 5's first sub-file) is one grid for
 *    both stages, each cell with its own list of triangles, an empty cell
 *    its own 4-byte end mark. Giving every empty cell one shared end mark
 *    frees room for the 21st mesh, so the pack keeps its size, and to add 6
 *    wall triangles (the chest's front and sides) to the chest's cells. Every
 *    other cell keeps the same triangles.
 */
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { decodeVertexType } from "mhfu-extract/src/models/ge.js";
import { isPmo } from "mhfu-extract/src/models/pmo.js";
import type { Edits } from "../edits.js";
import type { GameData } from "../game/load.js";
import type { Report } from "../report.js";
import { HOUSE_STAGE } from "./house-quest.js";
import { signed16 } from "./mips.js";

export const STAGE139_OVL_PATH = "overlay/stage139.ovl";
export const STAGE139_PAC_PATH = "stage/st139.pac";
export const STAGE066_OVL_PATH = "overlay/stage066.ovl";
export const STAGE066_PAC_PATH = "stage/st066.pac";
/** Pokke Village's stage ID (`stage139.ovl`). */
export const VILLAGE_STAGE = 0x8b;

/** Center of the chest base in Pokke Village square (against the east wall opposite the Gathering Hall). */
export const CHEST_MODEL_POS = [10220, -704, 9100] as const;
/** Rotate the House chest (-45° front facing NE) by +135° around Y so its front faces West (-X). */
export const CHEST_MODEL_YAW = (3 * Math.PI) / 4;
/** Walkable interaction point right in front of the chest lock, facing East (+X) into the chest. */
export const CHEST_INTERACT_POS = [10120, -704, 9100] as const;
export const CHEST_INTERACT_RADIUS = 100;
export const CHEST_INTERACT_ANGLE = 0x4000;
/** Full Item Box (identical to House `stage066.ovl`: opens with `farm = 0`). */
export const CHEST_INTERACT_TYPE = 6;
/** Axis-aligned XZ wall collision bounds of the chest (back sits flush on the existing east wall x=10279). */
export const CHEST_COLLISION_BOUNDS = {
  minX: 10155,
  maxX: 10279,
  minZ: 9003,
  maxZ: 9197,
  minY: -1800,
  maxY: 1430,
} as const;
/** The village chest in entry 2, after the 20 meshes the village and the House draw. */
export const CHEST_PROP_MESH = 20;
/** The village's draw entry: type 5 (scaled, turned, moved), alpha test 0x80, entry 2's mesh 20. */
export const CHEST_DRAW_ENTRY = ((CHEST_PROP_MESH << 24) | 0x800005) >>> 0;
/** Type 5's axis flag for turning about Y. */
const DRAW_TURN_Y = 2;

const MWO3_MAGIC = 0x336f574d;
const HITS_MAGIC = 0x53544948;
const HITS_TRI_STRIDE = 0x38;
const HITS_END = 0xffffffff;
const CHEST_MESH_INDEX = 19;
const CHEST_GROUP_OFFSET = 1;
const MESH_STRIDE = 0x18;
const GROUP_STRIDE = 0x10;
const MATERIAL_STRIDE = 0x10;
/** Entry 2's mesh count (the dynamic props of Pokke Village and the House). */
const PROP_MESH_COUNT = 20;

/** What the chest adds to entry 2's tables: a mesh (padded to 16 bytes), two groups and a material. */
const CHEST_TABLE_BYTES = 0x20 + 2 * GROUP_STRIDE + MATERIAL_STRIDE;
/** VRAM the game keeps for a stage's models, from 0x0414E000; the largest stage uses 0x4d970 (st011.pac, EU). */
const STAGE_MODEL_VRAM = 0x4e200;

// Offsets inside `overlay/stage139.ovl` (identical on EU, US, JP and FUC; only `loadBase` differs).
const OVL_MIN_LEN = 0x850;
const OVL_PTS_OFF = 0x418;
const OVL_PTS_COUNT = 6;
const OVL_PT_STRIDE = 0x18;
const OVL_EMIT_OFF = 0x4b0;
const OVL_EMIT_LEN = 0x80;
const OVL_INFO_PTS_PTR = 0x540;
const OVL_INFO_EMIT_PTR = 0x564;
const OVL_INFO_PTS_COUNT = 0x56e;
const OVL_RENDER_OFF = 0x578;
const OVL_RENDER_COUNT = 15;
const OVL_DYN_XFORM_OFF = 0x5f0;
const OVL_DYN_XFORM_LEN = 0x70;
const OVL_DYN_RENDER_OFF = 0x660;
const OVL_DYN_RENDER_COUNT = 5;
const OVL_DYN_RENDER_LEN = OVL_DYN_RENDER_COUNT * 8;
const OVL_RINFO_RENDER_COUNT = 0x688;
const OVL_RINFO_DYN_COUNT = 0x68a;
const OVL_RINFO_RENDER_PTR = 0x68c;
const OVL_RINFO_DYN_PTR = 0x690;
/** The dynamic parameters, right after the 7th point (0x418 + 7 * 0x18), up to `StageInfo`. */
const OVL_NEW_DYN_XFORM_OFF = 0x4c0;
/** The emitters, 16-byte aligned, where the parameters and the dynamic list were (to 0x670). */
const OVL_NEW_EMIT_OFF = 0x5f0;
/** The 96 zero bytes before the static constructor at 0x800: the 6 dynamic entries, then the chest's parameters. */
const OVL_SLACK_OFF = 0x7a0;
const OVL_SLACK_END = 0x800;
const OVL_NEW_DYN_RENDER_OFF = OVL_SLACK_OFF;
const OVL_CHEST_PARAMS_OFF = OVL_NEW_DYN_RENDER_OFF + (OVL_DYN_RENDER_COUNT + 1) * 8;
const CHEST_PARAMS_LEN = 0x2c;

// GE display list commands used by `st139.pac` `mesh[19]` group 1.
const GE_VADDR = 0x01;
const GE_IADDR = 0x02;
const GE_PRIM = 0x04;
const GE_RET = 0x0b;
const GE_BASE = 0x10;
const GE_VTYPE = 0x12;
const GE_OFFSET_ADDR = 0x13;
const GE_ORIGIN_ADDR = 0x14;
const GE_FFACE = 0x9b;
const GE_PRIM_TRIANGLES = 3;

// `lobby_task`'s door table and the stage overlays' door points.
const DOOR_ENTRY_SIZE = 20;
const DOOR_FLAGS = 2;
/** Door flag: the stage change keeps the loaded map pack. */
export const DOOR_KEEP_MAP_PACK = 0x08;
const DOOR_POINT_TYPE = 1;
const DOOR_POINT_ENTRY = 0x16;

export interface Stage139OvlInfo {
  loadBase: number;
}

/** The House Item Box in entry 0 (`mesh[19]` group 1); offsets are from entry 0's start. */
export interface ChestMeshInfo {
  pmoOffset: number;
  pmoLength: number;
  dlBase: number;
  meshHeaderOffset: number;
  dlStart: number;
  dlEnd: number;
  /** The last FFACE command of its display list (-1 if none), which its own triangles end under. */
  ffaceWord: number;
  vertexOffset: number;
  vertexCount: number;
  indexOffset: number;
  indexLength: number;
  rawTriangles: [number, number, number][];
  stride: number;
  positionOffset: number;
  vtype: number;
  /** Its material in entry 0's material table. */
  materialOffset: number;
  scale: [number, number, number];
  bounds: {
    min: [number, number, number];
    max: [number, number, number];
  };
}

/** Entry 2, the props' model, which the chest is added to; offsets are from entry 2's start. */
export interface ChestPropInfo {
  pmoOffset: number;
  pmoLength: number;
  dlBase: number;
  scale: [number, number, number];
  meshTable: number;
  groupTable: number;
  groupCount: number;
  materialMap: number;
  /** Material slots used in the map; the chest's two go in its padding. */
  slotCount: number;
  materialTable: number;
  materialCount: number;
  /** Bytes the chest adds: its table rows, then its panels (a multiple of 16). */
  growth: number;
}

export interface ChestHitsInfo {
  /** Byte offset and length of the `HITS` wall sub-file inside the pack. */
  hitsOffset: number;
  hitsLength: number;
  /** Bytes given up to the chest's mesh (entry 2's growth), so the pack keeps its size. */
  spare: number;
  /** Each grid cell's triangles (offsets from the triangles' start). */
  cells: number[][];
  /** The existing triangles, kept in order. */
  triangles: Buffer;
  /** Grid slots the chest's walls are added to. */
  targetSlots: number[];
}

export interface ChestPackInfo {
  chest: ChestMeshInfo;
  props: ChestPropInfo;
  hits: ChestHitsInfo;
}

/** Where type 5 draws the chest: turned about Y by `angle` (radians), scaled, then moved. */
export interface ChestPlacement {
  angle: number;
  position: [number, number, number];
  scale: [number, number, number];
}

/** The Village ↔ House door entries, which keep the shared map pack. */
export interface HouseDoors {
  /** Byte offsets in `lobby_task.ovl` of the two entries' flags (Village → House, House → Village). */
  flagOffsets: number[];
}

export interface VillageChestPlan {
  ovlIndex: number;
  /** `st139.pac` and `st066.pac`, which both get the same edits. */
  packs: { index: number; info: ChestPackInfo }[];
  ovl: Stage139OvlInfo;
  placement: ChestPlacement;
}

/** A stage overlay's door points' entry numbers (`StageInfo` at `+0x530`, as in `stage139.ovl`). */
function doorEntries(ovl: Buffer): number[] | string {
  if (ovl.length < OVL_INFO_PTS_COUNT + 1 || ovl.readUInt32LE(0) !== MWO3_MAGIC) {
    return "not a valid MWo3 overlay";
  }
  const loadBase = ovl.readUInt32LE(0x08);
  const ptsOff = ovl.readUInt32LE(OVL_INFO_PTS_PTR) - loadBase;
  const count = ovl[OVL_INFO_PTS_COUNT]!;
  if (ptsOff < 0 || ptsOff + count * OVL_PT_STRIDE > ovl.length) {
    return "StageInfo's interaction points are out of range";
  }
  const entries: number[] = [];
  for (let i = 0; i < count; i++) {
    const p = ptsOff + i * OVL_PT_STRIDE;
    if (ovl.readUInt16LE(p + 2) === DOOR_POINT_TYPE)
      entries.push(ovl.readUInt16LE(p + DOOR_POINT_ENTRY));
  }
  return entries;
}

/**
 * Finds `lobby_task`'s door table through its lookup function
 * (`entry * 20 + table`: `sll v0,a1,2; addu v0,v0,a1; sll v1,v0,2;
 * lui v0,hi; addiu v0,v0,lo; jr ra; addu v0,v0,v1`) and the Village → House
 * and House → Village entries (the stage overlays' door points), which must
 * carry the "same map pack" bit.
 */
export function findHouseDoors(
  lobbyTask: Buffer,
  stage139: Buffer,
  stage066: Buffer,
): HouseDoors | string {
  if (lobbyTask.length < 0x10 || lobbyTask.readUInt32LE(0) !== MWO3_MAGIC) {
    return "lobby_task is not a valid MWo3 overlay";
  }
  const loadBase = lobbyTask.readUInt32LE(0x08);
  const tables: number[] = [];
  for (let off = 0; off + 28 <= lobbyTask.length; off += 4) {
    const w = (k: number) => lobbyTask.readUInt32LE(off + k * 4);
    if (
      w(0) === 0x00051080 &&
      w(1) === 0x00451021 &&
      w(2) === 0x00021880 &&
      w(3) >>> 16 === 0x3c02 &&
      w(4) >>> 16 === 0x2442 &&
      w(5) === 0x03e00008 &&
      w(6) === 0x00431021
    ) {
      tables.push((((w(3) & 0xffff) << 16) + signed16(w(4) & 0xffff) - loadBase) >>> 0);
    }
  }
  if (tables.length !== 1) return "lobby_task's door table lookup doesn't match";
  const table = tables[0]!;

  const flagOffsets: number[] = [];
  for (const [name, ovl, to] of [
    ["stage139.ovl", stage139, HOUSE_STAGE],
    ["stage066.ovl", stage066, VILLAGE_STAGE],
  ] as const) {
    const entries = doorEntries(ovl);
    if (typeof entries === "string") return `${name}: ${entries}`;
    const matches = entries
      .map((entry) => table + entry * DOOR_ENTRY_SIZE)
      .filter(
        (at) => at + DOOR_ENTRY_SIZE <= lobbyTask.length && lobbyTask.readUInt16LE(at) === to,
      );
    if (matches.length !== 1) return `${name} has no single door to stage 0x${to.toString(16)}`;
    const flags = matches[0]! + DOOR_FLAGS;
    if (!(lobbyTask[flags]! & DOOR_KEEP_MAP_PACK)) {
      return `${name}'s door to stage 0x${to.toString(16)} doesn't keep the map pack`;
    }
    flagOffsets.push(flags);
  }
  return { flagOffsets };
}

/** Validates `overlay/stage139.ovl` has the expected Pokke Village layout and slack. */
export function inspectStage139Ovl(ovl: Buffer): Stage139OvlInfo | string {
  if (ovl.length < OVL_MIN_LEN || ovl.readUInt32LE(0) !== MWO3_MAGIC) {
    return "stage139.ovl is not a valid MWo3 overlay";
  }
  const loadBase = ovl.readUInt32LE(0x08);
  const vaddr = (off: number) => (loadBase + off) >>> 0;

  if (
    ovl.readUInt32LE(OVL_INFO_PTS_PTR) !== vaddr(OVL_PTS_OFF) ||
    ovl[OVL_INFO_PTS_COUNT] !== OVL_PTS_COUNT ||
    ovl.readUInt32LE(OVL_INFO_EMIT_PTR) !== vaddr(OVL_EMIT_OFF)
  ) {
    return "stage139.ovl StageInfo doesn't match Pokke Village";
  }
  if (
    ovl.readUInt16LE(OVL_RINFO_RENDER_COUNT) !== OVL_RENDER_COUNT ||
    ovl.readUInt16LE(OVL_RINFO_DYN_COUNT) !== OVL_DYN_RENDER_COUNT ||
    ovl.readUInt32LE(OVL_RINFO_RENDER_PTR) !== vaddr(OVL_RENDER_OFF) ||
    ovl.readUInt32LE(OVL_RINFO_DYN_PTR) !== vaddr(OVL_DYN_RENDER_OFF)
  ) {
    return "stage139.ovl RenderInfo doesn't match Pokke Village";
  }
  for (let i = 0; i < OVL_DYN_RENDER_COUNT; i++) {
    const ptr = ovl.readUInt32LE(OVL_DYN_RENDER_OFF + i * 8 + 4);
    if (ptr < vaddr(OVL_DYN_XFORM_OFF) || ptr >= vaddr(OVL_DYN_XFORM_OFF + OVL_DYN_XFORM_LEN)) {
      return "stage139.ovl dynamic render pointers don't match";
    }
  }
  for (let off = OVL_SLACK_OFF; off < OVL_SLACK_END; off++) {
    if (ovl[off] !== 0) return "stage139.ovl slack before constructor is not empty";
  }
  return { loadBase };
}

/**
 * Adds the 7th interaction point (the Item Box) and a 6th dynamic draw entry
 * (the chest), moving the emitters, the dynamic parameters and the dynamic
 * draw list to make room.
 */
export function applyStage139Ovl(
  ovl: Buffer,
  info: Stage139OvlInfo,
  placement: ChestPlacement,
): void {
  const vaddr = (off: number) => (info.loadBase + off) >>> 0;

  const emitters = Buffer.from(ovl.subarray(OVL_EMIT_OFF, OVL_EMIT_OFF + OVL_EMIT_LEN));
  const dynXform = Buffer.from(
    ovl.subarray(OVL_DYN_XFORM_OFF, OVL_DYN_XFORM_OFF + OVL_DYN_XFORM_LEN),
  );
  const dynRender = Buffer.from(
    ovl.subarray(OVL_DYN_RENDER_OFF, OVL_DYN_RENDER_OFF + OVL_DYN_RENDER_LEN),
  );

  // 1. Append the 7th interaction point (full Item Box, type 6) and bump the count.
  const ptOff = OVL_PTS_OFF + OVL_PTS_COUNT * OVL_PT_STRIDE;
  ovl.fill(0, ptOff, OVL_NEW_DYN_XFORM_OFF);
  ovl.writeUInt16LE(CHEST_INTERACT_TYPE, ptOff + 2);
  ovl.writeFloatLE(CHEST_INTERACT_POS[0], ptOff + 4);
  ovl.writeFloatLE(CHEST_INTERACT_POS[1], ptOff + 8);
  ovl.writeFloatLE(CHEST_INTERACT_POS[2], ptOff + 12);
  ovl.writeFloatLE(CHEST_INTERACT_RADIUS, ptOff + 16);
  ovl.writeUInt16LE(CHEST_INTERACT_ANGLE, ptOff + 20);
  ovl[OVL_INFO_PTS_COUNT] = OVL_PTS_COUNT + 1;

  // 2. The dynamic parameters right after it (0x4c0..0x530).
  dynXform.copy(ovl, OVL_NEW_DYN_XFORM_OFF);

  // 3. The emitters where the parameters and the dynamic list were (0x5f0..0x670).
  ovl.fill(0, OVL_DYN_XFORM_OFF, OVL_RINFO_RENDER_COUNT);
  emitters.copy(ovl, OVL_NEW_EMIT_OFF);
  ovl.writeUInt32LE(vaddr(OVL_NEW_EMIT_OFF), OVL_INFO_EMIT_PTR);

  // 4. The dynamic list in the slack, retargeted, with the chest's entry last.
  const xformDelta = OVL_NEW_DYN_XFORM_OFF - OVL_DYN_XFORM_OFF;
  for (let i = 0; i < OVL_DYN_RENDER_COUNT; i++) {
    const prev = dynRender.readUInt32LE(i * 8 + 4);
    dynRender.writeUInt32LE((prev + xformDelta) >>> 0, i * 8 + 4);
  }
  dynRender.copy(ovl, OVL_NEW_DYN_RENDER_OFF);
  const entry = OVL_NEW_DYN_RENDER_OFF + OVL_DYN_RENDER_LEN;
  ovl.writeUInt32LE(CHEST_DRAW_ENTRY, entry);
  ovl.writeUInt32LE(vaddr(OVL_CHEST_PARAMS_OFF), entry + 4);
  ovl.writeUInt16LE(OVL_DYN_RENDER_COUNT + 1, OVL_RINFO_DYN_COUNT);
  ovl.writeUInt32LE(vaddr(OVL_NEW_DYN_RENDER_OFF), OVL_RINFO_DYN_PTR);

  // 5. Type 5's parameters: axis flags, angle, position at +0x10, scale at +0x20.
  const p = OVL_CHEST_PARAMS_OFF;
  ovl.fill(0, p, p + CHEST_PARAMS_LEN);
  ovl.writeUInt16LE(DRAW_TURN_Y, p);
  ovl.writeFloatLE(placement.angle, p + 4);
  placement.position.forEach((v, k) => ovl.writeFloatLE(v, p + 0x10 + k * 4));
  placement.scale.forEach((v, k) => ovl.writeFloatLE(v, p + 0x20 + k * 4));
}

function inspectChestMesh(pacBuf: Buffer, name: string): ChestMeshInfo | string {
  if (pacBuf.length < 12) return `${name} is truncated`;
  const count = pacBuf.readUInt32LE(0);
  if (count < 1) return `${name} has no entries`;
  const pmoOffset = pacBuf.readUInt32LE(4);
  const pmoLength = pacBuf.readUInt32LE(8);
  if (pmoOffset + pmoLength > pacBuf.length) return `${name} entry 0 out of range`;

  const pmo = pacBuf.subarray(pmoOffset, pmoOffset + pmoLength);
  if (!isPmo(pmo)) return `${name} entry 0 is not a PMO 1.0 file`;

  const scale: [number, number, number] = [
    pmo.readFloatLE(0x10),
    pmo.readFloatLE(0x14),
    pmo.readFloatLE(0x18),
  ];
  const meshCount = pmo.readUInt16LE(0x1c);
  const meshTable = pmo.readUInt32LE(0x20);
  const vgTable = pmo.readUInt32LE(0x24);
  const dlBase = pmo.readUInt32LE(0x34);
  if (meshCount <= CHEST_MESH_INDEX) return `${name} PMO has fewer than 20 meshes`;

  const meshHeaderOffset = meshTable + CHEST_MESH_INDEX * 0x18;
  const unk10 = pmo.readUInt16LE(meshHeaderOffset + 0x10);
  const matBase = pmo.readUInt16LE(meshHeaderOffset + 0x12);
  const groupCount = pmo.readUInt16LE(meshHeaderOffset + 0x14);
  const firstGroup = pmo.readUInt16LE(meshHeaderOffset + 0x16);
  if (unk10 !== 3 || groupCount !== 3 || matBase !== firstGroup) {
    return `${name} mesh 19 header doesn't match`;
  }

  const groupHeaderOffset = vgTable + (firstGroup + CHEST_GROUP_OFFSET) * 0x10;
  if (pmo[groupHeaderOffset] !== CHEST_GROUP_OFFSET) {
    return `${name} mesh 19 group 1 material slot doesn't match`;
  }
  const dlStart = dlBase + pmo.readUInt32LE(groupHeaderOffset + 4);
  if (dlStart >= pmo.length) return `${name} mesh 19 group 1 display list out of range`;

  // Walk the GE display list to find the vertex buffer, index buffer, vertex format and triangles.
  let origin = dlStart;
  let base = 0;
  let vaddr = -1;
  let iaddrStart = -1;
  let iaddr = -1;
  let vtype = -1;
  let clockwise = false;
  let ffaceWord = -1;
  let maxIndex = -1;
  let dlEnd = -1;
  const rawTriangles: [number, number, number][] = [];
  for (let off = dlStart; off + 4 <= pmo.length; off += 4) {
    const word = pmo.readUInt32LE(off);
    const op = word >>> 24;
    const arg = word & 0xffffff;
    if (op === GE_ORIGIN_ADDR) origin = off;
    else if (op === GE_BASE) base = (arg & 0xff0000) << 8;
    else if (op === GE_VADDR) vaddr = origin + ((base | arg) >>> 0);
    else if (op === GE_IADDR) {
      iaddr = origin + ((base | arg) >>> 0);
      if (iaddrStart < 0) iaddrStart = iaddr;
    } else if (op === GE_VTYPE) vtype = arg;
    else if (op === GE_FFACE) {
      clockwise = (arg & 1) === 1;
      ffaceWord = word;
    } else if (op === GE_PRIM) {
      if (iaddr < 0) return `${name} chest PRIM without IADDR`;
      const primType = (arg >> 16) & 7;
      const n = arg & 0xffff;
      if (iaddr + n > pmo.length) return `${name} chest index buffer out of range`;
      const ids: number[] = [];
      for (let i = 0; i < n; i++) {
        const idx = pmo[iaddr + i]!;
        if (idx > maxIndex) maxIndex = idx;
        ids.push(idx);
      }
      iaddr += n;
      const pushTri = (a: number, b: number, c: number) => {
        if (a === b || b === c || a === c) return;
        rawTriangles.push(clockwise ? [a, c, b] : [a, b, c]);
      };
      if (primType === 3) {
        for (let i = 0; i + 2 < ids.length; i += 3) pushTri(ids[i]!, ids[i + 1]!, ids[i + 2]!);
      } else if (primType === 4) {
        for (let i = 0; i + 2 < ids.length; i++) {
          if (i % 2 === 0) pushTri(ids[i]!, ids[i + 1]!, ids[i + 2]!);
          else pushTri(ids[i + 1]!, ids[i]!, ids[i + 2]!);
        }
      } else if (primType === 5) {
        for (let i = 1; i + 1 < ids.length; i++) pushTri(ids[0]!, ids[i]!, ids[i + 1]!);
      }
    } else if (op === GE_OFFSET_ADDR) {
      // Expected state command.
    } else if (op === GE_RET) {
      dlEnd = off + 4;
      break;
    } else {
      return `${name} chest display list has unexpected GE op 0x${op.toString(16)}`;
    }
  }
  if (dlEnd < 0 || vaddr < 0 || iaddrStart < 0 || vtype < 0 || maxIndex < 0) {
    return `${name} chest display list is incomplete`;
  }

  const fmt = decodeVertexType(vtype);
  if (fmt.positionSize !== 2 || fmt.normalSize !== 0 || fmt.indexSize !== 1) {
    return `${name} chest vertex format doesn't match`;
  }
  const vertexCount = maxIndex + 1;
  if (vaddr + vertexCount * fmt.stride > pmo.length) {
    return `${name} chest vertex buffer out of range`;
  }

  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const p = vaddr + i * fmt.stride + fmt.positionOffset;
    const x = (pmo.readInt16LE(p) / 0x7fff) * scale[0];
    const y = (pmo.readInt16LE(p + 2) / 0x7fff) * scale[1];
    const z = (pmo.readInt16LE(p + 4) / 0x7fff) * scale[2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (
    minX < 1880 ||
    minX > 1940 ||
    maxX < 2100 ||
    maxX > 2150 ||
    minY < -5 ||
    minY > 10 ||
    minZ < 1240 ||
    minZ > 1290 ||
    maxZ < 1455 ||
    maxZ > 1505
  ) {
    return `${name} mesh 19 group 1 bounds don't match the House Item Box`;
  }

  const materialMap = pmo.readUInt32LE(0x28);
  const materialTable = pmo.readUInt32LE(0x30);
  const material = pmo[materialMap + matBase + CHEST_GROUP_OFFSET]!;
  if (material >= pmo.readUInt16LE(0x1e)) return `${name} mesh 19 group 1 material is out of range`;

  return {
    pmoOffset,
    pmoLength,
    dlBase,
    meshHeaderOffset,
    dlStart,
    dlEnd,
    ffaceWord,
    vertexOffset: vaddr,
    vertexCount,
    indexOffset: iaddrStart,
    indexLength: iaddr - iaddrStart,
    rawTriangles,
    stride: fmt.stride,
    positionOffset: fmt.positionOffset,
    vtype,
    materialOffset: materialTable + material * MATERIAL_STRIDE,
    scale,
    bounds: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    },
  };
}
function quantizeS16(worldCoord: number, scale: number): number {
  const q = Math.round((worldCoord / scale) * 0x7fff);
  return Math.max(-32768, Math.min(32767, q));
}

/**
 * Builds mirrored back (`-w`) and left (`-u`) wood panels plus a back lid
 * closure from the chest's own body component, because Capcom left the two
 * wall-facing sides unmodeled inside the Hunter's House.
 */
function buildClosingFaces(
  pmo: Buffer,
  info: ChestMeshInfo,
): {
  extraVerts: { templateIdx: number; worldPos: [number, number, number] }[];
  extraTris: [number, number, number][];
} {
  const worldPos = (i: number): [number, number, number] => {
    const p = info.vertexOffset + i * info.stride + info.positionOffset;
    return [
      (pmo.readInt16LE(p) / 0x7fff) * info.scale[0],
      (pmo.readInt16LE(p + 2) / 0x7fff) * info.scale[1],
      (pmo.readInt16LE(p + 4) / 0x7fff) * info.scale[2],
    ];
  };
  const coords = Array.from({ length: info.vertexCount }, (_, i) => worldPos(i));

  // Union-find by rounded vertex position to isolate the chest body (excluding clasps/lock/crest).
  const parent = Array.from({ length: info.vertexCount }, (_, i) => i);
  const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a]!)));
  const unite = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  const byPos = new Map<string, number>();
  for (let i = 0; i < coords.length; i++) {
    const [x, y, z] = coords[i]!;
    const key = `${Math.round(x)},${Math.round(y)},${Math.round(z)}`;
    const prev = byPos.get(key);
    if (prev !== undefined) unite(i, prev);
    else byPos.set(key, i);
  }
  for (const [a, b, c] of info.rawTriangles) {
    unite(a, b);
    unite(b, c);
  }
  const counts = new Map<number, number>();
  for (let i = 0; i < coords.length; i++) {
    const r = find(i);
    counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  let bodyRoot = 0;
  let bodySize = -1;
  for (const [r, cnt] of counts) {
    if (cnt > bodySize) {
      bodySize = cnt;
      bodyRoot = r;
    }
  }

  // Local axes of the House chest: u = SE (+√½, +√½), y = up, w = NE (+√½, -√½) (front).
  const s2 = Math.SQRT1_2;
  const rawUW = (i: number): [number, number, number] => {
    const [x, y, z] = coords[i]!;
    return [x * s2 + z * s2, y, x * s2 - z * s2];
  };
  let minU = Infinity,
    maxU = -Infinity,
    minW = Infinity,
    maxW = -Infinity;
  for (let i = 0; i < coords.length; i++) {
    if (find(i) !== bodyRoot) continue;
    const [u, , w] = rawUW(i);
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (w < minW) minW = w;
    if (w > maxW) maxW = w;
  }
  const uMid = (minU + maxU) / 2;
  const wMid = (minW + maxW) / 2;
  const toLocal = (i: number): [number, number, number] => {
    const [u, y, w] = rawUW(i);
    return [u - uMid, y, w - wMid];
  };
  const fromLocal = (u: number, y: number, w: number): [number, number, number] => {
    const uu = u + uMid;
    const ww = w + wMid;
    return [(uu + ww) * s2, y, (uu - ww) * s2];
  };

  const extraVerts: { templateIdx: number; worldPos: [number, number, number] }[] = [];
  const extraTris: [number, number, number][] = [];
  const mirrorBackCache = new Map<number, number>();
  const mirrorSideCache = new Map<number, number>();
  const addVert = (templateIdx: number, pos: [number, number, number]): number => {
    const idx = info.vertexCount + extraVerts.length;
    extraVerts.push({ templateIdx, worldPos: pos });
    return idx;
  };
  const mirrorBack = (i: number): number => {
    const cached = mirrorBackCache.get(i);
    if (cached !== undefined) return cached;
    const [u, y, w] = toLocal(i);
    const idx = addVert(i, fromLocal(u, y, -w));
    mirrorBackCache.set(i, idx);
    return idx;
  };
  const mirrorSide = (i: number): number => {
    const cached = mirrorSideCache.get(i);
    if (cached !== undefined) return cached;
    const [u, y, w] = toLocal(i);
    const idx = addVert(i, fromLocal(-u, y, w));
    mirrorSideCache.set(i, idx);
    return idx;
  };

  const frontWallVerts: number[] = [];
  for (const [a, b, c] of info.rawTriangles) {
    if (find(a) !== bodyRoot) continue;
    const A = toLocal(a);
    const B = toLocal(b);
    const C = toLocal(c);
    // (u, y, w) is left-handed (det = -1), so negate the cross product for true outward normal.
    const nx = -((B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]));
    const ny = -((B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]));
    const nz = -((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]));
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-4) continue;
    const nu = nx / len;
    const nw = nz / len;
    const uAvg = (A[0] + B[0] + C[0]) / 3;
    const wAvg = (A[2] + B[2] + C[2]) / 3;
    const yMax = Math.max(A[1], B[1], C[1]);

    // Exterior front body wall + plinth -> mirror across w = 0 to close the back (-w).
    if (nw > 0.8 && wAvg > 30 && yMax <= 85) {
      if (yMax > 50) frontWallVerts.push(a, b, c);
      extraTris.push([mirrorBack(a), mirrorBack(c), mirrorBack(b)]);
    }
    // Exterior right (+u) body wall + plinth -> mirror across u = 0 to close the left (-u) side.
    if (nu > 0.8 && uAvg > 70 && yMax <= 85) {
      extraTris.push([mirrorSide(a), mirrorSide(c), mirrorSide(b)]);
    }
  }

  // Seal the back of the slightly propped lid (y = 81..108, w = -51..-48) using wood UVs from the front wall.
  if (frontWallVerts.length > 0) {
    const by = info.bounds.min[1];
    const nearest = (tu: number, ty: number) => {
      let best = frontWallVerts[0]!;
      let bestD = Infinity;
      for (const idx of frontWallVerts) {
        const [u, y] = toLocal(idx);
        const d = Math.hypot(u - tu, y - (by + ty));
        if (d < bestD) {
          bestD = d;
          best = idx;
        }
      }
      return best;
    };
    const bl = addVert(nearest(-90, 18), fromLocal(-90, by + 80, -51));
    const br = addVert(nearest(90, 18), fromLocal(90, by + 80, -51));
    const tl = addVert(nearest(-90, 81), fromLocal(-77, by + 107, -48));
    const tr = addVert(nearest(90, 81), fromLocal(77, by + 107, -48));
    // Winding verified so true outward normal faces back (-w).
    extraTris.push([bl, tr, tl], [bl, br, tr]);
  }

  return { extraVerts, extraTris };
}

/**
 * Validates entry 2: Pokke's 20 props, with its tables one after the other
 * (meshes, groups, material map, materials, display lists), so that each can
 * take the chest's rows at its end.
 */
export function inspectChestProps(
  pacBuf: Buffer,
  name: string,
  chest: ChestMeshInfo,
): ChestPropInfo | string {
  if (pacBuf.length < 28 || pacBuf.readUInt32LE(0) < 3) return `${name} has no entry 2`;
  const pmoOffset = pacBuf.readUInt32LE(20);
  const pmoLength = pacBuf.readUInt32LE(24);
  if (pmoOffset + pmoLength > pacBuf.length) return `${name} entry 2 out of range`;
  const pmo = pacBuf.subarray(pmoOffset, pmoOffset + pmoLength);
  if (!isPmo(pmo)) return `${name} entry 2 is not a PMO 1.0 file`;

  const scale: [number, number, number] = [
    pmo.readFloatLE(0x10),
    pmo.readFloatLE(0x14),
    pmo.readFloatLE(0x18),
  ];
  const meshCount = pmo.readUInt16LE(0x1c);
  const materialCount = pmo.readUInt16LE(0x1e);
  const meshTable = pmo.readUInt32LE(0x20);
  const groupTable = pmo.readUInt32LE(0x24);
  const materialMap = pmo.readUInt32LE(0x28);
  const materialTable = pmo.readUInt32LE(0x30);
  const dlBase = pmo.readUInt32LE(0x34);
  if (meshCount !== PROP_MESH_COUNT)
    return `${name} entry 2 doesn't have Pokke's ${PROP_MESH_COUNT} props`;
  if (
    groupTable !== meshTable + meshCount * MESH_STRIDE ||
    materialMap <= groupTable ||
    materialMap >= materialTable ||
    pmo.readUInt32LE(0x2c) !== materialTable ||
    dlBase !== materialTable + materialCount * MATERIAL_STRIDE ||
    dlBase >= pmo.length
  ) {
    return `${name} entry 2's tables don't follow one another`;
  }

  let groupCount = 0;
  let slotCount = 0;
  for (let m = 0; m < meshCount; m++) {
    const h = meshTable + m * MESH_STRIDE;
    slotCount = Math.max(slotCount, pmo.readUInt16LE(h + 0x12) + pmo.readUInt16LE(h + 0x10));
    groupCount = Math.max(groupCount, pmo.readUInt16LE(h + 0x16) + pmo.readUInt16LE(h + 0x14));
  }
  if (groupTable + groupCount * GROUP_STRIDE !== materialMap) {
    return `${name} entry 2's groups don't fill their table`;
  }
  if (materialMap + slotCount + 2 > materialTable) {
    return `${name} entry 2's material map has no room for the chest's`;
  }

  // The VRAM copies: entry 2's starts where entry 0's ends, unpadded only if that is 16-byte aligned.
  const chestBytes = chest.pmoLength - chest.dlBase;
  if (chestBytes % 16 !== 0) return `${name} entry 0's display lists don't end on 16 bytes`;
  if ((pmoLength - dlBase) % 16 !== 0 || pmoLength % 16 !== 0) {
    return `${name} entry 2's display lists don't end on 16 bytes`;
  }
  const chestPmo = pacBuf.subarray(chest.pmoOffset, chest.pmoOffset + chest.pmoLength);
  const panelBytes = chestPanels(chest, chestPmo).bytes.length;
  if (chestBytes + pmoLength - dlBase + panelBytes > STAGE_MODEL_VRAM) {
    return `${name}'s models leave no VRAM for the chest's panels`;
  }

  return {
    pmoOffset,
    pmoLength,
    dlBase,
    scale,
    meshTable,
    groupTable,
    groupCount,
    materialMap,
    slotCount,
    materialTable,
    materialCount,
    growth: CHEST_TABLE_BYTES + panelBytes,
  };
}

/** The panels as they go into entry 2: display list, vertices, indices, padded to 16 bytes. */
function chestPanels(
  chest: ChestMeshInfo,
  chestPmo: Buffer,
): { bytes: Buffer; vRel: number; iRel: number } {
  const closing = buildClosingFaces(chestPmo, chest);
  const vertices = Buffer.alloc(closing.extraVerts.length * chest.stride);
  closing.extraVerts.forEach((ev, i) => {
    const src = chest.vertexOffset + ev.templateIdx * chest.stride;
    chestPmo.copy(vertices, i * chest.stride, src, src + chest.stride);
    const p = i * chest.stride + chest.positionOffset;
    for (let k = 0; k < 3; k++)
      vertices.writeInt16LE(quantizeS16(ev.worldPos[k]!, chest.scale[k]!), p + k * 2);
  });
  const indices = Buffer.from(closing.extraTris.flat().map((v) => v - chest.vertexCount));
  // The list's length doesn't depend on the offsets in it.
  const list = (vRel: number, iRel: number) => [
    GE_ORIGIN_ADDR << 24,
    GE_BASE << 24,
    ((GE_VADDR << 24) | vRel) >>> 0,
    ((GE_IADDR << 24) | iRel) >>> 0,
    ((GE_VTYPE << 24) | chest.vtype) >>> 0,
    chest.ffaceWord >= 0 ? chest.ffaceWord : GE_FFACE << 24,
    ((GE_PRIM << 24) | (GE_PRIM_TRIANGLES << 16) | indices.length) >>> 0,
    GE_OFFSET_ADDR << 24,
    GE_RET << 24,
  ];
  const vRel = (list(0, 0).length * 4 + 15) & ~15;
  const iRel = vRel + vertices.length;
  const bytes = Buffer.alloc((iRel + indices.length + 15) & ~15);
  list(vRel, iRel).forEach((w, i) => bytes.writeUInt32LE(w, i * 4));
  vertices.copy(bytes, vRel);
  indices.copy(bytes, iRel);
  return { bytes, vRel, iRel };
}

/**
 * Entry 2 with the village chest as mesh 20: group 0 draws the House chest's
 * display list in entry 0 (through the VRAM copies), group 1 the new back and
 * side panels at the end, both with a copy of the chest's material. The 20
 * props keep their numbers, groups, materials and display lists.
 */
export function buildChestProps(
  pacBuf: Buffer,
  chest: ChestMeshInfo,
  props: ChestPropInfo,
): Buffer {
  const chestPmo = pacBuf.subarray(chest.pmoOffset, chest.pmoOffset + chest.pmoLength);
  const old = pacBuf.subarray(props.pmoOffset, props.pmoOffset + props.pmoLength);

  // The chest mesh's UV scale, flags and blend, then two material slots and two groups of its own.
  const mesh = Buffer.alloc(0x20);
  chestPmo.copy(mesh, 0, chest.meshHeaderOffset, chest.meshHeaderOffset + 0x10);
  mesh.writeUInt16LE(2, 0x10);
  mesh.writeUInt16LE(props.slotCount, 0x12);
  mesh.writeUInt16LE(2, 0x14);
  mesh.writeUInt16LE(props.groupCount, 0x16);

  // Group 0: the House chest, from entry 2's VRAM copy back into entry 0's. Group 1: the panels.
  const { bytes: panelBytes, vRel, iRel } = chestPanels(chest, chestPmo);
  const back = (off: number) => (off - chest.pmoLength) >>> 0;
  const panels = props.pmoLength - props.dlBase;
  const groups = Buffer.alloc(2 * GROUP_STRIDE);
  [
    [0, back(chest.dlStart), back(chest.vertexOffset), back(chest.indexOffset)],
    [1, panels, panels + vRel, panels + iRel],
  ]
    .flat()
    .forEach((w, i) => groups.writeUInt32LE(w, i * 4));

  const map = Buffer.from(old.subarray(props.materialMap, props.materialTable));
  map.fill(props.materialCount, props.slotCount, props.slotCount + 2);

  const pmo = Buffer.concat([
    old.subarray(0, props.groupTable),
    mesh,
    old.subarray(props.groupTable, props.materialMap),
    groups,
    map,
    old.subarray(props.materialTable, props.dlBase),
    chestPmo.subarray(chest.materialOffset, chest.materialOffset + MATERIAL_STRIDE),
    old.subarray(props.dlBase),
    panelBytes,
  ]);
  const mapAt = props.materialMap + mesh.length + groups.length;
  const materialsAt = mapAt + map.length;
  pmo.writeUInt32LE(pmo.length, 0x08);
  pmo.writeUInt16LE(PROP_MESH_COUNT + 1, 0x1c);
  pmo.writeUInt16LE(props.materialCount + 1, 0x1e);
  pmo.writeUInt32LE(props.groupTable + mesh.length, 0x24);
  pmo.writeUInt32LE(mapAt, 0x28);
  pmo.writeUInt32LE(materialsAt, 0x2c);
  pmo.writeUInt32LE(materialsAt, 0x30);
  pmo.writeUInt32LE(props.dlBase + CHEST_TABLE_BYTES, 0x34);
  return pmo;
}

/** Where type 5 draws the chest so it stands at `CHEST_MODEL_POS`, its front turned to face west. */
export function chestPlacement(chest: ChestMeshInfo, props: ChestPropInfo): ChestPlacement {
  const cx = (chest.bounds.min[0] + chest.bounds.max[0]) / 2;
  const by = chest.bounds.min[1];
  const cz = (chest.bounds.min[2] + chest.bounds.max[2]) / 2;
  const cos = Math.cos(CHEST_MODEL_YAW);
  const sin = Math.sin(CHEST_MODEL_YAW);
  return {
    angle: CHEST_MODEL_YAW,
    position: [
      CHEST_MODEL_POS[0] - (cx * cos + cz * sin),
      CHEST_MODEL_POS[1] - by,
      CHEST_MODEL_POS[2] - (-cx * sin + cz * cos),
    ],
    scale: [0, 1, 2].map((k) => chest.scale[k]! / props.scale[k]!) as [number, number, number],
  };
}

/** The pack's `HITS` wall sub-file (entry 5's first), or why not. */
function findHitsWalls(pacBuf: Buffer, name: string): { offset: number; length: number } | string {
  if (pacBuf.readUInt32LE(0) !== 6) return `${name} doesn't have 6 entries`;
  const colOff = pacBuf.readUInt32LE(4 + 5 * 8);
  const colLen = pacBuf.readUInt32LE(8 + 5 * 8);
  if (colOff + colLen > pacBuf.length || colLen < 12) return `${name} entry 5 out of range`;
  const col = pacBuf.subarray(colOff, colOff + colLen);
  if (col.readUInt32LE(0) < 1) return `${name} entry 5 is empty`;
  const subOff = col.readUInt32LE(4);
  const subLen = col.readUInt32LE(8);
  if (subOff + subLen > col.length) return `${name} entry 5's walls are out of range`;
  // The chest's mesh moves everything from entry 2's end up to the walls, which must lie in order.
  for (let i = 2; i < 5; i++) {
    const end = pacBuf.readUInt32LE(4 + i * 8) + pacBuf.readUInt32LE(8 + i * 8);
    if (end > pacBuf.readUInt32LE(4 + (i + 1) * 8)) return `${name}'s entries aren't in order`;
  }
  for (let i = 1; i < col.readUInt32LE(0); i++) {
    if (col.readUInt32LE(4 + i * 8) < subOff + subLen) {
      return `${name} entry 5's walls aren't its first file`;
    }
  }
  return { offset: colOff + subOff, length: subLen };
}

/**
 * Reads the `HITS` walls' grid (header: `+0x08`/`+0x0C` cell size, `+0x10`/
 * `+0x14` cells across and deep, `+0x20` the grid's offset - 8, `+0x24` the
 * triangles' offset - 8; each grid slot holds its list's offset - 8, a list
 * of triangle offsets ending in `0xffffffff`), and checks the chest's 6
 * walls fit, in `spare` bytes less, once every empty cell shares one end mark.
 */
export function inspectChestHits(
  hitsBuf: Buffer,
  hitsOffset: number,
  name = "the pack",
  spare = 0,
): ChestHitsInfo | string {
  if (hitsBuf.length < 0x30 || hitsBuf.readUInt32LE(0) !== HITS_MAGIC) {
    return `${name} entry 5 sub-entry 0 is not a HITS file`;
  }
  const cw = hitsBuf.readUInt32LE(0x08);
  const ch = hitsBuf.readUInt32LE(0x0c);
  const nx = hitsBuf.readUInt32LE(0x10);
  const nz = hitsBuf.readUInt32LE(0x14);
  const gridBase = hitsBuf.readUInt32LE(0x20) + 8;
  const triStart = hitsBuf.readUInt32LE(0x24) + 8;
  const listsStart = gridBase + nx * nz * 4;
  if (
    cw === 0 ||
    ch === 0 ||
    listsStart > triStart ||
    triStart > hitsBuf.length ||
    (hitsBuf.length - triStart) % HITS_TRI_STRIDE !== 0
  ) {
    return `${name} HITS header is out of range`;
  }
  const triCount = (hitsBuf.length - triStart) / HITS_TRI_STRIDE;

  const cells: number[][] = [];
  for (let slot = 0; slot < nx * nz; slot++) {
    const at = hitsBuf.readUInt32LE(gridBase + slot * 4) + 8;
    const tris: number[] = [];
    for (let p = at; ; p += 4) {
      if (p < listsStart || p + 4 > triStart) return `${name} HITS cell list is malformed`;
      const v = hitsBuf.readUInt32LE(p);
      if (v === HITS_END) break;
      if (v % HITS_TRI_STRIDE !== 0 || v / HITS_TRI_STRIDE >= triCount) {
        return `${name} HITS cell list names no triangle`;
      }
      tris.push(v);
    }
    cells.push(tris);
  }

  const gx0 = Math.floor(CHEST_COLLISION_BOUNDS.minX / cw);
  const gx1 = Math.floor(CHEST_COLLISION_BOUNDS.maxX / cw);
  const gz0 = Math.floor(CHEST_COLLISION_BOUNDS.minZ / ch);
  const gz1 = Math.floor(CHEST_COLLISION_BOUNDS.maxZ / ch);
  const targetSlots: number[] = [];
  for (let gx = gx0; gx <= gx1; gx++) {
    for (let gz = gz0; gz <= gz1; gz++) {
      if (gx < 0 || gx >= nx || gz < 0 || gz >= nz) return `${name} HITS chest cell out of bounds`;
      targetSlots.push(gx * nz + gz);
    }
  }

  const info: ChestHitsInfo = {
    hitsOffset,
    hitsLength: hitsBuf.length,
    spare,
    cells,
    triangles: Buffer.from(hitsBuf.subarray(triStart)),
    targetSlots,
  };
  if (hitsListsEnd(info, listsStart) > newTriStart(info)) {
    return `${name} HITS has no room for the chest`;
  }
  return info;
}

const CHEST_WALL_COUNT = 6;

function newTriStart(hits: ChestHitsInfo): number {
  return hits.hitsLength - hits.spare - hits.triangles.length - CHEST_WALL_COUNT * HITS_TRI_STRIDE;
}

/** Where the compacted lists end: one shared end mark, then each non-empty cell's list. */
function hitsListsEnd(hits: ChestHitsInfo, listsStart: number): number {
  let end = listsStart + 4;
  hits.cells.forEach((tris, slot) => {
    const n = tris.length + (hits.targetSlots.includes(slot) ? CHEST_WALL_COUNT : 0);
    if (n > 0) end += (n + 1) * 4;
  });
  return end;
}

function writeHitsWallTri(
  hitsBuf: Buffer,
  at: number,
  v0: [number, number, number],
  v1: [number, number, number],
  v2: [number, number, number],
): void {
  const ux = v1[0] - v0[0],
    uy = v1[1] - v0[1],
    uz = v1[2] - v0[2];
  const vx = v2[0] - v0[0],
    vy = v2[1] - v0[1],
    vz = v2[2] - v0[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  const nnx = nx / len,
    nny = ny / len,
    nnz = nz / len;
  const d = -(nnx * v0[0] + nny * v0[1] + nnz * v0[2]);

  hitsBuf.writeUInt32LE(0, at); // wall flags
  hitsBuf.writeFloatLE(v0[0], at + 4);
  hitsBuf.writeFloatLE(v0[1], at + 8);
  hitsBuf.writeFloatLE(v0[2], at + 12);
  hitsBuf.writeFloatLE(v1[0], at + 16);
  hitsBuf.writeFloatLE(v1[1], at + 20);
  hitsBuf.writeFloatLE(v1[2], at + 24);
  hitsBuf.writeFloatLE(v2[0], at + 28);
  hitsBuf.writeFloatLE(v2[1], at + 32);
  hitsBuf.writeFloatLE(v2[2], at + 36);
  hitsBuf.writeFloatLE(nnx, at + 40);
  hitsBuf.writeFloatLE(nny, at + 44);
  hitsBuf.writeFloatLE(nnz, at + 48);
  hitsBuf.writeFloatLE(d, at + 52);
}

/**
 * The `HITS` walls, `spare` bytes shorter, with the chest's 3-sided box
 * (front, north and south; its back is the village wall): the grid and its
 * order stay, every empty cell shares one end mark, the triangles move up to
 * make room for 6 more after them, and the chest's cells list those 6 too.
 */
export function buildChestHits(pacBuf: Buffer, hits: ChestHitsInfo): Buffer {
  const hitsBuf = Buffer.from(
    pacBuf.subarray(hits.hitsOffset, hits.hitsOffset + hits.hitsLength - hits.spare),
  );
  hitsBuf.writeUInt32LE(hitsBuf.length, 0x04);
  const nx = hitsBuf.readUInt32LE(0x10);
  const nz = hitsBuf.readUInt32LE(0x14);
  const gridBase = hitsBuf.readUInt32LE(0x20) + 8;
  const listsStart = gridBase + nx * nz * 4;
  const triStart = newTriStart(hits);
  const walls = Array.from(
    { length: CHEST_WALL_COUNT },
    (_, i) => hits.triangles.length + i * HITS_TRI_STRIDE,
  );

  hitsBuf.fill(0, listsStart);
  hitsBuf.writeUInt32LE(HITS_END, listsStart);
  let p = listsStart + 4;
  hits.cells.forEach((tris, slot) => {
    const list = hits.targetSlots.includes(slot) ? [...tris, ...walls] : tris;
    if (list.length === 0) {
      hitsBuf.writeUInt32LE(listsStart - 8, gridBase + slot * 4);
      return;
    }
    hitsBuf.writeUInt32LE(p - 8, gridBase + slot * 4);
    for (const rel of list) {
      hitsBuf.writeUInt32LE(rel, p);
      p += 4;
    }
    hitsBuf.writeUInt32LE(HITS_END, p);
    p += 4;
  });

  hitsBuf.writeUInt32LE(triStart - 8, 0x24);
  hits.triangles.copy(hitsBuf, triStart);

  const { minX, maxX, minZ, maxZ, minY, maxY } = CHEST_COLLISION_BOUNDS;
  type V = [number, number, number];
  const wallTris: [V, V, V][] = [
    // Front face (x = minX, outward normal -X)
    [
      [minX, minY, minZ],
      [minX, maxY, maxZ],
      [minX, maxY, minZ],
    ],
    [
      [minX, minY, minZ],
      [minX, minY, maxZ],
      [minX, maxY, maxZ],
    ],
    // North side (z = minZ, outward normal -Z)
    [
      [maxX, minY, minZ],
      [minX, maxY, minZ],
      [maxX, maxY, minZ],
    ],
    [
      [maxX, minY, minZ],
      [minX, minY, minZ],
      [minX, maxY, minZ],
    ],
    // South side (z = maxZ, outward normal +Z)
    [
      [minX, minY, maxZ],
      [maxX, maxY, maxZ],
      [minX, maxY, maxZ],
    ],
    [
      [minX, minY, maxZ],
      [maxX, minY, maxZ],
      [maxX, maxY, maxZ],
    ],
  ];
  wallTris.forEach(([v0, v1, v2], i) =>
    writeHitsWallTri(hitsBuf, triStart + walls[i]!, v0, v1, v2),
  );
  return hitsBuf;
}

/** Checks a map pack (`st139.pac` or `st066.pac`) holds the House chest, Pokke's props and room in the walls. */
export function inspectChestPack(pacBuf: Buffer, name: string): ChestPackInfo | string {
  const chest = inspectChestMesh(pacBuf, name);
  if (typeof chest === "string") return chest;
  const props = inspectChestProps(pacBuf, name, chest);
  if (typeof props === "string") return props;
  const walls = findHitsWalls(pacBuf, name);
  if (typeof walls === "string") return walls;
  const hits = inspectChestHits(
    pacBuf.subarray(walls.offset, walls.offset + walls.length),
    walls.offset,
    name,
    props.growth,
  );
  if (typeof hits === "string") return hits;
  return { chest, props, hits };
}

/**
 * Adds the village chest to a map pack: entry 2's mesh 20 and the wall
 * collision. Entry 2 grows by what the walls give up, so only what lies
 * between them moves and the pack keeps its size.
 */
export function applyChestPack(pacBuf: Buffer, info: ChestPackInfo): void {
  const { chest, props, hits } = info;
  const pmo = buildChestProps(pacBuf, chest, props);
  const walls = buildChestHits(pacBuf, hits);
  const between = Buffer.from(pacBuf.subarray(props.pmoOffset + props.pmoLength, hits.hitsOffset));
  const entry = (i: number) => 4 + i * 8;
  const add = (buf: Buffer, at: number, by: number) =>
    buf.writeUInt32LE(buf.readUInt32LE(at) + by, at);

  // The walls are entry 5's first sub-file: the table in front of them, in `between`, moves with them.
  const collision = between.subarray(
    pacBuf.readUInt32LE(entry(5)) - (props.pmoOffset + props.pmoLength),
  );
  const files = collision.readUInt32LE(0);
  for (let i = 1; i < files; i++) add(collision, entry(i), -props.growth);
  add(collision, entry(0) + 4, -props.growth);

  Buffer.concat([pmo, between, walls]).copy(pacBuf, props.pmoOffset);
  add(pacBuf, entry(2) + 4, props.growth);
  for (let i = 3; i <= 5; i++) add(pacBuf, entry(i), props.growth);
  add(pacBuf, entry(5) + 4, -props.growth);
}

/** Finds and validates `overlay/stage139.ovl`, `stage/st139.pac` and `stage/st066.pac` in `game`. */
export function findVillageChest(game: GameData): VillageChestPlan | string {
  const indices = new Map<string, number>();
  for (const [idx, name] of loadFileList(game.region)) indices.set(name, idx);
  const index = (path: string) => {
    const i = indices.get(path);
    return i !== undefined && i < game.dataBin.fileCount ? i : -1;
  };
  const ovlIndex = index(STAGE139_OVL_PATH);
  if (ovlIndex < 0) return `${STAGE139_OVL_PATH} is missing from DATA.BIN`;
  const ovl = inspectStage139Ovl(game.dataBin.read(ovlIndex));
  if (typeof ovl === "string") return ovl;

  const packs: VillageChestPlan["packs"] = [];
  for (const path of [STAGE139_PAC_PATH, STAGE066_PAC_PATH]) {
    const i = index(path);
    if (i < 0) return `${path} is missing from DATA.BIN`;
    const info = inspectChestPack(game.dataBin.read(i), path.slice(path.lastIndexOf("/") + 1));
    if (typeof info === "string") return info;
    packs.push({ index: i, info });
  }
  // Either pack can be the one loaded in the village, so they must place the chest alike.
  const placement = chestPlacement(packs[0]!.info.chest, packs[0]!.info.props);
  const other = chestPlacement(packs[1]!.info.chest, packs[1]!.info.props);
  if (JSON.stringify(placement) !== JSON.stringify(other)) {
    return "st139.pac and st066.pac would place the chest differently";
  }
  return { ovlIndex, packs, ovl, placement };
}

/** Applies the Item Box in Pokke Village to `stage139.ovl`, `st139.pac` and `st066.pac`. */
export function patchVillageChest(edits: Edits, plan: VillageChestPlan): void {
  applyStage139Ovl(edits.dataFile(plan.ovlIndex), plan.ovl, plan.placement);
  for (const pack of plan.packs) applyChestPack(edits.dataFile(pack.index), pack.info);
}

/** Log entry for the Item Box in Pokke Village. */
export function villageChestReport(plan: VillageChestPlan): Report {
  const [x, y, z] = CHEST_INTERACT_POS;
  const pack = plan.packs[0]!.info;
  return {
    title: "Item Box in Pokke Village",
    summary: "Item Box in Pokke Village: placed",
    notes: [
      "Pokke Village gets a full Item Box (with Change Equipment) in the village square opposite the Gathering Hall, between the Village Chief and Peddling Granny.",
      "It draws the House's own Item Box a second time, so the House keeps its Item Box and the Village and House doors keep sharing one map pack, with no load between them.",
    ],
    lines: [
      {
        where: STAGE139_OVL_PATH,
        text: `added type-6 Item Box interaction point at (${x}, ${y}, ${z}) r=${CHEST_INTERACT_RADIUS} and a dynamic draw of prop mesh ${CHEST_PROP_MESH} at (${CHEST_MODEL_POS.join(", ")})`,
      },
      {
        where: `${STAGE139_PAC_PATH} and ${STAGE066_PAC_PATH}`,
        text: `prop mesh ${CHEST_PROP_MESH} draws mesh ${CHEST_MESH_INDEX}'s Item Box (${pack.chest.vertexCount} vertices) with closed back and side panels; ${CHEST_WALL_COUNT} wall triangles added to the collision`,
      },
    ],
  };
}
