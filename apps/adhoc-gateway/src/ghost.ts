/**
 * Whetstone's village ghost packet (packages/whetstone/blob/village-ghosts.c,
 * `struct packet`), as far as the gateway reads it for interest management.
 * 56 bytes, little endian: magic 'GHS1', seq u32, in_village u8, sex u8,
 * stage u8 (the hunter's place), move u8 (0 unknown, 1 idle, 2 walk, 3 run),
 * x y z f32, dx dz speed f32, name u16[10].
 */

export const GHOST_SIZE = 56;
const GHOST_MAGIC = 0x31534847;

export interface Ghost {
  inVillage: boolean;
  stage: number;
  move: number;
  x: number;
  z: number;
}

export function readGhost(payload: Uint8Array): Ghost | undefined {
  if (payload.length !== GHOST_SIZE) return undefined;
  const view = new DataView(payload.buffer, payload.byteOffset, GHOST_SIZE);
  if (view.getUint32(0, true) !== GHOST_MAGIC) return undefined;
  return {
    inVillage: payload[8] !== 0,
    stage: payload[10],
    move: payload[11],
    x: view.getFloat32(12, true),
    z: view.getFloat32(20, true),
  };
}

/** What a far peer's packet must still get through at once when it changes. */
export function ghostSignature(g: Ghost): number {
  return (g.inVillage ? 1 : 0) | (g.stage << 1) | (g.move << 9);
}

/** A ghost packet, for tests and the load generator. */
export function ghostPacket(
  seq: number,
  stage: number,
  move: number,
  x: number,
  z: number,
  name = "Ghost",
): Uint8Array {
  const out = new Uint8Array(GHOST_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(0, GHOST_MAGIC, true);
  view.setUint32(4, seq >>> 0, true);
  out[8] = 1;
  out[10] = stage;
  out[11] = move;
  view.setFloat32(12, x, true);
  view.setFloat32(20, z, true);
  for (let k = 0; k < Math.min(name.length, 9); k++)
    view.setUint16(36 + k * 2, name.charCodeAt(k), true);
  return out;
}
