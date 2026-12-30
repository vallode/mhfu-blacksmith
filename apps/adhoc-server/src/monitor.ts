/**
 * The dashboard's memory: a sample of the server every second, kept for ten
 * minutes; every minute's worth folded into one, kept for a day; and every
 * hour's minutes folded into one, kept for 30 days. A sample holds rates
 * worked out from the hub's running totals, so the dashboard can draw history
 * the moment it opens. The minutes are what outlives a restart: `onMinute`
 * hands each to history.ts to save, and `seed` takes them back. No sockets or
 * files here; server.ts wires it up.
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;

/** What the monitor reads each tick: the hub's counts and totals, and the process's. */
export interface Reading {
  at: number;
  /** On every linked server. */
  hunters: number;
  village: number;
  halls: number;
  /** ... and on this one alone. */
  ownHunters?: number;
  ownVillage?: number;
  ownHalls?: number;
  connections: number;
  msgsIn: number;
  bytesIn: number;
  bytesOut: number;
  pdpIn: number;
  refused: number;
  /** process.cpuUsage(), user + system, in µs. */
  cpuMicros: number;
  rss: number;
  /** The hub's running totals of caught errors, logins and logouts (0 if not read). */
  errors?: number;
  logins?: number;
  logouts?: number;
  /** The event loop's longest delay since the last reading, in ms. */
  lagMs?: number;
  /** Its mean delay since then, in ms. */
  lagMeanMs?: number;
  /** The 99th percentile of the delay over this minute so far (lag.ts), in ms. */
  lagP99Ms?: number;
  /** The players' average round trip as last read, in ms; undefined with nobody online, or not known. */
  pingMs?: number;
  /** How many players it's the average of. */
  pinged?: number;
}

export interface Sample {
  at: number;
  /**
   * Hunters logged in, in Pokke's group, in the Gathering Halls' groups (the most seen, in a
   * minute sample): on every linked server.
   */
  hunters: number;
  village: number;
  halls: number;
  /** ... and on this one alone. Not there in samples from before it was kept. Everything below is this server's. */
  ownHunters?: number;
  ownVillage?: number;
  ownHalls?: number;
  connections: number;
  /** Per second, over the sample's span. */
  msgsIn: number;
  bytesIn: number;
  bytesOut: number;
  pdpIn: number;
  /** Connections refused in the span. */
  refused: number;
  /** Share of one core, 0–1 (or more, briefly). */
  cpu: number;
  rss: number;
  /** The event loop's longest delay, in ms: how long a packet could wait to be read. */
  lag: number;
  /** Its mean delay, in ms: how long one usually waits. Not there in samples from before it was kept. */
  lagMean?: number;
  /**
   * The 99th percentile of the delay over the minute, in ms: in a one-second sample, over its minute
   * so far. Not there in samples from before it was kept.
   */
  lagP99?: number;
  /** The players' average round trip, in ms, when known. */
  ping?: number;
  /**
   * How many players that's the average of: in a fold the mean over all of it, so that it weighs
   * by how long they were on.
   */
  pinged?: number;
  /** Caught errors (Hub.failed), logins and logouts in the span. */
  errors: number;
  logins: number;
  logouts: number;
}

export interface SamplesOptions {
  /** One-second samples kept (default 600: ten minutes). */
  recentLength?: number;
  /** Minute samples kept (default 1440: a day). */
  minutesLength?: number;
  /** Hour samples kept (default 720: 30 days). */
  hoursLength?: number;
  /** Saved minute samples to start from, oldest first (history.ts). */
  seed?: Sample[];
  /** Called with each minute sample as it's folded. */
  onMinute?: (sample: Sample) => void;
}

export interface MonitorOptions extends SamplesOptions {
  read: () => Reading;
  /** Default 1000. */
  everyMs?: number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

/** A fixed-length ring of samples, oldest first. */
class Ring {
  private items: Sample[] = [];
  constructor(private readonly length: number) {}
  push(sample: Sample) {
    this.items.push(sample);
    if (this.items.length > this.length) this.items.shift();
  }
  list(): Sample[] {
    return [...this.items];
  }
  set(samples: Sample[]) {
    this.items = samples.slice(-this.length);
  }
}

/** What Samples.handOver gives. */
export interface SamplesState {
  recent: Sample[];
  minutes: Sample[];
  hours: Sample[];
  minute: Sample[];
}

/** What Monitor.handOver gives. */
export interface MonitorState extends SamplesState {
  last?: Reading;
}

/** A server's samples, folded as they come: this one's (Monitor), or another's (servers.ts). */
export class Samples {
  readonly recent: Ring;
  readonly minutes: Ring;
  readonly hours: Ring;
  /** One-second samples since the last minute sample. */
  private minute: Sample[] = [];
  private newest = -Infinity;
  private readonly onMinute?: (sample: Sample) => void;

  constructor(options: SamplesOptions) {
    this.onMinute = options.onMinute;
    this.recent = new Ring(options.recentLength ?? 600);
    this.minutes = new Ring(options.minutesLength ?? 1440);
    this.hours = new Ring(options.hoursLength ?? 720);
    // Every whole hour in the seed is folded now; the newest hour's minutes
    // wait in the minute ring until the next hour starts, as a live hour's do.
    const seed = options.seed ?? [];
    const last = seed[seed.length - 1];
    let hour: Sample[] = [];
    for (const minute of seed) {
      if (last && Math.floor(minute.at / HOUR_MS) === Math.floor(last.at / HOUR_MS)) break;
      if (hour.length && Math.floor(minute.at / HOUR_MS) !== Math.floor(hour[0]!.at / HOUR_MS)) {
        this.hours.push(fold(hour, HOUR_MS));
        hour = [];
      }
      hour.push(minute);
    }
    if (hour.length) this.hours.push(fold(hour, HOUR_MS));
    for (const minute of seed.slice(-(options.minutesLength ?? 1440))) this.minutes.push(minute);
  }

  /**
   * Folds the minute under way, as far as it has got, and hands it on as if it
   * had ended: called on shutdown, so a restart loses none of it. A process
   * started within the same minute then has that minute already, and drops
   * its own partial copy of it.
   */
  flush(): void {
    if (this.minute.length) this.addMinute(fold(this.minute));
    this.minute = [];
  }

  /**
   * The samples, the minute under way too, for the process that takes over (handover.ts);
   * `takeOver`, before `start`, goes on from them.
   */
  handOver(): SamplesState {
    return { ...this.history(), minute: this.minute };
  }

  takeOver(state: SamplesState): void {
    this.recent.set(state.recent);
    this.minutes.set(state.minutes);
    this.hours.set(state.hours);
    this.minute = state.minute;
    this.newest = state.recent.at(-1)?.at ?? -Infinity;
  }

  /** Takes the next sample; false if it's no newer than the last. */
  add(sample: Sample): boolean {
    if (sample.at < this.newest) return false;
    this.newest = sample.at;
    this.recent.push(sample);
    this.minute.push(sample);
    if (Math.floor(sample.at / MINUTE_MS) !== Math.floor(this.minute[0]!.at / MINUTE_MS)) {
      // The sample that crosses into a new minute starts the next one.
      const done = this.minute.slice(0, -1);
      this.minute = [sample];
      if (done.length) this.addMinute(fold(done));
    }
    return true;
  }

  private addMinute(minute: Sample): void {
    const minutes = this.minutes.list();
    const previous = minutes[minutes.length - 1];
    if (previous && minute.at <= previous.at) return;
    if (previous && Math.floor(minute.at / HOUR_MS) !== Math.floor(previous.at / HOUR_MS)) {
      const hour = Math.floor(previous.at / HOUR_MS);
      const done = minutes.filter((m) => Math.floor(m.at / HOUR_MS) === hour);
      this.hours.push(fold(done, HOUR_MS));
    }
    this.minutes.push(minute);
    this.onMinute?.(minute);
  }

  history() {
    return { recent: this.recent.list(), minutes: this.minutes.list(), hours: this.hours.list() };
  }
}

/** Samples this server as it runs. */
export class Monitor extends Samples {
  private last?: Reading;
  private handle: unknown;
  private listeners = new Set<(sample: Sample) => void>();

  constructor(private readonly options: MonitorOptions) {
    super(options);
  }

  start(): void {
    // After takeOver, the first sample spans the handover.
    this.last ??= this.options.read();
    const every = this.options.everyMs ?? 1000;
    const set = this.options.setInterval ?? ((fn, ms) => setInterval(fn, ms).unref());
    this.handle = set(() => this.tick(), every);
  }

  stop(): void {
    const clear =
      this.options.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));
    if (this.handle !== undefined) clear(this.handle);
    this.handle = undefined;
  }

  override handOver(): MonitorState {
    return { ...super.handOver(), last: this.last };
  }

  override takeOver(state: MonitorState): void {
    super.takeOver(state);
    this.last = state.last;
  }

  /** Calls `fn` with each new one-second sample; returns the unsubscribe. */
  subscribe(fn: (sample: Sample) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Takes a sample now (start's timer calls it). */
  tick(): Sample | undefined {
    const now = this.options.read();
    const last = this.last;
    this.last = now;
    if (!last) return undefined;
    const seconds = Math.max(now.at - last.at, 1) / 1000;
    // A counter can only go down if its process was replaced (CPU time, after a handover): 0 then.
    const rate = (a: number, b: number) => Math.max(b - a, 0) / seconds;
    // A total the last reading lacks (an older release's, after a handover) counts from now.
    const since = (key: "errors" | "logins" | "logouts") =>
      Math.max((now[key] ?? 0) - (last[key] ?? now[key] ?? 0), 0);
    const sample: Sample = {
      at: now.at,
      hunters: now.hunters,
      village: now.village,
      halls: now.halls,
      ...(now.ownHunters === undefined
        ? {}
        : { ownHunters: now.ownHunters, ownVillage: now.ownVillage, ownHalls: now.ownHalls }),
      connections: now.connections,
      msgsIn: rate(last.msgsIn, now.msgsIn),
      bytesIn: rate(last.bytesIn, now.bytesIn),
      bytesOut: rate(last.bytesOut, now.bytesOut),
      pdpIn: rate(last.pdpIn, now.pdpIn),
      refused: Math.max(now.refused - last.refused, 0),
      cpu: rate(last.cpuMicros, now.cpuMicros) / 1e6,
      rss: now.rss,
      lag: now.lagMs ?? 0,
      ...(now.lagMeanMs === undefined ? {} : { lagMean: now.lagMeanMs }),
      ...(now.lagP99Ms === undefined ? {} : { lagP99: now.lagP99Ms }),
      ...(now.pingMs === undefined ? {} : { ping: now.pingMs, pinged: now.pinged }),
      errors: since("errors"),
      logins: since("logins"),
      logouts: since("logouts"),
    };
    this.add(sample);
    for (const fn of this.listeners) fn(sample);
    return sample;
  }
}

type Optional = {
  [K in keyof Sample]-?: undefined extends Sample[K] ? K : never;
}[keyof Sample];

/**
 * A span's samples as one, stamped with the start of the `unit` (a minute or
 * an hour) the first falls in: the most hunters and connections seen, the
 * mean rates, the longest lag and the mean one, the refusals, errors, logins
 * and logouts summed. A sample from before the health fields has them as 0,
 * and one from before the mean lag counts for nothing in it. The lag's 99th
 * percentile is each minute's last, which is of all of it, and their mean.
 * The ping is by player, of the samples that have one.
 */
export function fold(samples: Sample[], unit = MINUTE_MS): Sample {
  const max = (key: keyof Sample) => Math.max(...samples.map((s) => s[key] ?? 0));
  const mean = (key: Exclude<keyof Sample, Optional>) =>
    samples.reduce((n, s) => n + s[key], 0) / samples.length;
  const sum = (key: keyof Sample) => samples.reduce((n, s) => n + (s[key] ?? 0), 0);
  const own = samples.filter((s) => s.ownHunters !== undefined);
  const most = (key: "ownHunters" | "ownVillage" | "ownHalls") =>
    Math.max(...own.map((s) => s[key] ?? 0));
  const means = samples.flatMap((s) => s.lagMean ?? []);
  const p99s = [
    ...new Map(
      samples.flatMap((s) =>
        s.lagP99 === undefined ? [] : [[Math.floor(s.at / MINUTE_MS), s.lagP99] as const],
      ),
    ).values(),
  ];
  const pings = samples.flatMap(({ ping, pinged = 1 }) =>
    ping === undefined || !pinged ? [] : [{ ping, pinged }],
  );
  const pinged = pings.reduce((n, p) => n + p.pinged, 0);
  return {
    at: Math.floor(samples[0]!.at / unit) * unit,
    hunters: max("hunters"),
    village: max("village"),
    halls: max("halls"),
    ...(own.length
      ? {
          ownHunters: most("ownHunters"),
          ownVillage: most("ownVillage"),
          ownHalls: most("ownHalls"),
        }
      : {}),
    connections: max("connections"),
    msgsIn: mean("msgsIn"),
    bytesIn: mean("bytesIn"),
    bytesOut: mean("bytesOut"),
    pdpIn: mean("pdpIn"),
    refused: sum("refused"),
    cpu: mean("cpu"),
    rss: max("rss"),
    lag: max("lag"),
    ...(means.length ? { lagMean: means.reduce((n, v) => n + v, 0) / means.length } : {}),
    ...(p99s.length ? { lagP99: p99s.reduce((n, v) => n + v, 0) / p99s.length } : {}),
    ...(pinged
      ? {
          ping: pings.reduce((n, p) => n + p.ping * p.pinged, 0) / pinged,
          pinged: pinged / samples.length,
        }
      : {}),
    errors: sum("errors"),
    logins: sum("logins"),
    logouts: sum("logouts"),
  };
}

/**
 * The most hunters on at once in each of the last `hours` clock hours (UTC), oldest first, the
 * last being the one under way, with `now` of them on at `at`. An hour with no samples has 0.
 */
export function busiest(minutes: Sample[], at: number, now: number, hours = 24): number[] {
  const first = Math.floor(at / HOUR_MS) - hours + 1;
  const most = Array.from({ length: hours }, () => 0);
  for (const minute of minutes) {
    const hour = Math.floor(minute.at / HOUR_MS) - first;
    if (hour >= 0 && hour < hours) most[hour] = Math.max(most[hour]!, minute.hunters);
  }
  most[hours - 1] = Math.max(most[hours - 1]!, now);
  return most;
}
