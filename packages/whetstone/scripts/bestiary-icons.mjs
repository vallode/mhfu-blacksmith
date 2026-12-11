// Writes blob/bestiary-icons.h: the icons the Bestiary draws for cut, impact
// and shot, from the site's great sword, hammer and light bowgun sprites, each
// as the rectangles of one colour that make it up, since the blob draws them
// with the HUD's fills.
//
//   node scripts/bestiary-icons.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SIZE, iconRects, rectLines } from "./icon-rects.mjs";

// In the order of the hitzone table's first columns.
const ICONS = ["great-sword-mini", "hammer-mini", "light-bowgun-mini"];

const all = [];
for (const name of ICONS) {
  all.push(
    await iconRects(
      fileURLToPath(new URL(`../../../apps/blacksmith/public/images/${name}.png`, import.meta.url)),
    ),
  );
}
const starts = [0];
for (const icon of all) starts.push(starts.at(-1) + icon.length);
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
${rectLines(ICONS, all).join("\n")}
};
`,
);
console.log(all.map((icon, k) => `${ICONS[k]} ${icon.length}`).join(", "), "total", starts.at(-1));
