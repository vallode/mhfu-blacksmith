/**
 * Sharpness edge (`hud.sharpnessEdge`), after Monster Hunter Wilds: the
 * cutting edge of the quest HUD's blade is a bar of how much of the current
 * sharpness colour is left (`blob/sharpness-edge.c`). Switchable in game, so
 * it goes in even when it's off.
 *
 * What the game does (EBOOT, EU addresses): `blade(hud)` (0x08841100) draws
 * the hunter's panel's blade, its sharpness's colour and glow, from its one
 * call (0x0883FA70), after the HUD hook (hook 1). So that call goes through
 * hook 8's stub, and the edge is filled once the sprite is drawn.
 *
 * It asks the game's own `level(hunter, sharpness)` (`findSharpnessLevel`)
 * where the current colour starts and ends, so skills and each weapon's curve
 * count, and takes its colour from the weapon card's sharpness bar
 * (EU 0x0893AC9C), so colour-blind mode's palettes carry over.
 */
import { decodeObjects } from "../blob/link.js";
import { SHARPNESS_EDGE_OBJECTS } from "../blob/sharpness-edge-object.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findSharpnessColours } from "./colour-blind.js";
import type { HookCall, HookSites } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import { findUnique, jalTo, maskImmediates } from "./mips.js";
import { encodeOptionalFn, findSharpnessLevel } from "./pact.js";

/** The blade's routine from its start, immediates masked: it leaves if the HUD's flags hide it. */
export const BLADE_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb20000, 0xafb10000, 0xafb00000, 0x8c830000, 0x30630000, 0x14600000,
  0x00808821, 0x8e300000,
];
/** Words of it the mask hides: the flags' offset and bit, and the hunter's. */
const BLADE_WORDS: readonly [number, number][] = [
  [0x14, 0x8c831194], // lw v1, 0x1194(a0)
  [0x18, 0x30630010], // andi v1, v1, 0x10
  [0x24, 0x8e300530], // lw s0, 0x530(s1)
];

/** The blade routine and its one call, or null. */
export function findBlade(vanillaEboot: Buffer, { segment }: HookSites): HookCall | null {
  const [target] = findUnique(vanillaEboot, segment, [BLADE_SIGNATURE], maskImmediates);
  if (target == null) return null;
  const at = (vaddr: number) => vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr));
  if (BLADE_WORDS.some(([offset, w]) => at(target + offset) !== w)) return null;
  const calls: number[] = [];
  for (let vaddr = segment.vaddr; vaddr < segment.vaddr + segment.size; vaddr += 4) {
    if (at(vaddr) === jalTo(target)) calls.push(vaddr);
  }
  return calls.length === 1 ? { call: calls[0]!, target } : null;
}

export interface SharpnessEdgeSites {
  /** The call it adds to hook 8. */
  calls: HookCall[];
  externs: Record<string, number>;
  data: Record<string, Buffer>;
}

/** The line's externs and data, from the vanilla EBOOT, or why not. */
export function findSharpnessEdge(
  vanillaEboot: Buffer,
  sites: HookSites,
  on: boolean,
): SharpnessEdgeSites | string {
  const level = findSharpnessLevel(vanillaEboot, sites.segment);
  if (level === null) return "this EBOOT's sharpness code doesn't match";
  const colours = findSharpnessColours(vanillaEboot, sites.segment);
  if (colours === null) return "this EBOOT's sharpness colours don't match";
  const draws = findTextExterns(vanillaEboot, sites);
  if (typeof draws === "string") return draws;
  const blade = findBlade(vanillaEboot, sites);
  if (!blade) return "this EBOOT's blade drawing doesn't match";
  return {
    calls: [blade],
    externs: {
      rf_edge_blade: blade.target,
      rf_edge_fill: draws.rf_fill!,
      rf_edge_colours: colours,
      rf_edge_mode: Number(on) + 1,
    },
    data: { rf_edge_level_fn: encodeOptionalFn(level) },
  };
}

export const sharpnessEdgeObjects = () => decodeObjects(SHARPNESS_EDGE_OBJECTS);

export function sharpnessEdgeReport(on: boolean): Report {
  return {
    title: "Sharpness edge",
    summary: `Sharpness edge: ${on ? "on" : "off"} (switch it in game)`,
    notes: [
      "In a quest, the blade's edge shows how much of the current sharpness colour is left. It drains from the tip as you hit, and starts full again in the colour below.",
      `It starts ${on ? "on" : "off"}; START → Whetstone → Sharpness edge switches it.`,
    ],
    lines: [],
  };
}

export const sharpnessEdge: LoaderFeature = {
  title: "Sharpness edge",
  on: (settings) => settings["hud.sharpnessEdge"],
  inGame: true,
  prepare: ({ game, settings, sites }) => {
    if (typeof sites === "string") return sites;
    const on = settings["hud.sharpnessEdge"];
    const found = findSharpnessEdge(game.eboot!, sites, on);
    if (typeof found === "string") return found;
    return {
      objects: sharpnessEdgeObjects(),
      ...found,
      report: sharpnessEdgeReport(on),
    };
  },
};
