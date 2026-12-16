/**
 * Put all (`pouch.putAll`): at the house's Item Box, its prompt ("□ :Open
 * Item Box") gets a second line, "△ :Put all in Item Box"; △ puts the whole
 * item pouch in the Item Box, or with an Item Set chosen loads that set
 * again (`blob/put-all.c`).
 *
 * Found here, from other features' finders:
 *
 * - The prompt (`harvest.ts`' `findBoxPrompt`): the house's Item Box is
 *   point type 6 (the village's outside the house too), drawn as the farm's
 *   type 7 with its own text; hook 8 takes its last message lookup, and the
 *   buttons are the Item Box menu's (`findBoxButtons`).
 * - The item bar's refresh after the pouch changes (`item-sets.ts`).
 */
import { decodeObjects } from "../blob/link.js";
import { PUT_ALL_OBJECTS } from "../blob/put-all-object.js";
import type { LoaderFeature } from "../mods.js";
import { findBoxButtons, findBoxPrompt } from "./harvest.js";
import { prepareItemSets } from "./item-sets.js";

/** The house's Item Box's point type. */
const HOUSE_BOX = 6;

export const putAllObjects = () => decodeObjects(PUT_ALL_OBJECTS);

export const putAll: LoaderFeature = {
  title: "Put all",
  on: (settings) => settings["pouch.putAll"],
  prepare: ({ game, box }) => {
    const sets = prepareItemSets(game.eboot!, game.lobbyTask, box);
    if (typeof sets === "string") return sets;
    const prompt = findBoxPrompt(game.eboot!, HOUSE_BOX);
    if (typeof prompt === "string") return prompt;
    const buttons = findBoxButtons(game.lobbyTask);
    if (!buttons) return "this game's Item Box menu doesn't match";
    const { externs } = sets;
    return {
      objects: putAllObjects(),
      externs: {
        ...prompt.externs,
        rf_buttons: buttons,
        rf_add_to_box: externs.rf_add_to_box!,
        rf_can_store: externs.rf_can_store!,
        rf_can_store_object: externs.rf_can_store_object!,
        rf_item_bar_hunter: externs.rf_item_bar_hunter!,
        rf_item_bar_object: externs.rf_item_bar_object!,
        rf_item_bar: externs.rf_item_bar!,
        rf_sound: externs.rf_sound!,
        rf_sound_object: externs.rf_sound_object!,
      },
      // On FUComplete the house box's prompt is the farm's case, so Harvest all, numbered
      // first, may take this call: put-all.c then knows it by harvest's site and the point.
      calls: [{ call: prompt.labelCall, target: prompt.getter, site: "rf_put_all_prompt_site" }],
      report: {
        title: "Put all",
        notes: [
          "At the house's Item Box, its prompt has a second line, \"△ :Put all in Item Box\": △ puts everything in the item pouch in the Item Box (what doesn't fit stays), or with an Item Set chosen (the one last loaded or registered) loads that set again.",
        ],
        lines: [],
        summary: "Put all: △ at the house's Item Box",
      },
    };
  },
};
