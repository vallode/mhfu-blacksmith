/**
 * Where the blob's crowd finds each piece of equipment on the disc
 * (`rf_ghost_gear`, read by `blob/ghost-gear.c`): the village ghosts nearest
 * the hunter wear their players' own armor and weapon, loaded from DATA.BIN
 * while the game runs.
 *
 * A player's equipment comes over the network as its record's bytes: a
 * weapon and five armor pieces of 12 bytes, each `present, kind, id (u16)`
 * and its decorations. The kinds are 0 plate, 1 gauntlets, 2 waist, 3
 * leggings, 4 helmet, 5 a Blademaster's weapon and 6 a Gunner's; the id is
 * the piece's place in that kind's table in the EBOOT, whose rows start with
 * its model (armor: the male model, then the female one). A model is a file
 * of DATA.BIN: `player/<m|f>/<folder>/…NNN.pac`, or `weapon/weNNN.pac`.
 *
 * Table layout (little-endian; offsets are bytes from the table's start):
 * - word 0: flags, bit 0 set when DATA.BIN is stored through the game's
 *   cipher; word 1: the offset of the cipher's 256-byte decode table, or 0;
 * - from byte 8, a sex (male, female), `GEAR_SEX_FILES` u16 file numbers:
 *   the hairstyle a hunter without a helmet has, the face, the skin's
 *   textures, and the clothes in place of a missing plate, gauntlets, waist
 *   and leggings;
 * - from byte `GEAR_KINDS_AT`, a kind (0 to 6), two words: how many pieces
 *   it has, and the offset of their files, four bytes a piece: for armor a
 *   u16 pair (male, female), for weapons a u16 and the weapon's type (a
 *   byte, the game's own number: 0 great sword to 10 bow; `NO_TYPE` for a
 *   model that has none);
 * - word `GEAR_MASKS_WORD`: the offset of a byte a helmet (by id), which of
 *   the face's materials it hides: `FACE_MASK`'s bits for a man, and shifted
 *   left 4 for a woman.
 *
 * A file number of `NO_FILE` is a piece with no model on this disc: nothing
 * is drawn for it. Any other is written with its size: the file's number in
 * the low `FILE_BITS` bits, and its sectors less one above them, so the
 * blob knows what a hunter's set takes before it reads any of it.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { DATA_CIPHER_DECODE_TABLE } from "mhfu-extract/src/container/data-cipher-tables.js";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import {
  facePath,
  FACE_MASKS,
  hairstylePath,
  HUNTER_FACE,
  HUNTER_HAIRSTYLE,
} from "mhfu-extract/src/models/look.js";
import { skinTexturePath } from "mhfu-extract/src/models/skin.js";
import {
  armorModelPath,
  readArmorModelIds,
  type SiteArmorSlot,
} from "mhfu-extract/src/tables/armor-models.js";
import {
  readBlademasterWeapons,
  readGunnerWeapons,
  readModelToWeaponType,
  WEAPON_TYPE_NAMES,
} from "mhfu-extract/src/tables/weapons.js";
import type { GameData } from "../game/load.js";

export const NO_FILE = 0xffff;
export const NO_TYPE = 0xff;
/** A written file number's bits; its sectors less one are the four above them. */
export const FILE_BITS = 12;
/** The most sectors a file may have to be written: four bits' worth. */
export const MOST_SECTORS = 0x10000 >> FILE_BITS;
/** The table's armor kinds, in its own order: the blob's `slot_kind` gives each of a record's slots its own. */
export const GEAR_ARMOR_KINDS: readonly SiteArmorSlot[] = [
  "plate",
  "gauntlets",
  "waist",
  "leggings",
  "helmet",
];
export const GEAR_KINDS = 7;
export const GEAR_SEX_FILES = 8;
export const GEAR_KINDS_AT = 8 + 2 * GEAR_SEX_FILES * 2;
export const GEAR_MASKS_WORD = (GEAR_KINDS_AT + GEAR_KINDS * 8) / 4;
const HEADER_BYTES = (GEAR_MASKS_WORD + 1) * 4;

/** A sex's files that aren't equipment. */
export interface GearLook {
  hair: number;
  face: number;
  skin: number;
  /** The clothes under a missing plate, gauntlets, waist and leggings. */
  clothes: readonly [number, number, number, number];
}

/** What the table holds, apart from where it lands. */
export interface GhostGear {
  encrypted: boolean;
  /** Male, female. */
  looks: readonly [GearLook, GearLook];
  /** Kinds 0 to 4 (`GEAR_ARMOR_KINDS`), a piece `[male file, female file]`. */
  armor: readonly (readonly (readonly [number, number])[])[];
  /** Kinds 5 and 6, a piece `[file, weapon type]` (the game's type number, `NO_TYPE` for none). */
  weapons: readonly [
    readonly (readonly [number, number])[],
    readonly (readonly [number, number])[],
  ];
  /** A helmet (kind 4) its face masks: male, then female. */
  masks: readonly (readonly [number, number])[];
  /** Each file's size in sectors, for every file above but `NO_FILE`. */
  sectors: ReadonlyMap<number, number>;
}

/**
 * `file` as the table has it: its number, and its sectors above them. One
 * that doesn't fit (a number past `FILE_BITS`, a size not 1 to
 * `MOST_SECTORS`) is `NO_FILE`, so only that piece is drawn bare.
 */
export function fileWord(file: number, sectors: ReadonlyMap<number, number>): number {
  if (file === NO_FILE || file >= (1 << FILE_BITS) - 1) return NO_FILE;
  const size = sectors.get(file);
  if (size === undefined || !Number.isInteger(size) || size < 1 || size > MOST_SECTORS)
    return NO_FILE;
  return file | ((size - 1) << FILE_BITS);
}

/** A disc whose hunter's own files the table can't hold: a reason to leave the ghosts out, not a bug. */
export class GearFitError extends RangeError {}

const SEXES = ["m", "f"] as const;
const SECTOR = 2048;

/** The table for `gear`. */
export function layoutGhostGear(gear: GhostGear): Buffer {
  for (const [, type] of gear.weapons.flat()) {
    if (!Number.isInteger(type) || type < 0 || type > NO_TYPE)
      throw new RangeError(`a weapon type ${type} doesn't fit a byte`);
  }
  for (const list of [...gear.armor.flat(2), ...gear.weapons.flat().map(([file]) => file)]) {
    if (!Number.isInteger(list) || list < 0 || list > NO_FILE)
      throw new RangeError(`a file number ${list} doesn't fit 16 bits`);
  }
  if (gear.armor.length !== GEAR_ARMOR_KINDS.length)
    throw new RangeError(`${gear.armor.length} kinds of armor, not ${GEAR_ARMOR_KINDS.length}`);
  const at = (file: number) => fileWord(file, gear.sectors);
  const parts: Buffer[] = [];
  let cursor = HEADER_BYTES;
  const put = (data: Buffer): number => {
    const at = cursor;
    const padded = Buffer.alloc(Math.ceil(data.length / 4) * 4);
    data.copy(padded);
    parts.push(padded);
    cursor += padded.length;
    return at;
  };
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32LE(gear.encrypted ? 1 : 0, 0);
  header.writeUInt32LE(gear.encrypted ? put(Buffer.from(DATA_CIPHER_DECODE_TABLE)) : 0, 4);
  gear.looks.forEach((look, sex) => {
    // Every hunter is drawn with these: without them the table is no use.
    for (const file of [look.hair, look.face, look.skin, look.clothes[3]!]) {
      if (at(file) === NO_FILE)
        throw new GearFitError(`the ${SEXES[sex]} hunter's file ${file} doesn't fit the table`);
    }
    const files = [look.hair, look.face, look.skin, ...look.clothes, NO_FILE];
    files.forEach((file, k) => header.writeUInt16LE(at(file), 8 + (sex * GEAR_SEX_FILES + k) * 2));
  });
  gear.armor.forEach((pieces, kind) => {
    const files = Buffer.alloc(pieces.length * 4);
    pieces.forEach(([male, female], id) => {
      files.writeUInt16LE(at(male), id * 4);
      files.writeUInt16LE(at(female), id * 4 + 2);
    });
    header.writeUInt32LE(pieces.length, GEAR_KINDS_AT + kind * 8);
    header.writeUInt32LE(put(files), GEAR_KINDS_AT + kind * 8 + 4);
  });
  gear.weapons.forEach((pieces, k) => {
    const kind = GEAR_ARMOR_KINDS.length + k;
    const files = Buffer.alloc(pieces.length * 4);
    pieces.forEach(([file, type], id) => {
      files.writeUInt16LE(at(file), id * 4);
      files.writeUInt8(type, id * 4 + 2);
    });
    header.writeUInt32LE(pieces.length, GEAR_KINDS_AT + kind * 8);
    header.writeUInt32LE(put(files), GEAR_KINDS_AT + kind * 8 + 4);
  });
  const helmets = gear.armor[GEAR_ARMOR_KINDS.indexOf("helmet")]!.length;
  const masks = Buffer.alloc(helmets);
  gear.masks.slice(0, helmets).forEach(([male, female], id) => {
    masks[id] = (male & 0xf) | ((female & 0xf) << 4);
  });
  header.writeUInt32LE(put(masks), GEAR_MASKS_WORD * 4);
  return Buffer.concat([header, ...parts]);
}

/** What `game`'s disc has for every piece of equipment, or why it can't be read. */
export function ghostGear(game: GameData): GhostGear | string {
  if (!game.eboot) return "the EBOOT isn't readable";
  const names = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
  const file = (path: string): number => {
    const index = names.get(path);
    return index === undefined || index >= game.dataBin.fileCount || index >= NO_FILE
      ? NO_FILE
      : index;
  };
  try {
    const reader = new BinaryReader(game.eboot);
    // A helmet with model 0 shows the hunter's own hair: the hairstyle's file, which the blob dyes.
    const model = (slot: SiteArmorSlot, sex: "m" | "f", id: number) =>
      slot === "helmet" && id === 0
        ? file(hairstylePath(sex, HUNTER_HAIRSTYLE))
        : file(armorModelPath(slot, sex, id));
    const models = readArmorModelIds(reader, game.resolver);
    const armor = GEAR_ARMOR_KINDS.map((slot) =>
      models[slot].map(
        ({ maleId, femaleId }) =>
          [model(slot, "m", maleId), model(slot, "f", femaleId)] as [number, number],
      ),
    );
    const types = readModelToWeaponType(reader, game.resolver);
    const weapon = (model: number): [number, number] => {
      const type = types[model];
      return [
        file(`weapon/we${String(model).padStart(3, "0")}.pac`),
        type ? WEAPON_TYPE_NAMES.indexOf(type) : NO_TYPE,
      ];
    };
    const looks = SEXES.map((sex) => ({
      hair: file(hairstylePath(sex, HUNTER_HAIRSTYLE)),
      face: file(facePath(sex, HUNTER_FACE)),
      skin: file(skinTexturePath(sex)),
      clothes: [
        file(armorModelPath("plate", sex, 0)),
        file(armorModelPath("gauntlets", sex, 0)),
        NO_FILE, // the waist's model 0 is empty
        file(armorModelPath("leggings", sex, 0)),
      ],
    })) as unknown as [GearLook, GearLook];
    for (const [sex, look] of looks.entries()) {
      if ([look.hair, look.face, look.skin, look.clothes[3]].includes(NO_FILE))
        return `the disc has no ${SEXES[sex]} hunter's hair, face, skin or legs`;
    }
    const weapons: GhostGear["weapons"] = [
      readBlademasterWeapons(reader, game.resolver).map((w) => weapon(w.modelId)),
      readGunnerWeapons(reader, game.resolver).map((w) => weapon(w.modelId)),
    ];
    const sectors = new Map<number, number>();
    for (const file of [
      ...looks.flatMap((l) => [l.hair, l.face, l.skin, ...l.clothes]),
      ...armor.flat(2),
      ...weapons.flat().map(([file]) => file),
    ]) {
      if (file !== NO_FILE && !sectors.has(file))
        sectors.set(file, Math.ceil(game.dataBin.lengthOf(file) / SECTOR));
    }
    return {
      encrypted: game.dataBin.encrypted,
      looks,
      armor,
      weapons,
      masks: models.helmet.map(
        ({ maleId, femaleId }) =>
          [FACE_MASKS.m[maleId] ?? 0, FACE_MASKS.f[femaleId] ?? 0] as [number, number],
      ),
      sectors,
    };
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** `gear`'s table, or why the disc can't have one: a hunter's own file the table can't hold. */
export function layoutOrReason(gear: GhostGear): Buffer | string {
  try {
    return layoutGhostGear(gear);
  } catch (error) {
    if (error instanceof GearFitError) return error.message;
    throw error; // a table made wrong is a bug, not the disc's
  }
}

/**
 * The blob's equipment table for `game`'s disc, or why it can't be built.
 * `encrypted`: whether the disc being made has DATA.BIN through the cipher,
 * which Faster loading takes off, not whether the original does.
 */
export function buildGhostGear(game: GameData, encrypted: boolean): Buffer | string {
  const gear = ghostGear(game);
  return typeof gear === "string" ? gear : layoutOrReason({ ...gear, encrypted });
}
