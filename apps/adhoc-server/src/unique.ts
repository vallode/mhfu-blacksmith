/**
 * How many different players there were over a time, by MAC. A player who came on several days, or
 * played over several of the linked servers, is one, so neither days' nor servers' counts can be
 * added up: each server tells the others who was on each day (days.ts, servers.ts), a day a second,
 * so the list never holds up the game's packets on their link, and all are put together.
 */

import { KEEP_DAYS, lastDays } from "./records.js";

/** The dashboard's times: the last so many UTC days, today's included. The page has a row for each. */
const PERIODS: readonly number[] = [1, 7, KEEP_DAYS];
/**
 * A day with more than this isn't said, nor any time with it in: they're made-up MACs. It keeps
 * what's sent at once, and the counting, small.
 */
export const MAX_DAY = 1000;

/** Who was on a server on a UTC day, by MAC; undefined if it can't say. */
export type PlayersOf = (day: string) => readonly string[] | undefined;

/** Different players over each of PERIODS on any of these servers; null where one can't say. */
export function uniquePlayers(servers: PlayersOf[], now: number): (number | null)[] {
  const all = new Set<string>();
  const counts = PERIODS.map((): number | null => null);
  for (const [k, day] of lastDays(KEEP_DAYS, now).reverse().entries()) {
    for (const playersOf of servers) {
      const macs = playersOf(day);
      if (!macs) return counts;
      for (const mac of macs) all.add(mac);
    }
    const period = PERIODS.indexOf(k + 1);
    if (period >= 0) counts[period] = all.size;
  }
  return counts;
}

/** What the dashboard is told: uniquePlayers of all the servers, and of each by its number. */
export interface UniqueView {
  all: (number | null)[];
  servers: Record<number, (number | null)[]>;
}

export function uniqueView(servers: Map<number, PlayersOf>, now: number): UniqueView {
  return {
    all: uniquePlayers([...servers.values()], now),
    servers: Object.fromEntries([...servers].map(([id, of]) => [id, uniquePlayers([of], now)])),
  };
}
