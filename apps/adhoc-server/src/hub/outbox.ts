import { DELIVER, encodeFrame } from "../peer-wire.js";
import { PDP_HEADER } from "../protocol.js";
import { Conn } from "./conn.js";
import type { HubCore } from "./core.js";

/**
 * What connections are sent: gathered in one buffer each, and written in batches (HubOptions.flushMs).
 */
export class Outbox {
  pending = new Set<Conn>();
  /** Those of `pending` that go as soon as what's being handled is through. */
  soon = new Set<Conn>();
  flushTimer: unknown;

  constructor(private readonly hub: HubCore) {}

  /** A datagram into `to`'s output: the receiver's header (who sent it, from which port), then the payload. */
  datagram(mac: Uint8Array, port: number, to: Conn, payload: Uint8Array): void {
    if (to.server !== undefined) {
      const frame = { type: DELIVER, to: to.id, mac, port, payload } as const;
      return this.hub.options.peers?.send(to.server, encodeFrame(frame));
    }
    const size = payload.length;
    const at = this.reserve(to, PDP_HEADER + size);
    const out = to.out!;
    out.set(mac, at);
    out[at + 6] = 0;
    out[at + 7] = 0;
    out[at + 8] = port & 0xff;
    out[at + 9] = port >>> 8;
    out[at + 10] = size & 0xff;
    out[at + 11] = (size >>> 8) & 0xff;
    out[at + 12] = (size >>> 16) & 0xff;
    out[at + 13] = size >>> 24;
    out.set(payload, at + PDP_HEADER);
    this.schedule(to);
  }

  queue(conn: Conn, ...parts: Uint8Array[]): void {
    if (conn.closed) return;
    if (conn.server !== undefined) {
      // A mirror: its own server tells it what goes on. Only PTP goes all the way.
      for (const part of parts) conn.link.send(part);
      return;
    }
    for (const part of parts) {
      const at = this.reserve(conn, part.length);
      conn.out!.set(part, at);
    }
    this.schedule(conn);
  }

  /** Makes room for n more bytes in conn's output; where they go. */
  private reserve(conn: Conn, n: number): number {
    const at = conn.outLen;
    if (!conn.out || at + n > conn.out.length) {
      const grown = new Uint8Array(Math.max(conn.outHint, 2 * (at + n)));
      if (conn.out) grown.set(conn.out.subarray(0, at));
      conn.out = grown;
    }
    conn.outLen = at + n;
    return at;
  }

  private schedule(conn: Conn): void {
    if (this.hub.options.flushMs <= 0) {
      this.flush(conn);
      return;
    }
    this.pending.add(conn);
    const since = this.hub.now() - conn.flushedAt;
    // Below 0: the clock was set back.
    if (since >= 0 && since < this.hub.options.flushMs) {
      // One timer for all: whoever joins one that's set waits for that, never over flushMs.
      this.flushTimer ??= this.hub.setTimer(
        () => this.flushAll(),
        this.hub.options.flushMs - since,
      );
      return;
    }
    // Quiet until now, so nothing is won by waiting. A read's datagrams still go together.
    if (!this.soon.size) queueMicrotask(() => this.flushSoon());
    this.soon.add(conn);
  }

  private flushSoon(): void {
    const soon = [...this.soon];
    this.soon.clear();
    for (const conn of soon) {
      this.pending.delete(conn);
      this.hub.guard(conn, () => this.flush(conn)); // each its own: the rest still go
    }
  }

  /** Sends what waits for its batch (FLUSH_MS) now. */
  flushAll(): void {
    if (this.flushTimer !== undefined) this.hub.clearTimer(this.flushTimer);
    this.flushTimer = undefined;
    for (const conn of this.pending) this.hub.guard(conn, () => this.flush(conn));
    this.pending.clear();
    this.soon.clear();
  }

  flush(conn: Conn): void {
    if (!conn.outLen || conn.closed) return;
    // The link may keep what it's given until it's written, so the next
    // output gets a buffer of its own, sized from this one.
    const message = conn.out!.subarray(0, conn.outLen);
    conn.outHint = Math.max(256, Math.min(1 << 16, conn.outLen + (conn.outLen >>> 1)));
    conn.out = undefined;
    conn.outLen = 0;
    conn.flushedAt = this.hub.now();
    conn.counters.msgsOut++;
    conn.counters.bytesOut += message.length;
    this.hub.totals.msgsOut++;
    this.hub.totals.bytesOut += message.length;
    try {
      conn.link.send(message);
    } catch {
      this.hub.drop(conn, "couldn't send");
    }
  }
}
