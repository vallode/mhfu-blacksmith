/**
 * Roars, wind pressure and tremors: what a monster does to a hunter that
 * the Earplug, Wind Pressure and Quake Res skills guard against.
 *
 * They are attack objects like any other (attacks.ts) with no power. The
 * hunter's hit code (game_task 0x09A6B030) switches on the row's reaction
 * byte (row byte 3) through a jump table at 0x09C0C170:
 *
 *   5, 6, 7       wind pressure. 6 is stopped by Low Wind Res (activation
 *                 130) and up, 5 by High Wind Res (131) and up, 7 only by
 *                 Dragon Wind Breaker (132).
 *   0x13, 0x14    a tremor, stopped by Quake Resistance (181).
 *   0x16-0x1E     a roar. High Grade Earplug (91) stops every one, Earplug
 *                 (90) only 0x16-0x19 (game_sub 0x09C450E0).
 *
 * Other skills and states can also stop them (a level the hunter holds at
 * +0x5FB for wind, +0x602 for roars, a flag for tremors); they have nothing
 * to do with the monster.
 *
 * A monster makes these objects in two ways: from the per-frame spawner as
 * a motion plays, which `sweepMonsterAttacks` runs, and from its action
 * code (a roar as an action starts, wind while hovering), which isn't run.
 * For those this follows the class's code (motion-use.ts's walker) to every
 * call into an attack factory, and runs each call it finds in the attack
 * sandbox with the arguments the code gives it, reading the row the object
 * it makes loads. A call whose row depends on something the walk can't
 * follow is left out (and counted in `unresolved`).
 *
 * Species sharing a class (Rathian and its variants, Blangonga and
 * Blango) branch on the monster's species byte, often through small tests
 * of it, some of them the class's own methods; the walk follows one species
 * at a time, taking only the side of such a branch or switch its species
 * would. They can also share code
 * their AI never runs: a spawn counts only in a motion the species' own
 * motion bank has (a Hermitaur's has none of the roar a Daimyo Hermitaur's
 * slot 11 makes), and a call in the action code only in a function playing
 * a motion the bank has, or none (Conga have neither of the motions of
 * Congalala's roar).
 *
 * What can't be followed is reported, not taken as "none" (`notes`):
 * factory calls whose row couldn't be told and code the walk couldn't
 * follow (`unresolved`), a sweep that failed, and a class whose motion use
 * couldn't be followed, so that every motion's spawns count.
 *
 * The addresses are the EU disc's (ULES01213).
 */
import {
  ATTACK_POOL_GLOBAL,
  FACTORIES,
  MANAGER,
  MOTION_SLOTS,
  MANAGER_GLOBAL,
  MONSTER,
  POOL,
  Sandbox,
  SPAWN_SWITCH,
  SPAWN_SWITCH_CASES,
  overlayForVtable,
  sweepMonsterAttacks,
  vtableOfCase,
  type AttackSpawn,
  type ImageSegment,
} from "./attacks.js";
import { familyOverlayId } from "./families.js";
import { Memory } from "./mips.js";
import {
  RECORD_TABLES,
  Walker,
  playedRecords,
  recordSlots,
  type Play,
  type PlayValue,
} from "./motion-use.js";

export type Roar = "small" | "large";
export type Wind = "weak" | "strong" | "dragon";
export type Effect = { roar: Roar } | { wind: Wind } | { tremor: true };

/** What a row's reaction byte does to the hunter, if it's a roar, wind or a tremor. */
export function effectOf(reaction: number): Effect | null {
  if (reaction === 6) return { wind: "weak" };
  if (reaction === 5) return { wind: "strong" };
  if (reaction === 7) return { wind: "dragon" };
  if (reaction === 0x13 || reaction === 0x14) return { tremor: true };
  if (reaction >= 0x16 && reaction <= 0x19) return { roar: "small" };
  if (reaction >= 0x1a && reaction <= 0x1e) return { roar: "large" };
  return null;
}

/** One row a monster's code makes an object with. */
export interface EffectRow {
  rowTable: number;
  rowIndex: number;
  reaction: number;
  /**
   * The motion slot whose spawn the sweep saw, or the factory call site the
   * walk found (with the motion, for one in the spawner).
   */
  from: { slot: number } | { call: number; slot?: number };
}

export interface MonsterEffects {
  /** The strongest of each: large roar over small, dragon wind over strong over weak. */
  roar?: Roar;
  wind?: Wind;
  tremor?: true;
  rows: EffectRow[];
  /** Factory calls whose row couldn't be told, and code not followed that may make any. */
  unresolved: number[];
  /** Why the result may be missing or have too much. */
  notes: string[];
}

const ROAR_ORDER: Roar[] = ["small", "large"];
const WIND_ORDER: Wind[] = ["weak", "strong", "dragon"];

const isUserAddress = (v: number) => v >= 0x08800000 && v < 0x0a000000;
const isFactory = (t: number) => t >= FACTORIES[0] && t < FACTORIES[1];

/** Pointers handed in for arguments the walk can't tell: two scratch buffers that read differently. */
const PLACEHOLDERS = [0x0c004000, 0x0c008000] as const;
const PLACEHOLDER_SIZE = 0x1000;
/** At most this many argument combinations tried per call. */
const MAX_COMBINATIONS = 64;

/**
 * Every combination of the values each argument can hold, in a method's
 * terms: constants, and the method's `this` (the monster); null for an
 * argument that holds anything else.
 */
function combinations(args: Play["args"]): (number | null)[][] | null {
  let out: (number | null)[][] = [[]];
  for (const arg of args) {
    const known = (v: PlayValue) => v.k === "c" || (v.k === "a" && v.n === 4 && v.off === 0);
    const options =
      arg !== null && arg.length > 0 && arg.every(known)
        ? arg.map((v) => (v.k === "c" ? v.v >>> 0 : MONSTER))
        : [null];
    out = out.flatMap((prefix) => options.map((o) => [...prefix, o]));
    if (out.length > MAX_COMBINATIONS) return null;
  }
  return out;
}

/**
 * The rows the factory call `play` (in a method's terms, so `a0` is the
 * monster, playing motion `slot`) makes objects with, or null if they
 * depend on an argument the walk couldn't follow. Only rows with no power
 * count, as for the sweep's spawns: a row that hurts is an attack, whatever
 * its reaction byte.
 */
function rowsOfCall(
  sandbox: Sandbox,
  vtable: number,
  emId: number,
  play: Play,
  slot = 0,
): { rowTable: number; rowIndex: number; reaction: number }[] | null {
  const combos = combinations(play.args);
  if (!combos) return null;
  const out = new Map<string, { rowTable: number; rowIndex: number; reaction: number }>();
  for (const combo of combos) {
    const seen: string[] = [];
    for (const [k, placeholder] of PLACEHOLDERS.entries()) {
      sandbox.reset();
      sandbox.setUpMonster(vtable, emId, slot, 0);
      const fill = k === 0 ? 0 : 0x3f800000; // 0, then 1.0f
      for (let at = 0; at < PLACEHOLDER_SIZE; at += 4) sandbox.memory.w32(placeholder + at, fill);
      const args = combo.map((v) => v ?? placeholder);
      if (!sandbox.call(play.target!, ...args)) return null;
      const rows = sandbox
        .attackObjects()
        .filter((o) => isUserAddress(o.rowTable) && o.row[2] === 0)
        .map((o) => ({ rowTable: o.rowTable, rowIndex: o.rowIndex, reaction: o.row[3]! }));
      seen.push(JSON.stringify(rows));
      if (k === 0) for (const r of rows) out.set(`${r.rowTable}:${r.rowIndex}`, r);
    }
    // A row that changes with what's behind the placeholder came from it.
    if (seen[0] !== seen[1]) return null;
  }
  return [...out.values()];
}

const hex = (v: number) => `0x${v.toString(16)}`;

/** The function the code at `at` is in: back to its frame's `addiu $sp, $sp, -n`. */
function functionOf(memory: Memory, at: number): number | null {
  for (let a = at; a > at - 0x4000; a -= 4) {
    const w = memory.code(a);
    if (w === null) return null;
    if (w >>> 16 === 0x27bd && (w & 0x8000) !== 0) return a;
  }
  return null;
}

/**
 * Monster `emId`'s roars, wind and tremors. `spawns` are its motions'
 * attack objects (sweepMonsterAttacks); `image`, `overlays` and `preferred`
 * as there. `slots` are the motion slots its own motion bank has, if known.
 */
export function findMonsterEffects(
  image: ImageSegment[],
  overlays: ReadonlyMap<number, ImageSegment>,
  emId: number,
  spawns: readonly AttackSpawn[],
  preferred = emId,
  slots?: ReadonlySet<number>,
): MonsterEffects | { error: string } {
  if (emId < 0 || emId >= SPAWN_SWITCH_CASES) return { error: `emID ${emId} has no spawn case` };
  const probe = new Memory();
  for (const { base, bytes } of image) probe.add(base, bytes);
  const vtable = vtableOfCase(probe, probe.u32(SPAWN_SWITCH + emId * 4));
  if (vtable === null || !isUserAddress(vtable))
    return { error: "no class vtable in its spawn case" };
  const overlay = overlayForVtable(probe, vtable, overlays, preferred);
  const segments = overlay === undefined ? image : [...image, overlays.get(overlay)!];

  const rows = new Map<string, EffectRow>();
  const add = (row: EffectRow) => {
    if (!effectOf(row.reaction)) return;
    const key = `${row.rowTable}:${row.rowIndex}`;
    if (!rows.has(key)) rows.set(key, row);
  };
  const memory = new Memory();
  for (const { base, bytes } of segments) memory.add(base, bytes.slice());
  const methods: number[] = [];
  for (let at = vtable + 8; memory.u32(at) && methods.length < 256; at += 4)
    methods.push(memory.u32(at));

  // A class several species share has motions only some of them play: a
  // spawn in a motion this species' code never plays isn't its own.
  const played = playedRecords(memory, methods, { emId, vtable });
  const table = memory.u32(RECORD_TABLES + emId * 4);
  const notes: string[] = [];
  const used =
    played.unresolved.length === 0 && isUserAddress(table)
      ? new Set(recordSlots(memory, table, played.records).used)
      : null;
  if (!used)
    notes.push(
      played.unresolved.length
        ? `record index not followed at ${played.unresolved.map(hex).join(", ")}: every motion's spawns counted`
        : "no motion record table: every motion's spawns counted",
    );
  for (const spawn of spawns)
    if (spawn.row[2] === 0 && (!used || used.has(spawn.slot)) && (!slots || slots.has(spawn.slot)))
      add({
        rowTable: spawn.rowTable,
        rowIndex: spawn.rowIndex,
        reaction: spawn.row[3]!,
        from: { slot: spawn.slot },
      });

  // The walk reads the globals the sandbox sets, so a pool or manager a
  // call is handed is the sandbox's.
  memory.w32(ATTACK_POOL_GLOBAL, POOL);
  memory.w32(MANAGER_GLOBAL, MANAGER);
  const sandbox = new Sandbox(segments);
  // An action playing only motions this species' bank lacks is another
  // species' (Congalala's roar, in the class Conga share).
  const players = new Walker(memory, { emId, vtable });
  const inAction = new Map<number, boolean>();
  const mayRun = (at: number) => {
    if (!slots || !isUserAddress(table)) return true;
    const fn = functionOf(memory, at);
    if (fn === null) return true;
    let out = inAction.get(fn);
    if (out === undefined) {
      // Its own motions: a helper it calls may play a shared one (going back to idle).
      const direct = new Set(players.walk(fn).calls.map((c) => c.at));
      const records = players
        .summary(fn)
        .filter((p) => direct.has(p.at))
        .flatMap((p) => (p.args[1] ?? []).flatMap((v) => (v.k === "c" ? [v.v | 0] : [])));
      const motions = recordSlots(memory, table, records).used;
      out = motions.length === 0 || motions.some((m) => slots.has(m));
      inAction.set(fn, out);
    }
    return out;
  };
  const unresolved = new Set<number>();
  const tried = new Set<string>();
  const follow = (plays: Play[], slot?: number) => {
    for (const play of plays) {
      // Code the walk couldn't follow may make anything.
      if (play.target === null) {
        unresolved.add(play.at);
        continue;
      }
      if (!isFactory(play.target)) continue;
      if (slot === undefined && !mayRun(play.at)) continue;
      const key = `${slot}|${JSON.stringify(play)}`;
      if (tried.has(key)) continue;
      tried.add(key);
      const made = rowsOfCall(sandbox, vtable, emId, play, slot);
      if (made === null) unresolved.add(play.at);
      else
        for (const r of made)
          add({ ...r, from: slot === undefined ? { call: play.at } : { call: play.at, slot } });
    }
  };
  // The spawner switches on the motion playing: it's followed once per
  // motion this species plays, knowing which, as the sweep runs it. Its
  // other motions' code is for the species sharing the class.
  const spawner = memory.u32(vtable + 0x80);
  // Other methods call the spawner too (through the vtable): it's left to its own walks.
  const walker = new Walker(memory, {
    watched: (t) => isFactory(t) || t === spawner,
    emId,
    vtable,
    unknownCalls: true,
  });
  for (const method of methods)
    if (method >= 0x09a00000 && method < 0x09e00000 && method !== spawner)
      follow(walker.summary(method));
  if (spawner >= 0x09a00000 && spawner < 0x09e00000)
    for (let slot = 0; slot < MOTION_SLOTS; slot++)
      if ((!used || used.has(slot)) && (!slots || slots.has(slot)))
        follow(
          new Walker(memory, {
            watched: isFactory,
            emId,
            vtable,
            motion: slot,
            unknownCalls: true,
          }).summary(spawner),
          slot,
        );

  const result: MonsterEffects = {
    rows: [...rows.values()],
    unresolved: [...unresolved].sort((a, b) => a - b),
    notes,
  };
  if (result.unresolved.length)
    notes.push(`code not followed or row not told at ${result.unresolved.map(hex).join(", ")}`);
  for (const { reaction } of result.rows) {
    const effect = effectOf(reaction)!;
    if ("roar" in effect && ROAR_ORDER.indexOf(effect.roar) > ROAR_ORDER.indexOf(result.roar!))
      result.roar = effect.roar;
    if ("wind" in effect && WIND_ORDER.indexOf(effect.wind) > WIND_ORDER.indexOf(result.wind!))
      result.wind = effect.wind;
    if ("tremor" in effect) result.tremor = true;
  }
  return result;
}

/** A monster's roar, wind and tremor in `data/`'s shape; absent where it has none. */
export interface SiteEffects {
  roar?: Roar;
  wind?: Wind;
  tremor?: true;
}

/**
 * The roars, wind and tremors of each monster in `emIds`, by emID.
 * `motionSlots` are the motion slots of each one's own motion bank. One the
 * walk fails on is left out, and `onSkip` told why; `onNote` is told why
 * another's may be incomplete (MonsterEffects.notes).
 */
export function findEffectsForMonsters(
  image: ImageSegment[],
  overlays: ReadonlyMap<number, ImageSegment>,
  emIds: readonly number[],
  motionSlots: ReadonlyMap<number, ReadonlySet<number>>,
  onSkip: (emId: number, reason: string) => void = () => {},
  onNote: (emId: number, note: string) => void = () => {},
): Map<number, SiteEffects> {
  const out = new Map<number, SiteEffects>();
  for (const emId of emIds) {
    const preferred = familyOverlayId(emId);
    const sweep = sweepMonsterAttacks(image, overlays, emId, preferred);
    const found = findMonsterEffects(
      image,
      overlays,
      emId,
      "error" in sweep ? [] : sweep.spawns,
      preferred,
      motionSlots.get(emId),
    );
    if ("error" in found) {
      onSkip(emId, found.error);
      continue;
    }
    if ("error" in sweep)
      onNote(emId, `motion sweep failed (${sweep.error}): only action code read`);
    if (!motionSlots.has(emId)) onNote(emId, "no motion bank: spawns not checked against it");
    for (const note of found.notes) onNote(emId, note);
    const effects: SiteEffects = {};
    if (found.roar) effects.roar = found.roar;
    if (found.wind) effects.wind = found.wind;
    if (found.tremor) effects.tremor = true;
    out.set(emId, effects);
  }
  return out;
}
