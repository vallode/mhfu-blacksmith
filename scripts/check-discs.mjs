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
// every worktree shares.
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

/** The hashes of every disc the script in `checkout` makes from `disc`. */
async function hashDiscs(checkout, disc) {
  while (running.size >= places) await new Promise((resolve) => waiting.push(resolve));
  const cwd = path.join(checkout, "packages/randomfu");
  const args = ["--import", "tsx", "scripts/disc-hashes.ts", disc, "--only", values.only];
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
      if (code === 0) resolve(JSON.parse(out));
      else reject(new Error(`${SCRIPT} failed on ${disc} in ${checkout}`));
    });
  });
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

const discs = findDiscs();
if (!discs.length) fail("No disc images (.iso) found.");
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(1));
process.on("exit", () => {
  for (const child of running) child.kill("SIGKILL");
});
if (values.fit) {
  if (values.against) fail("--fit compares with no other commit, so it takes no --against.");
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
if (discs.some((disc) => !existsSync(cacheFile(disc)))) checkOut(commit, work);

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
