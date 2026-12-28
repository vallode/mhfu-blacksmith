/**
 * Item filters (`box.itemFilters`): SELECT in the Item Box's Take Out Item,
 * Combine Items and Sell Item opens a list, as Favorite equipment's does over
 * the equipment (`favorites.ts`): Sort, then kinds of items to show alone.
 * The blob code is `blob/item-filters.c`, on seven calls of hook 8.
 *
 * What the game does (`lobby_task.ovl`, EU addresses):
 *
 * - The items are drawn by the equipment's grid without its flag 0x10, from
 *   the save's `+0x3428`: Take Out's call (EU 0x09AE3C68) and Combine's (EU
 *   0x09AE3DE4), each its own, and Sell's (EU 0x09AE65D4), the equipment's
 *   too. All have layout 0 and the cursor at the menu's `+0x40`. Put In's (EU
 *   0x09AE3B1C), which shows where an item went, and Arrange's are left alone.
 * - Take Out, Combine and Sell are the second, third and sixth of the Item
 *   Box's rows, `run(menu, buttons)`. Each picks an item in one step or two
 *   of its own: Take Out in step 0 of `+0x39`, Combine in 1 and 2, and Sell in
 *   1 with `+0x3A` 0. In them the d-pad, L and R move the cursor and SELECT
 *   asks how to sort, all from the buttons the row's given.
 * - The page number's function (EU 0x09AEE0D0; Sell Equipment's too, so
 *   `favorites.ts` finds it) calls `pages(save)` twice: to show no number below
 *   2, and then for the number (EU 0x09AEE220). Only the second is answered with the filter's
 *   pages, so a filter of one page says 1/1.
 */
import { ITEM_FILTERS_OBJECTS } from "../blob/item-filters-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { prepareFavorites } from "./favorites.js";
import { codeWordsOr0, jumpTarget } from "./mips.js";

/** The rows' places in the Item Box's update. */
const ROW = { take: 1, combine: 2, sell: 5 } as const;

/** The words around each call of the grid for the items, from its `jal`. */
const GRIDS = {
  // lh $a1, 0x40($s3); move $a0, $s3; move $a2, $s2; jal grid; move $a3, $zero
  take: [
    [-0xc, 0x86650040],
    [-0x4, 0x02403021],
    [0x4, 0x00003821],
  ],
  // lh $a1, 0x40($s0); move $a0, $s0; jal grid; move $a3, $zero
  combine: [
    [-0xc, 0x86050040],
    [-0x4, 0x02002021],
    [0x4, 0x00003821],
  ],
} as const;

export interface ItemFilters {
  externs: Record<string, number>;
  /** Hook 8's calls, in `lobby_task`, which `item-filters.c` knows by their targets. */
  calls: LoaderCall[];
}

/** The filters' externs and calls, from the vanilla `lobby_task`, or why not. */
export function prepareItemFilters(lobbyTask: LoadedOverlay): ItemFilters | string {
  const box = prepareFavorites(lobbyTask);
  if (typeof box === "string") return box;
  const { reader, loadBase } = lobbyTask.ovl;
  const at = codeWordsOr0(reader.buf, loadBase);
  const grid = (words: readonly (readonly [number, number])[]) => {
    const found = box.grids.filter((pc) => words.every(([offset, w]) => at(pc + offset) === w));
    return found.length === 1 ? found[0]! : null;
  };
  const take = grid(GRIDS.take);
  const combine = grid(GRIDS.combine);
  if (take == null || combine == null) return "this game's item grids don't match";
  const { rf_grid, rf_favorites_pages } = box.externs;
  const row = (k: number) => ({
    call: box.rows[k]!,
    target: jumpTarget(at(box.rows[k]!), box.rows[k]!),
  });
  const runs = { take: row(ROW.take), combine: row(ROW.combine), sell: row(ROW.sell) };
  return {
    externs: {
      ...Object.fromEntries(
        [
          "rf_grid",
          "rf_grid_layouts",
          "rf_grid_hud",
          "rf_favorites_pages",
          "rf_favorites_sound",
          "rf_favorites_sound_object",
        ].map((name) => [name, box.externs[name]!]),
      ),
      rf_item_filters_take_run: runs.take.target,
      rf_item_filters_combine_run: runs.combine.target,
      rf_item_filters_sell_run: runs.sell.target,
    },
    calls: [
      { call: take, target: rf_grid! },
      { call: combine, target: rf_grid! },
      { call: box.sellGrid, target: rf_grid! },
      runs.take,
      runs.combine,
      runs.sell,
      { call: box.numberCall, target: rf_favorites_pages! },
    ].map((call) => ({ ...call, overlay: lobbyTask })),
  };
}

export const itemFiltersObjects = () => decodeObjects(ITEM_FILTERS_OBJECTS);

export const itemFilters: LoaderFeature = {
  title: "Item filters",
  on: (settings) => settings["box.itemFilters"],
  prepare: ({ game }) => {
    const found = prepareItemFilters(game.lobbyTask);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: itemFiltersObjects(),
      report: {
        title: "Item filters",
        notes: [
          "SELECT in the Item Box's Take Out Item, Combine Items and Sell Item shows only one kind of item: consumables, tools, ammo and coatings, plants, ores and spheres, fish and bugs, monster parts, jewels, coins and tickets, or the rest. The game's own Sort is first in the list.",
        ],
        lines: [],
        summary: "Item filters: SELECT at the Item Box",
      },
    };
  },
};
