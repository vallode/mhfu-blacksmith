/**
 * Rare item sound (`pouch.rareSound`): picking up a rare monster material
 * plays the sound the game keeps for eggs, in place of the everyday one.
 *
 * What the game does (the EBOOT, EU addresses):
 *
 * - A carve, gather or dropped item goes through one function (EU
 *   0x08831FF8), which adds it to the pouch and calls `got(sound, item)` (EU
 *   0x088860A0). The pouch's swap, when it's full, calls the same one (EU
 *   0x0881E6C0).
 * - `got` reads the u16 at `+0xA` of the item's record in the item table and
 *   plays a track by it: 0 the everyday sound (EU 0x18F6), 2 the one for what
 *   is carried in both hands (EU 0x18F7: the eggs, the Powderstone, the Khezu
 *   Whelp and some treasures) and 3 the Ruststones' and Ancient Stones' (EU
 *   0x18F8), which a few treasures have too. Nothing else reads the field.
 * - The three tracks are always in memory: in quests, the town and the title
 *   (the sound object's first six slots), so each can play anywhere.
 *
 * So the patch is data: the field becomes 2 for each rare item. A Ruststone
 * keeps its own sound. Fishing plays the everyday sound itself and the reward
 * screen none, so neither changes.
 *
 * The game's rarity doesn't tell a rare item: more than half of what can be
 * picked up is Rare 5. Rare here is a monster's Rare 5 or up and never a
 * likely find: at most `RARE_CHANCE` in every carve, shiny, capture and break
 * list it's in, and in every gathering point's table (mining, gathering, bug
 * catching), which gives what it gives with the same sound. The lists and
 * tables are the disc's as a randomizer left them.
 */
import { readGatheringItems } from "mhfu-extract/src/quests/gathering.js";
import { ITEM_ENTRY_SIZE } from "mhfu-extract/src/tables/offsets.js";
import type { Edits } from "../edits.js";
import { findItemTable, type ItemTable } from "../game/item-table.js";
import type { GameData } from "../game/load.js";
import { readMonsterDrops } from "../game/monster-rewards.js";
import { itemName } from "../names.js";
import { notApplied, type Report } from "../report.js";

const TITLE = "Rare item sound";

/** In an item's record: its rarity less one (u8), and the sound it's picked up with (u16). */
export const RARITY_FIELD = 2;
export const SOUND_FIELD = 0xa;
export const SOUND = { everyday: 0, egg: 2, ruststone: 3 } as const;

/** The best chance, in percent, a rare item has in any list: a Rathalos Plate's, from a tail. */
export const RARE_CHANCE = 12;
/** Rare 5, the rarity nearly every monster material from High Rank on has. */
const RARE_RARITY = 5;

/** Items whose sound is known: the first and last Ruststone and Ancient Stone, the three eggs, a Potion and a Herb. */
export const KNOWN_SOUNDS: readonly [number, number][] = [
  [819, SOUND.ruststone],
  [828, SOUND.ruststone],
  [876, SOUND.egg],
  [877, SOUND.egg],
  [878, SOUND.egg],
  [7, SOUND.everyday],
  [163, SOUND.everyday],
];

/** An item and its chance, in percent, in one list or gathering table. */
export interface ItemChance {
  itemId: number;
  chance: number;
}

/**
 * Each gathering point table's items and chances, in every quest, as the
 * edits so far left them. A table's values add up to 100: each is a chance.
 */
export function readGatherChances(game: GameData, edits: Edits): ItemChance[] {
  const out: ItemChance[] = [];
  for (const quest of game.quests) {
    const { slots } = readGatheringItems(edits.questNow(quest), quest.parsed);
    const tables = new Map<number, Map<number, number>>();
    for (const { table, itemId, value } of slots) {
      const items = tables.get(table) ?? new Map<number, number>();
      items.set(itemId, (items.get(itemId) ?? 0) + value);
      tables.set(table, items);
    }
    for (const items of tables.values()) {
      for (const [itemId, chance] of items) out.push({ itemId, chance });
    }
  }
  return out;
}

/**
 * The items `drops` gives at some chance, never over `RARE_CHANCE` there or
 * in `gathers`, in order.
 */
export function unlikelyDrops(
  drops: readonly ItemChance[],
  gathers: readonly ItemChance[] = [],
): number[] {
  const best = new Map<number, number>();
  for (const { itemId, chance } of drops) {
    if (chance > 0) best.set(itemId, Math.max(best.get(itemId) ?? 0, chance));
  }
  for (const { itemId, chance } of gathers) {
    const known = best.get(itemId);
    if (known !== undefined) best.set(itemId, Math.max(known, chance));
  }
  return [...best]
    .filter(([, chance]) => chance <= RARE_CHANCE)
    .map(([id]) => id)
    .sort((a, b) => a - b);
}

/** Gives each rare item among `drops` the egg's sound; the items, or why not. */
export function setRareSounds(
  eboot: Buffer,
  table: ItemTable,
  drops: readonly ItemChance[],
  gathers: readonly ItemChance[] = [],
): number[] | string {
  const record = (id: number) => table.base + id * ITEM_ENTRY_SIZE;
  const sound = (id: number) => eboot.readUInt16LE(record(id) + SOUND_FIELD);
  if (!KNOWN_SOUNDS.every(([id, known]) => sound(id) === known)) {
    return "this EBOOT's item sounds don't match";
  }
  const rare = unlikelyDrops(drops, gathers).filter(
    (id) =>
      id < table.count &&
      eboot.readUInt8(record(id) + RARITY_FIELD) + 1 >= RARE_RARITY &&
      sound(id) === SOUND.everyday,
  );
  for (const id of rare) eboot.writeUInt16LE(SOUND.egg, record(id) + SOUND_FIELD);
  return rare;
}

export function addRareSound(game: GameData, edits: Edits): Report {
  const table = findItemTable(game);
  if (!table) return notApplied(TITLE, "this EBOOT's item table doesn't match");
  const rare = setRareSounds(
    edits.eboot(),
    table,
    readMonsterDrops(game, edits),
    readGatherChances(game, edits),
  );
  if (typeof rare === "string") return notApplied(TITLE, rare);
  return {
    title: TITLE,
    notes: [
      `Picking up one of these plays the sound an egg does. Each is at most a ${RARE_CHANCE}% drop wherever monsters give it, and at most ${RARE_CHANCE}% at any gathering point. Ruststones and Ancient Stones keep their own.`,
    ],
    lines: rare.map((id) => ({ where: "Rare items", text: itemName(id) })),
    summary: `${TITLE}: ${rare.length} items`,
  };
}
