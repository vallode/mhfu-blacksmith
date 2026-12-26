/**
 * The builds a tour is taken of, each in a folder named for its own source, so
 * a change is always built anew and the same source never twice.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Base } from "../hunt.js";
import { GAME } from "../layout.js";
import { prepare } from "../prepare.js";

export const TOURS = path.join(homedir(), ".config/mhfu/tour");
export const OWN = path.resolve(import.meta.dirname, "../../..");
/** What a disc is made of, from a checkout's packages folder. */
const SOURCES = ["whetstone/src", "mhfu-extract/src"];
/** Builds kept, the last used first: each takes a disc's changes and its savestates. */
const KEEP = 4;

export interface Build {
  dir: string;
  base: Base;
}

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 1 << 26 }).trim();

function keyOf(whetstone: string): string {
  const packages = path.dirname(whetstone);
  const files = git(packages, "ls-files", "-co", "--exclude-standard", "--", ...SOURCES);
  const hash = createHash("sha256");
  for (const file of [...new Set(files.split("\n"))].sort()) {
    const full = path.join(packages, file);
    if (existsSync(full)) hash.update(`${file}\0`).update(readFileSync(full));
  }
  // The same source makes another disc of each game.
  if (GAME !== "eu") hash.update(GAME);
  return hash.digest("hex").slice(0, 12);
}

function prune(): void {
  const builds = readdirSync(TOURS)
    .filter((name) => /^[0-9a-f]{12}$/.test(name))
    .map((name) => ({
      dir: path.join(TOURS, name),
      used: statSync(path.join(TOURS, name)).mtimeMs,
    }))
    .sort((a, b) => b.used - a.used);
  for (const { dir } of builds.slice(KEEP)) rmSync(dir, { recursive: true, force: true });
}

/** The build of the checkout whose packages/whetstone this is, made if need be. */
export async function buildOf(whetstone: string): Promise<Build> {
  const dir = path.join(TOURS, keyOf(whetstone));
  mkdirSync(dir, { recursive: true });
  utimesSync(dir, new Date(), new Date());
  prune();
  return { dir, base: await prepare(dir, whetstone) };
}

/**
 * Waits until no other `hunt` on this machine takes pictures: they'd move the
 * one checkout and write the same builds. Held until this process ends.
 */
export async function takeTurn(): Promise<void> {
  const lock = path.join(TOURS, "lock");
  mkdirSync(TOURS, { recursive: true });
  for (let told = false; ; await sleep(1000)) {
    try {
      writeFileSync(lock, `${process.pid}`, { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let holder = 0;
    try {
      holder = Number(readFileSync(lock, "utf8"));
      if (holder) process.kill(holder, 0);
    } catch {
      // Let go of meanwhile, or by a process that was killed.
      rmSync(lock, { force: true });
      continue;
    }
    if (!told) console.log(`Waiting for another hunt's pictures (process ${holder}).`);
    told = true;
  }
  process.once("exit", () => rmSync(lock, { force: true }));
}

/** The commit this branch left main at. */
export function branchPoint(): string {
  return git(OWN, "merge-base", "HEAD", "origin/main");
}

/**
 * A checkout of `ref` to build "before" from, its packages installed: one
 * worktree, moved from commit to commit. Gives its packages/whetstone.
 */
export function checkoutOf(ref: string): string {
  const commit = git(OWN, "rev-parse", "--verify", `${ref}^{commit}`);
  const checkout = path.join(TOURS, "checkout");
  const whetstone = path.join(checkout, "packages/whetstone");
  if (existsSync(path.join(checkout, ".git"))) {
    if (git(checkout, "rev-parse", "HEAD") === commit) return whetstone;
    git(checkout, "checkout", "--force", "--detach", commit);
  } else {
    git(OWN, "worktree", "prune");
    git(OWN, "worktree", "add", "--detach", checkout, commit);
  }
  const install = (...flags: string[]) =>
    execFileSync("pnpm", ["install", "--frozen-lockfile", ...flags], {
      cwd: checkout,
      // CI: pnpm never stops to ask a question nobody is there to answer.
      env: { ...process.env, CI: "true" },
      stdio: ["ignore", "ignore", "inherit"],
    });
  try {
    install("--offline");
  } catch {
    install();
  }
  return whetstone;
}
