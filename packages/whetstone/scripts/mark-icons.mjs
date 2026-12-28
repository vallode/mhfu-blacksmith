// Writes blob/mark-icons.h: the hunter marks' icons, from assets/marks/ (see
// its README.md for where each comes from), each as the rectangles of one
// colour that make it up, since the blob draws them with the HUD's fills.
//
//   node scripts/mark-icons.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SIZE, iconRects, rectLines } from "./icon-rects.mjs";

// Each mark gets a dark 1 px outline, so it reads over bright backgrounds
// (the hall's torches), which makes it 2 px bigger than the icon's square.
const OUTLINE = "141414";
const MARK_SIZE = SIZE + 2;

// A mark's number is its place here, from 1 (0 is no mark).
const MARKS = ["early-tester", "hall-regular", "team"];

const all = [];
for (const name of MARKS) {
  all.push(
    await iconRects(fileURLToPath(new URL(`../assets/marks/${name}.png`, import.meta.url)), {
      size: MARK_SIZE,
      outline: OUTLINE,
    }),
  );
}
const starts = [0];
for (const icon of all) starts.push(starts.at(-1) + icon.length);
writeFileSync(
  new URL("../blob/mark-icons.h", import.meta.url),
  `/* Written by scripts/mark-icons.mjs; don't edit. */
#define MARK_SIZE ${MARK_SIZE}
#define MARKS ${MARKS.length}
struct mark_rect {
  u8 x, y, w, h;
  u32 rgb;
};
static const u16 mark_starts[] = {${starts.join(", ")}};
static const struct mark_rect mark_rects[] = {
${rectLines(MARKS, all).join("\n")}
};
`,
);
console.log(all.map((icon, k) => `${MARKS[k]} ${icon.length}`).join(", "), "total", starts.at(-1));
