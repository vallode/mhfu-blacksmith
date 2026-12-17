/**
 * Each release's link-preview picture (og:image), which its patch notes page
 * shows and, for the newest, the list of them too: its version and day, and
 * how many notes it has of each kind, over release-card.jpg (drawn by social-card.mts).
 *
 * A release is made and deployed by a workflow, so build.mjs draws these,
 * with resvg rather than a browser.
 */
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { CHANGE_KINDS } from "whetstone/scripts/changes.js";
import type { ChangeKind, Release } from "whetstone/src/releases.js";
import { escape, longDate } from "./html.js";
import { KIND_ICONS, kindCounts, releaseDay } from "./patch-notes.js";

const web = path.dirname(fileURLToPath(import.meta.url));
const site = path.join(web, "..", "blacksmith", "public");

/** The letter spacing. The font is monospaced: a character is half its size wide, and this. */
const SPACING = 2;
const width = (text: string, size: number) => text.length * (size / 2 + SPACING) - SPACING;

/** What a sprite's tint is multiplied by: the cog is a dark one, lost on the card as it is. */
const GAIN: Record<string, number> = { cog: 1.8 };

const dataUri = (file: string, type: string) =>
  `data:image/${type};base64,${readFileSync(file).toString("base64")}`;

/** The release's card as SVG. `color` gives a site colour token's value ("gem-cyan"). */
export function releaseCardSvg(release: Release, color: (token: string) => string): string {
  const text = (x: number, y: number, size: number, fill: string, body: string) => {
    const at = (dx: number, f: string) =>
      `<text x="${x + dx}" y="${y + dx}" font-size="${size}" fill="${f}" letter-spacing="${SPACING}">${escape(body)}</text>`;
    return at(3, "#000") + at(0, fill); // its shadow, then itself
  };
  const centred = (y: number, size: number, fill: string, body: string) =>
    text((1200 - width(body, size)) / 2, y, size, fill, body);
  const icon = (kind: ChangeKind, x: number) => {
    const { icon, tint } = KIND_ICONS[kind];
    const href = dataUri(path.join(site, "images", `${icon}.png`), "png");
    return `<image href="${href}" x="${x}" y="566" width="44" height="44" image-rendering="optimizeSpeed"${tint ? ` filter="url(#${kind})"` : ""} />`;
  };

  // The site tints its grey sprites by multiplying them by a colour.
  const filters = CHANGE_KINDS.flatMap((kind) => {
    const { icon, tint } = KIND_ICONS[kind];
    if (!tint) return [];
    const rgb = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color(tint));
    if (!rgb) throw new Error(`--color-${tint} isn't a #rrggbb colour`);
    const [r, g, b] = rgb.slice(1).map((c) => (parseInt(c, 16) / 255) * (GAIN[icon] ?? 1));
    return `<filter id="${kind}" color-interpolation-filters="sRGB"><feColorMatrix values="${r} 0 0 0 0 0 ${g} 0 0 0 0 0 ${b} 0 0 0 0 0 1 0" /></filter>`;
  });

  // The counts, in the middle of the foot.
  const [size, sprite, gap] = [36, 58, 64];
  const foot = kindCounts(release);
  const widths = foot.map(({ label }) => sprite + width(label, size));
  let x = (1200 - widths.reduce((sum, w) => sum + w + gap, -gap)) / 2;
  const row = foot.map(({ kind, label }, i) => {
    const out = icon(kind, x) + text(x + sprite, 600, size, "#fff", label);
    x += widths[i]! + gap;
    return out;
  });

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" font-family="BIZ UDGothic">` +
    `<defs>${filters.join("")}</defs>` +
    `<image href="${dataUri(path.join(web, "release-card.jpg"), "jpeg")}" width="1200" height="630" />` +
    centred(262, 120, color("gold"), release.version) +
    centred(324, 40, "#efe9cb", longDate(releaseDay(release.version))) +
    (release.savesCarryOver ? "" : centred(380, 36, color("gem-red"), "Start a new save")) +
    row.join("") +
    `</svg>`
  );
}

let ready: Promise<void> | undefined;

/** The release's card as a JPEG, a fifth the size of a PNG of it. */
export async function releaseCard(
  release: Release,
  color: (token: string) => string,
): Promise<Buffer> {
  ready ??= initWasm(
    readFileSync(createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm")),
  );
  await ready;
  const font = readFileSync(path.join(site, "fonts", "biz-udgothic-latin-400-normal.ttf"));
  const { pixels, width, height } = new Resvg(releaseCardSvg(release, color), {
    font: { fontBuffers: [font], defaultFontFamily: "BIZ UDGothic" },
  }).render();
  return sharp(pixels, { raw: { width, height, channels: 4 } })
    .jpeg({ quality: 90, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

/** The card's alt text: what it says, short. */
export function releaseCardAlt(release: Release): string {
  return `Whetstone ${release.version} patch notes: ${kindCounts(release)
    .map(({ label }) => label)
    .join(", ")}.`;
}
