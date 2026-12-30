/** The server's settings, from the environment (listed in server.ts). */
import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ALIVE_EVERY, DEFAULT_LIMITS } from "../hub.js";
import { DEFAULT_EARLY_TESTER_UNTIL, parseCutoff, parseTeam } from "../marks.js";
import { DEFAULT_PEER_PORT, HOME, parsePeers, parseServerId } from "../peers.js";
import { DEFAULT_RELEASES_URL } from "../releases.js";
import { DEFAULT_SERVER_NAMES, parseServerNames } from "../servers.js";
import { DEFAULT_RELAY_HELP, DEFAULT_WELCOME, type ServerOptions } from "./options.js";

/** The directory systemd gives the service for its state, or for as long as it runs, if it's one. */
export const systemdDir = (kind: "STATE" | "RUNTIME") =>
  process.env[`${kind}_DIRECTORY`]?.split(":")[0] || undefined;

export function fromEnv(): ServerOptions {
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
    access:
      env.ACCESS_TEAM && env.ACCESS_AUD
        ? { team: env.ACCESS_TEAM, audience: env.ACCESS_AUD }
        : undefined,
    apiLocal: env.API_LOCAL === "1",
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
