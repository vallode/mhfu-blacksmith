/**
 * Save anywhere (`village.saveAnywhere`): Save game on the village START
 * menu's third page (`menu-pages.ts`), which runs the game's own save dialog
 * wherever the hunter stands. The blob code is `blob/save-anywhere.c`; this
 * finds the dialog per disc.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; the finder of
 * `stay-in-bed.ts` has the rest):
 *
 * - The House's bed ends its action in `poll(hunter)` (EU 0x09AB13C0), the
 *   save and Exit game dialogs, called every frame. It keeps its step at
 *   `hunter+0x1114`, the last tick it ran at `+0x1118` and a byte at
 *   `+0x111C`; `begin(hunter)` (EU 0x09AB13A8, the word before) zeroes the
 *   step, sets the byte and the tick to -1. Step 3 does nothing while the byte
 *   is set, and the bed's action zeroes it before every poll.
 * - Step 0 opens the game's save window (the message 0x19 dialog, EU global
 *   0x09A44C60), step 1 waits for it to be done (it saves without a question,
 *   mode bit 0x10: the bed has asked already), then step 3 asks Exit game. The poll reads nothing else of the
 *   hunter in steps 0 to 3. Yes to Exit game with nothing saved goes to step
 *   4, which asks again and can reopen the save prompt. It gives 1 to get up
 *   and 2 for Exit game, which the bed's action answers with `exit(town)` (EU 0x09A7B870, the town
 *   object from the global at 0x09B22D70).
 */
import { decodeObjects } from "../blob/link.js";
import { SAVE_ANYWHERE_OBJECTS } from "../blob/save-anywhere-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { hiLo, jumpTarget, op } from "./mips.js";
import { prepareStayInBed } from "./stay-in-bed.js";

export const saveAnywhereObjects = () => decodeObjects(SAVE_ANYWHERE_OBJECTS);

/**
 * What the bed's action does with the dialogs' 2 (Exit game): after its poll
 * call, `bne v0, v1, end; nop; lui v0, hi; jal exit; lw a0, lo(v0)`, the
 * town object's global in `$a0`.
 */
export function findExit(
  lobbyTask: LoadedOverlay,
  poll: number,
): { exit: number; town: number } | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const at = (vaddr: number) =>
    vaddr >= base && vaddr + 4 <= base + code.length ? code.readUInt32LE(vaddr - base) : 0;
  for (let pc = base; pc + 0x38 <= base + code.length; pc += 4) {
    if (op(at(pc)) !== 3 || jumpTarget(at(pc), pc) !== poll) continue;
    const exit = pc + 0x30;
    if (
      op(at(pc + 0x24)) === 5 &&
      at(pc + 0x2c) >>> 16 === 0x3c02 &&
      op(at(exit)) === 3 &&
      at(pc + 0x34) >>> 16 === 0x8c44 &&
      jumpTarget(at(exit), exit) >= base
    ) {
      return { exit: jumpTarget(at(exit), exit), town: hiLo(at(pc + 0x2c), at(pc + 0x34)) };
    }
  }
  return "this game's bed doesn't match";
}

/**
 * The menus' newly pressed buttons (EU 0x08A62C6C), from where the dialogs'
 * poll reads them for its question: `lui rt, hi; lw a0, lo(rt); andi v0, a0,
 * 0x80` (the left arrow). The game's message windows read the same word.
 */
export function findPressed(lobbyTask: LoadedOverlay, poll: number): number | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  for (
    let at = poll - base;
    at >= 0 && at < poll - base + 0x600 && at + 12 <= code.length;
    at += 4
  ) {
    const lui = code.readUInt32LE(at);
    const lw = code.readUInt32LE(at + 4);
    const rt = (lui >>> 16) & 0x1f;
    if (
      lui >>> 21 === 0x1e0 &&
      lw >>> 16 === ((0x23 << 10) | (rt << 5) | 4) &&
      code.readUInt32LE(at + 8) === 0x30820080
    ) {
      return hiLo(lui, lw);
    }
  }
  return "this game's save dialogs don't match";
}

export const saveAnywhere: LoaderFeature = {
  title: "Save anywhere",
  on: (settings) => settings["village.saveAnywhere"],
  prepare: ({ game }) => {
    const found = prepareStayInBed(game.lobbyTask);
    if (typeof found === "string") return found;
    const poll = found.externs.rf_bed_poll!;
    const exit = findExit(game.lobbyTask, poll);
    if (typeof exit === "string") return exit;
    const pressed = findPressed(game.lobbyTask, poll);
    if (typeof pressed === "string") return pressed;
    return {
      externs: {
        rf_save_poll: poll,
        rf_save_exit: exit.exit,
        rf_save_town: exit.town,
        rf_save_pressed: pressed,
      },
      objects: saveAnywhereObjects(),
      report: {
        title: "Save anywhere",
        notes: [
          "In the village, START, then Save game (the third page) saves your game wherever you stand, with the game's own save window and, after it, its Exit game question.",
        ],
        lines: [],
        summary: "Save anywhere: START, Save game, in the village",
      },
    };
  },
};
