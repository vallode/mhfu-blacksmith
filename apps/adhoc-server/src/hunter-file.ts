/**
 * A hunter's file, which the dashboard shows beside the players (GET /hunter?mac=<MAC> on the stats
 * port): their ping over the last 24 hours, how long they were on each of the last 30 days, and
 * their latest lines in the log, all from the records (records.ts).
 *
 * Each server keeps records of its own players only, and a player may move from one to another, so
 * every linked server is asked for its part (peers.ts, `askHunter`) and the parts are put together.
 * One that can't be asked, or doesn't answer, is named in `missing`.
 *
 * Nothing is kept between asks: reading it all for a busy day takes a tenth of a second, in pieces
 * of a millisecond or so, and a dashboard asks once a minute.
 */
import { type DayPlayer, parseDay } from "./days.js";
import type { LatencyLine } from "./latency.js";
import type { LogLine } from "./logbook.js";
import { resentShare } from "./ping.js";
import type { Kept } from "./records-api.js";
import { KEEP_DAYS, lastDays } from "./records.js";
import { DAY_MS } from "./stats.js";

/** The pings are put together by this much time. */
export const SPAN_MS = 600_000;
/** Every server may log one thing of a player on two (a MAC that went back to another login): it's said once. */
const SAME_MS = 2000;
/** How many of the log's lines there are. */
export const FILE_LINES = 30;

/** A span's pings. */
export interface PingSpan {
  /** When it starts. */
  at: number;
  /** The middle one and the highest of its minutes' pings (LatencyLine's lowMs). */
  ms: number;
  worst: number;
  /** Segments sent, and how many of them again. */
  sent: number;
  again: number;
}

/** A UTC day they were on. */
export interface FileDay {
  day: string;
  seconds: number;
  logins: number;
}

/** What one server knows. */
export interface HunterPart {
  pings: PingSpan[];
  days: FileDay[];
  /** Oldest first. */
  lines: LogLine[];
}

export interface HunterFile {
  /** Oldest first, those with any. */
  pings: PingSpan[];
  /** Each of the last 30 days, today last. */
  days: FileDay[];
  /** Newest first, each with its server's number. */
  lines: (LogLine & { server?: number })[];
  /** The share of segments sent again over the last hour; undefined with none sent. */
  resent?: number;
  /** The servers whose part isn't in it. */
  missing: number[];
}

/** A MAC as the server writes it; undefined for anything else. */
export function readMac(text: string | null): string | undefined {
  const mac = text?.replace(/:/g, "").toLowerCase();
  return mac && /^[0-9a-f]{12}$/.test(mac) ? mac : undefined;
}

/** Whose line it is: a line about two players is the first one's, but a pact vote's is everyone's in it. */
const isOf = ({ text }: LogLine, mac: string) =>
  typeof text === "string" &&
  (text.startsWith("pact ") ? text.includes(mac) : /\b[0-9a-f]{12}\b/.exec(text)?.[0] === mac);

/** What this server's records have of a player. */
export async function hunterPart(
  mac: string,
  { records, days }: Kept,
  now: number,
): Promise<HunterPart> {
  const lately = lastDays(2, now);
  const spans = new Map<number, LatencyLine[]>();
  for await (const line of records.read("latency", lately, mac) as AsyncIterable<LatencyLine>) {
    if (line.mac !== mac || line.at <= now - DAY_MS) continue;
    const at = Math.floor(line.at / SPAN_MS) * SPAN_MS;
    spans.set(at, [...(spans.get(at) ?? []), line]);
  }
  const pings = [...spans].map(([at, lines]): PingSpan => {
    const lows = lines.map((l) => l.lowMs).sort((a, b) => a - b);
    const sum = (of: (l: LatencyLine) => number) => lines.reduce((n, l) => n + of(l), 0);
    return {
      ...{ at, ms: lows[lows.length >> 1]!, worst: lows.at(-1)! },
      ...{ sent: sum((l) => l.sent), again: sum((l) => l.again) },
    };
  });
  let lines: LogLine[] = [];
  for await (const line of records.read("log", lately, mac) as AsyncIterable<LogLine>)
    if (isOf(line, mac) && lines.push(line) >= 2 * FILE_LINES) lines = lines.slice(-FILE_LINES);
  const on: FileDay[] = [];
  for (const day of lastDays(KEEP_DAYS, now)) {
    // By the day the server is on: midnight may have passed since `now`.
    const isToday = day === days.today.day;
    const text = isToday ? undefined : await records.day("players", day);
    // Parsed only if they're in it.
    const all = isToday ? days.today : text?.includes(mac) ? parseDay(text) : undefined;
    const player: DayPlayer | undefined =
      all && Object.hasOwn(all.players, mac) ? all.players[mac] : undefined;
    if (player) on.push({ day, seconds: Math.round(player.seconds), logins: player.logins });
  }
  return { pings, days: on, lines: lines.slice(-FILE_LINES) };
}

/** Whether it's a list of things with a number, or a text, under each of these names. */
const isList = (list: unknown, numbers: string[], texts: string[] = []) =>
  Array.isArray(list) &&
  list.every(
    (one: Record<string, unknown> | null) =>
      numbers.every((k) => typeof one?.[k] === "number") &&
      texts.every((k) => typeof one?.[k] === "string"),
  );

/** Another server's part as it came; undefined if it isn't one. */
export function readPart(data: unknown): HunterPart | undefined {
  const part = data as HunterPart | null | undefined;
  return isList(part?.pings, ["at", "ms", "worst", "sent", "again"]) &&
    isList(part?.days, ["seconds", "logins"], ["day"]) &&
    isList(part?.lines, ["at"], ["level", "text"])
    ? part!
    : undefined;
}

/** The servers' parts, by their numbers, as one file. */
export function joinParts(
  parts: readonly (readonly [server: number | undefined, part: HunterPart])[],
  missing: number[],
  now: number,
): HunterFile {
  const spans = new Map<number, PingSpan>();
  /** What was sent in each span by the server whose ping it has. */
  const most = new Map<number, number>();
  const days = new Map(
    lastDays(KEEP_DAYS, now).map((day): [string, FileDay] => [day, { day, seconds: 0, logins: 0 }]),
  );
  for (const [, part] of parts) {
    for (const ping of part.pings) {
      // They moved meanwhile: the server that heard more of them says what their ping was.
      const was = spans.get(ping.at);
      const theirs = !was || ping.sent >= most.get(ping.at)!;
      if (theirs) most.set(ping.at, ping.sent);
      spans.set(ping.at, {
        ...{
          at: ping.at,
          ms: theirs ? ping.ms : was.ms,
          worst: Math.max(ping.worst, was?.worst ?? 0),
        },
        ...{ sent: ping.sent + (was?.sent ?? 0), again: ping.again + (was?.again ?? 0) },
      });
    }
    for (const { day, seconds, logins } of part.days) {
      const to = days.get(day);
      if (!to) continue;
      to.seconds += seconds;
      to.logins += logins;
    }
  }
  const pings = [...spans.values()].sort((a, b) => a.at - b.at);
  const hour = pings.filter((p) => p.at > now - 3_600_000 - SPAN_MS);
  const sent = hour.reduce((n, p) => n + p.sent, 0);
  const again = hour.reduce((n, p) => n + p.again, 0);
  return {
    ...{ pings, days: [...days.values()], missing },
    lines: parts
      // Newest first already, so lines of one moment stay so.
      .flatMap(([server, { lines }]) => lines.map((line) => ({ ...line, server })).reverse())
      .sort((a, b) => b.at - a.at)
      .filter(
        (line, k, all) =>
          !all
            .slice(Math.max(k - 2 * parts.length, 0), k)
            .some(
              (l) => l.text === line.text && l.server !== line.server && l.at - line.at < SAME_MS,
            ),
      )
      .slice(0, FILE_LINES),
    ...(sent ? { resent: resentShare(again, sent) } : {}),
  };
}
