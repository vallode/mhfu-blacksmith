/**
 * Every armor model a hunter can wear, its texture, and which of its colors
 * are body and which trim: what `split.ts` makes of it, or the pick made on
 * the tuning page where there's one (`picks.json`).
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { armorSetMatcher, type SetPiece } from "blacksmith/src/lib/armor-sets.js";
import { readData, readRawData } from "game-data";
import { cachePaths, defaultDataDir } from "mhfu-extract/src/cli/paths.js";
import { readPac } from "mhfu-extract/src/models/pac.js";
import {
  ARMOR_MODEL_LAYOUT,
  armorModelPath,
  type SiteArmorSlot,
} from "mhfu-extract/src/tables/armor-models.js";
import { COLORS, learnRamps, readTexture, SIDE, type Ramps, type Texture } from "./color.js";
import {
  bodyOf,
  bodyShare,
  sortPiece,
  splitByColor,
  splitPiece,
  splitWith,
  type Body,
  type Piece,
  type Split,
} from "./split.js";

export const SLOTS = Object.keys(ARMOR_MODEL_LAYOUT) as SiteArmorSlot[];
export const SEXES = ["f", "m"] as const;
export type Sex = (typeof SEXES)[number];

/** A model by its file: `f/reg/f_reg178`, or a weapon's, `weapon/we012` (`weapons.ts`). */
export type ModelFile = string;
export const modelFile = (slot: SiteArmorSlot, sex: Sex, id: number): ModelFile =>
  armorModelPath(slot, sex, id).slice("player/".length, -".pac".length);
export function readModelFile(file: ModelFile): { slot: SiteArmorSlot; sex: Sex; id: number } {
  const [sex, folder] = file.split("/") as [Sex, string];
  const slot = SLOTS.find((s) => ARMOR_MODEL_LAYOUT[s].folder === folder);
  if (!slot) throw new Error(`${file} isn't an armor model`);
  return { slot, sex, id: Number(file.slice(-3)) };
}

export const isWeapon = (file: ModelFile) => file.startsWith("weapon/");
const dataBin = () => path.join(cachePaths().unpacked, "data-bin");
const playerDir = () => path.join(dataBin(), "player");
const pathOf = (file: ModelFile) =>
  path.join(isWeapon(file) ? dataBin() : playerDir(), `${file}.pac`);
export const readModel = (file: ModelFile) => readPac(readFileSync(pathOf(file)));

/** Every model with a texture, by file. */
function readTextures(): Map<ModelFile, Texture> {
  const out = new Map<ModelFile, Texture>();
  for (const sex of SEXES)
    for (const slot of SLOTS) {
      const folder = `${sex}/${ARMOR_MODEL_LAYOUT[slot].folder}`;
      for (const name of readdirSync(path.join(playerDir(), folder)).sort()) {
        if (!name.endsWith(".pac")) continue;
        const file = `${folder}/${name.slice(0, -".pac".length)}`;
        const texture = readTextureOf(file);
        if (texture) out.set(file, texture);
      }
    }
  return out;
}

const HEADER_BYTES = 0x1240;
/** A model's texture as the disc has it; a few files are empty. */
export function tmhOf(file: ModelFile): Buffer | undefined {
  const buf = readFileSync(pathOf(file));
  if (buf.length < HEADER_BYTES) return undefined;
  const tmh = readPac(buf).find((e) => e.data.toString("latin1", 0, 8) === ".TMH0.14")?.data;
  return tmh && tmh.length >= HEADER_BYTES ? tmh : undefined;
}

export function readTextureOf(file: ModelFile): Texture | undefined {
  const tmh = tmhOf(file);
  return tmh && readTexture(tmh);
}

/** A pick from the tuning page: which palette entries' colors are body, a bit each. */
export interface Pick {
  body: string;
  /** What it was called on the page. */
  how: string;
  /** The bits are the split itself, color by color, not which groups are body. */
  byColor?: true;
}
export type Picks = Record<ModelFile, Pick>;
const PICKS_FILE = fileURLToPath(new URL("./picks.json", import.meta.url));
export const readPicks = (): Picks => JSON.parse(readFileSync(PICKS_FILE, "utf8")) as Picks;
export function writePicks(picks: Picks) {
  const sorted = Object.fromEntries(Object.entries(picks).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(PICKS_FILE, `${JSON.stringify(sorted, null, 2)}\n`);
}

/** What a pick's `body` is: a bit a color. */
export const isMask = (body: unknown) => typeof body === "string" && /^[0-9a-f]{64}$/.test(body);

/** The split a pick stands for: each group goes where most of its texels went. */
export function pickedSplit(piece: Piece, pick: Pick, body: Body): Split {
  if (!isMask(pick.body)) throw new Error("a pick is 256 bits, as 64 hex digits");
  const entries = Buffer.from(pick.body, "hex");
  const isBody = (i: number) => ((entries[i >> 3]! >> (i & 7)) & 1) === 1;
  if (pick.byColor) return splitByColor(piece, isBody);
  const sums = piece.groups.map(() => 0);
  piece.texture.palette.uses.forEach((n, i) => {
    sums[piece.groupOf[i]!]! += isBody(i) ? n : -n;
  });
  const bits = sums.reduce((b, n, k) => (n > 0 ? b | (1 << k) : b), 0);
  return splitWith(piece, bits, body);
}

/** A rectangle of the texture, in texels. */
export type Area = readonly [x: number, y: number, width: number, height: number];
/** A pick by where things are: a color is body if most of it lies in the areas. */
export function pickAreas({ texture }: Piece, areas: readonly Area[]): Pick {
  const inside = Array<number>(COLORS).fill(0);
  texture.texels.forEach((i, at) => {
    const [x, y] = [at % SIDE, Math.floor(at / SIDE)];
    if (areas.some(([ax, ay, w, h]) => x >= ax && x < ax + w && y >= ay && y < ay + h))
      inside[i]!++;
  });
  const mask = inside.map((n, i) => (n * 2 > texture.palette.uses[i]! ? 1 : 0));
  return { body: maskBytes(mask).toString("hex"), how: "By area", byColor: true };
}

/** A split as the game has it: a bit a palette entry, set for body. */
export function maskBytes(mask: readonly number[]): Buffer {
  const out = Buffer.alloc(COLORS / 8);
  mask.forEach((m, i) => {
    if (m >= 0.5) out[i >> 3]! |= 1 << (i & 7);
  });
  return out;
}

/** One model's split, and the outfit it was judged in. */
export interface Judged {
  file: ModelFile;
  piece: Piece;
  /** The outfit's color, which tells its body from its trim. */
  body: Body;
  split: Split;
  /** The outfit's models, this one among them. */
  outfit: readonly ModelFile[];
  /** How much of the piece has the outfit's color. */
  fit: number;
  picked: boolean;
}

export interface Armor {
  models: Map<ModelFile, Judged>;
  /** The names of the armor that uses each model. */
  names: Map<ModelFile, string[]>;
  ramps: Ramps;
}

type Records = Record<SiteArmorSlot, SetPiece[]>;

function readRecords(): {
  ranks: Records[];
  modelOf: (slot: SiteArmorSlot, id: number, sex: Sex) => number;
  /** Every piece of a slot the disc has, those the site leaves out too. */
  idsOf: (slot: SiteArmorSlot) => number[];
} {
  const ranks = new Map<string, Records>();
  for (const slot of SLOTS) {
    // Names come with the named view, the IDs with the file itself.
    const file = ["armor", `${slot}.json`] as const;
    const { armor } = readData<{ armor: SetPiece[] }>(defaultDataDir(), ...file);
    const ids = readRawData<{ armor: { id: number }[] }>(defaultDataDir(), ...file).armor;
    armor.forEach((a, i) => {
      let rank = ranks.get(a.rank);
      if (!rank) {
        rank = { helmet: [], plate: [], gauntlets: [], waist: [], leggings: [] };
        ranks.set(a.rank, rank);
      }
      rank[slot].push({ ...a, id: ids[i]!.id });
    });
  }
  const raw = JSON.parse(
    readFileSync(path.join(cachePaths().extracted, "raw/armor.json"), "utf8"),
  ) as {
    pieces: { slot: string; index: number; fields: { maleId: number; femaleId: number } }[];
  };
  const fields = new Map(raw.pieces.map((p) => [`${p.slot} ${p.index}`, p.fields]));
  return {
    ranks: [...ranks.values()],
    idsOf: (slot) =>
      raw.pieces.filter((p) => p.slot === ARMOR_MODEL_LAYOUT[slot].array).map((p) => p.index),
    modelOf(slot, id, sex) {
      const f = fields.get(`${ARMOR_MODEL_LAYOUT[slot].array} ${id}`);
      if (!f) throw new Error(`no armor ${slot} ${id}`);
      return sex === "m" ? f.maleId : f.femaleId;
    },
  };
}

/** Judges every armor model, about ten seconds' work. */
export function judgeArmor(picks: Picks): Armor {
  const textures = readTextures();
  const { ranks, modelOf, idsOf } = readRecords();
  const fileOf = (slot: SiteArmorSlot, id: number, sex: Sex) => {
    const model = modelOf(slot, id, sex);
    const file = modelFile(slot, sex, model);
    return model && textures.has(file) ? file : undefined;
  };

  // Outfits: each chest's set, in each sex. A model no chest leads to is judged alone.
  const outfits = new Map<string, ModelFile[]>();
  const names = new Map<ModelFile, string[]>();
  for (const rank of ranks) {
    const setOf = armorSetMatcher(rank);
    rank.plate.forEach((chest, i) => {
      const set = setOf("plate", i);
      for (const sex of SEXES) {
        const files = SLOTS.flatMap((slot) => {
          const name = slot === "plate" ? chest.name : set?.[slot];
          const piece = name && rank[slot].find((p) => p.name === name);
          return (piece && fileOf(slot, piece.id, sex)) || [];
        });
        if (files.length) outfits.set(files.join(), files);
      }
    });
  }
  const led = new Set([...outfits.values()].flat());
  for (const rank of ranks)
    for (const slot of SLOTS)
      for (const { id, name } of rank[slot])
        for (const sex of SEXES) {
          const file = fileOf(slot, id, sex);
          if (!file) continue;
          const known = names.get(file) ?? [];
          if (!known.includes(name)) names.set(file, [...known, name]);
        }
  for (const slot of SLOTS)
    for (const id of idsOf(slot))
      for (const sex of SEXES) {
        const file = fileOf(slot, id, sex);
        if (file && !led.has(file)) outfits.set(file, [file]);
      }

  const pieces = new Map<ModelFile, Piece>();
  const pieceOf = (file: ModelFile) => {
    let piece = pieces.get(file);
    if (!piece) {
      piece = sortPiece(textures.get(file)!);
      pieces.set(file, piece);
    }
    return piece;
  };
  // A model in several outfits is judged in the one whose color it has the most of.
  const best = new Map<ModelFile, { body: Body; outfit: ModelFile[]; fit: number }>();
  for (const outfit of outfits.values()) {
    const body = bodyOf(outfit.map(pieceOf));
    for (const file of outfit) {
      const fit = bodyShare(pieceOf(file), body);
      if (fit > (best.get(file)?.fit ?? -1)) best.set(file, { body, outfit, fit });
    }
  }
  const models = new Map<ModelFile, Judged>();
  for (const [file, { body, outfit, fit }] of best) {
    const piece = pieceOf(file);
    const pick = picks[file];
    const split = pick ? pickedSplit(piece, pick, body) : splitPiece(piece, body);
    models.set(file, { file, piece, body, split, outfit, fit, picked: !!pick });
  }

  const female = [...textures].filter(([file]) => file.startsWith("f/"));
  return { models, names, ramps: learnRamps(female.map(([, t]) => t.palette)) };
}
