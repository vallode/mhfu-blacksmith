/**
 * What the dashboard's /events stream carries, as the server sends it
 * (server/dashboard-stream.ts) and the page reads it (client.ts). Types only.
 * An older release's page may read a newer server's stream for a moment, and
 * the other way about, over a deploy: what's added here is optional there.
 */
import type { ClientStats } from "../hub.js";
import type { LogLine } from "../logbook.js";
import type { Sample } from "../monitor.js";
import type { LinkView, ServerView } from "../servers.js";
import type { UniqueView } from "../unique.js";

/** The server's picture as of a sample. */
export interface LiveView {
  at: number;
  /** Hunters logged in. */
  users: number;
  connections: number;
  /** Everyone, and those in the village, as the newest sample has them; undefined before the first. */
  hunters?: number;
  village?: number;
  /** `name` is the game's product code, a slash and the group's own name. */
  groups: { name: string; members: number }[];
  halls: { hall: number; hunters: number }[];
  /** By MAC. */
  clients: Record<string, ClientStats>;
  /** The linked servers and the links between them; undefined if this is the only one. */
  servers?: ServerView[];
  links?: LinkView[];
  /** Different players, counted every few seconds. */
  unique?: UniqueView;
}

/** The lists of the history: this server's, or another's with its number after ("recent:1"). */
export type SampleList = "recent" | "minutes" | "hours";
export type HistoryPiece = { log?: LogLine[] } & {
  [list in SampleList | `${SampleList}:${number}`]?: Sample[];
};

/** Once the history is sent. */
export interface Hello {
  release?: string;
  startedAt: number;
  everyMs: number;
  live: LiveView;
}

export interface DashboardEvents {
  history: HistoryPiece;
  hello: Hello;
  /** This server's, each second. */
  sample: { sample: Sample; live: LiveView };
  /** Another server's. */
  other: { id: number; sample: Sample };
  log: LogLine;
}
