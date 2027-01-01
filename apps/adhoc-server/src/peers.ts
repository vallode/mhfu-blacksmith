/**
 * The other servers: the ad hoc server can run as several, each near its own players, that share
 * one world (README, Linked servers). Every two of them keep one connection (peer-session.ts
 * says what survives it), over which each tells the other of its players and passes on what
 * they send (peer-wire.ts; hub.ts does the rest).
 *
 * Server 0 is the home: the links to Discord, the marks, pact votes, Soullink and event quests are
 * its alone, and the others pass on what's for them. Of two servers the one with the higher
 * number connects, so each is told only where those below it are (PEERS).
 *
 * The connection is TLS with a key both have (PEER_SECRET, each direction and pair its own):
 * it carries players' addresses, and whoever could write to it could be anyone. No certificates.
 */

import { hkdfSync } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import {
  encodeFigures,
  type HunterAsk,
  PeerSession,
  type SessionState,
  type Transport,
} from "./peer-session.js";

/** The home server's number. */
export const HOME = 0;
/** The highest a server's number can be: it's part of the addresses it makes up (hub/sessions.ts, hostPart). */
export const SERVER_MAX = 126;
export const DEFAULT_PEER_PORT = 27315;

/** Where a server below this one is. */
export interface PeerAddress {
  id: number;
  host: string;
  port: number;
}

export interface PeersOptions {
  /** This server's number. */
  self: number;
  secret: string;
  /** The servers with lower numbers, which this one connects to. */
  below: PeerAddress[];
  /** Where those above connect to. */
  host: string;
  port: number;
  /** The hub's side: a server came, went, or sent a frame. */
  up(id: number): void;
  down(id: number, reason: string): void;
  frame(id: number, bytes: Uint8Array): void;
  /** What a server says of itself (servers.ts). */
  figures?(id: number, data: unknown): void;
  /** What this server knows of a player, for another's dashboard (hunter-file.ts). */
  hunter?(mac: string): Promise<unknown>;
  /** A throw while the hub handled a frame. */
  failed(error: unknown, where: string): void;
  log?: (line: string, level?: "warn" | "error") => void;
}

/** A server and the link to it, for /stats and the dashboard. */
export interface PeerStats {
  id: number;
  /** The hub has its players. */
  linked: boolean;
  connected: boolean;
  rttMs?: number;
  /** How long there has been no connection. */
  downMs?: number;
  /** It's connected, and of a release that says nothing of itself. */
  older?: boolean;
}

/** The sessions, by server: for the next process (handover.ts). */
export type PeersState = [id: number, state: SessionState][];

/** ECDHE for forward secrecy; TLS 1.3 has no plain way to use a key of our own in Node. */
const TLS = {
  ciphers: "ECDHE-PSK-CHACHA20-POLY1305",
  minVersion: "TLSv1.2",
  maxVersion: "TLSv1.2",
} as const;
const HANDSHAKE_MS = 5000;
const TICK_MS = 200;
/** The first tries come quickly (the other server restarting), then further apart. */
const RETRY_MS = 100;
const RETRY_MAX_MS = 5000;
const LASTED_MS = 2000;
/** Throws on what isn't an ask. */
function readAsk({ n, mac }: HunterAsk): HunterAsk {
  if (typeof n !== "number" || typeof mac !== "string") throw new Error("not an ask");
  return { n, mac };
}

/** How long another server has to say what it knows of a player. */
const ASK_MS = 4000;

function keyFor(secret: string, from: number, to: number): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "", `mhfu adhoc peers ${from}>${to}`, 32));
}

/** PEERS: `0=adhoc.example.com,1=sg.example.com:27315`. Throws at one it can't read, or not below `self`. */
export function parsePeers(text: string | undefined, self: number): PeerAddress[] {
  const out: PeerAddress[] = [];
  for (const part of (text ?? "").split(",").map((p) => p.trim())) {
    if (!part) continue;
    const m = /^(\d+)=(\[[^\]]+\]|[^:[\]]+)(?::(\d+))?$/.exec(part);
    const id = Number(m?.[1]);
    const port = Number(m?.[3] ?? DEFAULT_PEER_PORT);
    if (!m || port < 1 || port > 65535) throw new Error(`PEERS: can't read "${part}"`);
    if (id >= self) throw new Error(`PEERS: server ${id} isn't below this one, ${self}`);
    if (out.some((p) => p.id === id)) throw new Error(`PEERS: server ${id} is there twice`);
    out.push({ id, host: m[2]!.replace(/^\[|\]$/g, ""), port });
  }
  return out;
}

/** SERVER_ID; throws at one that can't be. */
export function parseServerId(text: string | undefined): number {
  const id = Number(text || HOME);
  if (!Number.isInteger(id) || id < 0 || id > SERVER_MAX)
    throw new Error(`SERVER_ID: "${text}" isn't a number from 0 to ${SERVER_MAX}`);
  return id;
}

export class Peers {
  private readonly sessions = new Map<number, PeerSession>();
  private readonly server: tls.Server;
  private readonly sockets = new Set<net.Socket>();
  /** Who each connection says it's from, which its key then has to bear out. */
  private readonly identities = new WeakMap<tls.TLSSocket, number>();
  private readonly retries = new Map<number, ReturnType<typeof setTimeout>>();
  private listenRetry?: ReturnType<typeof setTimeout>;
  private ticker?: ReturnType<typeof setInterval>;
  private stopped = false;
  /** Who waits for what was asked of other servers, by its number. */
  private readonly asked = new Map<number, { id: number; done: (part: unknown) => void }>();
  /** From anywhere: a link outlives a handover, and an answer to the old process is no answer to this one. */
  private asks = Math.floor(Math.random() * 2 ** 32);

  constructor(private readonly options: PeersOptions) {
    this.server = tls.createServer(
      {
        ...TLS,
        handshakeTimeout: HANDSHAKE_MS,
        pskCallback: (socket, identity) => {
          const from = Number(identity);
          if (!Number.isInteger(from) || from <= options.self || from > SERVER_MAX) return null;
          this.identities.set(socket, from);
          return keyFor(options.secret, from, options.self);
        },
      },
      (socket) => this.accepted(socket),
    );
    // Anyone may knock: a wrong key, or no TLS at all.
    this.server.on("tlsClientError", () => {});
    this.server.maxConnections = 64;
  }

  /** The port it listens on; undefined while it doesn't. */
  get port(): number | undefined {
    return (this.server.address() as net.AddressInfo | null)?.port;
  }

  /**
   * Connects and listens, once the hub can take what comes. Resolves when it listens, or, with the
   * port still another process's (the release it takes over from), at once, and tries again.
   */
  start(): Promise<void> {
    for (const { id } of this.options.below) this.session(id);
    this.ticker = setInterval(() => this.tick(), TICK_MS);
    this.ticker.unref();
    for (const peer of this.options.below) this.dial(peer, 0);
    return new Promise((resolve) => {
      this.server.on("error", (error: NodeJS.ErrnoException) => {
        if (this.stopped) return;
        if (error.code !== "EADDRINUSE") this.say(`peers: ${error.message}`, "error");
        this.listenRetry = setTimeout(() => this.listen(), RETRY_MS);
        resolve();
      });
      this.server.on("listening", resolve);
      this.listen();
    });
  }

  /** A frame to a server; dropped if there's no session with it. */
  send(id: number, frame: Uint8Array): void {
    this.sessions.get(id)?.send(frame);
  }

  /** The round trip to a server (ms); undefined while not known. */
  rtt(id: number): number | undefined {
    return this.sessions.get(id)?.rtt;
  }

  /** Whether a server can be asked to measure a player (peer-wire.ts, `measure`) now. */
  measures(id: number): boolean {
    return this.sessions.get(id)?.takes("measure") ?? false;
  }

  /** What a server knows of a player (hunter-file.ts); undefined if it can't say, or doesn't in time. */
  askHunter(id: number, mac: string): Promise<unknown> {
    const n = ++this.asks;
    return new Promise((resolve) => {
      const done = (part: unknown) => {
        clearTimeout(timer);
        this.asked.delete(n);
        resolve(part);
      };
      const timer = setTimeout(() => done(undefined), ASK_MS);
      timer.unref();
      this.asked.set(n, { id, done });
      if (!this.sessions.get(id)?.ask({ n, mac })) done(undefined);
    });
  }

  /** Another server's ask, answered once the records are read: with nothing, if they can't be. */
  private async answerHunter(id: number, { n, mac }: HunterAsk): Promise<void> {
    let part: unknown;
    try {
      part = await this.options.hunter?.(mac);
    } catch (error) {
      this.options.failed(error, `peer ${id} hunter`);
    }
    this.sessions.get(id)?.answer({ n, part });
  }

  /** Tells every server that takes them this one's figures; `make` is asked only if one does. */
  sendFigures(make: () => unknown): void {
    const to = [...this.sessions.values()].filter((s) => s.readsFigures);
    if (!to.length) return;
    const frame = encodeFigures(make());
    for (const session of to) session.sendFigures(frame);
  }

  /** There's such a server, though it hasn't connected: until it does, its link is down. */
  expect(id: number): void {
    this.session(id);
  }

  /** The servers there's a session with, or a try for one, for /stats. */
  stats(): PeerStats[] {
    return [...this.sessions].map(([id, s]) => ({
      id,
      linked: s.isLive,
      connected: s.connected,
      rttMs: s.rtt === undefined ? undefined : Math.round(s.rtt),
      downMs: s.downMs,
      older: s.readsFigures === false || undefined,
    }));
  }

  /** Stops, and gives every session for the next process. The hub's state has to be of the same moment. */
  handOver(): PeersState {
    const state: PeersState = [...this.sessions].map(([id, s]) => [id, s.handOver()]);
    this.stop();
    return state;
  }

  /** Before `start`, and with the hub about to be given its own. */
  takeOver(state: PeersState): void {
    for (const [id, session] of state) this.session(id).takeOver(session);
  }

  /** Closes everything. The other servers keep this one's players for a while, should it be back. */
  stop(): void {
    this.stopped = true;
    clearInterval(this.ticker);
    clearTimeout(this.listenRetry);
    for (const timer of this.retries.values()) clearTimeout(timer);
    this.server.close();
    for (const socket of this.sockets) socket.destroy();
  }

  private say(line: string, level?: "warn" | "error"): void {
    this.options.log?.(line, level);
  }

  private listen(): void {
    if (!this.stopped) this.server.listen(this.options.port, this.options.host);
  }

  private session(id: number): PeerSession {
    let session = this.sessions.get(id);
    if (session) return session;
    const { self, up, down, frame, figures, failed, log } = this.options;
    const guard = (what: string, fn: () => void) => {
      try {
        fn();
      } catch (error) {
        failed(error, `peer ${id} ${what}`);
      }
    };
    session = new PeerSession({
      self,
      peer: id,
      log,
      up: () => {
        this.say(`peer ${id}: linked`);
        guard("linking", () => up(id));
      },
      down: (reason) => {
        this.say(`peer ${id}: unlinked, ${reason}`, "warn");
        guard("unlinking", () => down(id, reason));
      },
      frame: (bytes) => guard("frame", () => frame(id, bytes)),
      figures: (data) => guard("figures", () => figures?.(id, data)),
      asked: (ask) => guard("hunter", () => void this.answerHunter(id, readAsk(ask))),
      answered: (answer) =>
        guard("hunter", () => {
          const ask = this.asked.get(answer.n);
          if (ask?.id === id) ask.done(answer.part);
        }),
    });
    this.sessions.set(id, session);
    return session;
  }

  private tick(): void {
    for (const session of this.sessions.values()) session.tick();
  }

  private dial(peer: PeerAddress, tries: number): void {
    if (this.stopped) return;
    const identity = String(this.options.self);
    const psk = keyFor(this.options.secret, this.options.self, peer.id);
    const socket = tls.connect({
      ...TLS,
      host: peer.host,
      port: peer.port,
      pskCallback: () => ({ psk, identity }),
      // There's no certificate: having the key is what says it's the server.
      checkServerIdentity: () => undefined,
    });
    this.sockets.add(socket);
    let linkedAt: number | undefined;
    let why = "closed";
    const slow = setTimeout(() => socket.destroy(new Error("no answer")), HANDSHAKE_MS);
    socket.on("secureConnect", () => {
      clearTimeout(slow);
      linkedAt = Date.now();
      this.carry(peer.id, socket);
    });
    socket.on("error", (error) => (why = error.message));
    socket.on("close", () => {
      clearTimeout(slow);
      this.sockets.delete(socket);
      if (this.stopped) return;
      // One that ended at once is no better than none: the two may not get on.
      const lasted = linkedAt !== undefined && Date.now() - linkedAt > LASTED_MS;
      const next = lasted ? 0 : tries + 1;
      // Said once a failing run, some tries in: a server restarting is back by then.
      if (next === 5) this.say(`peer ${peer.id}: can't connect to ${peer.host}: ${why}`, "warn");
      const wait = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** next);
      this.retries.set(
        peer.id,
        setTimeout(() => this.dial(peer, next), wait),
      );
    });
  }

  private accepted(socket: tls.TLSSocket): void {
    // Its handshake was still going as `stop` closed the rest. The sessions may be the next
    // process's by now, so it has to dial again and reach that one.
    if (this.stopped) return void socket.destroy();
    this.sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => this.sockets.delete(socket));
    // The key it was let in with is for this number only.
    const from = this.identities.get(socket);
    if (from === undefined) return void socket.destroy();
    this.carry(from, socket);
  }

  private carry(id: number, socket: tls.TLSSocket): void {
    socket.setNoDelay(true);
    let corked = false;
    const session = this.session(id);
    const transport: Transport = {
      // What's sent in one go leaves in one write.
      send(data) {
        if (!corked) {
          corked = true;
          socket.cork();
          process.nextTick(() => {
            corked = false;
            socket.uncork();
          });
        }
        socket.write(data);
      },
      buffered: () => socket.writableLength,
      close: () => socket.destroy(),
    };
    socket.on("data", (data: Buffer) => session.received(transport, data));
    socket.on("close", () => session.detach(transport));
    session.attach(transport);
  }
}
