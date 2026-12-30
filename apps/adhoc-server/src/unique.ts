/**
 * How many different players there were over a time, by MAC. A player who came on several days, or
 * played over several of the linked servers, is one, so neither days' nor servers' counts can be
 * added up: each server tells the others who was on each day (days.ts, servers.ts), a day a second,
 * so the list never holds up the game's packets on their link, and all are put together.
 *
 * From the same days: how many of a week's new players came back the week after.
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

/** A day as returningPlayers needs it. */
export interface DayOn {
  macs: readonly string[];
  /**
   * Of them, who was only still on from the day before, and never logged in. Without it nothing was
   * kept of the day: the server was down, or it's from before its records.
   */
  stayed?: readonly string[];
}
/** As PlayersOf. */
export type DayOf = (day: string) => DayOn | undefined;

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

/** A week's new players, and how many of them were on again the week after. */
export interface Returning {
  came: number;
  back: number;
}

const WEEK = 7;

/**
 * Of the players first on 8 to 14 days ago, those who logged in in the 7 days after, up to
 * yesterday: today isn't over. A connection lost and made again is a login too. New is not on any kept day before, on any server. When a server's
 * records begin, all its players look new, so each must have some from a week before (null without).
 */
export function returningPlayers(servers: DayOf[], now: number): Returning | null {
  const days = lastDays(KEEP_DAYS, now).slice(0, -1);
  const after = days.length - WEEK;
  const during = after - WEEK;
  const recorded = new Set<DayOf>();
  const before = new Set<string>();
  const came = new Set<string>();
  const back = new Set<string>();
  for (const [k, day] of days.entries()) {
    for (const dayOf of servers) {
      const on = dayOf(day);
      if (!on) return null;
      if (on.stayed && k <= during - WEEK) recorded.add(dayOf);
      const stayed = new Set(on.stayed);
      for (const mac of on.macs) {
        if (k < during) before.add(mac);
        else if (k < after) {
          if (!before.has(mac)) came.add(mac);
        } else if (came.has(mac) && !stayed.has(mac)) back.add(mac);
      }
    }
  }
  return recorded.size === servers.length ? { came: came.size, back: back.size } : null;
}

/** What the dashboard is told: uniquePlayers of all the servers, and of each by its number. */
export interface UniqueView {
  all: (number | null)[];
  servers: Record<number, (number | null)[]>;
  /** Of all the servers only: a player who moved to another hasn't left. */
  returning: Returning | null;
}

/** `days` are of the servers there were in the days kept, those since gone too. */
export function uniqueView(
  servers: Map<number, PlayersOf>,
  days: DayOf[],
  now: number,
): UniqueView {
  return {
    all: uniquePlayers([...servers.values()], now),
    servers: Object.fromEntries([...servers].map(([id, of]) => [id, uniquePlayers([of], now)])),
    returning: returningPlayers(days, now),
  };
}
