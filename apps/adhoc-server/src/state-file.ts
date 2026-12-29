/**
 * What the server keeps only in memory, on disk, for a crash or a plain
 * restart (`systemctl restart`, a reboot), which have no process to hand it
 * to (handover.ts): the Hunter's Pact rounds, Soullink's shared health, and
 * the linker's links waiting for their buttons and wrong tries (not its
 * challenges, which a game asks for again with its next HELLO).
 * Each part's handOver state, the same a deploy passes on, is written every
 * SAVE_MS and as the server closes (SIGTERM), with v8's serializer, which
 * keeps the Maps, Sets and byte arrays as they are (an idle server's empty
 * state only once). A cold start takes up
 * each part whose state is young enough to matter still (KEEP_MS); the
 * linker's entries carry their own times, which it goes on to judge. The
 * hub's connections aren't kept: their sockets are gone, and the players
 * log in again.
 *
 * The file says which STATE_VERSION wrote it: one this release can't read,
 * or one it can't make sense of, is passed over, never a crash. In
 * production it's $STATE_DIRECTORY/state.bin.
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import { deserialize, serialize } from "node:v8";
import { canRead, STATE_VERSION, type PartName, type PartStates, type Parts } from "./handover.js";
import { SEQUENCE_MS } from "./link.js";
import { KEEP_MS as ROUND_MS } from "./pacts.js";

/** How often the state is written. */
export const SAVE_MS = 2000;

/**
 * The parts saved, and how old their saved state may be for a cold start to
 * take it up: a pact round is over by KEEP_MS; a disc gives Soullink up after
 * some 30 s without a word from the server (pact-vote.c, pact-soul.c); a
 * waiting link lasts SEQUENCE_MS, and the linker drops what's past its time.
 */
export const KEEP_MS = {
  pacts: ROUND_MS,
  souls: 60_000,
  linker: SEQUENCE_MS,
} satisfies Partial<Record<PartName, number>>;
type Saved = keyof typeof KEEP_MS;
const SAVED = Object.keys(KEEP_MS) as Saved[];

/** Each part's state's Maps: a state read back must have them all to be taken up. */
const MAPS: Record<Saved, string[]> = {
  pacts: ["rounds"],
  souls: ["halls"],
  linker: ["waiting", "waitingFor", "wrong"],
};
/**
 * Maps handed over but not saved: they only matter for seconds. An older release saved
 * them, so a state read back may have them still.
 */
const UNSAVED: Partial<Record<Saved, string[]>> = { linker: ["challenges"] };

/** A part's state as it's saved: a copy without its UNSAVED, as the part goes on with its own. */
function savedState(state: object, name: Saved): object {
  const unsaved = UNSAVED[name];
  if (!unsaved) return state;
  return Object.fromEntries(Object.entries(state).filter(([field]) => !unsaved.includes(field)));
}

/** The state's Maps, or undefined if it lacks one, or has something else for an UNSAVED one. */
function mapsOf(state: unknown, name: Saved): Map<unknown, unknown>[] | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const fields = state as Record<string, unknown>;
  for (const f of UNSAVED[name] ?? [])
    if (fields[f] !== undefined && !(fields[f] instanceof Map)) return undefined;
  const maps = MAPS[name].map((f) => fields[f]);
  return maps.every((m) => m instanceof Map) ? (maps as Map<unknown, unknown>[]) : undefined;
}

/** The file's contents. */
export interface Written {
  version: number;
  /** When it was written (ms). */
  at: number;
  parts: Partial<PartStates>;
}

export interface StateFileOptions {
  path: string;
  parts: Parts;
  now?: () => number;
  /** A write or read failed, or the file was passed over: the server goes on without it. */
  log?: (line: string) => void;
}

export interface StateFile {
  /** Takes up what the file holds, for a cold start: the names of the parts that took theirs. */
  load(): Saved[];
  /** Writes the parts' states now, synchronously: for shutdown. */
  save(): void;
  /** Writes the parts' states without blocking; overlapping calls serialize. */
  saveAsync(): Promise<void>;
  /** Writes them every SAVE_MS, from now on, without blocking. */
  start(): void;
  stop(): void;
  /** Resolves once any async write under way has finished. */
  settled(): Promise<void>;
}

export function openStateFile(options: StateFileOptions): StateFile {
  const { path, parts } = options;
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => {});
  let timer: ReturnType<typeof setInterval> | undefined;
  let failed = false;
  /** The file last written holds nothing: an idle server doesn't write it again. */
  let wroteEmpty = false;
  /** Bumped by every synchronous save and by stop(): an async write older than it must not rename. */
  let generation = 0;
  /** Synchronous saves started, to notice one that ran while an async rename was under way. */
  let syncSaves = 0;
  /** Exact bytes from the latest synchronous save while an async write is in flight. */
  let lastSync: { bytes: Buffer; empty: boolean } | undefined;
  let running: Promise<void> | undefined;
  let again = false;
  let waiters: (() => void)[] = [];

  const fail = (error: unknown) => {
    // Said once, not every two seconds.
    if (!failed) log(`state ${path}: ${(error as Error).message}`);
    failed = true;
  };

  const snapshot = (force = false) => {
    const states: Record<string, unknown> = {};
    let empty = true;
    for (const name of SAVED) {
      const state = parts[name]?.handOver();
      if (state === undefined) continue;
      states[name] = savedState(state, name);
      if (mapsOf(state, name)?.some((m) => m.size)) empty = false;
    }
    if (empty && wroteEmpty && !force) return undefined;
    const written: Written = { version: STATE_VERSION, at: now(), parts: states };
    return { written, empty };
  };

  const writeBytesSync = (bytes: Buffer, empty: boolean) => {
    try {
      writeFileSync(`${path}.new`, bytes);
      renameSync(`${path}.new`, path);
      failed = false;
      wroteEmpty = empty;
    } catch (error) {
      fail(error);
    }
  };

  const save = () => {
    generation++;
    syncSaves++;
    const snap = snapshot(true)!;
    const skip = snap.empty && wroteEmpty;
    if (skip && !running) {
      lastSync = undefined;
      return;
    }
    const bytes = serialize(snap.written);
    if (running) lastSync = { bytes, empty: snap.empty };
    else lastSync = undefined;
    if (!skip) writeBytesSync(bytes, snap.empty);
  };

  const writeAsyncOnce = async (
    snap: { written: Written; empty: boolean },
    gen: number,
    syncAt: number,
  ): Promise<void> => {
    // Fixed temp file separate from sync save's ${path}.new; async writes are serialized.
    const temp = `${path}.async.new`;
    try {
      await writeFile(temp, serialize(snap.written));
      if (gen !== generation) {
        await rm(temp, { force: true }).catch(() => {});
        return;
      }
      await rename(temp, path);
      if (gen !== generation) {
        // A sync save raced our rename and ours may have landed after it:
        // rewrite the exact bytes captured by that sync save (never re-snapshotting
        // parts that shutdown may have already emptied).
        if (syncSaves !== syncAt && lastSync) {
          writeBytesSync(lastSync.bytes, lastSync.empty);
        }
        return;
      }
      failed = false;
      wroteEmpty = snap.empty;
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      if (gen === generation) fail(error);
    }
  };

  const runAsync = async (): Promise<void> => {
    let snap: { written: Written; empty: boolean } | undefined;
    try {
      snap = snapshot(false);
    } catch (error) {
      fail(error);
      return;
    }
    if (!snap) return;
    const gen = generation;
    const syncAt = syncSaves;
    await writeAsyncOnce(snap, gen, syncAt);
  };

  const saveAsync = (): Promise<void> => {
    if (running) {
      again = true;
      return new Promise<void>((resolve) => waiters.push(resolve));
    }
    running = (async () => {
      try {
        do {
          again = false;
          await runAsync();
        } while (again);
      } finally {
        running = undefined;
        lastSync = undefined;
        const done = waiters;
        waiters = [];
        for (const resolve of done) resolve();
      }
    })();
    return running;
  };

  const load = (): Saved[] => {
    let written: unknown;
    try {
      written = deserialize(readFileSync(path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        log(`state ${path} passed over: ${(error as Error).message}`);
      return [];
    }
    if (typeof written !== "object" || written === null) {
      log(`state ${path} passed over: not a state`);
      return [];
    }
    const { version, at, parts: states } = written as Partial<Written>;
    if (!canRead(version)) {
      log(
        `state ${path} passed over: version ${String(version)}, this release reads ${STATE_VERSION}`,
      );
      return [];
    }
    if (typeof at !== "number" || typeof states !== "object" || states === null) {
      log(`state ${path} passed over: not a state`);
      return [];
    }
    const age = now() - at;
    const taken: Saved[] = [];
    for (const name of SAVED) {
      const part = parts[name];
      const state = (states as Record<string, unknown>)[name];
      if (!part || state === undefined || age > KEEP_MS[name] || age < 0) continue;
      if (!mapsOf(state, name)) {
        log(`state ${path}: ${name} passed over, not its shape`);
        continue;
      }
      try {
        part.takeOver(state as never);
        taken.push(name);
      } catch (error) {
        log(`state ${path}: ${name} passed over, ${(error as Error).message}`);
      }
    }
    return taken;
  };

  return {
    load,
    save,
    saveAsync,
    start() {
      clearInterval(timer);
      generation++;
      timer = setInterval(() => void saveAsync(), SAVE_MS);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
      generation++;
      again = false;
    },
    settled() {
      return running ?? Promise.resolve();
    },
  };
}
