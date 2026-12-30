/**
 * Hunt statistics (`quests.huntStats`): what each hunter did on the quest
 * (damage, hits, status, health lost and won back, carves, distance and so
 * on), on a page over the reward screen and in both START menus. The blob
 * code is `blob/hunt-stats.c`; `docs/hunt-stats.md` says what each row counts.
 *
 * What it finds, all with other features' finders but the first:
 *
 * - The reward screen's draw (EU 0x08824B14, `REWARD_DRAW_SIGNATURE`). The
 *   quest's results step (EU 0x08874C58) calls it at four places, each with
 *   the HUD object and 0: the rewards' menu, its other states, and the
 *   Comrade's items. Hook 8 takes them all, and the page is drawn after the
 *   game's screen. Town's own use of the screen, in `lobby_task`, is left.
 * - The town HUD's layer-11 draw (`prepareIntro`), for the village's page.
 * - The carve's and hand gather's rolls, one call each a carve or gather
 *   (`findCarveCall`, `prepareGathering`), and the area's gathering points,
 *   for a pickaxe's and net's.
 * - The evades' calls of the invincibility they give, one each
 *   (`findRollCalls`).
 * - The hit hook's site, the species table, the unit manager's global, and
 *   the PDP calls (`lobbyNetExterns`) when online play is on; without those, or
 *   with online play off, they're 0 and the page has this disc's hunter only.
 * - What the hunts kept across quests need (`prepareHuntLog`), and the large
 *   monsters' names (`largeMonsterNames`) for the Monsters tab.
 */
import {
  locateMonsterChunks,
  MONSTER_CHUNK_COUNT,
  readMonsterChunks,
} from "mhfu-extract/src/monsters/hitzones.js";
import { decodeObjects } from "../blob/link.js";
import { HUNT_STATS_OBJECTS } from "../blob/hunt-stats-object.js";
import { readDiscMonsterNames, type GameData } from "../game/load.js";
import { DEFAULT_LOCALE, LOCALE_INFO, type Locale } from "../locale.js";
import { isLargeSpecies } from "../game/species.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { monsterNames } from "../names.js";
import { MONSTER_NAME_FILE, MONSTER_NAME_INDEXES } from "mhfu-extract/src/strings/monster-names.js";
import { findHitSite, type HookSites } from "./game-hooks.js";
import { prepareHuntLog } from "./hunt-log.js";
import { prepareIntro } from "./intro.js";
import { findTextExterns } from "./hud-text.js";
import { findUnique, jalsTo, maskImmediates } from "./mips.js";
import { findCaptureExterns, findMonsterExterns } from "./monster-hp.js";
import { findRollCalls } from "./perks-bare-isle.js";
import { findCarveCall } from "./perks-fortune.js";
import { prepareGathering } from "./perks-gathering.js";
import { REWARD_DRAW_SIGNATURE } from "./send-all.js";
import { findUnitManager } from "./two-comrades.js";
import { netShareObjects } from "./village-ghosts.js";
import { lobbyNetExterns } from "./wardrobe.js";

const TITLE = "Hunt statistics";
/** The reward screen's draw calls in the results step. */
const REWARD_DRAWS = 4;

/** The EBOOT's calls of the reward screen's draw, or why not. */
export function findRewardDraws(
  vanillaEboot: Buffer,
  segment: HookSites["segment"],
): LoaderCall[] | string {
  const [draw] = findUnique(vanillaEboot, segment, [REWARD_DRAW_SIGNATURE], maskImmediates);
  if (draw == null) return "this EBOOT's reward screen doesn't match";
  const calls = jalsTo(vanillaEboot, segment, draw);
  if (calls.length !== REWARD_DRAWS) {
    return `the reward screen is drawn from ${calls.length} places, not ${REWARD_DRAWS}`;
  }
  return calls.map((call) => ({ call, target: draw }));
}

/** Bytes a species in `largeMonsterNames`: `MONSTER_NAME` in the blob. */
export const MONSTER_NAME_BYTES = 24;

/** Trims `text` on UTF-8 codepoint boundaries so its UTF-8 encoding is at most `maxBytes`. */
function trimUtf8(text: string, maxBytes: number): string {
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const len = Buffer.byteLength(ch, "utf8");
    if (bytes + len > maxBytes) break;
    out += ch;
    bytes += len;
  }
  return out;
}

/**
 * The large monsters' names by emID, a fixed size each and empty for every
 * other species (by `rf_em_is_large`'s rule, `blob/game.h`), or why not. They're known by the species table in
 * `game_task`, which isn't loaded in the town.
 */
export function largeMonsterNames(
  game: Pick<GameData, "gameTask" | "monsterNames"> &
    Partial<Pick<GameData, "region" | "dataBin" | "eboot">>,
  locale: Locale = DEFAULT_LOCALE,
): Buffer | string {
  const { ovl } = game.gameTask;
  const chunks = locateMonsterChunks(ovl);
  if (!chunks) return "game_task's monster table wasn't found";
  const euFile = game.region === "eu" ? LOCALE_INFO[locale].euMessageFile : undefined;
  const localized =
    euFile && euFile !== MONSTER_NAME_FILE && game.dataBin && game.eboot
      ? readDiscMonsterNames(game.dataBin, game.eboot, MONSTER_NAME_INDEXES, euFile).names
      : null;
  const fallback = monsterNames(game);
  const name = localized ? (emId: number) => localized[emId] ?? fallback(emId) : fallback;
  const out = Buffer.alloc(MONSTER_CHUNK_COUNT * MONSTER_NAME_BYTES);
  for (const { emId, multiplierSet } of readMonsterChunks(ovl, chunks.offset)) {
    if (!isLargeSpecies(emId, multiplierSet)) continue;
    const text = name(emId).replace(/[\0-\x1f~]/g, "");
    out.write(trimUtf8(text, MONSTER_NAME_BYTES - 1), emId * MONSTER_NAME_BYTES, "utf8");
  }
  return out;
}

export const huntStatsObjects = () => [...decodeObjects(HUNT_STATS_OBJECTS), ...netShareObjects()];

export const huntStats: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["quests.huntStats"],
  prepare: ({ game, settings, sites, menus }) => {
    if (typeof sites === "string") return sites;
    const eboot = game.eboot!;
    const draws = findRewardDraws(eboot, sites.segment);
    if (typeof draws === "string") return draws;
    const town = prepareIntro(eboot, sites, menus);
    if (typeof town === "string") return town;
    const carves = findCarveCall(eboot, sites.segment, game.gameTask, game.gameSub);
    if (typeof carves === "string") return carves;
    const gather = prepareGathering(eboot, game.gameTask, sites.segment);
    if (typeof gather === "string") return gather;
    const gatherCall = gather.calls[0]!;
    const evades = findRollCalls(game.gameTask);
    if (typeof evades === "string") return evades;
    const sub = game.gameSub.ovl;
    const hit = findHitSite(sub.reader.buf, sub.loadBase);
    if (typeof hit === "string") return hit;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    const text = findTextExterns(eboot, sites);
    if (typeof text === "string") return text;
    const units = findUnitManager(game.gameTask);
    if (units === null) return "this game's unit manager doesn't match";
    const log = prepareHuntLog(game);
    if (typeof log === "string") return log;
    const names = largeMonsterNames(game, settings["mods.language"]);
    if (typeof names === "string") return names;
    const net = lobbyNetExterns(
      game,
      settings["online.play"],
      () => ({}),
      (net) => ({ rf_stats_sync_on: net.on }),
    );
    return {
      objects: huntStatsObjects(),
      externs: {
        rf_stats_reward_draw: draws[0]!.target,
        rf_stats_town_draw: town.calls[0]!.target,
        rf_stats_carve: carves.carve.target,
        rf_stats_gather: gatherCall.target,
        rf_stats_evade: evades[0]!.target,
        rf_stats_nodes: gather.externs.rf_gathering_nodes!,
        rf_stats_quest: gather.externs.rf_gathering_quest!,
        rf_stats_units: units,
        ...net.externs,
        ...log.externs,
        rf_game_task: monsters.rf_game_task!,
        rf_em_chunks: monsters.rf_em_chunks!,
        rf_monsters: monsters.rf_monsters!,
        // Weak: without them a captured monster has its health left.
        ...findCaptureExterns(eboot, sites.segment, ovl.reader.buf, ovl),
        rf_printer: text.rf_printer!,
        rf_print: text.rf_print!,
        rf_window: text.rf_window!,
        rf_fill: text.rf_fill!,
        rf_pad: text.rf_pad!,
      },
      // Known by their targets in the blob, so the town's and the perks' rolls can be shared.
      calls: [
        ...draws,
        { call: town.calls[0]!.call, target: town.calls[0]!.target },
        carves.carve,
        gatherCall,
        ...evades,
        ...log.calls,
      ],
      data: { ...log.data, rf_stats_names: names },
      hit,
      report: {
        title: TITLE,
        notes: [
          "SELECT on the reward screen opens a page of statistics for the hunt, as both START menus do: damage, hits, status, health, carves and more, a column a hunter or Comrade.",
          "In the village, its △ shows every hunt so far, together, by weapon and by monster. Each hunt is also kept in a file beside the save, HUNTS_ and eight characters.",
          ...(settings["online.play"]
            ? [
                net.why
                  ? `Online, it shows this hunter only (${net.why}).`
                  : "Online, it shows everyone on the quest who has it.",
              ]
            : []),
        ],
        lines: [],
        summary: "Hunt statistics: on the reward screen and in the START menus",
      },
    };
  },
};
