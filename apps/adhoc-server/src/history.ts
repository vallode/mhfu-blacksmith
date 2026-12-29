/**
 * The dashboard's minute samples on disk, so its history outlives restarts
 * and deploys: one JSON sample a line, appended as each minute ends. Opening
 * the file reads back what's young enough to keep and rewrites it without the
 * rest (and without any line a crash cut short); that runs before the server
 * listens, so it may block. After that, every `trimEvery` minutes `record`
 * trims the file again without blocking the relay: the reads and writes are
 * asynchronous, each line is judged by its leading "at" alone, and the
 * minutes recorded meanwhile wait and are appended once the new file is in
 * place. A minute's line is about 250 bytes, so 30 days is some 11 MB.
 *
 * In production the file is $STATE_DIRECTORY/history.jsonl: systemd makes
 * /var/lib/adhoc-server for the unit's StateDirectory= and says so in that
 * variable (deploy/adhoc-server.service).
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { appendFile, readFile, rename, writeFile } from "node:fs/promises";
import type { Sample } from "./monitor.js";

export const KEEP_MS = 30 * 24 * 3_600_000;

const FIELDS = [
  "at",
  "hunters",
  "village",
  "halls",
  "connections",
  "msgsIn",
  "bytesIn",
  "bytesOut",
  "pdpIn",
  "refused",
  "cpu",
  "rss",
] as const satisfies readonly (keyof Sample)[];
/** Fields added later: a line from before them has them as 0. */
const LATER = ["lag", "errors", "logins", "logouts"] as const satisfies readonly (keyof Sample)[];
/** ... and those it's without. */
const OPTIONAL = [
  "lagMean",
  "lagP99",
  "ownHunters",
  "ownVillage",
  "ownHalls",
] as const satisfies readonly (keyof Sample)[];

export interface HistoryFile {
  /** What was kept, oldest first. */
  samples: Sample[];
  /** Appends a minute, and every `trimEvery` of them trims the file. */
  record(sample: Sample): void;
  /** Drops what's older than the keep window from the file, without blocking. */
  trim(): Promise<void>;
  /** Waits for a trim under way, and its waiting minutes, to be written. */
  close(): Promise<void>;
}

export interface HistoryOptions {
  path: string;
  now?: () => number;
  /** Default KEEP_MS: 30 days. */
  keepMs?: number;
  /** Trim after this many recorded minutes (default 1440: a day). */
  trimEvery?: number;
  /**
   * The file is another process's until it hands over (handover.ts), its samples with it:
   * left alone till then, with nothing read back. Trim it once it's this one's.
   */
  resume?: boolean;
  /** A read or write failed: the server goes on without it. */
  onError?: (error: unknown) => void;
}

/** A sample from a line, or undefined if the line isn't one. */
export function parseLine(line: string): Sample | undefined {
  try {
    return parseSample(JSON.parse(line));
  } catch {
    return undefined;
  }
}

/** A sample read from anywhere; `now`: with what only a one-second sample has. */
export function parseSample(value: unknown, now = false): Sample | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const sample = {} as Sample;
  for (const field of FIELDS) {
    const n = record[field];
    if (typeof n !== "number" || !Number.isFinite(n)) return undefined;
    sample[field] = n;
  }
  for (const field of LATER) {
    const n = record[field];
    sample[field] = typeof n === "number" && Number.isFinite(n) ? n : 0;
  }
  for (const field of now ? ([...OPTIONAL, "ping", "pinged"] as const) : OPTIONAL) {
    const n = record[field];
    if (typeof n === "number" && Number.isFinite(n)) sample[field] = n;
  }
  return sample;
}

/** A sample as a line, its rates rounded: whole bytes and messages, CPU to 0.01%, the mean and p99 lag to 0.01 ms. */
export function formatLine(sample: Sample): string {
  const out: Record<string, number> = {};
  for (const field of [...FIELDS, ...LATER]) {
    const n = sample[field] ?? 0;
    out[field] = field === "cpu" ? Math.round(n * 1e4) / 1e4 : Math.round(n);
  }
  for (const field of OPTIONAL)
    if (sample[field] !== undefined) out[field] = Math.round(sample[field] * 100) / 100;
  return JSON.stringify(out) + "\n";
}

function samplesFromText(text: string, since: number): Sample[] {
  const byMinute = new Map<number, Sample>();
  for (const line of text.split("\n")) {
    const sample = line ? parseLine(line) : undefined;
    if (sample && sample.at >= since) byMinute.set(sample.at, sample);
  }
  return [...byMinute.values()].sort((a, b) => a.at - b.at);
}

function read(path: string, since: number): Sample[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return samplesFromText(text, since);
}

async function readAsync(path: string, since: number): Promise<Sample[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return samplesFromText(text, since);
}

function rewrite(path: string, samples: Sample[]): void {
  const temp = `${path}.tmp`;
  writeFileSync(temp, samples.map(formatLine).join(""));
  renameSync(temp, path);
}

async function rewriteAsync(path: string, samples: Sample[]): Promise<void> {
  const temp = `${path}.tmp`;
  await writeFile(temp, samples.map(formatLine).join(""));
  await rename(temp, path);
}

/** A line's "at", read without parsing the line: lines are written with it first. */
function lineAt(line: string): number | undefined {
  const match = /^\{"at":(\d+),/.exec(line);
  return match ? Number(match[1]) : undefined;
}

export function openHistory(options: HistoryOptions): HistoryFile {
  const keep = options.keepMs ?? KEEP_MS;
  const now = options.now ?? Date.now;
  const onError = options.onError ?? (() => {});
  let samples: Sample[] = [];
  if (!options.resume) {
    try {
      samples = read(options.path, now() - keep);
      rewrite(options.path, samples);
    } catch (error) {
      onError(error);
    }
  }
  return historyFile(options, samples);
}

/** openHistory without blocking: used when a peer's history is opened on a live frame. */
export async function openHistoryAsync(options: HistoryOptions): Promise<HistoryFile> {
  const keep = options.keepMs ?? KEEP_MS;
  const now = options.now ?? Date.now;
  const onError = options.onError ?? (() => {});
  let samples: Sample[] = [];
  if (!options.resume) {
    try {
      samples = await readAsync(options.path, now() - keep);
      await rewriteAsync(options.path, samples);
    } catch (error) {
      onError(error);
    }
  }
  return historyFile(options, samples);
}

function historyFile(options: HistoryOptions, samples: Sample[]): HistoryFile {
  const now = options.now ?? Date.now;
  const keep = options.keepMs ?? KEEP_MS;
  const trimEvery = options.trimEvery ?? 1440;
  const onError = options.onError ?? (() => {});
  const { path } = options;

  let recorded = 0;
  /** Lines recorded while a trim is rewriting the file. */
  let waiting: string[] | undefined;
  let trimming: Promise<void> | undefined;
  /** Appends run one after another, in the order recorded. */
  let appends: Promise<void> = Promise.resolve();

  const append = (text: string): Promise<void> => {
    appends = appends.then(async () => {
      try {
        await appendFile(path, text);
      } catch (error) {
        onError(error);
      }
    });
    return appends;
  };

  const trim = (): Promise<void> => {
    if (trimming) return trimming;
    waiting = [];
    trimming = (async () => {
      // Lines recorded before the trim starts land before it reads the file.
      await appends;
      try {
        let text = "";
        try {
          text = await readFile(path, "utf8");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        const since = now() - keep;
        const kept = text.split("\n").filter((line) => {
          const at = lineAt(line);
          return at !== undefined && at >= since;
        });
        const temp = `${path}.tmp`;
        await writeFile(temp, kept.map((line) => line + "\n").join(""));
        await rename(temp, path);
      } catch (error) {
        onError(error);
      } finally {
        const lines = waiting!;
        waiting = undefined;
        if (lines.length) await append(lines.join(""));
        trimming = undefined;
      }
    })();
    return trimming;
  };

  return {
    samples,
    record(sample) {
      const line = formatLine(sample);
      if (waiting) waiting.push(line);
      else void append(line);
      if (++recorded % trimEvery === 0) void trim();
    },
    trim,
    async close() {
      while (true) {
        const pendingTrim = trimming;
        if (pendingTrim) await pendingTrim;
        const pendingAppends = appends;
        await pendingAppends;
        if (!trimming && appends === pendingAppends) return;
      }
    },
  };
}
