/** Two pictures of one scene: how much changed, and both side by side. */
import { existsSync } from "node:fs";
import sharp from "sharp";

const WIDTH = 480;
const HEIGHT = 272;
/** How far a colour must move, of 255, to count: less can't be seen. */
const VISIBLE = 24;
const GAP = 8;
const HEADER = 26;

export interface Change {
  /** Of the picture's points, how many changed, 0 to 1. */
  share: number;
  /** What holds them all. */
  box: { left: number; top: number; width: number; height: number } | null;
}

const pixels = (file: string) => sharp(file).removeAlpha().raw().toBuffer();

export async function changeBetween(before: string, after: string): Promise<Change> {
  const [a, b] = await Promise.all([pixels(before), pixels(after)]);
  let count = 0;
  let [left, top, right, bottom] = [WIDTH, HEIGHT, -1, -1];
  for (let at = 0; at < WIDTH * HEIGHT; at++) {
    const far = [0, 1, 2].some((c) => Math.abs(a[at * 3 + c]! - b[at * 3 + c]!) > VISIBLE);
    if (!far) continue;
    count++;
    const [x, y] = [at % WIDTH, Math.floor(at / WIDTH)];
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const box = count ? { left, top, width: right - left + 1, height: bottom - top + 1 } : null;
  return { share: count / (WIDTH * HEIGHT), box };
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Before on the left and after on the right, twice the size, under the scene's name. */
export async function sideBySide(
  name: string,
  before: string,
  after: string,
  out: string,
): Promise<void> {
  const [w, h] = [WIDTH * 2, HEIGHT * 2];
  const width = w * 2 + GAP;
  const big = async (file: string) =>
    existsSync(file) ? sharp(file).resize(w, h, { kernel: "nearest" }).png().toBuffer() : null;
  const missing = (x: number) =>
    `<text x="${x + w / 2}" y="${HEADER + h / 2}" text-anchor="middle" font-size="22">Not reached on this build</text>`;
  const [left, right] = await Promise.all([big(before), big(after)]);
  const label = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h + HEADER}" fill="#eee" font-family="Helvetica, Arial, sans-serif" font-size="16">
      <text x="8" y="19">Before: ${escape(name)}</text>
      <text x="${w + GAP + 8}" y="19">After</text>
      ${left ? "" : missing(0)}${right ? "" : missing(w + GAP)}
    </svg>`,
  );
  await sharp({ create: { width, height: h + HEADER, channels: 3, background: "#1c1c1c" } })
    .composite([
      ...(left ? [{ input: left, left: 0, top: HEADER }] : []),
      ...(right ? [{ input: right, left: w + GAP, top: HEADER }] : []),
      { input: label, left: 0, top: 0 },
    ])
    .png()
    .toFile(out);
}

/** Many pictures small on one sheet, each with its name. */
export async function sheet(
  pictures: { name: string; file: string }[],
  out: string,
): Promise<void> {
  const [w, h, across] = [WIDTH, HEIGHT, 4];
  const cell = { w: w + GAP, h: h + HEADER };
  const rows = Math.ceil(pictures.length / across);
  const [width, height] = [cell.w * Math.min(across, pictures.length), cell.h * rows];
  const place = (k: number) => ({
    left: (k % across) * cell.w,
    top: Math.floor(k / across) * cell.h,
  });
  const names = pictures.map(({ name }, k) => {
    const { left, top } = place(k);
    return `<text x="${left + 6}" y="${top + 18}">${escape(name)}</text>`;
  });
  await sharp({ create: { width, height, channels: 3, background: "#1c1c1c" } })
    .composite([
      ...pictures.map(({ file }, k) => {
        const { left, top } = place(k);
        return { input: file, left, top: top + HEADER };
      }),
      {
        input: Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" fill="#eee" font-family="Helvetica, Arial, sans-serif" font-size="15">${names.join("")}</svg>`,
        ),
        left: 0,
        top: 0,
      },
    ])
    .png()
    .toFile(out);
}
