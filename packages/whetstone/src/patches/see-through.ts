/**
 * See-through walls, part of `camera.throughWalls`, and `camera.wallTransparency`: the blob code is
 * `blob/see-through.c`; this finds the frame's swap, the renderer and game_sub's sweep and its stage on each disc.
 */
import { decodeObjects } from "../blob/link.js";
import { SEE_THROUGH_OBJECTS } from "../blob/see-through-object.js";
import type { LoaderFeature } from "../mods.js";
import { findCameraWalls } from "./camera.js";
import { findSwapCall } from "./frames60.js";
import { findRendererGlobal } from "./hitboxes.js";
import { notApplied } from "../report.js";
import { codeSegment, hiLo, jalsTo, segmentWords, type Segment } from "./mips.js";

export const seeThroughObjects = () => decodeObjects(SEE_THROUGH_OBJECTS);

/** `camera.wallTransparency`'s step in `blob/see-through.c`: tenths. */
export const wallTransparencyStep = (percent: number) =>
  Math.min(10, Math.max(0, Math.round(percent / 10)));

/**
 * The global holding the stage game_sub's sweep is against: what the EBOOT's
 * calls of it load in `$a0` (`lui $v0; lw $a0, lo($v0)`), or null.
 */
export function findSweepStage(eboot: Buffer, segment: Segment, sweep: number): number | null {
  const at32 = segmentWords(eboot, segment);
  const found = new Set<number>();
  for (const call of jalsTo(eboot, segment, sweep)) {
    for (let pc = call - 4; pc >= call - 0x30; pc -= 4) {
      if (at32(pc) >>> 16 !== 0x8c44) continue;
      if (at32(pc - 4) >>> 16 === 0x3c02) found.add(hiLo(at32(pc - 4), at32(pc)));
      break;
    }
  }
  return found.size === 1 ? [...found][0]! : null;
}

export const seeThrough: LoaderFeature = {
  title: "See-through walls",
  on: (settings) => settings["camera.throughWalls"],
  inGame: true,
  prepare({ game, settings }) {
    const eboot = game.eboot!;
    const segment = codeSegment(eboot);
    if (!segment) return "the EBOOT isn't an ELF";
    const renderer = findRendererGlobal(eboot, segment);
    if (typeof renderer === "string") return renderer;
    const frame = findSwapCall(eboot, segment);
    if (typeof frame === "string") return frame;
    const sweep = game.gameSub ? findCameraWalls(game.gameSub.ovl).sweep : null;
    if (sweep === null) return "this game_sub's camera sweep doesn't match";
    // Without it photo mode has solid walls.
    const stage = findSweepStage(eboot, segment, sweep);
    return {
      objects: seeThroughObjects(),
      externs: {
        rf_see_swap: frame.swap,
        rf_see_renderer: renderer,
        rf_see_stage_sweep: sweep,
        ...(stage === null ? {} : { rf_see_stage: stage }),
        // The disc's choice + 1: an extern's address is never 0.
        rf_see_transparency: wallTransparencyStep(settings["camera.wallTransparency"]) + 1,
        sceKernelDcacheWritebackAll: frame.flush,
      },
      calls: [{ call: frame.call, target: frame.swap }],
      finish: (applied) =>
        applied
          ? {
              title: "See-through walls",
              notes: [
                `With Through walls on, what stands between the camera and your hunter is ${wallTransparencyStep(settings["camera.wallTransparency"]) * 10}% transparent.`,
              ],
              lines: [],
              summary: "See-through walls",
            }
          : notApplied("See-through walls", "the code loader isn't on this disc"),
    };
  },
};
