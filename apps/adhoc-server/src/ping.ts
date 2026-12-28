/**
 * Mossie's /ping: how far a linked player's PPSSPP is from this server, as
 * the kernel measures it on that player's own connections.
 *
 *   POST /ping {discordId} → {linked, hunters: [{name, village, hall?, training?, ms?, lowMs?, jitterMs?, resent?}]}
 *
 * Neither PPSSPP nor the PRO protocol answer anything the server could time
 * (PPSSPP's pings only go one way), but TCP times every segment the server
 * sends until it's acknowledged. `ss -ti` reads that from the kernel for each
 * connection: the smoothed round trip (`rtt:<srtt>/<rttvar>`), the lowest seen
 * in the last few minutes (`minrtt:`), and how many segments were sent again
 * (`retrans:<now>/<total>` against `segs_out:`). It's the real path the
 * game's packets take, PPSSPP's relay included, with no change to the disc;
 * it only needs the player online, with a proven hunter (link.ts).
 *
 * Each hunter's figures come from its login's control connection and its
 * relay sockets: `ms` and `jitterMs` from the busiest (most segments sent,
 * so the most samples), `lowMs` the lowest of any, `resent` the share of all
 * their segments that were sent again. `lowMs` is the one to show as a
 * player's ping: `ms` is how long acknowledgements take, and many systems hold
 * those back, up to 40 ms and more, while the game's packets don't wait for them.
 * `ms` far above that is queueing on the way. A hunter
 * online whose connections `ss` doesn't know (no `ss`, or it failed) is
 * listed without figures.
 *
 * With linked servers (peers.ts) only the one a hunter plays over has those
 * connections, so if that's another it is asked (hub.ts's measureFar). Without
 * its answer there are no figures, even if some other connection of the
 * hunter's is here: they'd be of a path its game doesn't take.
 */

import { execFile } from "node:child_process";
import type { ApiReply } from "./api.js";
import { isTraining } from "./hall.js";
import { hallOf, VILLAGE_GROUP } from "./live.js";

/** What the kernel knows of one connection, in ms. */
export interface TcpInfo {
  rtt: number;
  rttVar: number;
  minRtt?: number;
  /** Segments sent, and of those sent again. */
  segsOut: number;
  retrans: number;
}

/** A connection's far end, as Node gives it (`::ffff:1.2.3.4` for IPv4 on a dual-stack socket). */
export interface Peer {
  address: string;
  port: number;
}

/** The key a connection is found by: its far end, IPv4 as IPv4. */
export function peerKey(address: string, port: number): string {
  const plain = address.replace(/^\[|\]$/g, "").replace(/^::ffff:(?=\d+\.)/i, "");
  return `${plain.toLowerCase()}|${port}`;
}

const number = (info: string, re: RegExp): number | undefined => {
  const m = re.exec(info);
  return m ? Number(m[1]) : undefined;
};

/**
 * `ss -tinH state established ...`'s output, by far end. With one state asked
 * for, a connection is a line `Recv-Q Send-Q local peer`, then its details
 * on an indented line.
 */
export function parseSs(output: string): Map<string, TcpInfo> {
  const out = new Map<string, TcpInfo>();
  let peer: string | undefined;
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      const fields = line.trim().split(/\s+/);
      const m = /^(.*):(\d+)$/.exec(fields[fields.length - 1] ?? "");
      peer = m ? peerKey(m[1]!, Number(m[2])) : undefined;
      continue;
    }
    if (!peer) continue;
    const rtt = /\brtt:([\d.]+)\/([\d.]+)/.exec(line);
    if (rtt) {
      out.set(peer, {
        rtt: Number(rtt[1]),
        rttVar: Number(rtt[2]),
        minRtt: number(line, /\bminrtt:([\d.]+)/),
        segsOut: number(line, /\bsegs_out:(\d+)/) ?? 0,
        retrans: number(line, /\bretrans:\d+\/(\d+)/) ?? 0,
      });
    }
    peer = undefined;
  }
  return out;
}

/** How long `ss` may take. */
const SS_MS = 2000;

/** The kernel's view of every established connection to `ports`, from `ss`; empty where there's no `ss` (macOS). */
export function readTcpInfo(ports: number[]): Promise<Map<string, TcpInfo>> {
  const filter = ["("];
  ports.forEach((port, i) => filter.push(...(i ? ["or"] : []), "sport", "=", `:${port}`));
  filter.push(")");
  return new Promise((resolve) => {
    execFile(
      "ss",
      ["-tinH", "state", "established", ...filter],
      { timeout: SS_MS, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => resolve(error ? new Map() : parseSs(stdout)),
    );
  });
}

/** One login of a linked hunter, with the far end of each of its connections (hub.ts's linkedLinks). */
export interface HunterPeers {
  hunter: string;
  group?: string;
  peers: Peer[];
  /** Of a player who plays over another server: that server, and the player there. */
  far?: FarPlayer;
}

export interface FarPlayer {
  server: number;
  mac: string;
}

/** One login's figures. */
export interface PingFigures {
  /** The busiest connection's smoothed round trip, the wait for acknowledgements included, and how much it varies. */
  ms: number;
  jitterMs: number;
  /** The lowest round trip of any of its connections lately: the player's ping. */
  lowMs: number;
  /** The share of its segments sent again, 0 to 1. */
  resent: number;
}

/** The figures are left out when they can't be told. */
export interface PingHunter extends Partial<PingFigures> {
  name: string;
  village: boolean;
  hall?: number;
  /** In the Training School's Group Training; left out when it isn't. */
  training?: true;
}

const round = (ms: number) => Math.round(ms * 10) / 10;

/** One login's figures from its connections' kernel info; undefined when none of them is known. */
export function summarise(peers: Peer[], info: Map<string, TcpInfo>): PingFigures | undefined {
  const known = peers.flatMap((p) => info.get(peerKey(p.address, p.port)) ?? []);
  if (!known.length) return undefined;
  const busiest = known.reduce((a, b) => (b.segsOut > a.segsOut ? b : a));
  const low = Math.min(...known.map((k) => k.minRtt ?? k.rtt));
  const segs = known.reduce((n, k) => n + k.segsOut, 0);
  const again = known.reduce((n, k) => n + k.retrans, 0);
  return {
    ms: round(busiest.rtt),
    jitterMs: round(busiest.rttVar),
    lowMs: round(low),
    resent: resentShare(again, segs),
  };
}

/** The share of segments sent again, to a hundredth of a percent. */
export const resentShare = (again: number, sent: number) =>
  sent ? Math.round((again / sent) * 10_000) / 10_000 : 0;

/** A mean ping, and how many players it's of. */
export interface AveragePing {
  ms: number;
  players: number;
}

/** The mean ping (lowMs) of these players, each counting once, and of how many it is; undefined when none of them is known. */
export function averagePing(
  players: readonly { peers: Peer[] }[],
  info: Map<string, TcpInfo>,
): AveragePing | undefined {
  const known = players.flatMap(({ peers }) => summarise(peers, info)?.lowMs ?? []);
  return known.length
    ? { ms: round(known.reduce((n, ms) => n + ms, 0) / known.length), players: known.length }
    : undefined;
}

/**
 * The fewest players /status gives an average ping of: one of fewer is about
 * those few's own lines. It keeps the number meaningful, not anyone's ping
 * secret: someone's own extra logins count too.
 */
const PUBLIC_PLAYERS = 3;

/**
 * The average ping /status gives, in whole ms, from each server's own: every
 * player counts once. The averages can be a minute old, so `hunters`, who's
 * online now, has to be enough too.
 */
export function publicPing(averages: readonly AveragePing[], hunters: number): number | undefined {
  const players = averages.reduce((n, a) => n + a.players, 0);
  if (Math.min(players, hunters) < PUBLIC_PLAYERS) return undefined;
  return Math.round(averages.reduce((n, a) => n + a.ms * a.players, 0) / players);
}

export interface PingParts {
  /** The account's linked hunters (link.ts's Linker.hunters). */
  hunters(discordId: string): { id: string; saveName: string }[];
  /** The logins of these hunters online now. */
  online(hunters: ReadonlySet<string>): HunterPeers[];
  /** The kernel's view of the server's connections (readTcpInfo). */
  tcpInfo(): Promise<Map<string, TcpInfo>>;
  /** What another server measures of a player; undefined when it can't, or doesn't answer. */
  measureFar(player: FarPlayer): Promise<PingFigures | undefined>;
}

export const PING_PATH = "/ping";

const isId = (v: unknown): v is string => typeof v === "string" && /^\d{1,24}$/.test(v);

/** A signed POST /ping. */
export async function handlePing(parts: PingParts, body: string): Promise<ApiReply> {
  let input: Record<string, unknown>;
  try {
    input = JSON.parse(body) as Record<string, unknown>;
    if (!input || typeof input !== "object") throw new Error();
  } catch {
    return { status: 400, json: { error: "not JSON" } };
  }
  if (!isId(input.discordId)) return { status: 400, json: { error: "discordId" } };
  const rows = parts.hunters(input.discordId);
  const names = new Map(rows.map((r) => [r.id, r.saveName]));
  const logins = rows.length ? parts.online(new Set(names.keys())) : [];
  const info = logins.some((l) => !l.far) ? parts.tcpInfo() : new Map<string, TcpInfo>();
  const figures = await Promise.all(
    logins.map(async ({ far, peers }) =>
      far ? parts.measureFar(far) : summarise(peers, await info),
    ),
  );
  const hunters: PingHunter[] = [];
  for (const [k, login] of logins.entries()) {
    const hall = hallOf(login.group);
    hunters.push({
      name: names.get(login.hunter) ?? "",
      village: login.group === VILLAGE_GROUP,
      ...(hall === undefined ? {} : { hall }),
      ...(isTraining(login.group) ? { training: true } : {}),
      ...figures[k],
    });
  }
  return { status: 200, json: { linked: rows.length > 0, hunters } };
}
