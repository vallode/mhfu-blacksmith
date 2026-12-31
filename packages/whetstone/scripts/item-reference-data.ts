// Writes src/item-reference-data.ts: what the Item List (blob/item-list.c)
// says of every item, which is what the Blacksmith site's item pages say. The
// sources, their order and the wording come from the site's own modules, so
// the two agree; only the layout (`encode`) is the game's.
//
//   pnpm --filter whetstone exec tsx scripts/item-reference-data.ts
//
// test/item-reference-data.test.ts checks the file matches. What an item is used for
// isn't here: the blob reads that from the game's own recipes.
import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeQuestBundle, type QuestRecord } from "blacksmith/scripts/lib/quest-bundle.js";
import {
  decodeCombinations,
  encodeCombinations,
  quantityOdds,
  type Combination,
  type CombinationsFile,
} from "blacksmith/src/lib/combinations.js";
import { buildItemGifts, type GiftsFile, type ItemGifts } from "blacksmith/src/lib/gifts.js";
import {
  buildItemPlaces,
  farmPlaceLabel,
  shopStagesLabel,
  type FarmFile,
  type GatherPlace,
  type GatheringFile,
  type ItemPlaces,
  type ShopsFile,
} from "blacksmith/src/lib/item-places.js";
import {
  buildItemSources,
  groupBy,
  type ItemSources,
  type SourceMonster,
} from "blacksmith/src/lib/item-sources.js";
import {
  buildItemNameIndex,
  normalizeItemName,
  type ItemRecord,
} from "blacksmith/src/lib/items.js";
import {
  decodeQuests,
  questHubLabel,
  questStarLevel,
  type Quest,
} from "blacksmith/src/lib/quests.js";
import {
  encodeVeggieTrades,
  groupTrades,
  indexVeggieTrades,
  tradeMapsLabel,
  type ItemTrades,
  type Trade,
  type VeggieTradesFile,
} from "blacksmith/src/lib/veggie-trades.js";
import { readData } from "game-data";
import { DISC_PAGE_BYTES, pageCheck } from "../src/patches/disc-page.js";
import { JAPAN_REWARDS } from "../src/patches/japan-rewards.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const data = path.resolve(here, "../../../data");

/** The page's tabs, in order, as blob/item-list.c has them (it adds "Uses"). */
export const TABS = [
  "Monsters",
  "Quests",
  "Gather",
  "Shops",
  "Gifts",
  "Trades",
  "Combine",
] as const;
type Tab = (typeof TABS)[number];
/** Characters across the page: a row's text, and up to its amount and chance. */
const COLUMNS = 46;
const NOTE_COLUMNS = COLUMNS - 2;
const TEXT_COLUMNS = 41;
const AMOUNT_COLUMNS = 38;
/** Where each tab's second column starts; a name or detail that doesn't fit goes on a line below. */
export const DETAIL_AT: Record<Tab, number> = {
  Monsters: 21,
  Quests: 28,
  Gather: 24,
  Shops: 22,
  Gifts: 28,
  Trades: 20,
  Combine: 20,
};

/**
 * The list's categories: the site's (lib/item-categories), with the monster
 * materials, near 500 of them, by the monsters' families as the Bestiary has
 * them.
 */
export const CATEGORIES: readonly {
  name: string;
  ranges: readonly (readonly [number, number])[];
}[] = [
  { name: "Consumables", ranges: [[7, 56]] },
  { name: "Tools", ranges: [[57, 92], [136, 160]] }, // prettier-ignore
  { name: "Ammo & Coatings", ranges: [[93, 135]] },
  { name: "Plants", ranges: [[161, 196]] },
  { name: "Ores & Shells", ranges: [[197, 221]] },
  { name: "Armor Spheres", ranges: [[222, 228]] },
  { name: "Fish", ranges: [[229, 245]] },
  { name: "Insects", ranges: [[246, 265]] },
  { name: "Common Parts", ranges: [[266, 319]] },
  { name: "Small Monsters", ranges: [[320, 339]] },
  { name: "Bird Wyverns", ranges: [[340, 424]] },
  { name: "Pelagi", ranges: [[425, 467]] },
  { name: "Piscine Wyverns", ranges: [[468, 492]] },
  { name: "Carapaceons", ranges: [[493, 519]] },
  { name: "Flying Wyverns", ranges: [[520, 655], [669, 681], [803, 815]] }, // prettier-ignore
  { name: "Neopterons", ranges: [[656, 668]] },
  { name: "Elder Dragons", ranges: [[682, 802]] },
  { name: "Relics", ranges: [[816, 828]] },
  { name: "Quest Items", ranges: [[860, 883]] },
  { name: "Coins & Tickets", ranges: [[884, 943]] },
  { name: "Jewels", ranges: [[944, 1115]] },
  { name: "Treasures", ranges: [[1116, 1260]] },
  { name: "Books", ranges: [[1, 6], [829, 859]] }, // prettier-ignore
];

/** What a line shows in its name or detail: text, or an item (its icon and name). */
type Text = string | { item: number };
export type Line =
  | { kind: "heading"; text: string }
  /** Under a row: its text, then `after` (a word or a name other lines share, so stored once). */
  | { kind: "note"; text: string; after?: string }
  /** One kind of gathering point: where (0 the Base Camp, -1 the Secret Area), how many, the gathers each. */
  | {
      kind: "points";
      point: number;
      areas: number[];
      spots: number;
      /** Fewest and most; null never runs out, absent isn't known (fishing). */
      gathers?: [number, number] | null;
      chance: number;
    }
  | { kind: "row"; name: Text; detail?: Text; amount?: number; chance?: number };

/** The site's marks as the game's font has them; "*" is drawn as a star. */
function plain(text: string): string {
  const out = text
    .replace(/[–—]/g, "-")
    .replace(/ · /g, ", ")
    .replace(/×/g, "x")
    .replace(/★/g, "*");
  if (!/^[\x20-\x7e]*$/.test(out) || out.includes("~")) throw new Error(`not plain: ${text}`);
  return out;
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= width) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else lines.push(word);
  }
  return lines;
}
const notes = (text: string): Line[] =>
  wrap(plain(text), NOTE_COLUMNS).map((t) => ({ kind: "note", text: t }));
const heading = (text: string): Line => ({ kind: "heading", text: plain(text) });

/** A row, with its detail on lines below where it doesn't fit beside the name. */
function row(tab: Tab, name: Text, detail: string, chance?: number, amount?: number): Line[] {
  const text = plain(detail);
  const label = typeof name === "string" ? plain(name) : name;
  const end = amount !== undefined && amount > 1 ? AMOUNT_COLUMNS : TEXT_COLUMNS;
  const width = typeof label === "string" ? label.length : 0;
  if (width > end) throw new Error(`too long for a row: ${width} ${String(label)}`);
  const beside = width < DETAIL_AT[tab] && DETAIL_AT[tab] + text.length <= end;
  const line: Line = { kind: "row", name: label };
  if (beside && text) line.detail = text;
  if (chance !== undefined) line.chance = chance;
  if (amount !== undefined && amount > 1) line.amount = amount;
  return beside || !text ? [line] : [line, ...notes(text)];
}

/** A quest with the rewards EU and US discs get from JP's (`src/patches/japan-rewards.ts`). */
function withJapanRewards(quest: QuestRecord, itemNames: Record<string, string>): QuestRecord {
  const rewards = JAPAN_REWARDS.get(quest.id);
  if (!rewards) return quest;
  const items = rewards.map(([chance, item, amount]) => ({
    chance,
    item: itemNames[item]!,
    amount,
  }));
  const extra = { kind: "extra" as const, draws: 1, condition: null, items };
  return { ...quest, reward_tables: [...quest.reward_tables, extra] };
}

const stars = (quest: Quest) => {
  const { g, stars: n } = questStarLevel(quest.hub, quest.stars);
  return `${g ? "G" : ""}${n}*`;
};

function monsterLines(sources: ItemSources): Line[] {
  return groupBy(sources.monsters, (m) => m.rank).flatMap(([rank, rows]) => [
    heading(rank),
    ...rows.flatMap(({ monster, source, chance, quantity }) => [
      ...row(
        "Monsters",
        monster.name,
        source.count && source.count > 1 ? `${source.title} (${source.count})` : source.title,
        chance,
        quantity,
      ),
      ...(source.note ? notes(source.note[0]!.toUpperCase() + source.note.slice(1)) : []),
    ]),
  ]);
}

const TABLES = { main: "Main", extra: "Extra", conditional: "Cond." } as const;
function questLines(sources: ItemSources): Line[] {
  return groupBy(sources.quests, (q) => q.quest.hub).flatMap(([hub, rows]) => [
    heading(questHubLabel(hub)),
    ...rows.flatMap(({ quest, table, chance, amount }) =>
      row("Quests", quest.title, `${stars(quest)} ${TABLES[table.kind]}`, chance, amount),
    ),
  ]);
}

const KINDS: readonly GatherPlace["points"][number]["kind"][] = ["gather", "mine", "bug", "fish"];
/** Where the map is the same day and night, one place without the time of day. */
function mergeTimes(places: GatherPlace[]): GatherPlace[] {
  const what = (p: GatherPlace) => JSON.stringify([p.points, p.chance, p.quests]);
  const other = (p: GatherPlace, from: string, to: string) =>
    p.map.endsWith(from) &&
    places.find((q) => q.map === p.map.replace(from, to) && what(p) === what(q));
  return places.flatMap((p) => {
    if (other(p, " (Night)", " (Day)")) return [];
    return other(p, " (Day)", " (Night)") ? [{ ...p, map: p.map.replace(" (Day)", "") }] : [p];
  });
}

function gatherLines(places: ItemPlaces, quests: ReadonlyMap<number, Quest>): Line[] {
  const out = groupBy(places.gathering, (p) => p.group).flatMap(([group, rows]) => [
    heading(group),
    ...mergeTimes(rows).flatMap((p): Line[] => [
      ...row("Gather", p.map, ""),
      ...p.points.map(({ kind, areas, spots = 0, gathers, chance = p.chance }): Line => ({
        kind: "points",
        point: KINDS.indexOf(kind),
        areas,
        spots,
        gathers,
        chance,
      })),
      ...(p.quests ?? []).map((id): Line => ({
        kind: "note",
        text: "Only in",
        after: plain(quests.get(id)!.title),
      })),
    ]),
  ]);
  if (places.farm.length === 0) return out;
  return [
    ...out,
    heading("Pokke Farm"),
    ...places.farm.flatMap((p) => row("Gather", p.point, farmPlaceLabel(p), p.chance, p.amount)),
  ];
}

function shopLines(places: ItemPlaces): Line[] {
  return places.shops.flatMap((p) => {
    const price =
      p.price === null ? "" : p.currency === "zenny" ? `${p.price}z` : `${p.price} points`;
    return [...row("Shops", p.shop, price), ...notes(shopStagesLabel(p))];
  });
}

const GIVERS = {
  "village-chief": "Village Chief",
  smithy: "Smithy",
  peddler: "Peddler",
  "guild-manager": "Guild Manager",
  nekoht: "Nekoht",
} as const;
function giftLines(
  { gifts, comrade, mhf2Only }: ItemGifts,
  quests: ReadonlyMap<number, Quest>,
  monster: (id: number) => string,
): Line[] {
  if (mhf2Only) {
    return notes("Only comes from a Monster Hunter Freedom 2 save. Nothing in this game gives it.");
  }
  const quest = (id: number) => quests.get(id)!;
  const board = (id: number) => `${questHubLabel(quest(id).hub)} ${stars(quest(id))}`;
  return [
    ...groupBy(gifts, (g) => g.npc).flatMap(([, rows]) => [
      heading(GIVERS[rows[0]!.npc]),
      ...rows.flatMap((g) => {
        if ("hunted" in g)
          return [...row("Gifts", `Hunt a ${monster(g.hunted)}`, "", undefined, g.amount)];
        if ("alchemy_recipes" in g)
          return row(
            "Gifts",
            `All ${g.alchemy_recipes} Alchemy combinations`,
            "Each tried at least once",
            undefined,
            g.amount,
          );
        return g.quests.flatMap((id, k) => [
          ...row(
            "Gifts",
            `${k === 0 ? "" : g.any ? "or " : "and "}${quest(id).title}`,
            "",
            undefined,
            k === 0 ? g.amount : undefined,
          ),
          ...notes(board(id)),
        ]);
      }),
    ]),
    ...(comrade.length > 0
      ? [
          heading("Your Felyne Comrade"),
          ...comrade.flatMap((t) => row("Gifts", `${t.quests} quests`, "", undefined, t.amount)),
          ...notes(
            "Give another hunter a copy of your Comrade, then get their Guild Card once the copy has gone on this many quests with them.",
          ),
        ]
      : []),
  ];
}

function tradeLines({ gives, takes }: ItemTrades): Line[] {
  const rows = (trades: Trade[]) =>
    groupTrades(trades).flatMap((g) => [
      ...row("Trades", { item: g.item }, g.rare ? "Rare trade" : "", g.chance),
      ...(g.places.length === 1
        ? [
            {
              kind: "note" as const,
              text: `${tradeMapsLabel(g.places[0]!.maps)}, his list's No.`,
              after: `${g.places[0]!.row}`,
            },
          ]
        : notes([...new Set(g.places.map((p) => tradeMapsLabel(p.maps)))].join(", "))),
    ]);
  return [
    ...(gives.length > 0 ? [heading("The Veggie Elder gives it for"), ...rows(gives)] : []),
    ...(takes.length > 0 ? [heading("Trade it to the Veggie Elder for"), ...rows(takes)] : []),
  ];
}

function combineLines(
  id: number,
  { madeFrom, usedIn }: { madeFrom: Combination[]; usedIn: Combination[] },
): Line[] {
  const detail = (c: Combination) => {
    const odds = quantityOdds(c.quantity);
    return [
      c.alchemy && "Needs Alchemy",
      c.bomb && "100% with Bomber",
      c.trap && "100% with Trap Master",
      odds && `Makes ${odds}`,
    ]
      .filter(Boolean)
      .join(", ");
  };
  const amount = (c: Combination) => (c.quantity.length === 1 ? c.quantity[0]!.amount : undefined);
  return [
    ...(madeFrom.length > 0 ? [heading("Made by combining")] : []),
    ...madeFrom.flatMap((c) => {
      const [a, b] = c.ingredients;
      const n = amount(c);
      return [
        {
          kind: "row" as const,
          name: { item: a },
          detail: { item: b },
          chance: c.successRate,
          ...(n !== undefined && n > 1 && { amount: n }),
        },
        ...(detail(c) ? notes(detail(c)) : []),
      ];
    }),
    ...(usedIn.length > 0 ? [heading("Used to make, with")] : []),
    ...usedIn.flatMap((c) => {
      const n = amount(c);
      return [
        {
          kind: "row" as const,
          name: { item: c.result },
          detail: { item: c.ingredients.find((other) => other !== id) ?? id },
          chance: c.successRate,
          ...(n !== undefined && n > 1 && { amount: n }),
        },
        ...(detail(c) ? notes(detail(c)) : []),
      ];
    }),
  ];
}

/** Each item's tabs, by item ID; those with nothing in them are left out. */
export function itemPages(): Map<number, Map<Tab, Line[]>> {
  const { items } = readData<{ items: ItemRecord[] }>(data, "items.json");
  const { index } = buildItemNameIndex(items);
  const itemId = (name: string) => index.get(normalizeItemName(name));

  const files = (dir: string) =>
    readdirSync(path.join(data, dir)).filter((f) => f.endsWith(".json"));
  const monsters: SourceMonster[] = files("monsters").flatMap((file) =>
    readData<{ monsters: { name: string; drops?: SourceMonster["drops"] }[] }>(
      data,
      "monsters",
      file,
    ).monsters.map((m) => ({ name: m.name, href: "", drops: m.drops })),
  );
  const { item: itemNames } = readData<{ item: Record<string, string> }>(data, "strings/en.json");
  const records = files("quests").flatMap((file) =>
    readData<{ quests: QuestRecord[] }>(data, "quests", file).quests.map((q) =>
      withJapanRewards(q, itemNames),
    ),
  );
  const { bundle, unresolvedItems } = encodeQuestBundle({
    quests: records,
    itemId,
    monsterPage: () => undefined,
  });
  if (unresolvedItems.length > 0) throw new Error(`unknown items: ${unresolvedItems.join(", ")}`);
  const quests = decodeQuests(bundle);
  const byId = new Map(quests.map((q) => [q.id, q]));

  const sources = buildItemSources(monsters, quests, itemId);
  const places = buildItemPlaces(
    readData<GatheringFile>(data, "gathering.json"),
    readData<ShopsFile>(data, "shops.json"),
    readData<FarmFile>(data, "farm.json"),
    records,
    itemId,
  );
  const gifts = buildItemGifts(readData<GiftsFile>(data, "gifts.json"));
  const trades = indexVeggieTrades(
    encodeVeggieTrades(readData<VeggieTradesFile>(data, "veggie-trades.json"), itemId).bundle,
  );
  const combos = decodeCombinations(
    encodeCombinations(readData<CombinationsFile>(data, "combinations.json")),
  ).byItem;
  const { monster: monsterNames } = readData<{ monster: Record<string, string> }>(
    data,
    "strings/en.json",
  );

  const out = new Map<number, Map<Tab, Line[]>>();
  for (const { id } of items) {
    const page = new Map<Tab, Line[]>();
    const add = (tab: Tab, lines: Line[] | undefined) => {
      if (lines && lines.length > 0) page.set(tab, lines);
    };
    const s = sources.get(id);
    const p = places.get(id);
    const g = gifts.get(id);
    const t = trades.get(id);
    const c = combos.get(id);
    add("Monsters", s && monsterLines(s));
    add("Quests", s && questLines(s));
    add("Gather", p && gatherLines(p, byId));
    add("Shops", p && shopLines(p));
    add("Gifts", g && giftLines(g, byId, (m) => monsterNames[m]!));
    add("Trades", t && tradeLines(t));
    add("Combine", c && combineLines(id, c));
    out.set(id, page);
  }
  return out;
}

/** The categories' ranges, split round the item IDs the game doesn't use. */
export function categoryRanges(): { name: string; ranges: [number, number][] }[] {
  const { items } = readData<{ items: ItemRecord[] }>(data, "items.json");
  const real = new Set(items.filter((i) => !i.placeholder).map((i) => i.id));
  return CATEGORIES.map(({ name, ranges }) => {
    const out: [number, number][] = [];
    for (const [from, to] of ranges) {
      for (let id = from; id <= to; id++) {
        if (!real.has(id)) continue;
        const last = out[out.length - 1];
        if (last && last[1] === id - 1) last[1] = id;
        else out.push([id, id]);
      }
    }
    return { name, ranges: out };
  });
}

/** A line's fifth byte: a row's chance (0 for none), or what the line is. */
export const MARK = { tab: 0xfc, points: 0xfd, note: 0xfe, heading: 0xff } as const;
/** A row's sixth byte: how many it gives, and which of its two words are item IDs. */
export const AMOUNT = { nameItem: 0x80, detailItem: 0x40, mask: 0x3f } as const;
export const MAX_RANGES = 4;
export const LINE_BYTES = 6;
/** The most a block of lines unpacks to: blob/item-list.c's buffer. */
export const BLOCK_BYTES = 8190;
/** Points' areas: a bit each, the Secret Area's the top one. Points that never run out have this for the fewest. */
export const SECRET_BIT = 15;
export const UNLIMITED = 31;

/**
 * LZSS, as blob/item-list.c's `unpack` reads it: a byte of flags, lowest bit
 * first, then for each a byte as it is (0) or two bytes that copy (1): how far
 * back less 1 in 12 bits (the low 8, then the top 4 in the second's high
 * half), and the length less 3 in the second's low half.
 */
export function pack(src: readonly number[]): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < src.length) {
    const flags = out.length;
    out.push(0);
    for (let bit = 0; bit < 8 && i < src.length; bit++) {
      let length = 0;
      let back = 0;
      for (let j = Math.max(0, i - 4096); j < i && length < 18; j++) {
        let n = 0;
        while (n < 18 && i + n < src.length && src[j + n] === src[i + n]) n++;
        if (n > length) [length, back] = [n, i - j - 1];
      }
      if (length >= 3) {
        out[flags]! |= 1 << bit;
        out.push(back & 0xff, ((back >> 8) << 4) | (length - 3));
        i += length;
      } else out.push(src[i++]!);
    }
  }
  return out;
}

/**
 * The table `rf_items`, little-endian, every offset from its start, and the
 * lines it leaves on the disc, `rf_items_lines`:
 *
 *   u16 items (the last ID + 1), categories, blocks, 0
 *   u32 item index, block index, strings
 *   categories: u16 name, ranges; MAX_RANGES of u16 {from, to}
 *   item index: a u16 per item ID and one more: its first line
 *   block index: per block and one more, u32 where it is in the lines, u32 its
 *     first line, u32 its checksum (`pageCheck`)
 *   strings: NUL-ended; the first is empty
 *   the lines: blocks of whole items' lines, packed (`pack`), each a page
 *     (`src/patches/disc-page.ts`)
 *
 * A line is u16 name, u16 detail (each a string's offset in the strings, or
 * an item ID), u8 chance or MARK, u8 amount (AMOUNT). A tab's lines follow
 * one with its number (into TABS) as the name. Gathering points are packed
 * into the numbers (`pointsLine`).
 */
export function encode(): { table: Buffer; lines: Buffer } {
  const pages = itemPages();
  const count = Math.max(...pages.keys()) + 1;
  let strings = "\0";
  const at = new Map<string, number>([["", 0]]);
  const string = (text: string) => {
    let offset = at.get(text);
    if (offset === undefined) {
      offset = strings.length;
      at.set(text, offset);
      strings += `${text}\0`;
    }
    if (offset > 0xffff) throw new Error("the strings are past 64 KB");
    return offset;
  };
  const text = (t: Text | undefined) =>
    t === undefined ? 0 : typeof t === "string" ? string(t) : t.item;
  const bytes = (name: number, detail: number, chance: number, amount: number) => {
    if (![name, detail, chance, amount].every(Number.isInteger)) throw new Error("not whole");
    if (name > 0xffff || detail > 0xffff || chance > 0xff || amount > 0xff)
      throw new Error("too big for a line");
    return [name & 0xff, name >> 8, detail & 0xff, detail >> 8, chance, amount];
  };
  const pointsLine = ({ point, areas, spots, gathers, chance }: Line & { kind: "points" }) => {
    const [low, high] = gathers === null ? [UNLIMITED, 0] : (gathers ?? [0, 0]);
    if (low > UNLIMITED || high > 31 || spots > 31 || areas.some((a) => a >= SECRET_BIT))
      throw new Error("too big for a point's line");
    return bytes(
      areas.reduce((mask, a) => mask | (1 << (a < 0 ? SECRET_BIT : a)), 0),
      low | (high << 5) | ((chance >> 1) << 10),
      MARK.points,
      point | (spots << 2) | ((chance & 1) << 7),
    );
  };
  const lineBytes = (line: Line): number[] => {
    if (line.kind === "points") return pointsLine(line);
    if (line.kind === "heading") return bytes(string(line.text), 0, MARK.heading, 0);
    if (line.kind === "note") return bytes(string(line.text), text(line.after), MARK.note, 0);
    const { name, detail, chance = 0, amount = 0 } = line;
    if (chance > 100 || amount > AMOUNT.mask) throw new Error("too big for a row");
    return bytes(
      text(name),
      text(detail),
      chance,
      amount |
        (typeof name === "string" ? 0 : AMOUNT.nameItem) |
        (detail === undefined || typeof detail === "string" ? 0 : AMOUNT.detailItem),
    );
  };

  const firsts: number[] = [];
  const blocks: { first: number; bytes: number[] }[] = [];
  let lines = 0;
  for (let id = 0; id < count; id++) {
    firsts.push(lines);
    const page = [...(pages.get(id) ?? [])].flatMap(([tab, list]) => [
      ...bytes(TABS.indexOf(tab), 0, MARK.tab, 0),
      ...list.flatMap(lineBytes),
    ]);
    if (page.length > BLOCK_BYTES) throw new Error(`item ${id}'s page is past a block`);
    let block = blocks[blocks.length - 1];
    if (!block || block.bytes.length + page.length > BLOCK_BYTES) {
      block = { first: lines, bytes: [] };
      blocks.push(block);
    }
    block.bytes.push(...page);
    lines += page.length / LINE_BYTES;
  }
  firsts.push(lines);
  if (lines > 0xffff) throw new Error("too many lines");

  const u16s = (values: readonly number[]) => {
    const b = Buffer.alloc(values.length * 2);
    values.forEach((v, k) => b.writeUInt16LE(v, k * 2));
    return b;
  };
  const u32s = (values: readonly number[]) => {
    const b = Buffer.alloc(values.length * 4);
    values.forEach((v, k) => b.writeUInt32LE(v, k * 4));
    return b;
  };
  const aligned = (b: Buffer) => Buffer.concat([b, Buffer.alloc(-b.length & 3)]);
  const categories = categoryRanges();
  const cats = aligned(
    Buffer.concat(
      categories.map(({ name, ranges }) => {
        if (ranges.length > MAX_RANGES) throw new Error(`${name}: ${ranges.length} ranges`);
        const flat = Array.from({ length: MAX_RANGES }, (_, k) => ranges[k] ?? [0, 0]).flat();
        return u16s([string(name), ranges.length, ...flat]);
      }),
    ),
  );
  const items = aligned(u16s(firsts));
  const itemsAt = 20 + cats.length;
  const blocksAt = itemsAt + items.length;
  const packed = blocks.map((b) => Buffer.from(pack(b.bytes)));
  const index: number[] = [];
  let end = 0;
  packed.forEach((b, k) => {
    if (b.length > DISC_PAGE_BYTES) throw new Error(`block ${k} is past a page`);
    index.push(end, blocks[k]!.first, pageCheck(b));
    end += b.length;
  });
  index.push(end, lines, 0);
  const table = Buffer.concat([
    u16s([count, categories.length, blocks.length, 0]),
    u32s([itemsAt, blocksAt, blocksAt + index.length * 4]),
    cats,
    items,
    u32s(index),
    Buffer.from(strings, "latin1"),
  ]);
  return { table, lines: Buffer.concat(packed) };
}

export function render({ table, lines }: ReturnType<typeof encode>): string {
  return `/**
 * What the Item List (\`blob/item-list.c\`) says of every item, written by
 * \`scripts/item-reference-data.ts\` from \`data/\`: don't edit. Its layout is
 * described there (\`encode\`): the table, and the lines that stay on the disc.
 */
export const ITEM_REFERENCE =
  "${table.toString("base64")}";
export const ITEM_REFERENCE_LINES =
  "${lines.toString("base64")}";
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const encoded = encode();
  writeFileSync(path.join(here, "../src/item-reference-data.ts"), render(encoded));
  console.log(
    `src/item-reference-data.ts: ${encoded.table.length} bytes, ${encoded.lines.length} on the disc`,
  );
}
