/** The Dire monsters' scars (`blob/dire.c`, `src/patches/dire.ts`): docs/dire.md. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { DISC_PAGE_OBJECTS } from "../src/blob/disc-page-object.js";
import { DIRE_DATA } from "../src/dire-data.js";
import { fnv1a } from "../src/hash.js";
import { direObjects, direPages } from "../src/patches/dire.js";
import { DISC_PAGE_BYTES } from "../src/patches/disc-page.js";
import { BLOB, bootBlob } from "./game.js";

const TEXELS = 128 * 128;
const PEEK = 0x1000;
const EM = 9;
const MONSTERS = 0x09c121b0;
const MANAGER = 0x09c10f20;
const [ONE, TWO] = [0x090bdfd0, 0x090c5940];
const IS_DIRE = 0x09a14000; // elite.c's rf_elite_slot
const [TEXTURE, PALETTE] = [0x09200000, 0x09210000];
const [LEFT_MESH, RIGHT_MESH, FACE] = [0x09300000, 0x09300200, 0x09300400];
const LIST = 0x09100000;
const [CALL, BEGIN, END] = [0x0a000000, 0x00d12e01, 0x00d12e02];
const VTYPE = 0x322 | (1 << 11) | (1 << 14); // two weights
const STRIP = 0x04040004;

/** Every texel is number 1, but the peeked word and three at 300 to 302, which the scar takes as number 200. */
const plain = Buffer.alloc(TEXELS, 1);
plain.writeUInt32LE(0x04030201, PEEK);
const scarred = Buffer.from(plain).fill(200, 300, 303);
const HIDE = 0xff112233;
const [OF_LEFT, OF_RIGHT, OF_PATCH] = [0x00000000, 0xff0000aa, 0xff0000bb];

/** `cut`: its face's draw is made again too, of two triangles. `from`: 16s its patch's corners count from. */
function page(checksum = fnv1a(plain), cut = false, from = 0) {
  const runs = [255, 0, 45, 3, 200, 200, 200];
  const head = Buffer.alloc(16);
  head.writeUInt32LE(plain.readUInt32LE(PEEK), 0);
  head.writeUInt32LE(checksum, 4);
  head.writeUInt32LE(fnv1a(scarred), 8);
  head.writeUInt16LE(runs.length, 12);
  head.writeUInt8(1, 14);
  head.writeUInt8(0b111, 15);
  const colours = Buffer.alloc(16);
  [HIDE, OF_LEFT, OF_RIGHT, OF_PATCH].forEach((c, k) => colours.writeUInt32LE(c, k * 4));
  const patch = Buffer.alloc(24);
  patch.writeUInt32LE(VTYPE, 0);
  patch.writeUInt32LE(STRIP, 4);
  [50, 7, 8].forEach((c, k) => patch.writeInt16LE(c, 8 + k * 2));
  Buffer.from([3, from << 2, 0, 1, 2, 3, 2, 1, 3]).copy(patch, 14);
  const again = Buffer.alloc(28);
  patch.copy(again, 0, 0, 20);
  Buffer.from([6, 0x80]).copy(again, 14);
  Buffer.from([0, 1, 2, 2, 1, 3]).copy(again, 20);
  return Buffer.concat([Buffer.from([EM, 1, cut ? 2 : 1, 0]), head, colours, Buffer.from([200, ...runs]), ...(cut ? [again] : []), patch]); // prettier-ignore
}

function quest(own = page()) {
  const { index, pages } = direPages([own.toString("base64")]);
  const g = bootBlob({
    objects: [...direObjects(), ...decodeObjects(DISC_PAGE_OBJECTS)],
    externs: { rf_monsters: MONSTERS, rf_elite_slot: IS_DIRE },
    data: { rf_dire_index: index },
    disc: { rf_dire_pages: pages },
  });
  const { cpu } = g;
  const dire = new Set([0]);
  cpu.native.set(IS_DIRE, (c) => Number(dire.has(c.reg[4]!)));
  cpu.setU32(MONSTERS, MANAGER);
  [ONE, TWO].forEach((m, k) => {
    cpu.setU32(MANAGER + 0x1220 + k * 4, m);
    cpu.setU32(m + 0x1e8, EM);
    cpu.setU16(m + 0x2e4, 5);
  });
  // Written past the cache, as the GE reads them.
  for (let at = 0; at < g.blob.image.length + 0x20000; at += 0x10000) cpu.mirror(BLOB + at);
  [TEXTURE, PALETTE].forEach((at) => cpu.mirror(at));
  const load = () => {
    cpu.write(TEXTURE, plain);
    for (let k = 0; k < 256; k++) cpu.setU32(PALETTE + k * 4, 0xff000000 + k);
  };
  load();
  for (const [at, x] of [
    [LEFT_MESH, 90],
    [RIGHT_MESH, -90],
    [FACE, 50],
  ] as const) {
    // prettier-ignore
    [0x14000000, 0x10000000, 0x020000c0, 0x01000040, 0x12000000 | VTYPE, STRIP, 0x0b000000].forEach(
      (w, k) => cpu.setU32(at + k * 4, w),
    );
    [x, 7, 8].forEach((c, k) => cpu.setU16(at + 0x40 + 2 + 8 + k * 2, c & 0xffff));
    [0, 1, 2, 3].forEach((i) => cpu.setU8(at + 0xc0 + i, i));
  }
  /** What a monster's draw is after its scars: each mesh with the palette it's drawn with. */
  const draw = (m = ONE) => {
    const high = (at: number) => ((at >>> 24) & 0xf) << 16;
    const words = [
      0xa0000000 | (TEXTURE & 0xffffff),
      0xa8000000 | high(TEXTURE) | 128,
      0xb0000000 | (PALETTE & 0xffffff),
      0xb1000000 | high(PALETTE),
      0xc4000020,
      0x10000000 | high(LEFT_MESH),
      0x13000000,
      ...[LEFT_MESH, RIGHT_MESH, FACE].map((at) => CALL | (at & 0xffffff)),
      0x01234567,
    ].map((w) => w >>> 0);
    words.forEach((w, k) => cpu.setU32(LIST + k * 4, w));
    const end = cpu.call(g.symbol("rf_dire_drawn"), [m, LIST, LIST + words.length * 4]) >>> 0;
    const out: number[] = [];
    for (let at = LIST; at < end; at += 4) out.push(cpu.u32(at));
    return { words, out };
  };
  /** Number 200 of the palette each draw of `out` is made with. */
  const looks = (out: number[]) => {
    let clut = 0;
    const seen: [string, number][] = [];
    for (const w of out) {
      if (w >>> 24 === 0xb0) clut = w & 0xffffff;
      if (w >>> 24 === 0xb1) clut = (clut | ((w & 0xf0000) << 8)) >>> 0;
      const name = { [LEFT_MESH]: "left", [RIGHT_MESH]: "right", [FACE]: "face" }[
        (w & 0xffffff) | 0x09000000
      ];
      if (w >>> 24 === 0x0a) seen.push([name!, cpu.u32(clut + 800)]);
      if (w >>> 24 === 0x04) seen.push(["patch", cpu.u32(clut + 800)]);
    }
    return seen;
  };
  const frame = (on = 1) => cpu.call(g.symbol("rf_dire_frame"), [on, 5]);
  const has = (k: number) => cpu.call(g.symbol("rf_dire_scarred"), [k, [ONE, TWO][k]!]);
  const texture = () => Buffer.from(Array.from({ length: TEXELS }, (_, k) => cpu.u8(TEXTURE + k)));
  return { cpu, g, dire, load, draw, looks, frame, has, texture };
}

test("each side is drawn with its own look, and a patch over the draw that has both", () => {
  const q = quest();
  assert.equal(q.has(0), 0, "not before its page is read");
  q.frame();
  assert.equal(q.has(0), 1);
  const { words, out } = q.draw();
  assert.ok(q.texture().equals(scarred));
  assert.equal(q.cpu.u32(PALETTE + 800), HIDE, "the game's palette has the hide's colour there");
  assert.deepEqual(q.looks(out), [
    ["left", OF_LEFT],
    ["right", OF_RIGHT],
    ["face", OF_LEFT],
    ["patch", OF_PATCH],
  ]);
  const [begin, end] = [out.indexOf(BEGIN), out.indexOf(END)];
  assert.ok(begin > 0 && end > begin, "marked, for what draws the monster again");
  assert.equal(out.at(-1), words.at(-1), "the commands after it are kept");
  // The patch's indices, a triangle's: over the face's own vertices.
  const patch = out.slice(begin, end);
  const iaddr = patch.findIndex((w) => w >>> 24 === 0x02);
  const corners = (((patch[iaddr - 1]! & 0xf0000) << 8) | (patch[iaddr]! & 0xffffff)) >>> 0;
  assert.deepEqual([0, 1, 2].map((k) => q.cpu.u8(corners + k)), [2, 1, 3]); // prettier-ignore
  assert.ok(patch.includes(0x01000000 | ((FACE + 0x40) & 0xffffff)));
});

test("a draw with something broken off it is made again without it, and its patch still goes over it", () => {
  const q = quest(page(fnv1a(plain), true));
  q.frame();
  const { words, out } = q.draw();
  assert.deepEqual(q.looks(out), [
    ["left", OF_LEFT],
    ["right", OF_RIGHT],
    ["patch", OF_LEFT],
    ["patch", OF_PATCH],
  ]);
  assert.deepEqual(out.filter((w) => w >>> 24 === 0x04), [0x04030006, 0x04030003]); // prettier-ignore
  assert.ok(out.findIndex((w) => w >>> 24 === 0x04) < out.indexOf(BEGIN), "outside the marks, so a wound is on it too"); // prettier-ignore
  assert.equal(out.at(-1), words.at(-1));
});

test("a patch's corners count from further on in a draw of more than 256 vertices", () => {
  const q = quest(page(fnv1a(plain), false, 3));
  q.frame();
  const { out } = q.draw();
  assert.deepEqual(q.looks(out).at(-1), ["patch", OF_PATCH]);
  const patch = out.slice(out.indexOf(BEGIN), out.indexOf(END));
  // A vertex is two weights, two UVs, a normal of 3 bytes and a pad, and a place.
  assert.ok(patch.includes(0x01000000 | ((FACE + 0x40 + 3 * 16 * 16) & 0xffffff)));
});

test("another of its species in the quest isn't scarred", () => {
  const q = quest();
  q.frame();
  assert.deepEqual([q.has(0), q.has(1)], [1, 0]);
  q.dire.clear();
  assert.equal(q.has(0), 0);
});

test("a texture that isn't the one the scars were made for is left alone, for good", () => {
  const q = quest(page(1));
  q.frame();
  const { words, out } = q.draw();
  assert.deepEqual(out, words);
  assert.ok(q.texture().equals(plain));
  assert.equal(q.has(0), 0);
});

test("a texture the game loads again is scarred again, and one scarred already is taken as it is", () => {
  const q = quest();
  q.frame();
  q.draw();
  q.load();
  q.frame();
  assert.equal(q.looks(q.draw().out).length, 4);
  assert.ok(q.texture().equals(scarred));
  // The quest ends and another begins with the texture still there.
  q.frame(0);
  assert.equal(q.has(0), 0);
  q.frame();
  assert.equal(q.looks(q.draw().out).length, 4);
  assert.ok(q.texture().equals(scarred));
});

test("with no Dire monster, nothing is read from the disc", () => {
  const q = quest();
  q.dire.clear();
  q.frame();
  assert.equal(q.g.disc!.reads.length, 0);
});

test("the pages fit the reader, the skins' patches and the texture", () => {
  const { index } = direPages();
  assert.equal(index.length, (DIRE_DATA.length + 1) * 12);
  const species = DIRE_DATA.map((data) => {
    const p = Buffer.from(data, "base64");
    assert.ok(p.length <= DISC_PAGE_BYTES);
    let at = 4;
    let looks = 0;
    for (let t = 0; t < p[1]!; t++) {
      const [runs, entries, bits] = [p.readUInt16LE(at + 12), p[at + 14]!, p[at + 15]!];
      const mine = [0, 1, 2].filter((l) => (bits >> l) & 1).length;
      looks += mine;
      let run = at + 16 + (mine + 1) * entries * 4;
      const numbers = new Set(p.subarray(run, run + entries));
      assert.equal(numbers.size, entries, "each entry is its own");
      run += entries;
      let texel = 0;
      for (const end = run + runs; run < end; run += 2 + p[run + 1]!) texel += p[run]! + p[run + 1]!; // prettier-ignore
      assert.ok(texel <= TEXELS);
      at += 16 + (mine + 1) * entries * 4 + ((entries + runs + 3) & ~3);
    }
    assert.ok(looks <= 6);
    const patches = at;
    for (let k = 0; k < p[2]!; k++) {
      assert.equal(p[at + 14]! % 3, 0, "whole triangles");
      at += (20 + p[at + 14]! + 3) & ~3;
    }
    assert.ok(at - patches <= 2048);
    assert.equal(at, p.length);
    return p[0];
  });
  assert.equal(new Set(species).size, species.length, "a page a species");
});
