/**
 * Attacks a monster's action code makes, which the per-frame spawner sweep
 * (`sweepMonsterAttacks`) doesn't see: the raptors' bites and pounces,
 * Conga's and Congalala's slaps and charges.
 *
 * An action is a function the monster runs every tick while it acts, with
 * its progress in a step byte (monster +0x1D5): step 0 plays a motion
 * (PLAY_MOTION or PLAY_RECORD, a record of the species' record table) and
 * moves on, a later step waits on the motion's frame (FRAME_AT, or
 * FRAME_PAST: the frame has reached a value) and calls an attack factory,
 * and the action ends when the motion stops playing (monster +0xBC bit 0).
 *
 * The functions holding a factory call are found by following the class's
 * code (motion-use.ts's walker, as effects.ts does). Each is run in the
 * attack sandbox from step 0, tick after tick, with the play calls hooked
 * so that the motion they ask for plays from frame 0. After a tick the
 * next can go on at any frame the code asked about (at or past the current
 * one, or the same again), or with the motion over; every branch is followed, up to
 * `MAX_TICKS`, and every attack object made is read back with the motion
 * and frame it was made at, as the spawner sweep's are.
 *
 * Random choices and state from outside the action (the hunter's place,
 * the monster's rage) take whatever value the sandbox gives them, so an
 * attack only some of those reach can be missed.
 *
 * The addresses are the EU disc's (ULES01213).
 */
import {
  ATTACK_POOL_GLOBAL,
  FACTORIES,
  MANAGER,
  MANAGER_GLOBAL,
  MONSTER,
  POOL,
  Sandbox,
  SPAWN_SWITCH,
  SPAWN_SWITCH_CASES,
  overlayForVtable,
  vtableOfCase,
  type AttackSpawn,
  type ImageSegment,
} from "./attacks.js";
import { bitsToFloat, floatToBits, Memory } from "./mips.js";
import { RECORD_TABLES, Walker, recordSlots } from "./motion-use.js";

/** PLAY_MOTION(monster, record index, …) and PLAY_RECORD(monster, record index). */
const PLAYERS = [0x09ac5228, 0x09ac8ee0] as const;
/** FRAME_PAST(anim, part, f12 = frame): true once the motion's frame has reached `frame`. */
const FRAME_PAST = 0x08864408;
/** The action's step byte, and the flags whose bit 0 says a motion is playing. */
const STEP = 0x1d5;
const MOTION_FLAGS = 0xbc;
/** Part 0's animation state: +0x10 frame, +0x1C end. */
const ANIM = MONSTER + 0x80;
/** Ticks an action is followed for, and runs of it tried, at most. */
const MAX_TICKS = 16;
const MAX_RUNS = 120;
/** Argument combinations tried per action, at most. */
const MAX_ARG_COMBINATIONS = 8;

const isUserAddress = (v: number) => v >= 0x08800000 && v < 0x0a000000;
const isFactory = (t: number) => t >= FACTORIES[0] && t < FACTORIES[1];

/** The function the code at `at` is in: back to its frame's `addiu $sp, $sp, -n`. */
function functionOf(memory: Memory, at: number): number | null {
  for (let a = at; a > at - 0x4000; a -= 4) {
    const w = memory.code(a);
    if (w === null) return null;
    if (w >>> 16 === 0x27bd && (w & 0x8000) !== 0) return a;
  }
  return null;
}

/** What to do before a tick: go on at this frame, or with the motion over. */
type Choice = { frame: number } | "over";

export interface ActionAttackSweep {
  spawns: AttackSpawn[];
  /** The action functions followed. */
  actions: number[];
}

/**
 * The attacks monster `emId`'s action code makes. `motionFrames` are the
 * lengths (60 fps frames) of the motions its own bank has, by slot: an
 * action playing none of them is another species' (a class several
 * species share), and is left out.
 */
export function sweepActionAttacks(
  image: ImageSegment[],
  overlays: ReadonlyMap<number, ImageSegment>,
  emId: number,
  motionFrames: ReadonlyMap<number, number>,
  preferred = emId,
): ActionAttackSweep | { error: string } {
  if (emId < 0 || emId >= SPAWN_SWITCH_CASES) return { error: `emID ${emId} has no spawn case` };
  const probe = new Memory();
  for (const { base, bytes } of image) probe.add(base, bytes);
  const vtable = vtableOfCase(probe, probe.u32(SPAWN_SWITCH + emId * 4));
  if (vtable === null || !isUserAddress(vtable))
    return { error: "no class vtable in its spawn case" };
  const overlay = overlayForVtable(probe, vtable, overlays, preferred);
  const segments = overlay === undefined ? image : [...image, overlays.get(overlay)!];

  const memory = new Memory();
  for (const { base, bytes } of segments) memory.add(base, bytes.slice());
  memory.w32(ATTACK_POOL_GLOBAL, POOL);
  memory.w32(MANAGER_GLOBAL, MANAGER);
  const table = memory.u32(RECORD_TABLES + emId * 4);
  if (!isUserAddress(table)) return { error: "no motion record table" };
  const methods: number[] = [];
  for (let at = vtable + 8; memory.u32(at) && methods.length < 256; at += 4)
    methods.push(memory.u32(at));

  // The functions calling a factory, each with the motions it plays itself.
  const walker = new Walker(memory, { watched: isFactory, emId, vtable });
  const players = new Walker(memory, { emId, vtable });
  const actions = new Set<number>();
  for (const method of methods) {
    if (method < 0x09a00000 || method >= 0x09e00000) continue;
    for (const play of walker.summary(method)) {
      if (play.target === null || !isFactory(play.target)) continue;
      const fn = functionOf(memory, play.at);
      if (fn === null || actions.has(fn)) continue;
      const direct = new Set(players.walk(fn).calls.map((c) => c.at));
      const records = players
        .summary(fn)
        .filter((p) => direct.has(p.at))
        .flatMap((p) => (p.args[1] ?? []).flatMap((v) => (v.k === "c" ? [v.v | 0] : [])));
      const motions = recordSlots(memory, table, records).used;
      if (motions.some((m) => motionFrames.has(m))) actions.add(fn);
    }
  }

  // The arguments each action is called with (a variant: which hand, which
  // side), as constants where the callers' code gives them.
  const callArgs = new Map<number, Set<string>>();
  const callers = new Walker(memory, { watched: (t) => actions.has(t), emId, vtable });
  for (const method of methods) {
    if (method < 0x09a00000 || method >= 0x09e00000) continue;
    for (const play of callers.summary(method)) {
      if (play.target === null || !actions.has(play.target)) continue;
      // a1-a3; a0 is the monster. An argument the walk lost tries 0 and 1.
      let combos: number[][] = [[]];
      for (const arg of play.args.slice(1, 4)) {
        const values =
          arg && arg.length && arg.every((v) => v.k === "c")
            ? [...new Set(arg.map((v) => (v.k === "c" ? v.v >>> 0 : 0)))]
            : [0, 1];
        combos = combos.flatMap((c) => values.map((v) => [...c, v]));
      }
      const set = callArgs.get(play.target) ?? new Set<string>();
      for (const c of combos.slice(0, MAX_ARG_COMBINATIONS)) set.add(c.join(","));
      callArgs.set(play.target, set);
    }
  }

  const sandbox = new Sandbox(segments);
  const m = sandbox.memory;
  const asked = new Set<number>();
  for (const player of PLAYERS)
    sandbox.hooks.set(player, (cpu) => {
      const slot = m.u8(table + 8 * cpu.r[5]!);
      m.w16(MONSTER + 0x324, 1000 + slot);
      m.w16(MONSTER + 0x792, 1000 + slot);
      m.w32(ANIM + 0x10, floatToBits(0));
      m.w32(ANIM + 0x1c, floatToBits(motionFrames.get(slot) ?? 10000));
      m.w16(MONSTER + MOTION_FLAGS, m.u16(MONSTER + MOTION_FLAGS) | 1);
      return true;
    });
  sandbox.hooks.set(FRAME_PAST, (cpu) => {
    asked.add(bitsToFloat(cpu.f[12]!));
    return false;
  });

  const spawns: AttackSpawn[] = [];
  const seenSpawn = new Set<string>();
  for (const action of actions)
    for (const combo of [...(callArgs.get(action) ?? new Set(["0,0,0"]))].slice(
      0,
      MAX_ARG_COMBINATIONS,
    )) {
      const args = combo.split(",").map(Number);
      /** Runs the action along `path`; the last tick's objects and what it asked. */
      const run = (path: Choice[]) => {
        sandbox.reset();
        sandbox.setUpMonster(vtable, emId, 0, 0);
        m.w8(MONSTER + STEP, 0);
        let ok = true;
        for (const [i, choice] of path.entries()) {
          if (choice === "over") m.w16(MONSTER + MOTION_FLAGS, m.u16(MONSTER + MOTION_FLAGS) & ~1);
          else m.w32(ANIM + 0x10, floatToBits(choice.frame));
          if (i === path.length - 1) {
            sandbox.allocations = [];
            sandbox.frames = new Set();
            asked.clear();
          }
          ok = sandbox.call(action, MONSTER, ...args);
          if (!ok) break;
        }
        const slot = m.u16(MONSTER + 0x324) - 1000;
        const frame = bitsToFloat(m.u32(ANIM + 0x10));
        return {
          ok,
          slot,
          frame,
          playing: (m.u16(MONSTER + MOTION_FLAGS) & 1) === 1,
          asked: [...sandbox.frames, ...asked],
          objects: ok ? sandbox.attackObjects() : [],
          // What the action's state is, to tell runs that came to the same place.
          state: `${m.u8(MONSTER + STEP)}|${slot}|${frame}|${Buffer.from(m.bytes(MONSTER + 0x100, 0x700)).toString("base64")}`,
        };
      };
      const states = new Set<string>();
      const todo: Choice[][] = [[{ frame: 0 }]];
      let runs = 0;
      while (todo.length && runs < MAX_RUNS) {
        const path = todo.shift()!;
        runs++;
        const out = run(path);
        // A tick can leave the state as it was and still ask about frames.
        const state = `${out.state}|${[...new Set(out.asked)].sort((a, b) => a - b).join(",")}`;
        if (!out.ok || states.has(state)) continue;
        states.add(state);
        if (motionFrames.has(out.slot))
          for (const object of out.objects) {
            const key = `${out.slot}:${out.frame}:${object.rowTable}:${object.rowIndex}:${object.shapeList}`;
            if (seenSpawn.has(key)) continue;
            seenSpawn.add(key);
            spawns.push({ slot: out.slot, frame: out.frame, ...object });
          }
        if (path.length >= MAX_TICKS || !out.playing) continue;
        // The same frame again (a step that only moved on), or one asked about.
        const next = new Set([
          out.frame,
          ...out.asked.filter((f) => f >= out.frame && f < (motionFrames.get(out.slot) ?? 10000)),
        ]);
        for (const frame of [...next].sort((a, b) => a - b)) todo.push([...path, { frame }]);
        todo.push([...path, "over"]);
      }
    }
  spawns.sort((a, b) => a.slot - b.slot || a.frame - b.frame || a.rowIndex - b.rowIndex);
  return { spawns, actions: [...actions] };
}
