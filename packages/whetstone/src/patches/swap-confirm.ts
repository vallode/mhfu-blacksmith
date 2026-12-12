/**
 * Swap × and ○ (`mods.swapConfirm`): the game's confirm and back buttons trade
 * places, for a player who has them the other way round from the disc (a
 * European disc confirms on ×, a Japanese one on ○). Blob code
 * (`blob/swap-confirm.c`) on the pad hook and, through `blob/button-icons.c`,
 * on the HUD sheet texture.
 *
 * What the game does (EU addresses; the same code on every disc):
 *
 * - There's no setting to read: each menu and prompt tests the pad's bits with
 *   an immediate, `andi v0, v1, 0x4000` for × on EU and US and `0x2000` for ○
 *   on JP, in the EBOOT and every overlay (some 230 in EU's EBOOT alone, and
 *   a mix of confirm, back and the actions of a quest), so there's no one
 *   place to flip. Whetstone's own menus take the same masks from the code
 *   (`menu.ts`).
 * - The pad hook (`RF_HOOK_PAD`) gets the system's `SceCtrlData` after the
 *   controller read and before the game copies its buttons (`game-hooks.ts`),
 *   so swapping bits 0x2000 and 0x4000 there swaps them for everything after
 *   it: the game's menus and actions, and every blob feature that reads the
 *   pad. The blob puts its callback first on the hook, so none of them sees
 *   the buttons before the swap.
 * - The icons the game draws in its text (`~B00` ○, `~B01` ×) and HUD are
 *   cells of the HUD sheet, one texture (`button-icons.ts`): ○ at (0, 0) and ×
 *   at (16, 0), 16 by 16. The HUD sprite table's rows 50 and 51 (○ and ×) name
 *   those cells, but the text doesn't read them, so swapping the rows does
 *   nothing to a prompt (seen in game). `blob/button-icons.c`, which writes
 *   the chosen icon set's pixels into the texture as it's drawn, writes a
 *   variant of each set with the two cells traded while this is on, and
 *   follows the setting as it changes. Those are in the blob with the START
 *   menu, so a disc without it swaps the buttons and not their icons.
 *   The title screen's copy of the faces (`system/demo.tmh`) isn't in that
 *   texture and stays as it is.
 */
import { decodeObjects } from "../blob/link.js";
import { SWAP_CONFIRM_OBJECTS } from "../blob/swap-confirm-object.js";
import type { LoaderFeature } from "../mods.js";
import { buttonIconsFeature } from "./button-icons.js";
import { notApplied, type Report } from "../report.js";

export const swapConfirmObjects = () => decodeObjects(SWAP_CONFIRM_OBJECTS);

/** `icons`: Button icons went in too, so the icons follow and the START menu switches it. */
export function swapConfirmReport(icons: boolean): Report {
  return {
    title: "Swap × and ○",
    summary: "Swap × and ○: the two buttons trade places",
    notes: [
      "The × and ○ buttons trade places everywhere: where the game confirms, it confirms on the other button, and its actions on them swap too.",
      icons
        ? "The button icons in the game's text and HUD follow, and it can be switched in game from the START menu's Whetstone entry."
        : "The button icons in the game's text and HUD stay as they are: Button icons isn't on this disc.",
      "The buttons swap once the save loads: the boot notice and the title screen still have the disc's own.",
    ],
    lines: [],
  };
}

export const swapConfirm: LoaderFeature = {
  title: "Swap × and ○",
  on: (settings) => settings["mods.swapConfirm"],
  inGame: true,
  prepare: ({ settings, sites }) => {
    if (typeof sites === "string") return sites;
    return {
      objects: swapConfirmObjects(),
      // Off or on, + 1: an extern's address is never 0.
      externs: { rf_swap_confirm: settings["mods.swapConfirm"] ? 2 : 1 },
      finish: (applied, inMenu, prepared) =>
        applied
          ? swapConfirmReport(inMenu && prepared.has(buttonIconsFeature))
          : notApplied("Swap × and ○", "the code loader isn't on this disc"),
    };
  },
};
