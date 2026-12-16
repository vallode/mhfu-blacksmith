/**
 * Supply items in the item pouch (`pouch.supplyMark`): in the pouch's list, a
 * small yellow tab left of a row marks an item the game takes back when the
 * quest ends, and a cyan one an Account Item (bit 1 of the item record's `+4`,
 * `ACCOUNT_ITEM_BIT`: Mountain Herbs, Special Mushroom, Wyvern Egg). The blob
 * code is `blob/supply-mark.c`, on two calls of hook 8; this finds those
 * calls, the HUD's fill and the item table per disc.
 *
 * What the game does (EBOOT, EU addresses; the same code on US, JP and FUC):
 *
 * - As a quest ends, a loop over the pouch (EU 0x088791F8) removes each item
 *   whose record in the item table has bit 2 of `+4` set: the supply box's
 *   items, the Paw Pass Tickets and the like. A Potion or Paintball from the
 *   box hasn't it, and is kept.
 * - The pouch's list (the START menus' Items and Combine, `list(hud, slots,
 *   cursor, ..)` at EU 0x088198E4) sets each row's colour (0 white, 0xA grey)
 *   (in `$s2`) and then its place, `place(printer, x, y)` where the name
 *   goes, with the row's pouch slot in `$s0`. It draws with the HUD it's
 *   given, which isn't kept anywhere the blob can read; its one caller (EU
 *   0x088198BC, in a wrapper just before it) passes it.
 */
import { decodeObjects } from "../blob/link.js";
import { SUPPLY_MARK_OBJECTS } from "../blob/supply-mark-object.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { FILL_SIGNATURE } from "./hud-text.js";
import { codeSegment, findUnique, hiLo, jumpTarget, maskImmediates, segmentWords } from "./mips.js";
import { ITEM_TABLE_SIGNATURE } from "./perks-tools-pouch.js";

/**
 * The list's row: `lui; lw $a0` the printer, `jal colour; move $a1, $s2`, then
 * the printer again, `jal place(printer, x, y); move $a2, $s3` and `lhu $a1,
 * 0($s0)`, the slot's item. Immediates masked.
 */
export const SUPPLY_ROW_SIGNATURE = [
  0x3c020000, 0x8c440000, 0x0c000000, 0x02402821, 0x3c020000, 0x87a50000, 0x8c440000, 0x0c000000,
  0x02603021, 0x96050000,
].map(maskImmediates);
/** The `jal place` in `SUPPLY_ROW_SIGNATURE`, in bytes from its start. */
const PLACE_CALL = 7 * 4;

/**
 * The list's one call, the end of a wrapper: `move $a0, $s4` (the HUD), the
 * other arguments from `$s3`, `$s2`, `$s1` and `$s0`, `jal list; move $a1,
 * $v0`, then `lw $ra`. Immediates masked.
 */
export const LIST_CALL_SIGNATURE = [
  0x02802021, 0x02603021, 0x02403821, 0x02204021, 0x02004821, 0x0c000000, 0x00402821, 0x8fbf001c,
].map(maskImmediates);
/** The `jal list` in `LIST_CALL_SIGNATURE`, in bytes from its start. */
const LIST_CALL = 5 * 4;
/** How far into the list its rows' code sits, at most (EU: 0x254). */
const LIST_ROW_MAX = 0x400;

export interface SupplyMark {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** The list's call, the row's place call, the fill and the item table, or why they can't be found. */
export function findSupplyMark(vanillaEboot: Buffer): SupplyMark | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [row, reader, wrapper, fill] = findUnique(
    vanillaEboot,
    segment,
    [
      SUPPLY_ROW_SIGNATURE,
      ITEM_TABLE_SIGNATURE.map(maskImmediates),
      LIST_CALL_SIGNATURE,
      FILL_SIGNATURE.map(maskImmediates),
    ],
    maskImmediates,
  );
  if (row == null) return "this EBOOT's item pouch list doesn't match";
  if (reader == null) return "this EBOOT's item table isn't where it's expected";
  if (fill == null) return "this EBOOT's HUD fill code doesn't match";
  if (wrapper == null) return "this EBOOT's item pouch list call doesn't match";
  const at = segmentWords(vanillaEboot, segment);
  const list = wrapper + LIST_CALL;
  const listTarget = jumpTarget(at(list), list);
  if (row < listTarget || row > listTarget + LIST_ROW_MAX) {
    return "this EBOOT's item pouch list call doesn't match";
  }
  const place = row + PLACE_CALL;
  return {
    externs: { rf_supply_mark_items: hiLo(at(reader + 8), at(reader + 12)), rf_fill: fill },
    calls: [
      { call: list, target: listTarget, site: "rf_supply_mark_site" },
      { call: place, target: jumpTarget(at(place), place), site: "rf_supply_mark_place_site" },
    ],
  };
}

export const supplyMarkObjects = () => decodeObjects(SUPPLY_MARK_OBJECTS);

export const supplyMarkReport = (): Report => ({
  title: "Mark supply and Account Items",
  notes: [
    "In the item pouch, a yellow tab marks the items the quest takes back when it ends, so they can be used first.",
    "A cyan tab marks the Account Items, the ones the Guild takes for Pokke Points (Mountain Herbs, Special Mushrooms).",
  ],
  lines: [],
  summary: "Mark supply and Account Items: yellow and cyan tabs in the item pouch",
});

export const supplyMark: LoaderFeature = {
  title: "Mark supply and Account Items",
  on: (settings) => settings["pouch.supplyMark"],
  prepare: ({ game }) => {
    const found = findSupplyMark(game.eboot!);
    if (typeof found === "string") return found;
    return { ...found, objects: supplyMarkObjects(), report: supplyMarkReport() };
  },
};
