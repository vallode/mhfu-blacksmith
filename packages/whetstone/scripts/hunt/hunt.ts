/**
 * One hunt: a bot let loose from the village savestate, with everything
 * needed to look at what it found left in the hunt's folder:
 *
 *   hunt.json     what was played and what it found
 *   inputs.jsonl  every step's buttons and stick, for `replay`
 *   hunt.log      what the bot said it was doing
 *   ppsspp.log    the emulator's own log
 *   before.ppst   for a failure, a savestate from a minute or two before it
 */
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { Found, play, Player, TimeUp, type Recorded } from "./player.js";
import { Psp, PspGone, PspHung } from "./psp.js";
import type { Bot, Check, Failure } from "./types.js";
import { isLarge, look, type World } from "./world.js";

/** What a build is hunted from: made once by `prepare`. */
export interface Base {
  /** The disc under test. */
  iso: string;
  /** A savestate in the village, made on that disc. */
  state: string;
  /** The save folder to put on each hunt's memory stick. */
  save: string;
}

export interface HuntResult {
  bot: string;
  seed: number;
  seconds: number;
  /** The quest it was sent on, if not random ones. */
  quest?: number;
  base: Base;
  /** Emulated seconds played. */
  played: number;
  /** Areas the hunter was in while on a quest. */
  areas: number[];
  /** What was wrong; null for a hunt that found nothing. */
  failure: Failure | null;
  /** The bot itself went wrong (its script, not the game). */
  botError: string | null;
}

export interface HuntOptions {
  dir: string;
  base: Base;
  bot: Bot;
  seed: number;
  seconds: number;
  /** The village quest to take each time, by ID; otherwise random ones. */
  quest?: number;
  checks: Check[];
}

function memstick(dir: string, base: Base): void {
  const to = path.join(dir, "memstick/PSP/SAVEDATA", path.basename(base.save));
  cpSync(base.save, to, { recursive: true });
}

/** What an error thrown mid-hunt says of the game; null for the bot's own. */
export function failureOf(error: unknown, time: number): Failure | null {
  if (error instanceof Found) return { check: error.check, what: error.what, time };
  if (error instanceof PspGone) {
    return { check: "crash", what: error.message, time, pc: error.crash?.pc, ra: error.crash?.ra };
  }
  if (error instanceof PspHung) return { check: "hang", what: error.message, time };
  return null;
}

export async function runHunt(options: HuntOptions): Promise<HuntResult> {
  const { dir, base, bot, seed, seconds, quest } = options;
  mkdirSync(dir, { recursive: true });
  memstick(dir, base);
  const inputs: string[] = [];
  const areas = new Set<number>();
  // The last two checkpoints, so the kept one is at least a minute old.
  const older = path.join(dir, "before.ppst");
  const newer = path.join(dir, "before-newer.ppst");
  const record = (entry: Recorded) => void inputs.push(JSON.stringify(entry));
  const result: HuntResult = {
    bot: bot.name,
    seed,
    seconds,
    quest,
    base,
    played: 0,
    areas: [],
    failure: null,
    botError: null,
  };
  const log = (line: string) => appendFileSync(path.join(dir, "hunt.log"), `${line}\n`);
  let out = "";
  let place: World["place"] | undefined;
  const touring: Check = {
    name: "areas",
    look(world: World) {
      result.played = world.time;
      place = world.place;
      if (world.place !== "quest") return null;
      areas.add(world.hunter!.area);
      const large = world.monsters.filter((m) => isLarge(m) && m.health > 0);
      const now = large.map((m) => `em${m.kind}`).join(" ");
      if (now !== out && now)
        log(`${world.time.toFixed(1).padStart(7)}  large monsters out: ${now}`);
      out = now;
      return null;
    },
  };
  const psp = await Psp.launch({ iso: base.iso, dir, state: base.state });
  try {
    const player = await Player.start(psp, {
      seed,
      seconds,
      quest,
      checks: [touring, ...options.checks],
      record,
      log,
      checkpoint: async () => {
        if (existsSync(newer)) renameSync(newer, older);
        // Part of the recording: saving runs the game for a moment.
        record({ checkpoint: newer });
        await play(psp, { checkpoint: newer });
      },
    });
    await bot.play(player);
  } catch (error) {
    if (!(error instanceof TimeUp)) {
      result.failure = failureOf(error, result.played);
      if (result.failure) result.failure.place = place;
      if (!result.failure) result.botError = (error as Error).stack ?? String(error);
    }
  } finally {
    await psp.close();
  }
  result.areas = [...areas];
  if (existsSync(newer)) {
    if (existsSync(older)) rmSync(newer);
    else renameSync(newer, older);
  }
  if (!result.failure) rmSync(older, { force: true });
  rmSync(path.join(dir, "memstick"), { recursive: true, force: true });
  writeFileSync(path.join(dir, "inputs.jsonl"), inputs.join("\n") + "\n");
  writeFileSync(path.join(dir, "hunt.json"), JSON.stringify(result, null, 2) + "\n");
  return result;
}

export interface ReplayOptions {
  /** The finished hunt's folder. */
  hunt: string;
  /** Where the replay's own files go. */
  dir: string;
  /** Draw it, for pictures. */
  graphics?: boolean;
  args?: string[];
  checks: Check[];
  /** Stop here, in emulated seconds, not at the recording's end. */
  until?: number;
}

/** Plays a hunt's inputs again; gives what went wrong this time. */
export async function replayHunt(options: ReplayOptions): Promise<Failure | null> {
  const { base } = JSON.parse(
    readFileSync(path.join(options.hunt, "hunt.json"), "utf8"),
  ) as HuntResult;
  const inputs = readFileSync(path.join(options.hunt, "inputs.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Recorded);
  mkdirSync(options.dir, { recursive: true });
  memstick(options.dir, base);
  const { iso, state } = base;
  const { dir, graphics, args } = options;
  const psp = await Psp.launch({ iso, state, dir, graphics, args });
  const began = psp.us;
  try {
    for (const entry of inputs) {
      if ((psp.us - began) / 1e6 >= (options.until ?? Infinity)) break;
      if ("checkpoint" in entry) {
        await play(psp, { checkpoint: path.join(dir, "checkpoint.ppst") });
        continue;
      }
      await play(psp, entry);
      if (!("run" in entry)) continue;
      const world = await look(psp, began);
      for (const check of options.checks) {
        const what = check.look(world);
        if (what) throw new Found(check.name, what, world);
      }
    }
    return null;
  } catch (error) {
    const failure = failureOf(error, (psp.us - began) / 1e6);
    if (!failure) throw error;
    return failure;
  } finally {
    await psp.close();
    rmSync(path.join(dir, "memstick"), { recursive: true, force: true });
    rmSync(path.join(dir, "checkpoint.ppst"), { force: true });
  }
}
