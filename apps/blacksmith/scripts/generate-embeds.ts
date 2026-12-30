/**
 * Files that link embeds (Discord and others) read, written into public/embed/
 * (git-ignored; runs in `pnpm build` before `next build`):
 *
 * - icons/<type>-<tint>.png: 180px thumbnails, the site's in-game icon sprite
 *   tinted the way the site tints it (multiply), in the site's blue card frame
 *   and its patterned fill. Monster categories get their icon on the scroll,
 *   as on the monster page, and monsters their portrait (no longer linked,
 *   kept for embeds shared before the cards). See embedIcon() in
 *   src/lib/seo.ts. Items get icons/item-<icon>-<color>.png, one per icon and
 *   colour an item uses (itemEmbedIcon()), which Mossie's /item
 *   replies show too.
 * - cards/monsters/<slug>.png: each monster page's large preview card, its
 *   portrait, status thresholds, hitzone table and quest star levels in the site's card frame. See
 *   src/lib/monster-card.ts.
 * - oembed/<route>.json: each detail page's oEmbed file, which gives Discord
 *   the line above the title ("Rarity 10 Long Sword"). See oembedJson().
 * - set-data.json: every armor piece and decoration a set share code can
 *   name, which the Cloudflare Worker reads to give shared sets their own
 *   embeds. See src/lib/set-embed.ts. Needs the /data bundles, so this runs
 *   after scripts/generate-data.ts.
 * - set-card.json: what the Worker draws a shared set's card image with
 *   (src/lib/set-card.ts): the site's card frame at the card's size
 *   (scripts/lib/card-frame.png, tiled) and the icons it uses, tinted and
 *   scaled, as data: URIs.
 * - online-card-assets.json: what the Worker draws the online server's card
 *   with (src/lib/online-card.ts).
 */
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { getArmorParams, getArmorPieces } from "../src/lib/armor";
import { WEAPON_TYPES } from "../src/lib/constants";
import { getDecorations } from "../src/lib/decorations";
import { getMonsterCategories, getMonsters } from "../src/lib/monsters";
import { getHuntStars } from "../src/lib/quests-data";
import {
  EMBED_ICON_TINTS,
  EMBED_ICON_TYPES,
  armorAuthor,
  decorationAuthor,
  monsterAuthor,
  oembedJson,
  oembedPath,
  weaponAuthor,
  type EmbedAuthor,
} from "../src/lib/seo";
import { buildCodecTables } from "../src/lib/set-codec";
import {
  CARD,
  cardSpriteSources,
  SET_CARD_ASSETS_PATH,
  SPRITE_SCALE,
  type CardAssets,
  type CardSprites,
} from "../src/lib/set-card";
import { SET_EMBED_DATA_PATH, setEmbedData } from "../src/lib/set-embed";
import { CARD_FONT, CARD_FONT_PATH } from "../src/lib/card-tree";
import {
  MONSTER_CARD_PORTRAIT_SCALE,
  MONSTER_CARD_SCROLL_SCALE,
  MONSTER_CARD_SPRITE_SCALE,
  MONSTER_CARD_SPRITES,
  monsterCardPath,
  monsterCardTree,
  type MonsterCardSprites,
} from "../src/lib/monster-card";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import satori from "satori";
import type { ReactNode } from "react";
import { getWeapons } from "../src/lib/weapons";
import {
  DETAIL_CARD_ASSETS_PATH,
  DETAIL_CARD_KINDS,
  detailCardDataPath,
  type DetailCardAssets,
} from "../src/lib/detail-card";
import { buildDetailCardData, detailCardSpriteNames } from "../src/lib/detail-card-data";
import { GEM_COLORS } from "../src/lib/embed-format";
import {
  ONLINE_CARD,
  ONLINE_CARD_ASSETS_PATH,
  ONLINE_FRAME,
  ONLINE_SPRITE,
  ONLINE_TICKET,
  type OnlineCardAssets,
} from "../src/lib/online-card";
import { slugify } from "../src/lib/slug";
import { DATA_DIR } from "../src/lib/paths";
import { readData } from "game-data";
import { readSetSearchData } from "./lib/set-data";

const publicDir = path.join(process.cwd(), "public");
const outDir = path.join(publicDir, "embed");

const SIZE = 180;
/** Room inside the frame for the sprite, in pixels. */
const INNER = 140;
/** The largest scale: weapon and armour sprites (26px) draw at 5×. */
const MAX_SCALE = 5;

const hexToRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Source-over of a straight-alpha RGBA colour onto another. */
function over(top: number[], under: number[]): number[] {
  const a = top[3] + under[3] * (1 - top[3]);
  if (a === 0) return [0, 0, 0, 0];
  const rgb = [0, 1, 2].map((c) => (top[c] * top[3] + under[c] * under[3] * (1 - top[3])) / a);
  return [...rgb, a];
}

interface Sprite {
  data: Buffer;
  width: number;
  height: number;
}

/** A sprite as raw RGBA, cropped to its visible pixels so it centres on what's drawn. */
async function loadSprite(file: string): Promise<Sprite> {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let [x0, y0, x1, y1] = [info.width, info.height, -1, -1];
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] === 0) continue;
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
  }
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  const cropped = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    data.copy(
      cropped,
      y * width * 4,
      ((y + y0) * info.width + x0) * 4,
      ((y + y0) * info.width + x1 + 1) * 4,
    );
  }
  return { data: cropped, width, height };
}

/**
 * One thumbnail: the sprite at the largest whole scale that fits, centred in
 * the frame, multiplied by `tint` (the site's mix-blend-mode: multiply; white
 * leaves full-colour sprites as they are).
 */
async function drawIcon(
  frame: Buffer,
  sprite: Sprite,
  tint: number[],
  file: string,
  maxScale = MAX_SCALE,
) {
  const scale = Math.min(maxScale, Math.floor(INNER / Math.max(sprite.width, sprite.height)));
  const left = Math.floor((SIZE - sprite.width * scale) / 2);
  const top = Math.floor((SIZE - sprite.height * scale) / 2);
  const out = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const o = (y * SIZE + x) * 4;
      let px = [frame[o], frame[o + 1], frame[o + 2], frame[o + 3] / 255];
      const sx = Math.floor((x - left) / scale);
      const sy = Math.floor((y - top) / scale);
      if (x >= left && y >= top && sx < sprite.width && sy < sprite.height) {
        const i = (sy * sprite.width + sx) * 4;
        const tinted = [0, 1, 2].map((c) => (sprite.data[i + c] * tint[c]) / 255);
        px = over([...tinted, sprite.data[i + 3] / 255], px);
      }
      out[o] = Math.round(px[0]);
      out[o + 1] = Math.round(px[1]);
      out[o + 2] = Math.round(px[2]);
      out[o + 3] = Math.round(px[3] * 255);
    }
  }
  await sharp(out, { raw: { width: SIZE, height: SIZE, channels: 4 } })
    .png({ palette: true })
    .toFile(file);
}

/** The scroll (public/images/scroll.png, 49×32) at 4×, and portraits (32–40px) at 3× on it. */
const SCROLL_SCALE = 4;
const PORTRAIT_SCALE = 3;

/** A monster portrait centred on the scroll, like the portrait on the monster page. */
async function drawOnScroll(name: string, file: string) {
  await (await scrolled(name, SCROLL_SCALE, PORTRAIT_SCALE)).toFile(file);
}

/** The portrait `name` on the scroll, the scroll at `scale` and the portrait at `portraitScale`. */
async function scrolled(name: string, scale: number, portraitScale: number) {
  const scroll = sharp(path.join(publicDir, "images/scroll.png"));
  const { width = 0, height = 0 } = await scroll.metadata();
  const portrait = sharp(path.join(publicDir, "images/monsters", `${name}.png`));
  const size = await portrait.metadata();
  const w = (size.width ?? 0) * portraitScale;
  const h = (size.height ?? 0) * portraitScale;
  const W = width * scale;
  const H = height * scale;
  return scroll
    .resize(W, H, { kernel: "nearest" })
    .composite([
      {
        input: await portrait.resize(w, h, { kernel: "nearest" }).toBuffer(),
        left: Math.floor((W - w) / 2),
        top: Math.floor((H - h) / 2),
      },
    ])
    .png({ palette: true });
}

async function writeIcons() {
  // scripts/lib/embed-frame.png is the site's blue card frame (the
  // card-frame-blue utility in globals.css, with its patterned fill) drawn by
  // the browser at 180px, on a transparent background.
  const frame = await sharp(path.join(process.cwd(), "scripts/lib/embed-frame.png"))
    .ensureAlpha()
    .raw()
    .toBuffer();

  const dir = path.join(outDir, "icons");
  fs.mkdirSync(dir, { recursive: true });
  let count = 0;

  // Weapons, armour and decorations: one per tint.
  for (const type of EMBED_ICON_TYPES) {
    const sprite = await loadSprite(path.join(publicDir, "images", `${type}.png`));
    for (const [name, hex] of Object.entries(EMBED_ICON_TINTS)) {
      const tint = hex ? hexToRgb(hex) : [255, 255, 255];
      await drawIcon(frame, sprite, tint, path.join(dir, `${type}-${name}.png`));
      count++;
    }
  }

  // Items: each icon in each colour an item uses (item-<icon>-<color>.png),
  // the 16px sprites at 8x. Mossie's /item replies show them too.
  const { colors, items } = readData<{
    colors: string[];
    items: { icon?: number; color?: number; placeholder?: boolean }[];
  }>(DATA_DIR, "items.json");
  const combos = new Set(
    items.flatMap((i) =>
      !i.placeholder && i.icon !== undefined && i.color !== undefined
        ? [`${i.icon}-${i.color}`]
        : [],
    ),
  );
  for (const combo of combos) {
    const [icon, color] = combo.split("-").map(Number);
    const sprite = await loadSprite(path.join(publicDir, "images", `item-${icon}.png`));
    await drawIcon(
      frame,
      sprite,
      hexToRgb(colors[color!] ?? "#ffffff"),
      path.join(dir, `item-${combo}.png`),
      8,
    );
    count++;
  }

  // Monster categories: their icon on the scroll. Monster pages now use
  // cards (writeMonsterCards), but their old thumbnails (the portrait on the
  // scroll) stay, so embeds shared before the cards keep their image.
  for (const category of getMonsterCategories()) {
    await drawOnScroll(category, path.join(dir, `monster-${category}.png`));
    count++;
    for (const m of getMonsters(category)) {
      if (!fs.existsSync(path.join(publicDir, "images/monsters", `${m.slug}.png`))) continue;
      await drawOnScroll(m.slug, path.join(dir, `monster-${m.slug}.png`));
      count++;
    }
  }
  return count;
}

function writeOembed(route: string, author: EmbedAuthor) {
  const file = path.join(publicDir, oembedPath(route));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(oembedJson(author)));
}

function writeOembeds() {
  let count = 0;
  for (const type of WEAPON_TYPES) {
    for (const w of getWeapons(type)) {
      writeOembed(`/blacksmith/${type}/${w.slug}/`, weaponAuthor(w));
      count++;
    }
  }
  for (const { slot, rank } of getArmorParams()) {
    for (const p of getArmorPieces(slot, rank)) {
      writeOembed(`/armorsmith/${slot}/${rank}/${p.slug}/`, armorAuthor(p));
      count++;
    }
  }
  for (const d of getDecorations()) {
    writeOembed(`/decorations/${d.slug}/`, decorationAuthor(d));
    count++;
  }
  for (const category of getMonsterCategories()) {
    for (const m of getMonsters(category)) {
      writeOembed(`/monsters/${category}/${m.slug}/`, monsterAuthor(category));
      count++;
    }
  }
  return count;
}

/** A sprite multiplied by `tint` (as the site tints icons), at SPRITE_SCALE, as a data: URI. */
async function tintedSprite(file: string, hex: string | undefined): Promise<string> {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (hex) {
    const tint = hexToRgb(hex);
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 3; c++) data[i + c] = Math.round((data[i + c] * tint[c]) / 255);
    }
  }
  const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .resize(info.width * SPRITE_SCALE, info.height * SPRITE_SCALE, { kernel: "nearest" })
    .png({ palette: true })
    .toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/**
 * The site's card frame, drawn `width`×`height` by repeating its middle
 * strips. scripts/lib/card-frame.png is the card-frame utility's border image
 * in globals.css (160×80, 24px slices top and bottom, 32px at the sides, with
 * its fill). The size must be a whole number of strips, so no tile is cut.
 */
async function drawFrame(
  width: number,
  height: number,
  { art: name, top, side }: { art: string; top: number; side: number } = {
    art: "card-frame",
    top: CARD.frameTop,
    side: CARD.frameSide,
  },
): Promise<Buffer> {
  const file = path.join(process.cwd(), `scripts/lib/${name}.png`);
  const { data: art, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const midX = info.width - 2 * side;
  const midY = info.height - 2 * top;
  if ((width - 2 * side) % midX || (height - 2 * top) % midY) {
    throw new Error(`A ${width}×${height} frame would cut its ${midX}×${midY} strips`);
  }
  const pick = (v: number, size: number, edge: number, mid: number, artSize: number) =>
    v < edge ? v : v >= size - edge ? v - (size - artSize) : edge + ((v - edge) % mid);
  const out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = pick(y, height, top, midY, info.height);
    for (let x = 0; x < width; x++) {
      const sx = pick(x, width, side, midX, info.width);
      art.copy(
        out,
        (y * width + x) * 4,
        (sy * info.width + sx) * 4,
        (sy * info.width + sx + 1) * 4,
      );
    }
  }
  return sharp(out, { raw: { width, height, channels: 4 } })
    .png({ palette: true })
    .toBuffer();
}

/** The set card's frame and sprites. */
async function writeSetCard() {
  const frame = await drawFrame(CARD.width, CARD.height);
  const sprites: CardSprites = {};
  for (const { name, file, tint } of cardSpriteSources()) {
    sprites[name] = await tintedSprite(path.join(publicDir, "images", file), tint);
  }
  const assets: CardAssets = {
    frame: `data:image/png;base64,${frame.toString("base64")}`,
    sprites,
  };
  fs.writeFileSync(path.join(publicDir, SET_CARD_ASSETS_PATH), JSON.stringify(assets));
  return Object.keys(sprites).length;
}

/** The pieces and decorations share codes name, for the Worker's set embeds. */
function writeSetData() {
  const { data, ids } = readSetSearchData(path.join(publicDir, "data"));
  const tables = buildCodecTables(data, ids);
  const { version } = JSON.parse(
    fs.readFileSync(path.join(publicDir, "data", "data-manifest.json"), "utf-8"),
  ) as { version: string };
  const embedData = setEmbedData(data, tables, version);
  fs.writeFileSync(path.join(publicDir, SET_EMBED_DATA_PATH), JSON.stringify(embedData));
  return Object.keys(embedData.pieces).length + Object.keys(embedData.decorations).length;
}

const dataUri = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;

/** Each monster's link-preview card (src/lib/monster-card.ts), drawn as the Worker draws set cards. */
async function writeMonsterCards() {
  await initWasm(fs.readFileSync(require.resolve("@resvg/resvg-wasm/index_bg.wasm")));
  const fonts = [
    {
      name: CARD_FONT,
      data: fs.readFileSync(path.join(publicDir, CARD_FONT_PATH)),
      weight: 400 as const,
      style: "normal" as const,
    },
  ];
  const frame = dataUri(await drawFrame(CARD.width, CARD.height));
  const sprites = {} as MonsterCardSprites;
  for (const name of MONSTER_CARD_SPRITES) {
    const file = sharp(path.join(publicDir, "images", `${name}.png`));
    const { width = 0, height = 0 } = await file.metadata();
    const scale = name.startsWith("crown") ? 1 : MONSTER_CARD_SPRITE_SCALE;
    sprites[name] = dataUri(
      await file
        .resize(width * scale, height * scale, { kernel: "nearest" })
        .png()
        .toBuffer(),
    );
  }
  let count = 0;
  for (const category of getMonsterCategories()) {
    for (const m of getMonsters(category)) {
      const own = fs.existsSync(path.join(publicDir, "images/monsters", `${m.slug}.png`));
      const portrait = await scrolled(
        own ? m.slug : category,
        MONSTER_CARD_SCROLL_SCALE,
        MONSTER_CARD_PORTRAIT_SCALE,
      );
      const tree = monsterCardTree(
        m,
        getHuntStars(m.name),
        frame,
        dataUri(await portrait.toBuffer()),
        sprites,
      );
      const svg = await satori(tree as unknown as ReactNode, {
        width: CARD.width,
        height: CARD.height,
        fonts,
      });
      const file = path.join(publicDir, monsterCardPath(m.slug));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const png = new Resvg(svg).render().asPng();
      await sharp(png).png({ palette: true }).toFile(file);
      count++;
    }
  }
  return count;
}

/**
 * What the Worker draws weapon, item and drops cards from (src/lib/detail-card.ts):
 * each kind's contents, and the frame and sprites the cards name.
 */
async function writeDetailCards() {
  const data = buildDetailCardData();
  for (const kind of DETAIL_CARD_KINDS) {
    const file = path.join(publicDir, detailCardDataPath(kind));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data[kind]));
  }
  const sprites: DetailCardAssets["sprites"] = {};
  for (const name of detailCardSpriteNames(data)) {
    // A material's sprite is its icon and gem colour ("claw-yellow"); the
    // rest are the image of that name.
    const [, base, color] = name.match(/^(.*)-([a-z]+)$/) ?? [];
    const tinted = base && color && (color === "plain" || GEM_COLORS[color]);
    const file = path.join(publicDir, "images", `${tinted ? base : name}.png`);
    if (!fs.existsSync(file)) continue;
    sprites[name] = await tintedSprite(
      file,
      tinted && color !== "plain" ? GEM_COLORS[color] : undefined,
    );
  }
  const assets: DetailCardAssets = {
    frame: dataUri(await drawFrame(CARD.width, CARD.height)),
    sprites,
  };
  fs.writeFileSync(path.join(publicDir, DETAIL_CARD_ASSETS_PATH), JSON.stringify(assets));
  return (
    Object.keys(data.weapons).length +
    Object.keys(data.items).length +
    Object.keys(data.drops).length
  );
}

/**
 * What the Worker draws the online server's card from (src/lib/online-card.ts): the
 * site's background in the teal frame (scripts/lib/card-frame-teal.png, the
 * card-frame-teal utility's border image), and a sprite for each monster a quest
 * is for. The background ends under the frame's solid part, so the notches at
 * its sides stay clear.
 */
async function writeOnlineCard() {
  const { width, height } = ONLINE_CARD;
  const { slice, scale } = ONLINE_FRAME;
  const art = await drawFrame(width / scale, height / scale, {
    ...{ art: "card-frame-teal", top: slice, side: slice },
  });
  const frame = await sharp(art).resize(width, height, { kernel: "nearest" }).png().toBuffer();
  const inset = 10 * scale;
  const background = await sharp(path.join(publicDir, "images/bg.webp"))
    .resize(width - 2 * inset, height, { fit: "cover" })
    .png()
    .toBuffer();
  const clear = { r: 0, g: 0, b: 0, alpha: 0 };
  const whole = await sharp({ create: { width, height, channels: 4, background: clear } })
    .composite([{ input: background, left: inset, top: 0 }, { input: frame }])
    .png({ palette: true })
    .toBuffer();
  const sprite = async (file: string, size: number) =>
    dataUri(
      await sharp(path.join(publicDir, "images", file))
        .resize(size, size, { kernel: "nearest" })
        .png({ palette: true })
        .toBuffer(),
    );
  const monsters: OnlineCardAssets["monsters"] = {};
  const { monster } = readData<{ monster: Record<string, string> }>(DATA_DIR, "strings", "en.json");
  for (const [id, name] of Object.entries(monster)) {
    const file = `monsters/${slugify(name)}.png`;
    if (fs.existsSync(path.join(publicDir, "images", file)))
      monsters[id] = await sprite(file, ONLINE_SPRITE);
  }
  const assets: OnlineCardAssets = {
    ...{ frame: dataUri(whole), ticket: await sprite("ticket.png", ONLINE_TICKET), monsters },
  };
  fs.writeFileSync(path.join(publicDir, ONLINE_CARD_ASSETS_PATH), JSON.stringify(assets));
  return Object.keys(monsters).length;
}

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  const icons = await writeIcons();
  const oembeds = writeOembeds();
  const setEntries = writeSetData();
  const cardSprites = await writeSetCard();
  const monsterCards = await writeMonsterCards();
  const detailCards = await writeDetailCards();
  const onlineSprites = await writeOnlineCard();
  console.log(
    `Wrote ${icons} embed icons, ${oembeds} oEmbed files, set data for ${setEntries} pieces and decorations, the set card with ${cardSprites} sprites, ${monsterCards} monster cards, data for ${detailCards} weapon, item and drops cards and the online card's ${onlineSprites} monsters to public/embed/`,
  );
}

main();
