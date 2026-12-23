/**
 * Siege monsters march faster (`monsterAi.siegeMarch`): Lao-Shan Lung, Ashen
 * Lao-Shan Lung and Shen Gaoren walk through the Fortress twice as fast while
 * no hunter is in their area. Blob code (`blob/siege-march.c`) on the quest
 * frame. docs/sieges.md has the times.
 *
 * What the game does (EU, watched in headless PPSSPP):
 *
 * - They walk areas 14 (where the hunters start), 30, 28, 11 and 12 in turn, whether
 *   anyone is there or not, at the pace of their walking animation, which
 *   the monster's speed bonus (`+0x769`, a u8 of percent) quickens as it does
 *   any other. On the Town (map 12) Shen Gaoren's data names one area only.
 * - Each frame it steps the animation by its speed, then looks for the
 *   moments of the move (FRAME_AT, EU 0x08864348) in a window as wide as
 *   that, so the blob moves the animation by the difference as it changes
 *   the bonus (`pace`, `blob/siege-march.c`), or moments would be lost.
 * - Area 12 is where the Fortress stands. The quest fails if it falls, or if
 *   the time runs out.
 */
import { SIEGE_MARCH_OBJECTS } from "../blob/siege-march-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import { tailSpeedProblem } from "./aggression.js";
import { findMonsterExterns, findPlateExterns } from "./monster-hp.js";

export function siegeMarchReport(): Report {
  return {
    title: "Siege monsters march faster",
    notes: [
      "Lao-Shan Lung and Shen Gaoren walk through the Fortress twice as fast while no hunter is in their area, but not in its last area.",
    ],
    lines: [],
    summary: "Siege monsters march faster: on",
  };
}

export const siegeMarch: LoaderFeature = {
  title: "Siege monsters march faster",
  on: (settings) => settings["monsterAi.siegeMarch"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    const speed = tailSpeedProblem(ovl.reader.buf);
    if (speed) return speed;
    const party = findPlateExterns(game.eboot!, sites.segment);
    if (party.rf_party_unit === undefined) return "this EBOOT's party code doesn't match";
    return {
      objects: decodeObjects(SIEGE_MARCH_OBJECTS),
      externs: {
        rf_game_task: monsters.rf_game_task!,
        rf_monsters: monsters.rf_monsters!,
        rf_party_players: party.rf_party_players!,
        rf_party_unit: party.rf_party_unit,
      },
      finish: (applied) =>
        applied ? siegeMarchReport() : notApplied(siegeMarch.title, "the code loader didn't go in"),
    };
  },
};
