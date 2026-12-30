/** The players' TCP connections: each a `Link` to the hub, on the control port or the relay's. */
import net from "node:net";
import type { Hub, Link } from "../hub.js";
import { Backlog } from "./backlog.js";

/** Why a socket ended, for the log, from its error if it had one. */
export function endReason(error: NodeJS.ErrnoException | undefined): string | undefined {
  if (!error) return undefined;
  const code = error.code ?? error.message;
  if (code === "ECONNRESET") return "connection reset (ECONNRESET)";
  if (code === "ETIMEDOUT") return "connection timed out (ETIMEDOUT)";
  return `connection error (${code})`;
}

/** A connection that won't read what it's sent is dropped past this much; its address and everyone have a limit too (backlog.ts). */
export const OUT_LIMIT = 1 << 20;
/**
 * How the kernel looks after a connection that says nothing: a probe each
 * `initialDelay`, which also keeps a home router's entry for an idle relay
 * socket, and once one goes unanswered, one each `interval` until `count` have.
 * That has to outlast the hub's own patience (hub/constants.ts, CTL_IDLE_MS), which is
 * what ends a silent player's session: by default Node sends ten a second
 * apart, which cut a hunter whose network stalled off after 40 s.
 */
export const KEEP_ALIVE = { initialDelay: 30_000, interval: 15_000, count: 14 };

/** `KEEP_ALIVE` on a socket. An older Node, and @types/node, know only the first two. */
function keepAlive(socket: net.Socket): void {
  const { initialDelay, interval, count } = KEEP_ALIVE;
  const all = [true, initialDelay, interval, count] as unknown as [boolean, number];
  socket.setKeepAlive(...all);
}

export class Sockets {
  /** The open ones, by the link the hub knows each as. */
  readonly open = new Map<Link, net.Socket>();
  /** Why this end closed a socket itself, for the log. */
  private readonly cut = new WeakMap<net.Socket, string>();
  readonly ctl = net.createServer((socket) => this.accept("ctl", socket));
  readonly po = net.createServer((socket) => this.accept("po", socket));

  constructor(
    private readonly hub: Hub,
    private readonly backlog = new Backlog<net.Socket>(),
  ) {}

  linkOf(socket: net.Socket): Link {
    const { backlog, cut } = this;
    const stop = (which: net.Socket, why: string) => {
      cut.set(which, why);
      which.destroy();
    };
    const link: Link = {
      ip: socket.remoteAddress,
      send(data) {
        if (socket.writableLength > OUT_LIMIT) {
          stop(socket, "stopped reading");
          return;
        }
        socket.write(data);
        const over = backlog.wrote(socket);
        if (over) stop(over, "stopped reading, with too much waiting for its address or in all");
      },
      close() {
        socket.end();
        socket.destroySoon();
        if (socket.destroyed) return;
        // One that won't read what's left (a frozen PPSSPP) doesn't stay for its keepalive.
        const kill = setTimeout(() => socket.destroy(), 5000);
        kill.unref();
        socket.once("close", () => clearTimeout(kill));
      },
    };
    this.open.set(link, socket);
    return link;
  }

  /** Feeds the hub what a connection it knows as `link` reads. */
  wire(socket: net.Socket, link: Link): void {
    keepAlive(socket); // one handed over too: an older release may have set it otherwise
    socket.on("data", (chunk) => this.hub.data(link, chunk));
    let error: NodeJS.ErrnoException | undefined;
    socket.on("error", (e) => (error ??= e));
    socket.on("close", () => {
      this.open.delete(link);
      this.hub.closed(link, this.cut.get(socket) ?? endReason(error));
    });
  }

  /** Takes a new connection on one of the ports. */
  accept(kind: "ctl" | "po", socket: net.Socket): void {
    socket.setNoDelay(true);
    const link = this.linkOf(socket);
    this.hub.open(kind, link);
    this.wire(socket, link);
  }

  /** Connections as their far ends. */
  peersOf(links: Link[]) {
    return links.flatMap((link) => {
      const socket = this.open.get(link);
      return socket?.remoteAddress && socket.remotePort
        ? [{ address: socket.remoteAddress, port: socket.remotePort }]
        : [];
    });
  }
}
