/**
 * The Flute calls monsters (`monsterAi.flute`): playing the plain Flute
 * (item 156) draws every large monster in the hunter's area onto them for
 * ten seconds (`blob/flute.c`). docs/flutes.md has the rules and what the
 * game's flutes do.
 *
 * What the game does (EU; US the same code 0x100 higher, JP/FUC at
 * 0x09A9E970):
 *
 * - A flute's song is two actions, the second (`game_task` 0x09AA3638, the
 *   hunter's action 95 for the plain Flute, 99 for the others) run once, on
 *   the frame it sounds. For the plain Flute it plays the second note and goes
 *   straight to the break roll, with nothing else: `move $a0, $s2;
 *   addiu $a1, $zero, 0x1A5; addiu $a2, $zero, 2; move $a3, $zero;
 *   jal sound; addiu $s1, $zero, 5` (the break odds, 1 in 5), then `b roll`.
 *   That `jal` is hook 8's call here, with the hunter in `$a0`.
 * - The other flutes call their effect (0x09AAADF0) for the hunter's own
 *   player only, and the others' consoles get it from the hunter's action
 *   packet.
 */
import { decodeObjects } from "../blob/link.js";
import { FLUTE_OBJECTS } from "../blob/flute-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import { findMonsterExterns } from "./monster-hp.js";
import { jumpTarget, word } from "./mips.js";

/** The plain Flute's second note, up to the `b` to the break roll; the `jal`'s target any. */
const SECOND_NOTE = [
  0x02402021, // move $a0, $s2: the hunter
  0x240501a5, // addiu $a1, $zero, 0x1A5: the note
  0x24060002, // addiu $a2, $zero, 2
  0x00003821, // move $a3, $zero
  -1, // jal sound
  0x24110005, // addiu $s1, $zero, 5: the break odds
] as const;
const JAL_AT = 4;
const B = 0x1000;

export const fluteObjects = () => decodeObjects(FLUTE_OBJECTS);

/** The `jal` of the plain Flute's second note, and its target, or why it can't be found. */
export function findFluteNote(gameTask: LoadedOverlay): LoaderCall | string {
  const { reader, loadBase } = gameTask.ovl;
  const buf = reader.buf;
  const found: number[] = [];
  const last = buf.length - (SECOND_NOTE.length + 1) * 4;
  for (let at = 0; at <= last; at += 4) {
    if (word(buf, at) !== SECOND_NOTE[0]) continue;
    const matches = SECOND_NOTE.every((w, k) =>
      w === -1 ? word(buf, at + k * 4) >>> 26 === 0x03 : word(buf, at + k * 4) === w,
    );
    if (matches && word(buf, at + SECOND_NOTE.length * 4) >>> 16 === B) found.push(at);
  }
  if (found.length !== 1) return "this game's Flute code doesn't match";
  const call = loadBase + found[0]! + JAL_AT * 4;
  return {
    call,
    target: jumpTarget(word(buf, call - loadBase), call),
    overlay: gameTask,
    site: "rf_flute_site",
  };
}

export const fluteCalls: LoaderFeature = {
  title: "The Flute calls monsters",
  on: (settings) => settings["monsterAi.flute"],
  prepare: ({ game }) => {
    const note = findFluteNote(game.gameTask);
    if (typeof note === "string") return note;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    return {
      objects: fluteObjects(),
      externs: {
        rf_game_task: monsters.rf_game_task!,
        rf_monsters: monsters.rf_monsters!,
        rf_em_chunks: monsters.rf_em_chunks!,
      },
      calls: [note],
      report: {
        title: "The Flute calls monsters",
        notes: [
          "Playing the Flute draws every large monster in the hunter's area: it notices them if it hadn't, and goes for them for 10 seconds, whoever hits it.",
        ],
        lines: [],
        summary: "The Flute calls monsters: on",
      },
    };
  },
};
