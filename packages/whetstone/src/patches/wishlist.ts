/**
 * Wishlist (`smithy.wishlist`): hunters can list up to 32 weapons, armor pieces
 * and decorations at the smithy (START in the Weapon Tree, Improve Weapon
 * targets, Create Armor and Create Decoration), sort/filter by wishlist at the
 * smithy, review per-item and whole-wishlist materials from the smithy's menu
 * or page 3 of both START menus, make a listed piece from it at the smithy, and
 * see mid-hunt pickup toasts and Quest Reward star pips for materials the
 * wishlist still needs.
 *
 * The blob code is `blob/wishlist.c` (plus weak hooks called by
 * `blob/weapon-tree.c` and `blob/reward-colors.c`); this finds the EBOOT's
 * armor value tables, decoration create entries, item table and shared smithy
 * / town HUD calls per disc.
 *
 * To make a piece the blob calls what the smithy's own steps call and lets the
 * task run from step 8, "make this?", as the weapon tree does
 * (`weapon-tree.ts`). Armorcraft has the same steps: its list is the part's
 * (`+0x26`), and `choose` answers 2 at `+0x2A` to have step 10 ask first about
 * decorations there's no room for. The Decorations screen (`+0x23` 3) has
 * steps of its own by the same numbers: `list(object)` (EU 0x09AA71F8),
 * `choose(object)` (EU 0x09AA8110) and how many to make at `+0x44`. "Make
 * this?" is titled by the second menu's row, its text IDs at `+0xC`.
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
import { findDecorationDraws, findDecorationUpdate } from "./decoration-names.js";
import { findTextExterns } from "./hud-text.js";
import { prepareIntro } from "./intro.js";
import { codeSegment, codeWordsOr0, hiLo, jumpTarget, maskCall, maskImmediates } from "./mips.js";
import { findArmorBuilder, findArmorCreate } from "./new-gear.js";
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

/**
 * × on the first menu, in the smithy's run (EU 0x09AA1C0C, 0x88 on from its
 * check for the Decorations screen): the second menu's text IDs, rows and
 * screen by the first's row.
 */
const MENUS_AT = 0x88;
export const MENUS_CODE = [
  0x50440014, 0x3c0209b0, 0x24030001, 0x5043000b, 0x3c0209b0, 0x50400003, 0x3c0209b0, 0x10000012,
  0x8e02004c, 0x24424e80, 0xae02000c, 0xa2040027, 0xae030044, 0x1000000b, 0xa2040023, 0x24424e88,
  0xae02000c, 0xa2040027, 0xae030044, 0x10000005, 0xa2040023, 0x24424e90, 0xae02000c, 0xa2030027,
  0xa2030023,
];
/** Each menu's `lui` and `addiu`, by word. */
const MENUS = { weapon: [6, 9], armor: [4, 15], deco: [1, 21] } as const;
/** The Decorations screen's update: × on its menu fills the list, × on the list goes to step 8. */
export const DECORATION_STEPS = {
  list: {
    at: 0x118,
    call: 4,
    words: [0xa2000026, 0xae00001c, 0xa6000032, 0x02002021, 0x0e6a9c7e, 0xae000040, 0x82020025],
  },
  choose: {
    at: 0x1e4,
    call: 1,
    words: [
      0xae020044, 0x0e6aa044, 0x02002021, 0x82030025, 0x24020002, 0x50620014, 0x8e04004c,
      0x24020001, 0x5062000b, 0x8e04004c, 0x50600003, 0xa2000028, 0x1000011c, 0x00000000,
      0x8e03004c, 0x24020008, 0x34630008, 0xae03004c, 0x10000116, 0xa2020021,
    ],
  },
} as const;

/** The second menus' text IDs and the Decorations screen's routines, to make a piece; or why not. */
export function findWishlistSteps(
  lobbyTask: GameData["lobbyTask"],
): Record<string, number> | string {
  const { reader, loadBase } = lobbyTask.ovl;
  const at = codeWordsOr0(reader.buf, loadBase);
  const found = findDecorationUpdate(lobbyTask);
  if (!found) return "this game's Decorations screen doesn't match";
  const menus = found.check + MENUS_AT;
  const loads = new Set<number>(Object.values(MENUS).flat());
  const same = (w: number, k: number) => {
    const word = at(menus + k * 4);
    return loads.has(k) ? maskImmediates(word) === maskImmediates(w) : word === w;
  };
  if (!MENUS_CODE.every(same)) return "this game's smithy menus don't match";
  for (const { at: offset, words } of Object.values(DECORATION_STEPS)) {
    if (!words.every((w, k) => maskCall(at(found.update + offset + k * 4)) === maskCall(w))) {
      return "this game's Decorations screen doesn't match";
    }
  }
  const rows = ([lui, addiu]: readonly [number, number]) =>
    hiLo(at(menus + lui * 4), at(menus + addiu * 4));
  const called = ({ at: offset, call }: { at: number; call: number }) =>
    jumpTarget(at(found.update + offset + call * 4), found.update + offset + call * 4);
  return {
    rf_wl_menu_weapon: rows(MENUS.weapon),
    rf_wl_menu_armor: rows(MENUS.armor),
    rf_wl_menu_deco: rows(MENUS.deco),
    rf_wl_deco_list: called(DECORATION_STEPS.list),
    rf_wl_deco_choose: called(DECORATION_STEPS.choose),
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
    // The blob has the part menu's order as this checks it.
    const parts = findArmorBuilder(game, tree.externs.rf_tree_list!);
    if (typeof parts === "string") return parts;
    const steps = findWishlistSteps(game.lobbyTask);
    if (typeof steps === "string") return steps;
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
        ...steps,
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
          "Add up to 32 weapons, armor pieces and decorations with START at the smithy (Weapon Tree, Improve Weapon targets, Create Armor and Create Decoration). Wishlisted gear gets a gold star, sorts to the top of armor and decoration lists, and can be filtered with SELECT in the Weapon Tree.",
          "Open Wishlist from the smithy's menu or page 3 of the Village and Quest START menus to see per-item materials or every material needed across the whole wishlist. At the smithy, × makes the piece under the cursor. Picking up a needed material in a quest shows a brief toast, and the Quest Reward screen marks needed drops with a gold star.",
        ],
        lines: [],
        summary: "Wishlist: list gear at the smithy and track materials in town and on hunts",
      },
    };
  },
};
