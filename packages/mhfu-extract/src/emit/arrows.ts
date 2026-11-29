/**
 * `data/motion-values.json`'s `bow_arrows` (`tables/arrows.ts`): what each
 * bow charge shot fires, by the weapons' shot names and levels, and the
 * multipliers on an arrow's power and element.
 */
import type { ArrowKind, ArrowTables } from "../tables/arrows.js";

/** `BowChargeID` / 5: the weapons' shot names (emit/gunner.ts). */
const CHARGE_TYPES = ["Rapd", "Sctr", "Prce"] as const;
const SHOT_LEVELS = 5;

export interface EmittedArrow {
  motion_value: number;
  /** How many times it can hit (a piercing arrow), when more than once. */
  hits?: number;
}

export interface EmittedBowArrows {
  /** × the power's factor by charge level (0 Lv1). */
  charge_multipliers: number[];
  /** Lv1's, with Kitchen skill 18. */
  felyne_charge_multiplier: number;
  /** × the element by charge level. */
  element_multipliers: number[];
  /** × the power by distance stage, as the arrow flies; stage 1 is the critical distance. */
  distance_multipliers: number[];
  multipliers: {
    felyne_temper: number;
    power_coating: number;
    critical: number;
    negative_critical: number;
    normal_up: number;
    pierce_up: number;
    pellet_up: number;
  };
  shots: { type: string; level: number; kind: ArrowKind; arrows: EmittedArrow[] }[];
}

/** A float32 as a short decimal: 0.4, not 0.4000000059604645. */
const short = (v: number) => Number(v.toPrecision(6));

export function emitBowArrows(t: ArrowTables): { bow_arrows: EmittedBowArrows } {
  const m = t.multipliers;
  return {
    bow_arrows: {
      charge_multipliers: t.chargeMultipliers.map(short),
      felyne_charge_multiplier: short(t.aimChargeMultiplier),
      element_multipliers: t.elementMultipliers.map(short),
      distance_multipliers: t.distanceMultipliers.map(short),
      multipliers: {
        felyne_temper: short(m.temper),
        power_coating: short(m.powerCoating),
        critical: short(m.critical),
        negative_critical: short(m.negativeCritical),
        normal_up: short(m.normalUp),
        pierce_up: short(m.pierceUp),
        pellet_up: short(m.pelletUp),
      },
      shots: t.volleys.map((v, id) => ({
        type: CHARGE_TYPES[Math.floor(id / SHOT_LEVELS)]!,
        level: (id % SHOT_LEVELS) + 1,
        kind: v.kind,
        arrows: v.arrows.map((a) => ({
          motion_value: a.motionValue,
          ...(a.hits > 1 ? { hits: a.hits } : {}),
        })),
      })),
    },
  };
}
