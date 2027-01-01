/**
 * The dashboard's look (dashboard.ts), borrowed from the MHFU Blacksmith site
 * as the Whetstone site borrows it (apps/whetstone/build.mjs): the design
 * tokens of its @theme block, its in-game frames, its font and background,
 * and the few game sprites the dashboard shows. The server ships as one file
 * and the dashboard asks it for nothing else, so they're inlined, as one CSS
 * block: an @font-face and a :root rule of custom properties, the sprites as
 * --sprite-<name> and the frames as --image-<utility>.
 *
 * The bundle (scripts/build.ts) reads them once and writes them in as
 * DASHBOARD_LOOK; run from source (tsx: the tests, `pnpm start`), they're
 * read from the sites' files as this module loads.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The sprites the dashboard shows, by name: files in the site's public/, or the Whetstone site's own. */
export const SPRITES: Record<string, string> = {
  // The Whetstone site's logomark: the game's Whetstone item sprite in its yellow.
  whetstone: "whetstone:whetstone-icon.png",
  // The panels' titles.
  star: "images/star.png",
  helmet: "images/helmet.png",
  note: "images/note.png",
  // What a hunter hunts with.
  ...Object.fromEntries(
    [
      ...["great-sword", "long-sword", "sword-and-shield", "dual-blades", "hammer", "hunting-horn"],
      ...["lance", "gunlance", "light-bowgun", "heavy-bowgun", "bow"],
    ].map((name) => [name, `images/${name}.png`]),
  ),
  // The game's cursor, by the chosen tab and range.
  arrow: "images/arrow.png",
  loading: "images/loading.gif",
  bg: "images/bg.webp",
};

/** The site's frames: its @utility rules whose border-image the dashboard draws. */
const FRAMES = ["card-frame", "card-frame-teal"];

const FONT = "fonts/biz-udgothic-latin-400-normal.woff2";

const TYPES: Record<string, string> = {
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  woff2: "font/woff2",
};

/** A file as a data: URL. */
function dataUrl(file: string): string {
  const type = TYPES[file.slice(file.lastIndexOf(".") + 1)];
  if (!type) throw new Error(`No type for ${file}`);
  return `data:${type};base64,${readFileSync(file).toString("base64")}`;
}

/** The text inside the braces of the block that starts at `at` (the first "{" after it), without nested blocks. */
function blockBody(css: string, at: number): string {
  let i = css.indexOf("{", at);
  if (i < 0) throw new Error("A block with no body");
  let depth = 0;
  let out = "";
  for (; i < css.length; i++) {
    const c = css[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return out;
    else if (depth === 1) out += c;
  }
  throw new Error("A block that doesn't end");
}

/** The site's design tokens: every custom property declared directly in its @theme block. */
export function themeTokens(css: string): Map<string, string> {
  const at = css.search(/@theme\b/);
  if (at < 0) throw new Error("Couldn't find the @theme block in globals.css");
  const body = blockBody(css, at);
  const tokens = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(m[1]!, m[2]!.replace(/\s+/g, " ").trim());
  }
  if (!tokens.has("--color-stat"))
    throw new Error("The @theme block in globals.css has no colour tokens");
  return tokens;
}

/** The border-image of one of the site's @utility rules. */
export function utilityImage(css: string, name: string): string {
  const at = css.search(new RegExp(`@utility\\s+${name}\\s*\\{`));
  if (at < 0) throw new Error(`Couldn't find @utility ${name} in globals.css`);
  const url = /border-image-source:\s*url\(\s*["']?(data:image\/png;base64,[^"')]+)/.exec(
    blockBody(css, at),
  )?.[1];
  if (!url) throw new Error(`Couldn't find the image of @utility ${name} in globals.css`);
  return url;
}

/** The look as CSS, from the sites' files. */
export function siteLook(): string {
  const site = fileURLToPath(new URL("../../blacksmith/", import.meta.url));
  const whetstone = fileURLToPath(new URL("../../whetstone/", import.meta.url));
  // Without its comments, whose words could read as braces or declarations.
  const css = readFileSync(site + "src/app/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const props = [
    ...Array.from(themeTokens(css), ([name, value]) => `${name}:${value}`),
    ...FRAMES.map((name) => `--image-${name}:url("${utilityImage(css, name)}")`),
    ...Object.entries(SPRITES).map(([name, file]) => {
      const path = file.startsWith("whetstone:")
        ? whetstone + file.slice(10)
        : site + "public/" + file;
      return `--sprite-${name}:url("${dataUrl(path)}")`;
    }),
  ];
  return (
    `@font-face{font-family:"BIZ UDGothic";font-style:normal;font-weight:400;font-display:swap;src:url("${dataUrl(site + "public/" + FONT)}") format("woff2")}\n` +
    `:root{${props.join(";")}}`
  );
}

declare const DASHBOARD_LOOK: string | undefined;

/** The look the dashboard is served with. */
export const LOOK: string = typeof DASHBOARD_LOOK === "string" ? DASHBOARD_LOOK : siteLook();
