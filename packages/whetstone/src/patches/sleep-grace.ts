/**
 * Sleep holds through a few hits (`monsterAi.sleepGrace`): a monster put to
 * sleep isn't woken by the hits that were already coming. Blob code
 * (`blob/sleep-grace.c`), on the quest frame and hit (hook 7) hooks.
 *
 * What the game does (EU `game_task` and `game_sub`, read statically):
 *
 * - The sleep status (EU 0x09ACC3A0) sets the monster's ailment (`+0x521`) and
 *   state (`+0x3CF`) to 2 and the s8 at `+0x4C0` to 30, which its update (EU
 *   0x09AC6158) counts down, one a frame. A monster that goes to rest by
 *   itself gets only the state, from its AI's script (EU 0x09ABD208).
 * - The hit function (EU 0x09C44958) triples the raw damage on a monster in
 *   state 2, but not while `+0x4C0` is above 0.
 * - The monster's answer to a frame's hits (EU 0x09AC7908), while `+0x4C0` is
 *   above 0, takes the damage off its health but never below 1, throws the
 *   status buildup away (EU 0x09AC849C) and gives no reaction (EU
 *   0x09AC7D98). Otherwise any hit (`+0x285`) in state 2 is reaction 0xA,
 *   which wakes it (EU 0x09AC81A4). Traps (EU 0x09AC7FA4) come after the
 *   count's test, so they don't catch it either: a shock trap's reaction 9
 *   catches one in no trap (`+0x5F0` and `+0x5F2` 0) whose species it holds
 *   (`emChunk +0x14C` not -1), a pitfall's 8 and 0xC one with `+0x5F0` 0.
 *
 * So the count is a grace of one second; the blob holds it up for longer.
 */
import { SLEEP_GRACE_OBJECTS } from "../blob/sleep-grace-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoaderFeature } from "../mods.js";
import { findHitSite } from "./game-hooks.js";
import { findMonsterExterns } from "./monster-hp.js";

export const sleepGrace: LoaderFeature = {
  title: "Sleep holds through a few hits",
  on: (settings) => settings["monsterAi.sleepGrace"],
  prepare: ({ game }) => {
    const sub = game.gameSub.ovl;
    const hit = findHitSite(sub.reader.buf, sub.loadBase);
    if (typeof hit === "string") return hit;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    return {
      objects: decodeObjects(SLEEP_GRACE_OBJECTS),
      externs: {
        rf_game_task: monsters.rf_game_task!,
        rf_monsters: monsters.rf_monsters!,
        rf_em_chunks: monsters.rf_em_chunks!,
      },
      hit,
      report: {
        title: "Sleep holds through a few hits",
        notes: [
          "A monster put to sleep sleeps through hits worth a tenth of its health, at their normal damage. Four seconds without a hit, or that much damage, and the next hit wakes it for triple damage.",
        ],
        lines: [],
        summary: "Sleep holds through a few hits: on",
      },
    };
  },
};
