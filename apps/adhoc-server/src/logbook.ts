/**
 * The server's log kept in memory beside the journal: its last LOG_LINES
 * lines, so the dashboard can show them (GET /log on the stats port, and each
 * new line over /events) without `sudo journalctl`. It goes along on a deploy
 * (handover.ts), so it reads on across releases; a restart starts it empty,
 * and records.ts keeps every line on disk for 30 days (/log?days=).
 */

export type Level = "info" | "warn" | "error";

export interface LogLine {
  at: number;
  level: Level;
  text: string;
}

export interface LogState {
  lines: LogLine[];
}

export const LOG_LINES = 5000;
/** A line is cut to this many characters, so one long stack doesn't fill the book. */
export const LINE_MAX = 4000;

export interface LogQuery {
  /** Words that must all be in a line, any case; a MAC may be written with colons. */
  q?: string;
  /** Only lines at this level or worse. */
  level?: Level;
  /** The newest this many (default all that match). */
  limit?: number;
}

const RANK: Record<Level, number> = { info: 0, warn: 1, error: 2 };
const COLON_MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;

/** Whether a text has all the words of `q`, as LogQuery's says. */
export function textMatcher(q = ""): (text: string) => boolean {
  const words = q
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (COLON_MAC.test(w) ? w.replace(/:/g, "") : w).toLowerCase());
  return (text) => {
    const lower = text.toLowerCase();
    return words.every((w) => lower.includes(w));
  };
}

/** Whether a line matches a query, its `limit` aside. */
export function matcher(query: LogQuery): (line: LogLine) => boolean {
  const wanted = textMatcher(query.q);
  const least = RANK[query.level ?? "info"];
  return (line) => RANK[line.level] >= least && wanted(line.text);
}

/** A line as /log's plain text has it, as in the journal. */
export function logText({ at, level, text }: LogLine): string {
  const mark = level === "info" ? "" : `${level.toUpperCase()} `;
  return `${new Date(at).toISOString()} ${mark}${text}\n`;
}

export class LogBook {
  private ring: (LogLine | undefined)[];
  /** Where the next line goes. */
  private head = 0;
  private count = 0;
  private listeners = new Set<(line: LogLine) => void>();

  constructor(
    private readonly length = LOG_LINES,
    private readonly now: () => number = Date.now,
  ) {
    this.ring = new Array<LogLine | undefined>(length);
  }

  add(text: string, level: Level = "info"): LogLine {
    const line: LogLine = {
      at: this.now(),
      level,
      text: text.length > LINE_MAX ? text.slice(0, LINE_MAX) + "…" : text,
    };
    this.push(line);
    for (const fn of this.listeners) fn(line);
    return line;
  }

  private push(line: LogLine): void {
    this.ring[this.head] = line;
    this.head = (this.head + 1) % this.length;
    if (this.count < this.length) this.count++;
  }

  /** Oldest first. */
  list(): LogLine[] {
    const out: LogLine[] = [];
    const start = (this.head - this.count + this.length) % this.length;
    for (let k = 0; k < this.count; k++) out.push(this.ring[(start + k) % this.length]!);
    return out;
  }

  /** The lines that match, oldest first. */
  find(query: LogQuery = {}): LogLine[] {
    const lines = this.list().filter(matcher(query));
    return query.limit !== undefined ? lines.slice(-query.limit) : lines;
  }

  /** Calls `fn` with each new line; returns the unsubscribe. */
  subscribe(fn: (line: LogLine) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  handOver(): LogState {
    return { lines: this.list() };
  }

  /**
   * The old process's lines go before any this one has logged already. A
   * release from before the log hands none over.
   */
  takeOver(state: LogState | undefined): void {
    const mine = this.list();
    this.head = 0;
    this.count = 0;
    this.ring = new Array<LogLine | undefined>(this.length);
    for (const line of [...(state?.lines ?? []), ...mine].slice(-this.length)) this.push(line);
  }
}

/** A query from /log's search string: `q`, `level` (warn or error) and `limit`. */
export function parseLogQuery(search: URLSearchParams): LogQuery {
  const level = search.get("level");
  const limit = Number(search.get("limit"));
  return {
    q: search.get("q") ?? undefined,
    level: level === "warn" || level === "error" ? level : undefined,
    limit: Number.isInteger(limit) && limit > 0 ? limit : undefined,
  };
}
