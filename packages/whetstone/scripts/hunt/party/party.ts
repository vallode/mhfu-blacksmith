/**
 * Two to four hunters online together, each in a PPSSPP of its own, on an ad
 * hoc server of this machine's. Scripts drive them through member.ts's steps:
 *
 *   const party = await Party.open({ base, dir, hunters: 4 });
 *   await party.each((m) => m.joinHall());
 *
 * The games move together, a tick at a time, and only while every script waits
 * (clock.ts). Packets still take the wall clock's time, so a run can't be
 * replayed exactly.
 */
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { AddressInfo, Server } from "node:net";
import path from "node:path";
import type { Base } from "../hunt.js";
import {
  AdhocServer,
  assertLocal,
  assertOnlyLoopback,
  freePorts,
  pidOf,
  writeSettings,
} from "../online-net.js";
import { networkDown, type AdhocPorts } from "../ports.js";
import { type CrashInfo, crashIn, Psp } from "../psp.js";
import { symbolsFor } from "../symbols.js";
import { type Armory, readArmory } from "./armory.js";
import { Clock, TICK } from "./clock.js";
import * as game from "./game.js";
import { incoherent, judge } from "./judge.js";
import { writeEventQuest } from "./event-quest.js";
import { Member, type Posted } from "./member.js";
import { STAND_IN, StandIns } from "./stand-ins.js";
import { ocean, Weather } from "./weather.js";

/** Emulated seconds between looks at the open sockets, which take real time. */
const GUARD_EVERY = 5;
const NAMES = ["Anna", "Bobby", "Carla", "David"];

export interface PartyOptions {
  base: Base;
  /** The run's own folder: logs, pictures and memory sticks go in it. */
  dir: string;
  hunters: number;
  /** The Whetstone the base's disc was built from. */
  whetstone: string;
  /** Another build and its Whetstone, which the hunters past the first two play: older discs in the same hall. */
  others?: { base: Base; whetstone: string };
  /** How many linked ad hoc servers the hunters are spread over, in turn (default 1) ... */
  servers?: number;
  /** ... and the round trip between them, in ms. */
  apart?: number;
  /** The servers hand out an Event Quest (event-quest.ts). */
  eventQuest?: boolean | number;
  /** The first server keeps its links and hunts in `dir`'s links.db. */
  linkFile?: boolean;
  /** A server on the LAN with nothing of Whetstone's, which each ppsspp.ini names. */
  plain?: boolean;
}

/** A party's servers: each one's ports, and those they link at. */
interface Behind {
  ports: AdhocPorts[];
  peers: number[];
}

/** Ports nothing listens on, for so many servers. */
async function behindFor(servers: number): Promise<Behind> {
  const behind: Behind = { ports: [], peers: [] };
  for (let k = 0; k < servers; k++) {
    behind.ports.push(await freePorts());
    behind.peers.push((await freePorts()).ctl);
  }
  return behind;
}

export class Party {
  readonly members: Member[] = [];
  /** Those whose games `freeze` or `quits` stopped. */
  private readonly frozen = new Set<Member>();
  private armory: Armory | null = null;
  private readonly clock: Clock;
  private readonly servers: AdhocServer[];
  private readonly oceans: Server[] = [];
  private weather: Weather | null = null;
  private extras: StandIns | null = null;
  private guardAt = 0;
  /** Real time the games have run for. */
  private ranMs = 0;
  /** Stopped from outside: the server and the games are children that would run on. */
  private readonly stopped = () => {
    // First, and by itself: whoever stopped this may not wait for the rest.
    for (const pid of this.pids()) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Gone by itself already.
      }
    }
    process.exit(1);
  };

  private constructor(
    readonly options: PartyOptions,
    /** Where the games look for a server: the weather. */
    private readonly front: AdhocPorts,
    /** Where the servers are, behind the weather. */
    private readonly behind: Behind,
  ) {
    const secret = randomBytes(24).toString("hex");
    this.servers = behind.ports.map((ports, k) => {
      const env: Record<string, string> = {};
      if (behind.ports.length > 1) {
        Object.assign(env, { SERVER_ID: String(k), PEER_SECRET: secret });
        env.PEER_PORT = String(behind.peers[k]);
      }
      // Without a secret the server links nobody.
      if (options.linkFile && !k)
        Object.assign(env, { LINK_DB: path.join(options.dir, "links.db"), LINK_SECRET: secret });
      return new AdhocServer(this.logOf(k), ports, env, options.plain);
    });
    this.clock = new Clock(async () => {
      this.guard();
      const began = performance.now();
      // All settle before any is thrown, so none is left running on its own.
      const ran = await Promise.allSettled(this.present.map((m) => m.psp.run(TICK)));
      this.ranMs += performance.now() - began;
      ran.forEach((r, k) => {
        if (r.status === "fulfilled") return;
        this.log(`${this.present[k]!.name}'s game is gone: ${String(r.reason)}`);
        throw r.reason;
      });
    });
  }

  /** The server's process, then the games'. */
  private *pids(): Generator<number> {
    for (const { pid } of this.servers) if (pid) yield pid;
    for (let k = 0; k < this.options.hunters; k++) {
      const pid = pidOf(`${this.dirOf(k)}/memstick`);
      if (pid) yield pid;
    }
  }

  /** Throws once the server has died or anything talks to another machine. */
  private guard(): void {
    if (this.servers.some((s) => s.died))
      throw new Error("The ad hoc server exited; see server.log.");
    if (this.now < this.guardAt) return;
    this.guardAt = this.now + GUARD_EVERY;
    for (const pid of this.pids()) assertOnlyLoopback(pid);
  }

  private logOf(server: number): string {
    return path.join(this.options.dir, server ? `server-${server + 1}.log` : "server.log");
  }

  /** What every server logged, one after the other. */
  private serverLogs(): string {
    return this.servers.map((_, k) => readFileSync(this.logOf(k), "utf8")).join("\n");
  }

  private dirOf(k: number): string {
    return path.join(this.options.dir, `h${k + 1}`);
  }

  get now(): number {
    return this.clock.now;
  }

  /** How fast the games ran, 1 being real time: less, and this machine couldn't keep up. */
  get pace(): number {
    return this.ranMs ? (this.now * 1000) / this.ranMs : 1;
  }

  log(line: string): void {
    const text = `${this.now.toFixed(1).padStart(7)}  ${line}\n`;
    appendFileSync(path.join(this.options.dir, "party.log"), text);
  }

  static async open(options: PartyOptions): Promise<Party> {
    if (options.hunters < 2 || options.hunters > NAMES.length) throw new Error("2 to 4 hunters.");
    mkdirSync(options.dir, { recursive: true });
    const party = new Party(options, await freePorts(), await behindFor(options.servers ?? 1));
    process.once("SIGINT", party.stopped).once("SIGTERM", party.stopped);
    try {
      await party.start();
      return party;
    } catch (error) {
      await party.close();
      throw error;
    }
  }

  private async start(): Promise<void> {
    const { base, dir, hunters, whetstone } = this.options;
    const { others } = this.options;
    const playing = async (its: { base: Base; whetstone: string }) => {
      const { iso } = its.base;
      const { variables } = await symbolsFor(path.dirname(iso), iso, its.whetstone, true);
      return { base: its.base, named: new Map(variables.map((v) => [v.name, v.at])) };
    };
    const ours = await playing({ base, whetstone });
    const theirs = others ? await playing(others) : ours;
    const settings = path.join(dir, "network.ini");
    writeSettings(settings);
    this.weather = await Weather.open(this.front, this.behind.ports);
    if (this.options.eventQuest) {
      const quests = path.join(dir, "event-quests");
      const { eventQuest } = this.options;
      await writeEventQuest(base.iso, quests, eventQuest === true ? undefined : eventQuest);
      for (const { env } of this.servers) env.EVENT_QUESTS_DIR = quests;
    }
    await this.startServers();
    const games = await Promise.allSettled(
      Array.from({ length: hunters }, async (_, k) => {
        const own = this.dirOf(k);
        const { base, named } = k < 2 ? ours : theirs;
        const save = path.join("memstick/PSP/SAVEDATA", path.basename(base.save));
        cpSync(base.save, path.join(own, save), { recursive: true });
        assertLocal(settings, path.join(own, "memstick"));
        if (this.options.plain) this.namesServer(k, "127.0.0.1");
        const psp = await Psp.launch({
          iso: base.iso,
          state: base.state,
          dir: own,
          graphics: true,
          // Or one hunter's game would be 15 s ahead of the others'.
          missed: TICK,
          adhoc: this.front,
          args: [
            // The GPU's, not the software renderer's: four games have to keep up with their packets.
            "--graphics=vulkan",
            `--appendconfig=${settings}`,
            `--instance=${k + 1}`,
            `--nickname=${NAMES[k]}`,
            "--realtime",
          ],
        });
        return new Member(psp, k, NAMES[k]!, this.clock, (line) => this.log(line), named);
      }),
    );
    for (const g of games) if (g.status === "fulfilled") this.members.push(g.value);
    for (const g of games) if (g.status === "rejected") throw g.reason;
    for (const m of this.members) await this.identify(m);
  }

  /** From the first, as each links to those before it: over an ocean, if they're to be apart. */
  private async startServers(): Promise<void> {
    for (const [k, server] of this.servers.entries()) {
      const peers: string[] = [];
      for (let to = 0; to < k; to++) {
        const sea = await ocean(this.behind.peers[to]!, (this.options.apart ?? 0) / 2);
        this.oceans.push(sea);
        peers.push(`${to}=127.0.0.1:${(sea.address() as AddressInfo).port}`);
      }
      if (peers.length) server.env.PEERS = peers.join(",");
      await server.start();
    }
  }

  /** They all play one save: a name and a hunter ID of its own tell each from the others. */
  private async identify(m: Member): Promise<void> {
    const name = Buffer.alloc(18);
    name.write(m.name, "utf16le");
    await m.psp.write(game.CHARACTER, name);
    if (m.index) {
      const id = Buffer.alloc(8, (m.index + 1) * 0x11);
      id.writeUInt16LE(m.index + 1, 6);
      await m.psp.write(game.HUNTER_ID, id);
    }
  }

  /** Fills the halls of the first server with hunters that have no game: how many in each, from the first hall. */
  fillHalls(hunters: readonly number[]): void {
    this.extras?.close();
    this.extras = new StandIns(this.behind.ports[0]!.ctl, hunters);
  }

  /** What the disc reads of PPSSPP's settings says its server is `server`, and its packet relay `relay` (2 is No): the game itself goes to the test's all the same. */
  namesServer(k: number, server: string, relay = 2): void {
    const system = path.join(this.dirOf(k), "memstick/PSP/SYSTEM");
    mkdirSync(system, { recursive: true });
    const ini = `[Network]\nEnableWlan = True\nproAdhocServer = ${server}\nAdhocServerRelayMode = ${relay}\n`;
    writeFileSync(path.join(system, "ppsspp.ini"), ini);
  }

  /** The settings of the game's own the disc wrote, if it did. */
  ownSettings(k: number): string | undefined {
    const file = path.join(this.dirOf(k), "memstick/PSP/SYSTEM/WHST00001_ppsspp.ini");
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  }

  /** Everyone whose game still runs. */
  get present(): Member[] {
    return this.members.filter((m) => !this.frozen.has(m));
  }

  /**
   * Stops a hunter's game for good, with its connections left open: to the
   * others and the server, a player whose network went without a word. Call it
   * when nothing is under way for that hunter.
   */
  freeze(m: Member): void {
    const pid = pidOf(`${this.dirOf(m.index)}/memstick`);
    if (!pid) throw new Error(`${m.name}'s game isn't running.`);
    this.frozen.add(m);
    process.kill(pid, "SIGSTOP");
    this.log(`${m.name}'s network goes`);
  }

  /** Closes a hunter's game for good, and its connections with it: a player who quits. */
  quits(m: Member): void {
    const pid = pidOf(`${this.dirOf(m.index)}/memstick`);
    if (!pid) throw new Error(`${m.name}'s game isn't running.`);
    this.frozen.add(m);
    process.kill(pid, "SIGKILL");
    this.log(`${m.name} quits`);
  }

  /** Nothing gets through to or from a hunter's game, which plays on, until `clears`. */
  stalls(m: Member): void {
    this.weather!.stall(m.name);
    this.log(`${m.name}'s network stalls`);
  }

  /** A hunter's packets take `ms` there and back to their server, and `wobble` more half the time. */
  lags(m: Member, ms: number, wobble = 0): void {
    this.weather!.lag(m.name, ms, wobble);
    this.log(`${m.name} is ${ms} ms from their server${wobble ? `, ${wobble} more at times` : ""}`);
  }

  /** Which server a hunter is on, from 0. */
  serverOf(m: Member): number {
    return this.weather!.placeOf(m.name);
  }

  /** A hunter's connections break, their login with them, and none can be made until `clears`. */
  breaks(m: Member): void {
    writeFileSync(networkDown(this.dirOf(m.index)), "");
    this.weather!.break(m.name);
    this.log(`${m.name}'s connections break`);
  }

  /** The same for the relay's connections alone: they stay signed in. */
  breaksRelay(m: Member): void {
    writeFileSync(networkDown(this.dirOf(m.index)), "relay");
    this.weather!.break(m.name, "relay");
    this.log(`${m.name}'s relay connections break`);
  }

  clears(m: Member): void {
    rmSync(networkDown(this.dirOf(m.index)), { force: true });
    this.weather!.clear(m.name);
    this.log(`${m.name}'s network is back`);
  }

  /** Runs `script` for each hunter (or those given), all at once. */
  each(script: (m: Member) => Promise<void>, members = this.present): Promise<void> {
    return this.clock.together(members.map((m) => () => script(m)));
  }

  /** Everyone from the village into one hall. The first opens it: later ones must find it there. */
  async gather(): Promise<void> {
    const [host, ...others] = this.members;
    await this.each((m) => m.joinHall(), [host!]);
    await this.each((m) => m.joinHall(), others);
    await this.each((m) => m.seesAll(this.members.length));
  }

  /** Everyone from the hall into a quest the first hunter posts. */
  async hunt(): Promise<void> {
    await this.departs();
    await this.arrive();
  }

  /** Until everyone stands in the quest, its pacts dealt with. */
  arrive(): Promise<void> {
    return this.each((m) => m.arrives(this.members.length));
  }

  /** Everyone out on a quest the first hunter posts, still loading. */
  async departs(quest?: Posted): Promise<void> {
    const [host, ...others] = this.members;
    await this.each((m) => m.postQuest(quest), [host!]);
    await this.each((m) => m.joinQuest(), others);
    await this.each(async (m) => (m === host ? m.depart() : m.ready()));
  }

  /** Everyone out of the quest and back in the hall. */
  async goHome(): Promise<void> {
    await this.each((m) => m.runOutOfTime());
    await this.each((m) => m.seesAll(this.members.length));
  }

  /** A picture of each game: in the hall, of the party side by side and facing the camera. */
  async portrait(name: string): Promise<string[]> {
    const inHall = await Promise.all(this.members.map((m) => m.inHall()));
    if (inHall.every(Boolean)) {
      await this.each(async (m) => {
        const place = { x: 4860 + m.index * 90, y: 5, z: 5000, facing: 30 };
        await m.stand(place);
        // The other games turn a hunter only as they walk.
        await m.stick(0, -1, 0.4);
        await m.stand(place);
      });
      await this.wait(1.5);
    }
    return this.pictures(name);
  }

  wait(seconds: number): Promise<void> {
    return this.clock.together([() => this.clock.wait(seconds)]);
  }

  /**
   * Runs every game for `seconds` on end, not in ticks, while `during` watches
   * and presses: for what has to be timed on the wall clock, as packets are.
   */
  async freely(seconds: number, during: () => Promise<void>): Promise<void> {
    this.guard();
    const began = performance.now();
    const games = this.present;
    // All settle before any is thrown, as the clock's.
    const [watched, ...ran] = await Promise.allSettled([
      during(),
      ...games.map((m) => m.psp.run(seconds)),
    ]);
    this.ranMs += performance.now() - began;
    this.clock.now += seconds;
    ran.forEach((r, k) => {
      if (r.status === "fulfilled") return;
      this.log(`${games[k]!.name}'s game is gone: ${String(r.reason)}`);
      throw r.reason;
    });
    if (watched.status === "rejected") throw watched.reason;
  }

  views(): Promise<game.GameView[]> {
    return Promise.all(this.present.map((m) => m.view()));
  }

  /**
   * Waits for the games to agree on everyone (judge.ts), and stay so for a
   * second; after `seconds` gives what's still wrong. `among`: those who are
   * together, whom only each other's games may have.
   */
  async settle(seconds = 15, among = this.present): Promise<string[]> {
    this.armory ??= await readArmory(this.members[0]!.psp);
    const end = this.now + seconds;
    let calm = 0;
    for (;;) {
      const views = await Promise.all(among.map((m) => m.view()));
      const wrong = judge(views, this.armory);
      calm = wrong.length ? 0 : calm + 1;
      if (calm > 2) return [];
      if (this.now >= end) return wrong;
      await this.wait(0.5);
    }
  }

  /**
   * For games that couldn't tell each other everything, or not in time: throws
   * if one has a weapon used as another type, whichever weapon it is, or its
   * own hunter without their save's (judge.ts).
   */
  async coherent(when: string): Promise<void> {
    await this.wait(5);
    this.armory ??= await readArmory(this.members[0]!.psp);
    const wrong = incoherent(await this.views(), this.armory);
    if (wrong.length) throw new Error(`${when}:\n    ${wrong.join("\n    ")}`);
    this.log(`ok: ${when}, every weapon used as what it is`);
  }

  /** Each game's screen, as `name-1.png` and on; gives the files. */
  async pictures(name: string): Promise<string[]> {
    return Promise.all(
      this.present.map(async ({ psp, index }) => {
        const file = path.join(this.options.dir, `${name}-${index + 1}.png`);
        writeFileSync(file, await psp.screenshot());
        return file;
      }),
    );
  }

  async close(): Promise<void> {
    process.removeListener("SIGINT", this.stopped).removeListener("SIGTERM", this.stopped);
    // A stopped game would never answer the close.
    for (const { index } of this.frozen) {
      const pid = pidOf(`${this.dirOf(index)}/memstick`);
      if (pid) process.kill(pid, "SIGKILL");
    }
    for (const { psp } of this.members) await psp.close();
    this.extras?.close();
    await this.weather?.close();
    for (const server of this.servers) await server.stop();
    for (const sea of this.oceans) sea.close();
  }

  /** Hunters not of this party who logged in to its server, from the server's log. */
  strangers(): string[] {
    const log = this.serverLogs();
    const names = [...log.matchAll(/^login \S+ "(.*?)"/gm)].map((m) => m[1]!);
    return [...new Set(names)].filter(
      (name) => !NAMES.includes(name) && !name.startsWith(STAND_IN),
    );
  }

  /** How many were in `group` each time `name` joined it, themself included, from the server's log. */
  joins(name: string, group: string): number[] {
    const log = this.serverLogs();
    return [...log.matchAll(/^join \S+ "(.*?)" (\S+) \((\d+) in it\)/gm)]
      .filter((m) => m[1] === name && m[2] === group)
      .map((m) => Number(m[3]));
  }

  /** What the first server has of everyone. */
  stats() {
    return this.servers[0]!.stats();
  }

  /** Crashes PPSSPP logged, survived or not, by hunter. */
  crashes(): [string, CrashInfo][] {
    return this.members.flatMap(({ name, psp }) => {
      const crash = crashIn(psp.logFile);
      return crash ? [[name, crash] as [string, CrashInfo]] : [];
    });
  }

  /** Clears the memory sticks away once closed, and with `all` the games' logs; else packs those. */
  tidy(all: boolean): void {
    for (const { index, psp } of this.members) {
      const dir = this.dirOf(index);
      rmSync(all ? dir : path.join(dir, "memstick"), { recursive: true, force: true });
      if (!all) execFileSync("gzip", ["-f", psp.logFile]);
    }
  }
}
