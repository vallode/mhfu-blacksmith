/**
 * Names for hints and the spoiler log: items and equipment from the
 * extractor's built-in table (`strings/names.ts`), monsters as the disc
 * being randomized names them (`monsterNames`), passed to whatever writes
 * them.
 */
import { getNameResolver, type NameTable } from "mhfu-extract/src/strings/names.js";
import { MONSTER_NAME_FILE } from "mhfu-extract/src/strings/monster-names.js";
import {
  monsterNameIndexes,
  readDiscMonsterNames,
  type GameData,
  type LoadedQuest,
} from "./game/load.js";
import { LOCALE_INFO, type Locale } from "./locale.js";

const names = getNameResolver();

/** A monster's name by emID. */
export type MonsterNames = (emId: number) => string;

/** The built-in names: a JP disc's, or an EU disc's whose names can't be read. */
export const builtInMonsterNames: MonsterNames = (emId) =>
  names.resolve("emID", emId) ?? `Monster ${emId}`;

/** Monsters named as `game`'s disc names them (`GameData.monsterNames`), else as the built-in table does. */
export function monsterNames(game: Pick<GameData, "monsterNames">): MonsterNames {
  const disc = game.monsterNames;
  return disc ? (emId) => disc[emId] ?? `Monster ${emId}` : builtInMonsterNames;
}

/**
 * Monsters named in `locale`, by the message file EU and US discs have for it;
 * as `monsterNames` where the disc has none.
 */
export function localizedMonsterNames(
  game: Pick<GameData, "monsterNames"> & Partial<Pick<GameData, "region" | "dataBin" | "eboot">>,
  locale: Locale,
): MonsterNames {
  const fallback = monsterNames(game);
  const { region, dataBin, eboot } = game;
  const file = LOCALE_INFO[locale].messageFile;
  if (!region || region === "jp" || !dataBin || !eboot || !file || file === MONSTER_NAME_FILE)
    return fallback;
  const { names } = readDiscMonsterNames(dataBin, eboot, monsterNameIndexes(region), file);
  return names ? (emId) => names[emId] ?? fallback(emId) : fallback;
}

export function itemName(id: number): string {
  return names.resolve("ItemID", id) ?? `Item ${id}`;
}

export function tableName(table: NameTable, id: number): string | null {
  return names.resolve(table, id);
}

export function questLabel(quest: LoadedQuest): string {
  const id = String(quest.parsed.header.questId).padStart(5, "0");
  const title = quest.parsed.strings?.title;
  return title ? `${id} ${title}` : id;
}
