import assert from "node:assert/strict";
import { test } from "node:test";
import { ITEM_ENTRY_SIZE } from "mhfu-extract/src/tables/offsets.js";
import type { MonsterDrop } from "../src/game/monster-rewards.js";
import type { ItemTable } from "../src/game/item-table.js";
import {
  KNOWN_SOUNDS,
  RARE_CHANCE,
  RARITY_FIELD,
  SOUND,
  SOUND_FIELD,
  setRareSounds,
  unlikelyDrops,
} from "../src/patches/rare-sound.js";

const TABLE: ItemTable = { base: 0x100, count: 1117, priceField: 12 };
const at = (id: number) => TABLE.base + id * ITEM_ENTRY_SIZE;

/** An EBOOT with the item table's sounds as the game has them, and each item at `rarity`. */
function eboot(rarity: Record<number, number> = {}): Buffer {
  const buf = Buffer.alloc(at(TABLE.count));
  for (const [id, sound] of KNOWN_SOUNDS) buf.writeUInt16LE(sound, at(id) + SOUND_FIELD);
  for (let id = 820; id <= 827; id++) buf.writeUInt16LE(SOUND.ruststone, at(id) + SOUND_FIELD);
  for (const [id, r] of Object.entries(rarity)) buf[at(Number(id)) + RARITY_FIELD] = r - 1;
  return buf;
}

const drop = (itemId: number, chance: number, how = "carve"): MonsterDrop => ({
  emId: 1,
  how,
  band: "high",
  itemId,
  chance,
});

test("an item is unlikely when no list gives it more than a Rathalos Plate's tail chance", () => {
  assert.equal(RARE_CHANCE, 12);
  const drops = [
    drop(551, 3),
    drop(551, RARE_CHANCE, "tail"),
    drop(551, 6, "capture"),
    drop(675, 4, "shiny"),
    // An Akantor Fang: 5% from a carve, 80% from a break.
    drop(807, 5),
    drop(807, 80, "break"),
    drop(300, 13),
  ];
  assert.deepEqual(unlikelyDrops(drops), [551, 675]);
});

test("an item that only shows up at 0% isn't a drop", () => {
  assert.deepEqual(unlikelyDrops([drop(551, 3), drop(900, 0, "break")]), [551]);
});

test("a likely find at a gathering point isn't rare, and gathering alone doesn't make an item rare", () => {
  const drops = [drop(210, 8), drop(217, 10), drop(551, 3)];
  const gathers = [
    { itemId: 210, chance: 14 }, // Firestone: mined at 14%
    { itemId: 217, chance: 5 }, // Purecrystal: mined at 5%
    { itemId: 300, chance: 2 }, // never from a monster
  ];
  assert.deepEqual(unlikelyDrops(drops, gathers), [217, 551]);
  const buf = eboot({ 210: 5, 217: 5, 300: 5, 551: 5 });
  assert.deepEqual(setRareSounds(buf, TABLE, drops, gathers), [217, 551]);
  assert.equal(buf.readUInt16LE(at(210) + SOUND_FIELD), SOUND.everyday);
});

test("rare items get the egg's sound; common, low-rarity and Ruststone-sounding ones keep theirs", () => {
  const buf = eboot({ 551: 5, 675: 5, 300: 5, 356: 4, 819: 5, 876: 4 });
  const before = Buffer.from(buf);
  const drops = [
    drop(551, 3), // Rathalos Plate: rare
    drop(675, 4), // Monoblos Heart: rare
    drop(300, 40), // Wyvern Stone here: too likely
    drop(356, 7), // Velocidrome Head: Rare 4
    drop(819, 2), // a Ruststone keeps its sound
    drop(876, 1), // an egg already has it
    drop(1200, 1), // past the table
  ];
  assert.deepEqual(setRareSounds(buf, TABLE, drops), [551, 675]);
  const sound = (id: number) => buf.readUInt16LE(at(id) + SOUND_FIELD);
  assert.deepEqual([sound(551), sound(675)], [SOUND.egg, SOUND.egg]);
  assert.deepEqual(
    [sound(300), sound(356), sound(819), sound(876)],
    [SOUND.everyday, SOUND.everyday, SOUND.ruststone, SOUND.egg],
  );
  // Nothing else in the table changes.
  for (let i = 0; i < buf.length; i += 2) {
    if (i === at(551) + SOUND_FIELD || i === at(675) + SOUND_FIELD) continue;
    assert.equal(buf.readUInt16LE(i), before.readUInt16LE(i), `0x${i.toString(16)}`);
  }
});

test("an EBOOT whose item sounds aren't the game's is left alone", () => {
  const buf = eboot({ 551: 5 });
  buf.writeUInt16LE(SOUND.everyday, at(876) + SOUND_FIELD);
  const before = Buffer.from(buf);
  assert.equal(setRareSounds(buf, TABLE, [drop(551, 3)]), "this EBOOT's item sounds don't match");
  assert.ok(buf.equals(before));
});
