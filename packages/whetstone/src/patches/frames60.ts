/**
 * 60 FPS (`camera.frames60`): a frame drawn between each two of the game's,
 * from the matrices of both frames' display lists. Blob code
 * (`blob/frames60.c`) on the frame start's swap and show calls, and at
 * run time on the world matrix writer. See
 * `docs/frame-rate.md`.
 *
 * What the game does (EU; found statically and in savestates' memory):
 *
 * - A vblank handler (0x08859188) counts vblanks (0x08A62C48) and wakes the
 *   main thread at every second one, when the thread has reached its sleep:
 *   30 frames a second, and fewer when a frame takes longer.
 * - The graphics object (`*0x08A62C40`) has two display list buffers of
 *   256 KB (`+0x198`, `+0x40198`) and builds a frame in the one its `+4`
 *   names, as about twenty layers chained by jumps from a table of heads
 *   (`+8`, 0xA0 bytes a buffer).
 * - The frame's start (0x088590B0) waits for the GE to finish the list it
 *   has, shows that list's framebuffer at the next vblank (0x088592A8, from
 *   0x08859138), sleeps until woken, then swaps the buffers (0x08859224):
 *   it queues one of two small lists that clear a framebuffer and point the
 *   GE at it (0x0899CD34, 0x30 bytes each, by the new `+4`; they differ in
 *   their first word, the framebuffer), waits for it, and queues the list built last frame
 *   (0x08859728). So a list is drawn a frame after it's built and seen a
 *   frame after that, and at the swap the last two lists are both whole.
 * - Models are skinned by the GE. A list holds each model's bone matrices
 *   and each prop's world matrix, with the camera already in them (the view
 *   matrix is the identity), before a call of the model's own list in VRAM.
 * - Every world matrix is written by one routine (0x0884CDE4), from the
 *   EBOOT and the overlays alike: the camera's view matrix (`+0xBC0` of the
 *   object at `*0x089CBBE4`) times the matrix it's given, at the list's write
 *   pointer (0x089CC000). The blob has it tag each one while the option is on.
 */
import { decodeObjects } from "../blob/link.js";
import { FRAMES60_OBJECTS } from "../blob/frames60-object.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import { findTitleGlobals } from "./boot.js";
import { findImports, NIDS } from "./code-loader.js";
import { POWER_CLOCK } from "./power-clock.js";
import type { HookCall } from "./game-hooks.js";
import {
  codeSegment,
  findUnique,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  signed16,
  type Segment,
  segmentOffset,
} from "./mips.js";

/** The buffer swap (EU 0x08859224), masked, to its wait for the clear list. */
export const SWAP_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x8c830004, 0x3c02089a, 0x00808021, 0x38660001, 0x00061840,
  0x00661821, 0xac860004, 0x2442cd34, 0x00031900, 0x00002821, 0x00432021, 0x2406ffff, 0x0e243838,
  0x00003821, 0x00402021, 0x0e243830, 0x00002821,
];
/** Its `jal sceGeListEnQueue` and `jal sceGeListSync`. */
const SWAP_QUEUE = 15;
const SWAP_SYNC = 18;
/** Its `lui`/`addiu` of the two clear lists, each this long, whose first command sets the framebuffer. */
const SWAP_CLEARS = [4, 10];
const CLEAR_BYTES = 48;
const GE_FRAME_BUFFER = 0x9c;
/** Its words the mask loses and the blob depends on: the buffer index's read and write. */
const SWAP_EXACT = [3, 9];

/** The show (EU 0x088592A8), masked: the framebuffer of the buffer at `+4`, at the next vblank. */
export const SHOW_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0x8c830004, 0x3c02089d, 0x8c44bbe0, 0x0e204984, 0x0003282b, 0x24060001,
  0x00402021, 0x24050200, 0x0e243844, 0x00c03821, 0x8fbf000c, 0x03e00008, 0x27bd0010,
];
const SHOW_EXACT = [2];

/** The vblank handler (EU 0x08859188), masked: it counts, and wakes the main thread at two. */
export const VBLANK_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0x3c0308a6, 0x8c642c48, 0x3c0308a6, 0x24840001, 0xac642c48, 0x28830002,
];
/** Its `lui`/`lw` of the count. */
const VBLANK_COUNT = [2, 3];

/**
 * The world matrix's writer (EU 0x0884CDE4), masked: the camera's matrix times
 * the one it's given, scaled, as a `WORLD` command and its twelve words.
 */
export const WORLD_SIGNATURE = [
  0x27bdffc0, 0x3c0308a6, 0x8c632c40, 0x27a40000, 0xc4600000, 0xf38380a0, 0xf8800000, 0xf8810010,
  0xf8820020, 0xf8830030, 0xe7a00000, 0xe7a00014, 0xe7a00028, 0xd8840000, 0xd8850010, 0xd8860020,
  0xd8870030, 0xd8a80000, 0xd8a90010, 0xd8aa0020, 0xd8ab0030, 0xf02488a0, 0xf8800000, 0xf8810010,
  0xf8820020, 0xf8830030, 0x3c03089d, 0x8c63bbe4, 0x24630bc0, 0xd8640000, 0xd8650010, 0xd8660020,
  0xd8670030, 0xd8880000, 0xd8890010, 0xd88a0020, 0xd88b0030, 0xf02488a0, 0xf8800000, 0xf8810010,
  0xf8820020, 0xf8830030, 0x3c03089d, 0x8c65c000, 0x3c063a00,
];
/** Its `lui`/`lw` of the camera, whose view matrix is at the `addiu`'s offset. */
const WORLD_CAMERA = [26, 27];
/** Its `lui`/`lw` of where the list is written next. */
const WORLD_LIST = [42, 43];
/** Its words the mask loses and the blob depends on: the stack frame, the view matrix's offset, the command. */
const WORLD_EXACT = [0, 28, 44];

export const GE_LIST_ENQUEUE_NID = 0xab49e76a;
export const GE_LIST_SYNC_NID = 0x03444eb4;
/** The system dialogs that draw over the game's frame, by their `sceUtility*GetStatus`. */
const DIALOG_STATUS_NIDS = {
  rf_frames60_netconf: 0x6332aa39, // sceUtilityNetconfGetStatus: the connect's
  rf_frames60_message: 0x9a1c91d7, // sceUtilityMsgDialogGetStatus
  rf_frames60_keyboard: 0xf3f76017, // sceUtilityOskGetStatus
} as const;

export interface Frames60Sites {
  calls: HookCall[];
  externs: Record<string, number>;
}

/**
 * The swap, the frame start's call of it (the one after its cache flush; the
 * other is the setup's, before the blob loads) and the flush, or why they
 * can't be found. See-through walls' too.
 */
export function findSwapCall(
  eboot: Buffer,
  segment: Segment,
): { swap: number; call: number; flush: number } | string {
  const [swap] = findUnique(eboot, segment, [SWAP_SIGNATURE.map(maskImmediates)], maskImmediates);
  const offsetOf = segmentOffset(segment);
  const at = (vaddr: number) => eboot.readUInt32LE(offsetOf(vaddr));
  if (swap == null || SWAP_EXACT.some((k) => at(swap + k * 4) !== SWAP_SIGNATURE[k])) {
    return "this EBOOT's display list swap doesn't match";
  }
  const flush = findImports(eboot, segment).get(NIDS.sceKernelDcacheWritebackAll);
  if (flush === undefined) return "this EBOOT doesn't import the cache flush";
  const calls = jalsTo(eboot, segment, swap).filter(
    (call) => jumpTarget(at(call - 8), call - 8) === flush && at(call - 8) >>> 26 === 3,
  );
  if (calls.length !== 1) return "this EBOOT's frame start doesn't swap its lists as expected";
  return { swap, call: calls[0]!, flush };
}

/** The frame start's swap and show calls and the blob's externs, or why they can't be found. */
export function findFrames60Sites(
  eboot: Buffer,
  on: boolean,
  segment: Segment | null = codeSegment(eboot),
): Frames60Sites | string {
  if (!segment) return "the EBOOT isn't an ELF";
  // The clear lists' `addiu` moves between discs, which `maskWord` would keep.
  const [swap, show, vblank, world] = findUnique(
    eboot,
    segment,
    [SWAP_SIGNATURE, SHOW_SIGNATURE, VBLANK_SIGNATURE, WORLD_SIGNATURE].map((s) =>
      s.map(maskImmediates),
    ),
    maskImmediates,
  );
  const offsetOf = segmentOffset(segment);
  const at = (vaddr: number) => eboot.readUInt32LE(offsetOf(vaddr));
  if (swap == null || SWAP_EXACT.some((k) => at(swap + k * 4) !== SWAP_SIGNATURE[k])) {
    return "this EBOOT's display list swap doesn't match";
  }
  if (show == null || SHOW_EXACT.some((k) => at(show + k * 4) !== SHOW_SIGNATURE[k])) {
    return "this EBOOT's framebuffer show doesn't match";
  }
  if (vblank == null || at(vblank + 28) !== VBLANK_SIGNATURE[7]) {
    return "this EBOOT's vblank handler doesn't match";
  }
  if (world == null || WORLD_EXACT.some((k) => at(world + k * 4) !== WORLD_SIGNATURE[k])) {
    return "this EBOOT's world matrix writer doesn't match";
  }
  const imports = findImports(eboot, segment);
  const queue = imports.get(GE_LIST_ENQUEUE_NID);
  const sync = imports.get(GE_LIST_SYNC_NID);
  const delay = imports.get(NIDS.sceKernelDelayThread);
  const flush = imports.get(NIDS.sceKernelDcacheWritebackAll);
  const icache = imports.get(NIDS.sceKernelIcacheInvalidateAll);
  if (
    queue === undefined ||
    sync === undefined ||
    delay === undefined ||
    flush === undefined ||
    icache === undefined
  ) {
    return "this EBOOT doesn't import the GE list, delay and cache calls";
  }
  const dialogs: Record<string, number> = {};
  for (const [name, nid] of Object.entries(DIALOG_STATUS_NIDS)) {
    const stub = imports.get(nid);
    if (stub === undefined) return "this EBOOT doesn't import the system dialogs' status calls";
    dialogs[name] = stub;
  }
  const queueCall = swap + SWAP_QUEUE * 4;
  if (
    jumpTarget(at(queueCall), queueCall) !== queue ||
    jumpTarget(at(swap + SWAP_SYNC * 4), swap + SWAP_SYNC * 4) !== sync
  ) {
    return "this EBOOT's display list swap doesn't queue its clear as expected";
  }
  const swapped = findSwapCall(eboot, segment);
  if (typeof swapped === "string") return swapped;
  const shows = jalsTo(eboot, segment, show);
  if (shows.length !== 1) return "this EBOOT's frame start doesn't show its frame as expected";
  const clears =
    (((at(swap + SWAP_CLEARS[0]! * 4) & 0xffff) << 16) +
      signed16(at(swap + SWAP_CLEARS[1]! * 4) & 0xffff)) >>>
    0;
  // Each clear list starts by naming its framebuffer. The blob puts these back from here.
  const framebuffers = [clears, clears + CLEAR_BYTES].map((list) => {
    const offset = offsetOf(list);
    return offset >= 0 && offset + 4 <= eboot.length ? eboot.readUInt32LE(offset) : 0;
  }) as [number, number];
  if (
    framebuffers.some((w) => w >>> 24 !== GE_FRAME_BUFFER) ||
    framebuffers[0] === framebuffers[1]
  ) {
    return "this EBOOT's clear lists don't start with their framebuffers";
  }
  const [lui, lw] = VBLANK_COUNT.map((k) => at(vblank + k * 4)) as [number, number];
  return {
    calls: [
      { call: swapped.call, target: swap },
      { call: shows[0]!, target: show },
    ],
    externs: {
      rf_frames60: on ? 2 : 1,
      rf_frames60_swap: swap,
      rf_frames60_clears: clears,
      rf_frames60_first: framebuffers[0],
      rf_frames60_second: framebuffers[1],
      rf_frames60_show: show,
      rf_frames60_vblanks: luiLwAddress(lui, lw),
      rf_frames60_wait: swap + SWAP_SYNC * 4,
      rf_frames60_sync: sync,
      rf_frames60_world: world,
      rf_frames60_world_second: at(world + 4),
      rf_frames60_camera: luiLwAddress(
        ...(WORLD_CAMERA.map((k) => at(world + k * 4)) as [number, number]),
      ),
      rf_frames60_list: luiLwAddress(
        ...(WORLD_LIST.map((k) => at(world + k * 4)) as [number, number]),
      ),
      sceGeListEnQueue: queue,
      sceKernelDelayThread: delay,
      sceKernelDcacheWritebackAll: flush,
      sceKernelIcacheInvalidateAll: icache,
      ...dialogs,
    },
  };
}

export const frames60Objects = () => decodeObjects(FRAMES60_OBJECTS);

export function frames60Report(inGame: boolean): Report {
  return {
    title: "60 FPS",
    summary: "60 FPS: a frame drawn between each two of the game's",
    notes: [
      "Hunters, monsters and the camera move at 60 frames a second; the game still runs 30 times a second.",
      ...(inGame ? ["Switchable in game from the START menu's Whetstone entry."] : []),
    ],
    lines: [],
  };
}

/** 60 FPS (`camera.frames60`), on the frame start's swap and show calls. */
export const frames60: LoaderFeature = {
  title: "60 FPS",
  on: (settings) => settings["camera.frames60"],
  inGame: true,
  prepare({ game, settings }) {
    const found = findFrames60Sites(game.eboot!, settings["camera.frames60"]);
    if (typeof found === "string") return found;
    // The save file, for the setting before a save has loaded (blob/save-file.h).
    const title = findTitleGlobals(game.eboot!);
    if (typeof title === "string") return title;
    return {
      objects: frames60Objects(),
      externs: { ...found.externs, rf_last_played_select: title.saveDialogs },
      calls: found.calls,
      imports: POWER_CLOCK,
      finish: (applied, inMenu) =>
        applied
          ? frames60Report(inMenu)
          : notApplied("60 FPS", "the code loader isn't on this disc"),
    };
  },
};
