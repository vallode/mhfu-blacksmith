/**
 * `build-data`'s `equipment-names` target: renames the weapons and armor in
 * `data/mhfu/strings/en.json` to the disc's names (`extract`'s
 * `equipment-names.json`), keeping each old name as an alias, which the site
 * redirects its old pages by. Records refer to equipment by ID, so recipes,
 * upgrade trees and quests follow. Where the disc names nothing (other
 * releases' gear), the committed name stays.
 */
import { writeFileSync } from "node:fs";
import { clearStringsCache, readStringsDoc, serializeStrings, stringsPath } from "game-data";
import { GAME } from "../game.js";
import type { EquipmentNames } from "../strings/skill-item-names.js";

export interface EquipmentNameChange {
  table: keyof EquipmentNames;
  id: number;
  before: string;
  after: string;
}

/** Renames `data/mhfu/strings` equipment to `names`; returns what changed. */
export function renameEquipment(
  dataDir: string,
  names: EquipmentNames,
  dryRun = false,
): EquipmentNameChange[] {
  const doc = structuredClone(readStringsDoc(dataDir, GAME));
  const changes: EquipmentNameChange[] = [];
  for (const [table, byId] of Object.entries(names) as [
    keyof EquipmentNames,
    Record<string, string>,
  ][]) {
    const strings = doc[table] ?? {};
    for (const [id, before] of Object.entries(strings)) {
      const after = byId[id];
      if (after === undefined || after === before) continue;
      strings[id] = after;
      const aliases = (((doc.aliases ??= {})[table] ??= {})[id] ??= []);
      if (!aliases.includes(before)) aliases.push(before);
      changes.push({ table, id: Number(id), before, after });
    }
  }
  if (changes.length > 0 && !dryRun) {
    writeFileSync(stringsPath(dataDir, GAME), serializeStrings(doc));
    clearStringsCache();
  }
  return changes;
}
