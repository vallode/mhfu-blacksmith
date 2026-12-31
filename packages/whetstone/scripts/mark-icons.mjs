// Writes blob/mark-icons.h: the hunter marks' icons, from assets/marks/ (see
// its README.md for where each comes from), as one sprite sheet the PSP's GE
// draws from: 4 bits a pixel, with a palette of 16 colours a mark.
//
//   node scripts/mark-icons.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SIZE, iconRects } from "./icon-rects.mjs";

// Each mark gets a dark 1 px outline, so it reads over bright backgrounds
// (the hall's torches), which makes it 2 px bigger than the icon's square.
const OUTLINE = "141414";
const MARK_SIZE = SIZE + 2;

// A mark's number is its place here, from 1 (0 is no mark).
const MARKS = ["early-tester", "hall-regular", "team", "bug-hunter"];

// The sizes a mark is drawn at, in sixteenths of its own: a village name's
// glyphs' widths (village-ghosts.c's TAG_GLYPH_W down to TAG_LEAST, even ones only).
const SIZES = [16, 14, 12, 10];

const SHEET_W = 128; // a power of two, as the GE wants; so is the height
const BLOCK_W = 64; // a mark's sizes side by side
const GAP = 1; // clear pixels between them
const COLOURS = 15; // a mark's, the outline's among them; the palette's first is clear
// How far apart (of 255, in any channel) two of a mark's colours may be to become one when it has too many.
const CLOSE = 8;

/** The first of `width` pixels that shows the whole mark's pixel `at` or one past it: both ends are kept. */
const shrunk = (at, width) =>
  Math.floor((at * (width - 1) - ((width - 1) >> 1) + MARK_SIZE - 2) / (MARK_SIZE - 1));

/** The mark `width` pixels wide, as rows of colours; its outline goes on last, a pixel at least, so none of it is lost. */
function drawn(rects, width) {
  const rows = Array.from({ length: width }, () => Array(width).fill(null));
  for (const outline of [false, true]) {
    for (const r of rects.filter(({ c }) => (c === OUTLINE) === outline)) {
      const [x, y] = [shrunk(r.x, width), shrunk(r.y, width)];
      const least = outline ? 1 : 0;
      const w = Math.max(shrunk(r.x + r.w, width) - x, least);
      const h = Math.max(shrunk(r.y + r.h, width) - y, least);
      for (let j = y; j < y + h; j++) rows[j].fill(r.c, x, x + w);
    }
  }
  return rows;
}

const channels = (c) => [...Buffer.from(c, "hex")];
const apart = (a, b) => Math.max(...channels(a).map((v, k) => Math.abs(v - channels(b)[k])));

/** The colours to draw instead of others, so that no more than COLOURS are left: the closest two become the commoner. */
function merged(name, rects) {
  const count = new Map();
  for (const { c, w, h } of rects) count.set(c, (count.get(c) ?? 0) + w * h);
  const instead = new Map();
  while (count.size > COLOURS) {
    const all = [...count.keys()];
    const pairs = all.flatMap((a, k) => all.slice(k + 1).map((b) => [a, b]));
    const [a, b] = pairs.reduce((best, p) => (apart(...p) < apart(...best) ? p : best));
    if (apart(a, b) > CLOSE)
      throw new Error(`${name}.png has too many colours: ${COLOURS - 1} at most, and an outline.`);
    // The outline's colour stays: drawn() tells the outline by it.
    const [keep, drop] =
      a === OUTLINE || (b !== OUTLINE && count.get(a) >= count.get(b)) ? [a, b] : [b, a];
    for (const [from, to] of instead) if (to === drop) instead.set(from, keep);
    instead.set(drop, keep);
    count.set(keep, count.get(keep) + count.get(drop));
    count.delete(drop);
  }
  return instead;
}

const blocksAcross = SHEET_W / BLOCK_W;
const used = Math.ceil(MARKS.length / blocksAcross) * (MARK_SIZE + GAP);
const sheetH = 2 ** Math.ceil(Math.log2(used));
const sheet = Buffer.alloc((SHEET_W * sheetH) / 2);
const palettes = [];
const cells = [];
for (const [n, name] of MARKS.entries()) {
  const file = fileURLToPath(new URL(`../assets/marks/${name}.png`, import.meta.url));
  let rects = await iconRects(file, { size: MARK_SIZE, outline: OUTLINE });
  const instead = merged(name, rects);
  rects = rects.map((r) => ({ ...r, c: instead.get(r.c) ?? r.c }));
  const colours = [...new Set([OUTLINE, ...rects.map((r) => r.c)])];
  // Clear is the outline's colour with no alpha: were it ever smoothed, no other would show at the edge.
  palettes.push([`0x00${OUTLINE}`, ...colours.map((c) => `0xff${bgr(c)}`)]);
  let u = (n % blocksAcross) * BLOCK_W;
  const v = Math.floor(n / blocksAcross) * (MARK_SIZE + GAP);
  for (const size of SIZES) {
    const width = Math.floor((MARK_SIZE * size + 8) / 16);
    drawn(rects, width).forEach((row, y) =>
      row.forEach((c, x) => {
        const at = (v + y) * SHEET_W + u + x;
        // Two pixels a byte, the left one in its low half.
        if (c) sheet[at >> 1] |= (colours.indexOf(c) + 1) << ((at & 1) * 4);
      }),
    );
    cells.push(`{${u}, ${v}, ${width}}`);
    u += width + GAP;
  }
}

/** RRGGBB as the GE's palette has it, red in the low byte. */
function bgr(c) {
  return c.slice(4) + c.slice(2, 4) + c.slice(0, 2);
}

const lines = (all, per) =>
  Array.from(
    { length: Math.ceil(all.length / per) },
    (_, k) => `  ${all.slice(k * per, (k + 1) * per).join(", ")},`,
  ).join("\n");
writeFileSync(
  new URL("../blob/mark-icons.h", import.meta.url),
  `/* Written by scripts/mark-icons.mjs; don't edit. */
#define MARK_SIZE ${MARK_SIZE}
#define MARKS ${MARKS.length}
/* The sizes each mark is on the sheet at: the whole one, then each ${SIZES[0] - SIZES[1]} sixteenths smaller. */
#define MARK_SIZES ${SIZES.length}
#define MARK_STEP ${SIZES[0] - SIZES[1]}
#define MARK_SHEET_W ${SHEET_W}
#define MARK_SHEET_LOG2 0x${((Math.log2(sheetH) << 8) | Math.log2(SHEET_W)).toString(16)} /* its height's and width's powers of two */
struct mark_cell {
  u8 u, v, size;
};
static const struct mark_cell mark_cells[MARKS][MARK_SIZES] = {
${MARKS.map((name, k) => `  {${cells.slice(k * SIZES.length, (k + 1) * SIZES.length).join(", ")}}, /* ${name} */`).join("\n")}
};
static const u32 mark_palettes[MARKS][16] __attribute__((aligned(16))) = {
${palettes.map((p) => `  {${p.join(", ")}},`).join("\n")}
};
static const u8 mark_sheet[] __attribute__((aligned(16))) = {
${lines([...sheet].map(String), 32)}
};
`,
);
console.log(`${SHEET_W} x ${sheetH}, ${sheet.length + MARKS.length * 64} bytes`);
