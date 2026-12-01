/**
 * The 3×3 hitzone grid in a monster's Discord reply: one heat-coloured
 * silhouette per damage type, with that type's best part under it.
 *
 * scripts/generate-embeds.ts draws one per monster at build time (with satori
 * and resvg, like the monster card). The silhouettes themselves come from
 * scripts/lib/hitzone-render.ts, which projects the game's model and hitbox
 * capsules; this file is pure, so the bot's index can import the URL helper.
 */
import { cardShell, COLOR, h, text, type CardNode } from "./card-tree";
import type { HitzoneValues, Monster } from "./types";

/** Bump when the card's look or the renderer's output changes. */
export const HITZONE_CARD_VERSION = 2;

/** Where the build writes a monster's hitzone grid, under public/. */
export const hitzoneCardPath = (slug: string) => `/embed/cards/hitzones/${slug}.png`;

export type DamageType = "cut" | "bash" | "shot" | "fir" | "wtr" | "thn" | "ice" | "drg" | "ko";
export const HITZONE_TYPES: DamageType[] = [
  "cut",
  "bash",
  "shot",
  "fir",
  "wtr",
  "thn",
  "ice",
  "drg",
  "ko",
];

const TYPE_NAMES: Record<DamageType, string> = {
  cut: "Cut",
  bash: "Impact",
  shot: "Shot",
  fir: "Fire",
  wtr: "Water",
  thn: "Thunder",
  ice: "Ice",
  drg: "Dragon",
  ko: "KO",
};

/** The element icons the cells use; the rest are text. */
const TYPE_ICONS: Partial<Record<DamageType, string>> = {
  fir: "fire",
  wtr: "water",
  thn: "thunder",
  ice: "ice",
  drg: "dragon",
};

/** The element sprites the card uses (public/images/<name>.png), as data: URIs by name. */
export const HITZONE_CARD_SPRITES = ["fire", "water", "thunder", "ice", "dragon"] as const;
export type HitzoneCardSprites = Record<(typeof HITZONE_CARD_SPRITES)[number], string>;

const partLabel = (part: string) =>
  part.replace(/(^|[\s/-])([a-z])/g, (_, sep: string, c: string) => sep + c.toUpperCase());

/** The best part for a type, as "Head 80". Conditional rows (a broken chest, a raging head) are left out. */
function bestParts(hitzones: Record<string, HitzoneValues>, type: DamageType): string {
  return (
    Object.entries(hitzones)
      .filter(([name]) => !/-(broken|rage)$/.test(name))
      .map(([name, values]) => [name, Number(values[type] ?? 0)] as const)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 1)
      .map(([name, v]) => `${partLabel(name)} ${v}`)
      .join("") || "—"
  );
}

/** The heat ramp: 0 (grey) through blues and greens to yellow, orange and red. */
const RAMP: { t: number; c: [number, number, number] }[] = [
  { t: 0, c: [74, 79, 90] },
  { t: 0.04, c: [43, 61, 94] },
  { t: 0.12, c: [36, 90, 117] },
  { t: 0.22, c: [42, 125, 112] },
  { t: 0.32, c: [78, 154, 82] },
  { t: 0.42, c: [169, 185, 63] },
  { t: 0.55, c: [224, 194, 60] },
  { t: 0.7, c: [239, 138, 50] },
  { t: 0.85, c: [229, 83, 47] },
  { t: 1, c: [201, 44, 44] },
];

export function heatColor(value: number, max = 100): [number, number, number] {
  if (value <= 0) return RAMP[0].c;
  const t = Math.min(1, value / max);
  for (let i = 1; i < RAMP.length; i++) {
    if (t <= RAMP[i].t) {
      const a = RAMP[i - 1];
      const b = RAMP[i];
      const k = (t - a.t) / (b.t - a.t);
      return [
        Math.round(a.c[0] + (b.c[0] - a.c[0]) * k),
        Math.round(a.c[1] + (b.c[1] - a.c[1]) * k),
        Math.round(a.c[2] + (b.c[2] - a.c[2]) * k),
      ];
    }
  }
  return RAMP[RAMP.length - 1].c;
}

const rgb = ([r, g, b]: [number, number, number]) => `rgb(${r},${g},${b})`;

const scaleBar = () =>
  h(
    "div",
    { style: { display: "flex", alignItems: "center", gap: 8 } },
    text({ color: COLOR.stat, fontSize: 18 }, "0"),
    h(
      "div",
      {
        style: {
          display: "flex",
          width: 150,
          height: 12,
          backgroundImage: `linear-gradient(90deg, ${[0, 10, 20, 35, 50, 65, 80, 100]
            .map((v) => `${rgb(heatColor(v))} ${v}%`)
            .join(", ")})`,
        },
      },
      h("div", { style: { display: "flex" } }),
    ),
    text({ color: COLOR.stat, fontSize: 18 }, "100"),
  );

/**
 * Views: the isometric camera is the default for the grid. A monster that
 * reads badly from it can be given a `side` or `top` override here.
 */
export type HitzoneView = "side" | "top" | "iso";
const VIEW_OVERRIDES: Partial<Record<string, HitzoneView>> = {};
export const viewFor = (name: string): HitzoneView => VIEW_OVERRIDES[name] ?? "iso";

/**
 * The card's URL for the bot and link previews. Its `v` is the card version
 * and a hash of what the card shows, so a data change gets a new URL.
 */
export function hitzoneCardUrl(monster: Monster): string {
  const view = viewFor(monster.name);
  const shown = JSON.stringify({ version: HITZONE_CARD_VERSION, view, hitzones: monster.hitzones });
  // FNV-1a, 32-bit.
  let hash = 0x811c9dc5;
  for (let i = 0; i < shown.length; i++) {
    hash = Math.imul(hash ^ shown.charCodeAt(i), 0x01000193);
  }
  return `${hitzoneCardPath(monster.slug)}?v=${HITZONE_CARD_VERSION}.${(hash >>> 0).toString(36)}`;
}

const CELL = { width: 315, height: 100 };
const GAP = 12;
const COLUMNS = 3;

const viewLabel = (view: HitzoneView) => (view === "iso" ? "isometric" : view);

/**
 * The grid card as a satori element tree. `images` is one silhouette per
 * damage type as a data: URI, `frame` the card frame at CARD's size, and
 * `sprites` the element icons.
 */
export function hitzoneCardTree(
  monster: Monster,
  view: HitzoneView,
  images: Record<DamageType, string>,
  frame: string,
  sprites: HitzoneCardSprites,
): CardNode {
  const hitzones = monster.hitzones ?? {};
  const cell = (type: DamageType) =>
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          width: CELL.width,
          borderRadius: 6,
          backgroundColor: "rgba(255,255,255,0.035)",
          overflow: "hidden",
        },
      },
      h(
        "div",
        {
          style: {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "6px 10px",
          },
        },
        h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 6 } },
          TYPE_ICONS[type]
            ? h("img", {
                src: sprites[TYPE_ICONS[type] as keyof HitzoneCardSprites],
                style: { width: 26, height: 26 },
              })
            : null,
          text({ color: COLOR.white, fontSize: 22 }, TYPE_NAMES[type]),
        ),
        text({ color: COLOR.faint, fontSize: 18 }, bestParts(hitzones, type)),
      ),
      h("img", { src: images[type], style: { width: CELL.width, height: CELL.height } }),
    );

  const rows = Array.from({ length: Math.ceil(HITZONE_TYPES.length / COLUMNS) }, (_, i) =>
    HITZONE_TYPES.slice(i * COLUMNS, (i + 1) * COLUMNS),
  );

  return cardShell(
    frame,
    h(
      "div",
      { style: { display: "flex", flexDirection: "column", flexGrow: 1 } },
      h(
        "div",
        { style: { display: "flex", alignItems: "flex-end", justifyContent: "space-between" } },
        h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 2 } },
          text({ color: COLOR.white, fontSize: 40 }, monster.name),
          text({ color: COLOR.parchment, fontSize: 22 }, `Hitzones · ${viewLabel(view)} view`),
        ),
        scaleBar(),
      ),
      h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: GAP, marginTop: GAP } },
        ...rows.map((row) =>
          h("div", { style: { display: "flex", gap: GAP } }, ...row.map((type) => cell(type))),
        ),
      ),
    ),
  );
}
