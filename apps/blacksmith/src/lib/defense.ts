/** The least defense the game counts, and the defense that halves damage. */
const LEAST = 2;
const HALF = 160;

/**
 * How much of a hit's damage `defense` takes off, in percent to one decimal,
 * before elemental resistance: defense / (defense + 160). The game's hit on a
 * hunter (`game_sub`, EU 0x09C431C8) takes `d / (d + 80)` off, with `d` half
 * the defense its Status shows and at least 1. Whetstone's DMG Mit in game
 * (`packages/whetstone/blob/mitigation.c`) is the same number.
 */
export function damageMitigation(defense: number): number {
  const counted = Math.max(defense, LEAST);
  return Math.round((counted * 1000) / (counted + HALF)) / 10;
}
