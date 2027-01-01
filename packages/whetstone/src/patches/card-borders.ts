/**
 * The borders photo mode's gear card can have (`blob/photo-card.c`): the
 * game's own frames.
 *
 * - `frame(hud, x, y, w, h, alpha, [t2] sprite)` (EU 0x0882DCB0) draws a frame
 *   from nine 16x8 sprites in a row in the HUD's sprite table: the corners,
 *   and the edges and the middle, repeated between them. `window` (hud-text.ts)
 *   gets to it through two entries that load `sprite`: 64 for its styles 0 and
 *   2 (orange, notched), 158 for 1 and 3 (striped). Its style 4 (green
 *   squares) has a routine of its own, and the game's code draws 469 (blue)
 *   too. All of those are on the sheet that's always loaded.
 * - The Guild Card's seven designs are frames of the same kind: 295, 304, 313,
 *   322, 331, 447 and 456 (the table at EU 0x089B81F8, by the card's `+0x98`),
 *   on the first image of `cockpit/guild.tmh`, resident set 13. The game loads it in
 *   town only, and the texture lookup reads address 0 for a set that isn't
 *   loaded: a crash in a quest. So the patch cuts them from the disc's file
 *   into a texture file of the blob's own. 295 is left out: it's 64's
 *   border in another tint.
 */
import { createHash } from "node:crypto";
import { isTmh, locateIndexedImage, swizzle, unswizzle } from "mhfu-extract/src/models/tmh.js";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import type { BlobTable } from "../blob/link.js";
import type { GameData } from "../game/load.js";
import { findResidentSets } from "./button-icons.js";
import { segmentWordsOr0, jumpTarget, type Segment } from "./mips.js";
import { findSpriteExterns } from "./monster-hp.js";

const SHEET = "cockpit/guild.tmh";
const SIZE = 256;

/** The designs on the sheet, in the order of `border_names` (`blob/photo-panel.c`). */
export const CARD_DESIGNS: readonly (readonly [u: number, v: number])[] = [
  [0, 144],
  [0, 168],
  [0, 192],
  [0, 216],
  [96, 232],
  [144, 232],
];
/** A design's size: three rows of three pieces. */
const W = 48;
const H = 24;
/** What the copy comes to as a file: the same on every disc. */
const ART_SHA1 = "40fc61cd2920cd81ad23606a7c493fc01edfd7a1";

/**
 * The copy's image, and the cell each design has in it, two across. A design's
 * pieces lie together as on the sheet, with a clear gap round them, as a
 * bigger screen's texture filter takes in the pixels beside a piece.
 */
export const ART_W = 128;
export const ART_H = 128;
export const CELL_W = 64;
export const CELL_H = 32;
const HEADER = 16;
const PIXELS_AT = HEADER * 3;
const PALETTE_AT = PIXELS_AT + ART_W * ART_H;
const COLOURS = 256;
export const ART_BYTES = PALETTE_AT + HEADER + COLOURS * 4;

const RGBA8888 = 3;
const INDEXED_8 = 5;
/** The tags before an image's pixels and its palette; the game's reader checks both. */
const PIXELS_TAG = 1;
const PALETTE_TAG = 2;

/**
 * The designs as a texture file of one image, cut from the Guild
 * Card's sheet; or why not. 8-bit, as the routine that repeats an edge steps
 * from piece to piece in 8-bit blocks.
 */
export function buildCardArt(file: Buffer, sha1: string | null = ART_SHA1): Buffer | string {
  const found = isTmh(file) ? locateIndexedImage(file, 0) : null;
  if (
    !found?.swizzled ||
    found.paletteFormat !== RGBA8888 ||
    found.width !== SIZE ||
    found.height !== SIZE
  )
    return `${SHEET} isn't the sheet this knows`;
  const pixels = unswizzle(file.subarray(found.pixels, found.pixels + SIZE * SIZE), SIZE, SIZE);
  const art = Buffer.alloc(ART_BYTES);
  const words = (at: number, values: readonly number[]) =>
    values.forEach((value, k) => art.writeUInt32LE(value, at + k * 4));
  art.write(".TMH0.14", "latin1");
  words(8, [1]);
  words(HEADER, [ART_BYTES - HEADER, 0, 1, 1]);
  words(HEADER * 2, [HEADER + ART_W * ART_H, PIXELS_TAG, INDEXED_8, ART_W | (ART_H << 16)]);
  words(PALETTE_AT, [HEADER + COLOURS * 4, PALETTE_TAG, RGBA8888, COLOURS]);
  // Only the colours used, after a clear one: FUComplete's own art on the sheet changed others.
  const palette: number[] = [0];
  const flat = Buffer.alloc(ART_W * ART_H);
  CARD_DESIGNS.forEach(([u, v], design) => {
    const corner = (design >> 1) * CELL_H * ART_W + (design & 1) * CELL_W;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const pixel = pixels[(v + y) * SIZE + u + x]!;
        const colour = file.readUInt32LE(found.palette + pixel * 4);
        const index = palette.indexOf(colour);
        flat[corner + y * ART_W + x] = index < 0 ? palette.push(colour) - 1 : index;
      }
  });
  swizzle(flat, ART_W, ART_H).copy(art, PIXELS_AT);
  words(PALETTE_AT + HEADER, palette);
  if (sha1 && createHash("sha1").update(art).digest("hex") !== sha1)
    return `${SHEET}'s Guild Card designs aren't the ones this knows`;
  return art;
}

const JAL = 3;
const J = 2;
const WINDOW_WORDS = 0x100 / 4;
/** `addiu $t2, $zero, 64`: the orange frame's first sprite. */
const ORANGE = 0x240a0040;

/** The frame routine, through `window`'s entry for its style 0; or null. */
export function findFrame(eboot: Buffer, segment: Segment, window: number): number | null {
  const at32 = segmentWordsOr0(eboot, segment);
  for (let k = 0; k < WINDOW_WORDS; k++) {
    const at = window + k * 4;
    if (at32(at) >>> 26 !== JAL) continue;
    const entry = jumpTarget(at32(at), at);
    if (at32(entry) >>> 26 === J && at32(entry + 4) === ORANGE)
      return jumpTarget(at32(entry), entry);
  }
  return null;
}

export interface CardBorders {
  externs: Record<string, number>;
  data: Record<string, BlobTable>;
  /** Why the Guild Card's designs aren't among them. */
  missing: string | null;
}

/** What the gear card's borders are drawn with, or why there are none but the window's. */
export function findCardBorders(
  game: GameData,
  segment: Segment,
  window: number,
): CardBorders | string {
  const eboot = game.eboot!;
  const frame = findFrame(eboot, segment, window);
  if (frame == null) return "this EBOOT's window code doesn't match";
  const hud = { rf_photo_frame: frame };
  const without = (missing: string): CardBorders => ({ externs: hud, data: {}, missing });
  const sprites = findSpriteExterns(eboot, segment);
  const sets = findResidentSets(eboot, segment);
  if (!sprites || sets == null) return without("this EBOOT's texture code doesn't match");
  const index = [...loadFileList(game.region)].find(([, name]) => name === SHEET)?.[0];
  if (index === undefined || index >= game.dataBin.fileCount)
    return without(`this disc's ${SHEET} isn't known`);
  const art = buildCardArt(game.dataBin.read(index));
  if (typeof art === "string") return without(art);
  return {
    externs: { ...hud, rf_photo_sprites: sprites.rf_hud_sprites, rf_photo_sets: sets },
    // The GE reads a texture from a multiple of 16; the blob rounds the table's address up.
    data: { rf_photo_card_art: (at) => Buffer.concat([Buffer.alloc(-at & 15), art]) },
    missing: null,
  };
}
