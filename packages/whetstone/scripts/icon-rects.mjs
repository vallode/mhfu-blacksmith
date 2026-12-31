// A 16x16 sprite as the rectangles of one colour that make it up:
// scripts/bestiary-icons.mjs writes them for blob code that draws icons with
// the HUD's fills, scripts/mark-icons.mjs makes its sprite sheet from them.
import sharp from "sharp";

export const SIZE = 16;

/**
 * The sprite's rectangles, a smaller sprite in the middle of a `size` square.
 * With `outline` (an RRGGBB colour), the sprite first gets a 1 px border of
 * it around its shape, beside each pixel it has (not across corners), which
 * makes it 2 px wider and taller.
 */
export async function iconRects(file, { size = SIZE, outline } = {}) {
  let { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (outline) ({ data, info } = outlined(data, info, outline));
  const left = (size - info.width) >> 1;
  const top = (size - info.height) >> 1;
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

/** RGBA pixels with a 1 px border of `rgb` around their shape, on a canvas 2 px bigger each way. */
function outlined(data, info, rgb) {
  const width = info.width + 2;
  const height = info.height + 2;
  const out = Buffer.alloc(width * height * 4);
  const solid = (x, y) =>
    x >= 0 &&
    y >= 0 &&
    x < info.width &&
    y < info.height &&
    data[(y * info.width + x) * 4 + 3] >= 128;
  const colour = Buffer.from(rgb, "hex");
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (solid(x - 1, y - 1))
        data.copy(out, at, ((y - 1) * info.width + x - 1) * 4, ((y - 1) * info.width + x) * 4);
      else if (solid(x - 2, y - 1) || solid(x, y - 1) || solid(x - 1, y - 2) || solid(x - 1, y)) {
        colour.copy(out, at);
        out[at + 3] = 255;
      }
    }
  }
  return { data: out, info: { width, height } };
}

/** C lines for an array of `{x, y, w, h, rgb}` rectangles, a comment before each icon. */
export function rectLines(names, icons) {
  return icons.flatMap((icon, k) => [
    `  /* ${names[k]} */`,
    ...icon.map((r) => `  {${r.x}, ${r.y}, ${r.w}, ${r.h}, 0x${r.c}},`),
  ]);
}
