/**
 * Sprint (`hunter.sprint`): out of a fight in a quest, the hunter's run is a
 * sprint (`blob/sprint.c`; docs/hunter.md, "Sprint").
 *
 * What the game does (EU; found per disc by the finders it reuses):
 *
 * - The hunter's run in a quest is group 0's action 1 playing the hunter
 *   bank's (`motion/plcom_tbl.bin`) motion 3, whose ground speed follows the
 *   motion and its rate: at the rate 1.5 times, it covers 1.5 times the
 *   ground, and walls stop it as before. Motion 38 of the same bank is a
 *   sprint the game never plays (32 frames, the arms pumping), which at the
 *   run's rate covers about 1.15 times its ground.
 * - The animator step (EU 0x088D5C7C) sets the rates of every motion but 3,
 *   0x22, 0x23 and 0x731 (and the gathers' clamp) to 2.0 times the hunter's
 *   `+0x69C`, which the action change sets back to 1.0.
 * - The unit manager (EU `*0x09A4F0C4`, units at `+0xC`) holds the hunters by
 *   player slot (`findExtraHunter`'s global).
 */
import { SPRINT_OBJECTS } from "../blob/sprint-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoaderFeature } from "../mods.js";
import { findExtraHunter } from "./extra-hunter.js";
import { findCaptureExterns, findMonsterExterns } from "./monster-hp.js";
import { codeSegment } from "./mips.js";

export const sprintObjects = () => decodeObjects(SPRINT_OBJECTS);

export const sprint: LoaderFeature = {
  title: "Sprint",
  on: (settings) => settings["hunter.sprint"],
  prepare: ({ game }) => {
    const hunters = findExtraHunter(game);
    if (typeof hunters === "string") return hunters;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    const segment = codeSegment(game.eboot);
    if (!segment) return "the EBOOT isn't an ELF";
    return {
      objects: sprintObjects(),
      externs: {
        ...findCaptureExterns(game.eboot, segment, ovl.reader.buf, ovl),
        rf_sprint_units: hunters.externs.rf_extra_units!,
        rf_game_task: monsters.rf_game_task!,
        rf_monsters: monsters.rf_monsters!,
        rf_em_chunks: monsters.rf_em_chunks!,
      },
      report: {
        title: "Sprint",
        notes: [
          "In a quest, running with the weapon away while no large monster in the area is after you is a sprint, about 1.5 times as fast.",
        ],
        lines: [],
        summary: "Sprint: on",
      },
    };
  },
};
