/** What's kept on disk for 30 days (records.ts): the log, each day's players and their round trips. */
import { Days } from "../days.js";
import { Latency } from "../latency.js";
import type { LogBook } from "../logbook.js";
import { Records } from "../records.js";
import type { Log } from "./context.js";

export interface Kept {
  records: Records;
  days: Days;
  latency: Latency;
}

/** Keeps them in `dir`, the log's lines from here on; an heir's are held until it has taken over. */
export function openKept(dir: string, heir: boolean, book: LogBook, log: Log): Kept {
  const records = new Records({
    dir,
    held: heir,
    onError: (message) => log(`records: ${message}`, "error"),
  });
  book.subscribe((line) => records.add("log", line.at, line));
  const days = new Days({
    save: (day, text) => records.put("players", day, text),
    saved: (day) => records.dayNow("players", day),
  });
  return { records, days, latency: new Latency() };
}
