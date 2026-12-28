/**
 * Each player's round trip over time, for choosing where the server stands:
 * once a minute, a line a player online (records.ts, latency-<day>.jsonl),
 * from what the kernel measures on their connections (ping.ts, `ss`, as for
 * Mossie's /ping). A line has no address: the log's login lines have it, by
 * MAC. Without `ss` (macOS) there are none.
 */

import { type Peer, type TcpInfo, peerKey, resentShare, summarise } from "./ping.js";

export const LATENCY_EVERY_MS = 60_000;

/** A player online and the far ends of their connections. */
export interface LatencyPlayer {
  mac: string;
  name: string;
  peers: Peer[];
}

export interface LatencyLine {
  at: number;
  mac: string;
  name: string;
  /**
   * The busiest connection's smoothed round trip, how much it varies, and the lowest of any
   * lately, which is the player's ping (ping.ts).
   */
  ms: number;
  jitterMs: number;
  lowMs: number;
  /** Segments sent since the line before, and how many of them were sent again. */
  sent: number;
  again: number;
}

type Counts = { sent: number; again: number };
export interface LatencyState {
  last: Map<string, Counts>;
}

export class Latency {
  /** Each connection's counts at the last sample, by peerKey. */
  private last = new Map<string, Counts>();

  sample(at: number, players: LatencyPlayer[], info: Map<string, TcpInfo>): LatencyLine[] {
    const next = new Map<string, Counts>();
    const lines: LatencyLine[] = [];
    for (const { mac, name, peers } of players) {
      const figures = summarise(peers, info);
      if (!figures) continue;
      let sent = 0;
      let again = 0;
      for (const { address, port } of peers) {
        const key = peerKey(address, port);
        const now = info.get(key);
        if (!now) continue;
        const was = this.last.get(key);
        // Fewer than before: another connection from the same far end, counted whole.
        const same = was && now.segsOut >= was.sent && now.retrans >= was.again;
        sent += now.segsOut - (same ? was.sent : 0);
        again += now.retrans - (same ? was.again : 0);
        next.set(key, { sent: now.segsOut, again: now.retrans });
      }
      const { ms, jitterMs, lowMs } = figures;
      lines.push({ at, mac, name, ms, jitterMs, lowMs, sent, again });
    }
    this.last = next;
    return lines;
  }

  handOver(): LatencyState {
    return { last: this.last };
  }

  takeOver(state: LatencyState): void {
    this.last = state.last;
  }
}

/** Values with how many times each came: a month of a player's minutes is a few hundred. */
type Tally = Map<number, number>;

const count = (tally: Tally, value: number) => tally.set(value, (tally.get(value) ?? 0) + 1);

function median(tally: Tally): number {
  let left = [...tally.values()].reduce((a, b) => a + b, 0) >> 1;
  for (const [value, times] of [...tally].sort(([a], [b]) => a - b))
    if ((left -= times) < 0) return value;
  return 0;
}

interface PlayerSum {
  name: string;
  minutes: number;
  pings: Tally;
  confirmed: Tally;
  lowMs: number;
  sent: number;
  again: number;
}

/** Lines added up: each player's typical ping (the median of its lines' lowMs), and everyone's, each player counting once. */
export class LatencySummary {
  private players = new Map<string, PlayerSum>();

  add(line: LatencyLine): void {
    let p = this.players.get(line.mac);
    if (!p) {
      p = {
        name: "",
        minutes: 0,
        pings: new Map(),
        confirmed: new Map(),
        lowMs: Infinity,
        sent: 0,
        again: 0,
      };
      this.players.set(line.mac, p);
    }
    p.name = line.name;
    p.minutes++;
    count(p.pings, line.lowMs);
    count(p.confirmed, line.ms);
    p.lowMs = Math.min(p.lowMs, line.lowMs);
    p.sent += line.sent;
    p.again += line.again;
  }

  result() {
    const medians: Tally = new Map();
    const players = [...this.players]
      .map(([mac, { name, minutes, pings, confirmed, lowMs, sent, again }]) => {
        const medianMs = median(pings);
        count(medians, medianMs);
        // Far above the ping: queueing on the way, which the lowest hides.
        const confirmedMs = median(confirmed);
        const resent = resentShare(again, sent);
        return { mac, name, minutes, medianMs, confirmedMs, lowMs, resent };
      })
      .sort((a, b) => b.minutes - a.minutes);
    return { medianMs: median(medians), players };
  }
}
