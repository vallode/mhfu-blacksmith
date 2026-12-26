/**
 * The Request Board's resident half (`blob/requests.c`): quest progress, the
 * round's turn, the town's notice and the START menu's Requests page. The
 * board itself is `requests-board.ts`, which takes these into its part.
 *
 * Every address comes from another feature's finder:
 *
 * - The hand gather's roll call, the area's gathering points and the quest
 *   object (`prepareGathering`).
 * - The village's roll after a quest (`findVillageRoll`), whose call the
 *   Hunter's Pact shares.
 * - The town HUD's layer-11 draw (`prepareIntro`), which others share.
 * - Item names (`findItemName`) and the HUD's text (`findTextExterns`).
 */
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderCall } from "../mods.js";
import { buildRequestDiscTable } from "../request-data.js";
import type { HookSites, MenuSites } from "./game-hooks.js";
import { findItemName } from "./game-sites.js";
import { findTextExterns } from "./hud-text.js";
import { prepareIntro } from "./intro.js";
import { prepareGathering } from "./perks-gathering.js";
import { findVillageRoll } from "./stay-in-bed.js";

export interface RequestsResident {
  externs: Record<string, number>;
  /** Its calls of hook 8: the hand gather's roll, the village's roll and the town HUD's draw. */
  calls: LoaderCall[];
  /** The blob's per-disc data, by symbol. */
  tables: { name: string; data: Buffer }[];
}

/** What `blob/requests.c` needs on this disc, or why not. */
export function prepareRequestsResident(
  game: GameData,
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  sites: HookSites,
  menus: readonly MenuSites[],
): RequestsResident | string {
  const gather = prepareGathering(vanillaEboot, gameTask, sites.segment);
  if (typeof gather === "string") return gather;
  const gatherCall = gather.calls[0]!;
  const village = findVillageRoll(gameTask);
  if (typeof village === "string") return village;
  const town = prepareIntro(vanillaEboot, sites, menus);
  if (typeof town === "string") return town;
  const itemName = findItemName(vanillaEboot, sites.segment);
  if (itemName === null) return "this EBOOT's item names don't match";
  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  const townCall = town.calls[0]!;
  return {
    externs: {
      rf_req_nodes: gather.externs.rf_gathering_nodes!,
      rf_req_quest_global: gather.externs.rf_gathering_quest!,
      rf_req_gather: gatherCall.target,
      rf_req_village_roll: village.roll,
      rf_req_item_name: itemName,
      rf_game_task: gameTask.ovl.loadBase,
      rf_printer: text.rf_printer!,
      rf_print: text.rf_print!,
      rf_window: text.rf_window!,
      rf_fill: text.rf_fill!,
      rf_item_icon: text.rf_item_icon!,
      rf_pad: text.rf_pad!,
    },
    calls: [
      gatherCall,
      // `roll(save)`, the fourth of the quest end's calls: 12 bytes past the farm's.
      { call: village.farmCall + 12, target: village.roll, overlay: gameTask },
      // The welcome window has this call first: the site is its number either way.
      {
        call: townCall.call,
        target: townCall.target,
        site: "rf_req_town_draw_site",
        siteWhenShared: true,
      },
    ],
    tables: [{ name: "rf_req_disc_table", data: buildRequestDiscTable(game, vanillaEboot) }],
  };
}
