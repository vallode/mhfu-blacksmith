/**
 * The network side of an online hunt: the local ad hoc server, the emulators'
 * settings for it, and the guard that nothing talks to any other machine.
 * adhoc.vallode.com has real players on it, so the host can only be one of this
 * machine's own loopback addresses: it's written into each instance's settings
 * and checked before each launch; the server and every emulator run in a macOS
 * sandbox that allows no connection off this machine; and their open sockets
 * are checked as they run.
 * The sandbox is needed: left alone, PPSSPP fetches lists from
 * metadata.ppsspp.org and reports its debugger to report.ppsspp.org.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { LOCAL_ONLY } from "./psp.js";

const HOST = "127.0.0.1";
const LOOPBACK = /^127\.\d+\.\d+\.\d+$/;
/** The ports an ad hoc server takes; tests pass ones the OS picked, to touch no one's. */
export interface AdhocPorts {
  ctl: number;
  relay: number;
}
/** PPSSPP has these two built in, so a second server needs another address, not other ports. */
export const ADHOC_PORTS: AdhocPorts = { ctl: 27312, relay: 27313 };
const SERVER_DIR = path.resolve(import.meta.dirname, "../../../../apps/adhoc-server");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Listens and closes: the port given, or a free one for 0. */
function listen(port: number, host = HOST): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", () => reject(new Error(`Port ${port} on ${host} is taken.`)));
    server.listen(port, host, () => {
      const bound = (server.address() as { port: number }).port;
      server.close(() => resolve(bound));
    });
  });
}

/** Two ports nothing on `host` listens on. */
export async function freePorts(host: string): Promise<AdhocPorts> {
  const ctl = await listen(0, host);
  let relay = ctl;
  while (relay === ctl) relay = await listen(0, host);
  return { ctl, relay };
}

/**
 * Listens, holding the port, and resets every connection at once: to a game, a
 * server that's down, and to another session, a port that isn't theirs to take.
 */
function hold(port: number, host: string): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      socket.unref();
      socket.resetAndDestroy();
    });
    server.once("error", () => reject(new Error(`Port ${port} on ${host} is taken.`)));
    server.listen(port, host, () => {
      // Not ref'd: a held port must not keep the process alive.
      server.unref();
      resolve(server);
    });
  });
}

/**
 * A loopback address no ad hoc server is on: another session may be testing
 * on 127.0.0.1. macOS has only that one until `sudo ifconfig lo0 alias` adds more.
 */
export async function freeHost(ports: AdhocPorts = ADHOC_PORTS): Promise<string> {
  const own = Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .map(({ address }) => address)
    .filter((address) => LOOPBACK.test(address));
  for (const host of own) {
    const free = await Promise.all([listen(ports.ctl, host), listen(ports.relay, host)]).catch(
      () => null,
    );
    if (free) return host;
  }
  throw new Error(
    `Another ad hoc server has every loopback address (${own.join(", ")}). Wait for it, or add ` +
      "another: sudo ifconfig lo0 alias 127.7.7.7 up",
  );
}

/** The command line's patience with a busy machine: a look every few seconds, for half an hour. */
const LOOK_EVERY_MS = 3000;
const LOOK_UNTIL_MS = 30 * 60_000;

/**
 * `freeHost` for the command line: it looks every few seconds, says so once,
 * and after half an hour gives up with freeHost's message. Tests pass their
 * own ports and times.
 */
export async function waitForHost(
  ports: AdhocPorts = ADHOC_PORTS,
  everyMs = LOOK_EVERY_MS,
  untilMs = LOOK_UNTIL_MS,
): Promise<string> {
  const end = Date.now() + untilMs;
  for (let told = false; ; await sleep(everyMs)) {
    try {
      return await freeHost(ports);
    } catch (error) {
      if (Date.now() >= end) throw error;
      if (!told) {
        console.log(`${(error as Error).message} Looking again every few seconds.`);
        told = true;
      }
    }
  }
}

/** Writes the settings every instance gets on top of headless's own. */
export function writeSettings(file: string, host = HOST): void {
  writeFileSync(
    file,
    [
      "[Network]",
      "EnableWlan = True",
      "EnableAdhocServer = False",
      `proAdhocServer = ${host}`,
      "AdhocServerRelayMode = 1",
      // Not to be fetched: the sandbox would refuse, and the game would wait on it.
      "AdhocServerListUrl = none",
      "InfrastructureAutoDNS = False",
      "",
    ].join("\n"),
  );
}

/** Throws unless `settings` and the memory stick can only lead to this machine. */
export function assertLocal(settings: string, memstick: string): void {
  const servers = [...readFileSync(settings, "utf8").matchAll(/^\s*proAdhocServer\s*=(.*)$/gim)];
  if (servers.length !== 1 || !LOOPBACK.test(servers[0]![1]!.trim())) {
    throw new Error(`Refusing to launch: ${settings} doesn't name this machine alone.`);
  }
  // A game's own settings file would override the appended one.
  const system = path.join(memstick, "PSP/SYSTEM");
  for (const file of existsSync(system) ? readdirSync(system) : []) {
    if (file.endsWith(".ini")) {
      throw new Error(`Refusing to launch: ${path.join(system, file)} could name another server.`);
    }
  }
}

/** The process whose command line has `text` in it, if it runs. */
export function pidOf(text: string): number | null {
  try {
    return Number(execFileSync("pgrep", ["-f", "--", text], { encoding: "utf8" }).split("\n")[0]);
  } catch {
    return null;
  }
}

/** Throws if `pid` has a socket to anywhere but this machine. */
export function assertOnlyLoopback(pid: number): void {
  let out: string;
  try {
    out = execFileSync("lsof", ["-nP", "-a", "-i", "-p", String(pid)], { encoding: "utf8" });
  } catch {
    return; // lsof fails when there's no socket at all
  }
  for (const [, remote] of out.matchAll(/->(\S+)/g)) {
    if (!/^(127\.\d+\.\d+\.\d+|\[::1\]):/.test(remote!)) {
      throw new Error(`Process ${pid} is talking to ${remote}, not to this machine.`);
    }
  }
}

export interface ServerStats {
  groups: { name: string; members: number }[];
  clients: Record<string, { name: string; group?: string }>;
}

/** apps/adhoc-server on a loopback address, which can be killed and started again. */
export class AdhocServer {
  private child: ChildProcess | null = null;
  /** Placeholders holding both ports while the server is down for a restart. */
  private holders: Server[] = [];
  private statsPort = 0;
  private readonly kill = () => void this.child?.kill("SIGKILL");

  constructor(
    private readonly logFile: string,
    private readonly host = HOST,
    private readonly ports: AdhocPorts = ADHOC_PORTS,
    /** More of its settings: what links it to others. */
    readonly env: Record<string, string> = {},
  ) {}

  get up(): boolean {
    return this.child !== null;
  }

  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  async start(): Promise<void> {
    // The placeholders go first: the server takes the ports they were holding.
    await this.release();
    await listen(this.ports.ctl, this.host);
    await listen(this.ports.relay, this.host);
    this.statsPort = await listen(0, this.host);
    const log = openSync(this.logFile, "a");
    // A clean environment: no alert webhook or state folder of the user's, and
    // no releases list, which the server would fetch from the Whetstone site.
    const [command, ...args] = [...LOCAL_ONLY, process.execPath, "--import", "tsx"];
    const child = spawn(command!, [...args, "src/server.ts"], {
      cwd: SERVER_DIR,
      stdio: ["ignore", log, log],
      env: {
        PATH: process.env.PATH,
        HOST: this.host,
        STATS_HOST: this.host,
        CTL_PORT: String(this.ports.ctl),
        PO_PORT: String(this.ports.relay),
        STATS_PORT: String(this.statsPort),
        STATUS_PORT: "0",
        RELEASES_URL: "",
        WELCOME: "",
        LINK_DB: ":memory:",
        ...this.env,
      },
    });
    closeSync(log);
    this.child = child;
    process.once("exit", this.kill);
    for (let tries = 0; tries < 200 && child.exitCode === null; tries++) {
      if (await this.stats().catch(() => null)) return;
      await sleep(50);
    }
    await this.stop();
    throw new Error(`The ad hoc server didn't start; see ${this.logFile}.`);
  }

  /** Whether it has died by itself: a finding. */
  get died(): boolean {
    return !!this.child && (this.child.exitCode !== null || this.child.signalCode !== null);
  }

  async stats(): Promise<ServerStats> {
    const response = await fetch(`http://${this.host}:${this.statsPort}/stats`, {
      signal: AbortSignal.timeout(2000),
    });
    return (await response.json()) as ServerStats;
  }

  /**
   * Holds both ports while the server is down for a planned restart, so no
   * other session's server can take the address this hunt is on. `start` and
   * `stop` let go of them.
   */
  async reserve(): Promise<void> {
    await this.release();
    const holders: Server[] = [];
    try {
      for (const port of [this.ports.ctl, this.ports.relay])
        holders.push(await hold(port, this.host));
    } catch (error) {
      // All or nothing: whatever was held before the failure is let go of.
      for (const holder of holders) holder.close();
      throw new Error(`Can't hold the ports for a restart: ${(error as Error).message}`);
    }
    this.holders = holders;
  }

  /** Closes the placeholders, so nothing this class holds is left listening. */
  private async release(): Promise<void> {
    const holders = this.holders;
    this.holders = [];
    // Every connection was reset at once, so no close is left waiting on one.
    await Promise.all(
      holders.map((holder) => new Promise<void>((done) => holder.close(() => done()))),
    );
  }

  /** Kills it, as a crash or a power cut would, and lets go of any ports held for it. */
  async stop(): Promise<void> {
    await this.release();
    const child = this.child;
    if (!child) return;
    this.child = null;
    process.removeListener("exit", this.kill);
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((r) => child.once("exit", r));
      child.kill("SIGKILL");
      await exited;
    }
  }
}
