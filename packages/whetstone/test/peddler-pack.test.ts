import assert from "node:assert/strict";
import { test } from "node:test";
import {
  splitStraps,
  STRAP_COLORS,
  STITCH_COLUMN,
  strapParts,
  STRAPS,
  tintEntries,
} from "../src/patches/peddler-pack.js";
import { channels, closest } from "./colour-vision.js";

const inStraps = (at: number) =>
  at % 64 >= STRAPS.left &&
  at % 64 < STRAPS.right &&
  at >> 6 >= STRAPS.top &&
  at >> 6 < STRAPS.bottom;

test("peddler straps: they get palette entries of their own, and only those are tinted", () => {
  // Every entry in use, and the straps sharing 20 of them with the rest.
  const palette = Buffer.alloc(512);
  for (let i = 0; i < 256; i++) palette.writeUInt16LE(0x8000 | (i * 97), i * 2);
  const pixels = Buffer.from(
    [...Array(4096).keys()].map((at) => (inStraps(at) ? at % 20 : at % 256)),
  );
  const before = Buffer.from(pixels);
  const original = Buffer.from(palette);
  const straps = splitStraps(pixels, palette);
  const strapSet = new Set(straps);
  assert.equal(straps.length, 20);
  pixels.forEach((index, at) => {
    assert.equal(strapSet.has(index), inStraps(at), `texel ${at}`);
    // The straps look as they did.
    if (inStraps(at))
      assert.equal(palette.readUInt16LE(index * 2), original.readUInt16LE(before[at]! * 2));
  });
  const red = tintEntries(palette, pixels, straps, STRAP_COLORS[1]);
  for (let i = 0; i < 256; i++) {
    if (strapSet.has(i)) assert.equal(red.readUInt16LE(i * 2) & 0x8000, 0x8000);
    else assert.equal(red.readUInt16LE(i * 2), palette.readUInt16LE(i * 2));
  }
});

test("peddler straps: the weave's parts are told apart by color and column", () => {
  const palette = Buffer.alloc(512);
  const colour = (r: number, g: number, b: number) => 0x8000 | (b << 10) | (g << 5) | r;
  [colour(31, 15, 14), colour(6, 18, 17), colour(0, 19, 27)].forEach((c, i) =>
    palette.writeUInt16LE(c, i * 2),
  );
  const pixels = Buffer.alloc(4096, 1);
  pixels[64 + STITCH_COLUMN] = 2;
  pixels[64 + STRAPS.left] = 0;
  assert.deepEqual(
    [...strapParts(palette, pixels, [0, 1, 2]).values()],
    ["edge", "band", "stitch"],
  );
});

test("peddler straps: no two stocks' bands look alike, color blind or not", () => {
  const bands = Object.fromEntries(STRAP_COLORS.map((c) => [c.name, channels(c.band)]));
  const { distance, pair } = closest(bands, ["normal", "protan", "deutan", "tritan"]);
  assert.ok(distance >= 12, `${pair}: ${distance.toFixed(1)}`);
});
