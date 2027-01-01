/**
 * `hunt scenes | tour | shot | compare | book`: pictures of the game's screens, of
 * this checkout's Whetstone and of the one it left main at.
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { FLAT_OUT, SHARES, takeRoom, TOURS } from "../room.js";
import { pick, readPage, writeBook } from "./book.js";
import {
  branchPoint,
  type Build,
  buildAt,
  buildOf,
  CHECKOUT,
  OWN,
  withPictures,
} from "./builds.js";
import { changeBetween, sheet, sideBySide } from "./compare.js";
import { SCENES, type Scene } from "./scenes.js";
import { shoot } from "./shoot.js";
import { parseSteps } from "./steps.js";
import { asked, chosen, pictureOf, stateOf, tour } from "./tour.js";

export const TOUR_COMMANDS = ["scenes", "tour", "shot", "compare", "book"];
export const TOUR_USAGE = `hunt scenes
hunt tour [scene | family-]... [--jobs 8]
hunt shot <scene> "<steps>" [--every] [--out picture.png]
hunt compare [scene | family-]... [--steps "..." [--name n]] [--against ref] [--out folder] [--jobs 8]
hunt book [word of a section]... [--out folder] [--jobs 8]`;

/** Less than this of a picture changed, and it's most likely a cloud or a villager. */
const SLIGHT = 0.005;

const typed = (file: string) => path.resolve(process.env.INIT_CWD ?? ".", file);

async function take(build: Build, scenes: Scene[], jobs: number): Promise<Map<string, Error>> {
  return tour({ base: build.base, dir: build.dir, scenes, jobs });
}

const say = (failed: Map<string, Error>, where = "") => {
  for (const [name, { message }] of failed) console.log(`FAILED ${name}${where}: ${message}`);
};

export async function tourMain(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      jobs: { type: "string", default: "8" },
      every: { type: "boolean" },
      steps: { type: "string" },
      name: { type: "string" },
      against: { type: "string" },
      out: { type: "string" },
    },
  });
  const [command, ...names] = positionals;
  const wish = Math.max(1, Math.floor(Number(values.jobs) || 8));

  if (command === "scenes") {
    for (const { name, from, steps } of SCENES) console.log(`${name}\t${from ?? ""}\t${steps}`);
    return 0;
  }

  // What's free now rather than a wait for all of it: the rest may be long parties.
  const room = await takeRoom(FLAT_OUT, Math.min(SHARES, wish * FLAT_OUT));
  const jobs = Math.floor(room.shares / FLAT_OUT);
  if (command === "shot") {
    const [from, steps] = names;
    if (!from || steps === undefined || names.length > 2) throw new Error(TOUR_USAGE);
    parseSteps(steps);
    const build = await buildOf(OWN);
    const own = path.join(TOURS, "shot", CHECKOUT);
    const png = values.out ? typed(values.out) : path.join(own, "shot.png");
    mkdirSync(own, { recursive: true });
    mkdirSync(path.dirname(png), { recursive: true });
    return withPictures(build, async () => {
      const failed = await take(build, chosen([from]), jobs);
      say(failed);
      if (failed.size) return 1;
      await shoot({
        base: build.base,
        state: stateOf(build.dir, from),
        steps,
        png,
        save: path.join(own, "shot.ppst"),
        every: values.every,
      });
      console.log(png);
      return 0;
    });
  }

  if (command === "book") {
    const parts = pick(readPage(), names);
    const wanted = new Set(parts.flatMap((s) => s.shots.map((shot) => shot.scene)));
    const out = values.out ? typed(values.out) : path.join(TOURS, "book", CHECKOUT);
    const build = await buildOf(OWN);
    return withPictures(build, async () => {
      const failed = wanted.size ? await take(build, chosen([...wanted]), jobs) : new Map();
      say(failed);
      if (failed.size) return 1;
      console.log(await writeBook(parts, (scene) => pictureOf(build.dir, scene), out));
      return 0;
    });
  }

  let scenes = chosen(names);
  if (command === "tour") {
    const build = await buildOf(OWN);
    return withPictures(build, async () => {
      const failed = await take(build, scenes, jobs);
      say(failed);
      const pictures = scenes
        .filter((s) => !failed.has(s.name))
        .map(({ name }) => ({ name, file: pictureOf(build.dir, name) }));
      const all = path.join(build.dir, "tour.png");
      if (pictures.length) await sheet(pictures, all);
      console.log(
        `${pictures.length} scenes, a .png and a .ppst each: ${path.join(build.dir, "scenes")}`,
      );
      console.log(`All of them: ${all}`);
      return failed.size ? 1 : 0;
    });
  }

  // Compare. Only what was asked for is shown, not the scenes on the way to it.
  let wanted = scenes.filter((s) => asked(names, s));
  if (values.steps !== undefined) {
    const [from] = names;
    if (!from || names.length > 1) throw new Error("--steps goes on from one scene: name it.");
    parseSteps(values.steps);
    const extra = { name: values.name ?? "steps", from, steps: values.steps };
    if (SCENES.some((s) => s.name === extra.name))
      throw new Error(`${extra.name} is a scene's name.`);
    scenes = [...scenes, extra];
    wanted = [extra];
  }
  const ref = values.against ?? branchPoint();
  const [after, before] = [await buildOf(OWN), await buildAt(ref)];
  if (after.dir === before.dir) {
    console.log(`This checkout's disc is the same as ${ref}'s: nothing to compare.`);
    console.log("Changed a blob's C? `pnpm --filter whetstone blob` first.");
    return 0;
  }
  const out = values.out
    ? typed(values.out)
    : path.join(TOURS, "compare", CHECKOUT, path.basename(after.dir));
  mkdirSync(out, { recursive: true });
  // Copied while they're ours: a checkout with other steps for a scene may take it again.
  const copies = mkdtempSync(path.join(tmpdir(), "hunt-compare-"));
  const copyOf = (build: Build, name: string) =>
    path.join(copies, `${path.basename(build.dir)}-${name}.png`);
  const picture = (build: Build) =>
    withPictures(build, async () => {
      const failed = await take(build, scenes, jobs);
      for (const { name } of wanted)
        if (!failed.has(name)) copyFileSync(pictureOf(build.dir, name), copyOf(build, name));
      return failed;
    });
  const failedBefore = await picture(before);
  const failedAfter = await picture(after);
  say(failedBefore, " before");
  say(failedAfter, " after");

  const rows: { name: string; share: number; file: string; note: string }[] = [];
  for (const { name } of wanted) {
    const file = path.join(out, `${name}.png`);
    rmSync(file, { force: true });
    const pictures = [before, after].map((build, k) => {
      const failed = (k ? failedAfter : failedBefore).has(name);
      return failed ? "" : copyOf(build, name);
    }) as [string, string];
    if (!pictures.some(Boolean)) continue;
    let share = 1;
    let note = "only on one build";
    if (pictures.every(Boolean)) {
      const change = await changeBetween(...pictures);
      share = change.share;
      const { left, top, width, height } = change.box ?? { left: 0, top: 0, width: 0, height: 0 };
      note = `${(share * 100).toFixed(1)}% in ${width}x${height} at ${left},${top}`;
    }
    // Asked for by name, it's shown even when it's the same.
    if (!share && !names.length) continue;
    await sideBySide(name, ...pictures, file);
    rows.push({ name, share, file, note });
  }
  rmSync(copies, { recursive: true, force: true });
  rows.sort((a, b) => b.share - a.share);
  const word = (share: number) => (share >= SLIGHT ? "CHANGED" : share ? "SLIGHT" : "SAME");
  for (const { name, share, file, note } of rows)
    console.log(`${word(share)} ${name}: ${note}\n  ${file}`);
  const count = rows.filter((r) => r.share >= SLIGHT).length;
  console.log(`${count} of ${wanted.length} scenes changed since ${ref.slice(0, 12)}.`);
  return failedAfter.size ? 1 : 0;
}
