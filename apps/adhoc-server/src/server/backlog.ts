/**
 * What waits to be sent to players who don't read it. One connection may hold OUT_LIMIT
 * (sockets.ts), but one address can open hundreds and leave them all unread, so the connections of
 * an address share an allowance, and all of them together another: without those, two addresses
 * could take a small machine's memory.
 *
 * Only a connection past its socket's high-water mark counts. Node says `drain` once such a one has
 * been read to the end, so what's counted never outlasts the reading; the rest hold little.
 */
import { addressKey } from "../link.js";

/** What the connections of one address (addressKey) may have waiting: a carrier's NAT has several players. */
export const BACKLOG_PER_ADDRESS = 16 << 20;
/** ... and everyone's together: what the smallest machine has to spare. */
export const BACKLOG_MAX = 128 << 20;

/** What it needs of a net.Socket. */
interface Socket {
  readonly remoteAddress?: string;
  readonly writableLength: number;
  readonly writableHighWaterMark: number;
  on(event: "drain" | "close", listener: () => void): unknown;
}

interface Held {
  address: string;
  bytes: number;
}

export class Backlog<S extends Socket> {
  total = 0;
  private readonly held = new Map<S, Held>();
  private readonly byAddress = new Map<string, number>();
  private readonly known = new WeakSet<S>();

  constructor(
    private readonly perAddress = BACKLOG_PER_ADDRESS,
    private readonly max = BACKLOG_MAX,
  ) {}

  /**
   * Counts what a socket just written to has waiting. Gives the socket to cut for it, if any: this
   * one past its address's allowance, or past everyone's, the one with the most of the address
   * with the most, so a player whose network stalls isn't cut for a stranger's.
   */
  wrote(socket: S): S | undefined {
    const waiting = socket.writableLength;
    if (waiting < socket.writableHighWaterMark) {
      if (this.held.has(socket)) this.forget(socket);
      return undefined;
    }
    let held = this.held.get(socket);
    if (!held) {
      held = { address: addressKey(socket.remoteAddress ?? ""), bytes: 0 };
      this.held.set(socket, held);
      if (!this.known.has(socket)) {
        this.known.add(socket);
        socket.on("drain", () => this.forget(socket));
        socket.on("close", () => this.forget(socket));
      }
    }
    this.count(held, waiting - held.bytes);
    if (this.byAddress.get(held.address)! > this.perAddress) return socket;
    return this.total > this.max ? this.worst() : undefined;
  }

  forget(socket: S): void {
    const held = this.held.get(socket);
    if (!held) return;
    this.held.delete(socket);
    this.count(held, -held.bytes);
  }

  private count(held: Held, more: number): void {
    held.bytes += more;
    this.total += more;
    const left = (this.byAddress.get(held.address) ?? 0) + more;
    if (left > 0) this.byAddress.set(held.address, left);
    else this.byAddress.delete(held.address);
  }

  private worst(): S | undefined {
    let address: string | undefined;
    for (const [a, bytes] of this.byAddress)
      if (address === undefined || bytes > this.byAddress.get(address)!) address = a;
    let worst: [S, Held] | undefined;
    for (const entry of this.held)
      if (entry[1].address === address && (!worst || entry[1].bytes > worst[1].bytes))
        worst = entry;
    return worst?.[0];
  }
}
