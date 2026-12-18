/**
 * New gear (`smithy.newGear`): a yellow "NEW" on what the smithy lists that the
 * hunter hasn't looked at yet, from the first menu's Weaponcraft and
 * Armorcraft down to the rows of the lists, and a New Armor row in
 * Armorcraft's part menu that lists only what's new. The blob code is
 * `blob/new-gear.c` (and the weapon tree's own, `blob/weapon-tree.c`), on the
 * weapon tree's calls of hook 8; this finds the rest of what it needs per
 * disc.
 *
 * What the game does (EU addresses; US, JP and FUC have the same code
 * elsewhere):
 *
 * - `creatable(_, table, entry, where)` (EU 0x0885DFA0) is the smithy's check
 *   of a create entry (table 0 the armor's, 1 the weapons', 2 the
 *   decorations'): 2 when the hunter has the materials, 1 when it's only
 *   listed, 0 when it isn't. An entry is listed once the hunter has found
 *   each material it flags as key (its byte at `+20 + k`, by the item's
 *   found bit), or always when its byte at `+1` is set (2 adds G rank's
 *   gate). `where` picks the materials counted: 0 the pouch and the Item
 *   Box, 1 the pouch only, 2 the box only. The blob doesn't call it, which
 *   was a lag spike asked of every entry: `blob/smithy-check.h` gives its
 *   answer from its own counts (`findSmithyCheck`, weapon-tree.ts).
 * - Armorcraft's list builder (EU 0x09AA29B8, called by `list(object)` at
 *   its `+0xD0`) maps the part menu's row (`+0x26`) to a box kind with a
 *   byte table (EU 0x09B078F8: Helmet 1, Plate 2, Gauntlets 3, Waist 4,
 *   Leggings 0), walks that kind's create entries and lists those
 *   `creatable` lists whose wearers match: `armorFlags(_, piece)` (EU
 *   0x0885DC30) has bit 0 and 1 for the sexes (the hunter's at `+0x4E0` of
 *   what the object's first word points at) and 4 and 8 for Blademaster and
 *   Gunner (the object's `+0x30`: 0 both, 1 and 2 one of them).
 * - The menus' rows are title bars 140 x 24, 36 apart from (312, 32), their
 *   count at the object's `+0x27`: the part menu's cursor wraps at it.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { equipmentCreateLayout } from "mhfu-extract/src/tables/recipes.js";
import { decodeObjects } from "../blob/link.js";
import { NEW_GEAR_OBJECTS } from "../blob/new-gear-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { codeSegment, jumpTarget, maskImmediates, op, codeWordsOr0 } from "./mips.js";
import { prepareWeaponTree } from "./weapon-tree.js";

/** Where `list` calls Armorcraft's builder. */
const LIST_ARMOR_BUILDER = 0xd0;
/**
 * The builder from its `+0xA4`: the part's kind from the row's byte, the
 * entries' range, then for each entry its record, `creatable` and the wearers'
 * flags (masked; EU).
 */
const BUILDER_AT = 0xa4;
export const ARMOR_BUILDER_CODE = [
  0x82a40026, 0x3c0209b0, 0x244278f8, 0x00441021, 0x90560000, 0x3c0309b2, 0x3c050894, 0x246339e0,
  0x00161080, 0xaea00048, 0x00621821, 0x94720000, 0x82a40030, 0x24a5b818, 0x00123040, 0x00d23021,
  0x00063080, 0x00d23021, 0x00063040, 0x24030002, 0x00008821, 0x10830008, 0x00a6a021, 0x24030001,
  0x50830006, 0x24100004, 0x50800004, 0x2410000c, 0x10000002, 0x00000000, 0x24100008, 0x3c0309b2,
  0x246339e2, 0x00621821, 0x94630000, 0x0072082a, 0x54200056, 0xaeb10048, 0x3c0309b2, 0x246339e0,
  0x00621021, 0x24420002, 0x321e00ff, 0xafa20030, 0x92840000, 0x96830002, 0x3c0208a6, 0xa3a40035,
  0x8c442c54, 0xa7a30036, 0x0e217294, 0x27a50034, 0x92830000, 0x5476003f, 0x8fa20030, 0x90420004,
  0x03c21024, 0x1040003a, 0x00000000, 0x3c0208a6, 0x8c442c54, 0x7c123620, 0x00002821, 0x0e2177e8,
  0x00003821, 0x00408021, 0x12000031, 0x00000000, 0x3c0208a6, 0x8c442c54, 0x0e21770c, 0x27a50034,
];
/** Its words, by index from BUILDER_AT: the kinds' lui/addiu, `creatable`'s call, the flags' call. */
const BUILDER = { kindsLui: 1, kindsAddiu: 2, creatable: 63, flags: 70 } as const;
/** The part menu's rows' kinds, as the blob counts them. */
export const PART_KINDS = [1, 2, 3, 4, 0];
/** The armor's create entries, as blob/new-gear.c has them. */
export const ARMOR_ENTRIES = 2156;

/** The builder's `creatable`, flags and part kinds, from the lobby overlay, or why not. */
export function findArmorBuilder(
  game: Pick<GameData, "lobbyTask">,
  list: number,
): Record<string, number> | string {
  const { reader, loadBase: base } = game.lobbyTask.ovl;
  const code = reader.buf;
  const at = codeWordsOr0(code, base);
  const call = list + LIST_ARMOR_BUILDER;
  if (op(at(call)) !== 3) return "this game's Armorcraft list doesn't match";
  const builder = jumpTarget(at(call), call) + BUILDER_AT;
  if (
    !ARMOR_BUILDER_CODE.every((w, k) => maskImmediates(at(builder + k * 4)) === maskImmediates(w))
  ) {
    return "this game's Armorcraft list doesn't match";
  }
  const lui = at(builder + BUILDER.kindsLui * 4);
  const addiu = at(builder + BUILDER.kindsAddiu * 4);
  const kinds = (((lui & 0xffff) << 16) + ((addiu << 16) >> 16)) >>> 0;
  if (
    !PART_KINDS.every(
      (kind, k) => kinds + k < base + code.length && code[kinds + k - base] === kind,
    )
  ) {
    return "this game's Armorcraft parts don't match";
  }
  const called = (word: number) => jumpTarget(at(builder + word * 4), builder + word * 4);
  return {
    rf_new_part_kinds: kinds,
    rf_new_armor_flags: called(BUILDER.flags),
    creatable: called(BUILDER.creatable),
  };
}

/** Where the armor's create entries are in memory (the EBOOT's, as on disc), or why not. */
export function findArmorCreate(game: Pick<GameData, "eboot" | "resolver">): number | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  let layout: ReturnType<typeof equipmentCreateLayout>;
  try {
    layout = equipmentCreateLayout(new BinaryReader(game.eboot), game.resolver);
  } catch (error) {
    if (error instanceof Error) return "this EBOOT's create table can't be read";
    throw error;
  }
  const parts = [layout.head, layout.chest, layout.arm, layout.waist, layout.leg];
  let next = layout.head.offset;
  for (const part of parts) {
    if (part.offset !== next) return "this EBOOT's armor create table doesn't match";
    next += part.count * 26;
  }
  if (parts.reduce((n, part) => n + part.count, 0) !== ARMOR_ENTRIES) {
    return "this EBOOT's armor create table isn't the size expected";
  }
  const offset = layout.head.offset;
  if (offset < segment.offset || next > segment.offset + segment.size) {
    return "this EBOOT's armor create table isn't where expected";
  }
  return segment.vaddr + (offset - segment.offset);
}

export const newGearObjects = () => decodeObjects(NEW_GEAR_OBJECTS);

export const newGear: LoaderFeature = {
  title: "New gear",
  on: (settings) => settings["smithy.newGear"],
  prepare: ({ game }) => {
    const tree = prepareWeaponTree(game);
    if (typeof tree === "string") return tree;
    const builder = findArmorBuilder(game, tree.externs.rf_tree_list!);
    if (typeof builder === "string") return builder;
    const { creatable, ...armor } = builder;
    if (creatable !== tree.externs.rf_tree_creatable)
      return "this game's Armorcraft list doesn't match";
    const create = findArmorCreate(game);
    if (typeof create === "string") return create;
    if (tree.armorCreate !== create) return "this game's smithy check doesn't match";
    return {
      externs: { ...tree.externs, ...armor, rf_new_armor_create: create },
      calls: tree.calls,
      objects: newGearObjects(),
      report: {
        title: "New gear",
        notes: [
          "The smithy marks what it lists that you haven't looked at yet with a yellow NEW: Weaponcraft (with the weapon tree, which marks each new weapon and its class), Armorcraft, Create Armor, each part and each armor piece. Armorcraft's parts end with New Armor, a list of every part's new pieces; in the weapon tree SELECT shows only the new weapons. The game lists gear once you've found its key materials, so new materials bring new gear.",
        ],
        lines: [],
        summary: "New gear: NEW marks and lists in the smithy",
      },
    };
  },
};
