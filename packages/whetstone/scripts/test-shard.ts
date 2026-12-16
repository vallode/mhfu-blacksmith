/**
 * Prints the test files of one CI shard, `tsx scripts/test-shard.ts 2/4`,
 * one a line, for `tsx --test`. Every file is in exactly one shard.
 *
 * Node's own `--test-shard` deals files out by name, which puts several of
 * the slow pact and perks files in one shard. This hands the slowest file
 * to the shard with the least so far instead, from the seconds below (each
 * run alone on an M-series Mac, 2026-12-16); a file not listed counts as
 * one second. A new slow file only unbalances the shards, so add it here
 * when CI's shards drift apart.
 */
import { readdirSync } from "node:fs";

const SECONDS: Record<string, number> = {
  "perks.test.ts": 22,
  "pact-kinds.test.ts": 22,
  "pact.test.ts": 18.2,
  "pact-pool.test.ts": 16.6,
  "pact-perks.test.ts": 14.6,
  "pact-added.test.ts": 5.3,
  "pact-infest.test.ts": 4.4,
  "perks-gates.test.ts": 4.2,
  "wounds.test.ts": 3.8,
  "pact-thirst.test.ts": 3.2,
  "pact-rest.test.ts": 3,
  "pact-vote.test.ts": 2.3,
  "weapon-tree.test.ts": 2,
};

const match = /^(\d+)\/(\d+)$/.exec(process.argv[2] ?? "");
const index = Number(match?.[1]);
const count = Number(match?.[2]);
if (!match || index < 1 || index > count) {
  console.error("usage: tsx scripts/test-shard.ts <index>/<count>, as 1/4");
  process.exit(1);
}

const dir = new URL("../test/", import.meta.url);
const files = readdirSync(dir)
  .filter((name) => name.endsWith(".test.ts"))
  .sort()
  .map((name) => ({ name, seconds: SECONDS[name] ?? 1 }))
  .sort((a, b) => b.seconds - a.seconds);

const shards = Array.from({ length: count }, () => ({ seconds: 0, names: [] as string[] }));
for (const file of files) {
  const least = shards.reduce((a, b) => (b.seconds < a.seconds ? b : a));
  least.seconds += file.seconds;
  least.names.push(file.name);
}

for (const name of shards[index - 1]!.names.sort()) console.log(`test/${name}`);
