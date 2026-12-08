/**
 * The Peddling Granny's strap colors (`village.peddlerStraps`): her backpack's
 * shoulder straps are a color for each of her five stocks, so a player can
 * learn them and see which she has today. The blob code is
 * `blob/peddler-pack.c`, on a call of hook 8 and on the pad hook; this finds
 * the game's addresses per disc and makes the texture and its colors.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - Her stock is a byte at the save's `+0x44BD`, 0 to 4, which picks one of
 *   the five item lists of her shop (EU 0x09A802C0; past 4 reads as 1). A
 *   routine in the EBOOT rolls it again (EU 0x08856B24).
 * - The town reads her model, DATA.BIN file 5388 on EU, into slot 0x11 of its
 *   model loader (EU 0x09ADB410, the loader at the global 0x09A4F0D0). It's a
 *   `.pac` whose third entry is her textures; the sixth of those nine covers
 *   her backpack and nothing else, with a 256-color palette of its own, and
 *   her straps are a corner of it.
 * - The Felyne Granny comes from the same file. Each person in town gets their
 *   own texture descriptors from a setup routine (EU 0x09ADB550, called at
 *   0x09ABB6E4), which the blob follows for the Peddling Granny alone.
 */
import { readPac } from "mhfu-extract/src/models/pac.js";
import { locateIndexedImage, swizzle, unswizzle } from "mhfu-extract/src/models/tmh.js";
import { decodeObjects } from "../blob/link.js";
import { PEDDLER_PACK_OBJECTS } from "../blob/peddler-pack-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import type { HookCall } from "./game-hooks.js";
import { jalTo, jumpTarget, op } from "./mips.js";

/**
 * The stocks' strap weaves, as 0xRRGGBB, in the shop's order. The disc's strap
 * is a teal band with red edge stitching and a line of blue and pale stitches
 * down the middle, so each stock gets three colors in those places. The band
 * is the one the stock is named by: the five stay apart to every vision, by
 * how light they are as much as by hue (`test/peddler-pack.test.ts`), and the
 * edges and stitches are chosen so that whole straps do too, from a distance.
 */
export const STRAP_COLORS = [
  { name: "white", band: 0xf4f4f0, edge: 0xa8c8f0, stitch: 0x70c8e0 },
  { name: "red", band: 0x981008, edge: 0xf07828, stitch: 0xf0b020 },
  { name: "blue", band: 0x2060e0, edge: 0x102060, stitch: 0x80e0f0 },
  { name: "yellow", band: 0xf8d010, edge: 0xc08000, stitch: 0xc02818 },
  { name: "black", band: 0x181820, edge: 0x484850, stitch: 0xc04888 },
] as const;
export type StrapColors = Omit<(typeof STRAP_COLORS)[number], "name">;
type StrapPart = keyof StrapColors;

/** Her textures in the model's `.pac`, and the backpack's among them. */
const TEXTURES_ENTRY = 2;
const BACKPACK_IMAGE = 5;
const SIZE = 64;
/** Where that image has her shoulder straps: texels, the right and bottom ones past it. */
export const STRAPS = { left: 9, top: 1, right: 16, bottom: 32 } as const;
const COLOURS = 256;
/** `paletteFormat` of 16-bit colors with one bit of alpha: red in the low bits. */
const RGBA5551 = 1;

const MISMATCH = "this game's Peddling Granny doesn't match";

/**
 * Finds the town's loader of its five people's models, which adds the first
 * one's file to the person's number (the grannies are the second), the shop's
 * read of her stock, and the one call that sets a person's model up with their
 * `+0x1E8`.
 */
export function findPeddler(
  buf: Buffer,
  base: number,
): { save: number; stock: number; file: number; setup: number; call: number } | null {
  const word = (at: number) => (at + 4 <= buf.length ? buf.readUInt32LE(at) : 0);
  const high = (at: number) => word(at) >>> 16;
  const global = (at: number) => ((word(at) << 16) + ((word(at + 4) << 16) >> 16)) >>> 0;
  const files: number[] = [];
  const stocks: { save: number; stock: number }[] = [];
  const setups: { setup: number; call: number }[] = [];
  for (let at = 0; at + 0x40 <= buf.length; at += 4) {
    // addiu $sp; andi $a0, $a1, 0xff; li $v1, 4; sw $ra; bne; addiu $a1, $a0, 0x10; addiu $v0, $a0, first
    if (
      word(at) === 0x27bdfff0 &&
      word(at + 4) === 0x30a400ff &&
      word(at + 8) === 0x24030004 &&
      word(at + 20) === 0x24850010 &&
      high(at + 24) === 0x2482
    ) {
      files.push((word(at + 24) & 0xffff) + 1);
    }
    // The shop's list: lui; lw $v0; lbu $v0, stock($v0); slti $at, $v0, 5; …; lui; addiu; addu
    if (
      high(at) === 0x3c02 &&
      high(at + 4) === 0x8c42 &&
      high(at + 8) === 0x9042 &&
      word(at + 12) === 0x28410005 &&
      word(at + 24) === 0x24020001 &&
      word(at + 32) === 0x00021880
    ) {
      stocks.push({ save: global(at), stock: word(at + 8) & 0xffff });
    }
    // lbu $a2, 0x1e8($sN); jal setup; move $a1, $sN
    const npc = (word(at) >>> 21) & 31;
    const call = word(at + 4);
    if (
      (word(at) & 0xfc1fffff) >>> 0 === 0x900601e8 &&
      op(call) === 3 &&
      word(at + 8) === ((npc << 21) | 0x2821) >>> 0
    ) {
      const setup = jumpTarget(call, base + at + 4);
      if (call === jalTo(setup)) setups.push({ setup, call: base + at + 4 });
    }
  }
  if (files.length !== 1 || stocks.length !== 1 || setups.length !== 1) return null;
  return { file: files[0]!, ...stocks[0]!, ...setups[0]! };
}

const channels = (c: number) => [c & 31, (c >> 5) & 31, (c >> 10) & 31] as const;

const light = (c: number) => {
  const [r, g, b] = channels(c);
  return 0.3 * r + 0.59 * g + 0.11 * b;
};

const inStraps = (at: number) => {
  const x = at % SIZE;
  const y = Math.floor(at / SIZE);
  return x >= STRAPS.left && x < STRAPS.right && y >= STRAPS.top && y < STRAPS.bottom;
};

/**
 * Gives the straps palette entries of their own, as the backpack's weave uses
 * some of theirs: for each of those, the two closest colors elsewhere become
 * one, and the entry that frees is the straps' copy. Returns the straps'
 * entries. `pixels` (one index a texel, row by row) and `palette` change.
 */
export function splitStraps(pixels: Buffer, palette: Buffer): number[] {
  const straps = new Set<number>();
  const rest = new Set<number>();
  pixels.forEach((index, at) => (inStraps(at) ? straps : rest).add(index));
  const colour = (index: number) => palette.readUInt16LE(index * 2);
  const distance = (a: number, b: number) => {
    if ((colour(a) ^ colour(b)) & 0x8000) return Infinity;
    const other = channels(colour(b));
    return channels(colour(a)).reduce((sum, c, k) => sum + (c - other[k]!) ** 2, 0);
  };
  const shared = [...straps].filter((index) => rest.has(index));
  const free = [...Array(COLOURS).keys()].filter((i) => !straps.has(i) && !rest.has(i));
  while (free.length < shared.length) {
    const others = [...rest].filter((index) => !straps.has(index));
    let best: [number, number] | null = null;
    let nearest = Infinity;
    for (const [k, keep] of others.entries()) {
      for (const drop of others.slice(k + 1)) {
        const d = distance(keep, drop);
        if (d < nearest) [nearest, best] = [d, [keep, drop]];
      }
    }
    if (!best) throw new Error("the backpack's palette has no colors to merge");
    const [keep, drop] = best;
    pixels.forEach((index, at) => {
      if (index === drop) pixels[at] = keep;
    });
    rest.delete(drop);
    free.push(drop);
  }
  for (const index of shared) {
    const copy = free.pop()!;
    palette.writeUInt16LE(colour(index), copy * 2);
    pixels.forEach((value, at) => {
      if (value === index && inStraps(at)) pixels[at] = copy;
    });
    straps.delete(index);
    straps.add(copy);
  }
  return [...straps];
}

/** The straps' middle column of texels: the line of blue and pale stitches. */
export const STITCH_COLUMN = 12;

/**
 * Which part of the weave each of the straps' entries draws: the middle
 * stitches by where it's mostly used, then the edge stitching by its red.
 */
export function strapParts(
  palette: Buffer,
  pixels: Buffer,
  entries: readonly number[],
): Map<number, StrapPart> {
  return new Map(
    entries.map((index) => {
      let used = 0;
      let middle = 0;
      pixels.forEach((value, at) => {
        if (value !== index) return;
        used++;
        if (at % SIZE === STITCH_COLUMN) middle++;
      });
      const [r, g, b] = channels(palette.readUInt16LE(index * 2));
      const red = r > g + 3 && r > b + 3;
      return [index, middle * 2 > used ? "stitch" : red ? "edge" : "band"];
    }),
  );
}

/**
 * A 16-bit palette with the straps' `entries` in a stock's colors, each part
 * of the weave in its own, every entry keeping its alpha and how light it is
 * among its part's.
 */
export function tintEntries(
  palette: Buffer,
  pixels: Buffer,
  entries: readonly number[],
  colors: StrapColors,
): Buffer {
  const parts = strapParts(palette, pixels, entries);
  const sums = { band: [0, 0], edge: [0, 0], stitch: [0, 0] };
  for (const index of pixels) {
    const part = parts.get(index);
    if (!part) continue;
    sums[part][0]! += light(palette.readUInt16LE(index * 2));
    sums[part][1]!++;
  }
  const out = Buffer.from(palette);
  for (const [index, part] of parts) {
    const colour = palette.readUInt16LE(index * 2);
    const [sum, count] = sums[part];
    const tone = light(colour) / (sum! / count! || 1);
    const rgb = colors[part];
    const target = [rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff].map((c) => (c * 31) / 255);
    const [r, g, b] = target.map((c) =>
      Math.round(tone <= 1 ? c * tone : c + (31 - c) * Math.min(1, (tone - 1) * 0.6)),
    );
    out.writeUInt16LE((colour & 0x8000) | (b! << 10) | (g! << 5) | r!, index * 2);
  }
  return out;
}

/**
 * `rf_peddler_pack`: u16 file, u16 stock, u32 palette, u32 pixels, then the
 * backpack's pixels (swizzled, as the file has them) and the five palettes.
 */
export function peddlerData(model: Buffer, file: number, stock: number): Buffer | null {
  const textures = readPac(model)[TEXTURES_ENTRY]?.data;
  const image = textures && locateIndexedImage(textures, BACKPACK_IMAGE);
  if (!textures || !image || image.paletteFormat !== RGBA5551) return null;
  if (image.width !== SIZE || image.height !== SIZE || !image.swizzled) return null;
  const palette = Buffer.from(textures.subarray(image.palette, image.palette + COLOURS * 2));
  const pixels = unswizzle(textures.subarray(image.pixels, image.pixels + SIZE * SIZE), SIZE, SIZE);
  const straps = splitStraps(pixels, palette);
  const header = Buffer.alloc(12);
  header.writeUInt16LE(file, 0);
  header.writeUInt16LE(stock, 2);
  header.writeUInt32LE(image.palette, 4);
  header.writeUInt32LE(image.pixels, 8);
  return Buffer.concat([
    header,
    swizzle(pixels, SIZE, SIZE),
    ...STRAP_COLORS.map((c) => tintEntries(palette, pixels, straps, c)),
  ]);
}

export function preparePeddlerPack(
  game: Pick<GameData, "lobbyTask" | "dataBin">,
): { externs: Record<string, number>; data: Record<string, Buffer>; calls: HookCall[] } | string {
  const { reader, loadBase } = game.lobbyTask.ovl;
  const found = findPeddler(reader.buf, loadBase);
  if (!found || found.file >= game.dataBin.fileCount) return MISMATCH;
  const data = peddlerData(game.dataBin.read(found.file), found.file, found.stock);
  if (!data) return MISMATCH;
  return {
    externs: { rf_peddler_setup: found.setup, rf_peddler_save: found.save },
    data: { rf_peddler_pack: data },
    calls: [{ call: found.call, target: found.setup, overlay: game.lobbyTask }],
  };
}

export const peddlerPackObjects = () => decodeObjects(PEDDLER_PACK_OBJECTS);

const COLOR_LIST = STRAP_COLORS.map((c, k) => `${c.name} ${k + 1}`).join(", ");

export const peddlerPackReport = (): Report => ({
  title: "Peddling Granny's straps",
  notes: [
    `The Peddling Granny's backpack straps are a color for the stock she has: ${COLOR_LIST}.`,
  ],
  lines: [],
  summary: "Peddling Granny's straps: colored by her stock",
});

export const peddlerPack: LoaderFeature = {
  title: "Peddling Granny's straps",
  on: (settings) => settings["village.peddlerStraps"],
  prepare: ({ game }) => {
    const found = preparePeddlerPack(game);
    if (typeof found === "string") return found;
    return { ...found, objects: peddlerPackObjects(), report: peddlerPackReport() };
  },
};
