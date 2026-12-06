import type { Metadata, Viewport } from "next";
import {
  ELEMENT_EMOJI,
  element,
  lines,
  rankLabel,
  signed,
  SITE_NAME,
  slotGlyphs,
  THEME_COLOR,
  titleCase,
} from "./embed-format";
import { CARD } from "./card-tree";
import { questHubLabel, questStarLevel } from "./quests";
import type { ArmorPiece, Decoration, Monster, Weapon } from "./types";

export {
  EMBED_ICON_TINTS,
  EMBED_ICON_TYPES,
  embedIcon,
  itemEmbedIcon,
  rankLabel,
  SITE_NAME,
  THEME_COLOR,
  tintFor,
  titleCase,
  weaponTreeTitle,
} from "./embed-format";

/**
 * Absolute base for metadata URLs. NEXT_PUBLIC_SITE_URL overrides it for a
 * build served elsewhere (a preview), so its embeds load that build's icons
 * and oEmbed files rather than production's.
 */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://mhfu.vallode.com";
export const SITE_DESCRIPTION =
  "Monster Hunter Freedom Unite database: weapon trees, armor, monster hitzones and drops, quests, items, an armor set builder and a damage calculator.";
/** Thumbnail for pages without a better one. */
export const DEFAULT_IMAGE = {
  url: "/images/favicons/felyne-icon-512.png",
  width: 512,
  height: 512,
};

/**
 * The line Discord shows above an embed's title, from the page's oEmbed file:
 * what the item is, linking to its list.
 */
export interface EmbedAuthor {
  name: string;
  /** Route path of the list page, e.g. "/blacksmith/long-sword/". */
  path: string;
}

/** Where a page's oEmbed file lives: "/blacksmith/x/y/" → "/embed/oembed/blacksmith/x/y.json". */
export const oembedPath = (path: string): string => `/embed/oembed${path.replace(/\/$/, "")}.json`;

/** The oEmbed file for a page: a "link" response carrying the author line. */
export function oembedJson(author: EmbedAuthor) {
  return {
    version: "1.0",
    type: "link",
    provider_name: SITE_NAME,
    provider_url: `${SITE_URL}/`,
    author_name: author.name,
    author_url: new URL(author.path, SITE_URL).href,
  };
}

/** Monster category thumbnails are the category icon on the scroll (49×32 at 4×). */
const SCROLL_ICON = { width: 196, height: 128 };

/** A monster category's embed thumbnail: its icon on the scroll. */
export const monsterCategoryEmbedIcon = (category: string) => ({
  url: `/embed/icons/monster-${category}.png`,
  ...SCROLL_ICON,
});

/** Sharpness colours in order: red, orange, yellow, green, blue, white, purple. */
const SHARPNESS_EMOJI = ["🟥", "🟧", "🟨", "🟩", "🟦", "⬜", "🟪"];
/** The game's bar holds 45 points of sharpness; one emoji per 3 points fills 15. */
const SHARPNESS_CELLS = 15;
const SHARPNESS_PER_CELL = 3;

/**
 * Sharpness as a row of coloured squares, with ⬛ for the empty end of the
 * bar. Every colour the weapon has gets at least one square.
 */
export function sharpnessEmoji(values: (string | number)[]): string {
  let total = 0;
  let drawn = 0;
  let bar = "";
  values.forEach((v, i) => {
    const points = Number(v);
    if (!(points > 0)) return;
    total += points;
    const upTo = Math.max(drawn + 1, Math.round(total / SHARPNESS_PER_CELL));
    bar += SHARPNESS_EMOJI[i].repeat(upTo - drawn);
    drawn = upTo;
  });
  return bar + "⬛".repeat(Math.max(0, SHARPNESS_CELLS - drawn));
}

/** Title, description and the Open Graph / Twitter tags that repeat them. */
export function pageMetadata({
  title,
  description,
  path,
  image,
  card,
  oembed,
}: {
  /** The bare name, e.g. "Golden Serpentblade"; the site name is added to the tab title. */
  title: string;
  description: string;
  /** Route path, e.g. "/blacksmith/great-sword/". Resolved against metadataBase. */
  path: string;
  /** Thumbnail shown beside the embed text; defaults to the felyne. */
  image?: { url: string; width?: number; height?: number };
  /**
   * A large preview card (card-tree.ts, drawn by scripts/generate-embeds.ts)
   * shown under the embed text instead of the thumbnail beside it, with its
   * contents in words as the alt text.
   */
  card?: { url: string; alt: string };
  /** Link the page's oEmbed file (see oembedPath), which adds the line above the title. */
  oembed?: boolean;
}): Metadata {
  const images = card
    ? [{ url: card.url, width: CARD.width, height: CARD.height, alt: card.alt }]
    : [image ?? DEFAULT_IMAGE];
  return {
    title: `${title} — ${SITE_NAME}`,
    description,
    alternates: {
      canonical: path,
      ...(oembed && { types: { "application/json+oembed": oembedPath(path) } }),
    },
    // A page-level openGraph replaces the layout's wholesale, so repeat the site fields.
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_US",
      url: path,
      title,
      description,
      images,
    },
    // "summary" shows the small icon beside the text, which suits the icon-sized images;
    // "summary_large_image" the card under it.
    twitter: { card: card ? "summary_large_image" : "summary", title, description, images },
  };
}

/** Embed accent: the item's rarity colour, else the site green. */
export function accentViewport(color?: string): Viewport {
  return { themeColor: color ?? THEME_COLOR };
}

const rarityPrefix = (rarity?: number | string | null) => (rarity ? `Rarity ${rarity} ` : "");

/** "Rarity 10 Long Sword", linking to the long sword tree. */
export const weaponAuthor = (w: Weapon): EmbedAuthor => ({
  name: `${rarityPrefix(w.rarity)}${titleCase(w.type)}`,
  path: `/blacksmith/${w.type}/`,
});

/** The stats under the title; the type and rarity are in the author line above it. */
export function weaponDescription(w: Weapon): string {
  const affinity = w.affinity && w.affinity !== "0%" ? w.affinity.replace(/^(\d)/, "+$1") : "";
  const stats = [
    w.attack ? `Attack ${w.attack}` : "",
    ...(w.elements ?? []).map((e) => `${element(e.name)} ${e.attack}`),
    affinity && `Affinity ${affinity.replace("-", "−")}`,
    `Slots ${slotGlyphs(w.slots)}`,
  ].filter(Boolean);

  return lines(
    stats.join(" · "),
    w.sharpness && `${sharpnessEmoji(w.sharpness)} Sharpness`,
    w.sharpness_plus && `${sharpnessEmoji(w.sharpness_plus)} Sharpness +1`,
  );
}

/** "Rarity 9 G-Rank Helmet · Gunner", linking to that slot and rank. */
export const armorAuthor = (p: ArmorPiece): EmbedAuthor => ({
  name: [
    `${rarityPrefix(p.rarity)}${rankLabel(p.rank)} ${titleCase(p.type)}`.trim(),
    p.hunter_type && p.hunter_type !== "Blademaster/Gunner" ? p.hunter_type : "",
  ]
    .filter(Boolean)
    .join(" · "),
  path: `/armorsmith/${p.type}/${p.rank}/`,
});

export function armorDescription(p: ArmorPiece): string {
  const stats = [
    p.defence !== undefined ? `Defense ${p.defence}` : "",
    `Slots ${slotGlyphs(p.slots)}`,
  ].filter(Boolean);

  const res = (
    [
      ["Fire", p.fire_res],
      ["Water", p.water_res],
      ["Thunder", p.thunder_res],
      ["Ice", p.ice_res],
      ["Dragon", p.dragon_res],
    ] as const
  )
    .filter(([, v]) => v !== undefined)
    .map(([n, v]) => `${ELEMENT_EMOJI[n]}${signed(v!)}`)
    .join(" ");

  return lines(
    stats.join(" · "),
    p.skills?.length &&
      `Skills: ${p.skills.map((s) => `${s.name} ${signed(s.amount)}`).join(", ")}`,
    res && `Resist ${res}`,
  );
}

/** "Flying Wyvern", linking to that category. */
export const monsterAuthor = (category: string): EmbedAuthor => ({
  name: titleCase(category),
  path: `/monsters/${category}/`,
});

export function monsterDescription(m: Monster): string {
  return m.description || `${m.name} — ${titleCase(m.type)} in Monster Hunter Freedom Unite.`;
}

/** "Rarity 5 Decoration", linking to the decoration list. */
export const decorationAuthor = (d: Decoration): EmbedAuthor => ({
  name: `${rarityPrefix(d.rarity)}Decoration`,
  path: "/decorations/",
});

export function decorationDescription(d: Decoration): string {
  return lines(
    d.slots ? `Uses ${slotGlyphs(d.slots).replace(/—/g, "")}` : "",
    d.skills?.length && `Skills: ${d.skills.map((s) => s.replace(/ -(\d)/, " −$1")).join(", ")}`,
  );
}

/** "Village ★3 quest in Monster Hunter Freedom Unite: Hunt a Yian Kut-Ku." */
export function questDescription(q: { hub: string; stars: number; goal: string | null }): string {
  const { g, stars } = questStarLevel(q.hub, q.stars);
  const quest = `${questHubLabel(q.hub)} ${g ? "G★" : "★"}${stars} quest in Monster Hunter Freedom Unite`;
  const goal = q.goal?.replace(/\s+/g, " ").trim().replace(/\.$/, "");
  return goal ? `${quest}: ${goal}.` : `${quest}.`;
}

export function itemDescription(name: string): string {
  return `Where to get ${name} in Monster Hunter Freedom Unite: the monster carves, breaks, captures and quest rewards that give it, best chance first.`;
}
