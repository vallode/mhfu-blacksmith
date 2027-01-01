/** The players' round trips, from the kernel's own figures (ping.ts). */
import type net from "node:net";
import type { Hub } from "../hub.js";
import { LATENCY_EVERY_MS } from "../latency.js";
import {
  averagePing,
  type Peer,
  type PingFigures,
  readTcpInfo,
  summarise,
  type TcpInfo,
} from "../ping.js";
import type { Kept } from "./kept.js";
import type { Sockets } from "./sockets.js";

/**
 * How often the average ping is read, dashboard open or not: starting `ss` holds the event loop
 * up for some 4 ms. Longer than LATENCY_EVERY_MS, so where there's a latency log its readings,
 * which count as these too, are the only ones after the first.
 */
const PING_EVERY_MS = LATENCY_EVERY_MS * 1.5;

export class Pings {
  /** The players' average round trip as last read, for the dashboard and /status, and when that reading started. */
  private average: ReturnType<typeof averagePing>;
  private pingAt = -Infinity;
  /** Each player's figures at that reading, by MAC. */
  private figures = new Map<string, PingFigures>();
  private reading: ReturnType<typeof readTcpInfo> | undefined;

  constructor(
    private readonly hub: Hub,
    private readonly sockets: Sockets,
    /** For the tests: what reads the kernel's figures. */
    private readonly read?: typeof readTcpInfo,
  ) {}

  /** The kernel's view of the players' connections, on both ports; asked for again meanwhile, the same reading. */
  tcpInfo() {
    const { ctl, po } = this.sockets;
    return (this.reading ??= (this.read ?? readTcpInfo)(
      [ctl, po].map((server) => (server.address() as net.AddressInfo).port),
    ).finally(() => (this.reading = undefined)));
  }

  private playerPeers() {
    return this.hub.playerLinks().map((p) => ({ ...p, peers: this.sockets.peersOf(p.links) }));
  }

  private async sample(): Promise<void> {
    const info = await this.tcpInfo();
    this.took(this.playerPeers(), info);
  }

  private took(players: { mac: string; peers: Peer[] }[], info: Map<string, TcpInfo>): void {
    this.average = averagePing(players, info);
    this.figures = new Map(
      players.flatMap(({ mac, peers }) => {
        const figures = summarise(peers, info);
        return figures ? [[mac, figures] as const] : [];
      }),
    );
  }

  /** A player's round trip as last read; undefined before they were there for one. */
  of(mac: string): PingFigures | undefined {
    return this.figures.get(mac);
  }

  /**
   * The average ping of this server's players for a sample or /status at
   * `at`, read again when it's due: at once when the first hunter logs in or
   * this process takes over. After that the latency log's readings do, where
   * there is one.
   */
  now(at: number, hunters: number): ReturnType<typeof averagePing> {
    if (!hunters) {
      this.average = undefined;
      this.figures.clear();
      this.pingAt = -Infinity;
    } else if (at - this.pingAt >= PING_EVERY_MS) {
      this.pingAt = at;
      this.sample().catch((error) => this.hub.failed(error, undefined, "ping"));
    }
    return this.average;
  }

  /** Adds everyone's round trips to the latency log. */
  async sampleLatency({ latency, records }: Kept): Promise<void> {
    if (!this.hub.counts(true).hunters) return;
    this.pingAt = Date.now();
    const info = await this.tcpInfo();
    const players = this.playerPeers();
    this.took(players, info);
    const at = Date.now();
    for (const line of latency.sample(at, players, info)) records.add("latency", at, line);
  }
}
