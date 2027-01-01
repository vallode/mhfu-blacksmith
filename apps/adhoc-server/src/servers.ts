/**
 * What this server knows of the servers linked to it (peers.ts), for its dashboard and alerts.
 * Each sends the others its figures over their link: its sample every second (monitor.ts), and
 * every PLAYERS_EVERY_MS what only it can say of its players, and with each sample who was on one of
 * its kept days, for how many different ones there were (unique.ts). The samples are kept and folded as
 * this server's own are, the minutes in a file each beside its history (history.ts), so there's a
 * graph of every server; while a link is down that server's has a gap.
 *
 * A server that isn't heard from has no figures here, never zeros or its last ones.
 */

import { readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type HistoryFile, openHistory, openHistoryAsync, parseSample } from "./history.js";
import type { ClientStats } from "./hub.js";
import { type Sample, Samples, type SamplesState } from "./monitor.js";
import type { PeerStats } from "./peers.js";
import type { PortStates } from "./server/self-check.js";
import type { AveragePing, PingFigures } from "./ping.js";
import { dayOf, KEEP_DAYS, lastDays } from "./records.js";
import type { DayOf, DayOn, PlayersOf } from "./unique.js";

/** How often a server's figures have its players in them too. */
export const PLAYERS_EVERY_MS = 5000;
/** A day's players from longer ago than this aren't gone by: each comes once a minute (SeenReport). */
export const DAY_OLD_MS = 240_000;
/** Figures older than this say nothing of now: a server sends them each second. */
export const FRESH_MS = 10_000;
/** A server not heard from for this long isn't one of them any more. */
export const KNOWN_MS = 7 * 24 * 3_600_000;

/** What only a player's own server knows, with times as how long ago: the servers' clocks differ. */
export interface PlayerFigures {
  bytesIn: number;
  bytesOut: number;
  /** Bytes a second since the figures before. */
  inRate: number;
  outRate: number;
  conns: number;
  loginsHour: number;
  /** As ClientStats has it; not from a release before it. */
  dropsHour?: number;
  noRelay: boolean;
  heardAgo: number;
  onlineFor: number;
  /** As ClientStats has them; not from a release before them. */
  ping?: PingFigures;
}

/** What a server says of itself. */
export interface Figures {
  release?: string;
  startedAt: number;
  sample: Sample;
  /** Its links to every server, the receiver too. */
  links: PeerStats[];
  /** Whether its players' ports answer; not from a release before it. */
  ports?: PortStates;
  /** By MAC; not in every one. */
  players?: Record<string, PlayerFigures>;
  /** A day's players; not from a release before it. */
  seen?: SeenDay;
}

/** Who was on on a UTC day, by MAC; null if it can't say. */
export interface SeenDay {
  day: string;
  macs: readonly string[] | null;
  /** As DayOn's; not from a release before it. */
  stayed?: readonly string[];
}

export interface ServerName {
  short: string;
  name: string;
  /** Its IANA time zone, for its local time. */
  zone?: string;
}

/**
 * The servers' names (SERVER_NAMES): each its number, a short name, the whole one if it's longer,
 * then @ and its time zone.
 */
export const DEFAULT_SERVER_NAMES =
  "0=EU Germany @Europe/Berlin,1=SG Singapore @Asia/Singapore,2=US United States @America/New_York";

function isZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Throws at one it can't read. */
export function parseServerNames(text: string): Map<number, ServerName> {
  const names = new Map<number, ServerName>();
  for (const part of text.split(",").map((p) => p.trim())) {
    if (!part) continue;
    const zone = /\s@(\S+)$/.exec(part)?.[1];
    const m = /^(\d+)=(\S+)(?:\s+(.+))?$/.exec(part.replace(/\s+@\S+$/, ""));
    // An @ left over is a zone written otherwise, not a name.
    if (!m || m[0].includes("@")) throw new Error(`SERVER_NAMES: can't read "${part}"`);
    if (zone && !isZone(zone)) throw new Error(`SERVER_NAMES: no time zone "${zone}"`);
    names.set(Number(m[1]), { short: m[2]!, name: m[3] ?? m[2]!, ...(zone ? { zone } : {}) });
  }
  return names;
}

/** A server as the dashboard shows it. */
export interface ServerView extends ServerName {
  id: number;
  /** The one that's asked. */
  self?: true;
  connected: boolean;
  /** It runs a release from before figures. */
  older?: boolean;
  /** Its figures are of now. */
  fresh: boolean;
  rttMs?: number;
  /** How long there has been no link. */
  downMs?: number;
  release?: string;
  startedAt?: number;
}

/** The link between two servers, the lower number first. */
export interface LinkView {
  a: number;
  b: number;
  connected: boolean;
  rttMs?: number;
  downMs?: number;
}

interface Other {
  samples: Samples;
  history?: HistoryFile;
  /** The history file being opened asynchronously, if any. */
  opening?: Promise<void>;
  /** Samples taken while that opening is under way, replayed once its history is seeded. */
  buffered?: Sample[];
  /** When its last figures came (this server's clock), and what they were. */
  at: number;
  figures?: Figures;
  players?: { at: number; all: Record<string, PlayerFigures> };
  /** Who was on each day, and when it said so. */
  seen?: SeenDays;
}

type SeenDays = Map<string, DayOn & { at: number }>;

export type ServersState = [
  id: number,
  state: { samples: SamplesState; at: number; figures?: Figures; seen?: SeenDays },
][];

export interface ServersOptions {
  self: number;
  names: Map<number, ServerName>;
  /** This server's own history file, which theirs go beside; undefined: nothing is saved. */
  historyFile?: string;
  /** The files are another process's until `takeOver` (handover.ts). */
  resume?: boolean;
  onError?: (error: unknown) => void;
  now?: () => number;
}

/** history.jsonl → history-1.jsonl */
function fileOf(own: string, id: number): string {
  return join(dirname(own), `${basename(own).replace(/\.jsonl$/, "")}-${id}.jsonl`);
}

/** The servers with a file beside this one's. */
function filed(own: string): number[] {
  const stem = `${basename(own).replace(/\.jsonl$/, "")}-`;
  try {
    return readdirSync(dirname(own)).flatMap((name) => {
      const id = name.startsWith(stem) && /^(\d+)\.jsonl$/.exec(name.slice(stem.length))?.[1];
      return id ? [Number(id)] : [];
    });
  } catch {
    return [];
  }
}

export class Servers {
  private readonly others = new Map<number, Other>();
  private readonly listeners = new Set<(id: number, sample: Sample, ports: PortStates) => void>();
  private readonly now: () => number;
  /** Handed over: what still comes is the next process's to hear. */
  private over = false;

  constructor(private readonly options: ServersOptions) {
    this.now = options.now ?? Date.now;
    const { historyFile, self } = options;
    if (historyFile && !options.resume)
      for (const id of filed(historyFile)) if (id !== self) this.other(id);
  }

  /** The servers heard from lately, on this server's word alone: it may have just started. */
  known(): number[] {
    return [...this.others].flatMap(([id, other]) =>
      this.now() - this.lastOf(other) < KNOWN_MS ? [id] : [],
    );
  }

  /** When a server was last heard from. */
  private lastOf({ samples, at }: Other): number {
    return Math.max(at, samples.minutes.list().at(-1)?.at ?? 0);
  }

  private other(id: number, resume = false): Other {
    let other = this.others.get(id);
    if (other) return other;
    const { historyFile, onError } = this.options;
    const history = historyFile
      ? openHistory({ path: fileOf(historyFile, id), resume, onError })
      : undefined;
    const samples = new Samples({
      seed: history?.samples,
      onMinute: (minute) => history?.record(minute),
    });
    other = { samples, history, at: 0 };
    this.others.set(id, other);
    return other;
  }

  /**
   * The other server for a live frame: its history file, if it has one and
   * this is the first frame from it, opens without blocking. Samples taken
   * meanwhile go into a live Samples, then the loaded minutes and those
   * samples are folded together into the file as soon as it is ready.
   */
  private otherAsync(id: number): Other {
    const existing = this.others.get(id);
    if (existing) return existing;
    const { historyFile, onError } = this.options;
    if (!historyFile) return this.other(id);
    let history: HistoryFile | undefined;
    const samples = new Samples({
      seed: [],
      onMinute: (minute) => history?.record(minute),
    });
    const other: Other = { samples, at: 0, buffered: [] };
    this.others.set(id, other);
    const opening = openHistoryAsync({ path: fileOf(historyFile, id), onError })
      .then((opened) => {
        history = opened;
        other.history = opened;
        const combined = new Samples({
          seed: opened.samples,
          onMinute: (minute) => opened.record(minute),
        });
        for (const sample of other.buffered ?? []) combined.add(sample);
        other.buffered = undefined;
        other.samples = combined;
      })
      .catch((error) => {
        onError?.(error);
      })
      .finally(() => {
        if (other.opening === opening) other.opening = undefined;
      });
    other.opening = opening;
    return other;
  }

  /** Figures from a server. What isn't any is let go: it may be of a release that does them otherwise. */
  take(id: number, data: unknown): void {
    if (this.over || typeof data !== "object" || data === null) return;
    const given = data as Partial<Figures>;
    const sample = parseSample(given.sample);
    if (!sample) return;
    const other = this.otherAsync(id);
    const { release, startedAt, links, players } = given;
    other.at = this.now();
    other.figures = {
      release: typeof release === "string" ? release : undefined,
      startedAt: Number(startedAt) || 0,
      sample,
      links: Array.isArray(links) ? links : [],
    };
    if (typeof players === "object" && players !== null)
      other.players = { at: other.at, all: players };
    if (typeof given.seen?.day === "string") {
      const { day, macs, stayed } = given.seen;
      const seen = (other.seen ??= new Map());
      // One said too long ago isn't used (said), but stands for a server that goes for good (daysOf).
      const [oldest] = lastDays(KEEP_DAYS, other.at);
      for (const old of seen.keys()) if (old < oldest!) seen.delete(old);
      if (Array.isArray(macs))
        seen.set(day, { at: other.at, macs, stayed: Array.isArray(stayed) ? stayed : undefined });
      else seen.delete(day);
    }
    if (!other.samples.add(sample)) return;
    other.buffered?.push(sample);
    const ports: PortStates = {};
    for (const [name, answers] of Object.entries(given.ports ?? {}))
      if (typeof answers === "boolean") ports[name] = answers;
    for (const fn of this.listeners) fn(id, sample, ports);
  }

  /** Calls `fn` with each sample of another server's, and whether its ports answer; returns the unsubscribe. */
  subscribe(fn: (id: number, sample: Sample, ports: PortStates) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Each other server's samples, for a dashboard that opens. */
  history(): { id: number; recent: Sample[]; minutes: Sample[]; hours: Sample[] }[] {
    return [...this.others].map(([id, { samples }]) => ({ id, ...samples.history() }));
  }

  private freshOf(id: number): Other | undefined {
    const other = this.others.get(id);
    return other?.figures && this.now() - other.at < FRESH_MS ? other : undefined;
  }

  /** The linked servers' average pings, each of its own players: an unlinked one's aren't counted here any more. */
  pings(peers: PeerStats[]): AveragePing[] {
    return peers.flatMap(({ id, linked }) => {
      if (!linked) return [];
      const { ping, pinged } = this.freshOf(id)?.figures?.sample ?? {};
      return ping === undefined || pinged === undefined ? [] : [{ ms: ping, players: pinged }];
    });
  }

  private nameOf(id: number): ServerName {
    return this.options.names.get(id) ?? { short: `#${id}`, name: `Server ${id}` };
  }

  /** "EU", for the alerts; this server's own without an `id`. */
  shortName(id = this.options.self): string {
    return this.nameOf(id).short;
  }

  /** Every server, by number, this one too. */
  view(peers: PeerStats[], own: { release?: string; startedAt: number }): ServerView[] {
    const { self } = this.options;
    const others = this.current(peers).map((p): ServerView => {
      const figures = p.connected ? this.freshOf(p.id)?.figures : undefined;
      return {
        ...{ id: p.id, ...this.nameOf(p.id), connected: p.connected, older: p.older },
        ...{ fresh: !!figures, rttMs: p.rttMs, downMs: p.downMs },
        ...{ release: figures?.release, startedAt: figures?.startedAt },
      };
    });
    const me: ServerView = {
      ...{ id: self, ...this.nameOf(self), self: true, connected: true, fresh: true },
      ...own,
    };
    return [me, ...others].sort((a, b) => a.id - b.id);
  }

  /** The links between any two servers: this one's, and the others' among themselves as they tell. */
  links(peers: PeerStats[]): LinkView[] {
    const { self } = this.options;
    const all = new Map<string, LinkView>();
    const current = this.current(peers);
    const add = (from: number, { id, connected, rttMs, downMs }: PeerStats) => {
      const [a, b] = from < id ? [from, id] : [id, from];
      const was = all.get(`${a}-${b}`);
      // Down if either end says so.
      if (!was || (was.connected && !connected))
        all.set(`${a}-${b}`, { a, b, connected, rttMs, downMs });
    };
    for (const peer of current) add(self, peer);
    const ids = new Set(current.map((p) => p.id));
    for (const { id } of current)
      for (const link of this.freshOf(id)?.figures?.links ?? [])
        if (link.id !== self && ids.has(link.id)) add(id, link);
    return [...all.values()].sort((x, y) => x.a - y.a || x.b - y.b);
  }

  /**
   * Who was on each server on a day; `own` is this one's. One whose link is down is among them, as what
   * it said of days gone by stands for a while, and after that it can't be left out unseen.
   */
  playersOf(peers: PeerStats[], own: PlayersOf): Map<number, PlayersOf> {
    const all = new Map([[this.options.self, own]]);
    for (const { id } of this.current(peers)) all.set(id, (day) => this.said(id, day)?.macs);
    return all;
  }

  private said(id: number, day: string): DayOn | undefined {
    const known = this.others.get(id)?.seen?.get(day);
    return known && this.now() - known.at < DAY_OLD_MS ? known : undefined;
  }

  /**
   * The same for who is new (returningPlayers), with the servers gone for good while a day they were
   * there is kept: their players go on on the others, and aren't new there. What such a one said
   * last stands, and nobody was on it since; after a cold start here it can't be said.
   */
  daysOf(peers: PeerStats[], own: DayOf): DayOf[] {
    const current = new Set(this.current(peers).map((p) => p.id));
    const all = [
      own,
      ...[...current].map(
        (id): DayOf =>
          (day) =>
            this.said(id, day),
      ),
    ];
    const [oldest] = lastDays(KEEP_DAYS, this.now());
    for (const [id, other] of this.others) {
      const last = dayOf(this.lastOf(other));
      if (current.has(id) || last < oldest!) continue;
      all.push((day) => (day > last ? { macs: [] } : other.seen?.get(day)));
    }
    return all;
  }

  /** Without those gone for good. */
  private current(peers: PeerStats[]): PeerStats[] {
    return peers.filter((p) => (p.downMs ?? 0) < KNOWN_MS);
  }

  /** "EU–SG", for the alerts. */
  linkName({ a, b }: LinkView): string {
    return `${this.shortName(a)}–${this.shortName(b)}`;
  }

  /**
   * The players table with what the servers of those on another say of them. Without that,
   * the figures only their server has aren't there: `heardAt` tells.
   */
  complete(clients: Record<string, ClientStats>): void {
    for (const [mac, c] of Object.entries(clients)) {
      if (c.server === undefined) continue;
      const { players } = this.freshOf(c.server) ?? {};
      const p = players && this.now() - players.at < FRESH_MS ? players.all[mac] : undefined;
      delete c.since;
      delete c.heardAt;
      if (!p) continue;
      const { bytesIn, bytesOut, inRate, outRate, conns, noRelay, ping } = p;
      Object.assign(c, { bytesIn, bytesOut, inRate, outRate, conns, noRelay });
      if (ping) c.ping = ping;
      c.heardAt = players!.at - p.heardAgo;
      c.since = players!.at - p.onlineFor;
      // Here, those it made here before it moved.
      c.loginsHour += p.loginsHour;
      c.dropsHour += p.dropsHour ?? 0;
    }
  }

  /** Before `handOver`: what's being written is. */
  async close(): Promise<void> {
    this.over = true;
    await Promise.all(
      [...this.others.values()].map(async (o) => {
        await o.opening;
        await o.history?.close();
      }),
    );
  }

  /** On shutdown: the minutes under way are saved too. */
  async stop(): Promise<void> {
    const openings = [...this.others.values()].flatMap((o) => (o.opening ? [o.opening] : []));
    if (openings.length) await Promise.all(openings);
    for (const { samples } of this.others.values()) samples.flush();
    await this.close();
  }

  handOver(): ServersState {
    this.over = true;
    return [...this.others].map(([id, { samples, at, figures, seen }]) => [
      id,
      { samples: samples.handOver(), at, figures, seen },
    ]);
  }

  takeOver(state: ServersState): void {
    for (const [id, { samples, at, figures, seen }] of state) {
      const other = this.other(id, true);
      other.samples.takeOver(samples);
      Object.assign(other, { at, figures, seen });
      void other.history?.trim();
    }
  }
}

/**
 * Who was on this server, a day at a time: today every other time, as it goes on changing and a new
 * one begins at midnight, and between them the days before it, back and over again.
 */
export class SeenReport {
  private turn = 0;

  constructor(private readonly dayOn: DayOf) {}

  take(now: number): SeenDay {
    const turn = this.turn++;
    const back = turn % 2 ? 1 + (((turn - 1) / 2) % (KEEP_DAYS - 1)) : 0;
    const day = lastDays(KEEP_DAYS, now).at(-1 - back)!;
    return { day, macs: null, ...this.dayOn(day) };
  }
}

/** This server's players for the others, with their rates since it was last asked. */
export class PlayerReport {
  private last = new Map<string, { bytesIn: number; bytesOut: number }>();
  private at = -Infinity;

  constructor(private readonly clients: () => Record<string, ClientStats>) {}

  /** Undefined when it isn't time. */
  take(now: number): Record<string, PlayerFigures> | undefined {
    if (now - this.at < PLAYERS_EVERY_MS) return undefined;
    const seconds = (now - this.at) / 1000;
    const out: Record<string, PlayerFigures> = {};
    const next: typeof this.last = new Map();
    for (const [mac, c] of Object.entries(this.clients())) {
      const { bytesIn, bytesOut, conns, loginsHour, dropsHour, noRelay = false, ping } = c;
      const was = this.last.get(mac);
      // Fewer than before: a connection has closed.
      const rate = (n: number, before?: number) =>
        before === undefined ? 0 : Math.round(Math.max(n - before, 0) / seconds);
      next.set(mac, { bytesIn, bytesOut });
      out[mac] = {
        ...{ bytesIn, bytesOut, conns, loginsHour, dropsHour, noRelay },
        ...{ inRate: rate(bytesIn, was?.bytesIn), outRate: rate(bytesOut, was?.bytesOut) },
        ...{ heardAgo: now - (c.heardAt ?? now), onlineFor: now - (c.since ?? now) },
        ...(ping && { ping }),
      };
    }
    this.last = next;
    this.at = now;
    return out;
  }
}
