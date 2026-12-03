/**
 * `data/mhfu/motion-values.json`'s `gunlance_shells`: the Gunlance's shots by
 * shelling type and level, and Wyvern's Fire by level (`tables/shells.ts`).
 * Their power is dealt as it is; their fire goes through the fire hitzone.
 */
import type { ShellTables } from "../tables/shells.js";
import { gunlanceShelling } from "./weapons.js";

/** A shot fired in red or orange sharpness deals this times its power and fire, truncated (EU game_task 0x09B9C3BC). */
export const LOW_SHARPNESS_MULTIPLIER = 0.75;
/** The sharpness colours below this one (red, orange) take it. */
export const LOW_SHARPNESS_BELOW = 2;

export interface EmittedShell {
  power: number;
  fire: number;
  /** How many times it hits, when more than once. */
  hits?: number;
}

export interface EmittedGunlanceShells {
  /** Shots fired in sharpness colours below `low_sharpness_below` (0 red) deal × this, power and fire each truncated. */
  low_sharpness_multiplier: number;
  low_sharpness_below: number;
  /** By shelling type and level. */
  shots: ({ type: string; level: number } & EmittedShell)[];
  /** By level; the same for every type. */
  wyvern_fire: ({ level: number } & EmittedShell)[];
}

const withHits = (hits: number) => (hits > 1 ? { hits } : {});

export function emitGunlanceShells(tables: ShellTables): {
  gunlance_shells: EmittedGunlanceShells;
} {
  return {
    gunlance_shells: {
      low_sharpness_multiplier: LOW_SHARPNESS_MULTIPLIER,
      low_sharpness_below: LOW_SHARPNESS_BELOW,
      shots: tables.shots.map((s, n) => {
        const { type, level } = gunlanceShelling(n);
        return {
          type,
          level: Number(level),
          power: s.power,
          fire: s.fire,
          ...withHits(tables.shotHits[n % 3]!),
        };
      }),
      wyvern_fire: tables.wyvernFire.map((s, i) => ({
        level: i + 1,
        power: s.power,
        fire: s.fire,
        ...withHits(tables.wyvernFireHits),
      })),
    },
  };
}
