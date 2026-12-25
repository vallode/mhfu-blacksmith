import assert from "node:assert/strict";
import { test } from "node:test";
import { memory } from "../scripts/hunt/checks/memory.js";
import type { Psp } from "../scripts/hunt/psp.js";
import { look, refusedAlloc, type World } from "../scripts/hunt/world.js";

const world = (arenaFree?: number): World => ({
  time: 0,
  frames: 0,
  place: "loading",
  hunter: null,
  monsters: [],
  pouch: [],
  arenaFree,
});

test("says nothing of an arena with room, or one not read", () => {
  const check = memory();
  for (const free of [undefined, 1993 * 1024, 334 * 1024, 0x10000]) {
    assert.equal(check.look(world(free)), null);
  }
});

test("reports a full arena and a refused block", () => {
  assert.match(memory().look(world(0))!, /full: 0 KB/);
  assert.match(memory().look(world(0xffff))!, /full: 63 KB/);
  assert.match(memory().look(world(-1))!, /no room/);
});

/** A record: tag, address, size. */
const records = (...all: [number, number, number][]) => {
  const out = Buffer.alloc(12 * all.length);
  all.forEach(([tag, address, size], k) => {
    out.writeInt32LE(tag, 12 * k);
    out.writeUInt32LE(address, 12 * k + 4);
    out.writeUInt32LE(size, 12 * k + 8);
  });
  return out;
};

test("a refused block is an unused record, address 0, with an old size", () => {
  assert.equal(refusedAlloc(records([20, 0x09200000, 64], [-1, 0, 0])), false);
  // Freed: the address stays.
  assert.equal(refusedAlloc(records([-1, 0x09200000, 64])), false);
  // In use.
  assert.equal(refusedAlloc(records([20, 0, 64])), false);
  assert.equal(refusedAlloc(records([20, 0x09200000, 64], [-1, 0, 64])), true);
});

/**
 * Just enough memory for `look` to reach the arena and stop there: a block
 * before each of `freeUnits`, of which 0 isn't in the free list, then the
 * armor cache's bytes.
 */
function fake(freeUnits: number[], refused: boolean, cache = 0): Psp {
  const heap = 0x09133a90;
  const block = (k: number) => 0x09200000 + 0x100 * k;
  const read = async (address: number, size: number) => {
    const out = Buffer.alloc(size);
    if (address === 0x09a06a54) out.writeUInt32LE(heap, 0x09a0b540 - address);
    const k = freeUnits.findIndex((_, i) => block(i) === address);
    const nextFree = (from: number) => {
      const next = freeUnits.findIndex((units, i) => i >= from && units > 0);
      return next < 0 ? 0 : block(next);
    };
    if (address === heap) {
      const last = freeUnits.length - 1;
      out.writeUInt32LE(block(last) + 0x100 + freeUnits[last]! * 16 + cache - block(0), 0);
      out.writeUInt32LE(block(0), 4);
      out.writeUInt32LE(nextFree(0), 0x10);
    }
    if (k >= 0) {
      out.writeUInt32LE(k + 1 < freeUnits.length ? block(k + 1) : 0, 0);
      out.writeUInt32LE(nextFree(k + 1), 8);
      out.writeUInt32LE(0x10, 0x10);
      out.writeUInt32LE(freeUnits[k]!, 0x14);
    }
    if (address === heap + 0x83c030 && refused) records([-1, 0, 64]).copy(out);
    return out;
  };
  return { us: 0, read, badDrawing: () => null } as unknown as Psp;
}

test("look gives the largest free block, or -1 once a block is refused", async () => {
  assert.equal((await look(fake([16, 0x20000, 32], false), 0)).arenaFree, 0x200000);
  assert.equal((await look(fake([16, 32], false), 0)).arenaFree, 512);
  assert.equal((await look(fake([16], true), 0)).arenaFree, -1);
  // With more room than any block takes, the records aren't read.
  assert.equal((await look(fake([0x20000], true), 0)).arenaFree, 0x200000);
});

test("the ghosts' armor cache counts as free: the game gets it back when it needs it", async () => {
  const cache = 0x100000;
  assert.equal((await look(fake([16, 0x100], false, cache), 0)).arenaFree, cache + 0x1000);
  // With nothing else free after the last block, which isn't in the free list then.
  assert.equal((await look(fake([16, 0, 0], false, cache), 0)).arenaFree, cache);
  assert.equal((await look(fake([0], false, cache), 0)).arenaFree, cache);
  assert.equal((await look(fake([16, 0], false), 0)).arenaFree, 256);
});
