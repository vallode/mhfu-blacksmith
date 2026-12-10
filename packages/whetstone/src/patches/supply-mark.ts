/**
 * Supply items in the item pouch (`pouch.supplyMark`): the pouch's list shows
 * the names of the items the game takes back when the quest ends in yellow. The
 * blob code is `blob/supply-mark.c`, on a call of hook 8; this finds that call
 * and the item table per disc.
 *
 * What the game does (EBOOT, EU addresses; the same code on US, JP and FUC):
 *
 * - As a quest ends, a loop over the pouch (EU 0x088791F8) removes each item
 *   whose record in the item table has bit 2 of `+4` set: the supply box's
 *   items, the Paw Pass Tickets and the like. A Potion or Paintball from the
 *   box hasn't it, and is kept.
 * - The pouch's list (the START menus' Items and Combine, `list(hud, slots,
 *   cursor, ..)` at EU 0x088198E4) sets each row's colour (0 white, 0xA grey)
 *   and then its place, with the row's pouch slot in `$s0`.
 */
import { decodeObjects } from "../blob/link.js";
import { SUPPLY_MARK_OBJECTS } from "../blob/supply-mark-object.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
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
/** The `jal colour` in `SUPPLY_ROW_SIGNATURE`, in bytes from its start. */
const COLOUR_CALL = 2 * 4;

export interface SupplyMark {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** The row's colour call and the item table, or why they can't be found. */
export function findSupplyMark(vanillaEboot: Buffer): SupplyMark | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [row, reader] = findUnique(
    vanillaEboot,
    segment,
    [SUPPLY_ROW_SIGNATURE, ITEM_TABLE_SIGNATURE.map(maskImmediates)],
    maskImmediates,
  );
  if (row == null) return "this EBOOT's item pouch list doesn't match";
  if (reader == null) return "this EBOOT's item table isn't where it's expected";
  const at = segmentWords(vanillaEboot, segment);
  const call = row + COLOUR_CALL;
  return {
    externs: { rf_supply_mark_items: hiLo(at(reader + 8), at(reader + 12)) },
    calls: [{ call, target: jumpTarget(at(call), call), site: "rf_supply_mark_site" }],
  };
}

export const supplyMarkObjects = () => decodeObjects(SUPPLY_MARK_OBJECTS);

export const supplyMarkReport = (): Report => ({
  title: "Mark supply items",
  notes: [
    "In the item pouch, the names of the items the quest takes back when it ends are yellow, so they can be used first.",
  ],
  lines: [],
  summary: "Mark supply items: yellow names in the item pouch",
});

export const supplyMark: LoaderFeature = {
  title: "Mark supply items",
  on: (settings) => settings["pouch.supplyMark"],
  prepare: ({ game }) => {
    const found = findSupplyMark(game.eboot!);
    if (typeof found === "string") return found;
    return { ...found, objects: supplyMarkObjects(), report: supplyMarkReport() };
  },
};
