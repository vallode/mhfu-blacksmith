/**
 * The hunter's rebuild in an online Gathering Hall, with online play: a change
 * to the local hunter's look there no longer breaks another hunter's model.
 * The blob code is `blob/hall-rebuild.c`, on two calls of hook 8; this finds
 * them per disc, and the game's allocator a full hall's spare group takes
 * its buffers from.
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
 * - The town sets the pool up, `setPool(res, size, vram)` (EU 0x08866AA4,
 *   `findPool`): its first part is `alloc(heap, 2, size)` (EU 0x08898694) on
 *   the load arena (`*0x09A0B540`), which keeps a record of each block, its
 *   tag, address and size, at `+0x83C030` (12 bytes, 0x200 of them), and
 *   frees and finds blocks by their tag (`FREE_BY_TAG`, `FIND_BY_TAG`). The
 *   pool is set up once and kept, in quests too. The arena is where the
 *   town's model files are loaded too, and a load goes on with a block of 0
 *   when there's no room: a model's bones built from that are a crash
 *   entering the Gathering Hall (FUC PC 0x09AD6918, a read of 0xCE4).
 *
 * The signature is that swap and free, from which come the two globals.
 */
import { HALL_REBUILD_OBJECTS } from "../blob/hall-rebuild-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findPool } from "./extra-hunter.js";
import { findTownReload } from "./helmet.js";
import { QUEUE_CASES } from "./quick-equip.js";
import {
  codeSegment,
  codeWordsOr0,
  findUnique,
  functionStart,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  maskCall,
  masked,
  maskImmediates,
  segmentWordsOr0,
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

/** `lui $v0, hi; lw $a0, lo($v0); jal alloc; li $a1, 2`: setPool's allocation of the pool. */
const POOL_ALLOC = [0x3c020000, 0x8c440000, 0x0c000000, 0x24050002] as const;
/** How far into setPool its allocation is. */
const SET_POOL_WORDS = 16;
/**
 * The heap's free(heap, tag) and find(heap, tag), which come after the
 * allocator (`ALLOC_TO_FREE`, `ALLOC_TO_FIND` bytes on): both walk the
 * records of its blocks (tag, address, size at `+0x83C030`, 0x200 of them)
 * for the tag, and free calls the heap's free (a `jal`, masked) on each
 * block with it.
 */
const FREE_BY_TAG = [
  0x27bdffe0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x00809821, 0x00a09021,
  0x00008821, 0x02608021, 0x3c030084, 0x02031821, 0x8c63c030, 0x5472000b, 0x26310001, 0x3c020084,
  0x02021021, 0x8c45c034, 0x0c000000, 0x02602021, 0x3c030084, 0x2404ffff, 0x02031821, 0xac64c030,
  0x26310001, 0x2a230200, 0x1460ffef, 0x2610000c, 0x8fbf001c, 0x8fb30018, 0x8fb20014, 0x8fb10010,
  0x8fb0000c, 0x03e00008, 0x27bd0020,
] as const;
const FIND_BY_TAG = [
  0x00003021, 0x00801821, 0x3c020084, 0x00621021, 0x8c42c030, 0x54450009, 0x24c60001, 0x00061040,
  0x00461021, 0x00021080, 0x00441821, 0x3c020084, 0x00621021, 0x10000005, 0x8c42c034, 0x28c20200,
  0x1440fff1, 0x2463000c, 0x00001021, 0x03e00008,
] as const;
const ALLOC_TO_FREE = 0xb4;
const ALLOC_TO_FIND = 0x204;
/** setPool's call in the pool setup (`POOL` in extra-hunter.ts), in words from the `lui`. */
const SET_POOL_CALL = 3;

export interface PoolAlloc {
  rf_rebuild_alloc: number;
  rf_rebuild_free: number;
  rf_rebuild_find: number;
  rf_rebuild_heap: number;
}

/** The allocator and heap the town's pool comes from, with the heap's free and find by tag, or why not. */
export function findPoolAlloc(eboot: Buffer, lobbyTask: LoadedOverlay): PoolAlloc | string {
  const why = "this game's resource pool allocation doesn't match";
  const segment = codeSegment(eboot);
  if (!segment) return why;
  const pool = findPool(lobbyTask);
  if (typeof pool === "string") return pool;
  const { reader, loadBase } = lobbyTask.ovl;
  const call = pool.lui + SET_POOL_CALL * 4;
  const setPool = jumpTarget(reader.buf.readUInt32LE(call), loadBase + call);
  const at = segmentWordsOr0(eboot, segment);
  for (let k = 0; k < SET_POOL_WORDS; k++) {
    const pc = setPool + k * 4;
    const words = POOL_ALLOC.map((_, j) => at(pc + j * 4));
    if (!words.every((w, j) => maskImmediates(w) === maskImmediates(POOL_ALLOC[j]!))) continue;
    if (words[3] !== POOL_ALLOC[3]) continue;
    const alloc = jumpTarget(words[2]!, pc + 8);
    const matches = (start: number, code: readonly number[]) =>
      code.every((w, i) => maskCall(at(start + i * 4)) === w);
    if (!matches(alloc + ALLOC_TO_FREE, FREE_BY_TAG)) continue;
    if (!matches(alloc + ALLOC_TO_FIND, FIND_BY_TAG)) continue;
    return {
      rf_rebuild_alloc: alloc,
      rf_rebuild_free: alloc + ALLOC_TO_FREE,
      rf_rebuild_find: alloc + ALLOC_TO_FIND,
      rf_rebuild_heap: luiLwAddress(words[0]!, words[1]!),
    };
  }
  return why;
}

/**
 * The heap's allocator, `alloc(heap, tag, size)` (EU 0x08898694): it finds a
 * free record, then calls the heap's own `raw(heap, size, 16)` (EU
 * 0x08859B44, from 0x088986F0). Nothing else allocates from this heap, so that
 * call sees every allocation of the load arena's.
 */
const ALLOC_RAW = 0x5c;
/** `move $a0, $s3; move $a1, $s1; jal raw; li $a2, 16`, up to the `jal`'s delay slot. */
const RAW_CALL = [0x02602021, 0x02202821, 0x0c000000, 0x24060010] as const;
/** `raw`'s first words: 0 bytes is none; else the size with its header's 32 bytes. */
const RAW_WORDS = [0x54a00003, 0x24c20020, 0x1000003a, 0x00001021] as const;

/** The load arena and the call every allocation of it goes through (`blob/ghost-gear.c`), or why not. */
export function findHeapAlloc(
  eboot: Buffer,
  lobbyTask: LoadedOverlay,
): { externs: { rf_ghost_heap: number; rf_ghost_heap_alloc: number }; call: LoaderCall } | string {
  const why = "the load arena's allocator doesn't match";
  const pool = findPoolAlloc(eboot, lobbyTask);
  if (typeof pool === "string") return pool;
  const at = segmentWordsOr0(eboot, codeSegment(eboot)!);
  const call = pool.rf_rebuild_alloc + ALLOC_RAW;
  if (!RAW_CALL.every((w, k) => maskCall(at(call - 8 + k * 4)) === w)) return why;
  const raw = jumpTarget(at(call), call);
  if (!RAW_WORDS.every((w, k) => at(raw + k * 4) === w)) return why;
  return {
    externs: { rf_ghost_heap: pool.rf_rebuild_heap, rf_ghost_heap_alloc: raw },
    call: { call, target: raw },
  };
}

export const hallRebuildObjects = () => decodeObjects(HALL_REBUILD_OBJECTS);

/** The group given buffers in a full hall: no unit of the hall's has it. */
export const SPARE_GROUP = 4;

const report: Report = {
  title: "Hall rebuild",
  notes: [
    "Online, a change to the hunter's look in the Gathering Hall leaves the other hunters' models as they were.",
    `The rebuild loads into an empty hunter's group of slots; in a full hall, group ${SPARE_GROUP}, given buffers from the game's memory for the change and freed after.`,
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
    const alloc = findPoolAlloc(game.eboot, game.lobbyTask);
    if (typeof alloc === "string") return alloc;
    return {
      ...found,
      externs: { ...found.externs, ...alloc },
      objects: hallRebuildObjects(),
      report,
    };
  },
};
