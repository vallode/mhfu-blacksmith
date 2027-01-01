/** What the server's units share: its parts, made once by startServer (start.ts). */
import type { Alerts } from "../alerts.js";
import type { Backups } from "../backup.js";
import type { EventQuests } from "../events.js";
import type { Hub } from "../hub.js";
import type { LogBook } from "../logbook.js";
import type { Pacts } from "../pacts.js";
import type { Peers } from "../peers.js";
import type { QuestLog } from "../quest-log.js";
import type { Releases } from "../releases.js";
import type { Servers } from "../servers.js";
import type { Souls } from "../souls.js";
import type { Tracker } from "../stats.js";
import type { Kept } from "./kept.js";
import type { Linking } from "./linking.js";
import type { ServerOptions } from "./options.js";
import type { Pings } from "./pings.js";
import type { PortChecks } from "./self-check.js";
import type { Sockets } from "./sockets.js";

/** A line for the journal, and the book behind the dashboard. */
export type Log = (line: string, level?: "warn" | "error") => void;

export interface Context {
  options: ServerOptions;
  /** Goes on as the server that started this process (handover.ts), not from nothing. */
  heir: boolean;
  log: Log;
  /** What a history file that can't be written says, once for each error. */
  onHistoryError: (error: unknown) => void;
  book: LogBook;
  hub: Hub;
  sockets: Sockets;
  pings: Pings;
  ports: PortChecks;
  pacts: Pacts;
  souls: Souls;
  quests: QuestLog;
  /** What's kept on disk; undefined with nowhere to. */
  kept?: Kept;
  alerts?: Alerts;
  /** Undefined without a link secret. */
  linking?: Linking;
  /** The leaderboards' samples; undefined without linking. */
  tracker?: Tracker;
  backups?: Backups;
  /** The event quests handed out, and what reads their folder again. */
  events?: { quests: EventQuests; reload: () => Promise<void> };
  releases?: { known: Releases; reload: () => unknown };
  /** The linked servers' figures and the links to them; undefined if this is the only one. */
  servers?: Servers;
  peers?: Peers;
}
