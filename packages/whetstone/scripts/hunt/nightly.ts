/**
 * A night's hunting of origin/main: `tsx scripts/hunt/nightly.ts [--hours 3]
 * [--jobs 4] [--seconds 600] [--quiet]`, run by launchd (`nightly-install.ts`)
 * or by hand. It fetches main into a worktree of its own, builds it, runs
 * every bot with the night's seeds until the deadline, replays each new
 * failure twice and writes report.md, with a notification if something is new.
 *
 * `--base <prepared folder>` hunts a build already made, with no fetch, and
 * `--home <folder>` keeps everything somewhere else, both for trying it out.
 */
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import type { Base, HuntResult } from "./hunt.js";

export const HOME = path.join(homedir(), ".config/mhfu/hunts");
export const checkoutIn = (home: string) => path.join(home, "checkout");
const KEEP_DAYS = 14;
const FREE_NEEDED = 5e9;
/** A night's folder: its date, and a number for another run that day. */
const NIGHT = /^(\d{4}-\d{2}-\d{2})(-\d+)?$/;
const DAY = 86_400_000;

export function dateOf(now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** The night's seeds, from its date alone: new every night, and the same again if asked. */
export function nightSeeds(date: string, count: number): number[] {
  const first = (Date.parse(date) / DAY) * 10_000;
  return Array.from({ length: count }, (_, k) => first + k);
}

/** The folders of nights more than `days` old; anything not a night is left alone. */
export function staleNights(names: string[], today: string, days = KEEP_DAYS): string[] {
  const oldest = Date.parse(today) - days * DAY;
  return names.filter((name) => {
    const date = NIGHT.exec(name)?.[1];
    return date !== undefined && Date.parse(date) < oldest;
  });
}

/** A name for tonight's folder that isn't taken. */
export function nightName(taken: string[], date: string): string {
  let name = date;
  for (let k = 2; taken.includes(name); k++) name = `${date}-${k}`;
  return name;
}

/** Every failure ever seen, by its signature. */
export type Known = Record<string, { build: string; date: string }>;

/** `known` with tonight's signatures added, and those that weren't in it. */
export function addKnown(
  known: Known,
  signatures: string[],
  build: string,
  date: string,
): { known: Known; fresh: string[] } {
  const fresh = [...new Set(signatures)].filter((s) => !Object.hasOwn(known, s));
  const added = Object.fromEntries(fresh.map((s) => [s, { build, date }]));
  return { known: { ...known, ...added }, fresh };
}

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
}

/** The repository these scripts are in: the main checkout, or a worktree of it. */
export const repository = () => git(import.meta.dirname, "rev-parse", "--show-toplevel");

export const fetchMain = (repo: string) => void git(repo, "fetch", "origin", "main");

/** Puts the hunts' own worktree at origin/main, with its packages installed. */
export function updateCheckout(repo: string, checkout: string): void {
  fetchMain(repo);
  if (existsSync(path.join(checkout, ".git"))) {
    git(checkout, "checkout", "--force", "--detach", "origin/main");
  } else {
    // A checkout deleted by hand is still on git's list.
    git(repo, "worktree", "prune");
    git(repo, "worktree", "add", "--detach", checkout, "origin/main");
  }
  // CI: pnpm never stops to ask a question nobody is there to answer.
  const env = { ...process.env, CI: "true" };
  const install = (...flags: string[]) =>
    execFileSync("pnpm", ["install", ...flags], { cwd: checkout, env, stdio: "inherit" });
  try {
    install("--offline", "--frozen-lockfile");
  } catch {
    install("--no-frozen-lockfile");
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Takes the lock, or says who has it; a dead run's lock is taken over. */
export function lock(file: string): () => void {
  for (let tries = 0; ; tries++) {
    try {
      writeFileSync(file, String(process.pid), { flag: "wx" });
      return () => rmSync(file, { force: true });
    } catch (error) {
      if (tries) throw error;
      const pid = Number(readFileSync(file, "utf8"));
      if (pid > 0 && alive(pid))
        throw new Error(`A hunt is already running (process ${pid}).`, { cause: error });
      rmSync(file, { force: true });
    }
  }
}

function notify(title: string, message: string): void {
  // Passed as arguments, so nothing in them is read as script.
  execFileSync("osascript", [
    "-e",
    "on run argv",
    "-e",
    "display notification (item 1 of argv) with title (item 2 of argv)",
    "-e",
    "end run",
    message,
    title,
  ]);
}

const OPTIONS = {
  hours: { type: "string", default: "3" },
  jobs: { type: "string", default: "4" },
  seconds: { type: "string", default: "600" },
  base: { type: "string" },
  home: { type: "string" },
  quiet: { type: "boolean" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

function positive(values: Values, name: "hours" | "jobs" | "seconds"): number {
  const value = Number(values[name]);
  if (!(value > 0)) throw new Error(`--${name} takes a number above 0.`);
  return value;
}

/** The hunting itself, in the process started under caffeinate. */
async function hunt(values: Values, home: string, whetstone: string): Promise<void> {
  const { crashSite, runBatch, huntFolder } = await import("./batch.js");
  const { signature, renderReport } = await import("./report.js");
  const { BOTS } = await import("./bots/index.js");
  const { makeChecks } = await import("./checks/index.js");
  const { replayHunt } = await import("./hunt.js");
  const { prepare } = await import("./prepare.js");

  const until = Date.now() + positive(values, "hours") * 3_600_000;
  const jobs = Math.floor(positive(values, "jobs"));
  const seconds = positive(values, "seconds");
  const date = dateOf(new Date());
  const nights = path.join(home, "nightly");
  mkdirSync(nights, { recursive: true });
  for (const name of staleNights(readdirSync(nights), date)) {
    rmSync(path.join(nights, name), { recursive: true, force: true });
  }
  // A night cut off (the Mac shut down) leaves its disc behind.
  for (const name of readdirSync(nights).filter((n) => NIGHT.test(n))) {
    rmSync(path.join(nights, name, "base/whetstone.iso"), { force: true });
  }
  const { bavail, bsize } = statfsSync(home);
  if (bavail * bsize < FREE_NEEDED) {
    throw new Error(`Less than ${FREE_NEEDED / 1e9} GB is free: not hunting tonight.`);
  }

  const name = nightName(readdirSync(nights), date);
  const night = path.join(nights, name);
  mkdirSync(night);
  const build = git(whetstone, "rev-parse", "--short", "HEAD");
  const given = values.base ? path.resolve(values.base) : undefined;
  const ownDisc = given ? undefined : path.join(night, "base/whetstone.iso");
  /** Failures' replays need the disc: the next night removes it. */
  let keepDisc = false;
  const removeDisc = () => ownDisc && !keepDisc && rmSync(ownDisc, { force: true });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      // Emulators stopped mid-step would sit there for ever.
      try {
        execFileSync("/usr/bin/pkill", ["-KILL", "-P", String(process.pid)]);
      } catch {
        // None were running.
      }
      removeDisc();
      process.exit(1);
    });
  }
  try {
    const base: Base = await prepare(given ?? path.join(night, "base"), whetstone);
    // More seeds than a night gets through: the deadline ends it.
    const results = await runBatch({
      base,
      dir: night,
      bots: BOTS,
      seeds: nightSeeds(date, 10_000),
      seconds,
      jobs,
      makeChecks,
      until,
      onResult: (r: HuntResult) =>
        console.log(`${r.bot} ${r.seed}: ${r.failure?.check ?? (r.botError ? "bot error" : "ok")}`),
    });

    const file = path.join(home, "known.json");
    const before: Known = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Known) : {};
    const found = results.flatMap((r) =>
      r.failure ? [{ result: r, signature: signature(r.failure, r.bot) }] : [],
    );
    const { known, fresh } = addKnown(
      before,
      found.map((f) => f.signature),
      build,
      date,
    );
    const folder = (r: HuntResult) => huntFolder(night, r.bot, r.seed);
    const report = renderReport({ build, results, known: new Set(Object.keys(before)), folder });

    const lines: string[] = [];
    for (const sig of fresh) {
      const { result } = found.find((f) => f.signature === sig)!;
      let back = 0;
      let note = "";
      try {
        for (const k of [1, 2]) {
          const again = await replayHunt({
            hunt: folder(result),
            dir: path.join(folder(result), `replay-${k}`),
            checks: makeChecks(),
          });
          // A replay doesn't look where the hunter is: where it was in the hunt.
          if (again) again.place = result.failure?.place;
          if (again?.check === "crash") again.where = crashSite(again, path.dirname(base.iso));
          if (again && signature(again, result.bot) === sig) back++;
        }
      } catch (error) {
        note = ` (replay failed: ${(error as Error).message})`;
      }
      if (back || note) keepDisc = true;
      const verdict = back === 2 ? "repeatable" : "NOT repeatable";
      lines.push(`- ${verdict}, ${back}/2: ${sig}${note}\n  ${folder(result)}`);
    }
    const replays = lines.length ? `\n## New tonight, replayed\n\n${lines.join("\n")}\n` : "";
    writeFileSync(path.join(night, "report.md"), report + replays);
    // Only once the report is out, so a night that dies reports them again.
    writeFileSync(`${file}.new`, JSON.stringify(known, null, 2) + "\n");
    renameSync(`${file}.new`, file);
    console.log(`${results.length} hunts, ${fresh.length} new: ${path.join(night, "report.md")}`);
    if (fresh.length && !values.quiet) {
      notify("Whetstone hunt", `${fresh.length} new failure(s) in ${build}. See nightly/${name}.`);
    }
  } finally {
    removeDisc();
  }
}

/**
 * The outer run: takes the lock, updates the checkout and starts the hunt
 * from it, niced, with caffeinate holding the Mac awake.
 */
async function start(argv: string[], values: Values, home: string): Promise<number> {
  mkdirSync(home, { recursive: true });
  const unlock = lock(path.join(home, "lock"));
  try {
    const own = path.resolve(import.meta.dirname, "../..");
    let target = own;
    if (!values.base) {
      updateCheckout(repository(), checkoutIn(home));
      target = path.join(checkoutIn(home), "packages/whetstone");
    }
    // The checkout's own scripts hunt it, once it has them.
    const theirs = path.join(target, "scripts/hunt/nightly.ts");
    const from = existsSync(theirs) ? target : own;
    const script = path.join(from, "scripts/hunt/nightly.ts");
    // Keeps the Mac awake for as long as this process lives.
    spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" }).unref();
    const child = spawn(
      "/usr/bin/nice",
      ["-n", "10", process.execPath, "--import", "tsx", script, ...argv],
      { cwd: from, stdio: "inherit", env: { ...process.env, HUNT_WHETSTONE: target } },
    );
    const stop = () => void child.kill("SIGTERM");
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    unlock();
  }
}

async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({ args: argv, options: OPTIONS });
  for (const name of ["hours", "jobs", "seconds"] as const) positive(values, name);
  const home = values.home ? path.resolve(values.home) : HOME;
  const whetstone = process.env.HUNT_WHETSTONE;
  if (!whetstone) return start(argv, values, home);
  await hunt(values, home, whetstone);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(`${new Date().toISOString()}  ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
