/**
 * Emergency quests (`blob/emergency.c`): a second hunt offered as a High or
 * G Rank hunt ends, for its rewards. It steers the quest end that
 * `quest-end.ts` checks, rolls with the call `endless.ts` finds and pays on
 * that file's bigger reward grid, so it goes in where those do.
 */
import { decodeObjects } from "../blob/link.js";
import { EMERGENCY_OBJECTS } from "../blob/emergency-object.js";
import type { LoaderFeature } from "../mods.js";
import { buildRequestDiscTable } from "../request-data.js";
import { findSetCleared } from "./early-tigrex.js";
import { findElderHealth } from "./elder-health.js";
import { findQuestLoadSites } from "./game-hooks.js";
import { findItemName } from "./game-sites.js";
import { findTextExterns } from "./hud-text.js";
import { findCaptureExterns, findMonsterExterns } from "./monster-hp.js";
import { findSpawn } from "./overrun.js";
import { findStageGlobals } from "./perks-charts.js";
import { PAUSE_AT, UNPAUSE_AT } from "./photo.js";
import { findQuestEndExterns } from "./quest-end.js";

export const emergencyQuests: LoaderFeature = {
  title: "Emergency quests",
  on: (settings) => settings["quests.emergency"],
  prepare: ({ game, settings, sites, menus, pause }) => {
    if (typeof sites === "string") return sites;
    if (!settings["quests.endless"] && !settings["guild.perks"]) {
      return "it pays with the Endless hunts' or the Guild perks' reward grid, and both are off";
    }
    const eboot = game.eboot!;
    const end = findQuestEndExterns(eboot, sites, menus);
    if (typeof end === "string") return end;
    const text = findTextExterns(eboot, sites);
    if (typeof text === "string") return text;
    if (!sites.rewardRoll) return "this EBOOT's reward roll wasn't found";
    const cleared = findSetCleared(eboot, sites.segment);
    if (typeof cleared === "string") return cleared;
    const itemName = findItemName(eboot, sites.segment);
    if (itemName == null) return "this EBOOT's item names weren't found";
    const stages = findStageGlobals(eboot, sites.segment);
    if (typeof stages === "string") return stages;
    if (typeof pause === "string") return pause;
    const spawn = findSpawn(game);
    if (typeof spawn === "string") return spawn;
    const elders = findElderHealth(eboot, sites.segment);
    if (typeof elders === "string") return elders;
    const lobby = game.lobbyTask.ovl;
    const questLoad = findQuestLoadSites(
      eboot,
      sites.segment,
      lobby.reader.buf,
      lobby.loadBase,
      game.gameTask.ovl.reader.buf,
      game.gameTask.ovl.loadBase,
    );
    if (typeof questLoad === "string") return questLoad;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    const note = "A High or G Rank hunt may end with an offer of a second one, for its rewards.";
    return {
      objects: decodeObjects(EMERGENCY_OBJECTS),
      externs: {
        ...findCaptureExterns(eboot, sites.segment, ovl.reader.buf, ovl),
        rf_emergency_roll: sites.rewardRoll,
        rf_emergency_cleared: cleared,
        rf_emergency_stages: stages.manager,
        rf_emergency_pause: pause.paused + PAUSE_AT,
        rf_emergency_unpause: pause.paused + UNPAUSE_AT,
        rf_emergency_spawn: spawn,
        rf_emergency_elders: elders,
        rf_emergency_default_buf: questLoad.defaultBuffer,
        rf_monsters: monsters.rf_monsters!,
        rf_game_task: ovl.loadBase,
        rf_item_name: itemName,
        rf_sound: end.rf_sound!,
        rf_sound_object: end.rf_sound_object!,
        rf_hud_sprite: end.rf_hud_sprite!,
        rf_hud_sprites: end.rf_hud_sprites!,
        rf_printer: text.rf_printer!,
        rf_print: text.rf_print!,
        rf_window: text.rf_window!,
        rf_fill: text.rf_fill!,
        rf_item_icon: text.rf_item_icon!,
        rf_pad: text.rf_pad!,
      },
      data: { rf_emergency_monsters: buildRequestDiscTable(game, eboot) },
      questLoad,
      report: { title: "Emergency quests", notes: [note], lines: [], summary: note },
    };
  },
};
