/**
 * Limits of so many a second of the clock, the count starting over with each (rate.ts is for those
 * that allow a burst). Plain objects, as the next process gets a Conn's by copy (handover-state.ts).
 */

export type PerSecond =
  | "events"
  | "pacts"
  | "souls"
  | "links"
  | "hunts"
  | "pings"
  | "rosters"
  | "news"
  | "scans"
  | "forwards";

/** What a connection has had of each kind, in the last second it had any. */
export type Tallies = Partial<Record<PerSecond, { second: number; count: number }>>;

/** Counts one more of a kind, unless `limit` have been this second; whether it was counted. */
export function allow(
  conn: { tallies?: Tallies },
  kind: PerSecond,
  limit: number,
  now: number,
): boolean {
  const second = Math.floor(now / 1000);
  const tally = ((conn.tallies ??= {})[kind] ??= { second, count: 0 });
  if (tally.second !== second) {
    tally.second = second;
    tally.count = 0;
  }
  if (tally.count >= limit) return false;
  tally.count++;
  return true;
}
