/**
 * The ad hoc server as a Node process: a PRO ad hoc server on TCP 27312 and
 * an aemu_postoffice relay on TCP 27313, which is what PPSSPP 1.20 and later
 * talk to with relay mode on. Both feed one Hub (hub.ts). Its counters are
 * served as JSON on 127.0.0.1:8888/stats, with a live dashboard of them at
 * 127.0.0.1:8888/ (dashboard.ts, fed by monitor.ts over /events), and how
 * many hunters are where, for anyone, on TCP 27314/status (the Discord bot
 * reads it).
 *
 *   pnpm --filter adhoc-server start
 *
 * In production it runs as one bundled file (pnpm --filter adhoc-server build:
 * dist/server.mjs) under plain Node 26; see deploy/.
 *
 * Settings come from the environment:
 *   HOST              address to listen on (default ::, which takes IPv4 too)
 *   CTL_PORT          PRO ad hoc control port (default 27312)
 *   PO_PORT           aemu_postoffice relay port (default 27313)
 *   STATS_HOST        stats address (default 127.0.0.1)
 *   STATS_PORT        stats port (default 8888; 0 turns it off)
 *   STATUS_PORT       public status port, on HOST (default 27314; 0 turns it off)
 *   HISTORY_FILE      where the dashboard's minute history is kept (default
 *                     $STATE_DIRECTORY/history.jsonl, which systemd sets; none without either)
 *   FLUSH_MS          batch what a connection is sent for this many ms (default 10; 0: each at once)
 *   INTEREST_NEAREST  village ghost interest: full rate from the nearest N peers (default 0: off)
 *   INTEREST_FAR_MS   ... and a packet every this many ms from the others (default 500)
 *   INTEREST_MAX      ... and nothing from those past the nearest N in the same place (default 0: no cap;
 *                     set alone, the nearest N get every packet)
 *   MAX_CONNS         connections in all (default 4000)
 *   MAX_PER_IP        connections from one address (default 256)
 *   MAX_PER_MAC       relay sockets of one player (default 20)
 *   WELCOME           chat line to a Whetstone disc as it logs in, once a day
 *                     per player (default: the Discord link; empty turns it off)
 *   LINK_SECRET       the Discord bot's API secret (api.ts); linking is off without it
 *   LINK_DB           the links' SQLite file (default $STATE_DIRECTORY/links.db,
 *                     which systemd's StateDirectory sets, else links.db), which
 *                     holds the leaderboards' tables too (stats.ts)
 *   DISCORD_APPLICATION_ID  the bot's application, to edit its reply once a
 *                     link is made (none without it)
 */

import { realpathSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { API_PATHS, MAX_BODY, SIGNATURE_HEADER, handleApi, verify } from "./api.js";
import { BOARD_PATHS, handleBoards } from "./boards.js";
import { DASHBOARD_HTML } from "./dashboard.js";
import { type HistoryFile, openHistory } from "./history.js";
import { ALIVE_EVERY, DEFAULT_LIMITS, Hub, type HubOptions, type Link } from "./hub.js";
import { HuntLog } from "./hunts.js";
import { type HunterRow, Linker, type Waiting } from "./link.js";
import { Marks, parseCutoff } from "./marks.js";
import { EventQuests, questDirReader } from "./events.js";
import { DEFAULT_RELEASES_URL, RELEASES_EVERY_MS, Releases, releasesReader } from "./releases.js";
import { Pacts } from "./pacts.js";
import { Souls } from "./souls.js";
import { Live } from "./live.js";
import { Monitor } from "./monitor.js";
import { type Presence, SAMPLE_MS, StatsStore, Tracker } from "./stats.js";
import { SqliteStore } from "./store.js";

export interface ServerOptions extends HubOptions {
  host: string;
  ctlPort: number;
  poPort: number;
  statsHost: string;
  /** Undefined: no stats; 0: any free port. */
  statsPort?: number;
  /** The public status page's port, on `host`. Undefined: none; 0: any free port. */
  statusPort?: number;
  /** What's running, for the stats: a release's commit. */
  release?: string;
  /** The bot's API secret: linking is on only with one. */
  linkSecret?: string;
  /** The links' SQLite file; ":memory:" for none (the default). */
  linkDb?: string;
  /** The bot's application ID, to edit its reply once a link is made. */
  discordAppId?: string;
  /** Accounts that first linked before this (ms) are Early Testers (marks.ts); unset: all so far. */
  earlyTesterUntil?: number;
  /** The folder of event quests to hand out (events.ts), read again every minute; none: no event quests. */
  eventQuestsDir?: string;
  /**
   * The Whetstone site's releases.json (releases.ts), read again every
   * RELEASES_EVERY_MS, to tell older discs a newer release is out; none: no
   * notices.
   */
  releasesUrl?: string;
  /** How often the leaderboards sample who's online (default SAMPLE_MS); 0: never. */
  boardSampleMs?: number;
  /** For the tests: what edits the bot's reply. */
  fetcher?: typeof fetch;
  /** How often the dashboard samples the server (default 1000 ms). */
  sampleMs?: number;
  /** Where the dashboard's minute history is saved (history.ts); undefined: nowhere. */
  historyFile?: string;
  /** A dashboard that stops reading is dropped past this many bytes waiting (default 1 MB). */
  eventsOutLimit?: number;
}

export interface Server {
  hub: Hub;
  /** The leaderboards' store; undefined without linking. */
  stats?: StatsStore;
  /** The dashboard's samples; undefined without stats. */
  monitor?: Monitor;
  ctlPort: number;
  poPort: number;
  statsPort: number;
  statusPort: number;
  close(): Promise<void>;
}

/** The welcome chat line (`WELCOME`): where to find other players. */
export const DEFAULT_WELCOME = "Welcome! Find hunters on Discord: whetstone.vallode.com/link";

/** What the bot's reply becomes once its buttons are pressed in game. */
export function linkedMessage(row: HunterRow) {
  const name = (row.saveName || "your hunter").replace(/[\\*_~`|>]/g, "\\$&");
  return {
    content: `✔ Linked **${name}** to your account. Save your game in Whetstone to keep the link.`,
    embeds: [],
    components: [],
  };
}

/** Edits the bot's reply through the interaction's own webhook: it needs no bot token. */
export function discordEditor(appId: string, fetcher: typeof fetch = fetch) {
  return (waiting: Waiting, row: HunterRow) => {
    const url = `https://discord.com/api/v10/webhooks/${appId}/${waiting.token}/messages/@original`;
    fetcher(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(linkedMessage(row)),
      signal: AbortSignal.timeout(10_000),
    }).then(
      (res) => {
        if (!res.ok) console.warn(`couldn't edit the link's Discord reply: HTTP ${res.status}`);
      },
      (error) =>
        console.warn(`couldn't edit the link's Discord reply: ${(error as Error).message}`),
    );
  };
}

/** A request's body, up to `max` bytes; undefined past that. */
function readBody(req: http.IncomingMessage, max: number): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (part: Buffer) => {
      size += part.length;
      if (size > max) {
        resolve(undefined);
        req.destroy();
      } else parts.push(part);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

/** A connection that won't read what it's sent is dropped past this much. */
const OUT_LIMIT = 1 << 20;

/** What a server-sent events stream writes to. */
export interface EventSink {
  readonly writableLength: number;
  write(chunk: string): unknown;
  destroy(): unknown;
}

/**
 * Sends events down `res`, and drops a reader that has stopped reading once
 * `limit` bytes wait for it (a frozen tunnel, a sleeping laptop), as the
 * relay drops a socket. Returns false once it has.
 */
export function eventSender(res: EventSink, limit = OUT_LIMIT) {
  return (event: string, data: unknown): boolean => {
    if (res.writableLength > limit) {
      res.destroy();
      return false;
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  };
}

/**
 * Samples who's online into the leaderboards every `everyMs`, each sample
 * counting for that long; `known` says whether a hunter is still linked.
 */
export function sampleBoards(
  stats: StatsStore,
  presence: () => Presence[],
  everyMs: number,
  known?: (hunter: string) => boolean,
): ReturnType<typeof setInterval> {
  const tracker = new Tracker(stats, Date.now, everyMs / 1000, known);
  const timer = setInterval(() => {
    try {
      tracker.sample(presence());
    } catch (error) {
      console.error(`leaderboards: ${(error as Error).message}`);
    }
  }, everyMs);
  timer.unref();
  return timer;
}

/**
 * The linker's `linked`: the account's Early Tester, if it's due (marks.ts,
 * given as the link is made), then the bot's reply edited. `marks` is read
 * when a link is made, as it's made after the linker.
 */
export function onLinked(
  marks: () => Marks | undefined,
  edit?: (waiting: Waiting, row: HunterRow) => void,
): (waiting: Waiting, row: HunterRow) => void {
  return (waiting, row) => {
    marks()?.linked(row.discordId, row.linkedAt);
    edit?.(waiting, row);
  };
}

export async function startServer(options: ServerOptions): Promise<Server> {
  let store: SqliteStore | undefined;
  let linker: Linker | undefined;
  let marks: Marks | undefined;
  let statsStore: StatsStore | undefined;
  if (options.linkSecret) {
    store = new SqliteStore(options.linkDb ?? ":memory:");
    statsStore = new StatsStore(options.linkDb ?? ":memory:");
    const links = store;
    const edit = options.discordAppId
      ? discordEditor(options.discordAppId, options.fetcher)
      : undefined;
    const hunts = new HuntLog({ stats: statsStore, known: (id) => !!links.get(id) });
    linker = new Linker({
      store,
      linked: onLinked(() => marks, edit),
      other: (from, payload) => hunts.packet(from, payload),
      // Unlinked or relinked: the old ID's rows move or go, and no open login is it any more.
      replaced: (from, to) => {
        statsStore!.replace(from, to);
        hub.forgetHunter(from);
      },
      log: options.log,
    });
    marks = new Marks({ links, store, earlyTesterUntil: options.earlyTesterUntil });
  }
  let events: EventQuests | undefined;
  let eventsTimer: ReturnType<typeof setInterval> | undefined;
  if (options.eventQuestsDir) {
    const dir = options.eventQuestsDir;
    events = new EventQuests();
    const reload = questDirReader(dir, events);
    reload();
    eventsTimer = setInterval(reload, 60_000);
    eventsTimer.unref?.();
  }
  let releases: Releases | undefined;
  let releasesTimer: ReturnType<typeof setInterval> | undefined;
  if (options.releasesUrl) {
    releases = new Releases();
    const reload = releasesReader(options.releasesUrl, releases, options.log);
    void reload();
    releasesTimer = setInterval(() => void reload(), RELEASES_EVERY_MS);
    releasesTimer.unref?.();
  }
  const hub = new Hub({
    ...options,
    linker,
    marks,
    events: events ?? options.events,
    releases: releases ?? options.releases,
    pacts: new Pacts(),
    souls: new Souls(),
  });
  const live = store && new Live(store, () => hub.linkedOnline());
  let boardTimer: ReturnType<typeof setInterval> | undefined;
  const boardEvery = options.boardSampleMs ?? SAMPLE_MS;
  if (statsStore && store && boardEvery > 0) {
    const links = store;
    boardTimer = sampleBoards(
      statsStore,
      () => hub.linkedPresence(),
      boardEvery,
      (id) => !!links.get(id),
    );
  }
  const sockets = new Set<net.Socket>();
  // Silent connections go (Hub.sweep).
  const sweepTimer = setInterval(() => hub.sweep(), 1000);
  sweepTimer.unref();

  const accept = (kind: "ctl" | "po") => (socket: net.Socket) => {
    sockets.add(socket);
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30_000);
    const link: Link = {
      ip: socket.remoteAddress,
      send(data) {
        if (socket.writableLength > OUT_LIMIT) {
          socket.destroy();
          return;
        }
        socket.write(data);
      },
      close() {
        socket.end();
        socket.destroySoon();
        // One that won't read what's left (a frozen PPSSPP) doesn't stay for its keepalive.
        setTimeout(() => socket.destroy(), 5000).unref();
      },
    };
    hub.open(kind, link);
    socket.on("data", (chunk) => hub.data(link, chunk));
    socket.on("error", () => {});
    socket.on("close", () => {
      sockets.delete(socket);
      hub.closed(link);
    });
  };

  const listen = (server: net.Server | http.Server, port: number, host: string) =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => resolve((server.address() as net.AddressInfo).port));
    });

  const ctl = net.createServer(accept("ctl"));
  const po = net.createServer(accept("po"));
  const ctlPort = await listen(ctl, options.ctlPort, options.host);
  const poPort = await listen(po, options.poPort, options.host);

  let stats: http.Server | undefined;
  let statsPort = 0;
  let monitor: Monitor | undefined;
  let history: HistoryFile | undefined;
  if (options.statsPort !== undefined) {
    const startedAt = Date.now() - process.uptime() * 1000;
    const statsJson = () => ({
      release: options.release,
      ...hub.stats(),
      cpu: process.cpuUsage(),
      rss: process.memoryUsage.rss(),
    });
    const everyMs = options.sampleMs ?? 1000;
    let lastError = "";
    history = options.historyFile
      ? openHistory({
          path: options.historyFile,
          onError(error) {
            // Said once, not every minute; the server goes on without it.
            const text = String(error);
            if (text !== lastError) console.error(`history ${options.historyFile}: ${text}`);
            lastError = text;
          },
        })
      : undefined;
    // The sample reads only totals and counts. The player table walks every
    // connection, so it's built only for an open dashboard, once a sample.
    let halls: ReturnType<typeof hub.counts>["halls"] = [];
    let liveFor = -1;
    let liveCache: ReturnType<typeof readLive> | undefined;
    const readLive = () => {
      const s = hub.stats();
      return {
        users: s.users,
        connections: s.connections,
        groups: s.groups,
        halls,
        totals: s.totals,
        clients: s.clients,
      };
    };
    const live = (at: number) => {
      if (at !== liveFor || !liveCache) {
        liveCache = readLive();
        liveFor = at;
      }
      return liveCache;
    };
    monitor = new Monitor({
      everyMs,
      seed: history?.samples,
      onMinute: (minute) => history?.record(minute),
      read() {
        const s = hub.summary();
        const counts = hub.counts();
        halls = counts.halls;
        const cpu = process.cpuUsage();
        return {
          at: s.at,
          hunters: counts.hunters,
          village: counts.village,
          halls: counts.halls.reduce((n, h) => n + h.hunters, 0),
          connections: s.connections,
          msgsIn: s.totals.msgsIn,
          bytesIn: s.totals.bytesIn,
          bytesOut: s.totals.bytesOut,
          pdpIn: s.totals.pdpIn,
          refused: s.totals.refused,
          cpuMicros: cpu.user + cpu.system,
          rss: process.memoryUsage.rss(),
        };
      },
    });
    monitor.start();

    stats = http.createServer((req, res) => {
      if (req.method !== "GET") {
        res.writeHead(405).end();
        return;
      }
      if (req.url === "/stats") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(statsJson()));
        return;
      }
      if (req.url === "/") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(DASHBOARD_HTML);
        return;
      }
      if (req.url === "/events") {
        // Server-sent events: the history once, then each second's sample.
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
          Connection: "keep-alive",
        });
        const send = eventSender(res, options.eventsOutLimit);
        send("hello", {
          release: options.release,
          startedAt,
          everyMs,
          ...monitor!.history(),
          live: live(Date.now()),
        });
        const unsubscribe = monitor!.subscribe((sample) => {
          if (!send("sample", { sample, live: live(sample.at) })) unsubscribe();
        });
        res.on("close", unsubscribe);
        return;
      }
      res.writeHead(404).end();
    });
    statsPort = await listen(stats, options.statsPort, options.statsHost);
  }

  // Anyone may ask, so it says little and holds few connections, briefly.
  let status: http.Server | undefined;
  let statusPort = 0;
  if (options.statusPort !== undefined) {
    status = http.createServer((req, res) => {
      res.shouldKeepAlive = false;
      const api = API_PATHS.has(req.url ?? "") || BOARD_PATHS.has(req.url ?? "");
      if (req.method === "POST" && linker && api) {
        const path = req.url!;
        readBody(req, MAX_BODY).then(
          (body) => {
            if (body === undefined) return void res.writeHead(413).end();
            const header = req.headers[SIGNATURE_HEADER];
            const signed = verify(
              options.linkSecret!,
              typeof header === "string" ? header : undefined,
              "POST",
              path,
              body,
              Math.floor(Date.now() / 1000),
            );
            if (!signed) {
              // The bot shows any failure as the server not answering: a wrong secret or a clock off.
              options.log?.(`api ${path}: refused, bad signature`);
              return void res.writeHead(401).end();
            }
            const reply = BOARD_PATHS.has(path)
              ? handleBoards(statsStore!, store!, path, body, Date.now())
              : handleApi(linker!, path, body, live, marks);
            if (reply.status >= 400) options.log?.(`api ${path}: ${reply.status}`);
            res.writeHead(reply.status, { "Content-Type": "application/json" });
            res.end(reply.json === undefined ? "" : JSON.stringify(reply.json));
          },
          () => res.writeHead(400).end(),
        );
        return;
      }
      if (req.method !== "GET" || req.url !== "/status") {
        res.writeHead(404).end();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(hub.counts()));
    });
    status.maxConnections = 64;
    status.setTimeout(5000, (socket) => socket.destroy());
    statusPort = await listen(status, options.statusPort, options.host);
  }

  return {
    hub,
    stats: statsStore,
    monitor,
    ctlPort,
    poPort,
    statsPort,
    statusPort,
    async close() {
      for (const socket of sockets) socket.destroy();
      // The minute under way is saved, so a restart loses none of it.
      monitor?.flush();
      monitor?.stop();
      await history?.close();
      stats?.closeAllConnections();
      status?.closeAllConnections();
      await Promise.all(
        [ctl, po, stats, status].map(
          (s) => new Promise<void>((resolve) => (s ? s.close(() => resolve()) : resolve())),
        ),
      );
      clearInterval(sweepTimer);
      if (boardTimer) clearInterval(boardTimer);
      if (eventsTimer) clearInterval(eventsTimer);
      if (releasesTimer) clearInterval(releasesTimer);
      store?.close();
      statsStore?.close();
    },
  };
}

function fromEnv(): ServerOptions {
  const env = process.env;
  const max = Number(env.INTEREST_MAX ?? 0);
  const nearest = Number(env.INTEREST_NEAREST ?? 0) || max;
  return {
    host: env.HOST ?? "::",
    ctlPort: Number(env.CTL_PORT ?? 27312),
    poPort: Number(env.PO_PORT ?? 27313),
    statsHost: env.STATS_HOST ?? "127.0.0.1",
    statsPort: env.STATS_PORT === "0" ? undefined : Number(env.STATS_PORT ?? 8888),
    statusPort: env.STATUS_PORT === "0" ? undefined : Number(env.STATUS_PORT ?? 27314),
    historyFile:
      env.HISTORY_FILE ??
      (env.STATE_DIRECTORY ? join(env.STATE_DIRECTORY.split(":")[0]!, "history.jsonl") : undefined),
    // deploy/receive.sh puts each release in a directory named after its commit.
    release: basename(dirname(realpathSync(process.argv[1]!))),
    flushMs: Number(env.FLUSH_MS ?? 10),
    aliveEvery: ALIVE_EVERY,
    limits: {
      conns: Number(env.MAX_CONNS ?? DEFAULT_LIMITS.conns),
      perIp: Number(env.MAX_PER_IP ?? DEFAULT_LIMITS.perIp),
      perMac: Number(env.MAX_PER_MAC ?? DEFAULT_LIMITS.perMac),
    },
    interest:
      nearest > 0
        ? {
            nearest,
            farEveryMs: Number(env.INTEREST_FAR_MS ?? 500),
            max: max > 0 ? max : undefined,
          }
        : undefined,
    welcome: (env.WELCOME ?? DEFAULT_WELCOME) || undefined,
    linkSecret: env.LINK_SECRET || undefined,
    linkDb:
      env.LINK_DB ??
      (env.STATE_DIRECTORY ? join(env.STATE_DIRECTORY.split(":")[0]!, "links.db") : "links.db"),
    discordAppId: env.DISCORD_APPLICATION_ID || undefined,
    earlyTesterUntil: parseCutoff(env.EARLY_TESTER_UNTIL),
    eventQuestsDir: env.EVENT_QUESTS_DIR || undefined,
    // Empty: no release notices.
    releasesUrl: (env.RELEASES_URL ?? DEFAULT_RELEASES_URL) || undefined,
  };
}

// Run as the entry point (tsx src/server.ts, or node server.mjs through the release symlink).
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const options = { ...fromEnv(), log: (line: string) => console.log(line) };
  const server = await startServer(options);
  console.log(
    `ad hoc server on ${options.host}: control ${server.ctlPort}, relay ${server.poPort}` +
      (server.statsPort ? `; stats on http://${options.statsHost}:${server.statsPort}/stats` : "") +
      (server.statusPort ? `; status on port ${server.statusPort}` : ""),
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => void server.close().then(() => process.exit(0)));
  }
}
