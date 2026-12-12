/**
 * Draw scales that a species' own setup puts in place of its chunk's
 * BaseScale (`hitzones.ts`, chunk +0x40).
 *
 * The generic monster setup copies BaseScale to the entity's base scale
 * (`+0x270`) and the model is drawn at it × size / 100 (EU 0x09AC7668).
 * Some species' classes then overwrite `+0x270` in their own setup. Every
 * write to it in `game_task` (no other overlay or the EBOOT writes it) was
 * traced on the EU disc to its class, and through the class factory's
 * jump table (by species) to its species. Most only change a variant that
 * isn't the usual one (Kelbi, Anteka, Bullfango, Felyne, Melynx, Shakalaka),
 * keep the chunk's at variant 0 (Aptonoth, Apceros, Popo), or are species
 * the site doesn't show (Rocks and two unnamed ones). Two differ from the
 * chunk where quests spawn them:
 *
 * - Vespoid (emID 19) and Hornetaur (24) share a setup that takes the scale
 *   from a table of f32s indexed by the spawn's variant (`+0x4AE`, the quest
 *   record's second u16). On EU the table reads 0.8, 1.2, 2.8 and the chunks
 *   1.0 and 1.5. A savestate with three variant-0 Hornetaurs read 0.8. Nearly
 *   every quest spawn is variant 0 (330 of 378 Hornetaurs, 1741 of 1845
 *   Vespoids), so that's the scale the site shows. The viewer draws one
 *   scale per monster, so the rarer variant 1 spawns (1.2) are larger in
 *   game than on the site. The Vespoid Queen (80) shares their class but not
 *   the setup, and keeps its chunk's 2.8.
 *
 *     xori  v0, a0, 0x13       ; Vespoid
 *     ...
 *     xori  v0, a0, 0x18       ; Hornetaur
 *     ...
 *     lh    v0, 0x4AE(s1)      ; variant
 *     lui   v1, %hi(table)
 *     addiu v1, v1, %lo(table)
 *
 * - King Shakalaka (79) is set to 1.3 against its chunk's 1.0, in a setup it
 *   shares with Shakalaka (57), which gets 1.3 only as variant 3:
 *
 *     addiu v0, zero, 0x4F
 *     ...
 *     lbu   v1, 0x1E8(s1)      ; species
 *     bnel  v1, v0, ...
 *     lh    v0, 0x4AE(s1)
 *     lui   v0, %hi(scale)
 *     ori   v0, v0, %lo(scale)
 *     sw    v0, 0x228(s1) / 0x224 / 0x220 / 0x270
 */
import type { OvlFile } from "../container/ovl.js";

export const VESPOID = 0x13;
export const HORNETAUR = 0x18;
export const KING_SHAKALAKA = 0x4f;
/** Every emID `readSpeciesScales` gives a scale to when it finds both setups. */
export const SPECIES_SCALED = [VESPOID, HORNETAUR, KING_SHAKALAKA] as const;

/** `xori v0, a0, imm` */
const xoriSpecies = (emId: number) => (0x38820000 | emId) >>> 0;
/** `lui v1, imm` / `addiu v1, v1, imm` */
const LUI_V1 = 0x3c030000;
const ADDIU_V1_V1 = 0x24630000;
/** `lh v0, 0x4AE(s1)`: the variant. */
const LH_VARIANT = 0x862204ae;
/** How far apart the two species tests are, and the variant and table loads after them. */
const SPECIES_GAP = 8;
const TABLE_GAP = 8;
/** Table entries checked: the variants quests spawn (0 and 1) and the Vespoid Queen's 2. */
const TABLE_CHECKED = 3;

/** `addiu v0, zero, imm` */
const liSpecies = (emId: number) => (0x24020000 | emId) >>> 0;
/** `lbu v1, 0x1E8(s1)`: the species. */
const LBU_SPECIES = 0x922301e8;
/** `bnel v1, v0, ...` */
const BNEL_V1_V0 = 0x54620000;
/** `lui v0, imm` / `ori v0, v0, imm` */
const LUI_V0 = 0x3c020000;
const ORI_V0_V0 = 0x34420000;
/** `sw v0, 0x270(s1)` */
const SW_BASE_SCALE = 0xae220270;
/** How far the species constant is set before it's compared. */
const LI_GAP = 12;
/** The scale's stores after its lui/ori. */
const STORE_GAP = 4;

const sane = (scale: number) => scale > 0 && scale < 10;

/**
 * The draw scale each species' own setup gives it at variant 0, by emID, for
 * those whose setup is found; null if none is.
 */
export function readSpeciesScales(ovl: OvlFile): Map<number, number> | null {
  const scales = new Map<number, number>();
  const vespids = readVespidScale(ovl);
  if (vespids !== null) {
    scales.set(VESPOID, vespids);
    scales.set(HORNETAUR, vespids);
  }
  const king = readKingShakalakaScale(ovl);
  if (king !== null) scales.set(KING_SHAKALAKA, king);
  return scales.size > 0 ? scales : null;
}

/** Variant 0's scale from Vespoid's and Hornetaur's shared table, or null. */
export function readVespidScale(ovl: OvlFile): number | null {
  const r = ovl.reader;
  const first = xoriSpecies(VESPOID);
  const second = xoriSpecies(HORNETAUR);
  for (let at = 0; at + 4 <= r.length; at += 4) {
    if (r.u32(at) !== first) continue;
    const secondAt = findWord(ovl, at + 4, SPECIES_GAP, (w) => w === second);
    if (secondAt === null) continue;
    const variantAt = findWord(ovl, secondAt + 4, TABLE_GAP, (w) => w === LH_VARIANT);
    if (variantAt === null || variantAt + 12 > r.length) continue;
    const luiAt = variantAt + 4;
    if ((r.u32(luiAt) & 0xffff0000) >>> 0 !== LUI_V1) continue;
    const addiu = r.u32(luiAt + 4);
    if ((addiu & 0xffff0000) >>> 0 !== ADDIU_V1_V1) continue;
    const table = ((r.u32(luiAt) & 0xffff) << 16) + ((addiu << 16) >> 16);
    if (!ovl.isOwnVaddr(table)) continue;
    const offset = ovl.vaddrToOffset(table);
    if (offset + TABLE_CHECKED * 4 > r.length) continue;
    const scales = Array.from({ length: TABLE_CHECKED }, (_, i) => r.f32(offset + 4 * i));
    if (scales.every(sane)) return scales[0]!;
  }
  return null;
}

/** The scale King Shakalaka's setup stores, or null. */
export function readKingShakalakaScale(ovl: OvlFile): number | null {
  const r = ovl.reader;
  const li = liSpecies(KING_SHAKALAKA);
  for (let at = 0; at + 24 <= r.length; at += 4) {
    if (r.u32(at) !== LBU_SPECIES) continue;
    if ((r.u32(at + 4) & 0xffff0000) >>> 0 !== BNEL_V1_V0) continue;
    if (findWord(ovl, Math.max(0, at - LI_GAP * 4), LI_GAP, (w) => w === li) === null) continue;
    // The branch's delay slot, then the scale.
    const lui = r.u32(at + 12);
    const ori = r.u32(at + 16);
    if ((lui & 0xffff0000) >>> 0 !== LUI_V0 || (ori & 0xffff0000) >>> 0 !== ORI_V0_V0) continue;
    if (findWord(ovl, at + 20, STORE_GAP, (w) => w === SW_BASE_SCALE) === null) continue;
    const bits = Buffer.alloc(4);
    bits.writeUInt32LE((((lui & 0xffff) << 16) | (ori & 0xffff)) >>> 0);
    const scale = bits.readFloatLE(0);
    if (sane(scale)) return scale;
  }
  return null;
}

function findWord(
  ovl: OvlFile,
  from: number,
  words: number,
  match: (word: number) => boolean,
): number | null {
  for (let at = from; at < from + words * 4 && at + 4 <= ovl.reader.length; at += 4)
    if (match(ovl.reader.u32(at))) return at;
  return null;
}
