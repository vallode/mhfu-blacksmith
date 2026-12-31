/**
 * The dashboard's /events: the history in pieces, `hello` once it's all sent,
 * then each second's sample and each log line, to everyone who has it open.
 */
import type http from "node:http";
import type { DashboardEvents, Hello, SampleList } from "../dashboard/events.js";
import type { Context } from "./context.js";
import {
  type EventKind,
  WaitingEvents,
  formatEvent,
  rawEventSender,
  sendHistory,
} from "./event-stream.js";
import type { Monitoring } from "./monitoring.js";

/** An opening dashboard has this long to take its history, or is dropped. */
const OPENING_MS = 30_000;
/** How many of the log's lines an opening dashboard is sent; /log has the rest. */
const LOG_SENT = 1000;

/** One of the page's events, framed. */
function frame<K extends keyof DashboardEvents>(kind: K, data: DashboardEvents[K]): string {
  return formatEvent(kind, data);
}

type Pass = (kind: EventKind, frame: string, key?: number) => void;

export class DashboardStream {
  private readonly viewers = new Set<Pass>();

  constructor(
    private readonly context: Context,
    private readonly monitoring: Monitoring,
  ) {
    monitoring.monitor.subscribe((sample) => {
      if (!this.viewers.size) return;
      this.broadcast("sample", frame("sample", { sample, live: monitoring.live(sample.at) }));
    });
    context.book.subscribe((line) => {
      if (!this.viewers.size) return;
      this.broadcast("log", frame("log", line));
    });
    // An older page passes over the others' samples, here and in the history.
    context.servers?.subscribe((id, sample) => {
      if (!this.viewers.size) return;
      this.broadcast("other", frame("other", { id, sample }), id);
    });
  }

  private broadcast(kind: EventKind, frame: string, key?: number): void {
    for (const pass of this.viewers) pass(kind, frame, key);
  }

  /** What's so now, but for the history. */
  hello(): Hello {
    const { startedAt, everyMs } = this.monitoring;
    const live = this.monitoring.live(Date.now());
    return { release: this.context.options.release, startedAt, everyMs, live };
  }

  /** Answers a request for it. What comes during the history waits for the hello. */
  open(res: http.ServerResponse): void {
    const { options, hub, book, servers } = this.context;
    const { monitor } = this.monitoring;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    const sendRaw = rawEventSender(res, options.eventsOutLimit);
    const send = (event: string, data: unknown) => sendRaw(formatEvent(event, data));
    let waiting: WaitingEvents | undefined = new WaitingEvents();
    const pass: Pass = (kind, frame, key) => {
      if (waiting) waiting.push(kind, frame, key);
      else if (!sendRaw(frame)) stop();
    };
    const { recent, minutes, hours } = monitor.history();
    const lines = book.find({ limit: LOG_SENT });
    this.viewers.add(pass);
    const others = (servers?.history() ?? []).flatMap(({ id, ...lists }) =>
      Object.entries(lists).map(([name, list]) => [`${name}:${id}`, list] as const),
    );
    const slow = setTimeout(() => res.destroy(), OPENING_MS);
    slow.unref();
    const stop = () => {
      clearTimeout(slow);
      this.viewers.delete(pass);
    };
    const opened = (sent: boolean) => {
      if (!sent) return stop();
      clearTimeout(slow);
      const held = waiting!;
      waiting = undefined;
      // The empty lists are for a page an older release served, reconnecting after a deploy:
      // it reads them here, and passes over the pieces.
      const hello: DashboardEvents["hello"] & Record<SampleList | "log", []> = {
        ...this.hello(),
        recent: [],
        minutes: [],
        hours: [],
        log: [],
      };
      if (!sendRaw(frame("hello", hello))) return stop();
      if (!held.drain(sendRaw)) stop();
    };
    sendHistory(res, send, {
      ...{ recent, minutes, hours, log: lines },
      ...Object.fromEntries(others),
    })
      .then(opened)
      .catch((error) => {
        hub.failed(error, undefined, "http /events");
        res.destroy();
      });
    res.on("close", stop);
  }
}
