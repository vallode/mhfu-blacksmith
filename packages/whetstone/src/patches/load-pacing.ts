/**
 * Load pacing (`boot.loadPacing`): the game's loads step on in the frame
 * the loader finishes a file, not in the next one. Blob code
 * (`blob/load-pacing.c`) on the main loop's call of the load step. See
 * `docs/loading.md`.
 *
 * What the game does (EU; JP and FUC in brackets, US as EU; found statically
 * and traced in PPSSPP):
 *
 * - The loader is the NOW LOADING display's object (`*0x089CC434`, US `*0x089CC554`
 *   [`*0x089C7504`]), with a thread that reads DATA.BIN 128 KB at a time and
 *   a worker that decrypts each piece. Its vtable's `+0x34` queues a file,
 *   `+0x38` says whether it's still busy with any, and `+0x40` (with 2)
 *   whether it's busy with the kind that stages 1 and 6 wait for. The thread
 *   runs only while the main thread blocks, which it does once a frame, in
 *   the wait for the next frame.
 * - Loads that place one file by another (a stage's files, several at a
 *   time) go through a state machine on an object of the main loop's: its
 *   stage at `+0x8B94` (0 when nothing loads, 1 to 6) and the stage's step
 *   at `+0x8B98`. Each step queues a file or two, or copies them from the
 *   resident cache, or reads what the last step's files hold and places the
 *   next ones; the last sets the stage to 0 (0x08881824 [0x08881528]).
 * - The main loop calls 0x08880708 [0x0888040C] once a frame, after the
 *   scene's draw, and it calls the dispatch 0x08881840 [0x08881544] (from
 *   `+0x20`). The dispatch runs one step: stage 1's or 6's when `+0x40`
 *   says idle, else stage 2's to 5's when `+0x38` does. So every step costs
 *   a frame, however quick its file was: a file queued in one frame is read
 *   in that frame's wait, and the step that reads it runs in the next.
 * - The tasks that start these loads (the quest's, the areas') wait for the
 *   stage to be 0 (0x08881970 [0x08881674]) before they go on.
 *
 * The blob takes the call at `+0x20` (hook 8): after the game's step it
 * steps again while that changes the stage or its step, and while the loader
 * is busy it lets it run (`sceKernelDelayThread`) until it's done, for up to
 * 16 ms from the frame's start (the pad hook's time). In a quest's loading
 * screen the main thread has most of each 33 ms frame free.
 */
import { decodeObjects } from "../blob/link.js";
import { LOAD_PACING_OBJECTS } from "../blob/load-pacing-object.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import { findImports, NIDS, SYSTEM_TIME_LOW_NID } from "./code-loader.js";
import type { HookCall } from "./game-hooks.js";
import {
  codeSegment,
  findUnique,
  jumpTarget,
  luiLwAddress,
  maskWord,
  type Segment,
  segmentOffset,
} from "./mips.js";

/**
 * The stage's end (EU 0x08881824), then the dispatch right after it, masked:
 * the loader's status (`+0x40`, with 2), stages 6 and 1, the loader's busy
 * (`+0x38`) and stages 5 down to 2.
 */
export const DISPATCH_SIGNATURE = [
  0x3c030001, 0x00831821, 0xac608b94, 0x3c030001, 0x00831821, 0x03e00008, 0xac608b98, 0x27bdfff0,
  0xafbf000c, 0xafb00008, 0x00808021, 0x3c02089d, 0x8c44c434, 0x8c990000, 0x8f390040, 0x0320f809,
  0x24050002, 0x304200ff, 0x14400012, 0x00000000, 0x3c020001, 0x02021021, 0x8c438b94, 0x24020006,
  0x5062000a, 0x02002021, 0x24020001, 0x50620003, 0x02002021, 0x10000007, 0x00000000, 0x0c22097f,
  0x00000000, 0x10000003, 0x00000000, 0x0c2209d4, 0x00000000, 0x3c02089d, 0x8c44c434, 0x8c990000,
  0x8f390038, 0x0320f809, 0x00000000, 0x304300ff, 0x54600023, 0x8fbf000c, 0x3c030001, 0x02031821,
  0x8c648b94, 0x1080001d, 0x00000000, 0x24030005, 0x50830018, 0x02002021, 0x24030004,
];
/** Where the dispatch starts in it. */
const DISPATCH = 7;
/**
 * Its words that `maskWord` would lose and the blob depends on: the stage
 * and step offsets the end clears, the vtable's `+0x40` and `+0x38`, and the
 * dispatch's reads of the stage.
 */
const EXACT = [2, 6, 14, 22, 40, 48];
/** Its `lui`/`lw` of the loader's global. */
const LOADER = [11, 12];

/** The frame's call (EU 0x08880708), masked: `jal dispatch` at `+0x20`. */
export const STEP_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0x3c030056, 0xafb00008, 0x00831821, 0x90632420, 0x1060000b, 0x00808021,
  0x0c220610, 0x00000000,
];
const STEP_CALL = 8;

export interface LoadPacingSites {
  call: HookCall;
  externs: Record<string, number>;
}

/** The main loop's call of the load step and the blob's externs, or why they can't be found. */
export function findLoadPacingSites(
  eboot: Buffer,
  segment: Segment | null = codeSegment(eboot),
): LoadPacingSites | string {
  if (!segment) return "the EBOOT isn't an ELF";
  const [end, step] = findUnique(eboot, segment, [
    DISPATCH_SIGNATURE.map(maskWord),
    STEP_SIGNATURE.map(maskWord),
  ]);
  const offsetOf = segmentOffset(segment);
  const at = (vaddr: number) => eboot.readUInt32LE(offsetOf(vaddr));
  if (end == null || EXACT.some((k) => at(end + k * 4) !== DISPATCH_SIGNATURE[k])) {
    return "this EBOOT's load step doesn't match";
  }
  const dispatch = end + DISPATCH * 4;
  const call = step == null ? null : step + STEP_CALL * 4;
  if (call == null || jumpTarget(at(call), call) !== dispatch) {
    return "this EBOOT's main loop doesn't call the load step as expected";
  }
  const imports = findImports(eboot, segment);
  const delay = imports.get(NIDS.sceKernelDelayThread);
  const time = imports.get(SYSTEM_TIME_LOW_NID);
  if (delay === undefined || time === undefined) {
    return "this EBOOT doesn't import sceKernelDelayThread and sceKernelGetSystemTimeLow";
  }
  const [lui, lw] = LOADER.map((k) => at(end + k * 4)) as [number, number];
  return {
    call: { call, target: dispatch },
    externs: {
      rf_load_step: dispatch,
      rf_loader: luiLwAddress(lui, lw),
      sceKernelDelayThread: delay,
      sceKernelGetSystemTimeLow: time,
    },
  };
}

export const loadPacingObjects = () => decodeObjects(LOAD_PACING_OBJECTS);

export function loadPacingReport(): Report {
  return {
    title: "Load pacing",
    summary: "Load pacing: a load's next file is asked for in the frame the last one arrives",
    notes: [
      "Quest departures, area changes and the trips between the village, the house, the farm and the Gathering Hall load in fewer frames.",
    ],
    lines: [],
  };
}

/** Load pacing (`boot.loadPacing`), on the main loop's call of the load step. */
export const loadPacing: LoaderFeature = {
  title: "Load pacing",
  on: (settings) => settings["boot.loadPacing"],
  prepare({ game }) {
    const found = findLoadPacingSites(game.eboot!);
    if (typeof found === "string") return found;
    return {
      objects: loadPacingObjects(),
      externs: found.externs,
      calls: [found.call],
      finish: (applied) =>
        applied ? loadPacingReport() : notApplied(loadPacing.title, "the code loader didn't go in"),
    };
  },
};
