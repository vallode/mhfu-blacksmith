/**
 * The camera's screen ratio (`camera.aspect`), field of view (`camera.fov`),
 * distance (`camera.distance`), tilt (`camera.tilt`) and starting tilt
 * (`camera.startTilt`), and their settings in
 * Whetstone's START menu entry: an EBOOT patch and blob code (`blob/camera.c`). This patches the EBOOT and
 * finds the addresses the blob uses, per disc.
 *
 * What the game does (EU addresses; the US and JP code is the same):
 *
 * - The renderer behind an EBOOT global (EU 0x089CBBE4) keeps the near and
 *   far planes (+0, +4), the aspect (+8) and the vertical field of view in
 *   radians (+0xC, 50°: 79° across), which the camera eases towards a
 *   target. The projection update (EU 0x08815348, JP 0x08816108) builds
 *   the projection (+0xC00) and its inverse (+0xD00, which the frustum is
 *   worked out from) only when +0xC differs from +0x10, the angle it was
 *   last built with.
 * - The camera follows the hunter with presets from a block at the
 *   renderer's +0x1BC: a stage's own (pac entry 4 of `stage/*.pac`, at
 *   +0x50) or the EBOOT's (EU 0x08933AE0). A block is the field of view,
 *   seven zeros, then five presets of `{?, eye height, distance, 0, look
 *   height, 0, ?, 0}`: the usual quest camera is eye 270, distance 490,
 *   looking at 170. The block's field of view is read once, when a camera
 *   is set up; the presets as it follows, so writing them moves the camera
 *   at once.
 * - The presets are the steps D-pad up and down tilt the camera through.
 *   The renderer keeps the step at +0x14 as a level, 0 (the highest:
 *   preset 4) to 4 (the lowest: preset 3), the levels being presets 4, 0,
 *   1, 2, 3; a level written there sticks.
 * - Setting the camera up (EU 0x08812A08, JP 0x088137C8) puts the level
 *   back on 3 with `addiu v1, zero, 3; sb v1, 0x14(s0)`. FUComplete's
 *   vertical camera setting writes CONFIG.BIN's choice into that immediate
 *   at boot.
 *
 * How Whetstone changes them:
 *
 * - The projection update's first eleven words record the angle in +0x10 as
 *   the game has it (so it still rebuilds only on a change), multiply it by
 *   a float kept in the function's last word and the aspect by one kept in
 *   the word before, and tail-call the perspective builder. Those floats are
 *   the disc's field of view and screen ratio, so they work with no blob,
 *   from the title screen; the blob changes them to the save's choices and
 *   zeroes +0x10 to have the projection rebuilt. In the Hunter's House
 *   (stage 0x42, the followed hunter's `+0x29A`; the renderer's `+0xA84` is
 *   that hunter), a stage set whose walls stop where the game's camera
 *   doesn't look, the blob sets the game's own field of view instead.
 * - A screen ratio is a frame meant to be stretched to a screen of that
 *   shape: the scene is built that much narrower or wider, so it comes out
 *   in proportion once stretched. On a narrower screen than the game's the
 *   angle grows too (`fovScale`), which keeps what's seen across and adds to
 *   it up and down; on a wider one the height stays and more is seen across.
 *   Whatever is drawn flat (the HUD, menus) is squashed to suit by blob
 *   code (`ratio.ts`).
 * - The blob scales the presets of whatever block the camera uses, once a
 *   frame on the pad hook (`blob/camera.c`), and for smooth tilt writes
 *   them all as one camera at the save's pitch, which a held step moves.
 * - The blob writes the starting tilt into the setup's immediate, once a
 *   step is chosen (`write_start` in `blob/camera.c`).
 */
import { decodeObjects } from "../blob/link.js";
import { CAMERA_OBJECTS } from "../blob/camera-object.js";
import type { WhetstoneSettings } from "../settings.js";
import type { LoaderPlan } from "../loader-plan.js";
import { notApplied, type Report } from "../report.js";
import { findImports, SYSTEM_TIME_LOW_NID } from "./code-loader.js";
import type { HookSites } from "./game-hooks.js";
import { findRendererGlobal } from "./hitboxes.js";
import {
  codeSegment,
  findUnique,
  hi16,
  hiLo,
  maskWord,
  segmentWords,
  floatBits,
  type CodeSegment,
} from "./mips.js";

/** The scales of each choice, as `blob/camera.c` has them. */
export const FOV_SCALES = { normal: 1, wide: 1.15, wider: 1.25, widest: 1.4 } as const;
export const DISTANCE_SCALES = { normal: 1, far: 1.15, farther: 1.3, farthest: 1.5 } as const;
/**
 * The steps the camera can start on, highest to lowest: the renderer's levels
 * 0 to 4, `level` being the game's own (3).
 */
export const START_TILTS = ["overhead", "high", "raised", "level", "low"] as const;
/** Smooth tilt's speed, degrees a second; 0 for the game's steps. */
export const TILT_RATES = { steps: 0, slow: 30, smooth: 50, fast: 80 } as const;
/** The game's own aspect: its 480 × 272 frame. */
export const GAME_ASPECT = 480 / 272;
/**
 * Each screen ratio, width over height, as `blob/camera.c` has them. "16:9"
 * is the game's own frame; 21:9 screens are nearer 43:18 (3440 × 1440).
 * Their order is the save's (its choice + 1), so new ones go at the end;
 * the in-game menu has its own (`menu_order` in `blob/camera.c`).
 */
export const SCREEN_RATIOS = {
  "16:9": GAME_ASPECT,
  "16:10": 16 / 10,
  "3:2": 3 / 2,
  "4:3": 4 / 3,
  "21:9": 43 / 18,
  "32:9": 32 / 9,
  "18:9": 18 / 9,
  "19.5:9": 19.5 / 9,
  "20:9": 20 / 9,
} as const;
export type Ratio = WhetstoneSettings["camera.aspect"];
type Fov = WhetstoneSettings["camera.fov"];
/** Half the game's field of view, 50° high. */
const HALF_FOV = (25 * Math.PI) / 180;

/** The factor on the game's aspect for a screen of `ratio`. */
export const aspectFactor = (ratio: Ratio): number => SCREEN_RATIOS[ratio] / GAME_ASPECT;

/**
 * The factor on the game's angle for a field of view on a screen of `ratio`:
 * the field of view's own scale, and on a narrower screen the angle that
 * sees as far across as that does on the game's, exactly at the usual 50°.
 */
export function fovScale(fov: Fov, ratio: Ratio): number {
  const narrower = 1 / aspectFactor(ratio);
  if (narrower <= 1) return FOV_SCALES[fov];
  return Math.atan(Math.tan(HALF_FOV * FOV_SCALES[fov]) * narrower) / HALF_FOV;
}

const ASPECT_CHOICES = Object.keys(SCREEN_RATIOS);
const FOV_CHOICES = Object.keys(FOV_SCALES);
const DISTANCE_CHOICES = Object.keys(DISTANCE_SCALES);
const TILT_CHOICES = Object.keys(TILT_RATES);
/**
 * Where the renderer keeps the tilt level: seen in EU's RAM, and the code
 * that steps it and picks the preset from it (the EBOOT's and game_task's)
 * is the same on the US and JP discs, offsets and all.
 */
const LEVEL_OFFSET = 0x14;

/**
 * Setting the camera up (EU 0x08812A08): the level back on 3, with two
 * fields after it. The immediate is masked: FUComplete changes it.
 */
const START_SIGNATURE = [0x24030003, 0xa2030014, 0xa2000a80, 0xae000a7c].map(maskWord);

/** The camera setup's `addiu v1, zero, 3` in `eboot`'s code `segment`, or null. */
export const findCameraStart = (eboot: Buffer, segment: CodeSegment): number | null =>
  findUnique(eboot, segment, [START_SIGNATURE])[0] ?? null;

/** Whether any camera option is off the game's own. */
export const cameraOn = (settings: WhetstoneSettings) =>
  settings["camera.aspect"] !== "16:9" ||
  settings["camera.fov"] !== "normal" ||
  settings["camera.distance"] !== "normal" ||
  settings["camera.tilt"] !== "steps" ||
  settings["camera.startTilt"] !== "level";

/**
 * The projection update, `updateProjection(renderer)` (EU 0x08815348, JP
 * 0x08816108): loads the field of view, aspect, near and far planes, calls
 * the perspective builder, records the field of view it was built with.
 */
const PROJECTION_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0xc48c000c, 0xc48d0008, 0xc48e0000, 0xc48f0004, 0x0e205171,
  0x00808021, 0xc600000c, 0xe6000010, 0x8fbf000c, 0x8fb00008, 0x03e00008, 0x27bd0010,
].map(maskWord);
/** The signature's `jal perspective`. */
const PERSPECTIVE_CALL = 7;
/** The words of the function that keep the two factors, past where the new code returns. */
export const ASPECT_WORD = 13;
export const SCALE_WORD = 14;

/**
 * The projection update's new first words, at `at`: record the angle as the
 * game has it, multiply it by the float in word `SCALE_WORD` and the aspect
 * by the one in word `ASPECT_WORD`, then tail-call the perspective builder
 * with the planes as before (it returns to our caller). The original's words
 * in between stay, unreached.
 */
export function projectionWords(at: number, jal: number): number[] {
  const scale = at + SCALE_WORD * 4;
  // Both factors off one `lui`: their offsets from its address.
  const base = hi16(scale) * 0x10000;
  const load = (word: number) => {
    const offset = at + word * 4 - base;
    if (offset < -0x8000 || offset > 0x7fff) throw new Error("The factors straddle a 64 KB line");
    return (0xc4200000 | (offset & 0xffff)) >>> 0; // lwc1 $f0, offset($at)
  };
  return [
    0xc48c000c, // lwc1 $f12, 0xc($a0): field of view
    0xe48c0010, // swc1 $f12, 0x10($a0): the one built with
    0x3c010000 | hi16(scale), // lui $at, hi(scale)
    load(SCALE_WORD),
    0x46006302, // mul.s $f12, $f12, $f0
    0xc48d0008, // lwc1 $f13, 8($a0): aspect
    load(ASPECT_WORD),
    0x46006b42, // mul.s $f13, $f13, $f0
    0xc48e0000, // lwc1 $f14, 0($a0): near
    ((0x02 << 26) | (jal & 0x03ffffff)) >>> 0, // j perspective
    0xc48f0004, // lwc1 $f15, 4($a0): far
  ];
}

/** Where the projection update is in `eboot`, or why not. */
export function findProjectionUpdate(eboot: Buffer): { at: number; offset: number } | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = findUnique(eboot, segment, [PROJECTION_SIGNATURE])[0];
  if (at == null) return "this EBOOT's projection update doesn't match";
  return { at, offset: segment.offset + (at - segment.vaddr) };
}

/**
 * Patches the projection update in `eboot` (a copy to edit) to scale the
 * field of view and the aspect by its last two words, set for `fov` on a
 * screen of `ratio`. Returns the function's address, or why it can't.
 */
export function patchProjection(eboot: Buffer, fov: Fov, ratio: Ratio): number | string {
  const found = findProjectionUpdate(eboot);
  if (typeof found === "string") return found;
  const { at, offset } = found;
  const jal = eboot.readUInt32LE(offset + PERSPECTIVE_CALL * 4);
  projectionWords(at, jal).forEach((word, k) => eboot.writeUInt32LE(word, offset + k * 4));
  eboot.writeUInt32LE(floatBits(aspectFactor(ratio)), offset + ASPECT_WORD * 4);
  eboot.writeUInt32LE(floatBits(fovScale(fov, ratio)), offset + SCALE_WORD * 4);
  return at;
}

/**
 * The blob's externs for the camera, from the vanilla EBOOT, or why not
 * (the blob's need the hook sites). The EBOOT is patched later
 * (`patchProjection`), once it's known to be needed.
 */
export function prepareCamera(
  vanillaEboot: Buffer,
  settings: WhetstoneSettings,
  sites: HookSites | string,
): Record<string, number> | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const renderer = findRendererGlobal(vanillaEboot, segment);
  if (typeof renderer === "string") return renderer;
  const found = findProjectionUpdate(vanillaEboot);
  if (typeof found === "string") return found;
  const blob: Record<string, number> = {};
  if (typeof sites !== "string") {
    const time = findImports(vanillaEboot, segment).get(SYSTEM_TIME_LOW_NID);
    if (time === undefined) return "this EBOOT doesn't import sceKernelGetSystemTimeLow";
    const at = segmentWords(vanillaEboot, segment);
    // `lui v0, hi; jal padRead; lw a0, lo(pad)(v0)`: the pad object's global.
    blob.rf_pad = hiLo(at(sites.pad - 4), at(sites.pad + 4));
    blob.sceKernelGetSystemTimeLow = time;
  }
  return {
    ...blob,
    // The level's offset + 1: an extern's address is never 0 (1 would turn tilt off).
    rf_camera_level: LEVEL_OFFSET + 1,
    rf_camera: renderer,
    rf_fov_scale: found.at + SCALE_WORD * 4,
    rf_aspect_factor: found.at + ASPECT_WORD * 4,
    // The disc's choices + 1: an extern's address is never 0 (`blob/camera.c`).
    rf_camera_aspect: ASPECT_CHOICES.indexOf(settings["camera.aspect"]) + 1,
    rf_camera_fov: FOV_CHOICES.indexOf(settings["camera.fov"]) + 1,
    rf_camera_distance: DISTANCE_CHOICES.indexOf(settings["camera.distance"]) + 1,
    rf_camera_tilt: TILT_CHOICES.indexOf(settings["camera.tilt"]) + 1,
    // 1 where the setup isn't found: the starting tilt stays off.
    rf_camera_start: findCameraStart(vanillaEboot, segment) ?? 1,
    rf_camera_start_tilt: START_TILTS.indexOf(settings["camera.startTilt"]) + 1,
  };
}

export const cameraObjects = () => decodeObjects(CAMERA_OBJECTS);

/** What the disc starts with; `linked` when the blob is in, to move the camera back. */
export function cameraReport(
  settings: WhetstoneSettings,
  linked: boolean,
  /** Why the HUD can't keep its shape on another screen ratio, or null when it does. */
  hud: string | null,
): Report {
  const ratio = settings["camera.aspect"];
  const fov = FOV_SCALES[settings["camera.fov"]];
  const high = 50 * fovScale(settings["camera.fov"], ratio);
  const distance = DISTANCE_SCALES[settings["camera.distance"]];
  const tilt = TILT_RATES[settings["camera.tilt"]];
  const notes: string[] = [];
  if (ratio !== "16:9") {
    notes.push(`Drawn for a ${ratio} screen: set the emulator to stretch the picture to fill it.`);
    notes.push(
      hud === null
        ? "The HUD and menus keep their shape from the village on; the title screens stretch."
        : `The HUD and menus stretch with the picture: ${hud}.`,
    );
    if (hud === null && settings["camera.hudEdges"] && aspectFactor(ratio) < 1) {
      notes.push("In a quest, the HUD sits at the top and bottom of the screen.");
    }
    if (hud === null && settings["camera.hudWidth"] > 0 && aspectFactor(ratio) > 1) {
      notes.push(
        `In a quest, the HUD sits ${settings["camera.hudWidth"]}% of the way out from 16:9's sides to the screen's.`,
      );
    }
  }
  if (fov !== 1) notes.push(`Field of view ×${fov}: ${high.toFixed(1)}° high.`);
  const blob = (what: string) =>
    `${what} isn't in this image: it's blob code, and the code loader isn't on this disc.`;
  if (distance !== 1) {
    notes.push(linked ? `Camera ×${distance} as far back.` : blob("Camera distance"));
  }
  const start = settings["camera.startTilt"];
  if (start !== "level") {
    notes.push(linked ? `The camera starts on the ${start} tilt step.` : blob("Starting tilt"));
  }
  if (tilt) {
    notes.push(
      linked
        ? `D-pad up and down tilt the camera smoothly, ${tilt}° a second.`
        : blob("Camera tilt"),
    );
  }
  notes.push(
    linked
      ? "They can be changed in game, from the START menu's Whetstone entry."
      : "The screen ratio and field of view can't be changed in game on this disc.",
  );
  return { title: "Camera", notes, lines: [], summary: `Camera: ${notes.join(" ")}` };
}

/**
 * The camera: its EBOOT patch carries the disc's field of view, with the
 * blob or without; the blob moves the camera back, and changes both in
 * game. The EBOOT is patched once it's known the blob or the option needs it
 * (`patchCamera`).
 */
export function prepareCameraCode(plan: LoaderPlan) {
  const { game, settings } = plan.context;
  const { sites, cameraWanted } = plan;
  plan.cameraFound = !game.eboot
    ? "the EBOOT wasn't loaded"
    : cameraWanted || typeof sites !== "string"
      ? prepareCamera(game.eboot, settings, sites)
      : null;
  const found = plan.cameraFound;
  if (typeof found === "string") {
    if (cameraWanted) plan.reports.push(notApplied("Camera", found));
  } else if (found && typeof sites !== "string") {
    (cameraWanted ? plan.objects : plan.optional).push(...cameraObjects());
    Object.assign(plan.externs, found);
    plan.camera = true;
  }
}
