/**
 * What the dashboard shows of the server: a sample each second (monitor.ts),
 * which the alerts and the other servers take too, and the state it's in now.
 */
import { monitorEventLoopDelay } from "node:perf_hooks";
import { READS, STATE_VERSION } from "../handover.js";
import { type HistoryFile, openHistory } from "../history.js";
import { MinuteDelay } from "../lag.js";
import { Monitor, type Reading } from "../monitor.js";
import { WIRE_VERSION } from "../peer-wire.js";
import { HOME, type PeerStats } from "../peers.js";
import { PlayerReport, SeenReport } from "../servers.js";
import { type DayOf, type UniqueView, uniqueView } from "../unique.js";
import type { LiveView } from "../dashboard/events.js";
import type { ClientStats, Hub } from "../hub.js";
import type { Context } from "./context.js";

/** The event loop delay histogram's resolution (ms), which every reading includes. */
const LAG_RESOLUTION_MS = 10;
/** How often the players of the kept days are counted for an open dashboard. */
const UNIQUE_EVERY_MS = 5000;

/** The event loop's delay, since the last reading and over the minute. */
class Lag {
  private readonly second = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
  // Its own histogram: the other starts over each second.
  private readonly minute = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
  private readonly minuteDelay = new MinuteDelay(this.minute);

  constructor() {
    this.second.enable();
    this.minute.enable();
  }

  /** Since the last call. */
  read() {
    const { second } = this;
    const lagMs = Math.max(second.max / 1e6 - LAG_RESOLUTION_MS, 0);
    // No reading yet: the mean isn't a number.
    const lagMeanMs = second.count ? Math.max(second.mean / 1e6 - LAG_RESOLUTION_MS, 0) : undefined;
    second.reset();
    return { lagMs, lagMeanMs };
  }

  p99(at: number): number | undefined {
    const p99 = this.minuteDelay.p99(at);
    return p99 === undefined ? undefined : Math.max(p99 / 1e6 - LAG_RESOLUTION_MS, 0);
  }

  disable(): void {
    this.second.disable();
    this.minute.disable();
  }
}

export class Monitoring {
  readonly startedAt = Date.now() - process.uptime() * 1000;
  readonly everyMs: number;
  /** Where the minutes are saved; undefined: nowhere. */
  readonly history?: HistoryFile;
  readonly monitor: Monitor;
  private readonly lag: Lag;
  /** Who is where, as the last sample has it. */
  private counts: ReturnType<Context["hub"]["counts"]> | undefined;
  private liveFor = -1;
  private liveCache: ReturnType<Monitoring["readLive"]> | undefined;
  private unique: { at: number; view: UniqueView } | undefined;

  constructor(private readonly context: Context) {
    const { options, heir, onHistoryError } = context;
    this.everyMs = options.sampleMs ?? 1000;
    if (options.historyFile)
      this.history = openHistory({
        path: options.historyFile,
        resume: heir,
        onError: onHistoryError,
      });
    this.lag = new Lag();
    this.monitor = new Monitor({
      everyMs: this.everyMs,
      seed: this.history?.samples,
      onMinute: (minute) => this.history?.record(minute),
      read: () => this.read(),
    });
    this.feedAlerts();
    this.feedPeers();
  }

  stop(): void {
    this.monitor.stop();
    this.lag.disable();
  }

  /**
   * What /stats serves. deploy/release.sh judges a new release by it: by when this process
   * started, what of the totals was the last one's (null: it took over from none), and whether
   * it could take over from that one and link with the others.
   */
  statsJson() {
    return {
      release: this.context.options.release,
      startedAt: this.startedAt,
      inherited: this.context.hub.inherited ?? null,
      stateVersion: STATE_VERSION,
      stateReads: READS,
      wireVersion: WIRE_VERSION,
      ...this.hubStats(),
      peers: this.context.peers?.stats(),
      cpu: process.cpuUsage(),
      rss: process.memoryUsage.rss(),
    };
  }

  /**
   * The state the server is in, for the sample of `at`. The sample reads only totals and counts:
   * this walks every connection, so it's built only for an open dashboard, once a sample.
   */
  live(at: number) {
    if (at !== this.liveFor || !this.liveCache) {
      this.liveCache = this.readLive();
      this.liveFor = at;
    }
    return this.liveCache;
  }

  /** With what the other servers say of their players. */
  private hubStats() {
    const s = this.context.hub.stats();
    this.own(s.clients);
    this.context.servers?.complete(s.clients);
    return s;
  }

  /** With this server's players' pings, which aren't the hub's to know. */
  private own(clients: Record<string, ClientStats>): Record<string, ClientStats> {
    const { pings } = this.context;
    for (const [mac, c] of Object.entries(clients)) {
      if (c.server !== undefined) continue;
      const ping = pings.of(mac);
      if (ping) c.ping = ping;
    }
    return clients;
  }

  private readLive(): LiveView & { totals: ReturnType<Hub["stats"]>["totals"] } {
    const { options, peers, servers } = this.context;
    const s = this.hubStats();
    const links = peers?.stats() ?? [];
    return {
      at: s.at,
      users: s.users,
      connections: s.connections,
      groups: s.groups,
      hunters: this.counts?.hunters,
      village: this.counts?.village,
      halls: this.counts?.halls ?? [],
      totals: s.totals,
      clients: s.clients,
      servers: servers?.view(links, { release: options.release, startedAt: this.startedAt }),
      links: servers?.links(links),
      unique: this.uniqueNow(links),
    };
  }

  private readonly dayOn: DayOf = (day) => this.context.kept?.days.dayOn(day);

  /** It changes slowly, and goes over every player of 30 days: not each second. */
  private uniqueNow(links: PeerStats[]): UniqueView {
    const now = Date.now();
    if (!this.unique || now - this.unique.at >= UNIQUE_EVERY_MS) {
      const own = (day: string) => this.dayOn(day)?.macs;
      const all = this.context.servers?.playersOf(links, own) ?? new Map([[HOME, own]]);
      const days = this.context.servers?.daysOf(links, this.dayOn) ?? [this.dayOn];
      this.unique = { at: now, view: uniqueView(all, days, now) };
    }
    return this.unique.view;
  }

  private read(): Reading {
    const { hub, pings } = this.context;
    const { lagMs, lagMeanMs } = this.lag.read();
    const s = hub.summary();
    const lagP99Ms = this.lag.p99(s.at);
    const { all: counts, own } = hub.countsBoth();
    const inHalls = (c: typeof own) => c.halls.reduce((n, h) => n + h.hunters, 0);
    const ping = pings.now(s.at, own.hunters);
    this.counts = counts;
    const cpu = process.cpuUsage();
    return {
      at: s.at,
      hunters: counts.hunters,
      village: counts.village,
      halls: inHalls(counts),
      ownHunters: own.hunters,
      ownVillage: own.village,
      ownHalls: inHalls(own),
      connections: s.connections,
      msgsIn: s.totals.msgsIn,
      bytesIn: s.totals.bytesIn,
      bytesOut: s.totals.bytesOut,
      pdpIn: s.totals.pdpIn,
      refused: s.totals.refused,
      cpuMicros: cpu.user + cpu.system,
      rss: process.memoryUsage.rss(),
      errors: s.totals.errors,
      logins: s.totals.logins,
      logouts: s.totals.logouts,
      lagMs,
      lagMeanMs,
      lagP99Ms,
      pingMs: ping?.ms,
      pinged: ping?.players,
    };
  }

  private feedAlerts(): void {
    const { alerts, ports, servers, peers } = this.context;
    if (!alerts) return;
    this.monitor.subscribe((sample) => {
      alerts.sample(sample);
      alerts.memory(sample.rss, servers?.shortName());
      alerts.ports(ports.states, servers?.shortName());
      if (!servers) return;
      const links = servers.links(peers!.stats());
      alerts.links(links.map((l) => ({ name: servers.linkName(l), connected: l.connected })));
    });
    // The others' too: only the home has a webhook.
    servers?.subscribe((id, sample, states) => {
      alerts.memory(sample.rss, servers.shortName(id));
      alerts.ports(states, servers.shortName(id));
    });
  }

  private feedPeers(): void {
    const { hub, options, peers, ports } = this.context;
    if (!peers) return;
    const report = new PlayerReport(() => this.own(hub.ownClients()));
    const seen = new SeenReport(this.dayOn);
    this.monitor.subscribe((sample) =>
      peers.sendFigures(() => ({
        release: options.release,
        startedAt: this.startedAt,
        sample,
        links: peers.stats(),
        ports: ports.states,
        players: report.take(sample.at),
        seen: seen.take(sample.at),
      })),
    );
  }
}
