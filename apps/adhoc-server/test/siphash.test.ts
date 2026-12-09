import assert from "node:assert/strict";
import { test } from "node:test";
import { siphash24 } from "../src/siphash.js";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const range = (from: number, to: number) =>
  Uint8Array.from({ length: to - from + 1 }, (_, k) => from + k);

test("siphash24: the standard vectors", () => {
  const key = range(0, 15);
  assert.equal(hex(siphash24(key, new Uint8Array())), "310e0edd47db6f72");
  assert.equal(hex(siphash24(key, range(0, 14))), "e545be4961ca29a1");
});

test("siphash24: a key that isn't 16 bytes throws", () => {
  assert.throws(() => siphash24(new Uint8Array(15), new Uint8Array()), /16-byte key/);
  assert.throws(() => siphash24(new Uint8Array(17), new Uint8Array()), /16-byte key/);
});
