/** Makes a server's parts, wires them to each other, and has it listen. */
import type net from "node:net";
import { Alerts, webhookPoster } from "../alerts.js";
import { Backups } from "../backup.js";
import { EventQuests, questDirReaderAsync } from "../events.js";
import { Hub } from "../hub.js";
import { LogBook } from "../logbook.js";
import { Names } from "../names.js";
import { Pacts } from "../pacts.js";
import { Peers } from "../peers.js";
import { summarise } from "../ping.js";
import { hunterPart } from "../hunter-file.js";
import { QuestLog } from "../quest-log.js";
import { Releases, releasesReader } from "../releases.js";
import { DEFAULT_SERVER_NAMES, parseServerNames, Servers } from "../servers.js";
import { Souls } from "../souls.js";
import { SAMPLE_MS, Tracker } from "../stats.js";
import type { Context, Log } from "./context.js";
import { openKept } from "./kept.js";
import { Lifecycle } from "./lifecycle.js";
import { openLinking } from "./linking.js";
import { Monitoring } from "./monitoring.js";
import type { Server, ServerOptions } from "./options.js";
import { Pings } from "./pings.js";
import { PortChecks } from "./self-check.js";
import { Sockets } from "./sockets.js";
import { statsPort } from "./stats-port.js";
import { statusPort } from "./status-port.js";

function openBackups(options: ServerOptions, log: Log): Backups | undefined {
  const { linkSecret, linkDb, backupDir, backupUrl, fetcher } = options;
  if (!linkSecret || !linkDb || linkDb === ":memory:" || !backupDir) return undefined;
  return new Backups({
    db: linkDb,
    dir: backupDir,
    remote: backupUrl ? { url: backupUrl, secret: linkSecret } : undefined,
    log,
    fetcher,
  });
}

function openEvents(dir: string, log: Log): Context["events"] {
  const quests = new EventQuests();
  const reload = questDirReaderAsync(dir, quests, {
    log: (line: string) => log(line),
    error: (line: string) => log(line, "error"),
  });
  return { quests, reload };
}

function openReleases(url: string, log: Log): Context["releases"] {
  const known = new Releases();
  return { known, reload: releasesReader(url, known, log) };
}

/** The hub and all that's around it, with nothing running yet. */
function assemble(given: ServerOptions, heir: boolean): Context {
  // Every line goes to the book too, for the dashboard.
  const book = new LogBook();
  const log: Log = (line, level) => {
    given.log?.(line, level);
    book.add(line, level ?? "info");
  };
  const options: ServerOptions = { ...given, log };
  const kept = options.recordsDir ? openKept(options.recordsDir, heir, book, log) : undefined;
  const alerts = options.alertWebhook
    ? new Alerts({
        post: webhookPoster(options.alertWebhook, (line) => log(line, "warn"), options.fetcher),
      })
    : undefined;
  if (alerts) book.subscribe((line) => alerts.line(line));
  const linking = options.linkSecret
    ? openLinking(options, log, (hunter) => hub.forgetHunter(hunter))
    : undefined;
  const backups = openBackups(options, log);
  const events = options.eventQuestsDir ? openEvents(options.eventQuestsDir, log) : undefined;
  const releases = options.releasesUrl ? openReleases(options.releasesUrl, log) : undefined;
  const pacts = new Pacts();
  const souls = new Souls();
  const quests = new QuestLog({ log });

  let historyError = "";
  const onHistoryError = (error: unknown) => {
    // Said once, not every minute; the server goes on without it.
    const text = String(error);
    if (text !== historyError) log(`history ${options.historyFile}: ${text}`, "error");
    historyError = text;
  };
  const { linked } = options;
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
        hunter: async (mac) => kept && hunterPart(mac, kept, Date.now()),
        failed: (error, where) => hub.failed(error, undefined, where),
        log,
      })
    : undefined;
  const hub: Hub = new Hub({
    ...options,
    peers: linked && {
      self: linked.self,
      send: (id, frame) => peers!.send(id, frame),
      rtt: (id) => peers!.rtt(id),
      measures: (id) => peers!.measures(id),
    },
    measure: async (links) => summarise(sockets.peersOf(links), await pings.tcpInfo()),
    linker: linking?.linker,
    marks: linking?.marks,
    names: new Names(options.team),
    events: events?.quests ?? options.events,
    releases: releases?.known ?? options.releases,
    pacts,
    souls,
    quests,
    days: kept?.days,
  });
  const boardEvery = options.boardSampleMs ?? SAMPLE_MS;
  const tracker =
    linking && boardEvery > 0
      ? new Tracker(linking.stats, Date.now, boardEvery / 1000, (id) => !!linking.store.get(id))
      : undefined;
  const sockets = new Sockets(hub);
  const pings = new Pings(hub, sockets, options.tcpInfo);
  return {
    ...{ options, heir, log, onHistoryError, book, hub, sockets, pings, pacts, souls, quests },
    ports: new PortChecks(),
    ...{ kept, alerts, linking, tracker, backups, events, releases, servers, peers },
  };
}

/** Has it listen, unless a takeover brought it listening, and gives its port; 0 without a server. */
function open(server: net.Server | undefined, port = 0, host = ""): Promise<number> {
  return new Promise((resolve, reject) => {
    if (!server) return resolve(0);
    const opened = () => resolve((server.address() as net.AddressInfo).port);
    if (server.listening) return opened();
    server.once("error", reject);
    server.listen(port, host, opened);
  });
}

/**
 * Starts a server, or as the `heir` goes on as the one that started this
 * process: its connections, listening sockets and state. Its timers start
 * only then, so nothing looks at an empty server first.
 */
export async function startServer(given: ServerOptions, heir = false): Promise<Server> {
  const context = assemble(given, heir);
  const { options, hub, book, sockets, linking, servers, peers } = context;
  const monitoring = options.statsPort !== undefined ? new Monitoring(context) : undefined;
  const stats = monitoring && statsPort(context, monitoring);
  const status =
    options.statusPort !== undefined ? statusPort(context, monitoring?.monitor) : undefined;
  const lifecycle = new Lifecycle(context, { stats, status }, monitoring);
  await lifecycle.begin();

  const ports = {
    ctlPort: await open(sockets.ctl, options.ctlPort, options.host),
    poPort: await open(sockets.po, options.poPort, options.host),
    statsPort: await open(stats, options.statsPort, options.statsHost),
    statusPort: await open(status, options.statusPort, options.host),
  };
  // Those heard from before a cold start, so one that doesn't come back is seen to be missing.
  for (const id of servers?.known() ?? []) peers!.expect(id);
  await peers?.start();

  return {
    hub,
    stats: linking?.stats,
    monitor: monitoring?.monitor,
    book,
    ...ports,
    peers,
    handOver: (to) => lifecycle.handOver(to),
    close: () => lifecycle.close(),
  };
}
