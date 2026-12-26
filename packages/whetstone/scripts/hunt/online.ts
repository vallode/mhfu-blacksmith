/**
 * An online bug hunt: two or three hunters in the village on a local ad hoc
 * server, going online and offline, dropping, stalling and walking about.
 * `tsx scripts/hunt/online.ts <prepared dir> <seed> [seconds] [hunters]`
 *
 * The seed fixes what each hunter does and when (online-plan.ts), but a run
 * can't be replayed exactly: packets and the server run on the wall clock. So
 * the hunt's folder keeps the seed, the timeline, each hunter's inputs and
 * every log instead:
 *
 *   hunt.json, hunt.log, events.json, server.log
 *   h1/inputs.jsonl, h1/ppsspp.log.gz (ppsspp-1.log.gz... from before a drop)
 *
 * Online is set by writing the Online row's `want` in memory, not through the
 * START menu, so the row's own reset of its retry wait doesn't happen.
 *
 * The instances start from the base's village savestate, which goes online
 * fine, and run at PSP speed, stepped together a tenth of a second at a time.
 */
import {
  appendFileSync,
  closeSync,
  cpSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { makeChecks } from "./checks/index.js";
import { failureOf, type Base, type HuntResult } from "./hunt.js";
import { findBox, LiveFinder, NAME_AT, NET_ON, readBox, WANT, type Box } from "./online-ghosts.js";
import {
  AdhocServer,
  assertLocal,
  assertOnlyLoopback,
  freeHost,
  pidOf,
  waitForHost,
  writeSettings,
} from "./online-net.js";
import {
  judge,
  netState,
  plan,
  SETTLE,
  SETTLE_SERVER,
  type Event,
  type Seen,
} from "./online-plan.js";
import { SAVE } from "./party/game.js";
import { Found, Player, seeded, type Recorded } from "./player.js";
import { prepare } from "./prepare.js";
import { findCrash, Psp } from "./psp.js";
import { takeTurn } from "./tour/builds.js";
import type { Check, Failure } from "./types.js";

const TICK = 0.1;
/** Emulated seconds between looks at every process's open sockets, which take real time. */
const GUARD_EVERY = 5;
/** A problem the hunt's own looks found: no one instance's world goes with it. */
class Wrong extends Error {
  constructor(
    readonly check: string,
    readonly what: string,
  ) {
    super(`${check}: ${what}`);
  }
}

/** Looks in a row a problem must last. */
const PERSIST = 3;

export interface OnlineOptions {
  base: Base;
  dir: string;
  seed: number;
  /** Emulated seconds. */
  seconds: number;
  hunters: number;
  /** Made anew for each instance, each time it starts. */
  checks: () => Check[];
  /** Picks the ad hoc server's loopback address; the command line's waits while none is free. */
  pickHost?: () => Promise<string>;
}

/** A game that stopped drawing, or a crash PPSSPP survived. */
function alive(logFile: string): Check[] {
  let frames = -1;
  let since = 0;
  let logged = 0;
  // How far the log has been searched: it grows by most of a megabyte a second.
  let read = 0;
  const fresh = () => {
    const fd = openSync(logFile, "r");
    const bytes = Buffer.alloc(fstatSync(fd).size - read);
    readSync(fd, bytes, 0, bytes.length, read);
    closeSync(fd);
    // From the last whole line on, so none is cut in two.
    read += bytes.lastIndexOf("\n") + 1;
    return bytes.toString();
  };
  return [
    {
      name: "freeze",
      look({ frames: now, time }) {
        if (now !== frames) [frames, since] = [now, time];
        return time - since > 10 ? `no frame in ${Math.round(time - since)} s` : null;
      },
    },
    {
      name: "crash",
      look({ time }) {
        if (time < logged + 5) return null;
        logged = time;
        return findCrash(fresh())?.line ?? null;
      },
    },
  ];
}

class Hunter {
  psp: Psp | null = null;
  player: Player | null = null;
  want = false;
  stalled = false;
  /** When it last started or woke: before GONE past it, it may still count old news. */
  backAt = 0;
  goneSince: number | null = null;
  private box = 0;
  private stick: [number, number] = [0, 0];
  private turnAt = 0;
  private launches = 0;
  private readonly random: () => number;
  readonly name: string;
  readonly dir: string;
  /** Each peer slot's last sequence number and when it changed. */
  private heard: { seq: number; at: number }[] = [];

  constructor(
    readonly index: number,
    private readonly options: OnlineOptions,
  ) {
    this.name = `HUNT${index + 1}`;
    this.dir = path.join(options.dir, `h${index + 1}`);
    this.random = seeded(options.seed * 31 + index + 1);
    const save = path.join("memstick/PSP/SAVEDATA", path.basename(options.base.save));
    cpSync(options.base.save, path.join(this.dir, save), { recursive: true });
  }

  get joined(): boolean {
    return !!this.psp && this.want && !this.stalled;
  }

  async launch(settings: string): Promise<void> {
    const logFile = path.join(this.dir, "ppsspp.log");
    if (existsSync(logFile))
      renameSync(logFile, path.join(this.dir, `ppsspp-${this.launches}.log`));
    this.launches++;
    assertLocal(settings, path.join(this.dir, "memstick"));
    const { iso, state } = this.options.base;
    this.psp = await Psp.launch({
      iso,
      state,
      dir: this.dir,
      // The instance number gives the MAC: the same hunter keeps the same one.
      args: [
        `--appendconfig=${settings}`,
        `--instance=${this.index + 1}`,
        `--nickname=${this.name}`,
        "--realtime",
      ],
    });
    this.player = await Player.start(this.psp, {
      seed: this.options.seed,
      seconds: Infinity,
      checks: [...alive(logFile), ...this.options.checks()],
      record: (entry: Recorded) =>
        appendFileSync(path.join(this.dir, "inputs.jsonl"), `${JSON.stringify(entry)}\n`),
    });
    // The save is the same for all: a name of its own tells the ghosts apart.
    const name = Buffer.alloc(18);
    name.write(this.name, "utf16le");
    await this.player.poke(NAME_AT, name);
    // Village hunters (rf_save_data's village_hunters, blob/rf.h): ghosts for one, solid for the next.
    const look = 1 + ((this.options.seed + this.index) % 2);
    await this.player.poke(SAVE + 0x666e0 + 3749, Buffer.from([look]));
    this.box = await findBox(this.psp);
    this.heard = [];
    this.stick = [0, 0];
    this.turnAt = 0;
  }

  async close(): Promise<void> {
    await this.psp?.close();
    this.psp = null;
    this.player = null;
    this.want = false;
    this.stalled = false;
  }

  async setOnline(want: boolean): Promise<void> {
    if (!this.player) return;
    const data = Buffer.alloc(4);
    data.writeUInt32LE(want ? 1 : 0);
    await this.player.poke(this.box + WANT, data);
    this.want = want;
  }

  /** Walks about, or stands, for one tick. */
  async step(now: number): Promise<void> {
    if (!this.player || this.stalled) return;
    if (now >= this.turnAt) {
      this.turnAt = now + 1 + this.random() * 5;
      const angle = this.random() * 2 * Math.PI;
      this.stick = this.random() < 0.3 ? [0, 0] : [Math.sin(angle), Math.cos(angle)];
    }
    await this.player.hold(TICK, [], this.stick);
  }

  async see(now: number, finder: LiveFinder): Promise<Seen["view"]> {
    if (!this.psp || this.stalled) return null;
    const box: Box = await readBox(this.psp, this.box);
    const fresh = new Set<number>();
    const counted: number[] = [];
    box.peers.forEach(({ seq }, k) => {
      const last = this.heard[k];
      if (!last || last.seq !== seq) this.heard[k] = { seq, at: last ? now : -Infinity };
      if (box.net !== NET_ON || !seq) return;
      if (now - this.heard[k]!.at <= 1.5) fresh.add(k);
      if (now - this.heard[k]!.at <= 10) counted.push(k);
    });
    await finder.look(this.psp, this.box, fresh);
    const slots = finder.address === null ? counted : await finder.slots(this.psp);
    return { net: box.net, netOn: box.net === NET_ON, names: slots.map((k) => box.peers[k]!.name) };
  }
}

export async function runOnlineHunt(options: OnlineOptions): Promise<HuntResult> {
  const { base, dir, seed, seconds } = options;
  if (options.hunters < 2 || options.hunters > 3) throw new Error("Two or three hunters.");
  if (existsSync(path.join(dir, "hunt.json"))) throw new Error(`${dir} already holds a hunt.`);
  // Before anything is made: a hunt that gets no address leaves nothing behind.
  const host = await (options.pickHost ?? freeHost)();
  mkdirSync(dir, { recursive: true });
  const result: HuntResult = {
    bot: "online",
    seed,
    seconds,
    base,
    played: 0,
    areas: [],
    failure: null,
    botError: null,
  };
  const events = plan(seed, options.hunters, seconds);
  writeFileSync(path.join(dir, "events.json"), `${JSON.stringify(events, null, 1)}\n`);
  const settings = path.join(dir, "network.ini");
  writeSettings(settings, host);
  const server = new AdhocServer(path.join(dir, "server.log"), host);
  const finder = new LiveFinder();
  const hunters = Array.from({ length: options.hunters }, (_, i) => new Hunter(i, options));
  let now = 0;
  // When anything last changed, and when the server last came back.
  let changed = 0;
  let served = -Infinity;
  // When the socket guard is next due.
  let guardAt = 0;
  let settledLooks = 0;
  const lasting = new Map<string, number>();
  const log = (line: string) => {
    appendFileSync(path.join(dir, "hunt.log"), `${now.toFixed(1).padStart(7)}  ${line}\n`);
  };

  /**
   * The socket guard: pgrep and lsof for the server and every game, one after
   * another. Both cost real time the games stand still for, so between starts
   * it runs only every GUARD_EVERY seconds; a start runs it at once.
   */
  const guard = (force = false) => {
    if (!force && now < guardAt) return;
    guardAt = now + GUARD_EVERY;
    for (const pid of [server.pid, ...hunters.map((h) => pidOf(`${h.dir}/memstick`))]) {
      if (pid) assertOnlyLoopback(pid);
    }
  };

  const apply = async (event: Event) => {
    changed = now;
    if (!("hunter" in event)) {
      if (event.do === "server-stop") {
        log("server stops");
        await server.stop();
        // Both ports stay held while it's down, so no other session's server takes them.
        await server.reserve();
      } else {
        await server.start();
        guard(true);
        served = now;
        log("server is back");
      }
      return;
    }
    const hunter = hunters[event.hunter]!;
    log(`${hunter.name}: ${event.do}`);
    const was = hunter.joined;
    if (event.do === "online" || event.do === "offline")
      await hunter.setOnline(event.do === "online");
    else if (event.do === "drop") await hunter.close();
    else if (event.do === "relaunch") {
      await hunter.launch(settings);
      // A process of its own has started: guard it at once.
      guard(true);
    } else hunter.stalled = event.do === "stall";
    if (event.do === "resume" || event.do === "relaunch") hunter.backAt = now;
    if (hunter.joined) hunter.goneSince = null;
    else if (was) hunter.goneSince = now;
  };

  const look = async () => {
    guard();
    if (server.died) throw new Wrong("server-died", "the ad hoc server exited");
    const seen: Seen[] = [];
    for (const hunter of hunters) {
      const view = await hunter.see(now, finder);
      const { name, joined, goneSince, backAt } = hunter;
      seen.push({ name, joined, goneSince, backAt, view });
    }
    // With no server nobody can be expected to see anyone, or to lose them.
    if (!server.up) return;
    const settled = now - changed >= SETTLE && now - served >= SETTLE_SERVER;
    const wrong = now - served >= SETTLE_SERVER ? judge(seen, now, settled) : [];
    if (settled) {
      settledLooks++;
      const members = (await server.stats()).groups
        .filter((g) => g.name.endsWith("/POKKE"))
        .reduce((sum, g) => sum + g.members, 0);
      const joined = seen.filter((s) => s.joined).length;
      // Asleep, a hunter's connection is open still, and the server keeps it for minutes (CTL_IDLE_MS).
      const asleep = hunters.filter((h) => h.stalled).length;
      if (members < joined || members > joined + asleep) {
        wrong.push(["server-members", `the server has ${members} in POKKE, ${joined} are online`]);
      }
    }
    log(
      `${settled ? "settled " : ""}${seen
        .map((s) => {
          // The net's state by name, then who it counts; "-" when it can't be asked.
          const view = s.view ? `${netState(s.view.net)}[${s.view.names}]` : "-";
          return `${s.name}${s.joined ? "" : " (off)"}:${view}`;
        })
        .join(" ")}`,
    );
    for (const key of lasting.keys()) {
      if (!wrong.some(([check, what]) => key === `${check} ${what.split(" ")[0]}`))
        lasting.delete(key);
    }
    for (const [check, what] of wrong) {
      const key = `${check} ${what.split(" ")[0]}`;
      const looks = (lasting.get(key) ?? 0) + 1;
      lasting.set(key, looks);
      if (looks >= PERSIST) throw new Wrong(check, what);
    }
  };

  // Stopped from outside: the emulators are children that would otherwise run on.
  const stopped = () => {
    for (const hunter of hunters) {
      const pid = pidOf(`${hunter.dir}/memstick`);
      if (pid) process.kill(pid, "SIGKILL");
    }
    process.exit(1); // the server's own exit handler ends it
  };
  process.once("SIGINT", stopped).once("SIGTERM", stopped);

  // The hunt's own speed, first tick to last: the games run at real time, so
  // what's over that is what its looks and checks cost.
  let firstTick = 0;
  let lastTick = 0;
  try {
    await server.start();
    guard(true);
    for (const hunter of hunters) {
      await hunter.launch(settings);
      guard(true);
    }
    let next = 0;
    for (let tick = 0; now < seconds; tick++) {
      if (tick === 0) firstTick = performance.now();
      now = tick * TICK;
      while (next < events.length && events[next]!.at <= now) await apply(events[next++]!);
      // All settle before any is thrown, so none is left running on its own.
      const steps = await Promise.allSettled(hunters.map((h) => h.step(now)));
      steps.forEach((step, i) => {
        if (step.status === "fulfilled") return;
        const error = step.reason as Error;
        if (error instanceof Found) {
          throw new Found(error.check, `${hunters[i]!.name}: ${error.what}`, error.world);
        }
        log(`${hunters[i]!.name} failed`);
        throw error;
      });
      result.played = now;
      if (tick % 10 === 9) await look();
      lastTick = performance.now();
    }
  } catch (error) {
    const failure: Failure | null =
      error instanceof Wrong
        ? { check: error.check, what: error.what, time: result.played }
        : failureOf(error, result.played);
    if (failure) result.failure = failure;
    else result.botError = (error as Error).stack ?? String(error);
    log(failure ? `${failure.check}: ${failure.what}` : result.botError!);
  } finally {
    for (const hunter of hunters) await hunter.close();
    await server.stop();
    process.removeListener("SIGINT", stopped).removeListener("SIGTERM", stopped);
  }
  log(
    `${settledLooks} settled looks; live[] ` +
      (finder.address === null ? "not found" : `at ${finder.address.toString(16)}`),
  );
  if (firstTick && lastTick) {
    log(
      `played ${now.toFixed(1)} s emulated in ${((lastTick - firstTick) / 1000).toFixed(1)} s real` +
        ", first tick to last",
    );
  }
  // A hunt that never got to check anything found nothing for the wrong reason.
  if (!result.failure && !result.botError && (!settledLooks || finder.address === null)) {
    result.botError = "Nothing was checked: see hunt.log.";
  }
  for (const hunter of hunters) {
    rmSync(path.join(hunter.dir, "memstick"), { recursive: true, force: true });
    // A few hundred MB each as text, a few as gzip.
    for (const file of readdirSync(hunter.dir)) {
      if (file.endsWith(".log")) execFileSync("gzip", ["-f", path.join(hunter.dir, file)]);
    }
  }
  writeFileSync(path.join(dir, "hunt.json"), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, seed = "1", seconds = "300", hunters = "2"] = process.argv.slice(2);
  if (!base)
    throw new Error("tsx scripts/hunt/online.ts <prepared dir> <seed> [seconds] [hunters]");
  // One hunt at a time on this machine, before anything is prepared or started.
  await takeTurn();
  const dir = path.resolve(base, "..", "online", `seed-${seed}-${hunters}`);
  const result = await runOnlineHunt({
    dir,
    base: await prepare(path.resolve(base)),
    seed: Number(seed),
    seconds: Number(seconds),
    hunters: Number(hunters),
    checks: makeChecks,
    pickHost: () => waitForHost(),
  });
  console.log({ ...result, base: undefined }, dir);
}
