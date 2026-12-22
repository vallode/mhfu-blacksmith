/**
 * One PPSSPPHeadless, stepped in lockstep over its WebSocket debugger: the
 * game only runs inside `run`, so a script that reads memory and presses
 * buttons between calls does the same thing every time.
 *
 * Needs a PPSSPP 2.0 headless build; HUNT_PPSSPP names it. Memory sticks are
 * copies in the run's own folder: nothing here writes to the user's saves.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";

const HEADLESS =
  process.env.HUNT_PPSSPP ??
  path.join(homedir(), "ppsspp-worktrees/headless-2.0/build/PPSSPPHeadless");

export type Button =
  | "cross"
  | "circle"
  | "triangle"
  | "square"
  | "up"
  | "down"
  | "left"
  | "right"
  | "start"
  | "select"
  | "ltrigger"
  | "rtrigger";

/** The longest the game runs in one go, so a slow step is never taken for a hang. */
const CHUNK_US = 1_000_000;
/** Real time one chunk may take before the emulator counts as hung. */
const CHUNK_WALL_MS = 30_000;

export interface PspOptions {
  iso: string;
  /** The run's own folder: the log and the memory stick go in it. */
  dir: string;
  /** Start from this savestate, not from boot. */
  state?: string;
  /** Draw (slow, for pictures); otherwise nothing is drawn. */
  graphics?: boolean;
  /** More PPSSPPHeadless arguments. */
  args?: string[];
}

/** The emulator went away while the game ran: `crash` is what its log says of it. */
export class PspGone extends Error {
  constructor(readonly crash: CrashInfo | null) {
    super(crash ? crash.line : "PPSSPP closed with nothing in its log");
  }
}

/** PPSSPP is still there but a chunk of the game never ended. */
export class PspHung extends Error {}

export interface CrashInfo {
  /** The log line, whole. */
  line: string;
  pc: number | null;
  ra: number | null;
}

/** The first crash in a PPSSPP log. */
export function findCrash(log: string): CrashInfo | null {
  const line = log
    .split("\n")
    .find((l) =>
      /Invalid jump|SIGSEGV|Bad execution|Bad memory access|Unknown instruction/i.test(l),
    );
  if (!line) return null;
  const hex = (pattern: RegExp) => {
    const found = line.match(pattern)?.[1];
    return found === undefined ? null : Number.parseInt(found, 16);
  };
  return {
    line: line.trim(),
    pc: hex(/(?:PC approximate\)=|last known pc |from PC |\bPC[ =:]+)([0-9a-f]{8})/i),
    ra: hex(/\bRA[ =:]+([0-9a-f]{8})/i),
  };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Message = Record<string, unknown> & { event?: string; ticket?: number; message?: string };

export class Psp {
  private ticket = 0;
  private readonly waiting = new Map<
    number,
    { resolve: (m: Message) => void; reject: (e: Error) => void }
  >();
  private onStepping: (() => void) | null = null;
  private gone: Error | null = null;
  private held = new Set<Button>();
  private stickAt = "0,0";
  private runs = 0;
  /** Emulated microseconds, as of the last stop. */
  us = 0;

  private constructor(
    private readonly child: ChildProcess,
    private readonly socket: WebSocket,
    readonly logFile: string,
  ) {
    socket.addEventListener("message", (e) => this.receive(JSON.parse(String(e.data)) as Message));
    socket.addEventListener("close", () => this.lost());
  }

  static async launch(options: PspOptions): Promise<Psp> {
    if (!existsSync(HEADLESS)) throw new Error(`No PPSSPPHeadless at ${HEADLESS}.`);
    const memstick = path.join(options.dir, "memstick");
    mkdirSync(memstick, { recursive: true });
    const logFile = path.join(options.dir, "ppsspp.log");
    const out = openSync(logFile, "w");
    const port = await freePort();
    const child = spawn(
      HEADLESS,
      [
        `--memstick=${memstick}`,
        `--debugger-run=${port}`,
        "--log",
        ...(options.graphics ? [] : ["--graphics=null"]),
        ...(options.state ? [`--state=${options.state}`] : []),
        ...(options.args ?? []),
        options.iso,
      ],
      { stdio: ["ignore", out, out] },
    );
    closeSync(out);
    try {
      const psp = new Psp(child, await connect(port, child), logFile);
      if (options.state) await psp.loaded();
      await psp.halt();
      // The stop above lands at a moment real time chose. The next whole four
      // seconds are the same emulated instant every time.
      await psp.runTo((Math.floor(psp.us / 4e6) + 2) * 4e6);
      return psp;
    } catch (error) {
      child.kill("SIGKILL");
      throw error;
    }
  }

  private async loaded(): Promise<void> {
    const end = Date.now() + 30_000;
    while (!readFileSync(this.logFile, "utf8").includes("Loaded State")) {
      if (this.gone) throw this.gone;
      if (/Failed to load state/i.test(readFileSync(this.logFile, "utf8")) || Date.now() > end) {
        throw new Error(`The savestate didn't load; see ${this.logFile}.`);
      }
      await sleep(10);
    }
  }

  private async halt(): Promise<void> {
    const stopped = this.stepping();
    this.send("cpu.stepping");
    await stopped;
    this.us = Number((await this.request("cpu.status")).us);
  }

  private receive(message: Message): void {
    if (message.event === "cpu.stepping") {
      this.onStepping?.();
      this.onStepping = null;
    }
    const waiter = message.ticket === undefined ? undefined : this.waiting.get(message.ticket);
    if (!waiter) return;
    this.waiting.delete(message.ticket!);
    if (message.event === "error") waiter.reject(new Error(message.message));
    else waiter.resolve(message);
  }

  private lost(): void {
    this.gone ??= new PspGone(findCrash(readFileSync(this.logFile, "utf8")));
    for (const { reject } of this.waiting.values()) reject(this.gone);
    this.waiting.clear();
    this.onStepping?.();
    this.onStepping = null;
  }

  private send(event: string, params: object = {}): number {
    if (this.gone) throw this.gone;
    this.ticket++;
    this.socket.send(JSON.stringify({ ...params, event, ticket: this.ticket }));
    return this.ticket;
  }

  /** Any debugger call; PPSSPP's docs/WebSocketDebugger.md lists them. */
  request(event: string, params: object = {}): Promise<Message> {
    return new Promise((resolve, reject) => {
      this.waiting.set(this.send(event, params), { resolve, reject });
    });
  }

  private stepping(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new PspHung(`no answer in ${CHUNK_WALL_MS / 1000} s`)),
        CHUNK_WALL_MS,
      );
      this.onStepping = () => {
        clearTimeout(timer);
        if (this.gone) reject(this.gone);
        else resolve();
      };
    });
  }

  /** Runs the game for `seconds` of its own time. */
  run(seconds: number): Promise<void> {
    return this.runTo(this.us + Math.round(seconds * 1e6));
  }

  private async runTo(us: number): Promise<void> {
    while (this.us < us) {
      const target = Math.min(us, this.us + CHUNK_US);
      // PPSSPP's debugger answers within a millisecond only for a while after
      // a call that finishes later, such as this press of a key games ignore;
      // otherwise it looks for work 60 times a second, 20 ms a step.
      if (this.runs++ % 20 === 0) this.send("input.buttons.press", { button: "note", duration: 1 });
      const stopped = this.stepping();
      this.send("cpu.runUntilTime", { us: target });
      await stopped;
      this.us = target;
    }
  }

  /** The buttons held from now on; those not named are let go. */
  async hold(...buttons: Button[]): Promise<void> {
    const next = new Set(buttons);
    const changed: Record<string, boolean> = {};
    for (const b of next) if (!this.held.has(b)) changed[b] = true;
    for (const b of this.held) if (!next.has(b)) changed[b] = false;
    this.held = next;
    if (Object.keys(changed).length) await this.request("input.buttons.send", { buttons: changed });
  }

  /** The analog stick, -1 to 1: +y is forward, away from the camera. */
  async stick(x: number, y: number): Promise<void> {
    if (this.stickAt === `${x},${y}`) return;
    this.stickAt = `${x},${y}`;
    await this.request("input.analog.send", { x, y });
  }

  async read(address: number, size: number): Promise<Buffer> {
    const { base64 } = await this.request("memory.read", { address, size });
    return Buffer.from(String(base64), "base64");
  }

  async u32(address: number): Promise<number> {
    return (await this.read(address, 4)).readUInt32LE(0);
  }

  async write(address: number, data: Buffer): Promise<void> {
    await this.request("memory.write", { address, base64: data.toString("base64") });
  }

  /** Saves a savestate. The game runs a frame or so to do it. */
  async saveState(file: string): Promise<void> {
    const saved = this.request("game.state.save", { path: file, wait: true });
    saved.catch(() => {});
    await this.run(0.1);
    await saved;
  }

  /** Ends the emulator, without the game noticing. */
  async close(): Promise<void> {
    if (this.child.exitCode === null && this.child.signalCode === null) {
      const exited = new Promise((r) => this.child.once("exit", r));
      this.child.kill("SIGKILL");
      await exited;
    }
    this.socket.close();
  }
}

async function connect(port: number, child: ChildProcess): Promise<WebSocket> {
  for (let tries = 0; tries < 200; tries++) {
    if (child.exitCode !== null) throw new Error("PPSSPP closed as it started; see its log.");
    const socket = new WebSocket(`ws://127.0.0.1:${port}/debugger`, "debugger.ppsspp.org");
    const open = await new Promise<boolean>((resolve) => {
      socket.addEventListener("open", () => resolve(true), { once: true });
      socket.addEventListener("error", () => resolve(false), { once: true });
    });
    if (open) return socket;
    await sleep(50);
  }
  throw new Error("PPSSPP's debugger never answered.");
}
