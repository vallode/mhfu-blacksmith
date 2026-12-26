/**
 * Bad weather between the games and the ad hoc server: a proxy on the ports
 * PPSSPP has built in, with the server behind it on others, that can hold back
 * one hunter's connections while their game plays on. To the server
 * and the game a stall is a network that goes quiet and comes back.
 */
import { createServer, connect, type Server, type Socket } from "node:net";
import type { AdhocPorts } from "../online-net.js";

interface Pair {
  game: Socket;
  server: Socket;
  mac?: string;
  /** What the game sent as it was found to be a stalled hunter's, for the server on `clear`. */
  late?: Buffer;
}

export class Weather {
  private readonly servers: Server[] = [];
  private readonly pairs = new Set<Pair>();
  private readonly macs = new Map<string, string>();
  private readonly stalled = new Set<string>();

  static async open(host: string, front: AdhocPorts, back: AdhocPorts): Promise<Weather> {
    const weather = new Weather();
    try {
      await weather.listen(host, front.ctl, back.ctl, "ctl");
      await weather.listen(host, front.relay, back.relay, "relay");
    } catch (error) {
      await weather.close();
      throw error;
    }
    return weather;
  }

  private listen(host: string, port: number, to: number, kind: "ctl" | "relay"): Promise<void> {
    const server = createServer((game) => this.carry(game, connect(to, host), kind));
    this.servers.push(server);
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => resolve());
    });
  }

  private carry(game: Socket, server: Socket, kind: "ctl" | "relay"): void {
    const pair: Pair = { game, server };
    this.pairs.add(pair);
    game.setNoDelay(true);
    server.setNoDelay(true);
    let head = Buffer.alloc(0);
    game.on("data", (data) => {
      if (!pair.mac) {
        // Who it is: a login's MAC and nickname, a relay socket's own MAC.
        head = Buffer.concat([head, data]);
        const at = kind === "ctl" ? 1 : 4;
        if (head.length >= (kind === "ctl" ? 7 + 128 : at + 6)) {
          pair.mac = head.toString("hex", at, at + 6);
          if (kind === "ctl") {
            const name = head.subarray(7, 7 + 128);
            this.macs.set(name.toString("utf8", 0, name.indexOf(0)), pair.mac);
          }
          if (this.stalled.has(pair.mac)) {
            this.hold(pair);
            pair.late = data;
            return;
          }
        }
      }
      server.write(data);
    });
    server.on("data", (data) => game.write(data));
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

  clear(name: string): void {
    const mac = this.of(name);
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
