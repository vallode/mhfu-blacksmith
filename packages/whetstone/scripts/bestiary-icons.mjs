// Writes blob/bestiary-icons.h: the icons the Bestiary draws for cut, impact
// and shot, from the site's great sword, hammer and light bowgun sprites, each
// as the rectangles of one colour that make it up, since the blob draws them
// with the HUD's fills.
//
//   node scripts/bestiary-icons.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

// In the order of the hitzone table's first columns.
const ICONS = ["great-sword-mini", "hammer-mini", "light-bowgun-mini"];
const SIZE = 16;

async function rects(name) {
  const file = fileURLToPath(
    new URL(`../../../apps/blacksmith/public/images/${name}.png`, import.meta.url),
  );
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // Smaller sprites sit in the middle of the square.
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

const all = [];
for (const name of ICONS) all.push(await rects(name));
const starts = [0];
for (const icon of all) starts.push(starts.at(-1) + icon.length);
const lines = all.flatMap((icon, k) => [
  `  /* ${ICONS[k]} */`,
  ...icon.map((r) => `  {${r.x}, ${r.y}, ${r.w}, ${r.h}, 0x${r.c}},`),
]);
writeFileSync(
  new URL("../blob/bestiary-icons.h", import.meta.url),
  `/* Written by scripts/bestiary-icons.mjs; don't edit. */
#define ICON_SIZE ${SIZE}
struct icon_rect {
  u8 x, y, w, h;
  u32 rgb;
};
static const u16 icon_starts[] = {${starts.join(", ")}};
static const struct icon_rect icon_rects[] = {
${lines.join("\n")}
};
`,
);
console.log(all.map((icon, k) => `${ICONS[k]} ${icon.length}`).join(", "), "total", starts.at(-1));
