/**
 * Monsters roam any map (`monsterAi.roam`): a large monster on a map its
 * species' AI wasn't written for moves between that map's areas, where it
 * would stand in one spot (Tigrex in the Swamp) or fly off to an area of
 * another map and stay in the sky (Rathalos in the Swamp). Only quests made
 * for Whetstone (event quests) put monsters there. Blob code
 * (`blob/roam.c`) around the AI's ops that read or name an area.
 *
 * What the game does (EU `game_task`; `docs/monster-ai.md`, "Areas on
 * another map"):
 *
 * - The AI (EU 0x09AB4B68) hands each op to its function from a chain of
 *   compares: `li v1,N; beql v0,v1,case; move a0,s3`, and each case calls the
 *   op's function `(monster, pc)` once.
 * - A species' AI root (monster `+0x4C8`) names areas by stage ID. Op `7A`
 *   tests the map (the save's `+0x6AF10`, night maps as their day twin),
 *   ops `0E` and `15` the area it's in, `3D` and `3E` the one it came from
 *   (`+0x53E`); `06` and `1A` set off for an area, and the route ops `17`/`18`
 *   walk one of the root's lists (`+0x14`) of areas. The op `18` reads the
 *   game's three stage tables: per map its day twin, per stage its time,
 *   per stage its twin (game_sub's, beside its stage lists).
 * - Stepping to the next area and arriving are outside the AI, by the
 *   map's own areas, so they work on any map once the area named is one of
 *   it.
 * - A burrower (Diablos) leaves by op `3F`, a dig path from its species'
 *   movement table (the species' data, the first word of its `rf_em_chunks`
 *   entry, `+0x18`), which the game looks up by area (the first function op
 *   `3F` calls) in op `3F` and as it goes underground. Each of that lookup's
 *   calls is hooked, for the table the blob makes for this map, with each
 *   area's frame from the stage bounds table (32 bytes a stage) op `1A`
 *   reads.
 */
import { OVL_HEADER_SIZE } from "mhfu-extract/src/container/ovl.js";
import { decodeObjects } from "../blob/link.js";
import { ROAM_OBJECTS } from "../blob/roam-object.js";
import type { LoadedOverlay, LoadedQuest } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import { THINK_SIGNATURE } from "./aggression.js";
import type { HookCall } from "./game-hooks.js";
import { findUnique, hiLo, jumpTarget, luiLwAddress, signed16, type Segment } from "./mips.js";
import { findMonsterExterns } from "./monster-hp.js";
import { findStageGlobals } from "./perks-charts.js";

/** The ops the blob goes around. `blob/roam.c` takes `7A`, `3F`, `06` and `18` by their place here (0, `OP_DIG`, `OP_ROUTE`, `OP_LIST`). */
export const ROAM_OPS = [0x7a, 0x3f, 0x06, 0x0e, 0x15, 0x18, 0x1a, 0x3d, 0x3e] as const;
/** How far into the AI its compare chain runs, in words. */
const CHAIN_WORDS = 0x800;
/** `li v1,N` (`addiu v1,zero,N`) and `beql v0,v1,case`. */
const LI_V1 = 0x24030000;
const BEQL_V0_V1 = 0x5043;
/** A case's words: two calls to the AI's pc advance, then the op's own. */
const CASE_WORDS = 12;
const SAVE_MAP = 0x6af10;
/** The species table's size (`blob/roam.c`'s ROAM_SPECIES). */
export const ROAM_SPECIES = 96;
const MAPS = 32;

export interface RoamSites {
  /** The ops' calls (`ROAM_OPS`' order), then the movement table lookup's. */
  calls: HookCall[];
  /** The ops' functions, in `ROAM_OPS`' order. */
  ops: number[];
  externs: Record<string, number>;
}

/** The AI ops and stage twin table a chasing monster's way is changed by (`blob/chase.c`). */
export interface ChaseOps {
  calls: HookCall[];
  opRoute: number;
  opMove: number;
  stageTwins: number;
}

const OP_LUI = 0x0f;
const OP_ADDIU = 0x09;
const OP_LW = 0x23;
const OP_LBU = 0x24;

/** The game_task code's segment. */
function taskCode(gameTask: LoadedOverlay): Segment {
  const { ovl } = gameTask;
  return {
    offset: OVL_HEADER_SIZE,
    vaddr: ovl.loadBase + OVL_HEADER_SIZE,
    size: (ovl.reader.buf.length - OVL_HEADER_SIZE) & ~3,
  };
}

/** Each op's case in the AI's compare chain, from `think`. */
function opCases(word: (vaddr: number) => number, think: number): Map<number, number> {
  const cases = new Map<number, number>();
  for (let k = 0; k < CHAIN_WORDS; k++) {
    const at = think + k * 4;
    const w = word(at);
    const next = word(at + 4);
    if (w >>> 16 !== LI_V1 >>> 16 || next >>> 16 !== BEQL_V0_V1) continue;
    const n = w & 0xffff;
    if (!cases.has(n)) cases.set(n, at + 8 + signed16(next & 0xffff) * 4);
  }
  return cases;
}

/** The op's own call in its case: the first `jal` to something other than the first one's target. */
function opCall(
  word: (vaddr: number) => number,
  at: number,
): { call: number; target: number } | null {
  let advance: number | null = null;
  for (let k = 0; k < CASE_WORDS; k++) {
    const pc = at + k * 4;
    const w = word(pc);
    if (w >>> 26 !== 3) continue;
    const target = jumpTarget(w, pc);
    if (advance === null) advance = target;
    else if (target !== advance) return { call: pc, target };
  }
  return null;
}

/** The first `lui`+`addiu` values in a function, in order, distinct. */
function luiAddius(word: (vaddr: number) => number, start: number, words: number): number[] {
  const hi = new Map<number, number>();
  const out: number[] = [];
  for (let k = 0; k < words; k++) {
    const w = word(start + k * 4);
    const op = w >>> 26;
    const rs = (w >>> 21) & 31;
    const rt = (w >>> 16) & 31;
    if (op === OP_LUI) hi.set(rt, w);
    else if (op === OP_ADDIU && hi.has(rs) && rs === rt) {
      const v = hiLo(hi.get(rs)!, w);
      if (!out.includes(v)) out.push(v);
    }
  }
  return out;
}

/** The first function a function calls (its first `jal`). */
function firstCall(word: (vaddr: number) => number, start: number, words: number): number | null {
  for (let k = 0; k < words; k++) {
    const pc = start + k * 4;
    const w = word(pc);
    if (w >>> 26 === 3) return jumpTarget(w, pc);
  }
  return null;
}

/** Every `jal target` in the code. */
function callsTo(word: (vaddr: number) => number, code: Segment, target: number): number[] {
  const out: number[] = [];
  for (let at = code.vaddr; at < code.vaddr + code.size; at += 4) {
    const w = word(at);
    if (w >>> 26 === 3 && jumpTarget(w, at) === target) out.push(at);
  }
  return out;
}

/** A table of 32-byte rows a function reads: a `lui`+`addiu` address beside a `sll r,r,5`. */
function rowsOf32(word: (vaddr: number) => number, start: number, words: number): number | null {
  const hi = new Map<number, number>();
  const sll5 = (w: number) =>
    w >>> 26 === 0 && (w & 0x3f) === 0 && ((w >>> 6) & 31) === 5 && w !== 0;
  for (let k = 0; k < words; k++) {
    const w = word(start + k * 4);
    const op = w >>> 26;
    const rs = (w >>> 21) & 31;
    const rt = (w >>> 16) & 31;
    if (op === OP_LUI) hi.set(rt, w);
    else if (op === OP_ADDIU && hi.has(rs) && rs === rt) {
      for (let j = -3; j <= 3; j++) {
        if (sll5(word(start + (k + j) * 4))) return hiLo(hi.get(rs)!, w);
      }
    }
  }
  return null;
}

/** The global the save is read from in the map test: its first `lui`+`lw`. */
function saveGlobal(word: (vaddr: number) => number, start: number): number | null {
  const hi = new Map<number, number>();
  for (let k = 0; k < 40; k++) {
    const w = word(start + k * 4);
    const op = w >>> 26;
    const rs = (w >>> 21) & 31;
    if (op === OP_LUI) hi.set((w >>> 16) & 31, w);
    else if (op === OP_LW && hi.has(rs)) return luiLwAddress(hi.get(rs)!, w);
  }
  return null;
}

/** Whether the map test reads the save's map byte: `lui r,hi` then `lbu r2,lo(r)` adding to SAVE_MAP. */
function readsSaveMap(word: (vaddr: number) => number, start: number): boolean {
  const hi = new Map<number, number>();
  for (let k = 0; k < 40; k++) {
    const w = word(start + k * 4);
    const op = w >>> 26;
    if (op === OP_LUI) hi.set((w >>> 16) & 31, w & 0xffff);
    else if (op === OP_LBU) {
      const low = signed16(w & 0xffff);
      for (const h of hi.values()) if (h * 0x10000 + low === SAVE_MAP) return true;
    }
  }
  return false;
}

/**
 * Per emID, a bit per map a quest on the disc puts that species on, with the
 * map's day or night twin (`nightMaps`: per map, its day twin or 0xFFFF).
 */
export function nativeMaps(
  quests: readonly LoadedQuest[],
  nightMaps: (map: number) => number,
): Buffer {
  const masks = new Uint32Array(ROAM_SPECIES);
  const twins = (map: number): number[] => {
    const out = [map];
    const day = nightMaps(map);
    if (day !== 0xffff) out.push(day);
    for (let m = 1; m < MAPS; m++) if (nightMaps(m) === map) out.push(m);
    return out.filter((m) => m > 0 && m < MAPS);
  };
  for (const q of quests) {
    const map = q.parsed.header.map;
    for (const spawn of q.parsed.largeMonsters) {
      if (spawn.monsterId <= 0 || spawn.monsterId >= ROAM_SPECIES) continue;
      for (const m of twins(map)) masks[spawn.monsterId]! |= 1 << m;
    }
  }
  return Buffer.from(masks.buffer);
}

/** The AI ops (`06` route, `3F` exit path) and stage twin table a chase needs (`chase.ts`). */
export function findChaseOps(gameTask: LoadedOverlay): ChaseOps | string {
  const { ovl } = gameTask;
  const task = ovl.reader.buf;
  const code = taskCode(gameTask);
  const word = (vaddr: number) => task.readUInt32LE(vaddr - ovl.loadBase);
  const [think] = findUnique(task, code, [THINK_SIGNATURE], (w) => w);
  if (think == null) return "game_task's monster AI doesn't match";
  const cases = opCases(word, think);
  const pick = (n: number) => {
    const at = cases.get(n);
    return at === undefined ? null : opCall(word, at);
  };
  const route = pick(0x06);
  const move = pick(0x3f);
  const list = pick(0x18);
  if (!route || !move || !list) return "game_task's monster AI area ops weren't found";
  const [, , stageTwins] = luiAddius(word, list.target, 0x60);
  if (stageTwins === undefined) return "game_task's stage tables weren't found";
  return {
    calls: [
      { call: route.call, target: route.target, overlay: gameTask },
      { call: move.call, target: move.target, overlay: gameTask },
    ],
    opRoute: route.target,
    opMove: move.target,
    stageTwins,
  };
}

/** The AI ops' calls and the tables the blob reads, or why not. */
export function findRoamSites(
  gameTask: LoadedOverlay,
  eboot: Buffer,
  segment: Segment,
): RoamSites | string {
  const { ovl } = gameTask;
  const task = ovl.reader.buf;
  const code = taskCode(gameTask);
  const word = (vaddr: number) => task.readUInt32LE(vaddr - ovl.loadBase);
  // Every word as it is: the signature has no addresses in it.
  const [think] = findUnique(task, code, [THINK_SIGNATURE], (w) => w);
  if (think == null) return "game_task's monster AI doesn't match";
  const cases = opCases(word, think);
  const calls: HookCall[] = [];
  const ops: number[] = [];
  for (const n of ROAM_OPS) {
    const at = cases.get(n);
    const found = at === undefined ? null : opCall(word, at);
    if (!found) return `game_task's monster AI op ${n.toString(16)} wasn't found`;
    calls.push({ call: found.call, target: found.target, overlay: gameTask });
    ops.push(found.target);
  }
  const lookup = firstCall(word, ops[ROAM_OPS.indexOf(0x3f)]!, 0x100);
  if (lookup === null) return "game_task's dig path op doesn't match";
  const lookups = callsTo(word, code, lookup);
  if (lookups.length === 0) return "game_task's movement table lookup isn't called";
  for (const call of lookups) calls.push({ call, target: lookup, overlay: gameTask });
  const bounds = rowsOf32(word, ops[ROAM_OPS.indexOf(0x1a)]!, 0x200);
  if (bounds === null) return "game_task's stage bounds weren't found";
  const route = ops[ROAM_OPS.indexOf(0x18)]!;
  const [nightMaps, stageTimes, stageTwins] = luiAddius(word, route, 0x60);
  if (nightMaps === undefined || stageTimes === undefined || stageTwins === undefined) {
    return "game_task's stage tables weren't found";
  }
  const save = saveGlobal(word, ops[0]!);
  if (save === null || !readsSaveMap(word, ops[0]!)) return "game_task's map test doesn't match";
  const stages = findStageGlobals(eboot, segment);
  if (typeof stages === "string") return stages;
  const monsters = findMonsterExterns(task, ovl);
  if (typeof monsters === "string") return monsters;
  return {
    calls,
    ops,
    externs: {
      rf_game_task: monsters.rf_game_task!,
      rf_em_chunks: monsters.rf_em_chunks!,
      rf_roam_stage_manager: stages.manager,
      rf_roam_stage_lists: stages.lists,
      rf_roam_save: save,
      rf_roam_night_maps: nightMaps,
      rf_roam_stage_times: stageTimes,
      rf_roam_stage_twins: stageTwins,
      rf_roam_lookup: lookup,
      rf_roam_stage_bounds: bounds,
    },
  };
}

/** The blob's list of the ops' functions, 0 last. */
export const roamOps = (ops: readonly number[]): Buffer => {
  const out = Buffer.alloc((ops.length + 1) * 4);
  ops.forEach((target, k) => out.writeUInt32LE(target >>> 0, k * 4));
  return out;
};

/** game_sub's u16 at a load address (its stage tables, which game_task reads), or 0xFFFF past it. */
const subU16 = (gameSub: LoadedOverlay, vaddr: number) => {
  const at = vaddr - gameSub.ovl.loadBase;
  const buf = gameSub.ovl.reader.buf;
  return at >= 0 && at + 2 <= buf.length ? buf.readUInt16LE(at) : 0xffff;
};

export const roamObjects = () => decodeObjects(ROAM_OBJECTS);

export function roamReport(): Report {
  return {
    title: "Monsters roam any map",
    summary: "Monsters roam maps their AI wasn't written for",
    notes: [
      "A large monster an event quest puts on a map it never appears on moves between that map's areas, as it would on its own.",
      "Monsters on maps the disc's quests put them on behave as in the game.",
    ],
    lines: [],
  };
}

/** Monsters roam any map (`monsterAi.roam`), around the AI's area ops. */
export const roamAnyMap: LoaderFeature = {
  title: "Monsters roam any map",
  on: (settings) => settings["monsterAi.roam"],
  prepare({ game, sites }) {
    if (typeof sites === "string") return sites;
    const found = findRoamSites(game.gameTask, game.eboot, sites.segment);
    if (typeof found === "string") return found;
    const nightMaps = (map: number) =>
      subU16(game.gameSub, found.externs.rf_roam_night_maps! + map * 2);
    return {
      objects: roamObjects(),
      externs: found.externs,
      data: {
        rf_roam_ops: roamOps(found.ops),
        rf_roam_native: nativeMaps(game.quests, nightMaps),
      },
      calls: found.calls,
      finish: (applied) =>
        applied ? roamReport() : notApplied(roamAnyMap.title, "the code loader didn't go in"),
    };
  },
};
