import type { Weapon } from "./types";

/**
 * How many hits each colour of a sharpness bar lasts.
 *
 * The game keeps sharpness in points: a bar is up to 450 (hunter `+0x60C`)
 * and the colours are cumulative thresholds, all multiples of 10, in
 * `SharpnessTable`. The data's bar widths are those points / 10, so they
 * convert back exactly.
 *
 * A melee hit wears points by its quality (EU `game_sub` 0x09C43D44, table
 * 0x09CF9770): 1 point, or 2 when it bounces. A bounce a skill stops
 * (activation 0x1F, by its effect Mind's Eye) still costs 2. Sharp Sword
 * (0x1B) halves the wear (at least 1) and, on a hit that doesn't bounce,
 * skips it half the time, so a colour lasts about twice as long; Blunt
 * (0x1C) doubles it. Kitchen skill 23 (Felyne Great Break) makes a bounce
 * cost 1. Hits flagged by the target's `+0x634` wear 5 times as much (not
 * identified in game).
 * Wear goes through `game_task`'s `sharpen` (EU 0x09A67E68), which guards,
 * shells and Wyvern's Fire also call.
 */
export const HITS_PER_WIDTH = 10;

/** Hits per colour, red to purple, for a bar from the data (0 for a colour it lacks). */
export const sharpnessHits = (bar: Weapon["sharpness"]): number[] =>
  (bar ?? []).map((width) => Number(width) * HITS_PER_WIDTH);
