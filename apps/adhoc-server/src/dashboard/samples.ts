/** Lists of samples: folded into one as monitor.ts does, and grouped for the charts. */
import type { Sample } from "../monitor.js";
import { MINUTE, floorTo, minuteOf } from "./time.js";

/** A sample's own fields that it always has. */
type Total = { [K in keyof Sample]-?: undefined extends Sample[K] ? never : K }[keyof Sample];
/** What's this server's alone. */
type Own = "ownHunters" | "ownVillage" | "ownHalls";

/** A row of a chart: a sample, or several servers' with what's each one's own named with its number ("cpu@1"). */
export type Point = { at: number } & Record<string, number | undefined>;

/** A span's samples as one, as monitor.ts folds them. */
export function fold(list: Sample[], unit?: number): Sample {
  unit = unit || MINUTE;
  function max(k: Total) {
    return Math.max.apply(
      null,
      list.map((s) => s[k] || 0),
    );
  }
  function sum(k: Total) {
    return list.reduce((n, s) => n + (s[k] || 0), 0);
  }
  function mean(k: Total) {
    return list.reduce((n, s) => n + s[k], 0) / list.length;
  }
  const counted = list.filter((s) => s.ownHunters !== undefined);
  function own(k: Own) {
    return counted.length
      ? Math.max.apply(
          null,
          counted.map((s) => s[k]!),
        )
      : undefined;
  }
  const timed = list.filter((s) => s.lagMean !== undefined);
  // Each minute's last is of all of it (lag.ts).
  const p99s: Record<string, number> = {};
  list.forEach((s) => {
    if (s.lagP99 !== undefined) p99s[minuteOf(s.at)] = s.lagP99;
  });
  const tails = Object.keys(p99s);
  const measured = list.filter((s) => s.ping !== undefined && pinged(s));
  return {
    at: Math.floor(list[0]!.at / unit) * unit,
    hunters: max("hunters"),
    village: max("village"),
    halls: max("halls"),
    connections: max("connections"),
    ownHunters: own("ownHunters"),
    ownVillage: own("ownVillage"),
    ownHalls: own("ownHalls"),
    msgsIn: mean("msgsIn"),
    bytesIn: mean("bytesIn"),
    bytesOut: mean("bytesOut"),
    pdpIn: mean("pdpIn"),
    refused: sum("refused"),
    cpu: mean("cpu"),
    rss: max("rss"),
    lag: max("lag"),
    lagMean: timed.length ? timed.reduce((n, s) => n + s.lagMean!, 0) / timed.length : undefined,
    lagP99: tails.length ? tails.reduce((n, m) => n + p99s[m]!, 0) / tails.length : undefined,
    ping: weighed(measured, (s) => s.ping, pinged),
    pinged: measured.length ? sumOf(measured, pinged) / list.length : undefined,
    errors: sum("errors"),
    logins: sum("logins"),
    logouts: sum("logouts"),
  };
}

export function push<T>(list: T[], item: T, max: number): void {
  list.push(item);
  if (list.length > max) list.shift();
}

export function sumOf<T>(list: T[], f: (x: T) => number | undefined): number {
  return list.reduce((n, x) => n + (f(x) || 0), 0);
}

/** A mean in which each x counts f(x) for w(x); undefined if none counts. */
export function weighed<T>(
  list: T[],
  f: (x: T) => number | undefined,
  w: (x: T) => number | undefined,
): number | undefined {
  list = list.filter((x) => f(x) !== undefined);
  const n = sumOf(list, w);
  return n ? sumOf(list, (x) => f(x)! * (w(x) || 0)) / n : undefined;
}

export function one(): number {
  return 1;
}

export function pinged(s: Sample): number {
  return s.pinged === undefined ? 1 : s.pinged;
}

/** The samples folded by unit, each group stamped with its start in local time, so a day is the viewer's. */
export function group(list: Sample[], unit: number): Sample[] {
  const out: Sample[] = [];
  let part: Sample[] = [];
  let at = NaN;
  function flush() {
    if (part.length) {
      const f = fold(part);
      f.at = at;
      out.push(f);
    }
    part = [];
  }
  list.forEach((s) => {
    const a = floorTo(s.at, unit);
    if (a !== at) {
      flush();
      at = a;
    }
    part.push(s);
  });
  flush();
  return out;
}

/** For a line, the newest group is the whole unit up to now: a day just begun would be a false dip. */
export function groupLine(list: Sample[], unit: number): Sample[] {
  const out = group(list, unit);
  const last = list[list.length - 1];
  if (!last) return out;
  const f = fold(list.filter((s) => s.at > last.at - unit));
  f.at = out[out.length - 1]!.at;
  out[out.length - 1] = f;
  return out;
}
