/**
 * The 99th percentile of the event loop's delay over a minute: what the loop
 * keeps to all but 1% of the time, which one pause doesn't set as it does the
 * longest. A second holds only some 90 readings, too few for one, so these
 * are of the minute so far, by the clock, and by its end of all of it.
 */

import { MINUTE_MS } from "./monitor.js";

/** Until a minute has had this many readings (some 10 s of them), the last one's percentile stands. */
export const ENOUGH = 900;

/** What it reads of perf_hooks's IntervalHistogram, in ns. */
export interface DelayHistogram {
  readonly count: number;
  percentile(percentile: number): number;
  reset(): void;
}

export class MinuteDelay {
  private minute?: number;
  private last?: number;

  constructor(private readonly histogram: DelayHistogram) {}

  /** In ns, the histogram's resolution included; undefined until there have been enough readings. */
  p99(at: number): number | undefined {
    const minute = Math.floor(at / MINUTE_MS);
    if (minute !== this.minute) {
      if (this.minute !== undefined) this.histogram.reset();
      this.minute = minute;
    }
    if (this.histogram.count >= ENOUGH) this.last = this.histogram.percentile(99);
    return this.last;
  }
}
