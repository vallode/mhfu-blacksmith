/**
 * A monster's roar, wind pressure and tremors (`Monster.roar`, `wind`,
 * `tremor`, from the disc): their compact form in the site's bundles, and
 * the skill that stops each. Language-free: the page and card word them.
 */
import type { Monster, MonsterRoar, MonsterWind } from "./types";

export const ROARS = ["small", "large"] as const satisfies readonly MonsterRoar[];
export const WINDS = ["weak", "strong", "dragon"] as const satisfies readonly MonsterWind[];

/** The effects in the order the page and card list them. */
export const EFFECT_ORDER = ["roar", "wind", "tremor"] as const;
export type MonsterEffect = (typeof EFFECT_ORDER)[number];

/**
 * The skill (its activation, as the game names it) that stops each level,
 * keyed by level: the lowest one that does. Earplug stops a small roar,
 * only High Grade Earplug a large one; each Wind Pressure skill stops its
 * level and the ones below.
 */
export const STOPPED_BY = {
  roar: { small: "Earplug", large: "High Grade Earplug" },
  wind: { weak: "Low Wind Res", strong: "High Wind Res", dragon: "Dragon Wind Breaker" },
  tremor: { yes: "Quake Resistance" },
} as const;

/** An effect's level: a roar's or wind's, or "yes" for a tremor. */
export type EffectLevel = MonsterRoar | MonsterWind | "yes";

export interface EffectLine {
  effect: MonsterEffect;
  level: EffectLevel;
  /** The skill that stops it, as the game names it. */
  skill: string;
}

/** The effects a monster has, in EFFECT_ORDER. */
export function monsterEffects(monster: Pick<Monster, "roar" | "wind" | "tremor">): EffectLine[] {
  const out: EffectLine[] = [];
  if (monster.roar)
    out.push({ effect: "roar", level: monster.roar, skill: STOPPED_BY.roar[monster.roar] });
  if (monster.wind)
    out.push({ effect: "wind", level: monster.wind, skill: STOPPED_BY.wind[monster.wind] });
  if (monster.tremor) out.push({ effect: "tremor", level: "yes", skill: STOPPED_BY.tremor.yes });
  return out;
}

/** The bundles' form: [roar, wind, tremor], each 0 for none, else 1 + its index in ROARS / WINDS (tremor 1). */
export type CompactEffects = [number, number, number];

export function encodeEffects(m: Pick<Monster, "roar" | "wind" | "tremor">): CompactEffects | null {
  if (!m.roar && !m.wind && !m.tremor) return null;
  return [
    m.roar ? ROARS.indexOf(m.roar) + 1 : 0,
    m.wind ? WINDS.indexOf(m.wind) + 1 : 0,
    m.tremor ? 1 : 0,
  ];
}

export function decodeEffects(c: CompactEffects): Pick<Monster, "roar" | "wind" | "tremor"> {
  return {
    ...(c[0] ? { roar: ROARS[c[0] - 1] } : {}),
    ...(c[1] ? { wind: WINDS[c[1] - 1] } : {}),
    ...(c[2] ? { tremor: true } : {}),
  };
}
