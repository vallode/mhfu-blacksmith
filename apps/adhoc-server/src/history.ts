/**
 * The dashboard's minute samples on disk, so its history outlives restarts
 * and deploys: one JSON sample a line, appended as each minute ends. Opening
 * the file reads back what's young enough to keep and rewrites it without the
 * rest (and without any line a crash cut short); so does `trim`, which the
 * server calls once a day. A minute's line is about 200 bytes, so 30 days is
 * some 9 MB.
 *
 * In production the file is $STATE_DIRECTORY/history.jsonl: systemd makes
 * /var/lib/adhoc-server for the unit's StateDirectory= and says so in that
 * variable (deploy/adhoc-server.service).
 */

import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

export interface HistoryFile {
  /** What was kept, oldest first. */
  samples: Sample[];
  append(sample: Sample): void;
  /** Drops what's older than the keep window from the file. */
  trim(): void;
}

export interface HistoryOptions {
  path: string;
  now?: () => number;
  /** Default KEEP_MS: 30 days. */
  keepMs?: number;
  /** A write failed: the server goes on without it. */
  onError?: (error: unknown) => void;
}

/** A sample from a line, or undefined if the line isn't one. */
export function parseLine(line: string): Sample | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const sample = {} as Sample;
  for (const field of FIELDS) {
    const n = record[field];
    if (typeof n !== "number" || !Number.isFinite(n)) return undefined;
    sample[field] = n;
  }
  return sample;
}

/** A sample as a line, its rates rounded: whole bytes and messages, CPU to 0.01%. */
export function formatLine(sample: Sample): string {
  const out: Record<string, number> = {};
  for (const field of FIELDS) {
    const n = sample[field];
    out[field] = field === "cpu" ? Math.round(n * 1e4) / 1e4 : Math.round(n);
  }
  return JSON.stringify(out) + "\n";
}

function read(path: string, since: number): Sample[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const byMinute = new Map<number, Sample>();
  for (const line of text.split("\n")) {
    const sample = line ? parseLine(line) : undefined;
    if (sample && sample.at >= since) byMinute.set(sample.at, sample);
  }
  return [...byMinute.values()].sort((a, b) => a.at - b.at);
}

function rewrite(path: string, samples: Sample[]): void {
  const temp = `${path}.tmp`;
  writeFileSync(temp, samples.map(formatLine).join(""));
  renameSync(temp, path);
}

export function openHistory(options: HistoryOptions): HistoryFile {
  const now = options.now ?? Date.now;
  const keep = options.keepMs ?? KEEP_MS;
  const onError = options.onError ?? (() => {});
  const trim = () => {
    const samples = read(options.path, now() - keep);
    rewrite(options.path, samples);
    return samples;
  };
  let samples: Sample[] = [];
  try {
    samples = trim();
  } catch (error) {
    onError(error);
  }
  return {
    samples,
    append(sample) {
      try {
        appendFileSync(options.path, formatLine(sample));
      } catch (error) {
        onError(error);
      }
    },
    trim() {
      try {
        trim();
      } catch (error) {
        onError(error);
      }
    },
  };
}
