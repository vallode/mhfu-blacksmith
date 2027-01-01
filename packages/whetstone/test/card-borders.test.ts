import assert from "node:assert/strict";
import { test } from "node:test";
import { readTmh, swizzle } from "mhfu-extract/src/models/tmh.js";
import {
  ART_H,
  ART_W,
  buildCardArt,
  CARD_DESIGNS,
  CELL_H,
  CELL_W,
  findFrame,
} from "../src/patches/card-borders.js";

/** A made-up Guild Card sheet: a colour a piece, other pixels red. */
function sheet(): Buffer {
  const pixels = Buffer.alloc(256 * 256);
  CARD_DESIGNS.forEach(([u, v], design) => {
    for (let y = 0; y < 24; y++)
      for (let x = 0; x < 48; x++)
        pixels[(v + y) * 256 + u + x] = 1 + design * 9 + Math.floor(y / 8) * 3 + Math.floor(x / 16);
  });
  const words = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
  const palette = Array.from({ length: 256 }, (_, k) =>
    k ? 0xff000000 + k * 0x010203 : 0xff0000ff,
  );
  return Buffer.concat([
    Buffer.from(".TMH0.14", "latin1"),
    words(1, 0),
    words(48 + 65536 + 1024, 0, 1, 1),
    words(16 + 65536, 1, 5, 256 | (256 << 16)),
    swizzle(pixels, 256, 256),
    words(16 + 1024, 2, 3, 256),
    words(...palette),
  ]);
}

test("the Guild Card's designs are cut whole, with a clear gap round each", () => {
  const art = buildCardArt(sheet(), null);
  assert.ok(typeof art !== "string", String(art));
  // The game's reader gives up on an image without these tags.
  assert.deepEqual([art.readUInt32LE(0x18), art.readUInt32LE(0x24)], [1, 1]);
  assert.equal(art.readUInt32LE(0x30 + ART_W * ART_H + 4), 2);
  const [image] = readTmh(art);
  assert.deepEqual([image!.width, image!.height], [ART_W, ART_H]);
  for (let y = 0; y < ART_H; y++)
    for (let x = 0; x < ART_W; x++) {
      const design = Math.floor(y / CELL_H) * 2 + Math.floor(x / CELL_W);
      const [dx, dy] = [x % CELL_W, y % CELL_H];
      const inside = design < CARD_DESIGNS.length && dx < 48 && dy < 24;
      const k = 1 + design * 9 + Math.floor(dy / 8) * 3 + Math.floor(dx / 16);
      const want = inside ? 0xff000000 + k * 0x010203 : 0;
      assert.equal(image!.rgba.readUInt32LE((y * ART_W + x) * 4), want, `${x}, ${y}`);
    }
});

test("a sheet that isn't the game's isn't cut up", () => {
  assert.match(String(buildCardArt(sheet())), /aren't the ones this knows/);
  assert.match(String(buildCardArt(Buffer.alloc(64), null)), /isn't the sheet/);
});

test("the frame routine is found through the window's orange entry, past calls out of the code", () => {
  const vaddr = 0x08804000;
  const eboot = Buffer.alloc(0x400);
  const segment = { offset: 0, vaddr, size: eboot.length } as Parameters<typeof findFrame>[1];
  const put = (at: number, word: number) => eboot.writeUInt32LE(word >>> 0, at);
  const to = (op: number, at: number) => ((op << 26) | ((at & 0x0fffffff) >>> 2)) >>> 0;
  put(0x10, to(3, 0x09e00000));
  assert.equal(findFrame(eboot, segment, vaddr), null);
  put(0x20, to(3, vaddr + 0x200));
  put(0x200, to(2, vaddr + 0x300));
  put(0x204, 0x240a0040);
  assert.equal(findFrame(eboot, segment, vaddr), vaddr + 0x300);
});
