import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOCKS_KEPT, BLOCK_SIZE, BlockCache } from "../block-cache.js";

/** A file of `size` bytes, each the low byte of its offset, that counts its reads. */
function file(size: number) {
  const bytes = new Uint8Array(size).map((_, i) => i & 0xff);
  const reads: [number, number][] = [];
  const cache = new BlockCache(size, (start, end) => {
    reads.push([start, end]);
    return bytes.slice(start, end);
  });
  return { bytes, reads, cache };
}

test("small reads in one block read the file once", () => {
  const { bytes, reads, cache } = file(3 * BLOCK_SIZE);
  assert.deepEqual(cache.read(10, 20), bytes.subarray(10, 30));
  assert.deepEqual(cache.read(5000, 2048), bytes.subarray(5000, 7048));
  assert.deepEqual(reads, [[0, BLOCK_SIZE]]);
});

test("a read across blocks joins them", () => {
  const { bytes, reads, cache } = file(3 * BLOCK_SIZE);
  const at = BLOCK_SIZE - 100;
  assert.deepEqual(cache.read(at, 300), bytes.subarray(at, at + 300));
  assert.deepEqual(reads, [
    [0, BLOCK_SIZE],
    [BLOCK_SIZE, 2 * BLOCK_SIZE],
  ]);
});

test("the last block stops at the end of the file", () => {
  const size = 2 * BLOCK_SIZE + 123;
  const { bytes, reads, cache } = file(size);
  assert.deepEqual(cache.read(size - 50, 50), bytes.subarray(size - 50));
  assert.deepEqual(reads, [[2 * BLOCK_SIZE, size]]);
});

test("a long read goes to the file as it is", () => {
  const { bytes, reads, cache } = file(6 * BLOCK_SIZE);
  const length = 4 * BLOCK_SIZE + 1;
  assert.deepEqual(cache.read(7, length), bytes.subarray(7, 7 + length));
  assert.deepEqual(reads, [[7, 7 + length]]);
  // And keeps no blocks.
  cache.read(7, 1);
  assert.equal(reads.length, 2);
});

test("a read of four blocks still goes through the blocks", () => {
  const { reads, cache } = file(5 * BLOCK_SIZE);
  cache.read(0, 4 * BLOCK_SIZE);
  assert.equal(reads.length, 4);
});

test("the least recently used block goes first", () => {
  const { reads, cache } = file((BLOCKS_KEPT + 2) * BLOCK_SIZE);
  for (let i = 0; i < BLOCKS_KEPT; i++) cache.read(i * BLOCK_SIZE, 1);
  cache.read(0, 1); // block 0 used again: block 1 is now the oldest
  assert.equal(reads.length, BLOCKS_KEPT);
  cache.read(BLOCKS_KEPT * BLOCK_SIZE, 1); // one past room: drops block 1
  cache.read(0, 1);
  assert.equal(reads.length, BLOCKS_KEPT + 1);
  cache.read(BLOCK_SIZE, 1);
  assert.deepEqual(reads.at(-1), [BLOCK_SIZE, 2 * BLOCK_SIZE]);
});

test("clear drops every kept block, so the next read asks the file again", () => {
  const { bytes, reads, cache } = file(3 * BLOCK_SIZE);
  assert.deepEqual(cache.read(10, 20), bytes.subarray(10, 30));
  cache.read(BLOCK_SIZE + 5, 10);
  assert.equal(reads.length, 2);

  cache.clear();
  assert.deepEqual(cache.read(10, 20), bytes.subarray(10, 30));
  assert.deepEqual(cache.read(BLOCK_SIZE + 5, 10), bytes.subarray(BLOCK_SIZE + 5, BLOCK_SIZE + 15));
  assert.equal(reads.length, 4);
  // Clearing an already empty cache is fine too.
  cache.clear();
  cache.clear();
});

test("a read hands back its own bytes, not the kept block", () => {
  const { cache } = file(BLOCK_SIZE);
  cache.read(0, 4).fill(0xee);
  assert.deepEqual(cache.read(0, 4), new Uint8Array([0, 1, 2, 3]));
});

test("an empty read at the end is allowed", () => {
  const { reads, cache } = file(BLOCK_SIZE);
  assert.equal(cache.read(BLOCK_SIZE, 0).length, 0);
  assert.equal(reads.length, 0);
});

test("reads outside the file or not whole numbers are refused", () => {
  const { cache } = file(BLOCK_SIZE);
  assert.throws(() => cache.read(-1, 1), RangeError);
  assert.throws(() => cache.read(0, -1), RangeError);
  assert.throws(() => cache.read(BLOCK_SIZE - 1, 2), RangeError);
  assert.throws(() => cache.read(0.5, 1), RangeError);
  assert.throws(() => cache.read(0, 1.5), RangeError);
});
