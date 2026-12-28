/** Which builds stay on the disk: those in use, by any checkout's runs, and the last few. */
import { readdirSync, rmSync, statfsSync, statSync } from "node:fs";
import path from "node:path";
import { type Held, lock, tryLock } from "../locks.js";
import { TOURS } from "../room.js";

/** Out of TOURS itself, where checkouts from before 2026-12-28 delete all but their last four. */
export const BUILDS = path.join(TOURS, "builds");
/** Builds kept, the last used first: each takes a disc's changes and its savestates. */
const KEEP = 4;
/** What a build and its run may take of the disk, in bytes. */
const ROOM = 2e9;

/** Builds this process keeps from being deleted. */
const using = new Map<string, Promise<Held>>();

/**
 * Keeps the build in `dir` for as long as this process runs, if it's one of
 * those `prune` deletes. Psp.launch asks for every disc's, so a script that's
 * only handed a build has it too.
 */
export async function keepBuild(dir: string, builds = BUILDS): Promise<void> {
  if (path.dirname(dir) !== builds) return;
  if (!using.has(dir)) using.set(dir, lock(`${dir}.lock`, undefined, true));
  await using.get(dir);
}

/**
 * Deletes the builds used longest ago, past the last KEEP or while the disk
 * hasn't room for another, but none that a run, here or elsewhere, is using.
 */
export function prune(builds = BUILDS, room = ROOM): void {
  const free = () => {
    const { bavail, bsize } = statfsSync(builds);
    return bavail * bsize;
  };
  const all = readdirSync(builds)
    .filter((name) => /^[0-9a-f]{12}$/.test(name))
    .map((name) => path.join(builds, name))
    .map((dir) => ({ dir, used: statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? 0 }))
    .sort((a, b) => a.used - b.used);
  let left = all.length;
  for (const { dir } of all) {
    if (left <= KEEP && free() >= room) return;
    const alone = tryLock(`${dir}.lock`);
    if (!alone) continue;
    rmSync(dir, { recursive: true, force: true });
    alone.release();
    left--;
  }
}
