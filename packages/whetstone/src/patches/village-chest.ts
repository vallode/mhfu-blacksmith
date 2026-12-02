/**
 * Item Box in Pokke Village (`village.chest`): places a full Item Box
 * (including Change Equipment) in Pokke Village square — against the eastern
 * wall opposite the Gathering Hall, right between the Village Chief and the
 * Peddling Granny — so the hunter can swap gear and manage items after taking
 * a quest without walking back to the House.
 *
 * How it works with zero size growth and zero code hooks (same layout across
 * EU, US, JP and FUC):
 *
 * 1. `stage/st139.pac` (Pokke Village) and `stage/st066.pac` (Hunter's House)
 *    ship with identical contents: one map pack holding both the village
 *    geometry (meshes 0..14) and the House interior (meshes 15..21),
 *    including the House Item Box as `mesh[19]` vertex group 1 (168
 *    vertices, 105 triangles, single texture already in the pack's TMH). The
 *    Village ↔ House doors keep whichever pack is loaded (bit 3 of their
 *    `lobby_task` door entries), so in the game the House draws from
 *    `st139.pac` after walking in from the village. The patch clears that bit
 *    on both doors (see 3), so the House always loads its own `st066.pac`
 *    and `st139.pac`'s House meshes really are unused. Then `st139.pac` can
 *    narrow `mesh[19]` to draw only group 1 and rotate/translate its 168
 *    `s16` vertices in place to sit flush on the village square floor
 *    (`y = -704.4`) against the eastern collision wall (`x = 10279`), facing
 *    west across the plaza toward the Gathering Hall, leaving `st066.pac`
 *    (the real House) completely untouched.
 * 2. `overlay/stage139.ovl` holds the stage's 6 interaction points (`+0x418`,
 *    24 bytes each), 4 campfire/smoke emitters (`+0x4b0`, 128 bytes),
 *    `StageInfo` (`+0x530`), 15 static mesh render entries (`+0x578`, 8 bytes
 *    each), dynamic PMO transforms (`+0x5f0`, 112 bytes), 5 dynamic render
 *    entries (`+0x660`, 40 bytes), `RenderInfo` (`+0x688`), and 96 bytes of
 *    unused zero padding (`+0x7a0..+0x7ff`) right before the static
 *    constructor (`+0x800`). Shuffling those three data blocks into the zero
 *    slack (keeping `StageInfo`, `RenderInfo` and all `.text` untouched) makes
 *    room for:
 *    - a 7th interaction point of `type = 6` (full Item Box, `farm = 0`) right
 *      in front of the chest lock, and
 *    - a 16th static render entry for `mesh[19]` (`0x13800001`), inserted
 *      after the opaque village meshes (`mesh[14]`) and before the blended
 *      layers (`mesh[1..3]`).
 * 3. `lobby_task`'s door table (20-byte entries: `+0` u16 destination stage,
 *    `+2` u8 flags; EU 0x09B03F78, found through its lookup function) gives
 *    the Village → House and House → Village doors (the type-1 interaction
 *    points of `stage139.ovl` and `stage066.ovl`, whose `+0x16` u16 is the
 *    door's entry) flag bit 3, "same map pack": the stage change neither
 *    unloads the old pack (EU 0x09A71614) nor loads the new one
 *    (EU 0x09A6D1DC). Clearing it gives those doors the normal path the
 *    Gathering Hall and Pokke Farm doors take: a short load of the
 *    destination's own pack.
 */
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { decodeVertexType } from "mhfu-extract/src/models/ge.js";
import { isPmo } from "mhfu-extract/src/models/pmo.js";
import type { Edits } from "../edits.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import { HOUSE_STAGE } from "./house-quest.js";
import { signed16 } from "./mips.js";

export const STAGE139_OVL_PATH = "overlay/stage139.ovl";
export const STAGE139_PAC_PATH = "stage/st139.pac";
export const STAGE066_OVL_PATH = "overlay/stage066.ovl";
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

const MWO3_MAGIC = 0x336f574d;
const HITS_MAGIC = 0x53544948;
const HITS_TRI_STRIDE = 0x38;
const CHEST_MESH_INDEX = 19;
const CHEST_GROUP_OFFSET = 1;
const CHEST_RENDER_ENTRY_FLAGS = 0x13800001;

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
const OVL_RENDER_STRIDE = 8;
const OVL_RENDER_INSERT_AT = 12; // right after opaque mesh 0x0e, before blended meshes 0x01..0x03
const OVL_DYN_XFORM_OFF = 0x5f0;
const OVL_DYN_XFORM_LEN = 0x70;
const OVL_DYN_RENDER_OFF = 0x660;
const OVL_DYN_RENDER_COUNT = 5;
const OVL_DYN_RENDER_LEN = OVL_DYN_RENDER_COUNT * 8;
const OVL_RINFO_RENDER_COUNT = 0x688;
const OVL_RINFO_DYN_COUNT = 0x68a;
const OVL_RINFO_RENDER_PTR = 0x68c;
const OVL_RINFO_DYN_PTR = 0x690;
const OVL_NEW_DYN_XFORM_OFF = 0x4c0; // right after 7th point (0x418 + 7*0x18 = 0x4c0), ends at 0x530
const OVL_NEW_EMIT_OFF = 0x600; // 16-byte aligned after 16th render entry (0x578 + 16*8 = 0x5f8)
const OVL_NEW_DYN_RENDER_OFF = 0x7a0; // inside 96-byte zero slack before static ctor at 0x800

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

// `lobby_task`'s door table and the stage overlays' door points.
const DOOR_ENTRY_SIZE = 20;
const DOOR_FLAGS = 2;
/** Door flag: the stage change keeps the loaded map pack. */
const DOOR_KEEP_MAP_PACK = 0x08;
const DOOR_POINT_TYPE = 1;
const DOOR_POINT_ENTRY = 0x16;

export interface Stage139OvlInfo {
  loadBase: number;
}

export interface ChestHitsInfo {
  /** Byte offset and length of the `HITS` wall sub-file inside `st139.pac`. */
  hitsOffset: number;
  hitsLength: number;
  triStart: number;
  /** Offset relative to `hits + 8` of a guaranteed `0xffffffff` empty list sentinel. */
  emptyListRel: number;
  /** 6 unused House wall triangle offsets (relative to `triStart`) to repurpose as the chest's 3 walls. */
  houseTriRels: number[];
  /** Target Pokke Village grid cells and the unused House cell list slots they relocate into. */
  cells: {
    targetSlot: number;
    existingTriRels: number[];
    donorSlot: number;
    donorListRel: number;
  }[];
}

export interface ChestPacInfo {
  pmoOffset: number;
  pmoLength: number;
  dlBase: number;
  meshHeaderOffset: number;
  groupHeaderOffset: number;
  firstGroup: number;
  unusedDlStart: number;
  dlStart: number;
  dlEnd: number;
  vertexOffset: number;
  vertexCount: number;
  indexOffset: number;
  indexLength: number;
  rawTriangles: [number, number, number][];
  stride: number;
  positionOffset: number;
  scale: [number, number, number];
  bounds: {
    min: [number, number, number];
    max: [number, number, number];
  };
  hits: ChestHitsInfo | null;
}

/** The Village ↔ House door entries whose "same map pack" bit the patch clears. */
export interface HouseDoors {
  /** Byte offsets in `lobby_task.ovl` of the two entries' flags (Village → House, House → Village). */
  flagOffsets: number[];
}

export interface VillageChestPlan {
  ovlIndex: number;
  pacIndex: number;
  ovl: Stage139OvlInfo;
  pac: ChestPacInfo;
  doors: HouseDoors;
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

/** Makes the Village ↔ House doors load the destination's own map pack. */
export function applyHouseDoors(lobbyTask: Buffer, doors: HouseDoors): void {
  for (const at of doors.flagOffsets) lobbyTask[at]! &= ~DOOR_KEEP_MAP_PACK;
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
  for (let i = 0; i < OVL_RENDER_COUNT; i++) {
    const meshIdx = ovl.readUInt32LE(OVL_RENDER_OFF + i * OVL_RENDER_STRIDE) >>> 24;
    if (meshIdx === CHEST_MESH_INDEX) return "stage139.ovl already renders mesh 19";
  }
  if (
    ovl.readUInt32LE(OVL_RENDER_OFF + (OVL_RENDER_INSERT_AT - 1) * OVL_RENDER_STRIDE) >>> 24 !==
    0x0e
  ) {
    return "stage139.ovl static render list order doesn't match";
  }
  for (let i = 0; i < OVL_DYN_RENDER_COUNT; i++) {
    const ptr = ovl.readUInt32LE(OVL_DYN_RENDER_OFF + i * 8 + 4);
    if (ptr < vaddr(OVL_DYN_XFORM_OFF) || ptr >= vaddr(OVL_DYN_XFORM_OFF + OVL_DYN_XFORM_LEN)) {
      return "stage139.ovl dynamic render pointers don't match";
    }
  }
  for (let off = OVL_NEW_DYN_RENDER_OFF; off < OVL_NEW_DYN_RENDER_OFF + OVL_DYN_RENDER_LEN; off++) {
    if (ovl[off] !== 0) return "stage139.ovl slack before constructor is not empty";
  }
  return { loadBase };
}

/** Relocates `stage139.ovl` data blocks in place to add the 7th interaction point and mesh 19. */
export function applyStage139Ovl(ovl: Buffer, info: Stage139OvlInfo): void {
  const vaddr = (off: number) => (info.loadBase + off) >>> 0;

  const emitters = Buffer.from(ovl.subarray(OVL_EMIT_OFF, OVL_EMIT_OFF + OVL_EMIT_LEN));
  const staticRender = Buffer.from(
    ovl.subarray(OVL_RENDER_OFF, OVL_RENDER_OFF + OVL_RENDER_COUNT * OVL_RENDER_STRIDE),
  );
  const dynXform = Buffer.from(
    ovl.subarray(OVL_DYN_XFORM_OFF, OVL_DYN_XFORM_OFF + OVL_DYN_XFORM_LEN),
  );
  const dynRender = Buffer.from(
    ovl.subarray(OVL_DYN_RENDER_OFF, OVL_DYN_RENDER_OFF + OVL_DYN_RENDER_LEN),
  );

  // 1. Append the 7th interaction point (full Item Box, type 6) and bump the count.
  const ptOff = OVL_PTS_OFF + OVL_PTS_COUNT * OVL_PT_STRIDE;
  ovl.writeUInt16LE(0, ptOff);
  ovl.writeUInt16LE(CHEST_INTERACT_TYPE, ptOff + 2);
  ovl.writeFloatLE(CHEST_INTERACT_POS[0], ptOff + 4);
  ovl.writeFloatLE(CHEST_INTERACT_POS[1], ptOff + 8);
  ovl.writeFloatLE(CHEST_INTERACT_POS[2], ptOff + 12);
  ovl.writeFloatLE(CHEST_INTERACT_RADIUS, ptOff + 16);
  ovl.writeUInt16LE(CHEST_INTERACT_ANGLE, ptOff + 20);
  ovl.writeUInt16LE(0, ptOff + 22);
  ovl[OVL_INFO_PTS_COUNT] = OVL_PTS_COUNT + 1;

  // 2. Place dynamic PMO transforms right after the 7th point (0x4c0..0x530, 16-byte aligned).
  dynXform.copy(ovl, OVL_NEW_DYN_XFORM_OFF);

  // 3. Insert mesh 19 into the static render list (after opaque mesh 14, before blended 1..3).
  const headBytes = OVL_RENDER_INSERT_AT * OVL_RENDER_STRIDE;
  staticRender.copy(ovl, OVL_RENDER_OFF, 0, headBytes);
  const insertOff = OVL_RENDER_OFF + headBytes;
  ovl.writeUInt32LE(CHEST_RENDER_ENTRY_FLAGS, insertOff);
  ovl.writeUInt32LE(0, insertOff + 4);
  staticRender.copy(ovl, insertOff + OVL_RENDER_STRIDE, headBytes);
  ovl.writeUInt16LE(OVL_RENDER_COUNT + 1, OVL_RINFO_RENDER_COUNT);

  // 4. Move the 4 emitters to 0x600..0x680 (16-byte aligned) and zero adjacent padding.
  ovl.fill(0, OVL_RENDER_OFF + (OVL_RENDER_COUNT + 1) * OVL_RENDER_STRIDE, OVL_NEW_EMIT_OFF);
  emitters.copy(ovl, OVL_NEW_EMIT_OFF);
  ovl.fill(0, OVL_NEW_EMIT_OFF + OVL_EMIT_LEN, OVL_RINFO_RENDER_COUNT);
  ovl.writeUInt32LE(vaddr(OVL_NEW_EMIT_OFF), OVL_INFO_EMIT_PTR);

  // 5. Move the 5 dynamic render entries into the zero slack at 0x7a0 and retarget their pointers.
  const xformDelta = OVL_NEW_DYN_XFORM_OFF - OVL_DYN_XFORM_OFF;
  for (let i = 0; i < OVL_DYN_RENDER_COUNT; i++) {
    const prev = dynRender.readUInt32LE(i * 8 + 4);
    dynRender.writeUInt32LE((prev + xformDelta) >>> 0, i * 8 + 4);
  }
  dynRender.copy(ovl, OVL_NEW_DYN_RENDER_OFF);
  ovl.writeUInt32LE(vaddr(OVL_NEW_DYN_RENDER_OFF), OVL_RINFO_DYN_PTR);
}

/** Validates `stage/st139.pac` contains the expected House Item Box in `mesh[19]` group 1. */
export function inspectSt139Pac(pacBuf: Buffer): ChestPacInfo | string {
  if (pacBuf.length < 12) return "st139.pac is truncated";
  const count = pacBuf.readUInt32LE(0);
  if (count < 1) return "st139.pac has no entries";
  const pmoOffset = pacBuf.readUInt32LE(4);
  const pmoLength = pacBuf.readUInt32LE(8);
  if (pmoOffset + pmoLength > pacBuf.length) return "st139.pac entry 0 out of range";

  const pmo = pacBuf.subarray(pmoOffset, pmoOffset + pmoLength);
  if (!isPmo(pmo)) return "st139.pac entry 0 is not a PMO 1.0 file";

  const scale: [number, number, number] = [
    pmo.readFloatLE(0x10),
    pmo.readFloatLE(0x14),
    pmo.readFloatLE(0x18),
  ];
  const meshCount = pmo.readUInt16LE(0x1c);
  const meshTable = pmo.readUInt32LE(0x20);
  const vgTable = pmo.readUInt32LE(0x24);
  const dlBase = pmo.readUInt32LE(0x34);
  if (meshCount <= CHEST_MESH_INDEX) return "st139.pac PMO has fewer than 20 meshes";

  const meshHeaderOffset = meshTable + CHEST_MESH_INDEX * 0x18;
  const unk10 = pmo.readUInt16LE(meshHeaderOffset + 0x10);
  const matBase = pmo.readUInt16LE(meshHeaderOffset + 0x12);
  const groupCount = pmo.readUInt16LE(meshHeaderOffset + 0x14);
  const firstGroup = pmo.readUInt16LE(meshHeaderOffset + 0x16);
  if (unk10 !== 3 || groupCount !== 3 || matBase !== firstGroup) {
    return "st139.pac mesh 19 header doesn't match";
  }

  const group0HeaderOffset = vgTable + firstGroup * 0x10;
  const unusedDlStart = dlBase + pmo.readUInt32LE(group0HeaderOffset + 4);
  const groupHeaderOffset = vgTable + (firstGroup + CHEST_GROUP_OFFSET) * 0x10;
  if (pmo[groupHeaderOffset] !== CHEST_GROUP_OFFSET) {
    return "st139.pac mesh 19 group 1 material slot doesn't match";
  }
  const dlStart = dlBase + pmo.readUInt32LE(groupHeaderOffset + 4);
  if (dlStart >= pmo.length) return "st139.pac mesh 19 group 1 display list out of range";

  // Walk the GE display list to find the vertex buffer, index buffer, vertex format and triangles.
  let origin = dlStart;
  let base = 0;
  let vaddr = -1;
  let iaddrStart = -1;
  let iaddr = -1;
  let vtype = -1;
  let clockwise = false;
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
    else if (op === GE_FFACE) clockwise = (arg & 1) === 1;
    else if (op === GE_PRIM) {
      if (iaddr < 0) return "st139.pac chest PRIM without IADDR";
      const primType = (arg >> 16) & 7;
      const n = arg & 0xffff;
      if (iaddr + n > pmo.length) return "st139.pac chest index buffer out of range";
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
      return `st139.pac chest display list has unexpected GE op 0x${op.toString(16)}`;
    }
  }
  if (dlEnd < 0 || vaddr < 0 || iaddrStart < 0 || vtype < 0 || maxIndex < 0) {
    return "st139.pac chest display list is incomplete";
  }

  const fmt = decodeVertexType(vtype);
  if (fmt.positionSize !== 2 || fmt.normalSize !== 0 || fmt.indexSize !== 1) {
    return "st139.pac chest vertex format doesn't match";
  }
  const vertexCount = maxIndex + 1;
  if (vaddr + vertexCount * fmt.stride > pmo.length) {
    return "st139.pac chest vertex buffer out of range";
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
    return "st139.pac mesh 19 group 1 bounds don't match the House Item Box";
  }

  // Inspect the wall collision HITS file inside PAC entry 5 (if present).
  let hits: ChestHitsInfo | null = null;
  if (count >= 6) {
    const colPacOff = pacBuf.readUInt32LE(4 + 5 * 8);
    const colPacLen = pacBuf.readUInt32LE(8 + 5 * 8);
    if (colPacOff + colPacLen <= pacBuf.length && colPacLen >= 12) {
      const colPac = pacBuf.subarray(colPacOff, colPacOff + colPacLen);
      const subCount = colPac.readUInt32LE(0);
      if (subCount >= 1) {
        const subOff = colPac.readUInt32LE(4);
        const subLen = colPac.readUInt32LE(8);
        if (subOff + subLen <= colPac.length) {
          const parsed = inspectChestHits(
            colPac.subarray(subOff, subOff + subLen),
            colPacOff + subOff,
          );
          if (typeof parsed === "string") return parsed;
          hits = parsed;
        }
      }
    }
  }

  return {
    pmoOffset,
    pmoLength,
    dlBase,
    meshHeaderOffset,
    groupHeaderOffset,
    firstGroup,
    unusedDlStart,
    dlStart,
    dlEnd,
    vertexOffset: vaddr,
    vertexCount,
    indexOffset: iaddrStart,
    indexLength: iaddr - iaddrStart,
    rawTriangles,
    stride: fmt.stride,
    positionOffset: fmt.positionOffset,
    scale,
    bounds: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    },
    hits,
  };
}

/**
 * Validates `st139.pac` `entry[5]` sub-entry 0 (`HITS` walls) has 6 unused
 * House wall triangles (`x < 3000`) and unused House cell list slots large
 * enough to hold the chest's 3-sided collision box in the Pokke Village cells.
 */
export function inspectChestHits(hitsBuf: Buffer, hitsOffset: number): ChestHitsInfo | string {
  if (hitsBuf.length < 0x30 || hitsBuf.readUInt32LE(0) !== HITS_MAGIC) {
    return "st139.pac entry 5 sub-entry 0 is not a HITS file";
  }
  const cw = hitsBuf.readUInt32LE(0x08);
  const ch = hitsBuf.readUInt32LE(0x0c);
  const nx = hitsBuf.readUInt32LE(0x10);
  const nz = hitsBuf.readUInt32LE(0x14);
  const gridBase = hitsBuf.readUInt32LE(0x20) + 8; // 0x28
  const triOff = hitsBuf.readUInt32LE(0x24);
  const triStart = triOff + 8;
  if (cw === 0 || ch === 0 || gridBase + nx * nz * 4 > triStart || triStart > hitsBuf.length) {
    return "st139.pac HITS header is out of range";
  }

  // Find a guaranteed empty cell list (0xffffffff sentinel) to assign to emptied donor cells.
  const emptyListRel = hitsBuf.readUInt32LE(gridBase);
  if (emptyListRel + 12 > triStart || hitsBuf.readUInt32LE(emptyListRel + 8) !== 0xffffffff) {
    return "st139.pac HITS cell(0,0) is not an empty sentinel";
  }

  // Find 6 unused House wall triangles (x < 3000; Pokke Village sits at x > 7000).
  const triCount = Math.floor((hitsBuf.length - triStart) / HITS_TRI_STRIDE);
  const houseTriRels: number[] = [];
  for (let i = 0; i < triCount && houseTriRels.length < 6; i++) {
    const rel = i * HITS_TRI_STRIDE;
    const x0 = hitsBuf.readFloatLE(triStart + rel + 4);
    if (x0 < 3000) houseTriRels.push(rel);
  }
  if (houseTriRels.length < 6) return "st139.pac HITS has fewer than 6 unused House wall triangles";

  const readCell = (slot: number): { rel: number; tris: number[] } | null => {
    const rel = hitsBuf.readUInt32LE(gridBase + slot * 4);
    const tris: number[] = [];
    for (let p = rel + 8; p + 4 <= triStart; p += 4) {
      const v = hitsBuf.readUInt32LE(p);
      if (v === 0xffffffff) return { rel, tris };
      tris.push(v);
    }
    return null;
  };

  // Determine the Pokke Village grid cells covered by the chest collision box.
  const gx0 = Math.floor(CHEST_COLLISION_BOUNDS.minX / cw);
  const gx1 = Math.floor(CHEST_COLLISION_BOUNDS.maxX / cw);
  const gz0 = Math.floor(CHEST_COLLISION_BOUNDS.minZ / ch);
  const gz1 = Math.floor(CHEST_COLLISION_BOUNDS.maxZ / ch);
  const targetSlots: number[] = [];
  for (let gx = gx0; gx <= gx1; gx++) {
    for (let gz = gz0; gz <= gz1; gz++) {
      if (gx < 0 || gx >= nx || gz < 0 || gz >= nz) {
        return "st139.pac HITS chest grid cell out of bounds";
      }
      targetSlots.push(gx * nz + gz);
    }
  }

  // Gather unused House cell list slots (gx <= 6, gz <= 5) sorted largest-first as donors.
  const donors: { slot: number; rel: number; capacity: number }[] = [];
  for (let gx = 0; gx < Math.min(7, nx); gx++) {
    for (let gz = 0; gz < Math.min(6, nz); gz++) {
      const slot = gx * nz + gz;
      const cell = readCell(slot);
      if (cell && cell.tris.length > 0) {
        donors.push({ slot, rel: cell.rel, capacity: cell.tris.length });
      }
    }
  }
  donors.sort((a, b) => b.capacity - a.capacity);

  const cells: ChestHitsInfo["cells"] = [];
  const usedDonors = new Set<number>();
  for (const targetSlot of targetSlots) {
    const cur = readCell(targetSlot);
    if (!cur) return "st139.pac HITS target cell list is malformed";
    const needed = cur.tris.length + houseTriRels.length;
    const donor = donors.find((d) => !usedDonors.has(d.slot) && d.capacity >= needed);
    if (!donor) {
      return `st139.pac HITS has no unused House cell slot holding ${needed} wall refs`;
    }
    usedDonors.add(donor.slot);
    cells.push({
      targetSlot,
      existingTriRels: cur.tris,
      donorSlot: donor.slot,
      donorListRel: donor.rel,
    });
  }

  return {
    hitsOffset,
    hitsLength: hitsBuf.length,
    triStart,
    emptyListRel,
    houseTriRels,
    cells,
  };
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

/** Writes the chest's 3-sided wall collision box into `st139.pac`'s `HITS` wall sub-file. */
export function applyChestHits(pacBuf: Buffer, hits: ChestHitsInfo): void {
  const hitsBuf = pacBuf.subarray(hits.hitsOffset, hits.hitsOffset + hits.hitsLength);
  const gridBase = hitsBuf.readUInt32LE(0x20) + 8;
  const { minX, maxX, minZ, maxZ, minY, maxY } = CHEST_COLLISION_BOUNDS;

  // 6 vertical triangles forming the front (-X), north (-Z) and south (+Z) faces of the chest.
  // The back (+X) sits flush against the existing village wall at x = 10279.
  const wallTris: [[number, number, number], [number, number, number], [number, number, number]][] =
    [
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

  for (let i = 0; i < wallTris.length; i++) {
    const [v0, v1, v2] = wallTris[i]!;
    writeHitsWallTri(hitsBuf, hits.triStart + hits.houseTriRels[i]!, v0, v1, v2);
  }

  for (const cell of hits.cells) {
    // Empty the unused House donor cell and write the expanded village cell list in its buffer.
    hitsBuf.writeUInt32LE(hits.emptyListRel, gridBase + cell.donorSlot * 4);
    let p = cell.donorListRel + 8;
    for (const rel of cell.existingTriRels) {
      hitsBuf.writeUInt32LE(rel, p);
      p += 4;
    }
    for (const rel of hits.houseTriRels) {
      hitsBuf.writeUInt32LE(rel, p);
      p += 4;
    }
    hitsBuf.writeUInt32LE(0xffffffff, p);
    hitsBuf.writeUInt32LE(cell.donorListRel, gridBase + cell.targetSlot * 4);
  }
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
  info: ChestPacInfo,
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
 * Transforms the House Item Box in `st139.pac` to Pokke Village square, closes
 * its unmodeled back and side faces into `mesh[19]` group 0's unused buffer
 * space, and narrows `mesh[19]` to draw only the Item Box.
 */
export function applySt139Pac(pacBuf: Buffer, info: ChestPacInfo): void {
  const pmo = pacBuf.subarray(info.pmoOffset, info.pmoOffset + info.pmoLength);
  const cx = (info.bounds.min[0] + info.bounds.max[0]) / 2;
  const by = info.bounds.min[1];
  const cz = (info.bounds.min[2] + info.bounds.max[2]) / 2;
  const cos = Math.cos(CHEST_MODEL_YAW);
  const sin = Math.sin(CHEST_MODEL_YAW);

  const transformWorld = ([wx, wy, wz]: [number, number, number]): [number, number, number] => {
    const x = wx - cx;
    const y = wy - by;
    const z = wz - cz;
    return [
      x * cos + z * sin + CHEST_MODEL_POS[0],
      y + CHEST_MODEL_POS[1],
      -x * sin + z * cos + CHEST_MODEL_POS[2],
    ];
  };
  const writePos = (buf: Buffer, posOff: number, pos: [number, number, number]) => {
    buf.writeInt16LE(quantizeS16(pos[0], info.scale[0]), posOff);
    buf.writeInt16LE(quantizeS16(pos[1], info.scale[1]), posOff + 2);
    buf.writeInt16LE(quantizeS16(pos[2], info.scale[2]), posOff + 4);
  };

  // Build closing faces BEFORE transforming the original vertices in place.
  const closing = buildClosingFaces(pmo, info);
  const totalVerts = info.vertexCount + closing.extraVerts.length;
  const origDlLen = info.dlEnd - info.dlStart;
  const newDlLen = origDlLen + (closing.extraTris.length > 0 ? 4 : 0);
  const relVaddr = (newDlLen + 15) & ~15;
  const relIaddr = relVaddr + totalVerts * info.stride;
  const newIndexLen = info.indexLength + closing.extraTris.length * 3;
  const neededBytes = relIaddr + newIndexLen;
  const canRelocate =
    closing.extraTris.length > 0 &&
    totalVerts <= 256 &&
    info.unusedDlStart < info.dlStart &&
    info.unusedDlStart + neededBytes <= info.dlStart;

  if (canRelocate) {
    const dst = info.unusedDlStart;
    // Copy original display list commands, inserting one PRIM TRIANGLES right before OFFSET_ADDR/RET.
    const tailLen = 8; // OFFSET_ADDR + RET
    const headLen = origDlLen - tailLen;
    pmo.copy(pmo, dst, info.dlStart, info.dlStart + headLen);
    pmo.writeUInt32LE((0x04030000 | (closing.extraTris.length * 3)) >>> 0, dst + headLen);
    pmo.copy(pmo, dst + headLen + 4, info.dlStart + headLen, info.dlEnd);

    // Patch VADDR and IADDR relative to `dst` (ORIGIN_ADDR).
    for (let off = dst; off < dst + newDlLen; off += 4) {
      const op = pmo.readUInt32LE(off) >>> 24;
      if (op === GE_VADDR) pmo.writeUInt32LE((0x01000000 | relVaddr) >>> 0, off);
      else if (op === GE_IADDR) pmo.writeUInt32LE((0x02000000 | relIaddr) >>> 0, off);
    }

    // Write transformed original vertices + mirrored closing vertices.
    const vStart = dst + relVaddr;
    for (let i = 0; i < info.vertexCount; i++) {
      const srcOff = info.vertexOffset + i * info.stride;
      const dstOff = vStart + i * info.stride;
      pmo.copy(pmo, dstOff, srcOff, srcOff + info.stride);
      const p = srcOff + info.positionOffset;
      const pos: [number, number, number] = [
        (pmo.readInt16LE(p) / 0x7fff) * info.scale[0],
        (pmo.readInt16LE(p + 2) / 0x7fff) * info.scale[1],
        (pmo.readInt16LE(p + 4) / 0x7fff) * info.scale[2],
      ];
      writePos(pmo, dstOff + info.positionOffset, transformWorld(pos));
    }
    for (let i = 0; i < closing.extraVerts.length; i++) {
      const ev = closing.extraVerts[i]!;
      const srcOff = info.vertexOffset + ev.templateIdx * info.stride;
      const dstOff = vStart + (info.vertexCount + i) * info.stride;
      pmo.copy(pmo, dstOff, srcOff, srcOff + info.stride);
      writePos(pmo, dstOff + info.positionOffset, transformWorld(ev.worldPos));
    }

    // Write original indices verbatim, followed by the closing triangles' u8 indices.
    const iStart = dst + relIaddr;
    pmo.copy(pmo, iStart, info.indexOffset, info.indexOffset + info.indexLength);
    let iCursor = iStart + info.indexLength;
    for (const [a, b, c] of closing.extraTris) {
      pmo[iCursor++] = a;
      pmo[iCursor++] = b;
      pmo[iCursor++] = c;
    }

    // Update group 1's display list, vertex buffer, and index buffer offsets relative to dlBase.
    pmo.writeUInt32LE((dst - info.dlBase) >>> 0, info.groupHeaderOffset + 4);
    pmo.writeUInt32LE((vStart - info.dlBase) >>> 0, info.groupHeaderOffset + 8);
    pmo.writeUInt32LE((iStart - info.dlBase) >>> 0, info.groupHeaderOffset + 12);
  } else {
    for (let i = 0; i < info.vertexCount; i++) {
      const p = info.vertexOffset + i * info.stride + info.positionOffset;
      const pos: [number, number, number] = [
        (pmo.readInt16LE(p) / 0x7fff) * info.scale[0],
        (pmo.readInt16LE(p + 2) / 0x7fff) * info.scale[1],
        (pmo.readInt16LE(p + 4) / 0x7fff) * info.scale[2],
      ];
      writePos(pmo, p, transformWorld(pos));
    }
  }

  // Narrow `mesh[19]` to draw only group 1 (the Item Box), preserving its material map slot.
  const targetGroup = info.firstGroup + CHEST_GROUP_OFFSET;
  pmo.writeUInt16LE(1, info.meshHeaderOffset + 0x10);
  pmo.writeUInt16LE(targetGroup, info.meshHeaderOffset + 0x12);
  pmo.writeUInt16LE(1, info.meshHeaderOffset + 0x14);
  pmo.writeUInt16LE(targetGroup, info.meshHeaderOffset + 0x16);
  pmo[info.groupHeaderOffset] = 0;

  // Add the 3-sided solid wall collision box inside `st139.pac` `entry[5]` (`HITS`).
  if (info.hits) applyChestHits(pacBuf, info.hits);
}

/** Finds and validates `overlay/stage139.ovl`, `stage/st139.pac` and the House doors in `game`. */
export function findVillageChest(game: GameData): VillageChestPlan | string {
  let ovlIndex = -1;
  let pacIndex = -1;
  let houseOvlIndex = -1;
  for (const [idx, name] of loadFileList(game.region)) {
    if (name === STAGE139_OVL_PATH) ovlIndex = idx;
    else if (name === STAGE139_PAC_PATH) pacIndex = idx;
    else if (name === STAGE066_OVL_PATH) houseOvlIndex = idx;
  }
  if (houseOvlIndex < 0 || houseOvlIndex >= game.dataBin.fileCount) {
    return `${STAGE066_OVL_PATH} is missing from DATA.BIN`;
  }
  if (ovlIndex < 0 || ovlIndex >= game.dataBin.fileCount) {
    return `${STAGE139_OVL_PATH} is missing from DATA.BIN`;
  }
  if (pacIndex < 0 || pacIndex >= game.dataBin.fileCount) {
    return `${STAGE139_PAC_PATH} is missing from DATA.BIN`;
  }

  const ovl = inspectStage139Ovl(game.dataBin.read(ovlIndex));
  if (typeof ovl === "string") return ovl;
  const pac = inspectSt139Pac(game.dataBin.read(pacIndex));
  if (typeof pac === "string") return pac;
  const doors = findHouseDoors(
    game.lobbyTask.ovl.reader.buf,
    game.dataBin.read(ovlIndex),
    game.dataBin.read(houseOvlIndex),
  );
  if (typeof doors === "string") return doors;
  return { ovlIndex, pacIndex, ovl, pac, doors };
}

/** Applies the Village Chief Item Box patch to `stage139.ovl`, `st139.pac` and `lobby_task`. */
export function patchVillageChest(
  edits: Edits,
  plan: VillageChestPlan,
  lobbyTask: LoadedOverlay,
): void {
  applyStage139Ovl(edits.dataFile(plan.ovlIndex), plan.ovl);
  applySt139Pac(edits.dataFile(plan.pacIndex), plan.pac);
  applyHouseDoors(edits.overlay(lobbyTask), plan.doors);
}

/** Log entry for the Village Chief Item Box patch. */
export function villageChestReport(plan: VillageChestPlan): Report {
  const [x, y, z] = CHEST_INTERACT_POS;
  return {
    title: "Item Box in Pokke Village",
    summary: "Item Box in Pokke Village: placed",
    notes: [
      "Pokke Village gets a full Item Box (with Change Equipment) in the village square opposite the Gathering Hall, between the Village Chief and Peddling Granny.",
      "The chest model is repurposed from the House interior's copy inside Pokke Village's map pack. The Village and House doors now load each stage's own map pack, so the House keeps its own untouched copy.",
    ],
    lines: [
      {
        where: STAGE139_OVL_PATH,
        text: `added type-6 Item Box interaction point at (${x}, ${y}, ${z}) r=${CHEST_INTERACT_RADIUS} and enabled mesh ${CHEST_MESH_INDEX}`,
      },
      {
        where: STAGE139_PAC_PATH,
        text: `relocated ${plan.pac.vertexCount} vertices of mesh ${CHEST_MESH_INDEX} group ${CHEST_GROUP_OFFSET} to (${CHEST_MODEL_POS.join(", ")})`,
      },
      {
        where: "overlay/lobby_task.ovl",
        text: "the Village ↔ House doors load the destination's own map pack",
      },
    ],
  };
}
