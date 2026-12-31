// The dyes' tools, for armor and weapons: docs/dyes.md.
//
//   pnpm --filter whetstone dyes build           writes src/dye-data.ts
//   pnpm --filter whetstone dyes page <out.html> [armor or weapon names]
//   pnpm --filter whetstone dyes apply <dye-picks.json>
//   pnpm --filter whetstone dyes area <model> <x,y,width,height>...
//
// They read the unpacked disc (`pnpm link:cache`).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { isMask, pickAreas, readPicks, writePicks, type Area, type Picks } from "./armor.js";
import { SIDE } from "./color.js";
import { encode, writeDyeData } from "./data.js";
import { writePage } from "./page.js";
import { judgeAll } from "./weapons.js";

/** What the page's Download picks saves. */
interface PicksFile {
  version: number;
  pieces: Picks;
  wrong: string[];
}

/** The data with these picks, which are kept once it's made: a bad one leaves both files alone. */
function build(picks: Picks) {
  const armor = judgeAll(picks);
  const data = encode(armor);
  writePicks(picks);
  writeDyeData(data);
  const models = [...armor.models.values()];
  const splotchy = models.filter((m) => m.split.splotch > 0.05).length;
  console.log(
    `${models.length} models, ${models.filter((m) => m.picked).length} picked by hand, ` +
      `${splotchy} with splotches; ${(data.length / 1024).toFixed(1)} KB`,
  );
}

function apply(file: string) {
  const { version, pieces, wrong } = JSON.parse(readFileSync(file, "utf8")) as Partial<PicksFile>;
  if (version !== 1 || !pieces || !Array.isArray(wrong))
    throw new Error(`${file} isn't a picks file this version reads`);
  const picks = readPicks();
  const { models } = judgeAll(picks);
  const bad = Object.entries(pieces).filter(
    ([model, pick]) => !models.has(model) || !isMask(pick.body) || typeof pick.how !== "string",
  );
  if (bad.length)
    throw new Error(`not picks of an armor or a weapon: ${bad.map(([m]) => m).join(", ")}`);
  for (const [model, { body, how }] of Object.entries(pieces)) picks[model] = { body, how };
  build(picks);
  console.log(`${Object.keys(pieces).length} picks taken, ${Object.keys(picks).length} in all`);
  if (wrong.length) console.log(`None right, still to fix by hand: ${wrong.join(", ")}`);
}

/** For a piece the page can't split: its body is what lies in these parts of the texture. */
function area(model: string, args: readonly string[]) {
  const areas = args.map((a) => {
    const [x, y, w, h] = /^\d+(,\d+){3}$/.test(a) ? a.split(",").map(Number) : [];
    if (!w || !h || x! + w > SIDE || y! + h > SIDE)
      throw new Error(`${a}: an area is x,y,width,height, in texels of ${SIDE} x ${SIDE}`);
    return [x!, y!, w, h] satisfies Area;
  });
  if (!areas.length) throw new Error("no areas given");
  const picks = readPicks();
  const judged = judgeAll(picks).models.get(model);
  if (!judged) throw new Error(`no armor or weapon uses ${model}`);
  picks[model] = pickAreas(judged.piece, areas);
  build(picks);
}

/** Whether a folder is in a git checkout: this one, or the repo's others. */
function inGit(folder: string): boolean {
  if (!existsSync(folder)) return inGit(path.dirname(folder));
  const cwd = realpathSync(folder);
  const git = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, stdio: "ignore" });
  if (git.error) throw git.error;
  return git.status === 0;
}

const [command, file, ...names] = process.argv.slice(2);
// pnpm runs this in the package; a path given is the caller's.
const from = process.env.INIT_CWD ?? process.cwd();
if (command === "build") build(readPicks());
else if (command === "apply" && file) apply(path.resolve(from, file));
else if (command === "area" && file) area(file, names);
else if (command === "page" && file) {
  const out = path.resolve(from, file);
  if (inGit(path.dirname(out)))
    throw new Error("the page holds the game's textures: write it outside any git checkout");
  await writePage(out, judgeAll(readPicks()), names);
} else {
  console.error(
    "dyes build | dyes area <model> <x,y,width,height>... | dyes page <out.html> [armor or weapon names] | dyes apply <dye-picks.json>",
  );
  process.exitCode = 1;
}
