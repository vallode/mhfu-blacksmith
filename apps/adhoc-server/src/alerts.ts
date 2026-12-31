/**
 * Alerts to a Discord channel through a webhook (ALERT_WEBHOOK), so trouble is
 * heard of without the dashboard open: a cold start (everyone was dropped),
 * after a crash with its stack; caught errors; the event loop running slow;
 * one of the players' ports, here or on a linked server, not answering (server/self-check.ts), then answering again; and most of a core in use
 * for a minute; a server, this one or a linked one, over MEMORY_GUIDE for a minute; and the link
 * between two servers down (servers.ts), then back. Each kind says itself at most once in its
 * cooldown, memory once for each server. It reads the servers' second samples and the log's error
 * lines, and sets no timers of its own. What it can't see is the server down or the machine unreachable:
 * that needs a check from outside.
 *
 * The channel sees MACs in the error lines, so keep it private.
 */

import type { LogLine } from "./logbook.js";
import { MEMORY_GUIDE } from "./memory.js";
import type { Sample } from "./monitor.js";
import type { PortStates } from "./server/self-check.js";

export const ALERT_RULES = {
  /** The event loop slower than this (ms) ... */
  lagMs: 250,
  /** ... for this many seconds running, or any one delay this long, is said. */
  lagSeconds: 5,
  lagNowMs: 2000,
  /** The mean share of a core over the last minute. */
  cpu: 0.85,
  /** A server over MEMORY_GUIDE for this long is said ... */
  memoryMs: 60_000,
  /** ... if it was heard from all along: no longer than this between two samples. */
  memoryGapMs: 10_000,
  /** Errors after the first are summed and said once this long has passed. */
  errorWindowMs: 10 * 60_000,
  /**
   * A link down for this long, then up for as long, is said. A deploy pauses one for a second or
   * so, and a server that restarts is back within seconds.
   */
  linkMs: 60_000,
};

/** How long each kind keeps quiet after saying itself. */
const COOLDOWN_MS = {
  lag: 30 * 60_000,
  cpu: 6 * 3_600_000,
  memory: 6 * 3_600_000,
};
/** What a port that doesn't answer means. */
const DEAF: Record<string, string> = {
  control: "nobody can log in",
  relay: "hunters can't see or play with each other",
};
/** What a code block may hold: with its few words around it, under Discord's 2000. */
const MAX_BLOCK = 1700;

export interface AlertOptions {
  /** Sends one message; a failure is its own to report. */
  post: (text: string) => void;
  now?: () => number;
}

/** A link between two servers, named as it's said ("EU–SG"). */
export interface LinkState {
  name: string;
  connected: boolean;
}

export interface AlertsState {
  /** Those down, or that were and aren't said to be back: since when, up again since when, and whether it's been said. */
  links: Map<string, { downAt: number; upAt?: number; said: boolean }>;
  /**
   * By server: its last sample, since when it's been over MEMORY_GUIDE, and when that was last said.
   * Optional: an older release's state has none.
   */
  memories?: Map<string, { at: number; since?: number; saidAt?: number }>;
  /** The players' ports said not to answer, and when. Optional, likewise. */
  deaf?: Map<string, number>;
}

export class Alerts {
  private down: AlertsState["links"] = new Map();
  private readonly now: () => number;
  private said = new Map<keyof typeof COOLDOWN_MS, number>();
  private slowFor = 0;
  private deaf: NonNullable<AlertsState["deaf"]> = new Map();
  private cpu: number[] = [];
  private memories: NonNullable<AlertsState["memories"]> = new Map();
  private errorSaidAt = -Infinity;
  private errorsSince = 0;
  private lastError?: string;

  constructor(private readonly options: AlertOptions) {
    this.now = options.now ?? Date.now;
  }

  /** A cold start: everyone was dropped. `crash`, what the last process left as it crashed. */
  started(release: string | undefined, crash?: string): void {
    const what = `started ${release ? release.slice(0, 7) : "?"} cold: everyone online was dropped`;
    this.post(crash ? `${what}, after a crash:\n${block(crash)}` : what);
  }

  /** A line of the log; error lines are said. */
  line(line: LogLine): void {
    if (line.level !== "error") return;
    const now = this.now();
    if (now - this.errorSaidAt >= ALERT_RULES.errorWindowMs) {
      this.errorSaidAt = now;
      this.errorsSince = 0;
      this.post(`error caught:\n${block(line.text)}`);
      return;
    }
    this.errorsSince++;
    this.lastError = line.text;
  }

  /**
   * The links as they are now, each second. One that isn't among them stays as it was: the
   * server that told of it can't be heard.
   */
  links(links: LinkState[]): void {
    const now = this.now();
    for (const { name, connected } of links) {
      let link = this.down.get(name);
      if (!connected) {
        if (!link) this.down.set(name, (link = { downAt: now, said: false }));
        link.upAt = undefined;
        if (link.said || now - link.downAt < ALERT_RULES.linkMs) continue;
        link.said = true;
        this.post(
          `no link: ${name} has been down for ${span(now - link.downAt)}. ` +
            "Hunters on one don't see those on the other",
        );
      } else if (link) {
        link.upAt ??= now;
        if (link.said && now - link.upAt < ALERT_RULES.linkMs) continue;
        this.down.delete(name);
        if (link.said) this.post(`link back: ${name}, after ${span(link.upAt - link.downAt)}`);
      }
    }
  }

  /** For the next process, so a reload doesn't start the waits again, or say again what's been said of another server. */
  handOver(): AlertsState {
    return { links: this.down, memories: this.memories, deaf: this.deaf };
  }

  takeOver(state: AlertsState): void {
    this.down = state.links;
    this.memories = state.memories ?? new Map();
    this.deaf = state.deaf ?? new Map();
  }

  /** Whether each of a server's players' ports answers, each second; `server` is what it's called, if there are several. */
  ports(states: PortStates, server = ""): void {
    const now = this.now();
    for (const [name, answers] of Object.entries(states)) {
      const port = `${server || "the server"}'s ${name} port`;
      const since = this.deaf.get(port);
      if (answers && since !== undefined) {
        this.deaf.delete(port);
        this.post(`answering again: ${port}, said deaf ${span(now - since)} ago`);
      } else if (!answers && since === undefined) {
        this.deaf.set(port, now);
        this.post(`deaf: ${port} doesn't answer, so ${DEAF[name] ?? "players can't use it"}`);
      }
    }
  }

  /** A second's sample from the monitor. */
  sample(s: Sample): void {
    const now = this.now();
    // This server hears only its own.
    const on = s.ownHunters ?? s.hunters;
    if (this.errorsSince && now - this.errorSaidAt >= ALERT_RULES.errorWindowMs) {
      const n = this.errorsSince;
      this.errorSaidAt = now;
      this.errorsSince = 0;
      this.post(
        `${n} more error${n === 1 ? "" : "s"} in the last ${ALERT_RULES.errorWindowMs / 60_000} minutes; the latest:\n${block(this.lastError ?? "")}`,
      );
    }

    this.slowFor = s.lag > ALERT_RULES.lagMs ? this.slowFor + 1 : 0;
    if (s.lag >= ALERT_RULES.lagNowMs || this.slowFor >= ALERT_RULES.lagSeconds)
      this.once(
        "lag",
        `slow: the event loop was held up ${Math.round(s.lag)} ms` +
          (this.slowFor > 1 ? ` (over ${ALERT_RULES.lagMs} ms for ${this.slowFor} s)` : "") +
          `, with ${hunters(on)} on and CPU at ${Math.round(s.cpu * 100)}%`,
      );

    this.cpu.push(s.cpu);
    if (this.cpu.length > 60) this.cpu.shift();
    const mean = this.cpu.reduce((n, c) => n + c, 0) / this.cpu.length;
    if (this.cpu.length === 60 && mean >= ALERT_RULES.cpu)
      this.once(
        "cpu",
        `busy: ${Math.round(mean * 100)}% of a core for a minute, with ${hunters(on)} on`,
      );
  }

  /** A server's memory in its second's sample; `server` is what it's called, if there are several. */
  memory(rss: number, server = ""): void {
    const now = this.now();
    let of = this.memories.get(server);
    if (!of) this.memories.set(server, (of = { at: now }));
    // What it had while it wasn't heard from isn't known: the wait starts again.
    if (rss <= MEMORY_GUIDE || now - of.at > ALERT_RULES.memoryGapMs) of.since = undefined;
    of.at = now;
    if (rss <= MEMORY_GUIDE) return;
    of.since ??= now;
    if (now - of.since < ALERT_RULES.memoryMs) return;
    if (now - (of.saidAt ?? -Infinity) < COOLDOWN_MS.memory) return;
    of.saidAt = now;
    this.post(
      `memory: ${server || "the server"} is at ${Math.round(rss / 1e6)} MB, over ` +
        `${MEMORY_GUIDE / 1e6} MB for ${span(now - of.since)}. ` +
        "A deploy may push it into swap, slow for everyone on it",
    );
  }

  private once(kind: "lag" | "cpu", text: string): void {
    const now = this.now();
    if (now - (this.said.get(kind) ?? -Infinity) < COOLDOWN_MS[kind]) return;
    this.said.set(kind, now);
    this.post(text);
  }

  /** Every text is a line or two of its own and at most one block, so it fits a message. */
  private post(text: string): void {
    this.options.post(text);
  }
}

/** "60 s", "12 min", "3 h 5 min". */
function span(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 2) return `${Math.round(ms / 1000)} s`;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Text as a code block, cut to fit a message. */
function block(text: string): string {
  const cut = text.length > MAX_BLOCK ? text.slice(0, MAX_BLOCK) + "\n…" : text;
  return "```\n" + cut.replace(/```/g, "'''") + "\n```";
}

const hunters = (n: number) => `${n} hunter${n === 1 ? "" : "s"}`;

/**
 * Posts to a Discord webhook as "Ad hoc server", mentioning nobody. A failure
 * is logged once until a post goes through again.
 */
export function webhookPoster(
  url: string,
  warn: (line: string) => void,
  fetcher: typeof fetch = fetch,
): (text: string) => void {
  let failing = false;
  return (text) => {
    const failed = (why: string) => {
      if (!failing) warn(`alert not sent: ${why}`);
      failing = true;
    };
    fetcher(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Ad hoc server",
        content: text,
        allowed_mentions: { parse: [] },
      }),
      signal: AbortSignal.timeout(10_000),
    }).then(
      (res) => {
        if (res.ok) failing = false;
        else failed(`HTTP ${res.status}`);
      },
      (error: Error) => failed(error.message),
    );
  };
}
