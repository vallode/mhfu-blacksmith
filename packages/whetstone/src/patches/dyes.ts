/**
 * What the dyes on layered armor and weapons need of a disc (`blob/dyes.c`;
 * the Wardrobe's, `wardrobe.ts`): where the hunters' pieces are once
 * loaded, which files they are, and the splits of every model's colors into
 * body and trim (`dye-data.ts`), the same on every disc, as the textures are.
 */
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { armorModelPath, type SiteArmorSlot } from "mhfu-extract/src/tables/armor-models.js";
import { DYES_OBJECTS } from "../blob/dyes-object.js";
import { decodeObjects } from "../blob/link.js";
import { DYE_DATA } from "../dye-data.js";
import type { FeatureContext } from "../mods.js";
import { jumpTarget, luiLwAddress, op } from "./mips.js";

export const dyesObjects = () => decodeObjects(DYES_OBJECTS);

/** A look's parts, in its order. */
const PARTS: readonly SiteArmorSlot[] = ["leggings", "helmet", "plate", "gauntlets", "waist"];
const SEXES = ["m", "f"] as const;
/** The weapons' models, `weapon/we000.pac` on. */
export const WEAPON_MODELS = 553;
const JAL = 3;
const LUI = 0x0f;
const LW = 0x23;

/** From the armor part loader's model() call: the pieces' object, read before it loads the weapon. */
const PIECES_AT = 0x94;
const WEAPON_LOAD_CALL = 0x9c;
/** The weapon's load's call of load(pieces, file, slot), which every part's loading goes through. */
const LOAD_CALL = 0x24;
/**
 * load()'s words that say where the object keeps a slot's state (+0x803D8),
 * its "loaded" (3), the data's pointer (+0x80258) and the file (+0x80408):
 * `STATES`, `LOADED`, `DATA` and `FILES` in `blob/dyes.c`. EU 0x088673CC.
 */
const LOAD_WORDS: readonly (readonly [at: number, word: number])[] = [
  [0x40, 0x3c010008],
  [0x58, 0x342103d8],
  [0x64, 0x24020003],
  [0xf4, 0x3c030008],
  [0x100, 0xac620258],
  [0x1b0, 0x24020003],
  [0x1b8, 0x3c020008],
  [0x1c0, 0xa4530408],
];

/** The pieces' object's global, given the armor part loader's model() call. */
export function findDyePieces(at: (vaddr: number) => number, loader: number): number | string {
  const why = "this EBOOT's armor pieces' loader doesn't match";
  const [hi, lo] = [at(loader + PIECES_AT), at(loader + PIECES_AT + 4)];
  const weapon = at(loader + WEAPON_LOAD_CALL);
  if (op(hi) !== LUI || op(lo) !== LW || op(weapon) !== JAL) return why;
  const call = jumpTarget(weapon, loader + WEAPON_LOAD_CALL) + LOAD_CALL;
  if (op(at(call)) !== JAL) return why;
  const load = jumpTarget(at(call), call);
  if (LOAD_WORDS.some(([offset, word]) => at(load + offset) !== word)) return why;
  return luiLwAddress(hi, lo);
}

/**
 * `rf_dye_files`: male then female, a part each, the file its model 0 would be, as armor's
 * models start at 1; then the weapons' model 0, which is one.
 */
export function dyeFiles(region: FeatureContext["game"]["region"]): Buffer {
  const files = new Map([...loadFileList(region)].map(([index, name]) => [name, index]));
  const out = Buffer.alloc((SEXES.length * PARTS.length + 1) * 2);
  SEXES.forEach((sex, s) =>
    PARTS.forEach((part, p) => {
      const first = files.get(armorModelPath(part, sex, 1));
      if (first === undefined) throw new Error(`no ${sex} ${part} in DATA.BIN's file list`);
      out.writeUInt16LE(first - 1, (s * PARTS.length + p) * 2);
    }),
  );
  const weapons = files.get("weapon/we000.pac");
  if (weapons === undefined) throw new Error("no weapons in DATA.BIN's file list");
  out.writeUInt16LE(weapons, SEXES.length * PARTS.length * 2);
  return out;
}

export const dyeData = (region: FeatureContext["game"]["region"]): Record<string, Buffer> => ({
  rf_dye_data: Buffer.from(DYE_DATA, "base64"),
  rf_dye_files: dyeFiles(region),
});
