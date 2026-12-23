/**
 * A day's players (UTC), for its totals: who logged in, how long each was
 * online, whether PPSSPP's relay reached the server, and the most online at
 * once. The server's one-second timer feeds it who's online (Hub.online), and
 * the hub each login, so one shorter than a second counts too. The day so far
 * is saved every minute (records.ts, players-<day>.json) and read back on a
 * cold start, and goes along on a handover.
 */

import { dayOf } from "./records.js";

/** A player online, as Hub.online lists them. */
export interface Online {
  mac: string;
  name: string;
  /** They have a relay socket. */
  relay: boolean;
  /** They have been in a group for a while with none (Hub's NO_RELAY_MS). */
  noRelay: boolean;
}

export interface DayPlayer {
  name: string;
  seconds: number;
  logins: number;
  /** Had a relay socket, and was seen in a group without one, at some time that day. */
  relay: boolean;
  noRelay: boolean;
}

export interface Day {
  day: string;
  peak: number;
  players: Record<string, DayPlayer>;
}

export interface DayTotals {
  day: string;
  /** Distinct MACs. */
  players: number;
  logins: number;
  /** Everyone's time online, added up. */
  playtimeHours: number;
  /** The most online at once. */
  peakHunters: number;
  /** In a group with no relay socket and never one all day: they saw nobody. */
  relayOff: number;
  /** ... and those who had one later, or before. */
  relayFixed: number;
}

export interface DaysState {
  day: Day;
  tickAt?: number;
}

const SAVE_MS = 60_000;
/** Time between two ticks counts up to this: past it, the server wasn't running. */
const GAP_MS = 5000;
/** A day holds this many players at most: anyone can log in with a MAC they made up. */
const MAX_PLAYERS = 20_000;

export function totalsOf({ day, peak, players }: Day): DayTotals {
  const all = Object.values(players);
  const count = (is: (p: DayPlayer) => boolean) => all.filter(is).length;
  const seconds = all.reduce((n, p) => n + p.seconds, 0);
  return {
    day,
    players: all.length,
    logins: all.reduce((n, p) => n + p.logins, 0),
    playtimeHours: Math.round(seconds / 360) / 10,
    peakHunters: peak,
    relayOff: count((p) => p.noRelay && !p.relay),
    relayFixed: count((p) => p.noRelay && p.relay),
  };
}

/** A saved day; undefined for anything else. */
export function parseDay(text: string | undefined): Day | undefined {
  try {
    const day = JSON.parse(text ?? "") as Day;
    if (typeof day.day !== "string" || typeof day.peak !== "number") return undefined;
    return typeof day.players === "object" && day.players !== null ? day : undefined;
  } catch {
    return undefined;
  }
}

export interface DaysOptions {
  /** Keeps a day's file. */
  save: (day: string, text: string) => void;
  /** A day's saved file, for `resume`. */
  saved?: (day: string) => string | undefined;
  now?: () => number;
}

export class Days {
  private day: Day;
  /** How many `day` holds, kept so a flood of made-up MACs costs no recount each. */
  private size = 0;
  private tickAt?: number;
  private savedAt: number;
  private readonly now: () => number;

  constructor(private readonly options: DaysOptions) {
    this.now = options.now ?? Date.now;
    this.day = { day: dayOf(this.now()), peak: 0, players: {} };
    this.savedAt = this.now();
  }

  /** Goes on from today's file, if there is one: on a cold start. */
  resume(): void {
    const today = dayOf(this.now());
    const saved = parseDay(this.options.saved?.(today));
    if (saved?.day === today) this.goOn(saved);
  }

  private goOn(day: Day): void {
    this.day = day;
    this.size = Object.keys(day.players).length;
  }

  /** Today so far. */
  get today(): Day {
    this.turn();
    return this.day;
  }

  /** At midnight, the day is saved for the last time and the next begins. */
  private turn(): void {
    const today = dayOf(this.now());
    if (this.day.day === today) return;
    this.save();
    this.goOn({ day: today, peak: 0, players: {} });
  }

  private player(mac: string, name: string): DayPlayer | undefined {
    const { players } = this.day;
    let player = players[mac];
    if (!player) {
      if (this.size >= MAX_PLAYERS) return undefined;
      this.size++;
      player = players[mac] = { name, seconds: 0, logins: 0, relay: false, noRelay: false };
    }
    player.name = name;
    return player;
  }

  login(mac: string, name: string): void {
    this.turn();
    const player = this.player(mac, name);
    if (player) player.logins++;
  }

  /** Who's online now, each second. */
  tick(online: Online[]): void {
    this.turn();
    const now = this.now();
    const passed = this.tickAt === undefined ? 0 : Math.max(0, now - this.tickAt);
    const seconds = passed > GAP_MS ? 0 : passed / 1000;
    this.tickAt = now;
    this.day.peak = Math.max(this.day.peak, online.length);
    for (const { mac, name, relay, noRelay } of online) {
      const player = this.player(mac, name);
      if (!player) continue;
      player.seconds += seconds;
      player.relay ||= relay;
      player.noRelay ||= noRelay;
    }
    if (now - this.savedAt >= SAVE_MS) this.save();
  }

  save(): void {
    this.savedAt = this.now();
    this.options.save(this.day.day, JSON.stringify(this.day));
  }

  handOver(): DaysState {
    return { day: this.day, tickAt: this.tickAt };
  }

  takeOver(state: DaysState): void {
    this.goOn(state.day);
    this.tickAt = state.tickAt;
  }
}
