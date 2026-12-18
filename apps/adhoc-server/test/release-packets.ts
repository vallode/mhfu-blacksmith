import assert from "node:assert/strict";
import { HEADER, packet } from "../src/link.js";
import { RELEASE, RELEASE_ASK, RELEASE_SIZE } from "../src/releases.js";

/** A disc's RELEASE_ASK naming `version`. */
export function releaseAsk(version: string, type = RELEASE_ASK): Uint8Array {
  const { out } = packet(type, RELEASE_SIZE);
  out.set(new TextEncoder().encode(version), HEADER);
  return out;
}

/** A RELEASE's newest version. */
export function readRelease(reply: Uint8Array): string {
  assert.deepEqual(reply.subarray(0, HEADER), packet(RELEASE, HEADER).out);
  assert.equal(reply.length, RELEASE_SIZE);
  const field = reply.subarray(HEADER);
  return new TextDecoder().decode(field.subarray(0, field.indexOf(0)));
}
