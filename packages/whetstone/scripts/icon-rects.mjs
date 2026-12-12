// A 16x16 sprite as the rectangles of one colour that make it up, for blob
// code that draws icons with the HUD's fills (scripts/bestiary-icons.mjs,
// scripts/mark-icons.mjs).
import sharp from "sharp";

export const SIZE = 16;

/** The sprite's rectangles, a smaller sprite in the middle of the square. */
export async function iconRects(file) {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const left = (SIZE - info.width) >> 1;
  const top = (SIZE - info.height) >> 1;
  const colour = (x, y) => {
    const at = (y * info.width + x) * 4;
    return data[at + 3] < 128 ? null : data.toString("hex", at, at + 3);
  };
  const out = [];
  let open = new Map(); // "x,w,colour" -> the rectangle reaching the row above
  for (let y = 0; y < info.height; y++) {
    const next = new Map();
    for (let x = 0; x < info.width;) {
      const c = colour(x, y);
      let end = x + 1;
      while (end < info.width && colour(end, y) === c) end++;
      if (c) {
        const key = `${x},${end - x},${c}`;
        let rect = open.get(key);
        if (rect) rect.h++;
        else out.push((rect = { x: x + left, y: y + top, w: end - x, h: 1, c }));
        next.set(key, rect);
      }
      x = end;
    }
    open = next;
  }
  return out;
}

/** C lines for an array of `{x, y, w, h, rgb}` rectangles, a comment before each icon. */
export function rectLines(names, icons) {
  return icons.flatMap((icon, k) => [
    `  /* ${names[k]} */`,
    ...icon.map((r) => `  {${r.x}, ${r.y}, ${r.w}, ${r.h}, 0x${r.c}},`),
  ]);
}
