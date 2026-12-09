/**
 * blob/siphash.h, which link.c proves a game's link key with, on the tests'
 * CPU: it must give the reference tags, and the ad hoc server's
 * (apps/adhoc-server/src/siphash.ts) for a proof's 22 bytes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { BLOB } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { SIPHASH_TEST_OBJECTS } from "./siphash-test-object.js";

const KEY = 0x09e00000;
const IN = 0x09e00100;
const OUT = 0x09e00200;

function tag(key: Uint8Array, message: Uint8Array): string {
  const blob = linkBlob(decodeObjects(SIPHASH_TEST_OBJECTS), BLOB);
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  cpu.write(KEY, Buffer.from(key));
  cpu.write(IN, Buffer.from(message));
  cpu.call(blob.symbols.get("rf_test_siphash")!, [KEY, IN, message.length, OUT]);
  return Array.from({ length: 8 }, (_, k) =>
    cpu
      .u8(OUT + k)
      .toString(16)
      .padStart(2, "0"),
  ).join("");
}

const range = (n: number) => Uint8Array.from({ length: n }, (_, k) => k);

test("SipHash-2-4 gives the reference tags (key 00..0f, messages 00..n-1)", () => {
  // The reference vectors (vectors.h), as 8 little-endian bytes; 22 is a proof's length.
  const vectors: [number, string][] = [
    [0, "310e0edd47db6f72"],
    [1, "fd67dc93c539f874"],
    [7, "37d1018bf50002ab"],
    [8, "6224939a79f5f593"],
    [15, "e545be4961ca29a1"],
    [22, "883ea3e395675393"],
    [63, "724506eb4c328a95"],
  ];
  for (const [n, want] of vectors) assert.equal(tag(range(16), range(n)), want, `${n} bytes`);
});
