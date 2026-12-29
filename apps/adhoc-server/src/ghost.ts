/**
 * Whetstone's village ghost packets (packages/whetstone/blob/village-ghosts.c),
 * as far as the server reads them: for interest management, and to translate
 * between released discs and newer ones. All little endian.
 *
 * Version 1, what released discs broadcast: 56 bytes, magic 'GHS1', seq u32,
 * in_village u8, sex u8, stage u8 (the hunter's place), move u8 (0 unknown,
 * 1 idle, 2 walk, 3 run), x y z f32, dx dz speed f32, name u16[10].
 *
 * Version 2, sent to the hub (hub.ts) instead, which fans it out:
 * - State, 24 bytes: magic 'GHS2', seq u16, flags u8 (bit 0 in_village, bit 1
 *   female, bits 2-7 the gesture it's making, 0 for none, its top bit
 *   changing at each start), stage u8, move u8, dx dz s8 (unit heading × 127, or × 64
 *   while its player is away), speed u8 (units
 *   a frame × 16), x y z f32.
 * - Identity, 96 bytes: magic 'GHI2', name u16[10] (0-ended), equipment u8[72]
 *   (the game's player record +0x30..+0x78: weapon, then five armour slots,
 *   12 bytes each; opaque here).
 */

export const GHOST_SIZE = 56;
export const STATE_SIZE = 24;
export const IDENTITY_SIZE = 96;
const GHOST_MAGIC = 0x31534847;
const STATE_MAGIC = 0x32534847;
const IDENTITY_MAGIC = 0x32494847;
/** Where the name is in each: u16[10], 20 bytes. */
const V1_NAME = 36;
const ID_NAME = 4;
const NAME_BYTES = 20;
const ID_EQUIPMENT = 24;
/** The bare look's weapon class, at equipment +1, for a v1 peer's identity. */
const BARE_WEAPON_CLASS = 5;

/** What a datagram is: not a ghost packet, or one of the three. */
export const OPAQUE = 0;
export const V1 = 1;
export const STATE = 2;
export const IDENTITY = 3;
export type Kind = typeof OPAQUE | typeof V1 | typeof STATE | typeof IDENTITY;

export interface Ghost {
  inVillage: boolean;
  stage: number;
  move: number;
  /** The gesture it's making, with the bit each start changes; 0 for none, and from a version 1 disc. */
  gesture: number;
  x: number;
  z: number;
}

function magic(payload: Uint8Array): number {
  return (
    ((payload[0] ?? 0) |
      ((payload[1] ?? 0) << 8) |
      ((payload[2] ?? 0) << 16) |
      ((payload[3] ?? 0) << 24)) >>>
    0
  );
}

export function ghostKind(payload: Uint8Array): Kind {
  switch (payload.length) {
    case GHOST_SIZE:
      return magic(payload) === GHOST_MAGIC ? V1 : OPAQUE;
    case STATE_SIZE:
      return magic(payload) === STATE_MAGIC ? STATE : OPAQUE;
    case IDENTITY_SIZE:
      return magic(payload) === IDENTITY_MAGIC ? IDENTITY : OPAQUE;
  }
  return OPAQUE;
}

function view(payload: Uint8Array): DataView {
  return new DataView(payload.buffer, payload.byteOffset, payload.length);
}

/** Either version's state, or undefined for anything else. */
export function readGhost(payload: Uint8Array): Ghost | undefined {
  const kind = ghostKind(payload);
  if (kind === V1) {
    const v = view(payload);
    return {
      inVillage: payload[8]! !== 0,
      stage: payload[10]!,
      move: payload[11]!,
      gesture: 0,
      x: v.getFloat32(12, true),
      z: v.getFloat32(20, true),
    };
  }
  if (kind === STATE) {
    const v = view(payload);
    return {
      inVillage: (payload[6]! & 1) !== 0,
      stage: payload[7]!,
      move: payload[8]!,
      gesture: payload[6]! >> 2,
      x: v.getFloat32(12, true),
      z: v.getFloat32(20, true),
    };
  }
  return undefined;
}

/** What a far peer's packet must still get through at once when it changes. */
export function ghostSignature(g: Ghost): number {
  return (g.inVillage ? 1 : 0) | (g.stage << 1) | (g.move << 9) | (g.gesture << 17);
}

/** A float to a signed byte, unit × 127, rounded and clamped (NaN is 0). */
function heading(f: number): number {
  const n = Math.round(f * 127);
  return n > 127 ? 127 : n < -127 ? -127 : n || 0;
}

/** A v1 packet's state as a v2 state packet. */
export function v1ToState(v1: Uint8Array): Uint8Array {
  const from = view(v1);
  const out = new Uint8Array(STATE_SIZE);
  const to = new DataView(out.buffer);
  to.setUint32(0, STATE_MAGIC, true);
  to.setUint16(4, from.getUint32(4, true) & 0xffff, true);
  out[6] = (v1[8]! !== 0 ? 1 : 0) | (v1[9]! !== 0 ? 2 : 0);
  out[7] = v1[10]!;
  out[8] = v1[11]!;
  to.setInt8(9, heading(from.getFloat32(24, true)));
  to.setInt8(10, heading(from.getFloat32(28, true)));
  const speed = Math.round(from.getFloat32(32, true) * 16);
  out[11] = speed > 255 ? 255 : speed > 0 ? speed : 0;
  out.set(v1.subarray(12, 24), 12); // x y z
  return out;
}

/** A v1 packet's name as a v2 identity, in the bare look. */
export function v1ToIdentity(v1: Uint8Array): Uint8Array {
  const out = new Uint8Array(IDENTITY_SIZE);
  new DataView(out.buffer).setUint32(0, IDENTITY_MAGIC, true);
  out.set(v1.subarray(V1_NAME, V1_NAME + NAME_BYTES), ID_NAME);
  out[ID_EQUIPMENT + 1] = BARE_WEAPON_CLASS;
  return out;
}

/** Whether a v1 packet's name is the one in this identity already. */
export function sameV1Name(v1: Uint8Array, identity: Uint8Array): boolean {
  for (let k = 0; k < NAME_BYTES; k++) if (v1[V1_NAME + k] !== identity[ID_NAME + k]) return false;
  return true;
}

/** The hunter's name in a v1 or identity packet, as its bytes: UTF-16. */
export function ghostName(payload: Uint8Array, kind: typeof V1 | typeof IDENTITY): Uint8Array {
  const at = kind === V1 ? V1_NAME : ID_NAME;
  return payload.subarray(at, at + NAME_BYTES);
}

/** A v2 state as a v1 packet, named from the sender's identity (none: no name). */
export function stateToV1(state: Uint8Array, identity?: Uint8Array): Uint8Array {
  const from = view(state);
  const out = new Uint8Array(GHOST_SIZE);
  const to = new DataView(out.buffer);
  to.setUint32(0, GHOST_MAGIC, true);
  to.setUint32(4, from.getUint16(4, true), true);
  out[8] = state[6]! & 1;
  out[9] = (state[6]! >> 1) & 1;
  out[10] = state[7]!;
  out[11] = state[8]!;
  out.set(state.subarray(12, 24), 12); // x y z
  to.setFloat32(24, from.getInt8(9) / 127, true);
  to.setFloat32(28, from.getInt8(10) / 127, true);
  to.setFloat32(32, state[11]! / 16, true);
  if (identity) out.set(identity.subarray(ID_NAME, ID_NAME + NAME_BYTES), V1_NAME);
  return out;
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
    view.setUint16(V1_NAME + k * 2, name.charCodeAt(k), true);
  return out;
}

/** A v2 state packet, for tests. */
export function statePacket(
  seq: number,
  stage: number,
  move: number,
  x: number,
  z: number,
  { inVillage = true, female = false, gesture = 0, dx = 0, dz = 0, speed = 0, y = 0 } = {},
): Uint8Array {
  const out = new Uint8Array(STATE_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(0, STATE_MAGIC, true);
  view.setUint16(4, seq & 0xffff, true);
  out[6] = (inVillage ? 1 : 0) | (female ? 2 : 0) | (gesture << 2);
  out[7] = stage;
  out[8] = move;
  view.setInt8(9, dx);
  view.setInt8(10, dz);
  out[11] = speed;
  view.setFloat32(12, x, true);
  view.setFloat32(16, y, true);
  view.setFloat32(20, z, true);
  return out;
}

/** A v2 identity packet, for tests. */
export function identityPacket(name: string, equipment = new Uint8Array(72)): Uint8Array {
  const out = new Uint8Array(IDENTITY_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(0, IDENTITY_MAGIC, true);
  for (let k = 0; k < Math.min(name.length, 9); k++)
    view.setUint16(ID_NAME + k * 2, name.charCodeAt(k), true);
  out.set(equipment.subarray(0, 72), ID_EQUIPMENT);
  return out;
}
