/**
 * One PPSSPPHeadless, stepped in lockstep over its WebSocket debugger: the
 * game only runs inside `run`, so a script that reads memory and presses
 * buttons between calls does the same thing every time.
 *
 * Needs a PPSSPP 2.0 headless build; HUNT_PPSSPP names it. Memory sticks are
 * copies in the run's own folder: nothing here writes to the user's saves.
 */
import { spawn, type ChildProcess } from "node:child_process";
import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { CIRCLE_CONFIRMS } from "./layout.js";
import { endWithUs } from "./orphans.js";
import { type AdhocPorts, goesTo, through } from "./ports.js";
import { keepBuild } from "./tour/keep.js";

export const HEADLESS =
  process.env.HUNT_PPSSPP ??
  path.join(homedir(), "ppsspp-worktrees/headless-2.0/build/PPSSPPHeadless");

/**
 * What PPSSPP is run under: macOS's sandbox, allowing no connection off this
 * machine. Left alone, PPSSPP with its debugger on writes to
 * report.ppsspp.org, and a game that goes online fetches server lists.
 */
export const LOCAL_ONLY =
  process.platform === "darwin"
    ? [
        "sandbox-exec",
        "-p",
        '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))',
      ]
    : [];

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

const swapped = (b: Button): Button => (b === "cross" ? "circle" : b === "circle" ? "cross" : b);

/** The longest the game runs in one go, so a slow step is never taken for a hang. */
const CHUNK_US = 1_000_000;
/** Real time one chunk may take before the emulator counts as hung. */
const CHUNK_WALL_MS = 30_000;
/**
 * PPSSPP drops a `runUntilTime` stop that comes due between two frames and
 * runs on; its log then says this. The run is stopped by hand and taken on to
 * a set instant this much later, so a hunt and its replays still agree.
 */
const MISSED_STOP = "Core_Break(cpu.runUntilTime) only works";
const MISSED_US = 15e6;
/**
 * How often the log is looked at for it. With nothing drawn the game runs at
 * 150 times its speed or more: 100 ms between looks took it past MISSED_US.
 */
const MISSED_LOOK_MS = 5;

/** Where to stop after a stop dropped at `target`, noticed at `now`: always whole steps later. */
export function afterMissedStop(target: number, now: number, step = MISSED_US): number {
  return target + step * Math.max(1, Math.floor((now - target) / step) + 1);
}

export interface PspOptions {
  iso: string;
  /** The run's own folder: the log and the memory stick go in it. */
  dir: string;
  /** Start from this savestate, not from boot. */
  state?: string;
  /** Draw (slow, for pictures); otherwise nothing is drawn. */
  graphics?: boolean;
  /** Start at a whole multiple of this many emulated seconds: at least one passes first. */
  align?: number;
  /** How many emulated seconds later a dropped stop is made up for, where MISSED_US is too long. */
  missed?: number;
  /** Where the ad hoc server is that it goes online on. */
  adhoc?: AdhocPorts;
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

/** How much of a part of a log is in the next too, so that a line cut in two is whole in one. */
const OVERLAP = 4096;

/** A log from byte `from` on, 16 MB at most: whole, a long one is too big for a string. */
function logPart(file: string, from: number): string {
  const fd = openSync(file, "r");
  const part = Buffer.alloc(Math.max(0, Math.min(fstatSync(fd).size - from, 1 << 24)));
  readSync(fd, part, 0, part.length, from);
  closeSync(fd);
  return part.toString();
}

/** The end of a log, where a crash is. */
const logTail = (file: string) => logPart(file, Math.max(0, statSync(file).size - (1 << 22)));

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

/** The first crash in a whole log, however long, looked for a part at a time. */
export function crashIn(file: string): CrashInfo | null {
  const size = statSync(file).size;
  for (let from = 0; from < size; from += (1 << 24) - OVERLAP) {
    const part = logPart(file, from);
    // A line cut short here is whole in the next part.
    const last = from + (1 << 24) >= size;
    const crash = findCrash(last ? part : part.slice(0, part.lastIndexOf("\n")));
    if (crash) return crash;
  }
  return null;
}

/** The first bad address the game gave the graphics chip, in a part of a log. */
export function findBadDrawing(log: string): string | null {
  const found = /(Bad vertex address|(?:B?JUMP|CALL) to illegal address) ([0-9a-f]{8})/.exec(log);
  return found && `${found[1]} 0x${found[2]}`;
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
  private logRead = 0;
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
    private readonly missedUs: number | undefined,
  ) {
    socket.addEventListener("message", (e) => this.receive(JSON.parse(String(e.data)) as Message));
    socket.addEventListener("close", () => this.lost());
  }

  static async launch(options: PspOptions): Promise<Psp> {
    if (!existsSync(HEADLESS)) throw new Error(`No PPSSPPHeadless at ${HEADLESS}.`);
    await keepBuild(path.dirname(options.iso));
    const memstick = path.join(options.dir, "memstick");
    mkdirSync(memstick, { recursive: true });
    const logFile = path.join(options.dir, "ppsspp.log");
    const out = openSync(logFile, "w");
    const port = await freePort();
    const { adhoc } = options;
    const [command, ...rest] = [
      ...LOCAL_ONLY,
      ...(adhoc ? through(adhoc, options.dir) : []),
      HEADLESS,
    ];
    const child = spawn(
      command!,
      [
        ...rest,
        `--memstick=${memstick}`,
        `--debugger-run=${port}`,
        "--log",
        // Warnings and worse: at full length an hour of play logs gigabytes.
        "--loglevel=3",
        ...(options.graphics ? [] : ["--graphics=null"]),
        ...(options.state ? [`--state=${options.state}`] : []),
        ...(options.args ?? []),
        options.iso,
      ],
      { stdio: ["ignore", out, out] },
    );
    closeSync(out);
    endWithUs(child);
    try {
      const psp = new Psp(
        child,
        await connect(port, child),
        logFile,
        options.missed && options.missed * 1e6,
      );
      if (options.state) await psp.loaded();
      await psp.halt();
      // Before it goes online: the ports it has built in may be another hunt's server.
      if (adhoc && !goesTo(readFileSync(logFile, "utf8"), adhoc))
        throw new Error(`${HEADLESS} didn't load ports.c: is it a script? See ${logFile}.`);
      // The stop above lands at a moment real time chose. A whole number of
      // seconds later is the same emulated instant every time.
      const align = (options.align ?? 4) * 1e6;
      await psp.runTo((Math.floor(psp.us / align) + 2) * align);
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
    await this.stop(this.stepping());
    this.us = Number((await this.request("cpu.status")).us);
  }

  /** PPSSPP drops this too between two frames, and ignores one more once stopped: ask until it has. */
  private async stop(stopped: Promise<void>): Promise<void> {
    let done = false;
    const ended = stopped.finally(() => void (done = true));
    while (!done) {
      this.send("cpu.stepping");
      await Promise.race([ended, sleep(5)]);
    }
    await ended;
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

  /** What `findBadDrawing` sees in the log since the last call. */
  badDrawing(): string | null {
    const from = this.logRead;
    this.logRead = statSync(this.logFile).size;
    return this.logRead > from ? findBadDrawing(logPart(this.logFile, from)) : null;
  }

  private lost(): void {
    this.gone ??= new PspGone(findCrash(logTail(this.logFile)));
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
      await this.until(target);
    }
  }

  private async until(target: number): Promise<void> {
    const from = statSync(this.logFile).size;
    let done = false;
    const stopped = this.stepping().then(() => void (done = true));
    this.send("cpu.runUntilTime", { us: target });
    while (!done) {
      await Promise.race([stopped, sleep(MISSED_LOOK_MS)]);
      if (done || !logPart(this.logFile, from).includes(MISSED_STOP)) continue;
      // The stop's timer is still waiting for this one: halting answers it.
      await this.stop(stopped);
      const now = Number((await this.request("cpu.status")).us);
      return this.until(afterMissedStop(target, now, this.missedUs));
    }
    this.us = target;
  }

  /**
   * The buttons held from now on; those not named are let go. They're named as
   * EU has them: "cross" is ○ on a disc that confirms with it.
   */
  async hold(...buttons: Button[]): Promise<void> {
    const next = new Set(CIRCLE_CONFIRMS ? buttons.map(swapped) : buttons);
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

  /** The program counter and return address the game stopped at. */
  async where(): Promise<{ pc: number; ra: number }> {
    const [pc, ra] = await Promise.all([
      this.request("cpu.getReg", { name: "pc" }),
      this.request("cpu.getReg", { name: "ra" }),
    ]);
    return { pc: Number(pc.uintValue), ra: Number(ra.uintValue) };
  }

  async write(address: number, data: Buffer): Promise<void> {
    await this.request("memory.write", { address, base64: data.toString("base64") });
  }

  /** The PSP's screen as it stands, a 480 × 272 PNG; needs `graphics`. */
  async screenshot(): Promise<Buffer> {
    const { uri } = await this.request("gpu.buffer.screenshot", { type: "uri" });
    return Buffer.from(String(uri).split(",")[1]!, "base64");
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
    // Our own doing, not a crash: `lost` needn't read the log, which may be gone by then.
    this.gone ??= new PspGone(null);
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
