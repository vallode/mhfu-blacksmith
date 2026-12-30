/**
 * The ad hoc server as a Node process: a PRO ad hoc server on TCP 27312 and
 * an aemu_postoffice relay on TCP 27313, which is what PPSSPP 1.20 and later
 * talk to with relay mode on. Both feed one Hub (hub.ts). Its counters are
 * served as JSON on 127.0.0.1:8888/stats, with a live dashboard of them at
 * 127.0.0.1:8888/ (dashboard.ts, fed by monitor.ts over /events), and how
 * many hunters are where, for anyone, on TCP 27314/status (Mossie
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
 *   STATE_FILE        where pact rounds, Soullink and waiting links are saved for a crash or
 *                     restart (state-file.ts; default $STATE_DIRECTORY/state.bin; none without either)
 *   RECORDS_DIR       where the log, players' round trips and each day's players are kept for
 *                     30 days (records.ts; default $STATE_DIRECTORY/records; none without either)
 *   FLUSH_MS          batch what a connection is sent within this many ms of the last (default 3; 0: each at once)
 *   INTEREST_NEAREST  village ghost interest: full rate from the nearest N peers (default 0: off)
 *   INTEREST_FAR_MS   ... and a packet every this many ms from the others (default 500)
 *   INTEREST_MAX      ... and nothing from those past the nearest N in the same place (default 0: no cap;
 *                     set alone, the nearest N get every packet)
 *   MAX_CONNS         connections in all (default 4000)
 *   MAX_PER_IP        connections from one address (default 256)
 *   MAX_PER_MAC       relay sockets of one player (default 20)
 *   WELCOME           chat line to a Whetstone disc as it logs in, once a day
 *                     per player (default: the Discord link; empty turns it off)
 *   RELAY_HELP        chat line to a Whetstone disc in a group with no relay socket, once an
 *                     hour per player (default: what to set in PPSSPP; empty turns it off)
 *   LINK_SECRET       Mossie's API secret (api.ts); linking is off without it
 *   LINK_DB           the links' SQLite file (default $STATE_DIRECTORY/links.db,
 *                     which systemd's StateDirectory sets, else links.db), which
 *                     holds the leaderboards' tables too (stats.ts)
 *   BACKUP_URL        where the hourly copy of LINK_DB (backup.ts, in $STATE_DIRECTORY/backups) is
 *                     sent too: Mossie's https://<worker>/backup (none without it)
 *   DISCORD_APPLICATION_ID  the bot's application, to edit its reply once a
 *                     link is made (none without it)
 *   RUNTIME_DIRECTORY where the PID file and control socket go, which systemd sets;
 *                     without it the server can't hand over (handover.ts)
 *   SERVER_ID         this server's number among linked ones (peers.ts): 0, the default, is the home
 *   PEER_SECRET       the linked servers' shared key; without it there's only this server
 *   PEERS             where the servers with lower numbers are: 0=host,1=host:port
 *   PEER_PORT         where those with higher ones connect, on HOST (default 27315)
 *   SERVER_NAMES      what the dashboard and alerts call the servers (default
 *                     DEFAULT_SERVER_NAMES in servers.ts): "0=EU Germany @Europe/Berlin",
 *                     short, then whole, then the time zone
 *   ALERT_WEBHOOK     a Discord webhook to post alerts to (alerts.ts); none without it
 *   CRASH_FILE        where a crash leaves its stack for the next start to report
 *                     (default $STATE_DIRECTORY/crash.txt; none without either)
 *
 * `reload` as the first argument asks the running server to hand over to a new
 * process instead, with these settings: nobody is dropped. Addresses and ports
 * are the exception: the listening sockets go along as they are.
 */

import { readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { basename, dirname, join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { Alerts, webhookPoster } from "./alerts.js";
import {
  API_PATHS,
  MAX_BODY,
  Replays,
  SIGNATURE_HEADER,
  handleApi,
  verify,
  type ApiReply,
} from "./api.js";
import { BACKUP_CHECK_MS, Backups } from "./backup.js";
import {
  averagePing,
  handlePing,
  PING_PATH,
  publicPing,
  readTcpInfo,
  summarise,
  type PingParts,
} from "./ping.js";
import { BOARD_PATHS, handleBoards } from "./boards.js";
import { DASHBOARD_HTML } from "./dashboard.js";
import { Days } from "./days.js";
import {
  type Heir,
  type ListenerName,
  type PartName,
  type Parts,
  type ReloadReply,
  Successor,
  askReload,
  isHeir,
  listenForReload,
  sayRunning,
  stopReading,
  takeOver,
  writePidFile,
} from "./handover.js";
import { type HistoryFile, openHistory } from "./history.js";
import { openStateFile } from "./state-file.js";
import { ALIVE_EVERY, DEFAULT_LIMITS, Hub, type HubOptions, type Link } from "./hub.js";
import { HuntLog } from "./hunts.js";
import { MinuteDelay } from "./lag.js";
import { LATENCY_EVERY_MS, Latency } from "./latency.js";
import { addressKey, type HunterRow, Linker, type Waiting } from "./link.js";
import { Names } from "./names.js";
import {
  DEFAULT_EARLY_TESTER_UNTIL,
  Marks,
  parseCutoff,
  parseTeam,
  type TeamEntry,
} from "./marks.js";
import { EventQuests, questDirReaderAsync, readQuestDir } from "./events.js";
import { DEFAULT_RELEASES_URL, RELEASES_EVERY_MS, Releases, releasesReader } from "./releases.js";
import { Pacts } from "./pacts.js";
import { QuestLog } from "./quest-log.js";
import { Souls } from "./souls.js";
import { Live } from "./live.js";
import { type Level, LogBook } from "./logbook.js";
import { Monitor } from "./monitor.js";
import {
  DEFAULT_PEER_PORT,
  HOME,
  type PeerAddress,
  Peers,
  parsePeers,
  parseServerId,
  type PeerStats,
} from "./peers.js";
import { Records } from "./records.js";
import { handleRecords, RECORDS_PATHS } from "./records-api.js";
import { type Presence, SAMPLE_MS, StatsStore, Tracker } from "./stats.js";
import { SqliteStore } from "./store.js";
import {
  DEFAULT_SERVER_NAMES,
  PlayerReport,
  parseServerNames,
  SeenReport,
  type ServerName,
  Servers,
} from "./servers.js";
import { type DayOf, type UniqueView, uniqueView } from "./unique.js";

export interface ServerOptions extends Omit<HubOptions, "peers"> {
  /** Linked servers (peers.ts); undefined: this is the only one. */
  linked?: { self: number; secret: string; below: PeerAddress[]; port: number };
  /** What the servers are called (servers.ts). */
  serverNames?: Map<number, ServerName>;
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
  /** Where hourly copies of `linkDb` are kept (backup.ts); undefined: none are made. */
  backupDir?: string;
  /** Where each copy is sent too; undefined: nowhere. */
  backupUrl?: string;
  /** The bot's application ID, to edit its reply once a link is made. */
  discordAppId?: string;
  /** Accounts that first linked before this (ms) are Early Testers (marks.ts); undefined: all are. */
  earlyTesterUntil?: number;
  /** The team's accounts, for the Team mark (marks.ts) and their names (names.ts). */
  team?: TeamEntry[];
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
  /** Where the parts' states are saved for a cold start (state-file.ts); undefined: nowhere. */
  stateFile?: string;
  /** Where the log, round trips and each day's players are kept (records.ts); undefined: nowhere. */
  recordsDir?: string;
  /** How often players' round trips are recorded (default LATENCY_EVERY_MS). */
  latencyMs?: number;
  /** For the tests: what reads the kernel's figures (ping.ts). */
  tcpInfo?: typeof readTcpInfo;
  /** A dashboard that stops reading is dropped past this many bytes waiting (default 1 MB). */
  eventsOutLimit?: number;
  /** A Discord webhook for alerts (alerts.ts); undefined: none. */
  alertWebhook?: string;
  /** Where a crash left its stack (main writes it): reported, and removed, on a cold start. */
  crashFile?: string;
}

export interface Server {
  hub: Hub;
  /** The leaderboards' store; undefined without linking. */
  stats?: StatsStore;
  /** The dashboard's samples; undefined without stats. */
  monitor?: Monitor;
  /** The log's last lines, as the dashboard shows them. */
  book: LogBook;
  ctlPort: number;
  poPort: number;
  statsPort: number;
  statusPort: number;
  /** The link to the other servers, if there are any. */
  peers?: Peers;
  /**
   * Hands every connection, listening socket and all it knows to `to`, which
   * has them once this resolves. Throws if that fails, with nothing left to go on with.
   */
  handOver(to: Successor): Promise<void>;
  close(): Promise<void>;
}

/** The welcome chat line (`WELCOME`): where to find other players. */
export const DEFAULT_WELCOME = "Welcome! Find hunters on Discord: whetstone.vallode.com/link";

/** The chat line to a player with no relay (`RELAY_HELP`): 63 bytes at most. */
export const DEFAULT_RELAY_HELP = "No relay link: close the game, set PPSSPP's packet relay to Yes";

/** Why a socket ended, for the log, from its error if it had one. */
export function endReason(error: NodeJS.ErrnoException | undefined): string | undefined {
  if (!error) return undefined;
  const code = error.code ?? error.message;
  if (code === "ECONNRESET") return "connection reset (ECONNRESET)";
  if (code === "ETIMEDOUT") return "connection timed out (ETIMEDOUT)";
  return `connection error (${code})`;
}

/** What the bot's reply becomes once its buttons are pressed in game. */
export function linkedMessage(row: HunterRow) {
  const name = (row.saveName || "your hunter").replace(/[\\*_~`|>]/g, "\\$&");
  return {
    content: `✔ Linked **${name}** to your account. Save your game in Whetstone to keep the link.`,
    embeds: [],
    components: [],
    // The name is the player's to choose: it pings nobody.
    allowed_mentions: { parse: [] },
  };
}

/** Edits the bot's reply through the interaction's own webhook: it needs no bot token. */
export function discordEditor(appId: string, fetcher: typeof fetch = fetch) {
  return (waiting: Waiting, row: HunterRow) => {
    const url = `https://discord.com/api/v10/webhooks/${appId}/${encodeURIComponent(waiting.token)}/messages/@original`;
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

/**
 * A request's body, up to `max` bytes; undefined past that. Rejects if the
 * request ends before its body is whole.
 */
export function readBody(req: http.IncomingMessage, max: number): Promise<string | undefined> {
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
    req.on("close", () => {
      if (!req.complete) reject(new Error("closed before the whole request"));
    });
  });
}

/** The status port's limits, as anyone can reach it: a request's headers, then all of it, in. */
export const STATUS_HEADERS_MS = 3000;
export const STATUS_REQUEST_MS = 5000;
/** How often Node holds connections to those two (by itself, every 30 s). */
const STATUS_CHECK_MS = 1000;
/** Connections from one address (`addressKey`) to the status port at once. */
export const STATUS_PER_IP = 8;
/** A refused signature is logged at most this often. */
export const REFUSED_LOG_MS = 60_000;

/** Destroys a connection to `server` past `max` open from its address. */
export function capPerAddress(server: net.Server, max: number): void {
  const open = new Map<string, number>();
  server.on("connection", (socket: net.Socket) => {
    const key = addressKey(socket.remoteAddress ?? "");
    const held = open.get(key) ?? 0;
    if (held >= max) {
      socket.destroy();
      return;
    }
    open.set(key, held + 1);
    socket.once("close", () => {
      const left = open.get(key)! - 1;
      if (left) open.set(key, left);
      else open.delete(key);
    });
  });
}

/**
 * `log` at most every `everyMs`, for lines a stranger can bring about; the
 * next one says how many were left out.
 */
export function sparingLog(
  log: (line: string) => void,
  everyMs: number,
  now: () => number = Date.now,
): (line: string) => void {
  let saidAt = -Infinity;
  let left = 0;
  return (line) => {
    const at = now();
    if (at - saidAt < everyMs) {
      left++;
      return;
    }
    log(left ? `${line} (${left} more refused since the last said)` : line);
    saidAt = at;
    left = 0;
  };
}

/** A connection that won't read what it's sent is dropped past this much. */
const OUT_LIMIT = 1 << 20;
/**
 * How the kernel looks after a connection that says nothing: a probe each
 * `initialDelay`, which also keeps a home router's entry for an idle relay
 * socket, and once one goes unanswered, one each `interval` until `count` have.
 * That has to outlast the hub's own patience (hub.ts, CTL_IDLE_MS), which is
 * what ends a silent player's session: by default Node sends ten a second
 * apart, which cut a hunter whose network stalled off after 40 s.
 */
export const KEEP_ALIVE = { initialDelay: 30_000, interval: 15_000, count: 14 };

/** `KEEP_ALIVE` on a socket. An older Node, and @types/node, know only the first two. */
function keepAlive(socket: net.Socket): void {
  const { initialDelay, interval, count } = KEEP_ALIVE;
  const all = [true, initialDelay, interval, count] as unknown as [boolean, number];
  socket.setKeepAlive(...all);
}

/**
 * A handover waits this long for what connections were sent to leave this
 * process: at once, but for one that has stopped reading, which is dropped.
 */
const DRAIN_MS = 300;

/** What a server-sent events stream writes to. */
export interface EventSink {
  readonly writableLength: number;
  write(chunk: string): unknown;
  destroy(): unknown;
}

/** Formats one server-sent event frame so multiple viewers share a single serialization. */
export function formatEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Maximum log lines buffered while an opening dashboard takes its history. */
export const WAITING_LOGS = 1000;
/** Maximum samples buffered per stream while an opening dashboard takes its history. */
export const WAITING_SAMPLES = 60;

class BoundedFrames {
  private readonly items: string[] = [];
  private head = 0;

  constructor(private readonly cap: number) {}

  push(frame: string): void {
    this.items.push(frame);
    if (this.items.length - this.head > this.cap) {
      this.head++;
      if (this.head >= this.cap) {
        this.items.splice(0, this.head);
        this.head = 0;
      }
    }
  }

  drain(send: (frame: string) => boolean): boolean {
    for (let i = this.head; i < this.items.length; i++) {
      if (!send(this.items[i]!)) return false;
    }
    return true;
  }
}

/**
 * Bounds events that arrive while an opening dashboard is still receiving its
 * history: up to WAITING_SAMPLES samples (and WAITING_SAMPLES per peer) and up
 * to WAITING_LOGS log lines, dropping oldest entries if a slow open falls behind.
 */
export class WaitingEvents {
  private readonly samples = new BoundedFrames(WAITING_SAMPLES);
  private readonly others = new Map<number, BoundedFrames>();
  private readonly logs = new BoundedFrames(WAITING_LOGS);

  push(kind: "sample" | "log" | "other", frame: string, key?: number): void {
    if (kind === "sample") {
      this.samples.push(frame);
    } else if (kind === "other") {
      const id = key ?? 0;
      let queue = this.others.get(id);
      if (!queue) {
        queue = new BoundedFrames(WAITING_SAMPLES);
        this.others.set(id, queue);
      }
      queue.push(frame);
    } else {
      this.logs.push(frame);
    }
  }

  drain(send: (frame: string) => boolean): boolean {
    if (!this.logs.drain(send)) return false;
    if (!this.samples.drain(send)) return false;
    for (const queue of this.others.values()) {
      if (!queue.drain(send)) return false;
    }
    return true;
  }
}

/**
 * Sends pre-formatted SSE frames down `res`, dropping a reader once `limit`
 * bytes wait for it. Returns false once dropped.
 */
export function rawEventSender(res: EventSink, limit = OUT_LIMIT) {
  return (frame: string): boolean => {
    if (res.writableLength > limit) {
      res.destroy();
      return false;
    }
    res.write(frame);
    return true;
  };
}

/**
 * Sends events down `res`, and drops a reader that has stopped reading once
 * `limit` bytes wait for it (a frozen tunnel, a sleeping laptop), as the
 * relay drops a socket. Returns false once it has.
 */
export function eventSender(res: EventSink, limit = OUT_LIMIT) {
  const sendRaw = rawEventSender(res, limit);
  return (event: string, data: unknown): boolean => sendRaw(formatEvent(event, data));
}

/** How many samples or log lines an opening dashboard is sent at a time. */
const PIECE = 100;
/** An opening dashboard has this long to take its history, or is dropped. */
const OPENING_MS = 30_000;

/**
 * Sends lists as `history` events of up to PIECE items each, letting the relay
 * read between them: 30 days of samples as one event held every player up for
 * 10 to 20 ms. Waits for a reader that is behind; false if it has gone.
 */
export async function sendHistory(
  res: http.ServerResponse,
  send: (event: string, data: unknown) => boolean,
  lists: Record<string, readonly unknown[]>,
): Promise<boolean> {
  for (const [name, list] of Object.entries(lists)) {
    for (let k = 0; k < list.length; k += PIECE) {
      if (res.destroyed || !send("history", { [name]: list.slice(k, k + PIECE) })) return false;
      if (res.writableNeedDrain)
        await new Promise<void>((resolve) => {
          const done = () => {
            res.off("drain", done).off("close", done);
            resolve();
          };
          res.on("drain", done).on("close", done);
        });
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return !res.destroyed;
}

/** Samples who's online into the leaderboards, as often as `tracker` counts a sample for. */
export function sampleBoards(
  tracker: Tracker,
  presence: () => Presence[],
): ReturnType<typeof setInterval> {
  const timer = setInterval(() => {
    try {
      tracker.sample(presence());
    } catch (error) {
      console.error(`leaderboards: ${(error as Error).message}`);
    }
  }, tracker.everyS * 1000);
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

/** The parts only the server's timers feed: with those stopped, they're handed on before the players' pause. */
const TIMED = new Set<PartName>([
  ...(["tracker", "monitor", "releases", "log", "alerts"] as const),
  // The other servers' figures, too: what comes of them after that is let go.
  "servers",
]);

/** The event loop delay histogram's resolution (ms), which every reading includes. */
const LAG_RESOLUTION_MS = 10;
/**
 * How often the average ping is read, dashboard open or not: starting `ss` holds the event loop
 * up for some 4 ms. Longer than LATENCY_EVERY_MS, so where there's a latency log its readings,
 * which count as these too, are the only ones after the first.
 */
const PING_EVERY_MS = LATENCY_EVERY_MS * 1.5;

/** How often the players of the kept days are counted for an open dashboard. */
const UNIQUE_EVERY_MS = 5000;

/**
 * Starts a server, or as the `heir` goes on as the one that started this
 * process: its connections, listening sockets and state. Its timers start
 * only then, so nothing looks at an empty server first.
 */
export async function startServer(given: ServerOptions, heir = false): Promise<Server> {
  // Every line goes to the book too, for the dashboard.
  const book = new LogBook();
  const log = (line: string, level?: "warn" | "error") => {
    given.log?.(line, level);
    book.add(line, level ?? "info");
  };
  const options: ServerOptions = { ...given, log };
  const keep = (dir: string) => {
    const records = new Records({
      dir,
      held: heir,
      onError: (message) => log(`records: ${message}`, "error"),
    });
    book.subscribe((line) => records.add("log", line.at, line));
    const days = new Days({
      save: (day, text) => records.put("players", day, text),
      saved: (day) => records.dayNow("players", day),
    });
    return { records, days, latency: new Latency() };
  };
  /** What's kept on disk; undefined with nowhere to. */
  const kept = options.recordsDir ? keep(options.recordsDir) : undefined;
  const alerts = options.alertWebhook
    ? new Alerts({
        post: webhookPoster(options.alertWebhook, (line) => log(line, "warn"), options.fetcher),
      })
    : undefined;
  if (alerts) book.subscribe((line) => alerts.line(line));
  let store: SqliteStore | undefined;
  let linker: Linker | undefined;
  let marks: Marks | undefined;
  let statsStore: StatsStore | undefined;
  if (options.linkSecret) {
    store = new SqliteStore(options.linkDb ?? ":memory:");
    statsStore = new StatsStore(store.db);
    const links = store;
    const edit = options.discordAppId
      ? discordEditor(options.discordAppId, options.fetcher)
      : undefined;
    const hunts = new HuntLog({
      stats: statsStore,
      known: (id) => !!links.get(id),
      log: options.log,
    });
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
    const stats = statsStore;
    marks = new Marks({
      links,
      store,
      earlyTesterUntil: options.earlyTesterUntil,
      team: new Set(options.team?.map((t) => t.discordId)),
      hallSeconds: (hunter) => stats.hallSeconds(hunter),
    });
    statsStore.onHallSecondsChanged = (hunters) => {
      for (const h of hunters) marks!.invalidateHunter(h);
    };
    // Accounts from before marks that never asked for theirs: a relink would stamp them late.
    for (const { discordId, since } of store.accounts()) marks.linked(discordId, since);
  }
  const backups =
    options.linkSecret && options.linkDb && options.linkDb !== ":memory:" && options.backupDir
      ? new Backups({
          db: options.linkDb,
          dir: options.backupDir,
          remote: options.backupUrl
            ? { url: options.backupUrl, secret: options.linkSecret }
            : undefined,
          log,
          fetcher: options.fetcher,
        })
      : undefined;
  let backupTimer: ReturnType<typeof setInterval> | undefined;
  let events: EventQuests | undefined;
  let reloadEvents: (() => Promise<void>) | undefined;
  /** The first reading of the event quests, under way once the timers have started. */
  let eventsRead: Promise<void> | undefined;
  let eventsTimer: ReturnType<typeof setInterval> | undefined;
  if (options.eventQuestsDir) {
    events = new EventQuests();
    reloadEvents = questDirReaderAsync(options.eventQuestsDir, events, {
      log: (line: string) => log(line),
      error: (line: string) => log(line, "error"),
    });
  }
  let releases: Releases | undefined;
  let reloadReleases: (() => unknown) | undefined;
  let releasesTimer: ReturnType<typeof setInterval> | undefined;
  if (options.releasesUrl) {
    releases = new Releases();
    reloadReleases = releasesReader(options.releasesUrl, releases, options.log);
  }
  const pacts = new Pacts();
  const souls = new Souls();
  const quests = new QuestLog({ log });
  const { linked } = options;
  let historyError = "";
  const onHistoryError = (error: unknown) => {
    // Said once, not every minute; the server goes on without it.
    const text = String(error);
    if (text !== historyError) log(`history ${options.historyFile}: ${text}`, "error");
    historyError = text;
  };
  const servers = linked
    ? new Servers({
        self: linked.self,
        names: options.serverNames ?? parseServerNames(DEFAULT_SERVER_NAMES),
        historyFile: options.historyFile,
        resume: heir,
        onError: onHistoryError,
      })
    : undefined;
  const peers = linked
    ? new Peers({
        ...linked,
        host: options.host,
        up: (id) => hub.peerUp(id),
        down: (id) => hub.peerDown(id),
        frame: (id, bytes) => hub.peerFrame(id, bytes),
        figures: (id, data) => servers!.take(id, data),
        failed: (error, where) => hub.failed(error, undefined, where),
        log,
      })
    : undefined;
  const hub = new Hub({
    ...options,
    peers: linked && {
      self: linked.self,
      send: (id, frame) => peers!.send(id, frame),
      rtt: (id) => peers!.rtt(id),
      measures: (id) => peers!.measures(id),
    },
    measure: async (links) => summarise(peersOf(links), await tcpInfo()),
    linker,
    marks,
    names: new Names(options.team),
    events: events ?? options.events,
    releases: releases ?? options.releases,
    pacts,
    souls,
    quests,
    days: kept?.days,
  });
  const live = store && new Live(store, () => hub.linkedOnline());
  let boardTimer: ReturnType<typeof setInterval> | undefined;
  const boardEvery = options.boardSampleMs ?? SAMPLE_MS;
  const tracker =
    statsStore && boardEvery > 0
      ? new Tracker(statsStore, Date.now, boardEvery / 1000, (id) => !!store!.get(id))
      : undefined;
  const socketOf = new Map<Link, net.Socket>();
  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  let latencyTimer: ReturnType<typeof setInterval> | undefined;
  /** The players' average round trip as last read, for the dashboard and /status, and when that reading started. */
  let average: ReturnType<typeof averagePing>;
  let pingAt = -Infinity;
  /** Why this end closed a socket itself, for the log. */
  const cut = new WeakMap<net.Socket, string>();

  const linkOf = (socket: net.Socket): Link => {
    const link: Link = {
      ip: socket.remoteAddress,
      send(data) {
        if (socket.writableLength > OUT_LIMIT) {
          cut.set(socket, "stopped reading");
          socket.destroy();
          return;
        }
        socket.write(data);
      },
      close() {
        socket.end();
        socket.destroySoon();
        if (socket.destroyed) return;
        // One that won't read what's left (a frozen PPSSPP) doesn't stay for its keepalive.
        const kill = setTimeout(() => socket.destroy(), 5000);
        kill.unref();
        socket.once("close", () => clearTimeout(kill));
      },
    };
    socketOf.set(link, socket);
    return link;
  };
  /** Feeds the hub what a connection it knows as `link` reads. */
  const wire = (socket: net.Socket, link: Link) => {
    keepAlive(socket); // one handed over too: an older release may have set it otherwise
    socket.on("data", (chunk) => hub.data(link, chunk));
    let error: NodeJS.ErrnoException | undefined;
    socket.on("error", (e) => (error ??= e));
    socket.on("close", () => {
      socketOf.delete(link);
      hub.closed(link, cut.get(socket) ?? endReason(error));
    });
  };
  const accept = (kind: "ctl" | "po") => (socket: net.Socket) => {
    socket.setNoDelay(true);
    const link = linkOf(socket);
    hub.open(kind, link);
    wire(socket, link);
  };

  const ctl = net.createServer(accept("ctl"));
  const po = net.createServer(accept("po"));

  /** Connections as their far ends. */
  const peersOf = (links: Link[]) =>
    links.flatMap((link) => {
      const socket = socketOf.get(link);
      return socket?.remoteAddress && socket.remotePort
        ? [{ address: socket.remoteAddress, port: socket.remotePort }]
        : [];
    });
  let reading: ReturnType<typeof readTcpInfo> | undefined;
  /** The kernel's view of the players' connections, on both ports; asked for again meanwhile, the same reading. */
  const tcpInfo = () =>
    (reading ??= (options.tcpInfo ?? readTcpInfo)(
      [ctl, po].map((server) => (server.address() as net.AddressInfo).port),
    ).finally(() => (reading = undefined)));
  const playerPeers = () => hub.playerLinks().map((p) => ({ ...p, peers: peersOf(p.links) }));
  const samplePing = async () => {
    const info = await tcpInfo();
    average = averagePing(playerPeers(), info);
  };
  /**
   * The average ping of this server's players for a sample or /status at
   * `at`, read again when it's due: at once when the first hunter logs in or
   * this process takes over. After that the latency log's readings do, where
   * there is one.
   */
  const pingNow = (at: number, hunters: number): typeof average => {
    if (!hunters) {
      average = undefined;
      pingAt = -Infinity;
    } else if (at - pingAt >= PING_EVERY_MS) {
      pingAt = at;
      samplePing().catch((error) => hub.failed(error, undefined, "ping"));
    }
    return average;
  };
  const sampleLatency = async ({ latency, records }: NonNullable<typeof kept>) => {
    if (!hub.counts(true).hunters) return;
    pingAt = Date.now();
    const info = await tcpInfo();
    const players = playerPeers();
    average = averagePing(players, info);
    const at = Date.now();
    for (const line of latency.sample(at, players, info)) records.add("latency", at, line);
  };

  /**
   * An HTTP handler's throw (a bug, a SQLite write that fails) would end the
   * process, and every player's session: the request alone fails instead, a
   * 500, counted and logged as the hub's own (`Hub.failed`).
   */
  const guarded =
    (handler: http.RequestListener): http.RequestListener =>
    (req, res) => {
      try {
        handler(req, res);
      } catch (error) {
        hub.failed(error, undefined, `http ${req.url ?? "?"}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    };

  let stats: http.Server | undefined;
  let monitor: Monitor | undefined;
  let history: HistoryFile | undefined;
  let disableLag: (() => void) | undefined;
  if (options.statsPort !== undefined) {
    const startedAt = Date.now() - process.uptime() * 1000;
    /** With what the other servers say of their players. */
    const hubStats = () => {
      const s = hub.stats();
      servers?.complete(s.clients);
      return s;
    };
    const statsJson = () => ({
      release: options.release,
      ...hubStats(),
      peers: peers?.stats(),
      cpu: process.cpuUsage(),
      rss: process.memoryUsage.rss(),
    });
    const everyMs = options.sampleMs ?? 1000;
    if (options.historyFile)
      history = openHistory({
        path: options.historyFile,
        resume: heir,
        onError: onHistoryError,
      });
    // The sample reads only totals and counts. The player table walks every
    // connection, so it's built only for an open dashboard, once a sample.
    let halls: ReturnType<typeof hub.counts>["halls"] = [];
    let liveFor = -1;
    let liveCache: ReturnType<typeof readLive> | undefined;
    const readLive = () => {
      const s = hubStats();
      const links = peers?.stats() ?? [];
      return {
        at: s.at,
        users: s.users,
        connections: s.connections,
        groups: s.groups,
        halls,
        totals: s.totals,
        clients: s.clients,
        servers: servers?.view(links, { release: options.release, startedAt }),
        links: servers?.links(links),
        unique: uniqueNow(links),
      };
    };
    const dayOn: DayOf = (day) => kept?.days.dayOn(day);
    // It changes slowly, and goes over every player of 30 days: not each second.
    let unique: { at: number; view: UniqueView } | undefined;
    const uniqueNow = (links: PeerStats[]) => {
      const now = Date.now();
      if (!unique || now - unique.at >= UNIQUE_EVERY_MS) {
        const own = (day: string) => dayOn(day)?.macs;
        const all = servers?.playersOf(links, own) ?? new Map([[HOME, own]]);
        unique = { at: now, view: uniqueView(all, servers?.daysOf(links, dayOn) ?? [dayOn], now) };
      }
      return unique.view;
    };
    const live = (at: number) => {
      if (at !== liveFor || !liveCache) {
        liveCache = readLive();
        liveFor = at;
      }
      return liveCache;
    };
    const lag = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
    lag.enable();
    // Its own histogram: the other starts over each second.
    const minuteLag = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
    minuteLag.enable();
    disableLag = () => {
      lag.disable();
      minuteLag.disable();
    };
    const minuteDelay = new MinuteDelay(minuteLag);
    monitor = new Monitor({
      everyMs,
      seed: history?.samples,
      onMinute: (minute) => history?.record(minute),
      read() {
        const lagMs = Math.max(lag.max / 1e6 - LAG_RESOLUTION_MS, 0);
        // No reading yet: the mean isn't a number.
        const lagMeanMs = lag.count ? Math.max(lag.mean / 1e6 - LAG_RESOLUTION_MS, 0) : undefined;
        lag.reset();
        const s = hub.summary();
        const p99 = minuteDelay.p99(s.at);
        const { all: counts, own } = hub.countsBoth();
        const inHalls = (c: typeof own) => c.halls.reduce((n, h) => n + h.hunters, 0);
        const ping = pingNow(s.at, own.hunters);
        halls = counts.halls;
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
          lagP99Ms: p99 === undefined ? undefined : Math.max(p99 / 1e6 - LAG_RESOLUTION_MS, 0),
          pingMs: ping?.ms,
          pinged: ping?.players,
        };
      },
    });
    if (alerts)
      monitor.subscribe((sample) => {
        alerts.sample(sample);
        if (!servers) return;
        const links = servers.links(peers!.stats());
        alerts.links(links.map((l) => ({ name: servers.linkName(l), connected: l.connected })));
      });
    if (peers) {
      const report = new PlayerReport(() => hub.ownClients());
      const seen = new SeenReport(dayOn);
      monitor.subscribe((sample) =>
        peers.sendFigures(() => ({
          release: options.release,
          startedAt,
          sample,
          links: peers.stats(),
          players: report.take(sample.at),
          seen: seen.take(sample.at),
        })),
      );
    }

    const viewers = new Set<
      (kind: "sample" | "log" | "other", frame: string, key?: number) => void
    >();
    const broadcast = (kind: "sample" | "log" | "other", frame: string, key?: number) => {
      for (const pass of viewers) pass(kind, frame, key);
    };
    monitor.subscribe((sample) => {
      if (!viewers.size) return;
      broadcast("sample", formatEvent("sample", { sample, live: live(sample.at) }));
    });
    book.subscribe((line) => {
      if (!viewers.size) return;
      broadcast("log", formatEvent("log", line));
    });
    // An older page passes over the others' samples, here and in the history.
    servers?.subscribe((id, sample) => {
      if (!viewers.size) return;
      broadcast("other", formatEvent("other", { id, sample }), id);
    });

    stats = http.createServer(
      guarded((req, res) => {
        if (req.method !== "GET") {
          res.writeHead(405).end();
          return;
        }
        const url = new URL(req.url ?? "/", "http://stats");
        if (url.pathname === "/stats") {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(statsJson()));
          return;
        }
        if (RECORDS_PATHS.has(url.pathname)) {
          handleRecords(url, res, book, kept).catch((error) => {
            // Whoever asked has gone away: no fault of the server's.
            if ((error as NodeJS.ErrnoException).code === "ERR_STREAM_PREMATURE_CLOSE") return;
            hub.failed(error, undefined, `http ${req.url}`);
            if (!res.headersSent) res.writeHead(500);
            res.end();
          });
          return;
        }
        if (req.url === "/") {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(DASHBOARD_HTML);
          return;
        }
        if (req.url === "/events") {
          // Server-sent events: the history in pieces, `hello` once it's all sent, then each second's
          // sample and each log line. Those that come during the history wait for the hello.
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store",
            Connection: "keep-alive",
          });
          const sendRaw = rawEventSender(res, options.eventsOutLimit);
          const send = (event: string, data: unknown) => sendRaw(formatEvent(event, data));
          let waiting: WaitingEvents | undefined = new WaitingEvents();
          const pass = (kind: "sample" | "log" | "other", frame: string, key?: number) => {
            if (waiting) waiting.push(kind, frame, key);
            else if (!sendRaw(frame)) stop();
          };
          const { recent, minutes, hours } = monitor!.history();
          const lines = book.find({ limit: LOG_SENT });
          viewers.add(pass);
          const others = (servers?.history() ?? []).flatMap(({ id, ...lists }) =>
            Object.entries(lists).map(([name, list]) => [`${name}:${id}`, list] as const),
          );
          const slow = setTimeout(() => res.destroy(), OPENING_MS);
          slow.unref();
          const stop = () => {
            clearTimeout(slow);
            viewers.delete(pass);
          };
          const opened = (sent: boolean) => {
            if (!sent) return stop();
            clearTimeout(slow);
            const held = waiting!;
            waiting = undefined;
            // The empty lists are for a page an older release served, reconnecting after a deploy:
            // it reads them here, and passes over the pieces.
            if (
              !send("hello", {
                release: options.release,
                startedAt,
                everyMs,
                recent: [],
                minutes: [],
                hours: [],
                log: [],
                live: live(Date.now()),
              })
            )
              return stop();
            if (!held.drain(sendRaw)) stop();
          };
          sendHistory(res, send, {
            ...{ recent, minutes, hours, log: lines },
            ...Object.fromEntries(others),
          })
            .then(opened)
            .catch((error) => {
              hub.failed(error, undefined, "http /events");
              res.destroy();
            });
          res.on("close", stop);
          return;
        }
        res.writeHead(404).end();
      }),
    );
  }

  // Anyone may ask, so it says little and holds few connections, briefly.
  let status: http.Server | undefined;
  if (options.statusPort !== undefined) {
    /** /ping (ping.ts): the linked hunters' connections, as their far ends, and `ss` on both ports. */
    const pingParts: PingParts = {
      hunters: (discordId) => linker!.hunters(discordId),
      online: (hunters) =>
        hub.linkedLinks(hunters).map(({ links, ...login }) => ({
          ...login,
          peers: peersOf(links),
        })),
      tcpInfo,
      measureFar: (player) => hub.measureFar(player),
    };
    const replays = new Replays();
    const refused = sparingLog((line) => log(line), REFUSED_LOG_MS);
    status = http.createServer(
      { connectionsCheckingInterval: STATUS_CHECK_MS },
      guarded((req, res) => {
        res.shouldKeepAlive = false;
        const api =
          API_PATHS.has(req.url ?? "") || BOARD_PATHS.has(req.url ?? "") || req.url === PING_PATH;
        if (req.method === "POST" && linker && api) {
          const path = req.url!;
          readBody(req, MAX_BODY).then(
            (body) =>
              guarded(() => {
                if (body === undefined) return void res.writeHead(413).end();
                const given = req.headers[SIGNATURE_HEADER];
                const header = typeof given === "string" ? given : "";
                const nowS = Math.floor(Date.now() / 1000);
                const signed = verify(options.linkSecret!, header, "POST", path, body, nowS);
                // Only /link carries a unique Discord interaction token per request; other bot
                // endpoints have no nonce, so two genuine calls in the same second share a signature.
                const once = path === "/link";
                if (!signed || (once && !replays.take(header, nowS))) {
                  // The bot shows any failure as the server not answering: a wrong secret or a clock off.
                  refused(`api ${path}: refused, ${signed ? "replayed" : "bad"} signature`);
                  return void res.writeHead(401).end();
                }
                const answer = (reply: ApiReply) => {
                  if (once && reply.status >= 500) replays.forget(header);
                  if (reply.status >= 400) options.log?.(`api ${path}: ${reply.status}`);
                  res.writeHead(reply.status, { "Content-Type": "application/json" });
                  res.end(reply.json === undefined ? "" : JSON.stringify(reply.json));
                };
                if (path === PING_PATH)
                  return void handlePing(pingParts, body).then(answer, (error) => {
                    hub.failed(error, undefined, `http ${path}`);
                    answer({ status: 500 });
                  });
                try {
                  answer(
                    BOARD_PATHS.has(path)
                      ? handleBoards(statsStore!, store!, path, body, Date.now())
                      : handleApi(linker!, path, body, live, marks),
                  );
                } catch (error) {
                  if (once) replays.forget(header);
                  throw error;
                }
              })(req, res),
            () => res.writeHead(400).end(),
          );
          return;
        }
        if (req.method !== "GET" || req.url !== "/status") {
          res.writeHead(404).end();
          return;
        }
        res.setHeader("Content-Type", "application/json");
        const { all: counts, own: ownCounts } = hub.countsBoth();
        const own = pingNow(Date.now(), ownCounts.hunters);
        const others = servers?.pings(peers!.stats()) ?? [];
        const pingMs = publicPing([...(own ? [own] : []), ...others], counts.hunters);
        res.end(JSON.stringify({ ...counts, pingMs }));
      }),
    );
    status.maxConnections = 64;
    status.headersTimeout = STATUS_HEADERS_MS;
    status.requestTimeout = STATUS_REQUEST_MS;
    capPerAddress(status, STATUS_PER_IP);
    status.setTimeout(5000, (socket) => socket.destroy());
  }

  const startTimers = () => {
    // Here, not above: an heir reads nothing until it has what the last one had.
    if (reloadEvents) {
      eventsRead = reloadEvents();
      eventsTimer = setInterval(() => void reloadEvents(), 60_000);
      eventsTimer.unref();
    }
    if (reloadReleases) {
      void reloadReleases();
      releasesTimer = setInterval(() => void reloadReleases(), RELEASES_EVERY_MS);
      releasesTimer.unref();
    }
    // Silent connections go (Hub.sweep).
    sweepTimer = setInterval(() => {
      hub.sweep();
      pacts.sweep();
      quests.sweep();
      kept?.days.tick(hub.online());
    }, 1000);
    sweepTimer.unref();
    if (kept) {
      kept.days
        .readPast((day) => kept.records.day("players", day))
        .catch((error) => hub.failed(error, undefined, "unique players"));
      latencyTimer = setInterval(() => {
        sampleLatency(kept).catch((error) => hub.failed(error, undefined, "latency"));
      }, options.latencyMs ?? LATENCY_EVERY_MS);
      latencyTimer.unref();
    }
    monitor?.start();
    if (tracker) boardTimer = sampleBoards(tracker, () => hub.linkedPresence());
    saved?.start();
    if (backups) {
      void backups.tick();
      backupTimer = setInterval(() => void backups.tick(), BACKUP_CHECK_MS);
      backupTimer.unref();
    }
  };
  const stopTimers = () => {
    monitor?.stop();
    disableLag?.();
    saved?.stop();
    for (const timer of [
      sweepTimer,
      latencyTimer,
      boardTimer,
      eventsTimer,
      releasesTimer,
      backupTimer,
    ])
      clearInterval(timer);
  };

  const listeners: Record<ListenerName, net.Server | http.Server | undefined> = {
    ctl,
    po,
    stats,
    status,
  };
  const parts: Parts = {
    pacts,
    souls,
    quests,
    linker,
    tracker,
    monitor,
    releases,
    log: book,
    days: kept?.days,
    latency: kept?.latency,
    records: kept?.records,
    peers,
    servers,
    alerts,
  };
  const partNames = Object.keys(parts) as PartName[];
  // An heir has the parts' states handed to it, and writes the file once it goes on with them.
  const saved =
    options.stateFile !== undefined
      ? openStateFile({ path: options.stateFile, parts, log: options.log })
      : undefined;
  /**
   * An heir's players go on at once, and may ask for the event quests before the first reload
   * has them, so it reads them here too, in the pause. That reload says what they are, or why not.
   */
  const readEventsNow = () => {
    if (!options.eventQuestsDir) return;
    try {
      events!.set(readQuestDir(options.eventQuestsDir).quests);
    } catch {
      // As above.
    }
  };
  if (heir) {
    const goOn: Heir = {
      restore(state, partStates, handed) {
        const links = handed.map((socket) => (socket ? linkOf(socket) : { send() {}, close() {} }));
        // First, for what the hub may say to the others as it goes on.
        if (partStates.peers) peers?.takeOver(partStates.peers);
        hub.takeOver(state.hub, links);
        for (const name of partNames)
          if (name !== "peers" && partStates[name])
            parts[name]?.takeOver(partStates[name] as never);
        handed.forEach((socket, k) => {
          if (socket && !socket.destroyed) wire(socket, links[k]!);
          else hub.closed(links[k]!, "lost in the handover");
        });
        readEventsNow();
        startTimers();
        options.log?.(
          `took over from ${state.release ?? "?"}: ${handed.length} connections, ` +
            `${hub.counts().hunters} hunters, in ${Date.now() - state.at} ms`,
        );
        void history?.trim();
        // A release from before the records hands no day over; one before that may have saved it.
        if (!partStates.days) kept?.days.resume();
        kept?.records.go();
      },
      listener(name, server, accepted) {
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
    await takeOver(goOn);
  } else {
    kept?.days.resume();
    const taken = saved?.load() ?? [];
    if (taken.length) options.log?.(`went on from the saved state: ${taken.join(", ")}`);
    const crash = options.crashFile ? takeCrash(options.crashFile) : undefined;
    if (crash) log(`the last process crashed: ${crash}`, "error");
    alerts?.started(options.release, crash);
    startTimers();
  }
  // Before anyone new comes, so nobody is told there are none.
  await eventsRead;
  /**
   * After a handover that failed, before the process goes: the parts' states
   * (state-file.ts), today's players, and the records held back for the next
   * server. Never throws, so the handover's own failure is what's said.
   */
  const keepOnDisk = async () => {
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
  };
  /** Has it listen, unless a takeover brought it listening, and gives its port; 0 without a server. */
  const open = (server: net.Server | undefined, port = 0, host = "") =>
    new Promise<number>((resolve, reject) => {
      if (!server) return resolve(0);
      const opened = () => resolve((server.address() as net.AddressInfo).port);
      if (server.listening) return opened();
      server.once("error", reject);
      server.listen(port, host, opened);
    });
  const ctlPort = await open(ctl, options.ctlPort, options.host);
  const poPort = await open(po, options.poPort, options.host);
  const statsPort = await open(stats, options.statsPort, options.statsHost);
  const statusPort = await open(status, options.statusPort, options.host);
  // Those heard from before a cold start, so one that doesn't come back is seen to be missing.
  for (const id of servers?.known() ?? []) peers!.expect(id);
  await peers?.start();

  return {
    hub,
    stats: statsStore,
    monitor,
    book,
    ctlPort,
    poPort,
    statsPort,
    statusPort,
    peers,
    async handOver(to) {
      const sendParts = (timed: boolean) =>
        partNames.flatMap((name) => {
          const part = TIMED.has(name) === timed ? parts[name] : undefined;
          return part ? [to.send({ type: "part", name, state: part.handOver() })] : [];
        });
      try {
        // What can go first does, with the game still going on.
        stopTimers();
        await saved?.settled();
        await history?.close();
        await servers?.close();
        await kept?.records.hold();
        await backups?.settled();
        await Promise.all(sendParts(true));
        const open = Object.entries(listeners).filter(([, server]) => server);
        await Promise.all(
          open.map(([name, server]) =>
            to.send({ type: "listener", name: name as ListenerName }, server),
          ),
        );
        await to.listensOn(open.length);
        for (const [, server] of open) server!.close();
        // Whoever is asking for something asks the next server again; an open dashboard by itself.
        stats?.closeAllConnections();
        status?.closeAllConnections();

        // Now everyone's pause begins: nothing more is read, and what they were sent goes out.
        const at = Date.now();
        // What the other servers still have to say, they say to the next one.
        peers?.stop();
        for (const [link, socket] of socketOf) {
          const rest = stopReading(socket);
          if (rest) hub.data(link, rest);
        }
        hub.flushAll();
        // One the hub has closed isn't handed over, so its last bytes can take their time.
        const sending = (s: net.Socket) => s.writableLength > 0 && !s.writableEnded;
        while (Date.now() - at < DRAIN_MS && [...socketOf.values()].some(sending)) {
          await new Promise((resolve) => setTimeout(resolve, 5));
          hub.flushAll();
        }
        const { state, links } = hub.handOver();
        // Not awaited one by one: Node sends them in order.
        const sent = sendParts(false);
        sent.push(to.send({ type: "state", state: { hub: state, release: options.release, at } }));
        for (const link of links) {
          const socket = socketOf.get(link);
          const whole = socket && !socket.destroyed && !socket.writableEnded;
          // Gone, or it has stopped reading: the next server tells the others.
          if (!whole || socket.writableLength > 0) socket?.destroy();
          sent.push(to.send({ type: "conn" }, socket?.destroyed ? undefined : socket));
        }
        await Promise.all(sent);
        await to.taken();
      } catch (error) {
        // First the next server, which may only be late: once it has taken over it writes these files too.
        to.stop();
        // Nothing's left to go on with: what a cold start takes up goes to disk.
        await keepOnDisk();
        throw error;
      }
      store?.close();
      statsStore?.close();
    },
    async close() {
      // First, while the groups are whole: their sockets' ends empty them, and their rounds go.
      pacts.sweep();
      saved?.save();
      // The others wait for this server a while: it may be back (a restart).
      peers?.stop();
      for (const socket of socketOf.values()) socket.destroy();
      // Now, not as each socket says so, which may be after the log's last line is written.
      for (const link of [...socketOf.keys()]) hub.closed(link, "the server stopped");
      // The minute under way is saved, so a restart loses none of it.
      monitor?.flush();
      stopTimers();
      await saved?.settled();
      await history?.close();
      await servers?.stop();
      stats?.closeAllConnections();
      status?.closeAllConnections();
      await Promise.all(
        [ctl, po, stats, status].map(
          (s) => new Promise<void>((resolve) => (s ? s.close(() => resolve()) : resolve())),
        ),
      );
      // Everyone's logout is in the log by now.
      kept?.days.save();
      await kept?.records.close();
      await backups?.settled();
      store?.close();
      statsStore?.close();
    },
  };
}

/** How many of the log's lines an opening dashboard is sent; /log has the rest. */
const LOG_SENT = 1000;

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

/** The directory systemd gives the service for its state, or for as long as it runs, if it's one. */
const systemdDir = (kind: "STATE" | "RUNTIME") =>
  process.env[`${kind}_DIRECTORY`]?.split(":")[0] || undefined;

function fromEnv(): ServerOptions {
  const env = process.env;
  const stateDir = systemdDir("STATE");
  const max = Number(env.INTEREST_MAX ?? 0);
  const nearest = Number(env.INTEREST_NEAREST ?? 0) || max;
  const self = parseServerId(env.SERVER_ID);
  if (self !== HOME && !env.PEER_SECRET) throw new Error("SERVER_ID needs PEER_SECRET");
  return {
    host: env.HOST ?? "::",
    ctlPort: Number(env.CTL_PORT ?? 27312),
    poPort: Number(env.PO_PORT ?? 27313),
    statsHost: env.STATS_HOST ?? "127.0.0.1",
    statsPort: env.STATS_PORT === "0" ? undefined : Number(env.STATS_PORT ?? 8888),
    statusPort: env.STATUS_PORT === "0" ? undefined : Number(env.STATUS_PORT ?? 27314),
    historyFile: env.HISTORY_FILE ?? (stateDir ? join(stateDir, "history.jsonl") : undefined),
    crashFile: env.CRASH_FILE ?? (stateDir ? join(stateDir, "crash.txt") : undefined),
    alertWebhook: env.ALERT_WEBHOOK || undefined,
    stateFile: env.STATE_FILE ?? (stateDir ? join(stateDir, "state.bin") : undefined),
    recordsDir: env.RECORDS_DIR ?? (stateDir ? join(stateDir, "records") : undefined),
    // deploy/receive.sh puts each release in a directory named after its commit.
    release: basename(dirname(realpathSync(process.argv[1]!))),
    flushMs: Number(env.FLUSH_MS ?? 3),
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
    relayHelp: (env.RELAY_HELP ?? DEFAULT_RELAY_HELP) || undefined,
    linked: env.PEER_SECRET
      ? {
          self,
          secret: env.PEER_SECRET,
          below: parsePeers(env.PEERS, self),
          port: Number(env.PEER_PORT ?? DEFAULT_PEER_PORT),
        }
      : undefined,
    serverNames: parseServerNames(env.SERVER_NAMES ?? DEFAULT_SERVER_NAMES),
    // The home's alone: the others pass on what's for it.
    linkSecret: (self === HOME && env.LINK_SECRET) || undefined,
    linkDb: env.LINK_DB ?? (stateDir ? join(stateDir, "links.db") : "links.db"),
    backupDir: stateDir ? join(stateDir, "backups") : undefined,
    backupUrl: env.BACKUP_URL || undefined,
    discordAppId: env.DISCORD_APPLICATION_ID || undefined,
    earlyTesterUntil: parseCutoff(env.EARLY_TESTER_UNTIL ?? DEFAULT_EARLY_TESTER_UNTIL),
    team: parseTeam(env.TEAM_ACCOUNTS),
    eventQuestsDir: (self === HOME && env.EVENT_QUESTS_DIR) || undefined,
    // Empty: no release notices.
    releasesUrl: (env.RELEASES_URL ?? DEFAULT_RELEASES_URL) || undefined,
  };
}

async function main(): Promise<void> {
  const dir = systemdDir("RUNTIME");
  if (process.argv[2] === "reload") {
    if (!dir) throw new Error("reload needs RUNTIME_DIRECTORY, the running server's");
    const { ok, message } = await askReload(dir);
    console.log(message);
    process.exitCode = ok ? 0 : 1;
    return;
  }

  const heir = isHeir();
  const options = {
    ...fromEnv(),
    log: (line: string, level?: Level) => (level ? console.error(line) : console.log(line)),
  };
  // Left for the next start to report (alerts.ts), then the crash as Node would have it.
  process.on("uncaughtException", (error) => {
    if (options.crashFile) {
      try {
        writeFileSync(
          options.crashFile,
          `${new Date().toISOString()} ${error?.stack ?? String(error)}`,
        );
      } catch {
        // Nowhere to say it but the journal.
      }
    }
    console.error(error);
    process.exit(1);
  });
  const server = await startServer(options, heir);
  console.log(
    `ad hoc server on ${options.host}: control ${server.ctlPort}, relay ${server.poPort}` +
      (server.statsPort ? `; stats on http://${options.statsHost}:${server.statsPort}/stats` : "") +
      (server.statusPort ? `; status on port ${server.statusPort}` : ""),
  );

  let leaving = false;
  const leave = (code: number) => {
    leaving = true;
    // Not before the asking process has its answer and has ended, or systemd calls the reload
    // failed; time for a closed connection's last bytes, too.
    setTimeout(() => process.exit(code), 1000);
  };
  let reloading = false;
  const reload = async (env: NodeJS.ProcessEnv): Promise<ReloadReply> => {
    if (reloading) return { ok: false, message: "already handing over" };
    reloading = true;
    let next: Successor;
    try {
      next = await Successor.start(process.argv[1]!, env);
    } catch (error) {
      reloading = false;
      const message = `still running ${options.release}: the next server failed, ${(error as Error).message}`;
      console.error(message);
      return { ok: false, message };
    }
    // Its path is the next server's from here on, whichever way that one starts.
    control?.close();
    const restart = (why: string): ReloadReply => {
      const message = `restarting: ${why}`;
      console.error(message);
      next.stop();
      leave(1); // systemd starts it
      return { ok: true, message };
    };
    if (!next.compatible) {
      await server.close();
      return restart("this release can't take over from the last");
    }
    try {
      await server.handOver(next);
    } catch (error) {
      return restart(`the handover failed, ${(error as Error).message}`);
    }
    next.release();
    leave(0);
    return { ok: true, message: "handed over" };
  };
  const control = dir ? listenForReload(dir, reload) : undefined;
  if (dir) writePidFile(dir);
  if (heir) sayRunning();

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (leaving) process.exit();
      void server.close().then(() => process.exit(0));
    });
  }
}

// Run as the entry point (tsx src/server.ts, or node server.mjs through the release symlink).
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  await main();
