/**
 * The Item List (`monsterList.items`): a fourth row in the START menu's
 * Reference, in the village and in a quest, that opens a book of every item:
 * where it comes from, with each source's chance, and what it makes
 * (`blob/item-list.c`), as the Blacksmith site's item pages have it.
 *
 * What the game does (EBOOT, EU addresses; US, JP and FUC have the same code
 * elsewhere):
 *
 * - Reference's `run(menu, buttons)` (EU 0x0881E92C) is called by the
 *   village's START menu (EU 0x08835138) and the quest's (0x088492C8). With
 *   none of its rows open (the menu's `+0x57E` is 0) it moves its cursor
 *   (`+0x57F`) with `nav(menu, &cursor, buttons, 3)`, and confirm opens any
 *   row: `+0x57E` goes to 1. With one open it takes START and back itself, and
 *   runs the first row's or the second's list; past them, nothing. So a fourth
 *   row needs only the count changed, and is the blob's to run.
 * - Its `draw(menu)` (EU 0x088180CC) is called by the same two menus (EU
 *   0x088347BC, 0x0883FCB0). With none open it draws its list with
 *   `box(hud, template, 0, cursor, 0xff, 0)` (EU 0x0882F9A8), from a 20-byte
 *   template: its place, its glyphs, its rows and their names' message IDs.
 *   With one open that isn't the first three rows', nothing.
 *
 * Hook 8 takes those five calls. The table (`rf_items`) is the same on every
 * disc: `scripts/item-reference-data.ts` makes it from `data/`. The items' lines
 * stay on the disc (`rf_items_lines`), read a block at a time (`disc-page.ts`). The items'
 * names, descriptions and values, and the recipes, are the disc's own,
 * read from the game's memory.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { EQUIP_CREATE_ENTRY_SIZE } from "mhfu-extract/src/tables/offsets.js";
import { equipmentCreateLayout } from "mhfu-extract/src/tables/recipes.js";
import { decodeObjects } from "../blob/link.js";
import { ITEM_LIST_OBJECTS } from "../blob/item-list-object.js";
import type { GameData } from "../game/load.js";
import { ITEM_REFERENCE, ITEM_REFERENCE_LINES } from "../item-reference-data.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { LIST_DRAW_CODE, LIST_RUN_CODE } from "./bestiary.js";
import { discPageReader } from "./disc-page.js";
import { TEXT_GROUPS } from "./game-sites.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jalsTo,
  jumpTarget,
  maskImmediates,
  op,
  segmentOffset,
  segmentWordsOr0,
} from "./mips.js";
import { findSpriteExterns } from "./monster-hp.js";
import { findArmorCreate } from "./new-gear.js";
import { ITEM_TABLE_SIGNATURE } from "./perks-tools-pouch.js";
import { findHelpRect } from "./send-all.js";
import { findWeaponTables } from "./weapon-tree.js";

/** Reference's run, up to the open entry's (`LIST_RUN_CODE`): `addiu $sp, $sp, -0x20`. */
export const RUN_START = -0x170;
const RUN_START_WORD = 0x27bdffe0;
/** `addiu $a1, $s1, 0x57F; move $a2, $s0; jal nav; li $a3, 3`, before `LIST_RUN_CODE`. */
export const NAV_AT = -0x108;
export const NAV_CODE = [0x2625057f, 0x02003021, 0x0c000000, 0x24070003] as const;
const ROWS = 3;
/** The draw's call of its list, in `LIST_DRAW_CODE`'s run. */
const DRAW_LIST_AT = 0x68;
const DRAW_LIST_CODE = [0x0c000000, 0x00004821] as const;
/** The draw's template, `lui $a1; addiu $a0; addiu $a1`, by word. */
const TEMPLATE = { lui: 13, addiu: 15, rows: 10 } as const;

/** Hook 8's calls (each run, each draw, the list's box), and where the row count is, or why not. */
export function findReferenceCalls(
  eboot: Buffer,
): { calls: LoaderCall[]; rowsAt: number } | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWordsOr0(eboot, segment);
  const [opened, draw] = findUnique(
    eboot,
    segment,
    [LIST_RUN_CODE.map(maskImmediates), LIST_DRAW_CODE.map(maskImmediates)],
    maskImmediates,
  );
  if (opened == null || draw == null) return "this EBOOT's Reference doesn't match";
  const run = opened + RUN_START;
  const nav = NAV_CODE.every((w, k) => {
    const word = at(opened + NAV_AT + k * 4);
    return k === 2 ? op(word) === op(w) : word === w;
  });
  if (at(run) !== RUN_START_WORD || !nav) return "this EBOOT's Reference doesn't match";
  const list = draw + DRAW_LIST_AT;
  if (op(at(list)) !== op(DRAW_LIST_CODE[0]) || at(list + 4) !== DRAW_LIST_CODE[1]) {
    return "this EBOOT's Reference doesn't draw its list as expected";
  }
  const template = hiLo(at(draw + TEMPLATE.lui * 4), at(draw + TEMPLATE.addiu * 4));
  if (at(template + 8) >>> 16 !== ROWS) return "this EBOOT's Reference doesn't have three rows";
  const runs = jalsTo(eboot, segment, run);
  const draws = jalsTo(eboot, segment, draw);
  if (runs.length !== 2 || draws.length !== 2) {
    return "this EBOOT runs Reference in a way Whetstone doesn't expect";
  }
  return {
    calls: [
      { call: runs[0]!, target: run, site: "rf_items_site" },
      { call: runs[1]!, target: run },
      ...draws.map((call) => ({ call, target: draw })),
      { call: list, target: jumpTarget(at(list), list) },
    ],
    rowsAt: segmentOffset(segment)(opened + NAV_AT + 12),
  };
}

/** The text getter's stubs the blob names things with: each one's group and place after group 0's (weapon-tree.ts, wardrobe.ts). */
const NAMES = {
  rf_items_name: [1, 0x0c],
  rf_items_about: [2, 0x18],
  rf_items_melee_name: [3, 0x24],
  rf_items_ranged_name: [5, 0x50],
  rf_items_head_name: [7, 0x7c],
  rf_items_chest_name: [9, 0xa8],
  rf_items_arms_name: [11, 0xd4],
  rf_items_waist_name: [13, 0x100],
  rf_items_legs_name: [15, 0x12c],
} as const;

function findNames(eboot: Buffer): Record<string, number> | string {
  const segment = codeSegment(eboot)!;
  const at = segmentWordsOr0(eboot, segment);
  const [groups] = findUnique(eboot, segment, [TEXT_GROUPS.map((w) => w ?? 0x08000000)], (w) =>
    op(w) === 2 ? 0x08000000 : w,
  );
  if (groups == null) return "this EBOOT's text lookups don't match";
  const text = jumpTarget(at(groups + 4), groups + 4);
  const out: Record<string, number> = {};
  for (const [name, [group, offset]] of Object.entries(NAMES)) {
    const stub = groups + offset;
    if (
      at(stub) !== TEXT_GROUPS[0] ||
      op(at(stub + 4)) !== 2 ||
      jumpTarget(at(stub + 4), stub + 4) !== text ||
      at(stub + 8) !== (0x24050000 | group)
    ) {
      return "this EBOOT's text lookups don't match";
    }
    out[name] = stub;
  }
  return out;
}

/** Decorations' create entries, as `blob/item-list.c` expects them (`JEWEL_CREATES`). */
const JEWEL_CREATES = 192;

/** Where the decorations' create entries are in memory, or why not. */
export function findJewelCreate(game: Pick<GameData, "eboot" | "resolver">): number | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  let jewels: ReturnType<typeof equipmentCreateLayout>["decoration"];
  try {
    jewels = equipmentCreateLayout(new BinaryReader(game.eboot), game.resolver).decoration;
  } catch (error) {
    if (error instanceof Error) return "this EBOOT's create table can't be read";
    throw error;
  }
  if (jewels.count !== JEWEL_CREATES) {
    return "this EBOOT's decoration create table isn't the size expected";
  }
  const end = jewels.offset + jewels.count * EQUIP_CREATE_ENTRY_SIZE;
  if (jewels.offset < segment.offset || end > segment.offset + segment.size) {
    return "this EBOOT's decoration create table isn't where expected";
  }
  return segment.vaddr + (jewels.offset - segment.offset);
}

/** The recipes and the item table, in the game's memory as on disc, or why not. */
function findTables(game: Pick<GameData, "eboot" | "resolver">): Record<string, number> | string {
  const { eboot } = game;
  const segment = codeSegment(eboot)!;
  const at = segmentWordsOr0(eboot, segment);
  const armor = findArmorCreate(game);
  if (typeof armor === "string") return armor;
  const weapons = findWeaponTables(game);
  if (typeof weapons === "string") return weapons;
  const jewels = findJewelCreate(game);
  if (typeof jewels === "string") return jewels;
  const [reader] = findUnique(eboot, segment, [ITEM_TABLE_SIGNATURE], maskImmediates);
  if (reader == null) return "this EBOOT's item table isn't where it's expected";
  return {
    rf_items_armor: armor,
    rf_items_weapons: weapons.rf_tree_create!,
    rf_items_melee_upgrades: weapons.rf_tree_melee_upgrade!,
    rf_items_ranged_upgrades: weapons.rf_tree_ranged_upgrade!,
    rf_items_ranged_values: weapons.rf_tree_ranged_values!,
    rf_items_model_type: weapons.rf_tree_model_type!,
    rf_items_jewels: jewels,
    rf_items_values: hiLo(at(reader + 8), at(reader + 12)),
  };
}

export const itemListObjects = () => decodeObjects(ITEM_LIST_OBJECTS);
export const itemListTable = () => Buffer.from(ITEM_REFERENCE, "base64");
export const itemListLines = () => Buffer.from(ITEM_REFERENCE_LINES, "base64");

export const itemList: LoaderFeature = {
  title: "Item List",
  on: (settings) => settings["monsterList.items"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const eboot = game.eboot;
    const found = findReferenceCalls(eboot);
    if (typeof found === "string") return found;
    const names = findNames(eboot);
    if (typeof names === "string") return names;
    const tables = findTables(game);
    if (typeof tables === "string") return tables;
    const helpRect = findHelpRect(eboot, sites.segment);
    if (helpRect == null) return "this EBOOT's help bar wasn't found";
    const reader = discPageReader(eboot);
    if (typeof reader === "string") return reader;
    const table = itemListTable();
    const lines = itemListLines();
    return {
      objects: [...itemListObjects(), ...reader.objects],
      externs: {
        ...(findSpriteExterns(eboot, sites.segment) ?? {}),
        ...reader.externs,
        ...names,
        ...tables,
        rf_help_rect: helpRect,
        rf_game_task: game.gameTask.ovl.loadBase,
      },
      data: { rf_items: table },
      disc: { rf_items_lines: lines },
      calls: found.calls,
      patch: (edits) => {
        edits.eboot().writeUInt16LE(ROWS + 1, found.rowsAt);
      },
      report: {
        title: "Item List",
        notes: [
          "Reference (START) has a fourth row, Item List: every item with its description, rarity, price and how many you have, where it comes from (monster drops, quest rewards, gathering points, shops, gifts, the Veggie Elder's trades and combinations, with each one's chance) and the gear it makes.",
        ],
        lines: [],
        summary: `Item List: every item's sources and uses (${table.length} bytes, ${lines.length} on the disc)`,
      },
    };
  },
};
