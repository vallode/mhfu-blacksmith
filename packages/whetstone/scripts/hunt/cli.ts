/**
 * The hunting kit's command line: `pnpm hunt list | prepare | run | replay`.
 * A build is prepared once into a folder, by default named for its commit,
 * and its hunts are kept there too.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { runBatch } from "./batch.js";
import { BOTS } from "./bots/index.js";
import { makeChecks } from "./checks/index.js";
import { replayHunt, type Base, type HuntResult } from "./hunt.js";
import { variant } from "./layout.js";
import { prepare } from "./prepare.js";
import { HEADLESS, LOCAL_ONLY, Psp } from "./psp.js";
import { PARTY_USAGE, partyMain } from "./party/cli.js";
import { rowOf } from "./quest.js";
import { nameAddress, symbolsFor, type Symbols } from "./symbols.js";
import { TOUR_COMMANDS, TOUR_USAGE, tourMain } from "./tour/cli.js";
import type { Failure } from "./types.js";
import { badOption, typed, Usage } from "./usage.js";

const OWN = path.resolve(import.meta.dirname, "../..");
/** How much of the end of a hunt `--pictures` draws, in emulated seconds. */
const LAST = 20;

const USAGE = `hunt list
hunt prepare [--dir d] [--whetstone folder]
hunt run [--bot name]... [--seed n | --seeds a-b] [--seconds 300] [--jobs 3] [--quest id] [--dir d] [--keep]
hunt replay <hunt folder> [--pictures] [--from s] [--to s]
${TOUR_USAGE}
${PARTY_USAGE}`;

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
}

function defaultDir(whetstone: string): string {
  const sha = git(whetstone, "rev-parse", "--short", "HEAD");
  const dirty = git(whetstone, "status", "--porcelain", "--", ".") ? "-dirty" : "";
  // The checkout's name: others are at the same commit, with changes and hunts of their own.
  const checkout = path.basename(path.resolve(whetstone, "../.."));
  const other = variant();
  const made = other && `-${createHash("sha256").update(other).digest("hex").slice(0, 8)}`;
  return path.join(homedir(), ".config/mhfu/hunts", `${checkout}-${sha}${made}${dirty}`);
}

async function build(dir: string, whetstone: string): Promise<{ base: Base; symbols: Symbols }> {
  const state = path.join(dir, "village.ppst");
  if (!existsSync(state)) console.log(`Preparing ${dir} (a minute or so)...`);
  else if (dir.endsWith("-dirty")) {
    const built = statSync(state).mtime.toLocaleString("sv");
    console.log(`Using the disc built ${built}; delete ${dir} to build the changes since.`);
  }
  const base = await prepare(dir, whetstone);
  return { base, symbols: await symbolsFor(dir, base.iso, whetstone) };
}

function number(text: string, option: string, min = 0): number {
  const value = Number(text);
  if (!text.trim() || !Number.isFinite(value) || value < min) {
    throw new Usage(`--${option} takes a number of at least ${min}.`);
  }
  return value;
}

function parseSeeds(seed?: string, seeds?: string): number[] {
  if (seed !== undefined && seeds !== undefined) throw new Usage("Give --seed or --seeds.");
  if (seeds === undefined) return [number(seed ?? "1", "seed")];
  const range = /^(\d+)-(\d+)$/.exec(seeds);
  const [from, to] = [Number(range?.[1]), Number(range?.[2])];
  if (!range || to < from) throw new Usage("--seeds takes a range, such as 1-20.");
  return Array.from({ length: to - from + 1 }, (_, k) => from + k);
}

/** A crash's log line without the emulator's clock and source position. */
const brief = (what: string) => what.replace(/^\S+\s+\w\[\w+\]: \S+:\d+ /, "");

function describe(failure: Failure, symbols?: Symbols): string {
  const address = (label: string, at?: number | null) =>
    at === null || at === undefined
      ? ""
      : `, ${label} 0x${at.toString(16).padStart(8, "0")} (${nameAddress(at, symbols, failure.place)})`;
  return (
    `${failure.check} at ${failure.time.toFixed(1)} s: ${brief(failure.what)}` +
    address("pc", failure.pc) +
    address("ra", failure.ra)
  );
}

function outcome(result: HuntResult, dir: string, symbols: Symbols): string {
  const name = `${result.bot} seed ${result.seed}`;
  if (result.failure) return `FOUND ${name}: ${describe(result.failure, symbols)}; ${dir}`;
  if (result.botError) return `ERROR ${name}: ${result.botError.split("\n")[0]}; ${dir}`;
  return `ok    ${name}: ${result.played.toFixed(0)} s, areas ${result.areas.join(" ") || "none"}`;
}

const OPTIONS = {
  bot: { type: "string", multiple: true },
  seed: { type: "string" },
  seeds: { type: "string" },
  seconds: { type: "string", default: "300" },
  jobs: { type: "string", default: "3" },
  quest: { type: "string" },
  dir: { type: "string" },
  whetstone: { type: "string" },
  pictures: { type: "boolean" },
  keep: { type: "boolean" },
  from: { type: "string" },
  to: { type: "string" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

async function run(values: Values): Promise<number> {
  const bots = (values.bot ?? BOTS.map((b) => b.name)).map((name) => {
    const bot = BOTS.find((b) => b.name === name);
    if (!bot) throw new Usage(`There's no bot called ${name}; hunt list names them.`);
    return bot;
  });
  const seeds = parseSeeds(values.seed, values.seeds);
  const seconds = number(values.seconds!, "seconds", 1);
  const quest = values.quest === undefined ? undefined : number(values.quest, "quest", 1);
  if (quest) rowOf(quest);
  const jobs = Math.floor(number(values.jobs!, "jobs", 1));
  const dir = values.dir ? typed(values.dir) : defaultDir(OWN);
  const { base, symbols } = await build(dir, OWN);
  console.log(`${bots.length * seeds.length} hunts of ${seconds} s, ${jobs} at a time, in ${dir}`);
  const results = await runBatch({
    base,
    dir,
    bots,
    seeds,
    seconds,
    quest,
    jobs,
    makeChecks,
    keep: values.keep,
    onResult: (result, folder) => console.log(outcome(result, folder, symbols)),
  });
  const found = results.filter((r) => r.failure).length;
  const broke = results.filter((r) => r.botError).length;
  console.log(`${results.length} hunts: ${found} found something, ${broke} bot errors.`);
  return found ? 1 : broke ? 2 : 0;
}

/**
 * The emulated time a savestate holds. `--screenshot-at` counts from when the
 * state loads, a hunt from a while after, so pictures need the difference.
 */
async function stateTime(base: Base): Promise<number> {
  const dir = mkdtempSync(path.join(tmpdir(), "hunt-clock-"));
  const port = await new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
  let log = "";
  const [command, ...rest] = [...LOCAL_ONLY, HEADLESS];
  const child = spawn(command!, [
    ...rest,
    `--memstick=${dir}`,
    `--debugger=${port}`,
    "--log",
    "--graphics=null",
    `--state=${base.state}`,
    base.iso,
  ]);
  const take = (data: Buffer) => void (log += data.toString());
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  try {
    const end = Date.now() + 30_000;
    const wait = async (ready: () => boolean) => {
      while (!ready()) {
        if (Date.now() > end || child.exitCode !== null) {
          throw new Error("PPSSPP didn't say what time the savestate holds.");
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    await wait(() => log.includes("Loaded State"));
    const socket = new WebSocket(`ws://127.0.0.1:${port}/debugger`, "debugger.ppsspp.org");
    let us: number | null = null;
    socket.addEventListener("open", () => socket.send('{"event":"cpu.status","ticket":1}'));
    socket.addEventListener("message", (e) => {
      const message = JSON.parse(String(e.data)) as { ticket?: number; us?: number };
      if (message.ticket === 1) us = message.us!;
    });
    await wait(() => us !== null);
    socket.close();
    return us! / 1e6;
  } finally {
    child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The hunt's own time 0 on the screenshot clock: `Psp.launch` settles to it. */
async function offset(base: Base, dir: string): Promise<number> {
  const psp = await Psp.launch({ iso: base.iso, state: base.state, dir });
  try {
    return psp.us / 1e6 - (await stateTime(base));
  } finally {
    await psp.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Whether a replay found what the hunt did. */
function same(was: Failure, now: Failure): boolean {
  return was.check === now.check && was.pc === now.pc && Math.abs(was.time - now.time) < 1;
}

async function replay(folder: string, values: Values): Promise<number> {
  const file = path.join(folder, "hunt.json");
  if (!existsSync(file)) throw new Usage(`${folder} isn't a hunt's folder.`);
  const result = JSON.parse(readFileSync(file, "utf8")) as HuntResult;
  if (!existsSync(path.join(folder, "inputs.jsonl"))) {
    throw new Usage(
      "That hunt found nothing, or never started, so it kept no inputs to replay (hunt run --keep does).",
    );
  }
  const { base } = result;
  if (!existsSync(base.iso) || !existsSync(base.state)) {
    throw new Usage(`The hunt's disc or savestate is gone from ${path.dirname(base.iso)}.`);
  }
  const symbols = await symbolsFor(path.dirname(base.iso), base.iso, OWN).catch(() => undefined);
  const dir = path.join(folder, "replay");
  const end = result.failure?.time ?? result.played;
  const to = values.to === undefined ? undefined : number(values.to, "to");
  let args: string[] | undefined;
  const pictures = path.join(folder, "pictures");
  if (values.pictures) {
    const from = values.from === undefined ? Math.max(0, (to ?? end) - LAST) : null;
    const first = from ?? number(values.from!, "from");
    // Just short of the end: a picture due at the failure itself is never taken.
    const last = Math.max(first, Math.min(to ?? end, end - 0.1));
    const times: number[] = [];
    for (let t = first; t < last - 0.5; t += 1) times.push(t);
    times.push(last);
    const shift = await offset(base, path.join(dir, "clock"));
    rmSync(pictures, { recursive: true, force: true });
    mkdirSync(pictures, { recursive: true });
    const shots = times.map(
      (t) => `${(t + shift).toFixed(3)}:${path.join(pictures, `${t.toFixed(1)}s.png`)}`,
    );
    args = [`--screenshot-at=${shots.join(",")}`];
    console.log(`Replaying with pictures from ${first.toFixed(1)} to ${last.toFixed(1)} s...`);
  } else {
    console.log(`Replaying ${end.toFixed(1)} s...`);
  }
  const now = await replayHunt({
    hunt: folder,
    dir,
    checks: makeChecks(),
    graphics: values.pictures,
    args,
    // A little past the last picture, so it's taken.
    until: to === undefined ? undefined : to + 0.5,
  });
  if (values.pictures) {
    console.log(`${readdirSync(pictures).length} pictures, named by the hunt's time: ${pictures}`);
  }
  const was = result.failure;
  // A replay doesn't look where the hunter is.
  if (was && now && same(was, now)) now.place = was.place;
  if (now) console.log(`Replay: ${describe(now, symbols)}`);
  if (was && now && same(was, now)) console.log("The same failure came back.");
  else if (was && !now && to !== undefined && to < was.time) {
    console.log(`Stopped at ${to} s, before the failure at ${was.time.toFixed(1)} s.`);
  } else if (was)
    console.log(`It did NOT come back the same; the hunt's: ${describe(was, symbols)}`);
  else if (!now) console.log("The hunt found no failure, and neither did the replay.");
  return now ? 1 : 0;
}

async function main(argv: string[]): Promise<number> {
  if (TOUR_COMMANDS.includes(argv[0]!)) return tourMain(argv);
  if (argv[0] === "party") return partyMain(argv);
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw badOption(error);
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (command === "replay" ? rest.length !== 1 : rest.length) {
    throw new Usage(
      command === "replay" ? "Replay takes one hunt folder." : `Unexpected ${rest[0]}.`,
    );
  }
  switch (command) {
    case "list":
      for (const bot of BOTS) console.log(`${bot.name.padEnd(12)} ${bot.about}`);
      return 0;
    case "prepare": {
      const whetstone = values.whetstone ? typed(values.whetstone) : OWN;
      if (!existsSync(path.join(whetstone, "src/run.ts"))) {
        throw new Usage(`${whetstone} isn't a packages/whetstone folder.`);
      }
      const dir = values.dir ? typed(values.dir) : defaultDir(whetstone);
      await build(dir, whetstone);
      console.log(`Ready: ${dir}`);
      return 0;
    }
    case "run":
      return run(values);
    case "replay":
      return replay(typed(rest[0]!), values);
    case undefined:
      console.log(USAGE);
      return 0;
    default:
      throw new Usage(
        `There's no command ${command}; it's list, prepare, run, replay, party, ${TOUR_COMMANDS.join(", ")}.`,
      );
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Usage ? error.message : error);
  process.exitCode = 2;
}
