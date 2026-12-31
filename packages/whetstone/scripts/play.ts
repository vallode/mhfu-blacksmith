/**
 * Plays this checkout: builds its disc, Whetstone's defaults with uncommitted
 * changes in, and opens it in PPSSPP with your own save.
 *
 *   pnpm play              FUComplete
 *   pnpm play eu|jp        another game
 *   pnpm play --no-open    only builds it
 *
 * There's one disc a game, in ~/PSP/whetstone (MHFU_PLAY_DIR names another
 * folder), and each build takes the last one's place. A PPSSPP already running
 * would go on with the disc it has, so this waits for you to close it.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: { open: { type: "boolean", default: true } },
});
const game = positionals[0] ?? "fuc";

// layout.ts reads these as it loads. What a hunt left set isn't for playing.
for (const name of ["HUNT_TESTING", "HUNT_OFF"]) delete process.env[name];
process.env.HUNT_GAME = game;
const { buildDisc } = await import("./hunt/disc.js");

const folder = process.env.MHFU_PLAY_DIR ?? path.join(homedir(), "PSP/whetstone");
const disc = path.join(folder, `MHFU-${game.toUpperCase()}-whetstone-play.iso`);
const unfinished = `${disc}.${process.pid}.unfinished`;

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(1));
process.on("exit", () => rmSync(unfinished, { force: true }));

mkdirSync(folder, { recursive: true });
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const changed = git("status", "--porcelain") ? ", with uncommitted changes" : "";
console.log(`Building ${git("log", "-1", "--format=%h %s")}${changed}...`);
await buildDisc(unfinished, undefined, (line) => {
  if (line.startsWith("Warning")) console.log(line);
});
renameSync(unfinished, disc);
console.log(disc);
if (values.open) {
  const app = process.env.PPSSPP_APP ?? "PPSSPPGold";
  const running = () => spawnSync("pgrep", ["-x", app]).status === 0;
  if (running()) console.log(`${app} is open with another game: close it, and this one starts.`);
  while (running()) await sleep(500);
  execFileSync("open", ["-a", app, disc]);
}
