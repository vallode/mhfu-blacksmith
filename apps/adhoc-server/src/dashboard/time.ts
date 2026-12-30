/** Spans of time, and the viewer's own days and hours. */
export const MINUTE = 60000;
export const HOUR = 3600000;
export const DAY = 86400000;

export function minuteOf(t: number): number {
  return Math.floor(t / MINUTE);
}

export function hourOf(t: number): number {
  return Math.floor(t / HOUR);
}

/** Local time, by the clock as it stood then: days are 23 or 25 hours long where the clocks change. */
export function shiftDays(t: number, n: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

export function floorTo(t: number, unit: number): number {
  const d = new Date(t);
  if (unit > HOUR) {
    const ms = d.getHours() * HOUR + d.getMinutes() * MINUTE + d.getSeconds() * 1000;
    return new Date(
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      (Math.floor(ms / unit) * unit) / HOUR,
    ).getTime();
  }
  const off = -d.getTimezoneOffset() * MINUTE;
  return Math.floor((t + off) / unit) * unit - off;
}

/** Where the time axis has its labels, from start to end; days count back from the newest. */
export function timeTicks(
  start: number,
  end: number,
  count: number,
): { step: number; at: number[] } {
  const ts =
    TIME_STEPS.filter((s) => (end - start) / s <= count)[0] || TIME_STEPS[TIME_STEPS.length - 1]!;
  const out: number[] = [];
  let t: number;
  if (ts >= DAY)
    for (t = shiftDays(end, 0); t >= start; t = shiftDays(t, -ts / DAY)) out.unshift(t);
  // Half a step over, then back, so an hour lost or gained on the way doesn't matter.
  else
    for (t = floorTo(start, ts); t <= end; t = floorTo(t + ts * 1.5, ts))
      if (t >= start) out.push(t);
  return { step: ts, at: out };
}

const TIME_STEPS = [
  60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3, 21600e3, 43200e3, 86400e3,
  172800e3, 432000e3, 604800e3, 864000e3,
];
