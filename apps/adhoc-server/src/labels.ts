/**
 * What the log calls things: the game's names of quests, items and equipment
 * (data/strings), and the pacts' (packages/whetstone/blob/pact.c), so a line
 * reads without a table beside it. As look.ts's look, they're read from the
 * repo's files once, by the bundle (scripts/build.ts, which writes them in as
 * GAME_LABELS), or as this module loads when run from source.
 *
 * A pact's number is its place in pact.c's table, which a release may add to
 * in the middle: a disc of another release can mean another by the same one.
 * So the lines give the number too.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readData, readRawData } from "game-data";

/** The equipment box's types, in order: armor, then melee and ranged weapons. */
const PIECES = ["leggings", "helmet", "plate", "gauntlets", "waist", "melee", "ranged"] as const;
/** The boards online hunters take quests from (data/quests). */
const BOARDS = ["guild", "event", "challenge", "treasure-hunting", "training-school", "village"];
type Names = Record<string, string>;
export interface Labels {
  quest: Names;
  item: Names;
  /** By the equipment box's type. */
  pieces: Names[];
  /** By number. */
  pacts: string[];
  /** The monster each quest is for, by the quest's ID. */
  monsters: Record<string, number>;
  /** And its stars, as questStars has them. */
  stars: Record<string, number>;
  /** And the map it's on, and its time limit in minutes. */
  places: Record<string, [map: number, limit: number]>;
}

/** pact.c's penalties, by number: a name on its card, or its name in the code where the card's is filled in. */
export function pactNames(source: string): string[] {
  const c = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const table = /penalty\[PENALTIES\]\s*=\s*\{([\s\S]*?)\n\};/.exec(c)?.[1];
  const names = [...(table ?? "").matchAll(/\{\s*"([^"]*)",\s*(\w+)/g)];
  const listed = /enum\s*\{([^{}]*?),\s*PENALTIES\s*,?\s*\}/.exec(c)?.[1];
  const idents = (listed ?? "").split(",").map((s) => s.trim());
  if (!names.length || names.length !== idents.length)
    throw new Error(`pact.c: ${names.length} penalties, ${idents.length} names`);
  return names.map(([, name, weight], k) => {
    if (!name) return idents[k]!;
    const alike = names.filter((n) => n[1] === name).length > 1;
    return alike ? `${name} (weight ${weight})` : name;
  });
}

interface QuestRecord {
  id: number;
  hub: string;
  rank: string | null;
  stars: number;
  map: number;
  time_limit_minutes: number;
  target?: { monster?: number } | null;
  large_monsters?: { monster: number }[] | null;
}

/** With a quest's stars: they're G-rank's, 1 to 3. The game keeps those as 9 to 11 stars. */
export const G_RANK = 0x10;

/** The quests' own: the monster is a quest's target, or for one with another goal the first large monster in it. */
function questFacts(data: string): Pick<Labels, "monsters" | "stars" | "places"> {
  const monsters: Record<string, number> = {};
  const stars: Record<string, number> = {};
  const places: Labels["places"] = {};
  for (const board of BOARDS)
    for (const quest of readRawData<{ quests: QuestRecord[] }>(data, "quests", `${board}.json`)
      .quests) {
      const { id, hub, rank, stars: level, target, large_monsters: large } = quest;
      places[id] = [quest.map, quest.time_limit_minutes];
      const monster = target?.monster ?? large?.[0]?.monster;
      if (monster) monsters[id] = monster;
      // The Village goes on to 9 stars of its own. The Training School and the like have no rank.
      if (rank) stars[id] = hub !== "village" && level > 8 ? G_RANK | (level - 8) : level;
    }
  return { monsters, stars, places };
}

/** The labels, from the repo's files. */
export function gameLabels(): Labels {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const strings = readData<Record<string, Names>>(root + "data", "strings", "en.json");
  return {
    quest: strings.quest!,
    item: strings.item!,
    pieces: PIECES.map((kind) => strings[kind]!),
    pacts: pactNames(readFileSync(root + "packages/whetstone/blob/pact.c", "utf8")),
    ...questFacts(root + "data"),
  };
}

declare const GAME_LABELS: Labels | undefined;
const LABELS: Labels = typeof GAME_LABELS === "object" ? GAME_LABELS : gameLabels();

/** The weapon classes, by the game's number. */
const CLASSES = [
  "Great Sword",
  "Heavy Bowgun",
  "Hammer",
  "Lance",
  "Sword & Shield",
  "Light Bowgun",
  "Dual Blades",
  "Long Sword",
  "Hunting Horn",
  "Gunlance",
  "Bow",
];
const RANGED = new Set(["Heavy Bowgun", "Light Bowgun", "Bow"]);

/** A quest of the game's by its number, if it's one: in English, as all of Whetstone's text is. */
export const questName = (id: number): string | undefined => LABELS.quest[id];

/** The monster a quest of the game's is for, if any. */
export const questMonster = (id: number): number | undefined => LABELS.monsters[id];

/** A quest of the game's stars: 1-9, or G_RANK and 1-3; none for one with no rank. */
export const questStars = (id: number): number | undefined => LABELS.stars[id];

/** The map a quest of the game's is on (strings' `map`), and its time limit in minutes. */
export const questPlace = (id: number): [map: number, limit: number] | undefined =>
  LABELS.places[id];

/** A quest: its number, and its name if the disc has it (not an event quest the server gave). */
export function questLabel(id: number): string {
  const name = questName(id);
  return name ? `${id} "${name}"` : String(id);
}

export const itemLabel = (id: number) => LABELS.item[id] ?? `item ${id}`;

/** A piece of equipment, by the equipment box's type. */
export const pieceLabel = (type: number, id: number) =>
  LABELS.pieces[type]?.[id] ?? `equipment ${type}/${id}`;

export function weaponLabel(weaponClass: number, id: number): string {
  const name = CLASSES[weaponClass];
  if (!name) return `weapon ${weaponClass}/${id}`;
  return `${name} ${pieceLabel(RANGED.has(name) ? 6 : 5, id)}`;
}

export const pactLabel = (n: number) => `#${n} ${LABELS.pacts[n] ?? "unknown"}`;

/** A card, 12 bytes: the blob's `struct rf_vote_card` (pacts.ts's CARDS). */
const CARD = 12;
const ZENNY = 0;
const DRAWS = 1;
const JACKPOT = 4;
const ITEM = 0xff;
const NO_ITEM = 0xffff;

/** What a card (0-2) of `cards` pays: an item or a piece (`item`), and what's no thing in the rewards. */
export function rewardParts(cards: Uint8Array, k: number): { label: string; item: boolean }[] {
  const view = new DataView(cards.buffer, cards.byteOffset + k * CARD, CARD);
  const [reward, type, amount] = [view.getUint8(1), view.getUint8(2), view.getUint8(3)];
  const id = view.getUint16(4, true);
  const zenny = view.getUint32(8, true);
  if (reward === DRAWS)
    return [{ label: `${amount} more quest reward${amount === 1 ? "" : "s"}`, item: false }];
  const parts: { label: string; item: boolean }[] = [];
  if (reward !== ZENNY && id !== NO_ITEM)
    parts.push({
      label: type === ITEM ? `${itemLabel(id)} x${amount}` : pieceLabel(type, id),
      item: true,
    });
  if (zenny || !parts.length) parts.push({ label: `${zenny}z`, item: false });
  return parts;
}

export const rewardLabel = (cards: Uint8Array, k: number) =>
  rewardParts(cards, k)
    .map((part) => part.label)
    .join(" and ");

export const isJackpot = (cards: Uint8Array, k: number) => cards[k * CARD + 1] === JACKPOT;

/** A card: its pact, and what it pays. */
export const cardLabel = (cards: Uint8Array, k: number) =>
  `${pactLabel(cards[k * CARD]!)} for ${rewardLabel(cards, k)}`;

/** The numbers of the cards in a mask, 0-2. */
export const cardsIn = (mask: number) => [0, 1, 2].filter((k) => mask & (1 << k));
