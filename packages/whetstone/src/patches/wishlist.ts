/**
 * Wishlist (`smithy.wishlist`): hunters can pin up to 32 weapons, armor pieces
 * and decorations at the smithy (START in the Weapon Tree, Improve Weapon
 * targets, Create Armor and Create Decoration), sort/filter by wishlist at the
 * smithy, review per-item and whole-wishlist materials from the smithy's menu
 * or page 3 of both START menus, and see mid-hunt pickup toasts and Quest
 * Reward star pips for materials the wishlist still needs.
 *
 * The blob code is `blob/wishlist.c` (plus weak hooks called by
 * `blob/weapon-tree.c` and `blob/reward-colors.c`); this finds the EBOOT's
 * armor value tables, decoration create entries, item table and shared smithy
 * / town HUD calls per disc.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { armorValuesOffsets } from "mhfu-extract/src/tables/armor.js";
import {
  ARMOR_ENTRY_SIZE,
  EQUIP_CREATE_ENTRY_SIZE,
  ITEM_ENTRY_SIZE,
  TABLE_COUNTS,
  resolveTableOffset,
} from "mhfu-extract/src/tables/offsets.js";
import { equipmentCreateLayout } from "mhfu-extract/src/tables/recipes.js";
import { decodeObjects } from "../blob/link.js";
import { WISHLIST_OBJECTS } from "../blob/wishlist-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { findDecorationDraws } from "./decoration-names.js";
import { findTextExterns } from "./hud-text.js";
import { prepareIntro } from "./intro.js";
import { codeSegment } from "./mips.js";
import { findArmorCreate } from "./new-gear.js";
import { findSoundExterns } from "./send-all.js";
import { findWeaponCard } from "./weapon-history.js";
import { prepareWeaponTree } from "./weapon-tree.js";

/** Decoration create entries and armor table counts, as `blob/wishlist.c` expects them. */
export const DECO_ENTRIES = 192;
const ARMOR_COUNTS = { leg: 420, head: 436, chest: 420, arm: 411, waist: 409 } as const;

/** Where the EBOOT keeps decoration creates, the item table and the five armor value tables. */
export function findWishlistTables(
  game: Pick<GameData, "eboot" | "resolver">,
): Record<string, number> | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const reader = new BinaryReader(game.eboot);
  let deco: { offset: number; count: number };
  let itemTable: number;
  let armor: ReturnType<typeof armorValuesOffsets>;
  try {
    deco = equipmentCreateLayout(reader, game.resolver).decoration;
    itemTable = resolveTableOffset("itemTable", reader, game.resolver);
    armor = armorValuesOffsets(reader, game.resolver);
  } catch (error) {
    if (error instanceof Error) return "this EBOOT's wishlist tables can't be read";
    throw error;
  }
  if (
    deco.count !== DECO_ENTRIES ||
    TABLE_COUNTS.legArmor !== ARMOR_COUNTS.leg ||
    TABLE_COUNTS.headArmor !== ARMOR_COUNTS.head ||
    TABLE_COUNTS.chestArmor !== ARMOR_COUNTS.chest ||
    TABLE_COUNTS.armArmor !== ARMOR_COUNTS.arm ||
    TABLE_COUNTS.waistArmor !== ARMOR_COUNTS.waist
  ) {
    return "this EBOOT's wishlist table sizes don't match";
  }
  const end = segment.offset + segment.size;
  const inRange = (off: number, bytes: number) => off >= segment.offset && off + bytes <= end;
  if (
    !inRange(deco.offset, deco.count * EQUIP_CREATE_ENTRY_SIZE) ||
    !inRange(itemTable, TABLE_COUNTS.items * ITEM_ENTRY_SIZE) ||
    !inRange(armor.leg, TABLE_COUNTS.legArmor * ARMOR_ENTRY_SIZE) ||
    !inRange(armor.head, TABLE_COUNTS.headArmor * ARMOR_ENTRY_SIZE) ||
    !inRange(armor.chest, TABLE_COUNTS.chestArmor * ARMOR_ENTRY_SIZE) ||
    !inRange(armor.arm, TABLE_COUNTS.armArmor * ARMOR_ENTRY_SIZE) ||
    !inRange(armor.waist, TABLE_COUNTS.waistArmor * ARMOR_ENTRY_SIZE)
  ) {
    return "this EBOOT's wishlist tables aren't where expected";
  }
  const vaddr = (offset: number) => segment.vaddr + (offset - segment.offset);
  return {
    rf_wl_deco_create: vaddr(deco.offset),
    rf_wl_item_table: vaddr(itemTable),
    rf_wl_armor_leg: vaddr(armor.leg),
    rf_wl_armor_head: vaddr(armor.head),
    rf_wl_armor_chest: vaddr(armor.chest),
    rf_wl_armor_arm: vaddr(armor.arm),
    rf_wl_armor_waist: vaddr(armor.waist),
  };
}

export const wishlistObjects = () => decodeObjects(WISHLIST_OBJECTS);

export const wishlist: LoaderFeature = {
  title: "Wishlist",
  on: (settings) => settings["smithy.wishlist"],
  prepare: ({ game, sites, menus, box }) => {
    if (!game.eboot) return "no EBOOT on this disc";
    if (typeof sites === "string") return sites;
    if (!box) return "no list window on this disc";
    const tree = prepareWeaponTree(game);
    if (typeof tree === "string") return tree;
    const decoDraws = findDecorationDraws(
      game.lobbyTask,
      tree.externs.rf_tree_draw!,
      tree.externs.rf_tree_draw_over!,
    );
    if (typeof decoDraws === "string") return decoDraws;
    const armorCreate = findArmorCreate(game);
    if (typeof armorCreate === "string") return armorCreate;
    const tables = findWishlistTables(game);
    if (typeof tables === "string") return tables;
    const card = findWeaponCard(game.eboot);
    if (typeof card === "string") return card;
    const town = prepareIntro(game.eboot, sites, menus);
    if (typeof town === "string") return town;
    const text = findTextExterns(game.eboot, sites);
    if (typeof text === "string") return text;
    const sound = findSoundExterns(game.eboot, sites.segment);
    if (typeof sound === "string") return sound;
    return {
      objects: wishlistObjects(),
      externs: {
        ...tree.externs,
        ...tables,
        ...text,
        ...sound,
        rf_box: box,
        rf_game_task: game.gameTask.ovl.loadBase,
        rf_new_armor_create: armorCreate,
        rf_card_name: card.externs.rf_card_name,
        rf_card_name_object: card.externs.rf_card_name_object,
        rf_wl_town_draw: town.calls[0]!.target,
      },
      calls: [...tree.calls, ...decoDraws, town.calls[0]!],
      report: {
        title: "Wishlist",
        notes: [
          "Pin up to 32 weapons, armor pieces and decorations with START at the smithy (Weapon Tree, Improve Weapon targets, Create Armor and Create Decoration). Wishlisted gear gets a gold star, sorts to the top of armor and decoration lists, and can be filtered with SELECT in the Weapon Tree.",
          "Open Wishlist from the smithy's menu or page 3 of the Village and Quest START menus to see per-item materials or every material needed across the whole wishlist. Picking up a needed material in a quest shows a brief toast, and the Quest Reward screen marks needed drops with a gold star.",
        ],
        lines: [],
        summary: "Wishlist: pin gear at the smithy and track materials in town and on hunts",
      },
    };
  },
};
