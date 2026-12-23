/**
 * The log and the records (records.ts) on the local stats port:
 *
 *   GET /log[?q=words&level=warn|error&limit=n&format=json]   the last lines, from memory (logbook.ts)
 *   GET /log?days=n or day=YYYY-MM-DD, with the same           ... from disk
 *   GET /latency[?days=n|day=..]     each player's round trips summed up; with q=<MAC or name>, their lines
 *   GET /days[?days=n]               each day's totals; day=..: that day's, with its players
 *
 * The files are read a piece at a time, so the relay goes on meanwhile, and
 * only for as long as whoever asked is there. Without records the last two
 * aren't there, and /log is the memory's whatever it's asked for.
 */

import type http from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type Days, type DayTotals, parseDay, totalsOf } from "./days.js";
import { type LatencyLine, LatencySummary } from "./latency.js";
import {
  type LogBook,
  type LogLine,
  type LogQuery,
  logText,
  matcher,
  parseLogQuery,
  textMatcher,
} from "./logbook.js";
import { dayOf, KEEP_DAYS, lastDays, type Records } from "./records.js";

export const RECORDS_PATHS = new Set(["/log", "/latency", "/days"]);

/** What's kept on disk. */
export interface Kept {
  records: Records;
  days: Days;
}

type Lines<T> = Iterable<T> | AsyncIterable<T>;

/** An answer goes out in pieces of about this many characters. */
const PIECE = 1 << 16;

/** `day=YYYY-MM-DD`, or the last `days=n` (default all kept); undefined if either isn't one. */
export function askedDays(search: URLSearchParams, now: number): string[] | undefined {
  const day = search.get("day");
  if (day !== null) return /^\d{4}-\d\d-\d\d$/.test(day) ? [day] : undefined;
  const n = Number(search.get("days") ?? KEEP_DAYS);
  return Number.isInteger(n) && n >= 1 && n <= KEEP_DAYS ? lastDays(n, now) : undefined;
}

/** Answers a GET of one of RECORDS_PATHS. */
export async function handleRecords(
  url: URL,
  res: http.ServerResponse,
  book: LogBook,
  kept: Kept | undefined,
): Promise<void> {
  const search = url.searchParams;
  const isLog = url.pathname === "/log";
  if (isLog && !(kept && (search.has("days") || search.has("day"))))
    return answerLog(search, res, [book.list()]);
  if (!kept) return void res.writeHead(404).end();
  const asked = askedDays(search, Date.now());
  if (!asked) return void res.writeHead(400).end(`day=YYYY-MM-DD, or days=1 to ${KEEP_DAYS}\n`);
  if (isLog) {
    const days = asked.map((day) => kept.records.read("log", [day]) as AsyncIterable<LogLine>);
    return answerLog(search, res, days);
  }
  if (url.pathname === "/latency") return answerLatency(search, res, kept.records, asked);
  return answerDays(search, res, kept, asked);
}

/** `parts` are the log's lines in pieces, oldest first. */
async function answerLog(
  search: URLSearchParams,
  res: http.ServerResponse,
  parts: Lines<LogLine>[],
): Promise<void> {
  const query = parseLogQuery(search);
  const lines =
    query.limit === undefined ? matching(parts, query) : await newest(parts, query, res);
  if (search.get("format") === "json") return sendJsonLines(res, lines);
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  await sendText(res, lines, logText);
}

async function* matching(parts: Lines<LogLine>[], query: LogQuery): AsyncGenerator<LogLine> {
  const wanted = matcher(query);
  for (const part of parts)
    for await (const line of part) if (typeof line.text === "string" && wanted(line)) yield line;
}

/** The newest `limit` that match, oldest first: the last pieces are read first, and no more than it takes. */
async function newest(
  parts: Lines<LogLine>[],
  query: LogQuery,
  res: http.ServerResponse,
): Promise<LogLine[]> {
  const limit = query.limit!;
  let found: LogLine[] = [];
  for (const part of [...parts].reverse()) {
    if (found.length >= limit) break;
    let last: LogLine[] = [];
    for await (const line of matching([part], query)) {
      if (res.destroyed) return [];
      // Cut now and then, not line by line.
      if (last.push(line) >= 2 * limit) last = last.slice(-limit);
    }
    found = [...last, ...found].slice(-limit);
  }
  return found;
}

async function answerLatency(
  search: URLSearchParams,
  res: http.ServerResponse,
  records: Records,
  asked: string[],
): Promise<void> {
  const lines = records.read("latency", asked) as AsyncIterable<LatencyLine>;
  const q = search.get("q");
  if (q !== null) {
    const wanted = textMatcher(q);
    const theirs = async function* () {
      for await (const line of lines) if (wanted(`${line.mac} ${line.name}`)) yield line;
    };
    return sendJsonLines(res, theirs());
  }
  const summary = new LatencySummary();
  for await (const line of lines) {
    if (res.destroyed) return;
    summary.add(line);
  }
  sendJson(res, summary.result());
}

async function answerDays(
  search: URLSearchParams,
  res: http.ServerResponse,
  { records, days }: Kept,
  asked: string[],
): Promise<void> {
  const totals: DayTotals[] = [];
  for (const day of asked) {
    const one =
      day === dayOf(Date.now()) ? days.today : parseDay(await records.day("players", day));
    if (!one) continue;
    if (search.has("day")) return sendJson(res, { ...totalsOf(one), who: one.players });
    totals.push(totalsOf(one));
  }
  sendJson(res, totals);
}

function sendJson(res: http.ServerResponse, value: unknown): void {
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(value));
}

/** A JSON array, sent as its lines are found. */
async function sendJsonLines(res: http.ServerResponse, lines: Lines<unknown>): Promise<void> {
  res.setHeader("Content-Type", "application/json");
  let before = "";
  const item = (line: unknown) => {
    const text = before + JSON.stringify(line);
    before = ",";
    return text;
  };
  await sendText(res, lines, item, "[", "]");
}

async function sendText<T>(
  res: http.ServerResponse,
  lines: Lines<T>,
  textOf: (line: T) => string,
  open = "",
  close = "",
): Promise<void> {
  const pieces = async function* () {
    let piece = open;
    for await (const line of lines) {
      piece += textOf(line);
      if (piece.length < PIECE) continue;
      yield piece;
      piece = "";
    }
    yield piece + close;
  };
  await pipeline(Readable.from(pieces()), res);
}
