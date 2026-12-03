import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { locateIndexedImage, swizzle } from "mhfu-extract/src/models/tmh.js";
import { SHEETS, iconsHash, sheetImages } from "../src/patches/button-icons.js";
import {
  CUE_ART,
  CUE_PLACES,
  CUE_SIZE,
  CUE_STRIP,
  drawCueArt,
} from "../src/patches/gather-cue-art.js";

/** A texture set of one 256x256 8-bit swizzled sheet: entry 0 clear, the rest opaque greys. */
function sheetFile(pixels = Buffer.alloc(256 * 256)): Buffer {
  const head = Buffer.alloc(32);
  const palette = Buffer.alloc(16 + 1024);
  palette.writeUInt32LE(palette.length, 0);
  palette.writeUInt32LE(3, 8);
  palette.writeUInt32LE(256, 12);
  for (let i = 1; i < 256; i++) palette.set([i, i, i, 255], 16 + i * 4);
  head.writeUInt32LE(32 + pixels.length + palette.length, 0);
  head.writeUInt32LE(1, 12);
  head.writeUInt32LE(16 + pixels.length, 16);
  head.writeUInt32LE(1, 20);
  head.writeUInt32LE(5, 24);
  head.writeUInt16LE(256, 28);
  head.writeUInt16LE(256, 30);
  const header = Buffer.alloc(16);
  header.write(".TMH0.14", 0, "latin1");
  header.writeUInt32LE(1, 8);
  return Buffer.concat([header, head, swizzle(pixels, 256, 256), palette]);
}

const sheet = (file: Buffer) => [...sheetImages(file)][0]!.image;
const known = (file: Buffer) => ({
  HUD: [
    iconsHash(
      sheet(file),
      SHEETS.find((s) => s.name === "HUD")!,
    ),
  ],
});

test("the art goes in as strips, each with its neighbours' rows above and below", () => {
  const vanilla = sheetFile();
  assert.ok(locateIndexedImage(vanilla, 0));
  const file = Buffer.from(vanilla);
  assert.ok(drawCueArt(vanilla, file, known(vanilla)));
  const drawn = sheet(file);
  CUE_PLACES.forEach(([x, y], strip) => {
    for (let dy = -1; dy <= CUE_STRIP; dy++) {
      const row = CUE_ART[strip * CUE_STRIP + dy] ?? ".".repeat(CUE_SIZE);
      const clear = Array.from({ length: CUE_SIZE }, (_, dx) => drawn.get(x + dx, y + dy) === 0);
      assert.deepEqual(
        clear,
        [...row].map((c) => c === "."),
        `strip ${strip}, row ${dy}`,
      );
    }
  });
  // The art's first colour is the outline's near black.
  const [x, y] = CUE_PLACES[0]!;
  assert.equal(drawn.get(x + CUE_ART[0]!.indexOf("A"), y), 11);
});

test("a sheet it doesn't know, or with a place or its border taken, is left alone", () => {
  const vanilla = sheetFile();
  const other = Buffer.from(vanilla);
  assert.equal(drawCueArt(vanilla, other, { HUD: ["not it"] }), false);
  assert.deepEqual(other, vanilla);

  const [x, y] = CUE_PLACES[2]!;
  const pixels = Buffer.alloc(256 * 256);
  pixels[(y - 1) * 256 + x - 1] = 5;
  const taken = sheetFile(pixels);
  const file = Buffer.from(taken);
  assert.equal(drawCueArt(taken, file, known(taken)), false);
  assert.deepEqual(file, taken);
});

test("the art is square", () => {
  assert.equal(CUE_ART.length, CUE_SIZE);
  assert.equal(CUE_PLACES.length * CUE_STRIP, CUE_SIZE);
  for (const row of CUE_ART) assert.equal(row.length, CUE_SIZE);
});

test("the blob draws the strips from where the art is put", () => {
  const blob = readFileSync(new URL("../blob/perks-gathering.c", import.meta.url), "utf8");
  const places = [...blob.matchAll(/CUE_RECORD\((\d+), (\d+)\)/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);
  assert.deepEqual(places, CUE_PLACES);
});

test("the strips and their borders don't overlap", () => {
  CUE_PLACES.forEach(([x, y], i) =>
    CUE_PLACES.slice(i + 1).forEach(([a, b]) =>
      assert.ok(Math.abs(a - x) >= CUE_SIZE + 1 || Math.abs(b - y) >= CUE_STRIP + 1),
    ),
  );
});
