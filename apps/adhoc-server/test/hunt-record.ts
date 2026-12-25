/** A hunt record for the tests: a solo clear of 900 s that ended 600 s before it was sent. */
import { CLEARED, COUNTERS, type Counter, type HuntRecord } from "../src/hunts.js";

/** The game's clock as it sends, wrong by a few hours, as a PSP's may be. */
export const GAME_NOW = 1_700_000_000;

export const counts = (some: Partial<Record<Counter, number>> = {}) =>
  ({ ...Object.fromEntries(COUNTERS.map((name) => [name, 0])), ...some }) as Record<
    Counter,
    number
  >;

/** `time`: seconds on the quest, one of `counts`. */
export function huntRecord({
  time = 900,
  ...overrides
}: Partial<HuntRecord> & { time?: number } = {}): HuntRecord {
  return {
    hunter: "aa".repeat(16),
    sent: GAME_NOW,
    disc: "EU",
    log: 0x1a2b3c4d,
    seq: 1,
    ended: GAME_NOW - 600,
    version: 20261224,
    quest: 2014,
    weapon: 12,
    weaponClass: 3,
    result: CLEARED,
    hunters: 1,
    comrades: 0,
    zenny: 1500,
    partyDamage: 3200,
    slain: 1,
    captured: 0,
    parts: 2,
    partyFaints: 0,
    flags: 2,
    monsters: [{ em: 7, slain: 1, captured: 0 }],
    damage: 3200,
    element: 400,
    smallDamage: 90,
    fixed: 150,
    counts: counts({ hits: 80, time }),
    ...overrides,
  };
}
