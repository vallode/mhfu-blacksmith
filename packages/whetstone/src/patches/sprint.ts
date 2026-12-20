/**
 * Sprint (`hunter.sprint`): in a quest, the dash of a hunter no large
 * monster has spotted is a sprint, the dash's own motion played faster
 * (`blob/sprint.c`; docs/hunter.md, "Sprint").
 *
 * What the game does (EU; `findRun` finds the dash per disc):
 *
 * - The stick alone runs (group 0's action 1, the hunter bank's
 *   `motion/plcom_tbl.bin` motion 3 at the rate 2.0). R held is the dash
 *   (`game_task`'s action 31, EU 0x09A9E188): the same motion at the rate
 *   2.5, which it stores every frame (`+0x94`, `+0xD4`), plus a constant
 *   step of 5.0 a frame along the hunter's facing. It costs stamina, about
 *   16 a second.
 * - A quest run covers ground with the motion's rate, so the legs keep pace
 *   with it; the step is the dash's slide on top. Headless on EU, the first
 *   area of a quest, once up to speed: the run 15.3 a frame, the dash 23.7,
 *   and the dash at the rate 3.0 27.0, 3.25 29.2 and 3.5 31.6.
 * - Every frame after its first, the dash stores its rates and then calls a
 *   routine (EU 0x09A6A380) with the hunter in `$a0` and -1 in `$a1`, at
 *   `+0xE8`: before the animator, which reads the rates. That call is hook
 *   8's here, where the blob raises the rate of a hunter no large monster
 *   is engaged with.
 */
import { SPRINT_OBJECTS } from "../blob/sprint-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import { findCaptureExterns, findMonsterExterns } from "./monster-hp.js";
import { codeSegment, jumpTarget } from "./mips.js";
import { findRun } from "./perks-motion.js";

export const sprintObjects = () => decodeObjects(SPRINT_OBJECTS);

/** The dash's call after it stores its rates, from the dash's start. */
export const SPRINT_CALL = 0xe8;
/**
 * The words around it, from the dash's start: `sw $v0, 0x94($s1)`,
 * `sw $v0, 0xD4($s1)`, `move $a0, $s1`, then (the call between) the delay
 * slot's `li $a1, -1`.
 */
export const SPRINT_CALL_WORDS: readonly (readonly [number, number])[] = [
  [0xdc, 0xae220094],
  [0xe0, 0xae2200d4],
  [0xe4, 0x02202021],
  [0xec, 0x2405ffff],
];
const JAL = 0x03;

/** The dash's call after its rates, as hook 8's, or why it can't be found. */
export function findSprintCall(gameTask: LoadedOverlay): LoaderCall | string {
  const run = findRun(gameTask);
  if (run === 0) return "this game's dash code doesn't match";
  const { reader, loadBase } = gameTask.ovl;
  const word = (at: number) => reader.buf.readUInt32LE(run - loadBase + at);
  const jal = word(SPRINT_CALL);
  if (jal >>> 26 !== JAL || SPRINT_CALL_WORDS.some(([at, w]) => word(at) !== w)) {
    return "this game's dash code doesn't match";
  }
  const call = run + SPRINT_CALL;
  return { call, target: jumpTarget(jal, call), overlay: gameTask, site: "rf_sprint_site" };
}

export const sprint: LoaderFeature = {
  title: "Sprint",
  on: (settings) => settings["hunter.sprint"],
  prepare: ({ game }) => {
    const call = findSprintCall(game.gameTask);
    if (typeof call === "string") return call;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    const segment = codeSegment(game.eboot);
    if (!segment) return "the EBOOT isn't an ELF";
    return {
      objects: sprintObjects(),
      externs: {
        ...findCaptureExterns(game.eboot, segment, ovl.reader.buf, ovl),
        rf_game_task: monsters.rf_game_task!,
        rf_monsters: monsters.rf_monsters!,
        rf_em_chunks: monsters.rf_em_chunks!,
      },
      calls: [call],
      report: {
        title: "Sprint",
        notes: [
          "In a quest, holding R with the weapon away while no large monster has spotted you is a sprint: the dash, 1.3 times as fast, with the legs keeping pace.",
        ],
        lines: [],
        summary: "Sprint: on",
      },
    };
  },
};
