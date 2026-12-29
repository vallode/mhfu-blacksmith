/**
 * Combine by result (`pouch.combineList`): the item pouch's Combine (START)
 * and the Item Box's open on a list of what can be made right now. The blob
 * code is `blob/combine-list.c`, on both Combines' run and draw calls, known
 * by their targets; this finds them and the game's functions per disc.
 *
 * What the game does (EU addresses; `combine.ts` has the two state machines):
 *
 * - START's Combine is `combine_run(hud, buttons)` (0x0881DB5C) and
 *   `draw(hud)` (0x088172D8), each called from both menus (the village's
 *   0x08835104 and 0x088347AC, a quest's 0x08849258 and 0x0883FC50). States 0
 *   and 1 pick the ingredients. State 2, "Combine?", finds them again by
 *   item each frame, so it can be started with both.
 * - `find(object, item1, item2, 0, at_box, 0)` (0x0885B5B8), `combine()`'s
 *   first call, is the pair's recipe, or 0, also for one that needs the
 *   Alchemy skill or Guide the hunter hasn't got. `rate(object, item1, item2,
 *   at_box)` (0x0885BDAC), its second, is the chance with the Books of Combos
 *   and skills. Neither uses the object.
 * - A recipe's byte 6 is its bit in the save's `+0x446C`, set once it has been
 *   made. Until then the Combo List says "Unknown".
 * - The draw's `amounts(hud, recipe)` (0x08825104) is how many it makes, as text.
 * - The Combo List's order is a table of 172 pairs of items (0x089A5864).
 * - The box's draw shows its help window with `help(menu, 0, message, -1)`
 *   (`lobby_task` 0x09AE6C08).
 * - "SELECT Sort" (0x08819CF8) is at one of a table's places (0x08938560:
 *   x, y, and 1 for a frame 80 by 32 round it): 0 in the box's help window, 1
 *   under the pouch's list.
 */
import { decodeObjects } from "../blob/link.js";
import { COMBINE_LIST_OBJECTS } from "../blob/combine-list-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { prepareCombine } from "./combine.js";
import type { MenuSites } from "./game-hooks.js";
import { findItemName } from "./game-sites.js";
import {
  codeSegment,
  codeWordsOr0,
  findUnique,
  functionStart,
  hiLo,
  jalsTo,
  jumpTarget,
  maskImmediates,
  op,
  segmentWordsOr0,
} from "./mips.js";
import { ITEM_TABLE_SIGNATURE } from "./perks-tools-pouch.js";
import { combineBase } from "./pouch-slots.js";
import { findSoundExterns } from "./send-all.js";

/** `combine()`'s calls of `find` and `rate`, from its start (`COMBINE_SIGNATURE`). */
const FIND_CALL = 0x50;
const RATE_CALL = 0x74;
/** `lw $a1, 0x5a8($s4); jal amounts; move $a0, $s4`, in START's draw. */
const AMOUNTS_WORDS = [0x8e8505a8, null, 0x02802021] as const;
/** The Combo List's last pair: `li $s2, 0xab; seh $v0, $s2; sll $v1, $v0, 2; lui; addiu` its table. */
const PAIRS_WORDS = [0x241200ab, 0x7c121620, 0x00021880] as const;
/** `move $a1, $zero; lhu $a2, 0x5fc($v0); jal help; li $a3, -1`, in the box's draw. */
const HELP_WORDS = [0x00002821, 0x944605fc, null, 0x2407ffff] as const;
/**
 * "SELECT Sort"'s start (EU 0x08819CF8), `hint(hud, place)`: a place's row of 6 bytes, whose table
 * is a `lui; addiu` later, and its frame's call.
 */
const SORT_WORDS = [
  0x27bdfff0, 0x30a300ff, 0xafbf000c, 0x00031040, 0xafb10008, 0x00431021, 0x00028840,
] as const;
const SORT_PLACES = 0x3c;
const SORT_FRAME = 0x74;
/** Each function's words to look through, at most. */
const DRAW_WORDS = 0x400;

export interface CombineList {
  externs: Record<string, number>;
  calls: LoaderCall[];
  /** Why the Item Box's Combine stays the game's; null when it's in. */
  boxWhy: string | null;
}

/** The first place from `from` where `words` are (null a `jal`), or null. */
function findWords(
  at: (pc: number) => number,
  from: number,
  words: readonly (number | null)[],
): number | null {
  for (let pc = from; pc < from + DRAW_WORDS * 4; pc += 4) {
    if (words.every((w, k) => (w == null ? op(at(pc + k * 4)) === 3 : at(pc + k * 4) === w)))
      return pc;
  }
  return null;
}

/** Both Combines' calls and the functions the list needs, or why not. */
export function prepareCombineList(
  game: Pick<GameData, "eboot" | "lobbyTask">,
  menus: readonly MenuSites[],
): CombineList | string {
  const { eboot, lobbyTask } = game;
  const found = prepareCombine(eboot, menus, lobbyTask);
  if (typeof found === "string") return found;
  const segment = codeSegment(eboot)!;
  const at = segmentWordsOr0(eboot, segment);
  const mismatch = "this game's pouch combine doesn't match";
  const { rf_combine: combine, rf_pouch_slot: slot, rf_pouch_room: room } = found.externs;

  const base = combineBase({ buf: eboot, segment }, slot!);
  const draw = base == null ? null : functionStart(eboot, segment, base);
  if (draw == null) return mismatch;
  const amounts = findWords(at, draw, AMOUNTS_WORDS);
  const target = (pc: number) => (op(at(pc)) === 3 ? jumpTarget(at(pc), pc) : 0);
  const find = target(combine! + FIND_CALL);
  const rate = target(combine! + RATE_CALL);
  if (amounts == null || !find || !rate) return mismatch;

  const last = findUnique(eboot, segment, [PAIRS_WORDS], (w) => w >>> 0)[0];
  const [items] = findUnique(eboot, segment, [ITEM_TABLE_SIGNATURE], maskImmediates);
  if (last == null || items == null) return "this game's Combo List or item table doesn't match";
  const name = findItemName(eboot, segment);
  if (name === null) return "this EBOOT's text lookups don't match";
  const sound = findSoundExterns(eboot, segment);
  if (typeof sound === "string") return sound;

  const [sort] = findUnique(eboot, segment, [SORT_WORDS], (w) => w >>> 0);
  if (sort == null || !target(sort + SORT_FRAME)) return "this game's Sort hint doesn't match";

  const calls: LoaderCall[] = [found.run, draw].flatMap((fn) =>
    jalsTo(eboot, segment, fn).map((call) => ({ call, target: fn })),
  );
  let boxWhy = found.box.why;
  const box = { run: 0, draw: 0, help: 0 };
  if (!boxWhy) {
    const [, run, drawn] = found.box.calls;
    const help = findWords(
      codeWordsOr0(lobbyTask.ovl.reader.buf, lobbyTask.ovl.loadBase),
      drawn!.target,
      HELP_WORDS,
    );
    if (help == null) boxWhy = "this game's Item Box combine doesn't match";
    else {
      const jal = help + 8;
      box.run = run!.target;
      box.draw = drawn!.target;
      box.help = jumpTarget(
        codeWordsOr0(lobbyTask.ovl.reader.buf, lobbyTask.ovl.loadBase)(jal),
        jal,
      );
      calls.push(
        { call: run!.call, target: run!.target, overlay: lobbyTask },
        { call: drawn!.call, target: drawn!.target, overlay: lobbyTask },
      );
    }
  }
  return {
    externs: {
      ...sound,
      rf_combine_list_run: found.run,
      rf_combine_list_draw: draw,
      rf_combine_list_box_run: box.run,
      rf_combine_list_box_draw: box.draw,
      rf_combine_list_box_help: box.help,
      rf_combine_list_pairs: hiLo(at(last + 12), at(last + 16)),
      rf_combine_list_find: find,
      rf_combine_list_rate: rate,
      rf_combine_list_amounts: target(amounts + 4),
      rf_combine_list_sort: hiLo(at(sort + SORT_PLACES), at(sort + SORT_PLACES + 4)),
      rf_combine_list_frame: target(sort + SORT_FRAME),
      rf_combine_list_items: hiLo(at(items + 8), at(items + 12)),
      rf_combine_list_slot: slot!,
      rf_combine_list_room: room!,
      rf_box_room: found.box.externs.rf_box_room!,
      rf_item_name: name,
      rf_log_object: found.externs.rf_log_object!,
    },
    calls,
    boxWhy,
  };
}

export const combineListObjects = () => decodeObjects(COMBINE_LIST_OBJECTS);

export const combineList: LoaderFeature = {
  title: "Combine by result",
  on: (settings) => settings["pouch.combineList"],
  prepare: ({ game, menus }) => {
    const found = prepareCombineList(game, menus);
    if (typeof found === "string") return found;
    const { externs, calls, boxWhy } = found;
    return {
      externs,
      objects: combineListObjects(),
      calls,
      report: {
        title: "Combine by result",
        notes: [
          `The item pouch's Combine${boxWhy ? "" : " and the Item Box's"} open${boxWhy ? "s" : ""} on a list of what can be made right now; △ goes to picking the two ingredients, and back.`,
          ...(boxWhy ? [`The Item Box's Combine stays the game's: ${boxWhy}.`] : []),
        ],
        lines: [],
        summary: `Combine by result: Combine lists what can be made${boxWhy ? " (not at the Item Box)" : ""}`,
      },
    };
  },
};
