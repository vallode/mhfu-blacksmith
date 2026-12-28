/**
 * Locks between the hunts of every checkout on this machine. Each is an empty
 * file with an SQLite transaction open on it: Node has no flock, and SQLite's
 * locks are the system's own, so they go with the process however it ends, and
 * many can share one that a single process can also have alone.
 *
 * A lock's file is never deleted by itself: whoever was waiting on it would
 * then hold a file nobody else can see.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

export interface Held {
  release(): void;
}

/** SQLITE_BUSY: another has it. */
const BUSY = 5;
const LOOK_EVERY_MS = 250;
/** What's held, so that none is garbage collected, which would let go of it. */
const held = new Set<DatabaseSync>();

/** The lock on `file`, or null while another has it; `shared`, only one who has it alone is in the way. */
export function tryLock(file: string, shared = false): Held | null {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    // A transaction locks nothing until it reads.
    db.exec(shared ? "BEGIN; SELECT * FROM sqlite_schema" : "BEGIN EXCLUSIVE");
  } catch (error) {
    db.close();
    if ((error as { errcode?: number }).errcode === BUSY) return null;
    throw error;
  }
  held.add(db);
  return { release: () => void (held.delete(db) && db.close()) };
}

/** Waits for the lock on `file`; `waiting` is said once, if that takes a second or more. */
export async function lock(file: string, waiting?: string, shared = false): Promise<Held> {
  for (let looks = 0; ; looks++, await sleep(LOOK_EVERY_MS)) {
    const got = tryLock(file, shared);
    if (got) return got;
    if (waiting && looks === 4) console.log(waiting);
  }
}

/** Runs `work` with the lock on `file`. */
export async function locked<T>(
  file: string,
  waiting: string,
  work: () => T | Promise<T>,
): Promise<T> {
  const mine = await lock(file, waiting);
  try {
    return await work();
  } finally {
    mine.release();
  }
}
