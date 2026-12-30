/** The dashboard's server-sent events: framing, a slow reader's limits, and the history in pieces. */
import type http from "node:http";
import { OUT_LIMIT } from "./sockets.js";

/** What a server-sent events stream writes to. */
export interface EventSink {
  readonly writableLength: number;
  write(chunk: string): unknown;
  destroy(): unknown;
}

/** The events a dashboard is sent as they come. */
export type EventKind = "sample" | "log" | "other";

/** Formats one server-sent event frame so multiple viewers share a single serialization. */
export function formatEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Maximum log lines buffered while an opening dashboard takes its history. */
export const WAITING_LOGS = 1000;
/** Maximum samples buffered per stream while an opening dashboard takes its history. */
export const WAITING_SAMPLES = 60;

class BoundedFrames {
  private readonly items: string[] = [];
  private head = 0;

  constructor(private readonly cap: number) {}

  push(frame: string): void {
    this.items.push(frame);
    if (this.items.length - this.head > this.cap) {
      this.head++;
      if (this.head >= this.cap) {
        this.items.splice(0, this.head);
        this.head = 0;
      }
    }
  }

  drain(send: (frame: string) => boolean): boolean {
    for (let i = this.head; i < this.items.length; i++) {
      if (!send(this.items[i]!)) return false;
    }
    return true;
  }
}

/**
 * Bounds events that arrive while an opening dashboard is still receiving its
 * history: up to WAITING_SAMPLES samples (and WAITING_SAMPLES per peer) and up
 * to WAITING_LOGS log lines, dropping oldest entries if a slow open falls behind.
 */
export class WaitingEvents {
  private readonly samples = new BoundedFrames(WAITING_SAMPLES);
  private readonly others = new Map<number, BoundedFrames>();
  private readonly logs = new BoundedFrames(WAITING_LOGS);

  push(kind: EventKind, frame: string, key?: number): void {
    if (kind === "sample") {
      this.samples.push(frame);
    } else if (kind === "other") {
      const id = key ?? 0;
      let queue = this.others.get(id);
      if (!queue) {
        queue = new BoundedFrames(WAITING_SAMPLES);
        this.others.set(id, queue);
      }
      queue.push(frame);
    } else {
      this.logs.push(frame);
    }
  }

  drain(send: (frame: string) => boolean): boolean {
    if (!this.logs.drain(send)) return false;
    if (!this.samples.drain(send)) return false;
    for (const queue of this.others.values()) {
      if (!queue.drain(send)) return false;
    }
    return true;
  }
}

/**
 * Sends pre-formatted SSE frames down `res`, dropping a reader once `limit`
 * bytes wait for it. Returns false once dropped.
 */
export function rawEventSender(res: EventSink, limit = OUT_LIMIT) {
  return (frame: string): boolean => {
    if (res.writableLength > limit) {
      res.destroy();
      return false;
    }
    res.write(frame);
    return true;
  };
}

/**
 * Sends events down `res`, and drops a reader that has stopped reading once
 * `limit` bytes wait for it (a frozen tunnel, a sleeping laptop), as the
 * relay drops a socket. Returns false once it has.
 */
export function eventSender(res: EventSink, limit = OUT_LIMIT) {
  const sendRaw = rawEventSender(res, limit);
  return (event: string, data: unknown): boolean => sendRaw(formatEvent(event, data));
}

/** How many samples or log lines an opening dashboard is sent at a time. */
const PIECE = 100;
/**
 * Sends lists as `history` events of up to PIECE items each, letting the relay
 * read between them: 30 days of samples as one event held every player up for
 * 10 to 20 ms. Waits for a reader that is behind; false if it has gone.
 */
export async function sendHistory(
  res: http.ServerResponse,
  send: (event: string, data: unknown) => boolean,
  lists: Record<string, readonly unknown[]>,
): Promise<boolean> {
  for (const [name, list] of Object.entries(lists)) {
    for (let k = 0; k < list.length; k += PIECE) {
      if (res.destroyed || !send("history", { [name]: list.slice(k, k + PIECE) })) return false;
      if (res.writableNeedDrain)
        await new Promise<void>((resolve) => {
          const done = () => {
            res.off("drain", done).off("close", done);
            resolve();
          };
          res.on("drain", done).on("close", done);
        });
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return !res.destroyed;
}
