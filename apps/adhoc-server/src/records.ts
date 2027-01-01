/**
 * What the server keeps on disk for 30 days, a file a kind and a UTC day, in
 * $STATE_DIRECTORY/records: the log's lines (log-<day>.jsonl), each player's
 * round trip a minute (latency-<day>.jsonl, latency.ts) and who played
 * (players-<day>.json, days.ts). They hold player names, MACs and IP
 * addresses, so only the server's user may read them, and only the local
 * stats port hands them out, but for what the linked servers send each other over their own link:
 * the MACs of each day's players (servers.ts), and for a dashboard all there is of one player, their
 * log lines too (hunter-file.ts).
 *
 * Nothing here holds the relay up: lines are gathered for FLUSH_MS and
 * appended asynchronously, and a day past the keep window goes by deleting
 * its files, never by rewriting one. On a handover (handover.ts) the old
 * process stops writing before the players' pause (`hold`), and gives the
 * next one what it hasn't written; that one, opened `held`, writes nothing
 * till it's told to go on (`go`). So one process writes at a time.
 */

import { createReadStream, mkdirSync, readFileSync } from "node:fs";
import { appendFile, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DAY_MS } from "./stats.js";

export const KEEP_DAYS = 30;
/** How long lines are gathered before they're written. */
const FLUSH_MS = 1000;
/** A day's file takes no more than this: anyone can make the server log a line. */
const MAX_FILE_BYTES = 32 << 20;
/** A failure is said at most this often: saying it writes to the log, which may fail again. */
const SAY_EVERY_MS = 3_600_000;

export type Kind = "log" | "latency" | "players";

/** Its files' names; others in the folder are left alone. */
const FILE = /^(log|latency|players)-(\d{4}-\d\d-\d\d)\.jsonl?$/;

/** The UTC day a time falls in, as the files name it. */
export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

/** The last `n` days to `now`, today's included, oldest first. */
export function lastDays(n: number, now: number): string[] {
  return Array.from({ length: n }, (_, k) => dayOf(now - (n - 1 - k) * DAY_MS));
}

/** What a process hasn't written when the next takes over. */
export interface RecordsState {
  lines: [file: string, lines: string[]][];
  whole: [file: string, text: string][];
}

export interface RecordsOptions {
  dir: string;
  keepDays?: number;
  maxFileBytes?: number;
  now?: () => number;
  /** The files are another process's until `go`. */
  held?: boolean;
  /** A read or write failed: the server goes on without it. */
  onError?: (message: string) => void;
}

export class Records {
  /** Lines to append, and files to replace whole, by file name. */
  private lines = new Map<string, string[]>();
  private whole = new Map<string, string>();
  /** How big each file appended to is. */
  private sizes = new Map<string, number>();
  private writing?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private held: boolean;
  private trimmed?: string;
  private saidAt = -Infinity;
  private readonly now: () => number;

  constructor(private readonly options: RecordsOptions) {
    this.now = options.now ?? Date.now;
    this.held = options.held ?? false;
    try {
      mkdirSync(options.dir, { recursive: true, mode: 0o700 });
    } catch (error) {
      this.failed(error);
    }
    if (!this.held) this.go();
  }

  /** Appends `value` as a line to its day's file. */
  add(kind: Kind, at: number, value: unknown): void {
    const file = `${kind}-${dayOf(at)}.jsonl`;
    const lines = this.lines.get(file);
    const line = JSON.stringify(value) + "\n";
    if (lines) lines.push(line);
    else this.lines.set(file, [line]);
    this.schedule();
  }

  /** Makes `text` the day's whole file. */
  put(kind: Kind, day: string, text: string): void {
    this.whole.set(`${kind}-${day}.json`, text);
    this.schedule();
  }

  private schedule(): void {
    if (this.held || this.timer) return;
    this.timer = setTimeout(() => void this.flush(), FLUSH_MS);
    this.timer.unref();
  }

  /** Whether there's something to write, or a new day's come and old ones may go. */
  private due(): boolean {
    return this.lines.size > 0 || this.whole.size > 0 || dayOf(this.now()) !== this.trimmed;
  }

  /** Writes what's waiting; resolves once it's on disk. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.writing || (!this.held && this.due())) {
      this.writing ??= this.write().finally(() => (this.writing = undefined));
      await this.writing;
    }
  }

  private async write(): Promise<void> {
    const { lines, whole } = this;
    this.lines = new Map();
    this.whole = new Map();
    for (const [file, some] of lines) await this.guard(() => this.append(file, some.join("")));
    for (const [file, text] of whole)
      await this.guard(async () => {
        const path = join(this.options.dir, file);
        await writeFile(`${path}.tmp`, text, { mode: 0o600 });
        await rename(`${path}.tmp`, path);
      });
    if (dayOf(this.now()) !== this.trimmed) await this.trim();
  }

  private async append(file: string, text: string): Promise<void> {
    const path = join(this.options.dir, file);
    const size =
      this.sizes.get(file) ??
      (await stat(path).then(
        (s) => s.size,
        () => 0,
      ));
    const after = size + Buffer.byteLength(text);
    if (after > (this.options.maxFileBytes ?? MAX_FILE_BYTES)) {
      this.sizes.set(file, size);
      throw new Error(`${file} is full: the rest of its day isn't kept`);
    }
    await appendFile(path, text, { mode: 0o600 });
    this.sizes.set(file, after);
  }

  /** Deletes the days past the keep window. */
  private async trim(): Promise<void> {
    const today = dayOf(this.now());
    this.trimmed = today;
    const [oldest] = lastDays(this.options.keepDays ?? KEEP_DAYS, this.now());
    await this.guard(async () => {
      for (const file of await readdir(this.options.dir)) {
        const day = FILE.exec(file)?.[2];
        if (day !== undefined && day < oldest!) await rm(join(this.options.dir, file));
      }
    });
    for (const file of this.sizes.keys()) if (!file.includes(today)) this.sizes.delete(file);
  }

  private async guard(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      this.failed(error);
    }
  }

  private failed(error: unknown): void {
    if (this.now() - this.saidAt < SAY_EVERY_MS) return;
    this.saidAt = this.now();
    this.options.onError?.((error as Error).message);
  }

  /** Writes from now on, and what has waited. */
  go(): void {
    this.held = false;
    this.schedule();
  }

  /** Writes nothing more, once what's being written is; what comes waits for `handOver`. */
  async hold(): Promise<void> {
    this.held = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.writing;
  }

  /** Writes all there is and stops. */
  async close(): Promise<void> {
    await this.flush();
    await this.hold();
  }

  handOver(): RecordsState {
    return { lines: [...this.lines], whole: [...this.whole] };
  }

  /** What the last process hadn't written goes before what this one has. */
  takeOver(state: RecordsState): void {
    for (const [file, lines] of state.lines)
      this.lines.set(file, [...lines, ...(this.lines.get(file) ?? [])]);
    for (const [file, text] of state.whole) if (!this.whole.has(file)) this.whole.set(file, text);
  }

  /**
   * The values these days' lines hold, oldest first; a line a crash cut short is passed over. With
   * `having`, only of the lines with that text in them: the rest aren't parsed.
   */
  async *read(kind: "log" | "latency", days: string[], having = ""): AsyncGenerator<unknown> {
    await this.flush();
    for (const day of days) {
      let rest = "";
      const stream = createReadStream(join(this.options.dir, `${kind}-${day}.jsonl`), "utf8");
      try {
        for await (const chunk of stream) {
          const lines = (rest + (chunk as string)).split("\n");
          rest = lines.pop()!;
          for (const line of lines) {
            if (!line.includes(having)) continue;
            let value: unknown;
            try {
              value = JSON.parse(line);
            } catch {
              continue;
            }
            if (typeof value === "object" && value !== null) yield value;
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  }

  /** A day's whole file; undefined if there's none, and empty if it can't be read. */
  async day(kind: Kind, day: string): Promise<string | undefined> {
    await this.flush();
    return readFile(join(this.options.dir, `${kind}-${day}.json`), "utf8").catch((error) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      this.failed(error);
      return "";
    });
  }

  /** As `day`, for a start, before there's anyone to hold up. */
  dayNow(kind: Kind, day: string): string | undefined {
    try {
      return readFileSync(join(this.options.dir, `${kind}-${day}.json`), "utf8");
    } catch {
      return undefined;
    }
  }
}
