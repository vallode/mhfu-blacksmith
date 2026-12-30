/** What the page knows: this server's samples and picture, and those of the servers linked to it. */
import { fold, push, sumOf } from "./samples.js";
import { esc } from "./text.js";
import { HOUR, hourOf, minuteOf } from "./time.js";
import type { Sample } from "../monitor.js";
import type { ServerName, ServerView } from "../servers.js";
import type { LiveView } from "./events.js";
import type { Drawn } from "./figures.js";

export interface Store {
  recent: Sample[];
  minutes: Sample[];
  hours: Sample[];
  /** Its half hours, for the lines under the figures. */
  slots?: { of: Sample[]; end: number; newest: number; list: (Slot | null)[] };
}

/** Half an hour's minutes, folded. */
export type Slot = Sample & { minutes: Sample[] };
/** What's counted as it happens, so it adds up. */
export type Counted = "logins" | "logouts" | "errors" | "refused";
export type Tab = "overview" | "hunters" | "log";
export type Range = "recent" | "minutes" | "hours";
interface State extends Store {
  /** This server's sample step, in ms. */
  step: number;
  /** The other servers' samples, by number. */
  others: Record<string, Store>;
  /** The server charted, by number, or "all". */
  pick: string;
  /** The picker's buttons as drawn. */
  picks?: string;
  live: LiveView | null;
  liveAt: number;
  prev: LiveView | null;
  prevAt: number;
  range: Range;
  startedAt: number;
  /** The stream is open. */
  on: boolean;
  tab: Tab;
  /** All of the figures' rows are shown. */
  more?: boolean;
  /** The figures as drawn. */
  figures?: Drawn;
  /** The figure under the pointer, and where that is. */
  cell?: { cell: string; x: number; y: number } | null;
}

export const RECENT = 600;
const MINUTES = 1440;
const HOURS = 720;

export const state: State = {
  step: 1000,
  recent: [],
  minutes: [],
  hours: [],
  others: {},
  pick: "all",
  live: null,
  liveAt: 0,
  prev: null,
  prevAt: 0,
  range: "recent",
  startedAt: 0,
  on: false,
  tab: "overview",
};

function addMinute(st: Store, f: Sample): void {
  const prev = st.minutes[st.minutes.length - 1];
  if (prev && f.at <= prev.at) return;
  if (prev && hourOf(f.at) !== hourOf(prev.at)) {
    const h = hourOf(prev.at);
    push(
      st.hours,
      fold(
        st.minutes.filter((m) => hourOf(m.at) === h),
        HOUR,
      ),
      HOURS,
    );
  }
  push(st.minutes, f, MINUTES);
}

/** A sample from before each server counted its own: everyone's, on one that's alone. With others, there's no telling. */
export function withOwn(s: Sample): Sample {
  if (!several() && s.ownHunters === undefined) {
    s.ownHunters = s.hunters;
    s.ownVillage = s.village;
    s.ownHalls = s.halls;
  }
  return s;
}

export function addSample(st: Store, s: Sample): void {
  const last = st.recent[st.recent.length - 1];
  if (last && minuteOf(last.at) !== minuteOf(s.at)) addMinute(st, fold(currentMinute(st)));
  push(st.recent, withOwn(s), RECENT);
}

export function currentMinute(st: Store): Sample[] {
  const last = st.recent[st.recent.length - 1];
  if (!last) return [];
  const m = minuteOf(last.at);
  return st.recent.filter((s) => minuteOf(s.at) === m);
}

/** The servers: this one alone, or all that are linked. */
export function servers(): ServerView[] {
  return (
    (state.live && state.live.servers) || [
      { id: 0, short: "", name: "", self: true, connected: true, fresh: true },
    ]
  );
}

export function several(): boolean {
  return servers().length > 1;
}

export function serverOf(id: number): ServerName & { id: number } {
  return servers().filter((v) => v.id === id)[0] || { id, short: "#" + id, name: "Server " + id };
}

export function me(): ServerView {
  return servers().filter((v) => v.self)[0]!;
}

export function storeOf(v: ServerView): Store {
  return v.self ? state : state.others[v.id] || { recent: [], minutes: [], hours: [] };
}

/** A colour a server, by its number, so one that goes doesn't change the others'. */
const SERVER_COLORS = [
  "--color-gem-cyan",
  "--color-gem-orange",
  "--color-gem-slate",
  "--color-gem-green",
  "--color-gem-pink",
];
export function serverColor(id: number): string {
  return SERVER_COLORS[id % SERVER_COLORS.length]!;
}

export function serverTag(v: ServerName & { id: number }): string {
  return (
    '<span title="' +
    esc(v.name) +
    '"><span class="key" style="background:var(' +
    serverColor(v.id) +
    ')"></span>' +
    esc(v.short) +
    "</span>"
  );
}

/** A server's samples of the last 10 minutes; another's may have a gap in them. */
export function lately(st: Store): Sample[] {
  const now = state.recent[state.recent.length - 1];
  return st.recent.filter((s) => s.at > now!.at - RECENT * state.step);
}

/** What a key of a server's adds up to over the last span ms: the minutes', and the minute under way's seconds. */
export function total(st: Store, k: Counted, span: number): number {
  const last = state.recent[state.recent.length - 1];
  if (!last) return 0;
  const from = last.at - span;
  let n = 0;
  st.minutes.forEach((m) => {
    if (m.at >= from) n += m[k] || 0;
  });
  currentMinute(st).forEach((x) => {
    if (x.at >= from) n += x[k] || 0;
  });
  return n;
}

/** The servers with errors in the last 10 minutes. */
export function recentErrors(): { short: string; self?: true; n: number }[] {
  return servers()
    .map((v) => ({ short: v.short, self: v.self, n: sumOf(lately(storeOf(v)), (x) => x.errors) }))
    .filter((x) => x.n);
}

export function setLive(live: LiveView, at: number): void {
  state.prev = state.live;
  state.prevAt = state.liveAt;
  state.live = live;
  state.liveAt = at;
}

export function otherStore(id: number | string): Store {
  return state.others[id] || (state.others[id] = { recent: [], minutes: [], hours: [] });
}
