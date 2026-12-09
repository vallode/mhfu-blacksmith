#!/usr/bin/env node
// Checks that this checkout makes the same discs as another commit, byte for
// byte, for refactors of Whetstone. Both make the disc players get, Whetstone's
// defaults, from each of your own disc images, and the hashes are compared;
// --all makes every disc of packages/randomfu/scripts/disc-hashes.ts instead
// (each mod alone, everything on and off, randomfu's presets on two seeds). No
// disc is written. It also fails if one of this checkout's discs with the
// defaults leaves something out, or any of its discs has something that didn't
// fit or, from a FUComplete disc, changes a word FUComplete's loader rewrites.
//
// A change meant to alter discs can't pass that comparison: --fit makes only
// the discs with the defaults (and with --all, with everything on), in this
// checkout alone, and checks that each is made, with nothing left out.
//
//   pnpm check:discs                     against the commit this branch left origin/main at
//   pnpm check:discs --against <ref>     against another commit
//   pnpm check:discs --only <text>       only the discs with <text> in their name
//   pnpm check:discs <disc.iso>...       these discs
//   pnpm check:discs --fit               only that everything still fits
//   pnpm check:discs --all               every setting's discs, and randomfu's, not only the defaults
//
// Uncommitted changes count. Without discs named, MHFU_DISCS is a folder of
// them, or else the folder the unpacked disc came from is (pnpm link:cache).
// The other commit's hashes are kept in the repository's .git/disc-hashes, which
// every worktree shares. Only one run goes at a time on a machine: a second,
// in this worktree or another, waits for the first (.git/disc-check.lock).
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = "packages/randomfu/scripts/disc-hashes.ts";
const MANIFEST = path.join(root, "packages/mhfu-extract/.cache/mhfu/manifest.json");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    against: { type: "string" },
    fit: { type: "boolean", default: false },
    all: { type: "boolean", default: false },
    only: { type: "string", default: "" },
  },
});

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function fail(message) {
  console.error(message);
  process.exit(2);
}

function findDiscs() {
  if (positionals.length) return positionals.map((disc) => path.resolve(disc));
  let dir = process.env.MHFU_DISCS;
  if (!dir && existsSync(MANIFEST)) {
    dir = path.dirname(JSON.parse(readFileSync(MANIFEST, "utf8")).isoPath);
  }
  if (!dir) fail("No discs: name them, set MHFU_DISCS to their folder, or run pnpm link:cache.");
  dir = path.resolve(dir);
  return readdirSync(dir)
    .filter((name) => /\.iso$/i.test(name))
    .sort()
    .map((name) => path.join(dir, name));
}

/** The hashing processes running, at most one a core, and what waits for a place. */
const running = new Set();
const waiting = [];
const places = Math.max(1, availableParallelism() - 1);
/**
 * How many processes share one checkout's discs from one disc image, set once
 * it's known how many of those there are: enough that every core has work
 * until the end, however unevenly the discs divide.
 */
let shards = 1;

/** One process's share (`--shard`) of the discs the script in `checkout` makes from `disc`. */
async function hashShard(checkout, disc, shard) {
  while (running.size >= places) await new Promise((resolve) => waiting.push(resolve));
  const cwd = path.join(checkout, "packages/randomfu");
  const args = ["--import", "tsx", "scripts/disc-hashes.ts", disc, "--only", values.only];
  args.push("--shard", `${shard}/${shards}`);
  if (values.fit) args.push("--fit");
  if (values.all) args.push("--all");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, stdio: ["ignore", "pipe", "inherit"] });
    running.add(child);
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (out += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      running.delete(child);
      waiting.shift()?.();
      if (code === 0) resolve(Object.entries(JSON.parse(out)));
      else reject(new Error(`${SCRIPT} failed on ${disc} in ${checkout}`));
    });
  });
}

/** The hashes of every disc the script in `checkout` makes from `disc`, in the script's order. */
async function hashDiscs(checkout, disc) {
  const parts = await Promise.all(
    Array.from({ length: shards }, (_, shard) => hashShard(checkout, disc, shard)),
  );
  // Shard k has every nth disc from the kth, so taking one from each in turn is the order.
  const all = {};
  for (let k = 0; parts.some((part) => k < part.length); k++) {
    for (const part of parts) if (k < part.length) all[part[k][0]] = part[k][1];
  }
  return all;
}

/** `commit`'s packages in `dir`, installed, with this checkout's hash script. */
function checkOut(commit, dir) {
  const files = ["packages", "data", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"];
  const archive = execFileSync(
    "git",
    ["archive", commit, "--", ...files, ":(glob)apps/*/package.json"],
    { cwd: root, maxBuffer: 1024 ** 3 },
  );
  execFileSync("tar", ["-xf", "-", "-C", dir], { input: archive });
  execFileSync(
    "pnpm",
    ["install", "--frozen-lockfile", "--prefer-offline", "--filter", "randomfu..."],
    // pnpm prints its errors to stdout.
    { cwd: dir, stdio: ["ignore", process.stderr, "inherit"] },
  );
  mkdirSync(path.dirname(path.join(dir, SCRIPT)), { recursive: true });
  writeFileSync(path.join(dir, SCRIPT), readFileSync(path.join(root, SCRIPT)));
}

/** A disc's `dropped` lines: what it left out, and the words FUComplete's loader would rewrite. */
function reportLeftOut(disc, name, { dropped }) {
  const clash = (line) => /FUComplete rewrites words/.test(line);
  const groups = [
    ["left out", dropped.filter((line) => !clash(line))],
    ["rewritten by FUComplete as it loads", dropped.filter(clash)],
  ].filter(([, lines]) => lines.length > 0);
  console.log(
    `${path.basename(disc)}\n${groups.map(([what, lines]) => `  ${name}: ${what}\n    ${lines.join("\n    ")}`).join("\n")}`,
  );
}

/** This checkout's discs alone: each must be made, with nothing left out. */
async function checkFit() {
  const results = await Promise.all(
    discs.map(async (disc) => ({ disc, made: await hashDiscs(root, disc) })),
  );
  console.error("");
  let checked = 0;
  let wrong = 0;
  for (const { disc, made } of results) {
    for (const [name, result] of Object.entries(made)) {
      checked++;
      if (result.dropped) reportLeftOut(disc, name, result);
      else if (result.disc.startsWith("error: ")) {
        console.log(`${path.basename(disc)}\n  ${name}: no disc, ${result.disc}`);
      } else continue;
      wrong++;
    }
  }
  if (!checked) fail(`No disc has "${values.only}" in its name.`);
  console.log(
    wrong
      ? `${wrong} of ${checked} aren't made, or leave out what they shouldn't.`
      : `All ${checked} discs are made, with nothing left out.`,
  );
  return wrong ? 1 : 0;
}

/**
 * One run at a time on this machine, in whichever worktree: a run takes every
 * core, so two at once take longer than one after the other, and several
 * starve each other. The lock is a folder in the repository's .git, which
 * every worktree shares, holding the pid of the run that has it; a run that
 * finds it taken waits its turn, and takes over a lock whose run is gone.
 */
function waitForTurn() {
  const lock = path.resolve(root, git("rev-parse", "--git-common-dir"), "disc-check.lock");
  const pidFile = path.join(lock, "pid");
  const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  /** The pid of the run holding the lock, 0 if that run is gone, or null while it's being taken. */
  const holder = () => {
    let pid;
    try {
      pid = Number(readFileSync(pidFile, "utf8"));
    } catch {
      // Between its mkdir and its pid: taken, unless it has been that way too long.
      try {
        return Date.now() - statSync(lock).mtimeMs > 10_000 ? 0 : null;
      } catch {
        return null;
      }
    }
    try {
      process.kill(pid, 0);
      return pid;
    } catch (error) {
      return error.code === "EPERM" ? pid : 0;
    }
  };
  let told = 0;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const pid = holder();
    if (pid === 0) {
      rmSync(lock, { recursive: true, force: true });
      continue;
    }
    if (pid && pid !== told) {
      console.error(`Waiting for another check:discs to finish (pid ${pid})...`);
      told = pid;
    }
    sleep(2000);
  }
  writeFileSync(pidFile, String(process.pid));
  process.on("exit", () => rmSync(lock, { recursive: true, force: true }));
}

const discs = findDiscs();
if (!discs.length) fail("No disc images (.iso) found.");
if (values.fit && values.against) {
  fail("--fit compares with no other commit, so it takes no --against.");
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(1));
process.on("exit", () => {
  for (const child of running) child.kill("SIGKILL");
});
waitForTurn();
/**
 * Sets `shards` for `jobs` checkouts' discs to make: about two processes' work
 * a core with --all, and one process each without it, for the one disc it makes.
 */
const shardFor = (jobs) => (shards = values.all ? Math.max(1, Math.ceil((2 * places) / jobs)) : 1);
if (values.fit) {
  shardFor(discs.length);
  process.exit(await checkFit());
}
const commit = git(
  "rev-parse",
  "--verify",
  `${values.against ?? git("merge-base", "HEAD", "origin/main")}^{commit}`,
);

const cache = path.resolve(root, git("rev-parse", "--git-common-dir"), "disc-hashes");
const cacheFile = (disc) => {
  const { size, mtimeMs } = statSync(disc);
  const key = JSON.stringify([
    commit,
    readFileSync(path.join(root, SCRIPT), "utf8"),
    values.only,
    values.all,
    disc,
    size,
    mtimeMs,
  ]);
  return path.join(cache, `${createHash("sha256").update(key).digest("hex")}.json`);
};

const work = mkdtempSync(path.join(tmpdir(), "check-discs-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));

console.error(`Comparing with ${git("log", "-1", "--format=%h %s", commit)}`);
for (const disc of discs) console.error(`  ${path.basename(disc)}`);
const uncached = discs.filter((disc) => !existsSync(cacheFile(disc)));
if (uncached.length) checkOut(commit, work);
shardFor(discs.length + uncached.length);

/** The other commit's hashes, kept as soon as they're made. */
async function hashBefore(disc) {
  const file = cacheFile(disc);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const before = await hashDiscs(work, disc);
  mkdirSync(cache, { recursive: true });
  // Other worktrees' runs read this folder, so a file appears there whole.
  writeFileSync(`${file}.${process.pid}`, JSON.stringify(before));
  renameSync(`${file}.${process.pid}`, file);
  return before;
}

const results = await Promise.all(
  discs.map(async (disc) => {
    const [before, after] = await Promise.all([hashBefore(disc), hashDiscs(root, disc)]);
    return { disc, before, after };
  }),
);
console.error("");

let checked = 0;
let differ = 0;
let failed = 0;
let incomplete = 0;
for (const { disc, before, after } of results) {
  const lines = [];
  for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
    checked++;
    const [a, b] = [before[name], after[name]];
    if (b?.dropped) {
      incomplete++;
      reportLeftOut(disc, name, b);
    }
    if (!a) lines.push(`${name}: only here`);
    else if (!b) lines.push(`${name}: only in the other commit`);
    else if (a.disc !== b.disc) {
      lines.push(`${name}: the disc differs`);
      for (const [where, { disc: hash }] of [
        ["before", a],
        ["now", b],
      ]) {
        if (hash.startsWith("error: ")) lines.push(`  ${where}, ${hash}`);
      }
    } else if (a.log !== b.log) lines.push(`${name}: the same disc, but its log differs`);
    else if (a.disc.startsWith("error: ")) {
      failed++;
      console.log(`${path.basename(disc)}\n  ${name}: no disc from either, ${a.disc}`);
    }
  }
  if (!lines.length) continue;
  differ += lines.filter((line) => !line.startsWith("  ")).length;
  console.log(`${path.basename(disc)}\n${lines.map((line) => `  ${line}`).join("\n")}`);
}
if (!checked) fail(`No disc has "${values.only}" in its name.`);
if (failed) console.log(`${failed} of ${checked} couldn't be made, here or in the other commit.`);
console.log(
  differ
    ? `${differ} of ${checked} differ.`
    : `${failed ? "The other" : "All"} ${checked - failed} discs and their logs are the same.`,
);
if (incomplete) console.log(`${incomplete} of ${checked} leave out what they shouldn't.`);
process.exitCode = differ || incomplete ? 1 : 0;
