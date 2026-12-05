import assert from "node:assert/strict";
import { test } from "node:test";
import { locateIndexedImage, swizzle, unswizzle } from "mhfu-extract/src/models/tmh.js";
import { drawCardArt, freeEntries, HOURGLASS } from "../src/patches/card-art.js";

const SIZE = 256;

/** A card sheet: one 256x256 8-bit swizzled image, every palette entry used. */
function sheet(): Buffer {
  const pixels = Buffer.alloc(SIZE * SIZE);
  // 16 sprites, each one colour at 16 alpha steps (0 first), in the top rows.
  for (let k = 0; k < 256; k++) pixels[k] = k;
  const palette = Buffer.alloc(256 * 4);
  for (let k = 0; k < 256; k++) palette.set([k >> 4, 0x40, 0x80, (k & 15) * 8], k * 4); // alpha steps 8 apart
  const out = Buffer.alloc(16 + 16 + 16 + SIZE * SIZE + 16 + 256 * 4);
  out.write(".TMH0.14", 0, "latin1");
  out.writeUInt32LE(1, 8);
  out.writeUInt32LE(out.length - 16, 16);
  out.writeUInt32LE(1, 28); // has a palette
  out.writeUInt32LE(16 + SIZE * SIZE, 32);
  out.writeUInt32LE(1, 36); // swizzled
  out.writeUInt32LE(5, 40); // 8-bit
  out.writeUInt16LE(SIZE, 44);
  out.writeUInt16LE(SIZE, 46);
  swizzle(pixels, SIZE, SIZE).copy(out, 48);
  const pal = 48 + SIZE * SIZE;
  out.writeUInt32LE(16 + 256 * 4, pal);
  out.writeUInt32LE(3, pal + 8); // RGBA8888
  out.writeUInt32LE(256, pal + 12);
  palette.copy(out, pal + 16);
  return out;
}

test("freeing palette entries merges the closest alpha steps of one colour, never a clear one", () => {
  const pixels = Buffer.from([0, 1, 2, 2, 3]);
  const palette: [number, number, number, number][] = [
    [9, 9, 9, 0],
    [9, 9, 9, 10],
    [9, 9, 9, 14],
    [9, 9, 9, 40],
  ];
  assert.deepEqual(freeEntries(pixels, palette, 1), [1]);
  assert.deepEqual([...pixels], [0, 2, 2, 2, 3], "its pixel takes the other step");
  assert.equal(freeEntries(Buffer.from([0, 1, 2, 3]), palette, 3), null, "too far apart");
});

test("a merged entry's pixels follow it when it's merged on in turn", () => {
  // 1 into 2 (fewer pixels), then 2 (now 4) into 3 (5): 1's pixels end on 3.
  const pixels = Buffer.from([1, 2, 2, 2, 3, 3, 3, 3, 3]);
  const palette: [number, number, number, number][] = [
    [9, 9, 9, 0],
    [9, 9, 9, 100],
    [9, 9, 9, 102],
    [9, 9, 9, 106],
  ];
  assert.deepEqual(freeEntries(pixels, palette, 3), [0, 1, 2]);
  assert.deepEqual([...pixels], [3, 3, 3, 3, 3, 3, 3, 3, 3]);
});

test("the hourglass goes in its empty cell, in colours of its own", () => {
  const file = sheet();
  const out = drawCardArt(file, [HOURGLASS]);
  assert.ok(Buffer.isBuffer(out), String(out));
  assert.equal(out.length, file.length, "the file keeps its size");
  const found = locateIndexedImage(out)!;
  const pixels = unswizzle(out.subarray(found.pixels, found.pixels + SIZE * SIZE), SIZE, SIZE);
  const rgba = (x: number, y: number) => {
    const k = pixels[y * SIZE + x]!;
    return [...out.subarray(found.palette + k * 4, found.palette + k * 4 + 4)];
  };
  const [u, v] = HOURGLASS.at;
  HOURGLASS.rows.forEach((row, y) =>
    [...row].forEach((ch, x) =>
      assert.deepEqual(
        rgba(u + x, v + y),
        ch === "." ? [0x30, 0x36, 0x5b, 0] : [...HOURGLASS.colours[Number(ch) - 1]!],
      ),
    ),
  );
  // The other sprites keep their colours, give or take a merged step.
  for (let k = 0; k < 256; k++) {
    const was = [...file.subarray(found.palette + k * 4, found.palette + k * 4 + 4)];
    const now = rgba(k, 0);
    assert.deepEqual(now.slice(0, 3), was.slice(0, 3));
    assert.ok(Math.abs(now[3]! - was[3]!) <= 8, `sprite pixel ${k}`);
    if (was[3] === 0) assert.equal(now[3], 0);
  }
});

test("a cell that isn't empty is left alone", () => {
  assert.match(String(drawCardArt(sheet(), [{ ...HOURGLASS, at: [0, 0] }])), /isn't empty/);
});
