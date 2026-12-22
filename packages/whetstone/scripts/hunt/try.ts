/** A first look at a bot: `tsx scripts/hunt/try.ts <prepared dir> <bot> <seed> [seconds]`. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { BOTS } from "./bots/index.js";
import { makeChecks } from "./checks/index.js";
import { runHunt } from "./hunt.js";
import { prepare } from "./prepare.js";

const [base, name, seed = "1", seconds = "120"] = process.argv.slice(2);
const bot = BOTS.find((b) => b.name === name);
if (!base || !bot) throw new Error(`Bots: ${BOTS.map((b) => b.name).join(", ")}`);
const dir = path.join(base, "tries", `${name}-${seed}`);
const result = await runHunt({
  dir,
  base: await prepare(base),
  bot,
  seed: Number(seed),
  seconds: Number(seconds),
  checks: makeChecks(),
});
console.log(readFileSync(path.join(dir, "hunt.log"), "utf8"));
console.log({ ...result, base: undefined }, dir);
