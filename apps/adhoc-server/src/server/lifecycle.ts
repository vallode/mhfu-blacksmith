/**
 * How a server begins and ends: from nothing or as the heir of the last one
 * (handover.ts), and by handing over to the next or closing for good. The
 * order of what each does is the point of it.
 */
import { readFileSync, rmSync } from "node:fs";
import type http from "node:http";
import type net from "node:net";
import { readQuestDir } from "../events.js";
import {
  type Heir,
  type ListenerName,
  type PartName,
  type Parts,
  type Successor,
  stopReading,
  takeOver,
} from "../handover.js";
import { openStateFile } from "../state-file.js";
import type { Context } from "./context.js";
import type { Monitoring } from "./monitoring.js";
import { Timers } from "./timers.js";

/** The parts only the server's timers feed: with those stopped, they're handed on before the players' pause. */
const TIMED = new Set<PartName>([
  ...(["tracker", "monitor", "releases", "log", "alerts"] as const),
  // The other servers' figures, too: what comes of them after that is let go.
  "servers",
]);

/**
 * A handover waits this long for what connections were sent to leave this
 * process: at once, but for one that has stopped reading, which is dropped.
 */
const DRAIN_MS = 300;

/** What a crash left (main's uncaughtException), and the file gone, so it's said once. */
function takeCrash(path: string): string | undefined {
  try {
    const text = readFileSync(path, "utf8");
    rmSync(path, { force: true });
    return text.trim() || undefined;
  } catch {
    return undefined;
  }
}

/** The servers' own HTTP ports, if they're on. */
export interface HttpPorts {
  stats?: http.Server;
  status?: http.Server;
}

export class Lifecycle {
  private readonly listeners: Record<ListenerName, net.Server | undefined>;
  /** What's handed over, and saved for a cold start, by name. */
  private readonly parts: Parts;
  private readonly partNames: PartName[];
  private readonly saved: ReturnType<typeof openStateFile> | undefined;
  private readonly timers: Timers;

  constructor(
    private readonly context: Context,
    private readonly http: HttpPorts,
    private readonly monitoring?: Monitoring,
  ) {
    const { options, sockets, kept, linking } = context;
    this.listeners = { ctl: sockets.ctl, po: sockets.po, stats: http.stats, status: http.status };
    this.parts = {
      pacts: context.pacts,
      souls: context.souls,
      quests: context.quests,
      linker: linking?.linker,
      tracker: context.tracker,
      monitor: monitoring?.monitor,
      releases: context.releases?.known,
      log: context.book,
      days: kept?.days,
      latency: kept?.latency,
      records: kept?.records,
      peers: context.peers,
      servers: context.servers,
      alerts: context.alerts,
    };
    this.partNames = Object.keys(this.parts) as PartName[];
    // An heir has the parts' states handed to it, and writes the file once it goes on with them.
    this.saved =
      options.stateFile !== undefined
        ? openStateFile({ path: options.stateFile, parts: this.parts, log: context.log })
        : undefined;
    this.timers = new Timers(context, monitoring, this.saved);
  }

  /** Goes on as the server that started this process, or from what's on disk. */
  async begin(): Promise<void> {
    if (this.context.heir) await takeOver(this.asHeir());
    else this.coldStart();
    // Before anyone new comes, so nobody is told there are none.
    await this.timers.eventsRead;
  }

  private coldStart(): void {
    const { options, log, kept, alerts } = this.context;
    kept?.days.resume();
    const taken = this.saved?.load() ?? [];
    if (taken.length) log(`went on from the saved state: ${taken.join(", ")}`);
    const crash = options.crashFile ? takeCrash(options.crashFile) : undefined;
    if (crash) log(`the last process crashed: ${crash}`, "error");
    alerts?.started(options.release, crash);
    this.timers.start();
  }

  private asHeir(): Heir {
    const { hub, kept, log, peers, sockets } = this.context;
    const { parts, partNames, listeners } = this;
    return {
      restore: (state, partStates, handed) => {
        const links = handed.map((socket) =>
          socket ? sockets.linkOf(socket) : { send() {}, close() {} },
        );
        // First, for what the hub may say to the others as it goes on.
        if (partStates.peers) peers?.takeOver(partStates.peers);
        hub.takeOver(state.hub, links);
        for (const name of partNames)
          if (name !== "peers" && partStates[name])
            parts[name]?.takeOver(partStates[name] as never);
        handed.forEach((socket, k) => {
          if (socket && !socket.destroyed) sockets.wire(socket, links[k]!);
          else hub.closed(links[k]!, "lost in the handover");
        });
        this.readEventsNow();
        this.timers.start();
        log(
          `took over from ${state.release ?? "?"}: ${handed.length} connections, ` +
            `${hub.counts().hunters} hunters, in ${Date.now() - state.at} ms`,
        );
        void this.monitoring?.history?.trim();
        // A release from before the records hands no day over; one before that may have saved it.
        if (!partStates.days) kept?.days.resume();
        kept?.records.go();
      },
      listener: (name, server, accepted) => {
        const mine = listeners[name];
        if (!mine) {
          for (const socket of accepted) socket.destroy();
          server.close();
          return;
        }
        // Listening on the same handle, the one that came with it accepts nothing more.
        mine.listen(server, () => {
          for (const socket of accepted) if (!socket.destroyed) mine.emit("connection", socket);
        });
      },
    };
  }

  /**
   * An heir's players go on at once, and may ask for the event quests before the first reload
   * has them, so it reads them here too, in the pause. That reload says what they are, or why not.
   */
  private readEventsNow(): void {
    const { options, events } = this.context;
    if (!options.eventQuestsDir) return;
    try {
      events!.quests.set(readQuestDir(options.eventQuestsDir).quests);
    } catch {
      // As above.
    }
  }

  /**
   * Hands every connection, listening socket and all it knows to `to`. If that fails, what a cold
   * start takes up goes to disk before it throws.
   */
  async handOver(to: Successor): Promise<void> {
    try {
      await this.handOn(to);
    } catch (error) {
      // First the next server, which may only be late: once it has taken over it writes these files too.
      to.stop();
      // Nothing's left to go on with: what a cold start takes up goes to disk.
      await this.keepOnDisk();
      throw error;
    }
    this.closeStores();
  }

  private async handOn(to: Successor): Promise<void> {
    const { options, hub, kept, servers, peers, backups, sockets } = this.context;
    // What can go first does, with the game still going on.
    this.timers.stop();
    await this.saved?.settled();
    await this.monitoring?.history?.close();
    await servers?.close();
    await kept?.records.hold();
    await backups?.settled();
    await Promise.all(this.sendParts(to, true));
    await this.sendListeners(to);

    // Now everyone's pause begins: nothing more is read, and what they were sent goes out.
    const at = Date.now();
    // What the other servers still have to say, they say to the next one.
    peers?.stop();
    await this.drain(at);
    const { state, links } = hub.handOver();
    // Not awaited one by one: Node sends them in order.
    const sent = this.sendParts(to, false);
    sent.push(to.send({ type: "state", state: { hub: state, release: options.release, at } }));
    for (const link of links) {
      const socket = sockets.open.get(link);
      const whole = socket && !socket.destroyed && !socket.writableEnded;
      // Gone, or it has stopped reading: the next server tells the others.
      if (!whole || socket.writableLength > 0) socket?.destroy();
      sent.push(to.send({ type: "conn" }, socket?.destroyed ? undefined : socket));
    }
    await Promise.all(sent);
    await to.taken();
  }

  private sendParts(to: Successor, timed: boolean) {
    return this.partNames.flatMap((name) => {
      const part = TIMED.has(name) === timed ? this.parts[name] : undefined;
      return part ? [to.send({ type: "part", name, state: part.handOver() })] : [];
    });
  }

  private async sendListeners(to: Successor): Promise<void> {
    const open = Object.entries(this.listeners).filter(([, server]) => server);
    await Promise.all(
      open.map(([name, server]) =>
        to.send({ type: "listener", name: name as ListenerName }, server),
      ),
    );
    await to.listensOn(open.length);
    for (const [, server] of open) server!.close();
    // Whoever is asking for something asks the next server again; an open dashboard by itself.
    this.dropHttp();
  }

  /** Reads no connection any more, and sees what each was sent off, for DRAIN_MS from `at`. */
  private async drain(at: number): Promise<void> {
    const { hub, sockets } = this.context;
    for (const [link, socket] of sockets.open) {
      const rest = stopReading(socket);
      if (rest) hub.data(link, rest);
    }
    hub.flushAll();
    // One the hub has closed isn't handed over, so its last bytes can take their time.
    const sending = (s: net.Socket) => s.writableLength > 0 && !s.writableEnded;
    while (Date.now() - at < DRAIN_MS && [...sockets.open.values()].some(sending)) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      hub.flushAll();
    }
  }

  /**
   * After a handover that failed, before the process goes: the parts' states
   * (state-file.ts), today's players, and the records held back for the next
   * server. Never throws, so the handover's own failure is what's said.
   */
  private async keepOnDisk(): Promise<void> {
    const { kept, log } = this.context;
    const { saved } = this;
    const tried = async (run: () => unknown) => {
      try {
        await run();
      } catch (error) {
        log(`handover: couldn't save: ${(error as Error).message}`, "error");
      }
    };
    await tried(() => {
      saved?.save();
      // One of the timer's still being written gives way to it.
      return saved?.settled();
    });
    await tried(() => kept?.days.save());
    await tried(() => {
      kept?.records.go();
      return kept?.records.flush();
    });
  }

  async close(): Promise<void> {
    const { hub, pacts, quests, kept, servers, peers, backups, sockets } = this.context;
    // First, while the groups are whole: their sockets' ends empty them, and their rounds go.
    pacts.sweep();
    this.saved?.save();
    // Before their ends too, or the log says each lost their connection.
    quests.close();
    // The others wait for this server a while: it may be back (a restart).
    peers?.stop();
    for (const socket of sockets.open.values()) socket.destroy();
    // Now, not as each socket says so, which may be after the log's last line is written.
    for (const link of [...sockets.open.keys()]) hub.closed(link, "the server stopped");
    // The minute under way is saved, so a restart loses none of it.
    this.monitoring?.monitor.flush();
    this.timers.stop();
    await this.saved?.settled();
    await this.monitoring?.history?.close();
    await servers?.stop();
    this.dropHttp();
    await Promise.all(
      Object.values(this.listeners).map(
        (s) => new Promise<void>((resolve) => (s ? s.close(() => resolve()) : resolve())),
      ),
    );
    // Everyone's logout is in the log by now.
    kept?.days.save();
    await kept?.records.close();
    await backups?.settled();
    this.closeStores();
  }

  private dropHttp(): void {
    this.http.stats?.closeAllConnections();
    this.http.status?.closeAllConnections();
  }

  private closeStores(): void {
    this.context.linking?.store.close();
    this.context.linking?.stats.close();
  }
}
