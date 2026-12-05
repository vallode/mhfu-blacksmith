/**
 * Light sensitivity mode (`mods.lightSensitivity`): hides full-screen whiteout
 * flashbangs (Flash Bombs and Gypceros's crest flash) via an entry hook on the
 * EBOOT's stage flashbang draw routine (`blob/light-sensitivity.c`,
 * `RF_HOOK_FLASH`).
 *
 * What the game does (EU addresses; found statically):
 *
 * - The stage object has a 16-bit flashbang state at `+0x3A0` (0 off, 1 fade
 *   in, 2 solid white, 3 fade out over 90 frames at `+0x3A2`).
 * - The stage update (EU 0x088CB004) advances `+0x3A0` and `+0x3A2`.
 * - The post-scene flashbang draw (EU 0x088CBD20) checks `+0x3A0` at its
 *   second word (`lh v1, 0x3a0(a0)`) and returns immediately when it is 0;
 *   otherwise it emits GE commands for a 480x272 white quad over the scene.
 *
 * Hooking the entry of `flashDraw` clears `+0x3A0` when light sensitivity mode
 * is enabled, so the draw routine skips the whiteout while Flash Bombs and
 * Gypceros's flash still apply their gameplay effects normally.
 */
import { decodeObjects } from "../blob/link.js";
import { LIGHT_SENSITIVITY_OBJECTS } from "../blob/light-sensitivity-object.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import { HOOK, type EntryHook } from "./game-hooks.js";
import { codeSegment, findUnique, maskWord, type Segment } from "./mips.js";

/** The stage flashbang draw routine (EU 0x088CBD20), masked. */
export const FLASH_DRAW_SIGNATURE = [
  0x27bdfff0, 0x848303a0, 0x106000ec, 0x00000000, 0x3c031280, 0x3467011c, 0x3c03089d, 0x8c66c000,
  0x3c05089d, 0xacc70000, 0x3c03089d, 0x8c63c000, 0x24060001, 0x24630004, 0xaca3c000, 0x848703a0,
].map(maskWord);

export interface LightSensitivitySites {
  hooks: EntryHook[];
  externs: Record<string, number>;
}

/** Finds the flashbang draw entry hook in `vanillaEboot`, or why it can't. */
export function findLightSensitivitySites(
  vanillaEboot: Buffer,
  segment: Segment | null = codeSegment(vanillaEboot),
  on = false,
): LightSensitivitySites | string {
  if (!segment) return "the EBOOT isn't an ELF";
  const [flashDraw] = findUnique(vanillaEboot, segment, [FLASH_DRAW_SIGNATURE], maskWord);
  if (flashDraw == null) return "this EBOOT's flashbang draw code doesn't match";
  const offsetOf = (vaddr: number) => segment.offset + (vaddr - segment.vaddr);
  const at = (vaddr: number) => vanillaEboot.readUInt32LE(offsetOf(vaddr));
  const j = (target: number) => ((0x02 << 26) | ((target >>> 2) & 0x03ffffff)) >>> 0;
  return {
    hooks: [
      {
        hook: HOOK.flash,
        site: flashDraw,
        words: 2,
        resume: [at(flashDraw), j(flashDraw + 8), at(flashDraw + 4)],
      },
    ],
    externs: { rf_light_sensitivity: on ? 2 : 1 },
  };
}

export const lightSensitivityObjects = () => decodeObjects(LIGHT_SENSITIVITY_OBJECTS);

export function lightSensitivityReport(inGame: boolean): Report {
  return {
    title: "Light sensitivity",
    summary: "Light sensitivity: full-screen whiteout flashes hidden",
    notes: [
      "Full-screen whiteouts from Flash Bombs and Gypceros's crest flash are hidden; gameplay effects stay as they are.",
      ...(inGame ? ["Switchable in game from the START menu's Whetstone entry."] : []),
    ],
    lines: [],
  };
}

export const lightSensitivity: LoaderFeature = {
  title: "Light sensitivity",
  on: (settings) => settings["mods.lightSensitivity"],
  inGame: true,
  prepare: ({ game, settings, sites }) => {
    if (typeof sites === "string") return sites;
    const found = findLightSensitivitySites(
      game.eboot!,
      sites.segment,
      settings["mods.lightSensitivity"],
    );
    if (typeof found === "string") return found;
    return {
      objects: lightSensitivityObjects(),
      externs: found.externs,
      entryHooks: found.hooks,
      finish: (applied, inMenu) =>
        applied
          ? lightSensitivityReport(inMenu)
          : notApplied("Light sensitivity", "the code loader isn't on this disc"),
    };
  },
};
