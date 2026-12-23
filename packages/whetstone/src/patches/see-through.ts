/**
 * See-through walls, part of `camera.throughWalls`: the blob code is
 * `blob/see-through.c`; this finds the frame's swap, the renderer and game_sub's sweep on each disc.
 */
import { decodeObjects } from "../blob/link.js";
import { SEE_THROUGH_OBJECTS } from "../blob/see-through-object.js";
import type { LoaderFeature } from "../mods.js";
import { findCameraWalls } from "./camera.js";
import { findSwapCall } from "./frames60.js";
import { findRendererGlobal } from "./hitboxes.js";
import { notApplied } from "../report.js";
import { codeSegment } from "./mips.js";

export const seeThroughObjects = () => decodeObjects(SEE_THROUGH_OBJECTS);

export const seeThrough: LoaderFeature = {
  title: "See-through walls",
  on: (settings) => settings["camera.throughWalls"],
  inGame: true,
  prepare({ game }) {
    const eboot = game.eboot!;
    const segment = codeSegment(eboot);
    if (!segment) return "the EBOOT isn't an ELF";
    const renderer = findRendererGlobal(eboot, segment);
    if (typeof renderer === "string") return renderer;
    const frame = findSwapCall(eboot, segment);
    if (typeof frame === "string") return frame;
    const sweep = game.gameSub ? findCameraWalls(game.gameSub.ovl).sweep : null;
    if (sweep === null) return "this game_sub's camera sweep doesn't match";
    return {
      objects: seeThroughObjects(),
      externs: {
        rf_see_swap: frame.swap,
        rf_see_renderer: renderer,
        rf_see_stage_sweep: sweep,
        sceKernelDcacheWritebackAll: frame.flush,
      },
      calls: [{ call: frame.call, target: frame.swap }],
      finish: (applied) =>
        applied
          ? {
              title: "See-through walls",
              notes: [
                "With Through walls on, what stands between the camera and your hunter is see-through.",
              ],
              lines: [],
              summary: "See-through walls",
            }
          : notApplied("See-through walls", "the code loader isn't on this disc"),
    };
  },
};
