/**
 * Bad weather between the games and the ad hoc server: a proxy on the ports
 * the games go to, with the server behind it on others, that can hold back
 * one hunter's connections while their game plays on, or make them slow or unsteady. To the server
 * and the game a stall is a network that goes quiet and comes back.
 *
 * With several servers behind it (linked: apps/adhoc-server's README), it stands in for the DNS
 * that sends each player to the closest: the hunters take turns at them. All of
 * a hunt's games go to the same ports, so a hunter is told by what their game sends.
 */
import { createServer, connect, type Server, Socket } from "node:net";
import type { AdhocPorts } from "../ports.js";

const HOST = "127.0.0.1";

interface Pair {
  game: Socket;
  server: Socket;
  kind: "ctl" | "relay";
  mac?: string;
  /** What the game sent as it was found to be a stalled hunter's, for the server on `clear`. */
  late?: Buffer;
}

export class Weather {
  private readonly servers: Server[] = [];
  private readonly pairs = new Set<Pair>();
  private readonly macs = new Map<string, string>();
  private readonly stalled = new Set<string>();
  /** Those whose connections break, and whether the login does too. */
  private readonly cut = new Map<string, "all" | "relay">();
  /** How long each hunter's packets take one way, in ms, and up to how much more now and then. */
  private readonly lags = new Map<string, { ms: number; wobble: number }>();
  /** Which of the servers each hunter is on. */
  private readonly places = new Map<string, number>();

  static async open(front: AdhocPorts, backs: AdhocPorts[]): Promise<Weather> {
    const weather = new Weather();
    try {
      await weather.listen(front.ctl, "ctl", (mac) => backs[weather.place(mac, backs.length)]!.ctl);
      await weather.listen(
        front.relay,
        "relay",
        (mac) => backs[weather.place(mac, backs.length)]!.relay,
      );
    } catch (error) {
      await weather.close();
      throw error;
    }
    return weather;
  }

  private place(mac: string, of: number): number {
    if (!this.places.has(mac)) this.places.set(mac, this.places.size % of);
    return this.places.get(mac)!;
  }

  private listen(
    port: number,
    kind: "ctl" | "relay",
    portOf: (mac: string) => number,
  ): Promise<void> {
    const server = createServer((game) => {
      const back = new Socket();
      this.carry(game, back, kind, (mac) => void back.connect(portOf(mac), HOST));
    });
    this.servers.push(server);
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, HOST, () => resolve());
    });
  }

  /** Between a game and its server, connected to once it's known who the game's hunter is. */
  private carry(
    game: Socket,
    server: Socket,
    kind: "ctl" | "relay",
    open: (mac: string) => void,
  ): void {
    const pair: Pair = { game, server, kind };
    this.pairs.add(pair);
    game.setNoDelay(true);
    server.setNoDelay(true);
    let head = Buffer.alloc(0);
    game.on("data", (data) => {
      if (!pair.mac) {
        // Who it is: a login's MAC and nickname, a relay socket's own MAC.
        head = Buffer.concat([head, data]);
        const at = kind === "ctl" ? 1 : 4;
        if (head.length < (kind === "ctl" ? 7 + 128 : at + 6)) return;
        pair.mac = head.toString("hex", at, at + 6);
        if (kind === "ctl") {
          const name = head.subarray(7, 7 + 128);
          this.macs.set(name.toString("utf8", 0, name.indexOf(0)), pair.mac);
        }
        if (this.breaks(pair)) return this.reset(pair);
        open(pair.mac);
        if (this.stalled.has(pair.mac)) {
          this.hold(pair);
          pair.late = head;
        } else server.write(head);
        return;
      }
      up(data);
    });
    const up = this.slowly(pair, server);
    const down = this.slowly(pair, game);
    server.on("data", (data) => down(data));
    for (const [one, other] of [
      [game, server],
      [server, game],
    ] as const) {
      one.on("error", () => {});
      one.on("close", () => {
        // A held one never reads its end, so it stays in the list for `close`.
        if (other.destroyed) this.pairs.delete(pair);
        else other.destroySoon();
      });
    }
  }

  /** Writes to `into` as late as the hunter's packets are, in order. */
  private slowly(pair: Pair, into: Socket): (data: Buffer) => void {
    let free = 0;
    let waiting = 0;
    return (data) => {
      const lag = this.lags.get(pair.mac ?? "");
      if (!lag && !waiting) return void into.write(data);
      const now = performance.now();
      // A bad spell is half of each 1.3 s: never in step with what's sent once a second.
      const more = lag?.wobble && now % 1300 < 650 ? lag.wobble : 0;
      free = Math.max(free, now + (lag?.ms ?? 0) + more);
      waiting++;
      setTimeout(() => {
        waiting--;
        if (into.writable) into.write(data);
      }, free - now);
    };
  }

  private breaks({ mac, kind }: Pair): boolean {
    const what = this.cut.get(mac ?? "");
    return what === "all" || what === kind;
  }

  private reset(pair: Pair): void {
    pair.game.destroy();
    pair.server.destroy();
  }

  private hold(pair: Pair): void {
    pair.game.pause();
    pair.server.pause();
  }

  private of(name: string): string {
    const mac = this.macs.get(name);
    if (!mac) throw new Error(`${name} never logged in.`);
    return mac;
  }

  /** Nothing gets through to or from `name` until `clear`. */
  stall(name: string): void {
    const mac = this.of(name);
    this.stalled.add(mac);
    for (const pair of this.pairs) if (pair.mac === mac) this.hold(pair);
  }

  /** `name`'s packets take `ms` there and back, and `wobble` more half the time. */
  lag(name: string, ms: number, wobble = 0): void {
    this.lags.set(this.of(name), { ms: ms / 2, wobble: wobble / 2 });
  }

  /** Which server `name` is on, from 0. */
  placeOf(name: string): number {
    return this.places.get(this.of(name)) ?? 0;
  }

  /** `name`'s connections break, and new ones do too until `clear`: their login is lost, but for the relay's alone. */
  break(name: string, what: "all" | "relay" = "all"): void {
    const mac = this.of(name);
    this.cut.set(mac, what);
    for (const pair of this.pairs) if (pair.mac === mac && this.breaks(pair)) this.reset(pair);
  }

  clear(name: string): void {
    const mac = this.of(name);
    this.cut.delete(mac);
    this.stalled.delete(mac);
    for (const pair of this.pairs) {
      if (pair.mac !== mac) continue;
      if (pair.late) pair.server.write(pair.late);
      pair.late = undefined;
      pair.game.resume();
      pair.server.resume();
    }
  }

  async close(): Promise<void> {
    for (const pair of this.pairs) this.reset(pair);
    await Promise.all(this.servers.map((s) => new Promise<void>((done) => s.close(() => done()))));
  }
}

/** A port that leads to `to`, `ms` away: an ocean between two linked servers. */
export async function ocean(to: number, ms: number): Promise<Server> {
  const server = createServer((near) => {
    const far = connect(to, HOST);
    for (const [from, into] of [
      [near, far],
      [far, near],
    ] as const) {
      from.setNoDelay(true);
      from.on("data", (data) => setTimeout(() => into.writable && into.write(data), ms));
      from.on("error", () => {});
      from.on("close", () => setTimeout(() => into.destroy(), ms));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, () => resolve());
  });
  server.unref();
  return server;
}
