import { addressKey } from "../link.js";
import { Conn, ownAddress, who } from "./conn.js";
import {
  LOG_LINES,
  LOG_ADDRESS_SHARE,
  LOG_ADDRESS_LINES,
  LOG_STRANGER_LINES,
} from "./constants.js";
import type { HubCore } from "./core.js";
import { remember } from "./maps.js";
import { type Bucket, type Rate, take, full } from "./rate.js";

/** A player's PTP failures are logged at most this often: a game may try again and again. */
export const PTP_LOG_MS = 5000;

/**
 * A login that ends after this long with nothing from its player is logged with how long:
 * PPSSPP pings every 2 s, so it was cut off that long before, whatever ended it.
 */
export const QUIET_LOG_MS = 5000;

/** What's left of the log for someone, and the lines of theirs left out since the last. */
export interface LogRoom {
  room: Bucket;
  missed: number;
}

/** Takes a line from someone's room in the log; whether there was one, or it's counted as left out. */
export function roomFor(log: LogRoom, rate: Rate, now: number, share = 1): boolean {
  if (take(log.room, rate, now, share)) return true;
  log.missed++;
  return false;
}

/** What the next line says of those left out before it, which are then said. */
export function leftOut(log: LogRoom, whose: string): string {
  const { missed } = log;
  log.missed = 0;
  return missed ? ` (${missed} earlier lines of ${whose} left out)` : "";
}

/**
 * The hub's lines of the server's log: how each connection ends and PTP failures, kept within what
 * each player and address has room for.
 */
export class Journal {
  /** Each MAC's room in the log (LOG_LINES), and the lines left out since the last. */
  private logged = new Map<string, LogRoom>();
  /** ... each address's for all its players (LOG_ADDRESS_SHARE). */
  private loggedAt = new Map<string, LogRoom>();
  /** ... each address's with no player (LOG_ADDRESS_LINES), and what they have together (LOG_STRANGER_LINES). */
  private loggedFrom = new Map<string, LogRoom>();
  private loggedStrangers?: LogRoom;

  constructor(private readonly hub: HubCore) {}

  /** A line of the log on a login, if its MAC (LOG_LINES) and its address (LOG_ADDRESS_SHARE) have room for one. */
  logSession(login: Conn, line: () => string): void {
    if (!this.hub.options.log) return;
    const now = this.hub.now();
    const mac = login.mac!;
    const last = this.logged.get(mac) ?? { room: full(LOG_LINES, now), missed: 0 };
    remember(this.logged, mac, last);
    if (!roomFor(last, LOG_LINES, now)) return;
    const { addrKey } = login;
    let here: LogRoom | undefined;
    if (addrKey !== undefined) {
      const room = full(LOG_LINES, now, LOG_ADDRESS_SHARE);
      here = this.loggedAt.get(addrKey) ?? { room, missed: 0 };
      remember(this.loggedAt, addrKey, here);
      if (!roomFor(here, LOG_LINES, now, LOG_ADDRESS_SHARE)) return;
    }
    this.hub.options.log(
      line() + leftOut(last, "this MAC's") + (here ? leftOut(here, "this address's") : ""),
    );
  }

  /** A line of the log on a connection with no player of its own, if its address and all of them have room for one. */
  logStranger(addr: string | undefined, line: string): void {
    if (!this.hub.options.log) return;
    const now = this.hub.now();
    const key = addr === undefined ? "" : addressKey(addr);
    const last = this.loggedFrom.get(key) ?? { room: full(LOG_ADDRESS_LINES, now), missed: 0 };
    remember(this.loggedFrom, key, last);
    const all = (this.loggedStrangers ??= { room: full(LOG_STRANGER_LINES, now), missed: 0 });
    if (!roomFor(last, LOG_ADDRESS_LINES, now) || !roomFor(all, LOG_STRANGER_LINES, now)) return;
    this.hub.options.log(line + leftOut(last, "this address's") + leftOut(all, "all addresses'"));
  }

  /**
   * A control connection's end, with what it got to (a player who never
   * joins a group, or never opens a relay socket, can't be seen); a relay
   * socket's only when it ends before its init is through, or was a PTP
   * connection that failed (logPtp). Others (a PDP socket replaced, a PTP
   * connection closing) are everyday.
   */
  logDrop(conn: Conn, reason: string): void {
    if (conn.kind === "ctl" && conn.mac) this.hub.totals.logouts++;
    if (!this.hub.options.log || (conn.link.own && !conn.mac)) return;
    if (conn.kind === "po") {
      if (conn.mode === "init")
        this.logStranger(
          conn.addr,
          `relay from ${conn.addr ?? "?"} (MAC ${conn.mac ?? conn.waitingFor ?? "?"}) dropped: ${reason}`,
        );
      else this.logPtp(conn, reason);
      return;
    }
    const seconds = Math.round((this.hub.now() - conn.openedAt) / 1000);
    if (!conn.mac) {
      this.logStranger(
        conn.addr,
        `control from ${conn.addr ?? "?"} dropped before login after ${seconds} s: ${reason}`,
      );
      return;
    }
    this.logSession(conn, () => {
      // Not by a relay socket opened well after it was last heard: the player on their way back.
      const relays = this.hub.registry
        .relaysOf(conn.mac!)
        .filter((po) => po.openedAt < conn.heardAt + QUIET_LOG_MS && ownAddress(po, conn));
      const quiet = this.hub.now() - Math.max(conn.heardAt, ...relays.map((po) => po.heardAt));
      const cutOff =
        quiet >= QUIET_LOG_MS && !reason.startsWith("silent")
          ? ` (nothing heard for ${Math.round(quiet / 1000)} s)`
          : "";
      return (
        `logout ${who(conn)} after ${seconds} s: ${reason}${cutOff}; ` +
        `group ${this.whereabouts(conn)}, relay sockets ${conn.relaySockets}, ` +
        `hunter ${conn.hunter ? conn.hunter.slice(0, 8) : "not proven"}`
      );
    });
  }

  /**
   * A PTP connection that never got through, or broke. The game holds a party together over
   * these, so the end of one is what its players see as a communication error.
   */
  private logPtp(conn: Conn, reason: string): void {
    const failed = conn.mode === "connect";
    // Either end closing an open one is how they all end; "peer closed" is the other's end again.
    const broke =
      conn.mode === "ptp" && reason !== "closed by the player" && reason !== "peer closed";
    if (!failed && !broke) return;
    const login = this.hub.sessions.loginOf(conn);
    const now = this.hub.now();
    // Of a login's own address only: anyone else's would use up what its player has.
    const voice = this.hub.sessions.voiceOf(conn);
    if (voice) {
      if (voice.ptpLoggedAt !== undefined && now - voice.ptpLoggedAt < PTP_LOG_MS) return;
      voice.ptpLoggedAt = now;
    }
    const other = this.hub.sessions.users.get(conn.dmac!);
    const ends =
      `${login ? who(login) : `${conn.mac} (not logged in)`} port ${conn.port} to ` +
      `${other ? who(other) : `${conn.dmac} (not logged in)`} port ${conn.dport}`;
    const line = failed
      ? `ptp ${ends} failed after ${now - (conn.connectAt ?? now)} ms: ${reason}`
      : `ptp ${ends} broke: ${reason}`;
    if (voice) this.logSession(voice, () => line);
    else this.logStranger(conn.addr, line);
  }

  /** The group a login ends in; with none, how far it got, to tell why a player never joined one. */
  private whereabouts(conn: Conn): string {
    if (conn.group) return conn.group.text;
    const ago = (at: number) => `${Math.round((this.hub.now() - at) / 1000)} s before`;
    const notes = [
      conn.left ? `left ${conn.left.group} ${ago(conn.left.at)}` : "never joined",
      conn.scans
        ? `${conn.scans} ${conn.scans === 1 ? "scan" : "scans, the last"} ${ago(conn.scanAt)}`
        : "no scan",
    ];
    if (conn.strayLeaves) notes.push(`left with no group ${conn.strayLeaves}x`);
    return `none (${notes.join("; ")})`;
  }
}
