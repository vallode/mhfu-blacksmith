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
 *   ACCESS_TEAM       the Cloudflare Access team's domain and, in ACCESS_AUD, the application's
 *   ACCESS_AUD        audience tag: with both, what reaches the stats port from outside needs
 *                     Access's login (server/access.ts; not checked without them)
 *   API_LOCAL         1: the status port answers Mossie's API only to the machine itself, for
 *                     when Mossie comes through the tunnel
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
 *   TEAM_ACCOUNTS     the team's Discord account IDs, each alone or as name=id, with commas: they
 *                     get the Team mark, and only they may go by the name (marks.ts, names.ts);
 *                     the same on all linked servers (default: none)
 *   EARLY_TESTER_UNTIL  linking a hunter before this date or time gives the Early Tester mark
 *                     (default DEFAULT_EARLY_TESTER_UNTIL in marks.ts; empty: no cutoff)
 *   EVENT_QUESTS_DIR  folder of the event quests to hand out, the home's alone (events.ts;
 *                     none without it)
 *   RELEASES_URL      where Whetstone's releases are listed, to tell a disc of a newer one
 *                     (default DEFAULT_RELEASES_URL in releases.ts; empty turns it off)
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
 *
 * This file is the entry point, and what the tests and scripts import. The
 * server itself is in server/: start.ts makes its parts (context.ts) and
 * lifecycle.ts begins and ends it, on its own or from one process to the next;
 * sockets.ts has the players' connections, stats-port.ts and status-port.ts
 * the two HTTP ports, timers.ts what's done by the clock, and main.ts the
 * process around it all.
 */

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { main } from "./server/main.js";

export { discordEditor, linkedMessage, onLinked } from "./server/discord.js";
export {
  type EventSink,
  WAITING_LOGS,
  WAITING_SAMPLES,
  WaitingEvents,
  eventSender,
  formatEvent,
  rawEventSender,
  sendHistory,
} from "./server/event-stream.js";
export {
  REFUSED_LOG_MS,
  STATUS_HEADERS_MS,
  STATUS_PER_IP,
  STATUS_REQUEST_MS,
  capPerAddress,
  readBody,
  sparingLog,
} from "./server/http.js";
export {
  DEFAULT_RELAY_HELP,
  DEFAULT_WELCOME,
  type Server,
  type ServerOptions,
} from "./server/options.js";
export { KEEP_ALIVE, endReason } from "./server/sockets.js";
export { startServer } from "./server/start.js";
export { sampleBoards } from "./server/timers.js";

// Run as the entry point (tsx src/server.ts, or node server.mjs through the release symlink).
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  await main();
