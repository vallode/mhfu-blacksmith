import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IDENTITY,
  OPAQUE,
  STATE,
  V1,
  ghostKind,
  ghostPacket,
  ghostSignature,
  identityPacket,
  readGhost,
  sameV1Name,
  statePacket,
  stateToV1,
  v1ToIdentity,
  v1ToState,
} from "../src/ghost.js";

/** A v1 packet with every field, laid out by hand. */
function v1Packet(f: {
  seq?: number;
  inVillage?: number;
  sex?: number;
  stage?: number;
  move?: number;
  x?: number;
  y?: number;
  z?: number;
  dx?: number;
  dz?: number;
  speed?: number;
  name?: string;
}): Uint8Array {
  const out = new Uint8Array(56);
  const v = new DataView(out.buffer);
  out.set([0x47, 0x48, 0x53, 0x31]); // 'GHS1'
  v.setUint32(4, f.seq ?? 0, true);
  out[8] = f.inVillage ?? 1;
  out[9] = f.sex ?? 0;
  out[10] = f.stage ?? 0x8b;
  out[11] = f.move ?? 1;
  v.setFloat32(12, f.x ?? 0, true);
  v.setFloat32(16, f.y ?? 0, true);
  v.setFloat32(20, f.z ?? 0, true);
  v.setFloat32(24, f.dx ?? 0, true);
  v.setFloat32(28, f.dz ?? 0, true);
  v.setFloat32(32, f.speed ?? 0, true);
  const name = f.name ?? "";
  for (let k = 0; k < name.length; k++) v.setUint16(36 + k * 2, name.charCodeAt(k), true);
  return out;
}

test("ghostKind: each kind by its size and magic, anything else opaque", () => {
  assert.equal(ghostKind(ghostPacket(1, 0x8b, 1, 0, 0)), V1);
  assert.equal(ghostKind(statePacket(1, 0x8b, 1, 0, 0)), STATE);
  assert.equal(ghostKind(identityPacket("A")), IDENTITY);
  // The right magic at the wrong size, and the wrong magic at the right size.
  const resized = (p: Uint8Array, n: number) => {
    const out = new Uint8Array(n);
    out.set(p.subarray(0, Math.min(n, p.length)));
    return out;
  };
  for (const [p, size] of [
    [ghostPacket(1, 0x8b, 1, 0, 0), 56],
    [statePacket(1, 0x8b, 1, 0, 0), 24],
    [identityPacket("A"), 96],
  ] as const) {
    assert.equal(ghostKind(resized(p, size - 1)), OPAQUE);
    assert.equal(ghostKind(resized(p, size + 1)), OPAQUE);
    const wrong = p.slice();
    wrong[3] = wrong[3]! ^ 1;
    assert.equal(ghostKind(wrong), OPAQUE);
  }
  // Each magic at another kind's size.
  assert.equal(ghostKind(resized(statePacket(1, 0x8b, 1, 0, 0), 56)), OPAQUE);
  assert.equal(ghostKind(resized(ghostPacket(1, 0x8b, 1, 0, 0), 24)), OPAQUE);
  assert.equal(ghostKind(resized(ghostPacket(1, 0x8b, 1, 0, 0), 96)), OPAQUE);
  assert.equal(ghostKind(new Uint8Array(0)), OPAQUE);
});

test("readGhost reads both versions' state, and nothing else", () => {
  assert.deepEqual(readGhost(v1Packet({ inVillage: 0, stage: 0x2e, move: 3, x: 1.5, z: -4 })), {
    inVillage: false,
    stage: 0x2e,
    move: 3,
    gesture: 0,
    x: 1.5,
    z: -4,
  });
  assert.deepEqual(readGhost(statePacket(7, 0x55, 2, 8, 9.5)), {
    inVillage: true,
    stage: 0x55,
    move: 2,
    gesture: 0,
    x: 8,
    z: 9.5,
  });
  assert.equal(readGhost(statePacket(7, 0x55, 2, 8, 9.5, { inVillage: false }))!.inVillage, false);
  // Female alone doesn't make it in the village.
  assert.equal(
    readGhost(statePacket(7, 0x55, 2, 8, 9.5, { inVillage: false, female: true }))!.inVillage,
    false,
  );
  assert.equal(readGhost(identityPacket("A")), undefined);
  assert.equal(readGhost(new Uint8Array(24)), undefined);
  // A view into a bigger buffer, as the relay hands it over.
  const big = new Uint8Array(100);
  big.set(statePacket(1, 0x8b, 1, 3, 4), 10);
  assert.equal(readGhost(big.subarray(10, 34))!.z, 4);
});

test("a gesture is read from the flags, changes the signature, and isn't in a v1 packet", () => {
  const still = statePacket(1, 0x8b, 1, 0, 0, { female: true });
  const waving = statePacket(1, 0x8b, 1, 0, 0, { female: true, gesture: 21 });
  assert.equal(readGhost(waving)!.gesture, 21);
  assert.equal(readGhost(waving)!.inVillage, true);
  assert.notEqual(ghostSignature(readGhost(waving)!), ghostSignature(readGhost(still)!));
  assert.deepEqual(stateToV1(waving), stateToV1(still));
});

test("v1 to v2 state, byte for byte", () => {
  const v1 = v1Packet({
    seq: 0x12345678,
    inVillage: 1,
    sex: 1,
    stage: 0x8b,
    move: 3,
    x: 1.5,
    y: -2,
    z: 100.25,
    dx: 0.6,
    dz: -0.8,
    speed: 2.5,
    name: "Ana",
  });
  const want = new Uint8Array(24);
  const v = new DataView(want.buffer);
  want.set([0x47, 0x48, 0x53, 0x32, 0x78, 0x56, 3, 0x8b, 3, 76, 0x9a, 40]); // dz -102
  v.setFloat32(12, 1.5, true);
  v.setFloat32(16, -2, true);
  v.setFloat32(20, 100.25, true);
  assert.deepEqual(v1ToState(v1), want);
});

test("v1 to v2 state: flags, and dx dz speed clamped", () => {
  const state = (f: Parameters<typeof v1Packet>[0]) => v1ToState(v1Packet(f));
  assert.equal(state({ inVillage: 0, sex: 0 })[6], 0);
  assert.equal(state({ inVillage: 2, sex: 0 })[6], 1); // any nonzero is in
  assert.equal(state({ inVillage: 0, sex: 1 })[6], 2);
  const s8 = (b: Uint8Array, at: number) => new DataView(b.buffer).getInt8(at);
  const big = state({ dx: 5, dz: -5, speed: 100 });
  assert.equal(s8(big, 9), 127);
  assert.equal(s8(big, 10), -127);
  assert.equal(big[11], 255);
  const odd = state({ dx: NaN, dz: -0, speed: -1 });
  assert.equal(s8(odd, 9), 0);
  assert.equal(s8(odd, 10), 0);
  assert.equal(odd[11], 0);
  assert.equal(state({ speed: NaN })[11], 0);
  assert.equal(state({ speed: 15.9 })[11], 254);
});

test("v1 to v2 identity: the name, and the bare look's weapon class only", () => {
  const id = v1ToIdentity(v1Packet({ name: "Ana" }));
  const want = new Uint8Array(96);
  want.set([0x47, 0x48, 0x49, 0x32, 0x41, 0, 0x6e, 0, 0x61, 0]);
  want[25] = 5;
  assert.deepEqual(id, want);
  assert.ok(sameV1Name(v1Packet({ name: "Ana", x: 9 }), id));
  assert.ok(!sameV1Name(v1Packet({ name: "Anb" }), id));
  assert.ok(!sameV1Name(v1Packet({ name: "Ana" + "\0".repeat(6) + "x" }), id)); // the 10th word counts
});

test("v2 state to v1, byte for byte, named from the identity", () => {
  const state = statePacket(0xbeef, 0x2e, 2, 3.25, -7, {
    inVillage: false,
    female: true,
    dx: 127,
    dz: -64,
    speed: 40,
    y: 1,
  });
  const want = new Uint8Array(56);
  const v = new DataView(want.buffer);
  want.set([0x47, 0x48, 0x53, 0x31, 0xef, 0xbe, 0, 0, 0, 1, 0x2e, 2]);
  v.setFloat32(12, 3.25, true);
  v.setFloat32(16, 1, true);
  v.setFloat32(20, -7, true);
  v.setFloat32(24, 1, true);
  v.setFloat32(28, -64 / 127, true);
  v.setFloat32(32, 2.5, true);
  v.setUint16(36, 0x42, true); // "Bo"
  v.setUint16(38, 0x6f, true);
  assert.deepEqual(stateToV1(state, identityPacket("Bo")), want);
  // No identity yet: no name.
  want.fill(0, 36);
  assert.deepEqual(stateToV1(state), want);
  // In the village, male.
  const plain = stateToV1(statePacket(1, 0x8b, 1, 0, 0));
  assert.deepEqual([plain[8], plain[9]], [1, 0]);
});

test("v1 to v2 and back keeps what v2 can hold", () => {
  const v1 = v1Packet({ seq: 9, sex: 1, x: 4, y: 5, z: 6, dx: 1, dz: 0, speed: 2, name: "Ana" });
  const back = stateToV1(v1ToState(v1), v1ToIdentity(v1));
  assert.deepEqual(back, v1);
});
