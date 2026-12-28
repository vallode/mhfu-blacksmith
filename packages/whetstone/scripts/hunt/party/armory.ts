/**
 * The game's armor tables, and what they say a hunter must be drawn in. It's
 * worked out from the save and the tables alone, not from the blob's answers,
 * so a mistake in the blob shows as a model that isn't the one expected.
 */
import { AT } from "../layout.js";
import type { Psp } from "../psp.js";

export const PARTS = ["legs", "head", "chest", "arms", "waist"] as const;
export type Part = (typeof PARTS)[number];

const ROW = 40;
/** Each part's table: where it is, and its rows (docs/items.md, "Wardrobe"). */
const TABLES: Record<Part, { at: number; rows: number }> = {
  legs: { at: AT.legs, rows: 420 },
  head: { at: AT.head, rows: 436 },
  chest: { at: AT.chest, rows: 420 },
  arms: { at: AT.arms, rows: 411 },
  waist: { at: AT.waist, rows: 409 },
};
/** A model's file is this plus its number: men's, then women's. */
const FILE_BASE: Record<Part, [number, number]> = {
  legs: [1715 + AT.armorFiles, 62 + AT.armorFiles],
  head: [2059 + AT.armorFiles, 406 + AT.armorFiles],
  chest: [2400 + AT.armorFiles, 746 + AT.armorFiles],
  arms: [2742 + AT.armorFiles, 1086 + AT.armorFiles],
  waist: [3080 + AT.armorFiles, 1419 + AT.armorFiles],
};
const RANGED = 6;

export interface Piece {
  /** The model a man and a woman are drawn in; 0 for none. */
  models: [number, number];
}

export interface Weapon {
  model: number;
  type: number;
}

export interface Armory {
  armor: Record<Part, Piece[]>;
  /** By box type, melee and ranged, then ID. */
  weapons: Record<number, Weapon[]>;
}

const MELEE = 5;
const WEAPONS: Record<number, { at: number; row: number; rows: number }> = {
  [MELEE]: { at: AT.melee, row: 24, rows: 1150 },
  [RANGED]: { at: AT.ranged, row: 28, rows: 354 },
};
/** Each weapon model's type, a byte: what the game takes its motions from. */
const MODEL_TYPES = { at: AT.modelTypes, models: 553 };
const WEAPON_FILE = AT.weaponFile;
const TYPES = [
  "Great Sword",
  "Heavy Bowgun",
  "Hammer",
  "Lance",
  "Sword & Shield",
  "Light Bowgun",
  "Dual Blades",
  "Long Sword",
  "Gunlance",
  "Hunting Horn",
  "Bow",
];
export const typeName = (type: number) => TYPES[type] ?? `weapon type ${type}`;

export async function readArmory(psp: Psp): Promise<Armory> {
  const parts = await Promise.all(
    PARTS.map(async (part) => {
      const { at, rows } = TABLES[part];
      const raw = await psp.read(at, rows * ROW);
      const pieces = Array.from({ length: rows }, (_, id): Piece => {
        const row = id * ROW;
        return { models: [raw.readUInt16LE(row), raw.readUInt16LE(row + 2)] };
      });
      return [part, pieces] as const;
    }),
  );
  const types = await psp.read(MODEL_TYPES.at, MODEL_TYPES.models);
  const weapons = await Promise.all(
    Object.entries(WEAPONS).map(async ([kind, { at, row, rows }]) => {
      const raw = await psp.read(at, row * rows);
      const all = Array.from({ length: rows }, (_, id): Weapon => {
        const model = raw.readUInt16LE(id * row);
        return { model, type: types[model] ?? -1 };
      });
      return [kind, all] as const;
    }),
  );
  return {
    armor: Object.fromEntries(parts) as Armory["armor"],
    weapons: Object.fromEntries(weapons),
  };
}

const weaponAt = (armory: Armory, weapon: string): Weapon | undefined => {
  const [kind, id] = weapon.split(":").map(Number);
  return armory.weapons[kind!]?.[id!];
};

/** What the weapon held must be drawn as: the look's if it's of the same type, else itself. */
export function expectedWeapon(
  armory: Armory,
  held: string,
  look: string,
): { file: number; type: number } | null {
  const real = weaponAt(armory, held);
  if (!real) return null;
  const over = weaponAt(armory, look);
  const { model, type } = over?.type === real.type ? over : real;
  return { file: WEAPON_FILE + model, type };
}

/** The type of weapon a file is, for saying what a wrong one is. */
export function typeOfFile(armory: Armory, file: number): number | undefined {
  return Object.values(armory.weapons)
    .flat()
    .find(({ model }) => WEAPON_FILE + model === file)?.type;
}

/**
 * The file a part must be drawn from: the look's piece if it has a model
 * for the hunter's sex, else the piece worn. Which class either is for doesn't
 * matter: a Gunner's look is meant to show on a Blademaster. Null for a bare part: skin or hair, one of
 * many files, but none that a piece is drawn from.
 */
export function expectedFile(
  armory: Armory,
  part: Part,
  { worn, look, sex }: { worn: number; look: number; sex: number },
): number | null {
  const pieces = armory.armor[part];
  const shown = look && pieces[look]?.models[sex ? 1 : 0] ? look : worn;
  const model = pieces[shown]?.models[sex ? 1 : 0] ?? 0;
  if (!model) return null;
  return FILE_BASE[part][sex ? 1 : 0] + model;
}

/** The pieces drawn from a file, for saying what a wrong one is. */
export function piecesOf(armory: Armory, part: Part, file: number, sex: number): number[] {
  const model = file - FILE_BASE[part][sex ? 1 : 0];
  if (model <= 0) return [];
  return armory.armor[part].flatMap(({ models }, id) =>
    models[sex ? 1 : 0] === model ? [id] : [],
  );
}
