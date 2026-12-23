/**
 * Each player's round trip over time, for choosing where the server stands:
 * once a minute, a line a player online (records.ts, latency-<day>.jsonl),
 * from what the kernel measures on their connections (ping.ts, `ss`, as for
 * Mossie's /ping). A line has no address: the log's login lines have it, by
 * MAC. Without `ss` (macOS) there are none.
 */

import { type Peer, type TcpInfo, peerKey, summarise } from "./ping.js";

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
  /** The busiest connection's smoothed round trip, how much it varies, and the lowest of any lately. */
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

const median = (values: number[]) =>
  values.length ? values.sort((a, b) => a - b)[values.length >> 1]! : 0;

/** Lines added up: each player's typical round trip, and everyone's, each player counting once. */
export class LatencySummary {
  private players = new Map<
    string,
    { name: string; ms: number[]; lowMs: number; sent: number; again: number }
  >();

  add(line: LatencyLine): void {
    let p = this.players.get(line.mac);
    if (!p)
      this.players.set(line.mac, (p = { name: "", ms: [], lowMs: Infinity, sent: 0, again: 0 }));
    p.name = line.name;
    p.ms.push(line.ms);
    p.lowMs = Math.min(p.lowMs, line.lowMs);
    p.sent += line.sent;
    p.again += line.again;
  }

  result() {
    const players = [...this.players]
      .map(([mac, p]) => ({
        mac,
        name: p.name,
        minutes: p.ms.length,
        medianMs: median(p.ms),
        lowMs: p.lowMs,
        resent: p.sent ? Math.round((p.again / p.sent) * 10_000) / 10_000 : 0,
      }))
      .sort((a, b) => b.minutes - a.minutes);
    return { medianMs: median(players.map((p) => p.medianMs)), players };
  }
}
