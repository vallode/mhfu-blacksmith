/**
 * What the server does by the clock. Started only once it has all it goes on
 * with, so an heir looks at nothing before it has what the last server had.
 */
import type net from "node:net";
import { BACKUP_CHECK_MS } from "../backup.js";
import type { Hub } from "../hub.js";
import { LATENCY_EVERY_MS } from "../latency.js";
import { RELEASES_EVERY_MS } from "../releases.js";
import type { openStateFile } from "../state-file.js";
import type { Presence, Tracker } from "../stats.js";
import type { Context } from "./context.js";
import type { Monitoring } from "./monitoring.js";
import { answers, CHECK_EVERY_MS } from "./self-check.js";

/** How often the event quests' folder is read again. */
const EVENTS_EVERY_MS = 60_000;
/** How often silent connections are looked for. */
const SWEEP_EVERY_MS = 1000;

/** Samples who's online into the leaderboards, as often as `tracker` counts a sample for. */
export function sampleBoards(
  tracker: Tracker,
  presence: () => Presence[],
  hub: Pick<Hub, "failed">,
): ReturnType<typeof setInterval> {
  const timer = setInterval(() => {
    try {
      tracker.sample(presence());
    } catch (error) {
      hub.failed(error, undefined, "leaderboards");
    }
  }, tracker.everyS * 1000);
  timer.unref();
  return timer;
}

export class Timers {
  private readonly running: ReturnType<typeof setInterval>[] = [];
  private stopped = false;
  /** The first reading of the event quests, under way once these have started. */
  eventsRead: Promise<void> | undefined;

  constructor(
    private readonly context: Context,
    private readonly monitoring?: Monitoring,
    private readonly saved?: ReturnType<typeof openStateFile>,
  ) {}

  private every(ms: number, run: () => void): void {
    const timer = setInterval(run, ms);
    timer.unref();
    this.running.push(timer);
  }

  start(): void {
    const {
      options,
      hub,
      pacts,
      quests,
      kept,
      events,
      releases,
      tracker,
      backups,
      pings,
      alerts,
      peers,
      ports,
      sockets,
    } = this.context;
    if (events) {
      this.eventsRead = events.reload();
      this.every(EVENTS_EVERY_MS, () => void events.reload());
    }
    if (releases) {
      void releases.reload();
      this.every(RELEASES_EVERY_MS, () => void releases.reload());
    }
    // Silent connections go (Hub.sweep).
    this.every(SWEEP_EVERY_MS, () => {
      hub.sweep();
      pacts.sweep();
      quests.sweep();
      kept?.days.tick(hub.online());
    });
    if (kept) {
      kept.days
        .readPast((day) => kept.records.day("players", day))
        .catch((error) => hub.failed(error, undefined, "unique players"));
      this.every(options.latencyMs ?? LATENCY_EVERY_MS, () => {
        pings.sampleLatency(kept).catch((error) => hub.failed(error, undefined, "latency"));
      });
    }
    // Of use to this server's alerts, or the home's (monitoring.ts).
    if (alerts || peers) {
      const ms = options.checkMs ?? CHECK_EVERY_MS;
      const check = async (name: string, server: net.Server) => {
        const answered = await answers(server, ms / 3);
        // One under way as the ports are handed over, or closed, says nothing of them.
        if (!this.stopped) ports.add(name, answered);
      };
      this.every(ms, () => {
        for (const [name, server] of [
          ["control", sockets.ctl],
          ["relay", sockets.po],
        ] as const)
          check(name, server).catch((error) => hub.failed(error, undefined, "port check"));
      });
    }
    this.monitoring?.monitor.start();
    if (tracker) this.running.push(sampleBoards(tracker, () => hub.linkedPresence(), hub));
    this.saved?.start();
    if (backups) {
      void backups.tick();
      this.every(BACKUP_CHECK_MS, () => void backups.tick());
    }
  }

  stop(): void {
    this.stopped = true;
    this.monitoring?.stop();
    this.saved?.stop();
    for (const timer of this.running) clearInterval(timer);
  }
}
