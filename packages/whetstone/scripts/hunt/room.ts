/**
 * How many games this Mac plays at once, over every checkout's hunts. A party
 * plays in real time, and on a machine that can't keep up its network tests
 * fail for nothing, so past this a run waits its turn.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type Held, lock, tryLock } from "./locks.js";

/** Everything the hunts of every checkout share. */
export const TOURS = path.join(homedir(), ".config/mhfu/tour");

/** The whole machine, in shares (docs/hunting-bugs.md, "Side by side" has the measurements). */
export const SHARES = 16;
/** What one game in real time takes, and one going as fast as it can. */
export const REAL_TIME = 1;
export const FLAT_OUT = 2;
/** What a run of a checkout from before 2026-12-28 takes: four games in real time. */
const OLD_RUN = 4 * REAL_TIME;

export interface Room extends Held {
  shares: number;
}

/** Whether a checkout from before these locks has its one lock, `lock` in TOURS, a process ID. */
function oldRun(home: string): boolean {
  try {
    const holder = Number(readFileSync(path.join(home, "lock"), "utf8"));
    if (!holder) return false;
    process.kill(holder, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Waits for `least` shares of the machine, and takes up to `most` if they're
 * free. Whoever came to the front of the queue is served before the rest, so
 * small runs can't keep a big one waiting.
 */
export async function takeRoom(least: number, most = least, home = TOURS): Promise<Room> {
  if (least > SHARES) throw new Error(`${least} of the machine's ${SHARES} shares.`);
  const shares = path.join(home, "shares");
  const waiting = "Waiting: other hunts have this Mac busy.";
  const front = await lock(path.join(shares, "queue"), waiting);
  try {
    for (let looks = 0; ; looks++) {
      const free = Array.from({ length: SHARES }, (_, k) =>
        tryLock(path.join(shares, String(k + 1))),
      ).filter((one) => one !== null);
      // An old run takes no shares of its own: some are left free for it.
      const room = free.length - (oldRun(home) ? OLD_RUN : 0);
      const mine = room >= least ? free.splice(0, Math.min(room, most)) : [];
      for (const one of free) one.release();
      if (mine.length)
        return { shares: mine.length, release: () => mine.forEach((one) => one.release()) };
      if (!looks) console.log(waiting);
      await sleep(1000);
    }
  } finally {
    front.release();
  }
}
