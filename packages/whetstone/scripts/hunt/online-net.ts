/**
 * The network side of an online hunt: the local ad hoc server, the emulators'
 * settings for it, and the guard that nothing talks to any other machine.
 * adhoc.vallode.com has real players on it, so there is no host option here:
 * 127.0.0.1 is written into each instance's settings and checked before each
 * launch; the server and every emulator run in a macOS sandbox that allows no
 * connection off this machine; and their open sockets are checked as they run.
 * The sandbox is needed: left alone, PPSSPP fetches lists from
 * metadata.ppsspp.org and reports its debugger to report.ppsspp.org.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { LOCAL_ONLY } from "./psp.js";

const HOST = "127.0.0.1";
/** PPSSPP has these two built in, so the server can't have other ports. */
const CTL_PORT = 27312;
const RELAY_PORT = 27313;
const SERVER_DIR = path.resolve(import.meta.dirname, "../../../../apps/adhoc-server");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Listens and closes: the port given, or a free one for 0. */
function listen(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", () => reject(new Error(`Port ${port} on ${HOST} is taken.`)));
    server.listen(port, HOST, () => {
      const bound = (server.address() as { port: number }).port;
      server.close(() => resolve(bound));
    });
  });
}

/** Writes the settings every instance gets on top of headless's own. */
export function writeSettings(file: string): void {
  writeFileSync(
    file,
    [
      "[Network]",
      "EnableWlan = True",
      "EnableAdhocServer = False",
      `proAdhocServer = ${HOST}`,
      "AdhocServerRelayMode = 1",
      // Not to be fetched: the sandbox would refuse, and the game would wait on it.
      "AdhocServerListUrl = none",
      "InfrastructureAutoDNS = False",
      "",
    ].join("\n"),
  );
}

/** Throws unless `settings` and the memory stick can only lead to 127.0.0.1. */
export function assertLocal(settings: string, memstick: string): void {
  const servers = [...readFileSync(settings, "utf8").matchAll(/^\s*proAdhocServer\s*=(.*)$/gim)];
  if (servers.length !== 1 || servers[0]![1]!.trim() !== HOST) {
    throw new Error(`Refusing to launch: ${settings} doesn't name ${HOST} alone.`);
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
    if (!/^(127\.0\.0\.\d+|\[::1\]):/.test(remote!)) {
      throw new Error(`Process ${pid} is talking to ${remote}, not to this machine.`);
    }
  }
}

export interface ServerStats {
  groups: { name: string; members: number }[];
  clients: Record<string, { name: string; group?: string }>;
}

/** apps/adhoc-server on 127.0.0.1, which can be killed and started again. */
export class AdhocServer {
  private child: ChildProcess | null = null;
  private statsPort = 0;
  private readonly kill = () => void this.child?.kill("SIGKILL");

  constructor(private readonly logFile: string) {}

  get up(): boolean {
    return this.child !== null;
  }

  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  async start(): Promise<void> {
    await listen(CTL_PORT);
    await listen(RELAY_PORT);
    this.statsPort = await listen(0);
    const log = openSync(this.logFile, "a");
    // A clean environment: no alert webhook or state folder of the user's, and
    // no releases list, which the server would fetch from the Whetstone site.
    const [command, ...args] = [...LOCAL_ONLY, process.execPath, "--import", "tsx"];
    const child = spawn(command!, [...args, "src/server.ts"], {
      cwd: SERVER_DIR,
      stdio: ["ignore", log, log],
      env: {
        PATH: process.env.PATH,
        HOST,
        STATS_HOST: HOST,
        CTL_PORT: String(CTL_PORT),
        PO_PORT: String(RELAY_PORT),
        STATS_PORT: String(this.statsPort),
        STATUS_PORT: "0",
        RELEASES_URL: "",
        WELCOME: "",
        LINK_DB: ":memory:",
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
    const response = await fetch(`http://${HOST}:${this.statsPort}/stats`, {
      signal: AbortSignal.timeout(2000),
    });
    return (await response.json()) as ServerStats;
  }

  /** Kills it, as a crash or a power cut would. */
  async stop(): Promise<void> {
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
