/** Many hunts, a few at a time: every bot with every seed. */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { failureOf, runHunt, type Base, type HuntResult } from "./hunt.js";
import { FLAT_OUT, takeRoom } from "./room.js";
import { nameAddress, type Symbols } from "./symbols.js";
import type { Bot, Check, Failure } from "./types.js";

export interface BatchOptions {
  base: Base;
  dir: string;
  bots: Bot[];
  seeds: number[];
  seconds: number;
  /** The village quest to take each time, by ID; otherwise random ones. */
  quest?: number;
  /** Hunts at once. */
  jobs: number;
  /** A hunt's own checks: they keep state. */
  makeChecks: () => Check[];
  onResult?: (result: HuntResult, dir: string) => void;
  /** A `Date.now()` deadline: no hunt starts after it. */
  until?: number;
  /** Keep clean hunts' inputs too, to replay them. */
  keep?: boolean;
}

export function huntFolder(dir: string, bot: string | Bot, seed: number): string {
  return path.join(dir, `${typeof bot === "string" ? bot : bot.name}-${seed}`);
}

/**
 * The blob's function a crash was in, or failing that last called from. The
 * town bank's count only in town: a quest's own code is at their addresses.
 */
export function crashSite({ pc, ra, place }: Failure, prepared: string): string | undefined {
  const file = path.join(prepared, "symbols.json");
  if (!existsSync(file)) return undefined;
  const symbols = JSON.parse(readFileSync(file, "utf8")) as Symbols;
  for (const at of [pc, ra]) {
    if (at == null) continue;
    const ours =
      (at >= symbols.base && at < symbols.end) ||
      (place === "town" && symbols.functions.some((f) => at >= f.at && at < f.at + f.size));
    if (ours) return nameAddress(at, symbols, place).replace(/\+0x[0-9a-f]+/, "");
  }
  return undefined;
}

async function hunt(options: BatchOptions, bot: Bot, seed: number): Promise<HuntResult> {
  const { base, seconds, quest } = options;
  const dir = huntFolder(options.dir, bot, seed);
  // An earlier run of the same hunt: its savestate would pass for this one's.
  rmSync(dir, { recursive: true, force: true });
  let result: HuntResult;
  try {
    const checks = options.makeChecks();
    result = await runHunt({ dir, base, bot, seed, seconds, quest, checks });
  } catch (error) {
    // It never got going. A crash on loading is still a find.
    const failure = failureOf(error, 0);
    const botError = failure ? null : `didn't start: ${(error as Error).stack ?? String(error)}`;
    const played = 0;
    result = { bot: bot.name, seed, seconds, quest, base, played, areas: [], failure, botError };
    mkdirSync(dir, { recursive: true });
    rmSync(path.join(dir, "memstick"), { recursive: true, force: true });
    writeFileSync(path.join(dir, "hunt.json"), JSON.stringify(result, null, 2) + "\n");
  }
  if (result.failure?.check === "crash") {
    const where = crashSite(result.failure, path.dirname(base.iso));
    if (where) {
      result.failure.where = where;
      writeFileSync(path.join(dir, "hunt.json"), JSON.stringify(result, null, 2) + "\n");
    }
  }
  // Nights of clean hunts add up.
  if (!result.failure && !result.botError && !options.keep) {
    for (const name of readdirSync(dir)) {
      if (name !== "hunt.json" && name !== "hunt.log")
        rmSync(path.join(dir, name), { recursive: true, force: true });
    }
  }
  return result;
}

export async function runBatch(options: BatchOptions): Promise<HuntResult[]> {
  // Seed by seed, so a batch cut short by its deadline has tried every bot.
  const queue = options.seeds.flatMap((seed) => options.bots.map((bot) => ({ bot, seed })));
  const results: HuntResult[] = [];
  let next = 0;
  const worker = async () => {
    while (next < queue.length && Date.now() < (options.until ?? Infinity)) {
      const at = next++;
      const { bot, seed } = queue[at]!;
      // A hunt at a time, so that a long batch lets others in between.
      const room = await takeRoom(FLAT_OUT);
      const result = await hunt(options, bot, seed).finally(room.release);
      results[at] = result;
      options.onResult?.(result, huntFolder(options.dir, bot, seed));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, options.jobs) }, worker));
  return results;
}
