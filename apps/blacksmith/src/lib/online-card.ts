/**
 * The card of who's on Whetstone's online server, which Mossie shows in
 * Discord (apps/mossie/src/adhoc-status.ts): the count, a tile for each of
 * the game's 24 Gathering Halls, and the last day hour by hour. The
 * Cloudflare Worker (src/cloudflare/worker.ts) draws it on request, as it
 * draws set cards, at
 *
 * - `/embed/cards/online/<code>.png`
 *
 * where the code is all the card shows (onlineCardPath), so the site keeps
 * nothing and a card is drawn again only when something on it changes.
 *
 * Pure: no fs, no process.env, English only, like the other cards.
 */
import { CARD_FONT, COLOR, h, text, type CardNode } from "./card-tree";
import { GEM_COLORS } from "./embed-format";

/** Bump when the card's look changes, so caches and Discord pick it up. */
export const ONLINE_CARD_VERSION = 2;

/**
 * The image. Discord shrinks one taller than about 1.29 times its width, so
 * this stays under. The frame is the teal one, its art at ONLINE_FRAME.scale,
 * and the size is a whole number of its strips.
 */
export const ONLINE_CARD = { width: 1152, height: 1440 } as const;
/** The frame's art: its slices, and how large it's drawn. */
export const ONLINE_FRAME = { slice: 24, scale: 1.5 } as const;
/** Monsters' sprites (36px) and the event quests' ticket (16px) are drawn this wide. */
export const ONLINE_SPRITE = 108;
export const ONLINE_TICKET = 96;

/** Where the build writes the card's background and sprites, under public/. */
export const ONLINE_CARD_ASSETS_PATH = "/embed/online-card-assets.json";

export const HALL_COUNT = 24;
export const HOUR_COUNT = 24;
/** With this many in it, a hall has no room for one more. */
const HALL_FULL = 4;
/** The most dots a tile has room for. */
const DOTS_MAX = 6;

/**
 * Whetstone's languages by their numbers, from 1: the list of its
 * blob/languages.c, which its test compares with this one.
 */
export const LANGUAGES = [
  ...["EN", "ES", "PT", "FR", "DE", "IT", "PL", "RU"],
  ...["JA", "ZH", "KO", "ID", "TL", "VI", "TH", "AR"],
] as const;
/** The most a tile has room for. */
export const TILE_LANGUAGES = 2;

/** A quest's rank: low, high or G. */
export type Rank = 1 | 2 | 3;

export interface OnlineHall {
  /** 1-24. */
  hall: number;
  hunters: number;
  /** How many of them are out on a quest. */
  out: number;
  /** The quest's rank, or with nobody out the last one's. */
  rank?: Rank;
  /** The game's number of the monster the quest is for. */
  monster?: number;
  /** What's spoken there, the most spoken first, by number: TILE_LANGUAGES at most. */
  languages?: number[];
}

export interface OnlineCard {
  hunters: number;
  village: number;
  inHalls: number;
  /** The average ping, in ms. */
  ping?: number;
  /** Those with hunters in. */
  halls: OnlineHall[];
  /** The most hunters on in each hour, oldest first. */
  hours: number[];
}

/** The background with its frame, and the sprites by monster number, as data: URIs. */
export interface OnlineCardAssets {
  frame: string;
  ticket: string;
  monsters: Record<string, string>;
}

// ——— The path ———

/** "24.8.16.55~2.3.3.1.75-1-2_13.2.0.1.0~15.21.…": the counts, the halls with their languages, the hours; 0 for what isn't known. */
function onlineCode(card: OnlineCard): string {
  const { hunters, village, inHalls, ping, halls, hours } = card;
  return [
    [hunters, village, inHalls, ping ?? 0].join("."),
    halls
      .map((t) => {
        const tile = [t.hall, t.hunters, t.out, t.rank ?? 0, t.monster ?? 0].join(".");
        return [tile, ...(t.languages ?? [])].join("-");
      })
      .join("_"),
    hours.join("."),
  ].join("~");
}

export const onlineCardPath = (card: OnlineCard) =>
  `/embed/cards/online/${onlineCode(card)}.png?v=${ONLINE_CARD_VERSION}`;

const NUMBER = "(?:0|[1-9]\\d{0,3})";
const numbers = (count: number) => `${NUMBER}(?:\\.${NUMBER}){${count - 1}}`;
const TILE_CODE = `${numbers(5)}(?:-${NUMBER}){0,${TILE_LANGUAGES}}`;
const CODE = new RegExp(
  `^/embed/cards/online/(${numbers(4)})~((?:${TILE_CODE}(?:_${TILE_CODE}){0,${HALL_COUNT - 1}})?)~(${numbers(HOUR_COUNT)})\\.png$`,
);
const split = (s: string) => s.split(".").map(Number);

/** The card a path asks for, or null for any other path. Each card has one path only. */
export function parseOnlineCardPath(pathname: string): OnlineCard | null {
  const m = pathname.match(CODE);
  if (!m) return null;
  const [hunters, village, inHalls, ping] = split(m[1]!) as [number, number, number, number];
  const halls = (m[2] ? m[2].split("_") : []).map((code): OnlineHall => {
    const [tile, ...languages] = code.split("-") as [string, ...string[]];
    const [hall, inIt, out, rank, monster] = split(tile) as [
      number,
      number,
      number,
      number,
      number,
    ];
    return {
      ...{ hall, hunters: inIt, out },
      ...(rank ? { rank: rank as Rank } : {}),
      ...(monster ? { monster } : {}),
      ...(languages.length ? { languages: languages.map(Number) } : {}),
    };
  });
  const valid = halls.every(
    (t, i) =>
      t.hall > (halls[i - 1]?.hall ?? 0) &&
      t.hall <= HALL_COUNT &&
      t.hunters > 0 &&
      t.out <= t.hunters &&
      (t.rank ?? 1) <= 3 &&
      (t.languages ?? []).every((n, k, all) => LANGUAGES[n - 1] && all.indexOf(n) === k),
  );
  if (!valid) return null;
  return {
    ...{ hunters, village, inHalls, halls, hours: split(m[3]!) },
    ...(ping ? { ping } : {}),
  };
}

// ——— The card ———

const SIDE = 54;
const WIDTH = ONLINE_CARD.width - 2 * SIDE;
const BIG_TEXT = 52;
const TEXT = 48;
const GAP = 12;
const COLUMNS = 6;
const TILE = { width: (WIDTH - (COLUMNS - 1) * GAP) / COLUMNS, height: 192 };
/** A language's code, and the width its column takes from the tile's picture. */
const LANGUAGE = { text: 44, line: 1.05, width: 52 };
const DOT = 23;
const CHART = 140;

const RANKS: Record<Rank, { name: string; color: string; fill: string }> = {
  1: { name: "LR", color: GEM_COLORS.green!, fill: "rgba(79,138,87,0.6)" },
  2: { name: "HR", color: GEM_COLORS.yellow!, fill: "rgba(176,134,46,0.6)" },
  3: { name: "GR", color: GEM_COLORS.red!, fill: "rgba(168,56,56,0.6)" },
};
const WAITING = GEM_COLORS.cyan!;
/** A quest with no rank known: one of the server's own. */
const EVENT = { color: GEM_COLORS.gray!, fill: "rgba(160,160,160,0.33)" };

const box = (style: Record<string, unknown>, ...children: (CardNode | null)[]) =>
  h("div", { style: { display: "flex", ...style } }, ...children);

function tileLook(tile: OnlineHall | undefined) {
  if (!tile) return { background: "rgba(0,0,0,0.47)", border: "2px solid rgba(255,255,255,0.13)" };
  if (!tile.out) {
    const full = tile.hunters >= HALL_FULL;
    return {
      background: full ? "rgba(151,224,239,0.09)" : "rgba(151,224,239,0.25)",
      border: `2px solid ${full ? "rgba(151,224,239,0.44)" : WAITING}`,
    };
  }
  const { color, fill } = tile.rank ? RANKS[tile.rank] : EVENT;
  // Someone's still in the hall.
  const border = tile.out < tile.hunters ? `6px solid ${WAITING}` : `2px solid ${color}`;
  return { background: fill, border };
}

function hallTile(hall: number, tile: OnlineHall | undefined, assets: OnlineCardAssets): CardNode {
  const { background, border } = tileLook(tile);
  const rank = tile?.rank && RANKS[tile.rank];
  const monster = tile?.monster === undefined ? undefined : assets.monsters[tile.monster];
  const [sprite, size] = monster ? [monster, ONLINE_SPRITE] : [assets.ticket, ONLINE_TICKET];
  const languages = tile?.languages ?? [];
  // The languages stand at the right, under the rank: the picture makes room for them.
  const room = TILE.width - (languages.length ? LANGUAGE.width : 0);
  const at = { position: "absolute", lineHeight: 1.1, fontSize: TEXT };
  const dots = Array.from({ length: Math.min(tile?.hunters ?? 0, DOTS_MAX) }, () =>
    box({
      ...{ width: DOT, height: DOT, borderRadius: DOT, margin: "0 1px" },
      ...{ background: COLOR.white, border: "2px solid #000" },
    }),
  );
  return box(
    { position: "relative", ...TILE, backgroundColor: background },
    // The border is a layer of its own, so a wider one moves nothing.
    box({ position: "absolute", left: 0, top: 0, ...TILE, border }),
    text(
      { ...at, left: 11, top: 4, color: tile ? COLOR.white : "rgba(255,255,255,0.4)" },
      String(hall).padStart(2, "0"),
    ),
    // With nobody out it's what they last did, so it's fainter.
    rank
      ? text(
          {
            ...at,
            right: 9,
            top: 4,
            color: tile!.out ? COLOR.white : rank.color,
            opacity: tile!.out ? 1 : 0.85,
          },
          rank.name,
        )
      : null,
    tile?.out
      ? h("img", {
          src: sprite,
          style: {
            ...{ position: "absolute", left: (room - size) / 2, width: size, height: size },
            top: 54 + (ONLINE_SPRITE - size) / 2,
          },
        })
      : null,
    languages.length
      ? box(
          {
            ...{ position: "absolute", right: 9, top: 62, flexDirection: "column" },
            ...{ alignItems: "flex-end", fontSize: LANGUAGE.text, lineHeight: LANGUAGE.line },
          },
          ...languages.map((n) => text({ color: COLOR.stat }, LANGUAGES[n - 1]!)),
        )
      : null,
    box(
      { position: "absolute", left: 0, bottom: 10, width: TILE.width, justifyContent: "center" },
      ...dots,
    ),
  );
}

function header(card: OnlineCard): CardNode {
  const row = (label: string, value: string) =>
    box({}, text({ marginRight: 24 }, label), text({ color: COLOR.stat }, value));
  return box(
    { height: 176, justifyContent: "space-between", padding: "0 12px" },
    box(
      { alignItems: "flex-end" },
      text({ fontSize: 156, lineHeight: 1, color: COLOR.stat, marginRight: 30 }, card.hunters),
      box(
        { flexDirection: "column", fontSize: BIG_TEXT, lineHeight: 1.2, marginBottom: 12 },
        text({}, card.hunters === 1 ? "hunter" : "hunters"),
        text({}, "online"),
      ),
    ),
    box(
      { flexDirection: "column", alignItems: "flex-end", fontSize: TEXT, lineHeight: 1.15 },
      row("Pokke Village", String(card.village)),
      row("Gathering Halls", String(card.inHalls)),
      card.ping === undefined ? null : row("Average ping", `${card.ping} ms`),
    ),
  );
}

function key(): CardNode {
  const entries = [
    ["In the hall", WAITING],
    ...([1, 2, 3] as const).map((r) => [RANKS[r].name, RANKS[r].color]),
    ["Event", EVENT.color],
  ] as [string, string][];
  return box(
    { justifyContent: "space-between", padding: "14px 8px 20px", fontSize: TEXT, lineHeight: 1.15 },
    ...entries.map(([name, color]) =>
      box(
        { alignItems: "center" },
        box({ width: 32, height: 32, backgroundColor: color, marginRight: 14 }),
        text({}, name),
      ),
    ),
  );
}

function chart(hours: number[]): CardNode {
  const peak = Math.max(...hours, 1);
  return box(
    { flexDirection: "column" },
    box(
      {
        ...{
          justifyContent: "space-between",
          padding: "8px 20px",
          fontSize: BIG_TEXT,
          lineHeight: 1.15,
        },
        ...{
          backgroundColor: "rgba(96,102,94,0.78)",
          borderBottom: "4px solid rgba(255,255,255,0.47)",
        },
      },
      text({ color: COLOR.stat, letterSpacing: "0.08em" }, "LAST 24 HOURS"),
      text({}, `peak ${Math.max(...hours)}`),
    ),
    box(
      {
        height: CHART,
        alignItems: "flex-end",
        justifyContent: "space-between",
        padding: "16px 16px 0",
      },
      ...hours.map((n, i) =>
        box({
          ...{ width: 36, height: Math.max(4, Math.round(((CHART - 16) * n) / peak)) },
          backgroundColor: i === hours.length - 1 ? COLOR.stat : "rgba(151,224,239,0.65)",
        }),
      ),
    ),
    box(
      {
        justifyContent: "space-between",
        padding: "6px 16px 0",
        fontSize: TEXT,
        lineHeight: 1.1,
        color: "#c9d1c0",
      },
      ...["24 h ago", "12 h ago", "now"].map((label) => text({}, label)),
    ),
  );
}

export function onlineCardTree(card: OnlineCard, assets: OnlineCardAssets): CardNode {
  const byHall = new Map(card.halls.map((t) => [t.hall, t]));
  const tiles = Array.from({ length: HALL_COUNT }, (_, i) =>
    hallTile(i + 1, byHall.get(i + 1), assets),
  );
  const { width, height } = ONLINE_CARD;
  return box(
    {
      ...{ width, height, fontFamily: CARD_FONT, color: COLOR.white, textShadow: "4px 4px 0 #000" },
      ...{ backgroundImage: `url(${assets.frame})`, backgroundSize: `${width}px ${height}px` },
      ...{ flexDirection: "column", padding: `46px ${SIDE}px 0` },
    },
    header(card),
    box({ flexWrap: "wrap", gap: GAP, marginTop: 8 }, ...tiles),
    key(),
    chart(card.hours),
  );
}
