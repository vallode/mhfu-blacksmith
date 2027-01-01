import { Beacon } from "./beacon.js";
import { Chat } from "./chat.js";
import { Conn, isToldOf, macKeyAt } from "./conn.js";
import { Connections } from "./connections.js";
import { Control } from "./control.js";
import { Federation } from "./federation.js";
import { Figures } from "./figures.js";
import { Ghosts } from "./ghosts.js";
import { Groups } from "./groups.js";
import { Halls } from "./halls.js";
import { Handover } from "./handover-state.js";
import { Identities } from "./identities.js";
import { Journal } from "./journal.js";
import { decrement } from "./maps.js";
import type { HubOptions } from "./options.js";
import { Outbox } from "./outbox.js";
import { PortOffsets } from "./port-offsets.js";
import { Ptp } from "./ptp.js";
import { Relay } from "./relay.js";
import { Seats } from "./seats.js";
import { Sessions } from "./sessions.js";
import { Throttle } from "./throttle.js";

/**
 * The hub's parts and what they share: its options, clock, timers and totals, and the end of a
 * connection, which every part has something to forget at. Each part keeps its own state and finds
 * the others here; hub.ts has what server.ts sees.
 */
export class HubCore {
  readonly now: () => number;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;

  /** The totals this hub was handed, if it took over from another process's. */
  inherited?: Readonly<HubCore["totals"]>;
  readonly totals = {
    msgsIn: 0,
    bytesIn: 0,
    msgsOut: 0,
    bytesOut: 0,
    pdpIn: 0,
    pdpBroadcasts: 0,
    pdpHub: 0,
    pdpDelivered: 0,
    pdpSkipped: 0,
    /** Datagrams let go past PDP_PACKETS or PDP_BYTES. */
    pdpLimited: 0,
    refused: 0,
    /** Throws caught on the way in (Hub.failed): a bug, each one logged with its stack. */
    errors: 0,
    /** Control logins, and the ends of logged-in control connections. */
    logins: 0,
    logouts: 0,
  };

  readonly registry = new Connections(this);
  readonly sessions = new Sessions(this);
  readonly throttle = new Throttle(this);
  readonly journal = new Journal(this);
  readonly outbox = new Outbox(this);
  readonly chat = new Chat(this);
  readonly identities = new Identities(this);
  readonly halls = new Halls(this);
  readonly groups = new Groups(this);
  readonly control = new Control(this);
  readonly relay = new Relay(this);
  readonly seats = new Seats(this);
  readonly offsets = new PortOffsets(this);
  readonly ptp = new Ptp(this);
  readonly ghosts = new Ghosts(this);
  readonly beacon = new Beacon(this);
  readonly federation = new Federation(this);
  readonly figures = new Figures(this);
  readonly handover = new Handover(this);

  constructor(readonly options: HubOptions) {
    this.now = options.now ?? Date.now;
    const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    // A timer's throw would end the process from the event loop, as a packet's would.
    this.setTimer = (fn, ms) => setTimer(() => this.guard(undefined, fn), ms);
    this.clearTimer =
      options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  /** Runs `fn`, and what it throws goes to `failed`, for `conn` if one. */
  guard(conn: Conn | undefined, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      this.failed(error, conn);
    }
  }

  /**
   * A throw caught where it would otherwise end the process, and with it every
   * player's session (systemd starts another, but halls and quests are over):
   * counted (`errors`) and logged with its stack, and the connection it came
   * from, if any, dropped, as what the hub knows of it may be half changed.
   * Everyone else goes on. server.ts's API calls come here too, as `where`.
   */
  failed(error: unknown, conn?: Conn, where?: string): void {
    this.totals.errors++;
    const from = conn
      ? `error from ${conn.kind} ${conn.mac ?? conn.waitingFor ?? conn.addr ?? "?"}`
      : where
        ? `${where}: error`
        : "error";
    this.options.log?.(`${from}: ${(error as Error)?.stack ?? String(error)}`, "error");
    if (!conn) return;
    try {
      this.drop(conn, "server error");
    } catch {
      // It threw again: drop takes it off the connections first, before what can throw.
    }
    try {
      conn.link.close("server error");
    } catch {
      // Already gone.
    }
  }

  kick(conn: Conn, reason: string): void {
    this.outbox.flush(conn);
    this.drop(conn, reason);
    try {
      conn.link.close(reason);
    } catch {
      // Already gone.
    }
  }

  drop(conn: Conn, reason: string): void {
    if (conn.closed) return;
    // First what can't throw, so a throw after (Hub.failed) leaves it gone.
    conn.closed = true;
    this.sessions.removeLogin(conn);
    if (conn.server !== undefined) this.federation.forgetMirror(conn);
    else {
      this.registry.removeOwn(conn);
      // Before what it leads to here, so the others work that out by themselves.
      if (conn.kind === "ctl" && conn.mac)
        this.federation.tell({
          t: "logout",
          id: conn.id,
          ...(reason === "logged in again" && { replaced: true }),
        });
      else if (isToldOf(conn)) this.federation.tell({ t: "gone", id: conn.id });
      if (conn.kind === "ctl" && conn.mac) this.sessions.noteEnd(conn, reason);
      this.journal.logDrop(conn, reason);
    }
    this.outbox.pending.delete(conn);
    this.outbox.soon.delete(conn);
    if (conn.addrKey !== undefined && conn.server === undefined)
      decrement(this.registry.perIp, conn.addrKey);
    if (conn.counted && conn.mac) decrement(this.registry.perMac, macKeyAt(conn));
    if (conn.timer !== undefined) this.clearTimer(conn.timer);
    this.relay.unhold(conn);
    if (conn.initTimer !== undefined) this.clearTimer(conn.initTimer);
    if (conn.waitingFor) {
      const sockets = this.relay.waiting.get(conn.waitingFor);
      sockets?.delete(conn);
      if (sockets && !sockets.size) this.relay.waiting.delete(conn.waitingFor);
    }
    if (conn.kind === "ctl") {
      const cutOff = conn.server !== undefined && !this.federation.peers.has(conn.server);
      this.groups.leave(conn);
      if (conn.mac && this.sessions.users.get(conn.mac) === conn)
        this.sessions.handBack(conn, cutOff);
      else if (conn.mac && !cutOff) this.sessions.leaveBehind(conn, reason === "logged in again");
      if (conn.mac) {
        this.offsets.reoffset(conn);
        this.seats.settlePorts(conn.mac);
      }
      return;
    }
    this.seats.forgetRival(conn);
    const key = `${conn.mac}:${conn.port}`;
    const ports = this.seats.pdps.get(conn.macNum);
    const placed = ports?.get(conn.port) === conn || this.seats.listeners.get(key) === conn;
    if (ports?.get(conn.port) === conn) {
      ports.delete(conn.port);
      if (!ports.size) this.seats.pdps.delete(conn.macNum);
      this.offsets.reoffset(conn);
    }
    if (this.seats.listeners.get(key) === conn) this.seats.listeners.delete(key);
    if (this.ptp.connects.get(this.ptp.connectKey(conn)) === conn)
      this.ptp.connects.delete(this.ptp.connectKey(conn));
    if (placed && conn.server === undefined) this.seats.leftAt(conn);
    if (placed) this.seats.reseat(conn);
    // A stock postoffice closes a PTP connection's other end with it.
    const peer = conn.peer;
    if (peer && !peer.closed) {
      peer.peer = undefined;
      this.kick(peer, "peer closed");
    }
    if (placed) this.seats.seatRivals(conn.mac!);
  }
}
