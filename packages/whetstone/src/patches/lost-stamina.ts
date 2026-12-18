/**
 * Lost stamina (`hud.lostStamina`): past the end of the stamina bar, a dim
 * track out to the most stamina can be, notched at each Ration's worth, and
 * the same on the health bar back to its most this quest
 * (`blob/lost-stamina.c`). Switchable in game, so it goes in even when it's
 * off.
 *
 * What the game does (EBOOT, EU addresses): the gauge function (0x088405E4,
 * `sites.gauges`) draws each bar's frame as long as its maximum, from a
 * layout table (0x0893B57C) of six u16s a bar: x, y, scale, the frame's
 * height, one more, and the end cap's y. Health is `scale × (max × 0.01)`
 * wide (`+0x41E`), stamina `scale × (max × 1/300)` (`+0x62E`, 75 to 450).
 * The cap routine is monster health's (`findGaugeRoutines`); the track is
 * drawn with the text code's see-through fill (`findTextExterns`).
 */
import { decodeObjects } from "../blob/link.js";
import { LOST_STAMINA_OBJECTS } from "../blob/lost-stamina-object.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import type { HookSites } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import { findGaugeRoutines } from "./monster-hp.js";
import { hiLo, segmentWords } from "./mips.js";

/** In the gauge function: `lui v0, hi` and `lhu v0, lo(v0)`, health's scale (the table's + 4). */
const HEALTH_SCALE = [0xd8, 0xdc] as const;
/** `lhu v0, lo(v0)`, stamina's scale (the table's + 0x10), then `lh a0, 0x62e(v1)`. */
const STAMINA_SCALE = 0x2bc;
const STAMINA_MAX: readonly [number, number] = [0x2c4, 0x8464062e];

/** The layout table the gauge function reads, or null if its code doesn't match. */
export function findGaugeLayout(
  vanillaEboot: Buffer,
  { segment, gauges }: HookSites,
): number | null {
  const at = segmentWords(vanillaEboot, segment);
  const lui = at(gauges + HEALTH_SCALE[0]);
  const lhu = at(gauges + HEALTH_SCALE[1]);
  // lui v0; lhu v0, lo(v0)
  if (lui >>> 16 !== 0x3c02 || lhu >>> 16 !== 0x9442) return null;
  const table = hiLo(lui, lhu) - 4;
  const stamina = at(gauges + STAMINA_SCALE);
  if (stamina >>> 16 !== 0x9442 || (stamina << 16) >> 16 !== ((lhu << 16) >> 16) + 0xc) return null;
  if (at(gauges + STAMINA_MAX[0]) !== STAMINA_MAX[1]) return null;
  return table;
}

/** The blob's externs, from the vanilla EBOOT, or why not. */
export function findLostStamina(
  vanillaEboot: Buffer,
  sites: HookSites,
  on: boolean,
): Record<string, number> | string {
  const routines = findGaugeRoutines(vanillaEboot, sites.segment, sites.gauges);
  if (typeof routines === "string") return routines;
  const layout = findGaugeLayout(vanillaEboot, sites);
  if (layout === null) return "this EBOOT's gauge layout doesn't match";
  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  return {
    rf_lost_cap: routines.cap,
    rf_lost_fill: text.rf_fill!,
    rf_lost_layout: layout,
    rf_lost_mode: Number(on) + 1,
  };
}

export const lostStaminaObjects = () => decodeObjects(LOST_STAMINA_OBJECTS);

export function lostStaminaReport(on: boolean): Report {
  return {
    title: "Lost stamina",
    summary: `Lost stamina: ${on ? "on" : "off"} (switch it in game)`,
    notes: [
      "In a quest, a dim track runs past the stamina bar's end to 150, notched at each Ration's worth, and past the health bar's end to the most health this quest.",
      `It starts ${on ? "on" : "off"}; START → Whetstone → Lost stamina switches it.`,
    ],
    lines: [],
  };
}

export const lostStamina: LoaderFeature = {
  title: "Lost stamina",
  on: (settings) => settings["hud.lostStamina"],
  inGame: true,
  prepare: ({ game, settings, sites }) => {
    if (typeof sites === "string") return sites;
    const on = settings["hud.lostStamina"];
    const externs = findLostStamina(game.eboot!, sites, on);
    if (typeof externs === "string") return externs;
    return { objects: lostStaminaObjects(), externs, report: lostStaminaReport(on) };
  },
};
