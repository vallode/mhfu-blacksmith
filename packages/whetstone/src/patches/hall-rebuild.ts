/**
 * The hunter's rebuild in an online Gathering Hall, with online play: a change
 * to the local hunter's look there no longer breaks another hunter's model.
 * The blob code is `blob/hall-rebuild.c`, on two calls of hook 8; this finds
 * them per disc, and grows the town's resource pool by a group of slots.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - The town's rebuild queue (`*0x09B23690`, `findTownReload`) runs its first
 *   request each frame: `frame(queue)` (EU 0x09A7C8C8), called from the
 *   town's frame (EU 0x09A78604, `lui $v0, hi; jal frame; lw $a0, lo($v0)`).
 *   The Gathering Hall's frame calls it too (EU 0x09A6C198). Its cases
 *   (`QUEUE_CASES`) are 1 a hunter's spawn, 2 their leaving, 3 the
 *   local hunter's rebuild, 4 and 5 Change Equipment's preloads of a piece.
 * - The hunters' files are in the resource manager's slots (`*0x08A62C5C`),
 *   eight a group, a group a unit: the spawn of unit n loads group n. The
 *   rebuild and the preloads load into group 1, and the rebuild then swaps
 *   groups 0 and 1 (`swap(res, 0, 1, 1)`, EU 0x09A7E064) and frees group 1
 *   (`free(units, 1)`), which is the second hunter's in an online hall.
 *
 * The signature is that swap and free, from which come the two globals.
 */
import { HALL_REBUILD_OBJECTS } from "../blob/hall-rebuild-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { addPlayers, findPool } from "./extra-hunter.js";
import { findTownReload } from "./helmet.js";
import { QUEUE_CASES } from "./quick-equip.js";
import {
  codeWordsOr0,
  findUnique,
  functionStart,
  jalsTo,
  luiLwAddress,
  masked,
  maskImmediates,
} from "./mips.js";

/**
 * The rebuild's swap and free: `lui $v0, hi; lw $a0, lo($v0); li $a2, 1; move
 * $a1, $zero; jal swap; move $a3, $a2`, two calls of `(res, hunter, 0)`, then
 * `lui $v0, hi; lw $a0, lo($v0); jal free; li $a1, 1`.
 */
export const SWAP_AND_FREE = [
  0x3c020000, 0x8c440000, 0x24060001, 0x00002821, 0x0c000000, 0x00c03821, 0x3c020000, 0x8c440000,
  0x02802821, 0x0c000000, 0x00003021, 0x3c020000, 0x8c440000, 0x02802821, 0x0c000000, 0x00003021,
  0x3c020000, 0x8c440000, 0x0c000000, 0x24050001,
] as const;
/** The words whose immediates must match too: the groups. */
const EXACT = [2, 19];
/** Where the resource manager's global is loaded (`lui` here, `lw` after), and the unit manager's. */
const RES_AT = [0, 6, 11];
const UNITS_AT = 16;
/** How far before its cases the queue's frame starts. */
const FRAME_BYTES = 0x100;

export interface HallRebuild {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** The queue frame and its calls, and the two globals, or why not. */
export function prepareHallRebuild(lobbyTask: LoadedOverlay): HallRebuild | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const segment = { offset: 0, vaddr: base, size: code.length };
  const at = codeWordsOr0(code, base);
  const why = "this game's hunter rebuild in town doesn't match";

  const [swap, cases] = findUnique(
    code,
    segment,
    [masked(SWAP_AND_FREE), masked(QUEUE_CASES)],
    maskImmediates,
  );
  if (swap == null || cases == null) return why;
  if (!EXACT.every((k) => at(swap + k * 4) === SWAP_AND_FREE[k])) return why;
  const global = (k: number) => luiLwAddress(at(swap + k * 4), at(swap + k * 4 + 4));
  const res = global(RES_AT[0]!);
  if (!RES_AT.every((k) => global(k) === res)) return why;

  const town = findTownReload(lobbyTask);
  if (typeof town === "string") return town;
  // The frame: the function holding the cases, at most FRAME_BYTES before them.
  const frame = functionStart(code, segment, cases, FRAME_BYTES);
  if (frame === null) return why;
  // Its calls, `lui $v0, hi; jal frame; lw $a0, lo($v0)` with the queue: the town's frame's and
  // the Gathering Hall's.
  const calls = jalsTo(code, segment, frame).filter((pc) => {
    const lui = at(pc - 4);
    const lw = at(pc + 4);
    return lui >>> 16 === 0x3c02 && lw >>> 16 === 0x8c44 && luiLwAddress(lui, lw) === town.queue;
  });
  if (!calls.length) return why;
  return {
    externs: { rf_rebuild_frame: frame, rf_rebuild_res: res, rf_rebuild_units: global(UNITS_AT) },
    calls: calls.map((call) => ({ call, target: frame, overlay: lobbyTask })),
  };
}

export const hallRebuildObjects = () => decodeObjects(HALL_REBUILD_OBJECTS);

/** The group the lobby's pool is grown by: no unit of the hall's has it. */
export const SPARE_GROUP = 4;

const report: Report = {
  title: "Hall rebuild",
  notes: [
    "Online, a change to the hunter's look in the Gathering Hall leaves the other hunters' models as they were.",
    `The town's resource pool has a group of slots more (group ${SPARE_GROUP}, 0x29000 bytes) for the rebuild to load into.`,
  ],
  lines: [],
  summary: "Hall rebuild: the hunter's look changes safely in an online hall",
};

export const hallRebuild: LoaderFeature = {
  title: "Hall rebuild",
  on: (settings) => settings["online.play"],
  prepare: ({ game }) => {
    const found = prepareHallRebuild(game.lobbyTask);
    if (typeof found === "string") return found;
    const pool = findPool(game.lobbyTask);
    if (typeof pool === "string") return pool;
    return {
      ...found,
      objects: hallRebuildObjects(),
      report,
      // The spare group's buffers: the first player's eight template entries, the pool grown by them.
      patch: (edits) => addPlayers(edits.overlay(game.lobbyTask), pool, [SPARE_GROUP]),
    };
  },
};
