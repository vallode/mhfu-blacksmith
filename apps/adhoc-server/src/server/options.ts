/** What a server is started with, and what starting one gives. */
import type { Successor } from "../handover.js";
import type { Hub, HubOptions } from "../hub.js";
import type { LogBook } from "../logbook.js";
import type { TeamEntry } from "../marks.js";
import type { Monitor } from "../monitor.js";
import type { PeerAddress, Peers } from "../peers.js";
import type { readTcpInfo } from "../ping.js";
import type { ServerName } from "../servers.js";
import type { StatsStore } from "../stats.js";

export interface ServerOptions extends Omit<HubOptions, "peers"> {
  /** Linked servers (peers.ts); undefined: this is the only one. */
  linked?: { self: number; secret: string; below: PeerAddress[]; port: number };
  /** What the servers are called (servers.ts). */
  serverNames?: Map<number, ServerName>;
  host: string;
  ctlPort: number;
  poPort: number;
  statsHost: string;
  /** Checks Cloudflare Access's token on what reaches the stats port from outside (access.ts); undefined: not checked. */
  access?: { team: string; audience: string };
  /** Answers the bot's API on the status port only to the machine itself: it comes through the tunnel. */
  apiLocal?: boolean;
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
  /** How often the players' ports are checked, for the alerts (default CHECK_EVERY_MS). */
  checkMs?: number;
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
