/**
 * Restarting without dropping anyone: the running server starts the next one
 * (a new release, or the same with new settings), and hands it every open
 * socket and all it knows, then ends. The players' TCP connections stay open
 * throughout, so PPSSPP and the game see only a short pause, not a lost
 * session.
 *
 * Asking for it: `node server.mjs reload` (the systemd unit's ExecReload, so
 * `systemctl reload adhoc-server`) sends its environment, read afresh from
 * /etc/adhoc-server.env, to the running server's control socket
 * ($RUNTIME_DIRECTORY/control.sock), and waits for how it went. Then, between
 * the old process and the one it forks from its own path (the `current`
 * release), over Node's IPC channel, which can carry sockets:
 *
 *   new  ready     it's loaded, with its files open, and which states it reads
 *   old  part      what only its timers feed (the dashboard's samples and the like),
 *                  one message each
 *   old  listener  each listening socket. The new one accepts on it at once, but
 *                  keeps who comes waiting until it has the rest
 *   new  listening it has that one, so the old one can close its own. Closed while
 *                  the other is on its way, macOS takes the socket for garbage
 *                  and ends every connection accepted on it from then on
 *        Nobody new reaches the old one now. It stops reading: the players' pause.
 *   old  part      the rest of them
 *   old  state     ServerState
 *   old  conn      a connection's socket, one each, in the state's order
 *        The new one goes on from there (`restore`): the pause ends.
 *   new  running   it has written its PID file: the old one ends
 *
 * Until it's ready the old server runs as ever, so a release that doesn't start
 * changes nothing. After that there's no way back: if the new one fails, the
 * old one exits and systemd starts the release afresh, dropping everyone, as
 * a plain restart does. It does that too when the new one can't read its
 * state (STATE_VERSION). A plain restart, or a crash, still keeps what
 * state-file.ts saves of the parts' states.
 *
 * systemd follows the service to the new process by its PID file.
 */

import { type ChildProcess, type Serializable, fork } from "node:child_process";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import type { HubState } from "./hub.js";
import type { DaysState } from "./days.js";
import type { LatencyState } from "./latency.js";
import type { LinkerState } from "./link.js";
import type { LogState } from "./logbook.js";
import type { MonitorState } from "./monitor.js";
import type { PactsState } from "./pacts.js";
import type { AlertsState } from "./alerts.js";
import type { PeersState } from "./peers.js";
import type { RecordsState } from "./records.js";
import type { ReleasesState } from "./releases.js";
import type { ServersState } from "./servers.js";
import type { QuestLogState } from "./quest-log.js";
import type { SoulsState } from "./souls.js";
import type { TrackerState } from "./stats.js";

/**
 * The version of ServerState and PartStates. The process that reads it is of another release
 * than the one that wrote it, so what's read has to allow for what an older
 * one didn't write: a new field is optional, or has a default (a Conn's is its
 * class's). Raise this for a change that can't: the deploy that brings it
 * restarts plainly. test/handover.test.ts holds a state of this version to it.
 * Both have links.db open at once too, so a change to its tables has to suit
 * the older release as well.
 */
export const STATE_VERSION = 1;
/** The versions this release can go on from. */
export const READS = [STATE_VERSION];

/** Whether this release can go on from a state of this version: a handed one, or state-file.ts's. */
export function canRead(version: unknown): boolean {
  return READS.includes(version as number);
}

/** What the parts of the server that keep something tell the next one's, each by its handOver. */
export interface PartStates {
  pacts: PactsState;
  souls: SoulsState;
  quests: QuestLogState;
  linker: LinkerState;
  tracker: TrackerState;
  monitor: MonitorState;
  releases: ReleasesState;
  log: LogState;
  days: DaysState;
  latency: LatencyState;
  records: RecordsState;
  peers: PeersState;
  servers: ServersState;
  alerts: AlertsState;
}
export type PartName = keyof PartStates;
/**
 * Those parts, undefined where a server does without one. One added to PartStates has to be
 * named wherever this type is, and goes along by itself.
 */
export type Parts = {
  [K in PartName]: { handOver(): PartStates[K]; takeOver(state: PartStates[K]): void } | undefined;
};

/** The hub, whose connections come as sockets beside it, and what the log says of the old process. */
export interface ServerState {
  hub: HubState;
  release?: string;
  /** When it stopped reading (ms). */
  at: number;
}

export type ListenerName = "ctl" | "po" | "stats" | "status";

type FromOld =
  | { type: "part"; name: PartName; state: PartStates[PartName] }
  | { type: "listener"; name: ListenerName }
  | { type: "state"; state: ServerState }
  | { type: "conn" };
type FromNew = { type: "ready"; reads: number[] } | { type: "listening" } | { type: "running" };

/** Set in the environment of a server started to take over. */
const HEIR = "ADHOC_HEIR";
/** How long a new server has for each thing it's waited for: to come up, then to take over. */
const WAIT_MS = 20_000;

/** What isn't passed on from the asking process's environment: it's about that process. */
const NOT_PASSED = ["MAINPID", "JOURNAL_STREAM", "NOTIFY_SOCKET", "SYSTEMD_EXEC_PID"];

// The old process's side.

/** The next server, started and waiting to be handed everything. */
export class Successor {
  /** Why it ended, once it has. */
  private ended?: string;
  /** What `until` waits for, looked at again whenever something happens. */
  private check = () => {};
  private reads?: number[];
  private listening = 0;
  private running = false;

  private constructor(private readonly child: ChildProcess) {
    child.on("message", (message: FromNew) => {
      if (message.type === "ready") this.reads = message.reads;
      if (message.type === "listening") this.listening++;
      if (message.type === "running") this.running = true;
      this.check();
    });
    const end = (why: string) => {
      this.ended ??= why;
      this.check();
    };
    child.on("error", (error) => end(error.message));
    child.on("exit", (code, signal) => end(`it exited with ${signal ?? code}`));
  }

  /** Starts `path` with `env` and waits for it to be ready; throws, with it stopped, if it isn't in time. */
  static async start(path: string, env: NodeJS.ProcessEnv): Promise<Successor> {
    const passed: NodeJS.ProcessEnv = { ...env, [HEIR]: "1" };
    for (const name of NOT_PASSED) delete passed[name];
    const child = fork(path, [], { env: passed, serialization: "advanced" });
    const successor = new Successor(child);
    try {
      await successor.until(() => successor.reads !== undefined, "come up");
    } catch (error) {
      successor.stop();
      throw error;
    }
    return successor;
  }

  /** Whether it can go on from this release's state. */
  get compatible(): boolean {
    return this.reads?.includes(STATE_VERSION) ?? false;
  }

  stop(): void {
    this.child.kill("SIGKILL");
  }

  /** Sends a message, with a socket or listener if any. Resolves once it's on its way. */
  send(message: FromOld, handle?: net.Socket | net.Server): Promise<void> {
    // Node would count a socket against its server in both processes, until it closes in the next.
    if (handle instanceof net.Socket) Object.assign(handle, { server: null, _server: null });
    return new Promise((resolve, reject) => {
      this.child.send(message as Serializable, handle, {}, (error) =>
        error ? reject(error) : resolve(),
      );
    });
  }

  /** Waits for it to listen on this many listeners it was sent. */
  listensOn(listeners: number): Promise<void> {
    return this.until(() => this.listening >= listeners, "take the ports");
  }

  /** Waits for it to have taken over. */
  taken(): Promise<void> {
    return this.until(() => this.running, "take over");
  }

  /** Lets go of it, so this process can end. */
  release(): void {
    if (this.child.connected) this.child.disconnect();
    this.child.unref();
  }

  /** Waits for one thing at a time. */
  private until(done: () => boolean, what: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.check = () => {};
        if (error) reject(error);
        else resolve();
      };
      this.check = () => {
        if (done()) finish();
        else if (this.ended) finish(new Error(`it didn't ${what}: ${this.ended}`));
      };
      const timer = setTimeout(
        () => finish(new Error(`it didn't ${what} in ${WAIT_MS / 1000} s`)),
        WAIT_MS,
      );
      this.check();
    });
  }
}

/** A socket's own handle, whose reading net.Socket has no public way to stop at once. */
interface Handle {
  readStop(): number;
  reading: boolean;
}

/**
 * Stops reading a socket, so that what comes next waits in the kernel for the
 * process it's handed to. Returns what was read and not handled yet.
 * socket.pause() alone would go on reading into the socket's buffer.
 */
export function stopReading(socket: net.Socket): Uint8Array | undefined {
  socket.pause();
  const handle = (socket as unknown as { _handle: Handle | null })._handle;
  if (handle) {
    handle.reading = false;
    handle.readStop();
  }
  return (socket.read() as Buffer | null) ?? undefined;
}

// The new process's side.

/** What the new server does with what it's handed, once it's all here. */
export interface Heir {
  /** Goes on from the old one. A connection that was lost on the way is undefined. */
  restore(
    state: ServerState,
    parts: Partial<PartStates>,
    sockets: (net.Socket | undefined)[],
  ): void;
  /** Then each listening socket, with the connections accepted on it since it came. */
  listener(name: ListenerName, server: net.Server, accepted: net.Socket[]): void;
}

/**
 * For a socket nobody else listens to yet: a reset only closes it. Out here, as a listener
 * made in `takeOver` would keep all that came for as long as its socket.
 */
const ignore = () => {};

/** Whether this process was started to take over from its parent; asked once, at the start. */
export function isHeir(): boolean {
  const heir = process.env[HEIR] !== undefined && process.send !== undefined;
  delete process.env[HEIR];
  return heir;
}

/** Says this process is ready, and hands `heir` what comes. Resolves when that's all. */
export function takeOver(heir: Heir): Promise<void> {
  return new Promise((resolve, reject) => {
    const parts: Partial<PartStates> = {};
    const listeners: Parameters<Heir["listener"]>[] = [];
    const sockets: (net.Socket | undefined)[] = [];
    let state: ServerState | undefined;
    const take = (message: FromOld, handle?: net.Socket | net.Server) => {
      switch (message.type) {
        case "part":
          Object.assign(parts, { [message.name]: message.state });
          break;
        case "listener": {
          const accepted: net.Socket[] = [];
          const server = handle as net.Server;
          server.on("connection", (socket) => accepted.push(socket.on("error", ignore)));
          listeners.push([message.name, server, accepted]);
          process.send!({ type: "listening" } satisfies FromNew);
          break;
        }
        case "state":
          state = message.state;
          break;
        case "conn":
          sockets.push((handle as net.Socket | undefined)?.on("error", ignore));
          break;
      }
      if (!state || sockets.length < state.hub.conns.length) return;
      process.off("disconnect", lost);
      process.off("message", on);
      heir.restore(state, parts, sockets);
      for (const listener of listeners) heir.listener(...listener);
      resolve();
    };
    const lost = () => reject(new Error("the server it was taking over from went away"));
    const on = (message: FromOld, handle?: net.Socket | net.Server) => {
      try {
        take(message, handle);
      } catch (error) {
        reject(error as Error);
      }
    };
    process.on("message", on);
    process.once("disconnect", lost);
    process.send!({ type: "ready", reads: READS } satisfies FromNew);
  });
}

/** Says this process has taken over and is running, so the old one ends. */
export function sayRunning(): void {
  // The channel goes with the old process; until then it mustn't keep this one.
  process.send!({ type: "running" } satisfies FromNew, () => process.channel?.unref());
}

// What systemd and `reload` find the running server by, in $RUNTIME_DIRECTORY.

/** Names this process the service's main one (the unit's PIDFile). */
export function writePidFile(dir: string): void {
  const path = join(dir, "server.pid");
  writeFileSync(`${path}.new`, `${process.pid}\n`);
  renameSync(`${path}.new`, path);
}

const controlPath = (dir: string) => join(dir, "control.sock");

/** How a reload went. Not `ok` means one thing: the old server is still running, as ever. */
export interface ReloadReply {
  ok: boolean;
  message: string;
}

/**
 * Takes `reload`s on the control socket, which only this user can reach (the
 * directory is 0700). One JSON line each way; releases apart speak it to each
 * other, so it stays as it is: {env} in, a ReloadReply out.
 */
export function listenForReload(
  dir: string,
  reload: (env: NodeJS.ProcessEnv) => Promise<ReloadReply>,
): net.Server {
  const path = controlPath(dir);
  // A server that was killed leaves its socket behind.
  rmSync(path, { force: true });
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    readLine(socket)
      .then((line) => reload((JSON.parse(line) as { env: NodeJS.ProcessEnv }).env))
      .catch((error: Error) => ({ ok: false, message: error.message }))
      .then((reply) => socket.end(`${JSON.stringify(reply)}\n`))
      .catch(() => socket.destroy());
  });
  server.on("error", (error) => console.error(`control socket: ${error.message}`));
  server.listen(path);
  return server;
}

/** Asks the server running in `dir` to hand over to the current release, with this process's environment. */
export async function askReload(dir: string): Promise<ReloadReply> {
  const socket = net.connect(controlPath(dir));
  const reply = readLine(socket);
  socket.write(`${JSON.stringify({ env: process.env })}\n`);
  try {
    return JSON.parse(await reply) as ReloadReply;
  } finally {
    socket.destroy();
  }
}

/** A socket's first line; rejects if it closes before one. */
function readLine(socket: net.Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    socket.setEncoding("utf8");
    socket.on("data", (part: string) => {
      text += part;
      const end = text.indexOf("\n");
      if (end >= 0) resolve(text.slice(0, end));
    });
    socket.on("error", reject);
    socket.on("close", () => reject(new Error("the server closed the connection")));
  });
}
