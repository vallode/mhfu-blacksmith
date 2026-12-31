/**
 * Every weapon model, split as armor is (`armor.ts`): a weapon's file holds one
 * texture of the same kind. A weapon has no set to be judged in, so its body
 * is its own main color.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { cachePaths } from "mhfu-extract/src/cli/paths.js";
import { WEAPON_MODELS } from "../../src/patches/dyes.js";
import {
  judgeArmor,
  pickedSplit,
  readTextureOf,
  type Armor,
  type Judged,
  type ModelFile,
  type Picks,
} from "./armor.js";
import { bodyShare, ownBody, sortPiece, splitPiece } from "./split.js";

export const weaponFile = (model: number): ModelFile =>
  `weapon/we${String(model).padStart(3, "0")}`;

const readRaw = <T>(file: string) =>
  JSON.parse(readFileSync(path.join(cachePaths().extracted, file), "utf8")) as T;

/** The names of the weapons that use each model, the Blademaster's then the Gunner's. */
function weaponNames(): Map<ModelFile, string[]> {
  const names = readRaw<Record<"melee" | "ranged", Record<string, string>>>("equipment-names.json");
  const { weapons } = readRaw<{
    weapons: { table: string; index: number; fields: { modelId: number } }[];
  }>("raw/weapons.json");
  const guns = readRaw<{ weapons: { index: number; modelId: number }[] }>("raw/gunner.json");
  const out = new Map<ModelFile, string[]>();
  const add = (model: number, name: string | undefined) => {
    if (!name) return;
    const file = weaponFile(model);
    const known = out.get(file) ?? [];
    if (!known.includes(name)) out.set(file, [...known, name]);
  };
  for (const { table, index, fields } of weapons)
    if (table === "bm") add(fields.modelId, names.melee[index]);
  for (const { index, modelId } of guns.weapons) add(modelId, names.ranged[index]);
  return out;
}

function judgeWeapons(picks: Picks): Pick<Armor, "models" | "names"> {
  const models = new Map<ModelFile, Judged>();
  for (let model = 0; model < WEAPON_MODELS; model++) {
    const file = weaponFile(model);
    const texture = readTextureOf(file);
    if (!texture) continue;
    const piece = sortPiece(texture);
    const body = ownBody(piece);
    const pick = picks[file];
    models.set(file, {
      file,
      piece,
      body,
      split: pick ? pickedSplit(piece, pick, body) : splitPiece(piece, body),
      outfit: [file],
      fit: bodyShare(piece, body),
      picked: !!pick,
    });
  }
  return { models, names: weaponNames() };
}

/** Every armor and weapon model, judged. The dyes' colors are learned from the armor alone. */
export function judgeAll(picks: Picks): Armor {
  const armor = judgeArmor(picks);
  const weapons = judgeWeapons(picks);
  const models = new Map([...armor.models, ...weapons.models]);
  const unknown = Object.keys(picks).filter((file) => !models.has(file));
  if (unknown.length)
    throw new Error(`picks for models no armor or weapon uses: ${unknown.join(", ")}`);
  return { models, names: new Map([...armor.names, ...weapons.names]), ramps: armor.ramps };
}
