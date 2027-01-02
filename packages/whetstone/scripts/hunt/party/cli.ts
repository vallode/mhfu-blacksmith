/** `hunt party`: runs the party tests on this checkout's Whetstone, or another's. */
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { PspGone, PspHung } from "../psp.js";
import { REAL_TIME, takeRoom } from "../room.js";
import { buildOf, OWN, outputFolder } from "../tour/builds.js";
import { sheet } from "../tour/compare.js";
import { badOption, typed, Usage } from "../usage.js";
import { summary } from "./judge.js";
import { Party } from "./party.js";
import { TESTS, type PartyTest } from "./tests.js";

export const PARTY_USAGE = `hunt party [${TESTS.map((t) => t.name).join(" | ")}]... [--seed 1] [--whetstone folder] [--others folder] [--pictures]`;

/** Lines of what's wrong shown for one check; the rest are in party.log. */
const SHOWN = 12;

/** Real time the pictures of a stopped party may take. */
const PICTURES_MS = 20_000;

const late = (ms: number) =>
  new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error(`not taken in ${ms / 1000} s`)), ms).unref();
  });

async function run(
  test: PartyTest,
  options: {
    whetstone: string;
    others?: string;
    seed: number;
    pictures: boolean;
    servers: number;
    apart: number;
  },
): Promise<boolean> {
  const { dir: build, base } = await buildOf(options.whetstone);
  // Part of what tells a build from another (layout.ts), so it's the others' alone.
  const given = process.env.HUNT_OFF;
  if (test.without) process.env.HUNT_OFF = [given, test.without].filter(Boolean).join(",");
  const folder = options.others ?? (test.without ? options.whetstone : undefined);
  const others = folder ? { ...(await buildOf(folder)), whetstone: folder } : undefined;
  if (given === undefined) delete process.env.HUNT_OFF;
  else process.env.HUNT_OFF = given;
  const dir = outputFolder(
    "party",
    `${path.basename(build)}-${test.name}-${options.seed}${options.servers > 1 ? `-${options.servers}x${options.apart}` : ""}${others ? `-with-${path.basename(others.dir)}` : ""}`,
  );
  console.log(`${test.name}: ${test.what}\n  ${dir}`);
  const began = Date.now();
  const party = await Party.open({
    base,
    dir,
    hunters: test.hunters ?? 4,
    eventQuest: test.eventQuest,
    linkFile: test.linkFile,
    plain: test.plain,
    whetstone: options.whetstone,
    others,
    servers: options.servers,
    apart: options.apart,
  });
  let failed = 0;
  let checks = 0;
  const show = async (name: string, files: string[]) => {
    const file = path.join(dir, `${name}.png`);
    await sheet(
      files.map((f, k) => ({ name: `${party.present[k]!.name}'s game`, file: f })),
      file,
    );
    console.log(`    ${file}`);
  };
  try {
    await test.run(
      party,
      async (when, among) => {
        checks++;
        const wrong = summary(await party.settle(15, among), (among ?? party.members).length);
        party.log(`${wrong.length ? "WRONG" : "ok"}: ${when}`);
        for (const line of wrong) party.log(`  ${line}`);
        console.log(`  ${wrong.length ? "WRONG" : "ok   "} ${when}`);
        for (const line of wrong.slice(0, SHOWN)) console.log(`    ${line}`);
        if (wrong.length > SHOWN) console.log(`    and ${wrong.length - SHOWN} more: party.log`);
        if (wrong.length) failed++;
        if (wrong.length || options.pictures) {
          const name = `check-${checks}`;
          await show(name, await party.portrait(name));
        }
      },
      options.seed,
    );
  } catch (error) {
    failed++;
    party.log(`stopped: ${(error as Error).stack}`);
    console.log(`  STOPPED ${(error as Error).message}`);
    // A game that's gone or hung answers nothing, and would be waited for for ever.
    if (!(error instanceof PspGone || error instanceof PspHung)) {
      const pictures = party.pictures("stopped").then((files) => show("stopped", files));
      await Promise.race([pictures, late(PICTURES_MS)]).catch((e: Error) =>
        console.log(`    no pictures: ${e.message}`),
      );
    }
  } finally {
    await party.close();
  }
  for (const [name, crash] of party.crashes()) {
    failed++;
    console.log(`  CRASH in ${name}'s game: ${crash.line}`);
  }
  // Any PPSSPP on this machine can reach the server, and one with a hunter's MAC spoils the run.
  const strangers = party.strangers();
  if (strangers.length) {
    const who = strangers.join(", ");
    console.log(`  Others joined the server, so run it again before trusting this: ${who}`);
  }
  // Passed: only its log and pictures are worth keeping.
  party.tidy(!failed);
  const took = `${Math.round((Date.now() - began) / 1000)} s`;
  const pace = `${Math.round(party.pace * 100)}% of real time`;
  console.log(`${failed ? "FAILED" : "PASSED"} ${test.name}: ${checks} checks in ${took}, ${pace}`);
  return !failed;
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        seed: { type: "string", default: "1" },
        whetstone: { type: "string" },
        others: { type: "string" },
        pictures: { type: "boolean", default: false },
        servers: { type: "string", default: "1" },
        apart: { type: "string", default: "0" },
      },
    });
  } catch (error) {
    throw badOption(error);
  }
}

export async function partyMain(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv);
  const names = positionals.slice(1);
  const unknown = names.find((n) => !TESTS.some((t) => t.name === n));
  if (unknown !== undefined) {
    const known = TESTS.map((t) => t.name).join(", ");
    throw new Usage(`There's no party test called ${unknown}; there's ${known}.`);
  }
  if (!/^\d+$/.test(values.seed)) throw new Usage("--seed takes a whole number.");
  const seed = Number(values.seed);
  if (!/^[1-4]$/.test(values.servers)) throw new Usage("--servers takes 1 to 4.");
  if (!/^\d{1,4}$/.test(values.apart)) throw new Usage("--apart takes a number of ms.");
  const [servers, apart] = [Number(values.servers), Number(values.apart)];
  const whetstone = values.whetstone ? typed(values.whetstone) : OWN;
  const others = values.others ? typed(values.others) : undefined;
  for (const folder of [whetstone, others ?? whetstone]) {
    if (!existsSync(path.join(folder, "src/run.ts")))
      throw new Usage(`${folder} isn't a packages/whetstone folder.`);
  }
  // The others are the hunters past the first two; an older folder may not have what a test needs of every disc.
  const mixes = (t: PartyTest) => !others || ((t.hunters ?? 4) > 2 && !t.sameDiscs);
  const small = names.find((n) => !mixes(TESTS.find((t) => t.name === n)!));
  if (small !== undefined)
    throw new Usage(`${small} has two hunters or needs its own discs: not with --others.`);
  let passed = true;
  for (const test of TESTS.filter((t) => (names.length ? names.includes(t.name) : mixes(t)))) {
    // A test at a time: between two of them, whoever waits gets a turn.
    const room = await takeRoom((test.hunters ?? 4) * REAL_TIME);
    const options = { whetstone, others, seed, pictures: values.pictures, servers, apart };
    passed = (await run(test, options)) && passed;
    room.release();
  }
  return passed ? 0 : 1;
}
