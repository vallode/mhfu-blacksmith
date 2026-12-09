/**
 * Dung Bombs drive monsters off (`monsterAi.dung`): a large monster in a Dung
 * Bomb's cloud leaves the area, mid-fight or not. Blob code (`blob/dung.c`) on
 * the call in each monster's update that Khezu's scent takes, found the same
 * way (`findScentSites`; `scent.ts` describes the senses and the clouds).
 *
 * What the game does (EU `game_task`):
 *
 * - Only the Rathians, Rathaloses, Kut-Kus and Gypceroses test for a Dung
 *   Bomb's cloud (an emID chain before 0x09AC648C), and act on it only while
 *   unaware (`+0x4B9`): they run the script at their AI root's `+0x38`, a
 *   flight to another area. Yian Garuga and the elder dragons' roots have one
 *   too, the rest none. A monster that has noticed a hunter never leaves for
 *   dung.
 * - An aware monster leaves an area when its time there (`+0x550`) is out,
 *   or, for many, when it has nobody to go for. State 2 of its root's first
 *   table is where its AI decides. So the blob forgets the hunters, zeroes
 *   the time and sends the AI to state 2, and every large monster that can
 *   leave sets off (checked by running the EU disc's AI code for every
 *   species and map its quests have).
 */
import { decodeObjects } from "../blob/link.js";
import { DUNG_OBJECTS } from "../blob/dung-object.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import { findScentSites } from "./scent.js";

export const dungObjects = () => decodeObjects(DUNG_OBJECTS);

export function dungReport(): Report {
  return {
    title: "Dung Bombs drive monsters off",
    summary: "Dung Bombs drive large monsters out of the area",
    notes: [
      "A large monster caught in a Dung Bomb's cloud loses track of you and leaves the area, even mid-fight. Hitting it gets its attention again.",
      "It does nothing in arenas, or to Fatalis, Lao-Shan Lung, Shen Gaoren, Yama Tsukami, Akantor and Ukanlos.",
    ],
    lines: [],
  };
}

/** Dung Bombs drive monsters off (`monsterAi.dung`), on the call Khezu's scent takes. */
export const dungBombs: LoaderFeature = {
  title: "Dung Bombs drive monsters off",
  on: (settings) => settings["monsterAi.dung"],
  prepare({ game, sites }) {
    const found = typeof sites === "string" ? sites : findScentSites(game.gameTask);
    if (typeof found === "string") return found;
    return {
      objects: dungObjects(),
      externs: found.externs,
      calls: found.calls,
      finish: (applied) =>
        applied ? dungReport() : notApplied(dungBombs.title, "the code loader didn't go in"),
    };
  },
};
