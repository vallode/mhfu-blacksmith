/**
 * The game hunts are played on, and where that game keeps things: HUNT_GAME is
 * `eu` (when left out), `jp` or `fuc`. FUComplete's is the JP game with other
 * text, so both have its addresses. The structs are the same in all of them.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestingOptions } from "../../src/mods.js";

const EU = {
  frames: 0x09a06a54,
  save: 0x09999c60,
  units: 0x09a4f0c4,
  monsters: 0x09c121b0,
  arena: 0x09a0b540,
  net: 0x09a0b544,
  /** The network session's own members, which the net manager's hall list is copied from. */
  session: 0x09a1fe98,
  /** A quest's session with its party. */
  party: 0x09a1d5d0,
  scene: 0x08e9f818,
  hud: 0x089cbbec,
  renderer: 0x089cbbe4,
  town: 0x09b22d70,
  resources: 0x08a62c5c,
  /** The lobby's queue of hunters to draw. */
  queue: 0x09b23690,
  /** The quest object's global, and the stage's. */
  quest: 0x08a62c7c,
  stage: 0x09a4f060,
  /** The global holding the quest's cutscene object. */
  cutscenes: 0x09a4f06c,
  questTime: 0x09a04ba0 + 0x1220 + 0x10,
  /** The gear tables (party/armory.ts). */
  legs: 0x08973834,
  head: 0x08963254,
  chest: 0x08967674,
  arms: 0x0896b814,
  waist: 0x0896f84c,
  melee: 0x08959fcc,
  ranged: 0x08960b9c,
  modelTypes: 0x08978488,
  /** The first weapon model's file in DATA.BIN. */
  weaponFile: 3408,
  /** How many files more than the JP disc's its DATA.BIN has before the armor's. */
  armorFiles: 20,
};

const SAVED = 0x42c0;
const TABLES = 0x2b04;
/** Found by matching the code that uses each on both discs; what lies between two with one distance, by it. */
const JP: typeof EU = {
  frames: EU.frames - SAVED,
  save: EU.save - SAVED,
  units: EU.units - SAVED,
  monsters: 0x09c0d430,
  arena: EU.arena - SAVED,
  net: EU.net - SAVED,
  session: 0x09a1bbd4,
  party: EU.party - SAVED,
  scene: 0x08e9b558,
  hud: 0x089c6cbc,
  renderer: 0x089c6cb4,
  town: 0x09b1d9e8,
  resources: 0x08a5dd2c,
  queue: 0x09b1e308,
  quest: 0x08a5dd4c,
  stage: EU.stage - SAVED,
  cutscenes: EU.cutscenes - SAVED,
  questTime: EU.questTime - SAVED,
  legs: EU.legs - TABLES,
  head: EU.head - TABLES,
  chest: EU.chest - TABLES,
  arms: EU.arms - TABLES,
  waist: EU.waist - TABLES,
  melee: EU.melee - TABLES,
  ranged: EU.ranged - TABLES,
  modelTypes: EU.modelTypes - TABLES,
  weaponFile: 3388,
  armorFiles: 0,
};

const DISCS = "/Applications/Games/PSP";
const SAVES = path.join(homedir(), ".config/ppsspp/PSP/SAVEDATA");
const GAMES = {
  eu: {
    at: EU,
    disc: "Monster Hunter Freedom Unite (Europe) (En,Fr,De,Es,It).iso",
    folder: "WHSTONE_EU",
    /** Whether ○ confirms and × backs out, as on JP. */
    circleConfirms: false,
  },
  jp: {
    at: JP,
    disc: "Monster Hunter Portable 2nd G (Japan, Asia).iso",
    folder: "WHSTONE_JP",
    circleConfirms: true,
  },
  fuc: {
    at: JP,
    disc: "Monster Hunter Portable 2nd G_FUC.iso",
    folder: "WHSTONE_FUC",
    circleConfirms: true,
  },
};

const name = process.env.HUNT_GAME ?? "eu";
if (!Object.hasOwn(GAMES, name)) throw new Error(`HUNT_GAME is eu, jp or fuc, not ${name}.`);
export const GAME = name as keyof typeof GAMES;
export const { at: AT, circleConfirms: CIRCLE_CONFIRMS, folder: SAVE_FOLDER } = GAMES[GAME];

export const DISC = process.env.HUNT_DISC ?? path.join(DISCS, GAMES[GAME].disc);

/** The save hunts are played with: only ever copied. JP reads FUComplete's where it has none. */
export const SAVE_FROM =
  process.env.HUNT_SAVE ??
  [SAVE_FOLDER, ...(GAME === "jp" ? ["WHSTONE_FUC"] : [])]
    .map((folder) => path.join(SAVES, folder))
    .find((dir) => existsSync(dir)) ??
  path.join(SAVES, SAVE_FOLDER);

/** Those that are only on or off. */
const TESTING = [
  "duelTest",
  "endlessTest",
  "extraHunter",
  "online",
  "overrunTest",
  "pactTest",
  "perksBoard",
  "sixHunters",
] as const satisfies readonly (keyof TestingOptions)[];

/** Whetstone's testing options (`ModsOptions`) HUNT_TESTING turns on, by name with commas between. */
export function testing(env = process.env): Record<string, true> {
  const names = (env.HUNT_TESTING ?? "").split(",").filter(Boolean).sort();
  const unknown = names.find((name) => !(TESTING as readonly string[]).includes(name));
  if (unknown) throw new Error(`HUNT_TESTING has no ${unknown}: only ${TESTING.join(", ")}.`);
  return Object.fromEntries(names.map((name) => [name, true as const]));
}

/** The settings HUNT_OFF turns off, by key with commas between: for a party with a disc that hasn't got something. */
export function turnedOff(env = process.env): Record<string, false> {
  const keys = (env.HUNT_OFF ?? "").split(",").filter(Boolean).sort();
  return Object.fromEntries(keys.map((key) => [key, false as const]));
}

/**
 * What tells a build from another of the same source: the game, its testing options, what's turned off, and the disc
 * and save it was made from where HUNT_DISC and HUNT_SAVE name others. Empty
 * for EU's own. The game's own save goes on being played: that makes no new one.
 */
export function variant(env = process.env, saveFrom = SAVE_FROM): string {
  const parts: string[] = GAME === "eu" ? [] : [GAME];
  const options = Object.keys(testing(env));
  if (options.length) parts.push(`testing ${options.join(",")}`);
  const off = Object.keys(turnedOff(env));
  if (off.length) parts.push(`without ${off.join(",")}`);
  if (env.HUNT_DISC) {
    const { size, mtimeMs } = statSync(env.HUNT_DISC);
    parts.push(`disc ${path.resolve(env.HUNT_DISC)} ${size} ${mtimeMs}`);
  }
  if (env.HUNT_SAVE) {
    const hash = createHash("sha256");
    for (const file of readdirSync(env.HUNT_SAVE).sort()) {
      const full = path.join(env.HUNT_SAVE, file);
      if (statSync(full).isFile()) hash.update(`${file}\0`).update(readFileSync(full));
    }
    parts.push(`save ${hash.digest("hex")}`);
  }
  // Converted, by its folder's name (prepare.ts).
  if (GAME === "jp" && path.basename(saveFrom) !== SAVE_FOLDER) parts.push("borrowed");
  return parts.join("\n");
}
