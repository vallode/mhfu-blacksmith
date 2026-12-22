/**
 * The hands of a bot: presses, walks and waits, with every check run after
 * each step and each input written down, so a hunt can be played back
 * without the bot that made it.
 */
import type { Button, Psp } from "./psp.js";
import type { Check } from "./types.js";
import { look, type Position, type World } from "./world.js";

/** The longest step between two looks at the world, in seconds. */
const STEP = 0.1;

export type Recorded =
  | { run: number; buttons: Button[]; stick: [number, number] }
  | { poke: number; data: string }
  | { checkpoint: string };

/** A check found something. */
export class Found extends Error {
  constructor(
    readonly check: string,
    readonly what: string,
    readonly world: World,
  ) {
    super(`${check}: ${what}`);
  }
}

/** The hunt's time is up: thrown out of whatever the bot was doing. */
export class TimeUp extends Error {}

/** mulberry32: small, and the same everywhere. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

export interface PlayerOptions {
  seed: number;
  /** Emulated seconds to play for. */
  seconds: number;
  checks: Check[];
  record: (entry: Recorded) => void;
  /** A line for the hunt's log. */
  log?: (line: string) => void;
  /** Called about once an emulated minute, at a step's end. */
  checkpoint?: () => Promise<void>;
}

export class Player {
  readonly random: () => number;
  world!: World;
  private readonly began: number;
  private nextCheckpoint = 60;
  /** Where the camera faces, learnt from how the stick moves the hunter. */
  private camera = 0;

  private constructor(
    readonly psp: Psp,
    private readonly options: PlayerOptions,
  ) {
    this.began = psp.us;
    this.random = seeded(options.seed);
  }

  static async start(psp: Psp, options: PlayerOptions): Promise<Player> {
    const player = new Player(psp, options);
    player.world = await look(psp, player.began);
    return player;
  }

  log(line: string): void {
    this.options.log?.(`${this.world.time.toFixed(1).padStart(7)}  ${line}`);
  }

  /** A whole number from 0 up to but not including `below`. */
  int(below: number): number {
    return Math.floor(this.random() * below);
  }

  pick<T>(from: readonly T[]): T {
    if (!from.length) throw new Error("nothing to pick from");
    return from[this.int(from.length)]!;
  }

  chance(of: number): boolean {
    return this.random() < of;
  }

  /** Holds buttons and the stick for `seconds`, looking and checking on the way. */
  async hold(
    seconds: number,
    buttons: Button[] = [],
    stick: [number, number] = [0, 0],
  ): Promise<World> {
    for (let left = seconds; left > 1e-6; left -= STEP) {
      if (this.world.time >= this.options.seconds) throw new TimeUp();
      const run = Math.min(left, STEP);
      this.options.record({ run, buttons, stick });
      await play(this.psp, { run, buttons, stick });
      this.world = await look(this.psp, this.began);
      for (const check of this.options.checks) {
        const what = check.look(this.world);
        if (what) throw new Found(check.name, what, this.world);
      }
      if (this.options.checkpoint && this.world.time >= this.nextCheckpoint) {
        this.nextCheckpoint += 60;
        await this.options.checkpoint();
      }
    }
    return this.world;
  }

  wait(seconds: number): Promise<World> {
    return this.hold(seconds);
  }

  /** Presses a button for a tenth of a second, then lets the game answer it. */
  async press(button: Button, after = 0.4): Promise<World> {
    await this.hold(0.1, [button]);
    return this.wait(after);
  }

  /**
   * One step of `seconds` towards a place (or away from it), on foot or
   * dashing (`rtrigger` in `buttons`). The stick is relative to the camera,
   * so the first step after it turns can go astray; keep calling.
   */
  async toward(
    to: { x: number; z: number },
    { seconds = STEP, buttons = [] as Button[], away = false } = {},
  ): Promise<World> {
    const from = this.world.hunter;
    if (!from) return this.wait(seconds);
    const heading = Math.atan2(to.x - from.x, to.z - from.z) + (away ? Math.PI : 0);
    const tilt = heading - this.camera;
    const world = await this.hold(seconds, buttons, [-Math.sin(tilt), Math.cos(tilt)]);
    const now = world.hunter;
    if (now && now.area === from.area) {
      const [dx, dz] = [now.x - from.x, now.z - from.z];
      const moved = Math.hypot(dx, dz) / seconds;
      if (moved > 150 && moved < 3000) this.camera = Math.atan2(dx, dz) - tilt;
    }
    return world;
  }

  /** How far the hunter is from a place, on the ground. */
  distance(to: { x: number; z: number }): number {
    const from = this.world.hunter;
    return from ? Math.hypot(to.x - from.x, to.z - from.z) : Infinity;
  }

  /** Writes memory, and into the recording. */
  async poke(address: number, data: Buffer): Promise<void> {
    const entry = { poke: address, data: data.toString("hex") };
    this.options.record(entry);
    await play(this.psp, entry);
  }

  /** Puts the hunter somewhere in the same area, for getting about quickly. */
  async teleport({ x, y, z }: Position): Promise<void> {
    const hunter = this.world.hunter;
    if (!hunter) throw new Error("no hunter to move");
    const data = Buffer.alloc(12);
    data.writeFloatLE(x, 0);
    data.writeFloatLE(y, 4);
    data.writeFloatLE(z, 8);
    for (const at of [0x40, 0x200, 0x210]) await this.poke(hunter.address + at, data);
  }
}

/** Does one recorded thing: the bot's own steps and a replay both come here. */
export async function play(psp: Psp, entry: Recorded): Promise<void> {
  if ("run" in entry) {
    await psp.hold(...entry.buttons);
    await psp.stick(...entry.stick);
    await psp.run(entry.run);
  } else if ("poke" in entry) {
    await psp.write(entry.poke, Buffer.from(entry.data, "hex"));
  } else {
    await psp.saveState(entry.checkpoint);
  }
}
