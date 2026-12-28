/**
 * Several hubs linked in memory (peers.ts without the network), and one player's PPSSPP on any of
 * them: for the tests that hold linked servers to what one server does.
 */
import { Hub, type HubOptions, type Link } from "../src/hub.js";

/** A clock with its timers, the same for every hub in a world. */
export class Clock {
  now = 1_000_000;
  private timers = new Map<number, { at: number; fn: () => void }>();
  private id = 0;
  setTimer = (fn: () => void, ms: number) => {
    this.timers.set(++this.id, { at: this.now + Math.max(0, ms), fn });
    return this.id;
  };
  clearTimer = (id: unknown) => void this.timers.delete(id as number);
  /** Lets time pass, a timer at a time in the order they're due. */
  pass(ms: number, after: () => void = () => {}) {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.timers].filter(([, t]) => t.at <= end);
      if (!due.length) break;
      const [id, timer] = due.reduce((a, b) => (b[1].at < a[1].at ? b : a));
      this.timers.delete(id);
      this.now = Math.max(this.now, timer.at);
      timer.fn();
      after();
    }
    this.now = end;
  }
}

export class Sink implements Link {
  got: Uint8Array[] = [];
  closedWith?: string;
  constructor(
    readonly server: number,
    readonly ip?: string,
  ) {}
  send(data: Uint8Array) {
    this.got.push(Uint8Array.from(data));
  }
  close(reason: string) {
    this.closedWith = reason;
  }
  take(): Uint8Array {
    const all = new Uint8Array(Buffer.concat(this.got));
    this.got = [];
    return all;
  }
}

interface Way {
  up: boolean;
  frames: { from: number; bytes: Uint8Array }[];
}

/**
 * `servers` hubs, every two linked; with one, a server on its own. What they say to each other
 * waits until `settle`, which `held` puts off, so it can cross with what comes meanwhile.
 */
export class World {
  readonly hubs: Hub[] = [];
  readonly errors: string[] = [];
  held = false;
  /** Whether the servers are of a release that measures a player for another. */
  measures = true;
  private readonly ways = new Map<string, Way>();
  private readonly make: (server: number) => Hub;

  constructor(
    readonly servers: number,
    readonly clock: Clock,
    options: (server: number) => Partial<HubOptions> = () => ({}),
  ) {
    const { setTimer, clearTimer } = clock;
    this.make = (self) =>
      new Hub({
        ...{ flushMs: 0, now: () => clock.now, setTimer, clearTimer },
        log: (line, level) => void (level === "error" && this.errors.push(line)),
        ...options(self),
        peers:
          servers < 2
            ? undefined
            : {
                self,
                rtt: () => undefined,
                measures: () => this.measures,
                send: (to, bytes) => {
                  const way = this.way(self, to);
                  if (way.up) way.frames.push({ from: self, bytes: Uint8Array.from(bytes) });
                },
              },
      });
    for (let k = 0; k < servers; k++) this.hubs.push(this.make(k));
    for (let a = 0; a < servers; a++) for (let b = a + 1; b < servers; b++) this.join(a, b);
  }

  private way(a: number, b: number): Way {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    let way = this.ways.get(key);
    if (!way) this.ways.set(key, (way = { up: false, frames: [] }));
    return way;
  }

  /** Two servers' session starts. */
  join(a: number, b: number) {
    this.way(a, b).up = true;
    this.hubs[a]!.peerUp(b);
    this.hubs[b]!.peerUp(a);
    this.settle();
  }

  /** ... and ends, with what was on its way. */
  part(a: number, b: number) {
    const way = this.way(a, b);
    way.up = false;
    way.frames = [];
    this.hubs[a]!.peerDown(b);
    this.hubs[b]!.peerDown(a);
    this.settle();
  }

  /** Brings over one frame of a way picked by `pick` (of those with any); whether there was one. */
  carry(pick: (n: number) => number = () => 0): boolean {
    const busy = [...this.ways].filter(([, way]) => way.frames.length);
    if (!busy.length) return false;
    const [key, way] = busy[pick(busy.length)]!;
    // Each direction in order, the two in any.
    const ends = key.split("-").map(Number);
    const froms = ends.filter((end) => way.frames.some((f) => f.from === end));
    const from = froms[pick(froms.length)]!;
    const at = way.frames.findIndex((f) => f.from === from);
    const [frame] = way.frames.splice(at, 1);
    this.hubs[ends.find((end) => end !== from)!]!.peerFrame(from, frame!.bytes);
    return true;
  }

  /** Hands a server over to its next release, as handover.ts does. */
  restart(server: number) {
    const { state, links } = this.hubs[server]!.handOver();
    const next = this.make(server);
    this.hubs[server] = next;
    next.takeOver(structuredClone(state), links);
    this.settle();
  }

  settle() {
    if (!this.held) while (this.carry()) void 0;
  }

  open(kind: "ctl" | "po", server: number, ip?: string): Sink {
    const link = new Sink(server % this.servers, ip);
    this.hubs[link.server]!.open(kind, link);
    this.settle();
    return link;
  }

  data(link: Sink, bytes: Uint8Array) {
    this.hubs[link.server]!.data(link, bytes);
    this.settle();
  }

  closed(link: Sink) {
    this.hubs[link.server]!.closed(link);
    this.settle();
  }

  pass(ms: number) {
    this.clock.pass(ms, () => this.settle());
    for (const hub of this.hubs) {
      hub.sweep();
      this.settle();
    }
  }
}
