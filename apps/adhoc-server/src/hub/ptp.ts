import type { PeerMessage } from "../peer-wire.js";
import { ptpConnectPacket, HUB, macNumber, macBytes } from "../protocol.js";
import { EMPTY } from "./bytes.js";
import { Conn, putMac } from "./conn.js";
import { PTP_CONNECT_LIMIT_MS, IN_USE } from "./constants.js";
import type { HubCore } from "./core.js";
import type { Peer } from "./federation.js";
import { translated } from "./port-offsets.js";

export const PTP_CONNECT_RETRY_MS = 250;

/**
 * PTP connections: a connect waits for its listener, then for the accept, here or on another server.
 */
export class Ptp {
  connects = new Map<string, Conn>();
  nextStream = 1;

  constructor(private readonly hub: HubCore) {}

  connectKey(conn: Conn): string {
    return `${conn.mac}:${conn.port}>${conn.dmac}:${conn.dport}`;
  }

  /** PTP's connect packet to `to`, naming `from` and its port as `to`'s PPSSPP numbers it. */
  ptpConnectFor(from: Conn, to: Conn): Uint8Array {
    return ptpConnectPacket(from.macRaw!, this.hub.offsets.portFor(from, to));
  }

  awaitListener(conn: Conn): void {
    conn.timer = this.hub.setTimer(() => this.ptpConnect(conn), PTP_CONNECT_RETRY_MS);
  }

  ptpConnect(conn: Conn): void {
    if (conn.closed) return;
    conn.connectAt ??= this.hub.now();
    const left = PTP_CONNECT_LIMIT_MS - (this.hub.now() - conn.connectAt);
    // The hub takes no PTP: nothing to wait for.
    if (conn.dmac === HUB) return this.hub.kick(conn, "no listener");
    const listener = this.hub.offsets.listenerFor(conn);
    // One in another group is none, as its game's peers are its group's.
    if (!listener || !this.hub.sessions.together(conn, listener)) {
      // Like the stock relay: wait for the listener, up to the limit.
      if (left > 0) {
        this.awaitListener(conn);
        return;
      }
      return this.hub.kick(conn, "no listener");
    }
    const before = this.connects.get(this.connectKey(conn));
    if (before && this.hub.seats.keeps(before, conn)) return this.hub.kick(conn, IN_USE);
    this.hub.seats.replace(this.connects, this.connectKey(conn), conn);
    if (listener.server === undefined)
      this.hub.outbox.queue(listener, this.ptpConnectFor(conn, listener));
    else this.connectFar(conn, listener.server, listener.addr);
    this.awaitAccept(conn, left);
  }

  awaitAccept(conn: Conn, ms: number): void {
    conn.timer = this.hub.setTimer(
      () => {
        if (conn.mode === "connect") this.hub.kick(conn, "not accepted");
      },
      Math.max(ms, 0),
    );
  }

  ptpAccept(conn: Conn): void {
    // The connect's key has the connecting end's ports, as its PPSSPP numbers them.
    const mine = this.hub.offsets.offsetFor(conn);
    const other = this.hub.offsets.pick(conn, conn.dmacNum, (offset) => {
      const there = (port: number) => translated(port, mine, offset);
      return this.connects.get(`${conn.dmac}:${there(conn.dport)}>${conn.mac}:${there(conn.port)}`);
    });
    // What was sent to a listener is for its own player to take up.
    const listener = this.hub.seats.listeners.get(`${conn.mac}:${conn.port}`);
    if (listener && this.hub.seats.keeps(listener, conn)) return this.hub.kick(conn, IN_USE);
    if (!other || other.mode !== "connect" || other.peer)
      return this.hub.kick(conn, "no connect to accept");
    this.connects.delete(this.connectKey(other));
    if (other.timer !== undefined) this.hub.clearTimer(other.timer);
    conn.mode = "ptp";
    other.mode = "ptp";
    conn.peer = other;
    other.peer = conn;
    if (other.server === undefined) this.hub.outbox.queue(other, this.ptpConnectFor(conn, other));
    else
      this.hub.federation.tellOne(other.server, {
        t: "accepted",
        stream: other.stream!.id,
        port: conn.port,
      });
    this.hub.outbox.queue(conn, this.ptpConnectFor(other, conn));
    // What the connecting end sent before it was accepted.
    if (other.inbuf.length) {
      this.hub.outbox.queue(conn, other.inbuf);
      other.inbuf = EMPTY;
    }
  }

  /** A PTP connect to a listener on another server: that server is told, and `far` is its end of it. */
  private connectFar(conn: Conn, server: number, to: string | undefined): void {
    const peer = this.hub.federation.peers.get(server)!;
    const stream = this.nextStream++;
    const far = this.hub.federation.farEnd(
      peer,
      { id: stream, ours: true },
      conn.dmac!,
      conn.dport,
    );
    far.cameFrom(to);
    far.mode = "ptp";
    far.peer = conn;
    conn.peer = far;
    const { mac, port, dmac, dport, addr } = conn;
    this.hub.federation.tellOne(server, {
      ...{ t: "connect", stream, mac: mac!, port, dmac: dmac!, dport, addr },
    });
  }

  /** A connect from another server's player, to a listener here. */
  connected(peer: Peer, message: PeerMessage & { t: "connect" }): void {
    const { stream, mac, port, dmac, dport, addr } = message;
    const to = macNumber(macBytes(dmac));
    const player = new Conn("po", this.hub.federation.farLink({}));
    player.cameFrom(addr);
    putMac(player, mac); // only to look with: it's none of the connections (byMac)
    Object.assign(player, { port, dmac, dport, dmacNum: to });
    const listener = this.hub.offsets.listenerFor(player);
    const before = this.connects.get(this.connectKey(player));
    if (
      !listener ||
      listener.server !== undefined ||
      !this.hub.sessions.together(player, listener) ||
      (before && this.hub.seats.keeps(before, player))
    )
      return this.hub.federation.tellOne(peer.id, { t: "close", stream, ours: false });
    const far = this.hub.federation.farEnd(peer, { id: stream, ours: false }, mac, port);
    Object.assign(far, { mode: "connect", dmac, dport, dmacNum: to });
    far.cameFrom(addr);
    this.hub.seats.replace(this.connects, this.connectKey(far), far);
    this.hub.outbox.queue(listener, this.ptpConnectFor(far, listener));
  }
}
