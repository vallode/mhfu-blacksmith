/**
 * The set builder's data as the site ships it: the generated /data bundles
 * (public/data, from scripts/generate-data.ts) run through the same builder
 * as the client. `pnpm test` generates the bundles before any test runs. For
 * test files run on their own, this generates them when they're missing or
 * older than what they're made from.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { EquipmentIds } from "../../src/lib/schema";
import { DATA_DIR, REPO_ROOT } from "../../src/lib/paths";
import type { SearchData } from "../../src/lib/set-search";
import { readSetSearchData } from "../../scripts/lib/set-data";

const outDir = path.join(process.cwd(), "public", "data");
const lock = path.join(outDir, ".lock");
/** A lock this old was left by a run that was stopped. */
const LOCK_MS = 60_000;

/** What the bundles are made from: the game data and the code that reads it. */
const SOURCES = [
  DATA_DIR,
  path.join(REPO_ROOT, "packages", "game-data", "src"),
  path.join("scripts", "generate-data.ts"),
  path.join("scripts", "lib"),
  path.join("src", "lib"),
];

const modified = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** The latest change to a file, or to anything in a directory. */
function newest(source: string): number {
  const inside = fs.statSync(source).isDirectory()
    ? fs.readdirSync(source, { recursive: true, encoding: "utf-8" })
    : [];
  return Math.max(modified(source), ...inside.map((f) => modified(path.join(source, f))));
}

/** Whether the bundles are newer than their sources: the generator writes the manifest last. */
const fresh = () =>
  modified(path.join(outDir, "data-manifest.json")) >= Math.max(...SOURCES.map(newest));

/** Test files run at once, so one generates the bundles and the others wait for it. */
function ensureBundles() {
  fs.mkdirSync(outDir, { recursive: true });
  while (!fresh()) {
    try {
      fs.mkdirSync(lock);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const since = modified(lock);
      if (since && Date.now() - since > LOCK_MS) fs.rmSync(lock, { recursive: true, force: true });
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      continue;
    }
    try {
      // Another may have finished between the check and the lock.
      if (fresh()) return;
      const script = path.join("scripts", "generate-data.ts");
      execFileSync(process.execPath, ["--import", "tsx", script, "--bundles"], { stdio: "ignore" });
      return;
    } finally {
      fs.rmSync(lock, { recursive: true, force: true });
    }
  }
}

let cached: { data: SearchData; ids: EquipmentIds } | null = null;

export function loadShippedSetData(): { data: SearchData; ids: EquipmentIds } {
  if (cached) return cached;
  ensureBundles();
  cached = readSetSearchData(outDir);
  return cached;
}
