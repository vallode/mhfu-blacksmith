/**
 * The builds a tour is taken of, each in a folder named for its own source, so
 * a change is always built anew and the same source never twice. Every checkout
 * on the machine shares them, side by side: locks.ts keeps them apart.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync } from "node:fs";
import path from "node:path";
import type { Base } from "../hunt.js";
import { variant } from "../layout.js";
import { locked, tryLock } from "../locks.js";
import { prepare } from "../prepare.js";
import { TOURS } from "../room.js";
import { BUILDS, keepBuild, prune } from "./keep.js";

export const OWN = path.resolve(import.meta.dirname, "../../..");
/** This checkout's name among the others: its folder's. */
export const CHECKOUT = path.basename(path.resolve(OWN, "../.."));
/** The lock in an output folder, held by the run that writes there. */
const RUNNING = "running.lock";
/** What a disc is made of, from a checkout's packages folder. */
const SOURCES = ["whetstone/src", "mhfu-extract/src"];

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
  // The same source makes another disc of each game, and another savestate of each save.
  hash.update(variant());
  return hash.digest("hex").slice(0, 12);
}

/** The build of the checkout whose packages/whetstone this is, made if need be. */
export async function buildOf(whetstone: string): Promise<Build> {
  const dir = path.join(BUILDS, keyOf(whetstone));
  await keepBuild(dir);
  mkdirSync(dir, { recursive: true });
  utimesSync(dir, new Date(), new Date());
  prune();
  return { dir, base: await prepare(dir, whetstone) };
}

/** The build of a commit, from the one checkout kept for that. */
export async function buildAt(ref: string): Promise<Build> {
  return locked(
    path.join(BUILDS, "checkout.lock"),
    'Waiting: another hunt is building its "before".',
    () => buildOf(checkoutOf(ref)),
  );
}

/** Runs `work` while no other run takes pictures of the build: they're kept in its folder. */
export function withPictures<T>({ dir }: Build, work: () => Promise<T>): Promise<T> {
  return locked(
    path.join(dir, "pictures.lock"),
    "Waiting: another hunt is taking pictures of the same build.",
    work,
  );
}

/**
 * A folder for what a run leaves, emptied, in this checkout's own part of
 * TOURS: `name`, or `name-2` while another run of this checkout is in that.
 */
export function outputFolder(kind: string, name: string, home = TOURS): string {
  for (let k = 1; ; k++) {
    const dir = path.join(home, kind, CHECKOUT, k > 1 ? `${name}-${k}` : name);
    // For as long as this process runs.
    if (!tryLock(path.join(dir, RUNNING))) continue;
    for (const old of readdirSync(dir))
      if (old !== RUNNING) rmSync(path.join(dir, old), { recursive: true, force: true });
    return dir;
  }
}

/** The commit this branch left main at. */
export function branchPoint(): string {
  return git(OWN, "merge-base", "HEAD", "origin/main");
}

/**
 * A checkout of `ref` to build "before" from, its packages installed: one
 * worktree, moved from commit to commit. Gives its packages/whetstone.
 */
function checkoutOf(ref: string): string {
  const commit = git(OWN, "rev-parse", "--verify", `${ref}^{commit}`);
  const checkout = path.join(BUILDS, "checkout");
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
