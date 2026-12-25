/**
 * What a display list costs, as PPSSPP charges the game for it
 * (GPUCommon::EstimatePerVertexCost and what's added beside it): the game
 * waits that long for the graphics chip, whatever the device's own takes.
 */
import type { Psp } from "./psp.js";

/** PPSSPP's commands that end a batch of draws when their value changes (its `FLAG_FLUSHBEFOREONCHANGE`). */
const FLUSHES = new Set([
  0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x21, 0x22, 0x23, 0x24,
  0x25, 0x26, 0x27, 0x28, 0x2c, 0x2d, 0x2e, 0x2f, 0x30, 0x31, 0x32, 0x33, 0x36, 0x37, 0x38, 0x42,
  0x43, 0x44, 0x45, 0x46, 0x47, 0x4c, 0x4d, 0x50, 0x51, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x5b,
  0x5c, 0x5d, 0x5e, 0x5f, 0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x6b,
  0x6c, 0x6d, 0x6e, 0x6f, 0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x7b,
  0x7c, 0x7d, 0x7e, 0x7f, 0x80, 0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b,
  0x8c, 0x8d, 0x8e, 0x8f, 0x90, 0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0x9b,
  0x9c, 0x9d, 0x9e, 0x9f, 0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xab,
  0xac, 0xad, 0xae, 0xaf, 0xb0, 0xb1, 0xb8, 0xb9, 0xba, 0xbb, 0xbc, 0xbd, 0xbe, 0xbf, 0xc0, 0xc1,
  0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcd, 0xce, 0xcf, 0xd0, 0xd2, 0xd3, 0xd4, 0xd5,
  0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xdb, 0xdc, 0xdd, 0xde, 0xdf, 0xe0, 0xe1, 0xe6, 0xe7, 0xe8, 0xe9,
]);

export interface ListCost {
  /** Batches PPSSPP would send the device: what a phone's time goes on. */
  batches: number;
  layerBatches: number[];
  cycles: number;
  prims: number;
  vertices: number;
  commands: number;
  through: number;
  throughCycles: number;
  layers: number[];
}

/** The list the game built last, walked from its first layer's head; null when it can't be. */
export async function listCost(psp: Psp, gfxAt: number): Promise<ListCost | null> {
  const ram = await psp.read(0x08800000, 0x1800000);
  const vram = await psp.read(0x04000000, 0x200000);
  const u32 = (at: number) => {
    at &= 0x0fffffff;
    if (at >= 0x08800000 && at < 0x0a000000) return ram.readUInt32LE(at - 0x08800000);
    if (at >= 0x04000000 && at < 0x04200000) return vram.readUInt32LE(at - 0x04000000);
    return -1;
  };
  const gfx = u32(gfxAt);
  // The buffer not being built holds a whole list.
  const buffer = u32(gfx + 4) ^ 1;
  const heads = Array.from({ length: 40 }, (_, k) => u32(gfx + 8 + buffer * 0xa0 + k * 4));
  const out: ListCost = {
    cycles: 0,
    prims: 0,
    vertices: 0,
    commands: 0,
    batches: 0,
    layerBatches: [],
    through: 0,
    throughCycles: 0,
    layers: [],
  };
  let pc = gfx + 0x198 + buffer * 0x40000;
  const stack: number[] = [];
  let base = 0,
    lighting = 0,
    uv = 0,
    through = 0,
    morph = 1,
    layer = 0;
  const lights = [0, 0, 0, 0];
  const state: number[] = [];
  let changed = true;
  const charge = (n: number) => {
    out.cycles += n;
    out.layers[layer] = (out.layers[layer] ?? 0) + n;
  };
  for (let n = 0; n < 400_000; n++) {
    const word = u32(pc);
    if (word === -1) return null;
    const head = heads.indexOf(pc);
    if (head >= 0) layer = head;
    const op = word >>> 24,
      arg = word & 0xffffff;
    pc += 4;
    out.commands++;
    charge(2);
    if (FLUSHES.has(op) && state[op] !== word) {
      changed = true;
      state[op] = word;
    }
    if (op === 0x04) {
      if (changed) {
        out.batches++;
        out.layerBatches[layer] = (out.layerBatches[layer] ?? 0) + 1;
        changed = false;
      }
      const count = word & 0xffff;
      let cost = 20;
      if (lighting) cost += 10 + 7 * lights.reduce((s, l) => s + l, 0);
      if (uv) cost += 20;
      if (morph > 1) cost += 5 * morph;
      charge(cost * count);
      out.prims++;
      out.vertices += count;
      if (through) {
        out.through++;
        out.throughCycles += cost * count;
      }
    } else if (op === 0x08) pc = (base | arg) & ~3;
    else if (op === 0x0a) {
      stack.push(pc);
      pc = (base | arg) & ~3;
      charge(60);
    } else if (op === 0x0b) pc = stack.pop() ?? -1;
    else if (op === 0x0c) break;
    else if (op === 0x10) base = (arg & 0x0f0000) << 8;
    else if (op === 0x12) {
      through = (arg >>> 23) & 1;
      morph = ((arg >>> 18) & 7) + 1;
    } else if (op === 0x17) lighting = arg & 1;
    else if (op >= 0x18 && op <= 0x1b) lights[op - 0x18] = arg & 1;
    else if (op === 0xc0) uv = arg & 3;
  }
  return out;
}
