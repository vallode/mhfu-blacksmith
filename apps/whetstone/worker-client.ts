/**
 * The page's side of the worker (worker.ts): asks it one thing at a time, and
 * starts another if it crashed. An answer always comes: a worker that can't
 * give one makes it an `error`.
 */
import type { Request, Response } from "./protocol.js";

/** What the client needs of a Worker. */
export type WorkerLike = Pick<
  Worker,
  "postMessage" | "terminate" | "onmessage" | "onerror" | "onmessageerror"
>;

export class WorkerClient {
  /** Takes each line of a run's log. */
  onLog: (line: string) => void = () => {};
  /** Takes how much of a run is done, 0 to 1. */
  onProgress: (done: number) => void = () => {};

  private worker: WorkerLike | null = null;
  private pending: ((response: Response) => void) | null = null;
  /** One request at a time: the worker answers in order, so each answer goes to its own request. */
  private queue: Promise<unknown> = Promise.resolve();

  /** `crashed` is told of each error the worker didn't catch, to be counted. */
  constructor(
    private readonly start: () => WorkerLike,
    private readonly crashed: (error: string) => void,
  ) {}

  /** Whether there's a worker: not before the first request, nor after a crash until the next. */
  get running(): boolean {
    return this.worker !== null;
  }

  ask(request: Request): Promise<Response> {
    const next = this.queue.then(
      () =>
        new Promise<Response>((resolve) => {
          this.pending = resolve;
          try {
            this.getWorker().postMessage(request);
          } catch (error) {
            this.failPending(error instanceof Error ? error.message : String(error));
          }
        }),
    );
    this.queue = next;
    return next;
  }

  private getWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.start();
    this.worker = worker;
    worker.onmessage = (event: MessageEvent<Response>) => {
      if (event.data.type === "log") return this.onLog(event.data.line);
      if (event.data.type === "progress") return this.onProgress(event.data.done);
      this.answer(event.data);
    };
    worker.onerror = (event: ErrorEvent) => {
      // A script that fails to load gives a plain Event, with no message.
      this.crashed(event.message || "Worker failed to load");
      this.failPending(event.message || "The background worker crashed.");
    };
    worker.onmessageerror = () => {
      this.failPending("Could not read a message from the background worker.");
    };
    return worker;
  }

  /** Ends the worker, whose state can't be trusted, and answers for it. */
  private failPending(message: string): void {
    this.worker?.terminate();
    this.worker = null;
    this.answer({ type: "error", message });
  }

  private answer(response: Response): void {
    const resolve = this.pending;
    this.pending = null;
    resolve?.(response);
  }
}
