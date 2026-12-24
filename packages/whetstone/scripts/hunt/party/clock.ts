/**
 * The party's shared clock. Each hunter's script is ordinary async code that
 * presses, waits and reads; the games only move on when every script is
 * waiting, all of them by the same tick. So scripts run side by side without
 * a game ever running ahead of the code that watches it.
 */
export const TICK = 0.1;

interface Waiter {
  due: number;
  resolve: () => void;
}

export class Clock {
  /** Emulated seconds since the party began. */
  now = 0;
  private active = 0;
  private waiters: Waiter[] = [];
  private idle: (() => void) | null = null;

  /** `tick` runs every game for TICK seconds. */
  constructor(private readonly tick: () => Promise<void>) {}

  /** Lets the games run. Only from inside `together`. */
  wait(seconds: number): Promise<void> {
    if (!this.active) throw new Error("A step outside party.each(): the games don't run there.");
    // At least a tick, or a loop that polls would never let the others go on.
    const due = this.now + Math.max(TICK, seconds) - 1e-6;
    return new Promise((resolve) => {
      this.waiters.push({ due, resolve });
      this.rest();
    });
  }

  private rest(): void {
    this.active--;
    if (this.active === 0) this.idle?.();
  }

  /** Runs the scripts side by side until all have ended; then throws the first error, if any. */
  async together(scripts: (() => Promise<void>)[]): Promise<void> {
    if (this.active || this.waiters.length) throw new Error("together() inside together()");
    if (!scripts.length) return;
    const errors: unknown[] = [];
    let running = scripts.length;
    this.active = running;
    for (const script of scripts) {
      void script()
        .catch((error: unknown) => errors.push(error))
        .then(() => {
          running--;
          this.rest();
        });
    }
    while (running) {
      if (this.active) await new Promise<void>((resolve) => (this.idle = resolve));
      this.idle = null;
      if (!running) break;
      try {
        await this.tick();
      } catch (error) {
        // A game is gone: no script can go on, and none may be left waiting.
        this.waiters = [];
        this.active = 0;
        throw error;
      }
      this.now += TICK;
      const due = this.waiters.filter((w) => w.due <= this.now);
      this.waiters = this.waiters.filter((w) => w.due > this.now);
      this.active += due.length;
      for (const { resolve } of due) resolve();
    }
    if (errors.length) throw errors[0];
  }
}
