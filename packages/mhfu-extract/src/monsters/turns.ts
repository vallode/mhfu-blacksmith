/**
 * How far a monster turns while each of its motions plays, for the site's
 * 3D viewer. The file for one monster is
 * `public/models/monsters/emNN.turns.json`, written by `export-site`.
 *
 * The motions never turn a monster: their root bone (bone 1) only
 * translates, and in a turn the hips swing toward it and back. The turn is
 * the species' action code, which changes the monster's facing (s32 at
 * monster +0x1F4, 65536 to a full turn, forward = (sin, cos) in x and z)
 * on every 30 Hz tick, while the motion moves on two of its 60 fps frames a
 * tick. It does so two ways:
 *
 * - aimed: part of the angle to the target (+0x5D0, angle from ANGLE_TO)
 *   each tick, up to a cap the motion sets (a walking turn is about 90°);
 * - fixed: the same amount each tick whatever the target (a tail spin).
 *
 * Rather than read every species' state machines, this runs them (mips.ts).
 * An action starts through the class vtable's +0x88 entry (monster, group,
 * id, param) and runs a tick at a time through the class's runner, which
 * switches on the action's group (+0x298) and id (+0x299); the runner is
 * one of the functions the class's per-tick update (vtable +0x7C) calls.
 * The rest of that update isn't run: it takes paths of its own (a made-up
 * monster has 0 HP, so it dies). The engine's motion player isn't run
 * either, since the sandbox has no motion data, so each tick this plays
 * the motions itself, from their lengths and loops, as the engine does:
 * part k's block at +0x80 + 0x40k has the frame (+0x10), speed (+0x14),
 * loop start (+0x18), end (+0x1C) and flags (+0x3C: bit 0 while it plays,
 * cleared the tick it ends or loops; bit 1 if it loops), and its motion is
 * +0x324 + 2k (1000 + 200k + the slot).
 *
 * Every action of groups 0 to 3 (idle, movement and attacks; later groups
 * are reactions and set pieces that need the world around them) runs with
 * the target to the right, to the left and behind. Each time a motion plays
 * the facing it adds is kept against its frames; for each slot the play that
 * turns most is the one written. A slot that turns the same with the target
 * anywhere is fixed; any other is aimed, written as it turns toward a target
 * at its side (behind only for a slot that turns for nothing else). Turns
 * the action makes before it plays a motion of its own (a snap toward the
 * target) don't count for the motion that was playing.
 *
 * The addresses are the EU disc's (ULES01213): `export-site` runs this on
 * that disc only.
 */
import {
  ALLOC,
  ATTACK_POOL_GLOBAL,
  MANAGER,
  MANAGER_GLOBAL,
  MONSTER,
  POOL,
  SPAWN_SWITCH,
  SPAWN_SWITCH_CASES,
  overlayForVtable,
  vtableOfCase,
  type ImageSegment,
} from "./attacks.js";
import { Cpu, Memory, StepLimitError, floatToBits } from "./mips.js";
import { RECORD_TABLES } from "./motion-use.js";

/** The angle (u16) from the position a1 points at to the one a2 points at: VFPU, so done here. */
const ANGLE_TO = 0x09ac8af0;
/** PLAY_MOTION(monster, record index, …) and PLAY_RECORD(monster, record index). */
const PLAYERS = [0x09ac5228, 0x09ac8ee0] as const;

const HEAP = 0x0c214000;
const SCRATCH = 0x0c000000;
const SCRATCH_SIZE = 0x800000;
const STACK_TOP = 0x0c7f0000;
const RETURN = 0x0c7ff000;
const STEP_LIMIT = 300_000;

/** Monster fields (see the top). */
const FACING = 0x1f4;
const POSITION = 0x200;
const TARGET = 0x5d0;
const PARTS = 0x1a2;
const MOTION = 0x324;
const RECORDS = 0x640;
const SPEED = 0x4b0;
const GROUP = 0x298;
const ID = 0x299;
const THINK = 0x4b5;
/** Body parts a motion can play on (body, head, tail). */
const PART_COUNT = 3;

/** Action groups tried (0 idle, 1 movement, 2 and 3 attacks) and ids in each. */
const GROUPS = 4;
const IDS = 32;
/** Ticks an action runs at most (10 seconds). */
const MAX_TICKS = 300;
/** Where the target stands, model units from the monster: right, left and behind. */
const TARGETS: readonly (readonly [number, number])[] = [
  [-2000, 0],
  [2000, 0],
  [0, -2000],
];
/** Code a runner is looked for in: game_task and the per-monster overlays. */
const CODE_RANGE = [0x09a00000, 0x09e00000] as const;

/** A motion's timing, as the engine plays it (60 fps frames). */
export interface MotionTiming {
  slot: number;
  frames: number;
  loop: boolean;
  loopStart: number;
}

/** How a monster turns while one motion plays. */
export interface SlotTurn {
  /** Toward the target (aimed) or the same wherever it is (fixed). */
  aimed: boolean;
  /**
   * Facing added since the motion started, in 1/65536 turns, at its frames
   * 0, 2, 4, …: one value a tick. Positive turns toward the monster's left (+X).
   */
  yaw: number[];
}

export type MonsterTurnSweep =
  { turns: Map<number, SlotTurn>; runner: number; overlay?: number } | { error: string };

const isCode = (a: number) => a >= CODE_RANGE[0] && a < CODE_RANGE[1];
const isPrologue = (w: number) => w >>> 16 === 0x27bd && (w & 0x8000) !== 0;

/** A function's words, from `start` to the next one's prologue. */
function body(memory: Memory, start: number): number[] {
  const words: number[] = [];
  for (let at = start; words.length < 4000; at += 4) {
    const w = memory.code(at);
    if (w === null || (at !== start && isPrologue(w))) break;
    words.push(w);
  }
  return words;
}

/** True for a function that loads the action group (`lbu r, 0x298(…)`) and jumps through a table soon after. */
function isRunner(memory: Memory, fn: number): boolean {
  const words = body(memory, fn);
  return words.some(
    (w, i) =>
      w >>> 26 === 0x24 &&
      (w & 0xffff) === GROUP &&
      words
        .slice(i, i + 14)
        .some((x) => x >>> 26 === 0 && (x & 0x3f) === 0x08 && ((x >>> 21) & 31) !== 31),
  );
}

/** Functions the class's update calls (and they call), that look like its action runner. */
export function runnerCandidates(memory: Memory, update: number): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  let level = [update];
  for (let depth = 0; depth < 2; depth++) {
    const next: number[] = [];
    for (const fn of level) {
      if (seen.has(fn)) continue;
      seen.add(fn);
      for (const w of body(memory, fn)) {
        if (w >>> 26 !== 0x03) continue;
        const target = (0x08000000 | ((w & 0x3ffffff) << 2)) >>> 0;
        if (!isCode(target)) continue;
        next.push(target);
        if (!out.includes(target) && isRunner(memory, target)) out.push(target);
      }
    }
    level = next;
  }
  return out;
}

/** One play of a motion: its slot and the facing after each of its ticks. */
interface Play {
  slot: number;
  yaw: number[];
  /**
   * Whether the action played it: false for what was playing before the
   * action started one (the idle the sandbox starts in), which can be
   * turned by an action that snaps to its target before its own motion.
   */
  played: boolean;
}

class TurnSandbox {
  readonly memory = new Memory();
  private heap = HEAP;
  private played: number[] = [];

  constructor(
    image: ImageSegment[],
    private readonly vtable: number,
    private readonly emId: number,
    private readonly timings: ReadonlyMap<number, MotionTiming>,
  ) {
    for (const { base, bytes } of image) this.memory.add(base, bytes.slice());
    this.memory.add(SCRATCH, new Uint8Array(SCRATCH_SIZE));
    this.memory.w32(ATTACK_POOL_GLOBAL, POOL);
    this.memory.w32(MANAGER_GLOBAL, MANAGER);
    this.memory.w32(MANAGER + 0x1220, MONSTER);
    this.memory.mark();
  }

  private call(fn: number, ...args: number[]): boolean {
    const m = this.memory;
    const cpu = new Cpu(m);
    cpu.hooks.set(ALLOC, (c) => {
      c.r[2] = this.heap;
      this.heap += (c.r[5]! + 0x3f) & ~0xf;
      return true;
    });
    cpu.hooks.set(ANGLE_TO, (c) => {
      const from = c.r[5]!;
      const to = c.r[6]!;
      const dx = m.f32(to) - m.f32(from);
      const dz = m.f32(to + 8) - m.f32(from + 8);
      c.r[2] = Math.round((Math.atan2(dx, dz) / (2 * Math.PI)) * 65536) & 0xffff;
      return true;
    });
    for (const player of PLAYERS)
      cpu.hooks.set(player, (c) => {
        this.played.push(m.u8(m.u32(c.r[4]! + RECORDS) + 8 * c.r[5]!));
        return false;
      });
    cpu.r[29] = STACK_TOP;
    cpu.r[31] = RETURN;
    args.forEach((a, i) => (cpu.r[4 + i] = a >>> 0));
    try {
      cpu.run(fn, RETURN, STEP_LIMIT);
      return true;
    } catch (err) {
      if (err instanceof StepLimitError) return false;
      throw err;
    }
  }

  private block(part: number) {
    return MONSTER + 0x80 + 0x40 * part;
  }

  /** The slot part `part` plays, from its motion id. */
  private slotOf(part: number): number {
    return this.memory.u16(MONSTER + MOTION + 2 * part) - 1000 - 200 * part;
  }

  /** Gives part `part`'s block the length and loop of the motion it now plays. */
  private time(part: number): void {
    const m = this.memory;
    const timing = this.timings.get(this.slotOf(part));
    if (!timing) return;
    const block = this.block(part);
    m.w32(block + 0x1c, floatToBits(timing.frames - 1));
    m.w32(block + 0x18, floatToBits(timing.loopStart));
    const flags = m.u16(block + 0x3c);
    m.w16(block + 0x3c, (timing.loop ? flags | 2 : flags & ~2) | 1);
  }

  /** Plays action `group`.`id` with the target at `target`; the plays its body part made. */
  run(group: number, id: number, target: readonly [number, number]): Play[] {
    const m = this.memory;
    m.rollback();
    this.heap = HEAP;
    m.w32(MONSTER, this.vtable);
    m.w8(MONSTER + 0x1e8, this.emId);
    m.w16(MONSTER + PARTS, PART_COUNT);
    m.w32(MONSTER + 0x220, floatToBits(1));
    m.w32(MONSTER + RECORDS, m.u32(RECORD_TABLES + 4 * this.emId));
    m.w32(MONSTER + SPEED, floatToBits(1));
    m.w32(MONSTER + POSITION, 0);
    m.w32(MONSTER + TARGET, floatToBits(target[0]));
    m.w32(MONSTER + TARGET + 8, floatToBits(target[1]));
    m.w16(MONSTER + MOTION, 1001);
    m.w8(MONSTER + GROUP, group);
    m.w8(MONSTER + ID, id);
    this.played = [];
    if (!this.call(m.u32(this.vtable + 0x88), MONSTER, group, id, 0)) return [];
    const startedWith = this.played;
    const runner = this.runner;
    const known = Array.from({ length: PART_COUNT }, (_, k) => {
      this.time(k);
      return { motion: m.u16(MONSTER + MOTION + 2 * k), frame: m.f32(this.block(k) + 0x10) };
    });

    const plays: Play[] = [];
    let play: Play | null = null;
    let facing = m.u32(MONSTER + FACING) | 0;
    for (let tick = 0; tick < MAX_TICKS; tick++) {
      for (let k = 0; k < PART_COUNT; k++) {
        const block = this.block(k);
        const speed = 2 * m.f32(MONSTER + SPEED);
        m.w32(block + 0x14, floatToBits(speed));
        const frame = m.f32(block + 0x10);
        const end = m.f32(block + 0x1c);
        const flags = m.u16(block + 0x3c);
        if (frame + speed <= end) {
          m.w32(block + 0x10, floatToBits(frame + speed));
          m.w16(block + 0x3c, flags | 1);
        } else {
          if (flags & 2) m.w32(block + 0x10, m.u32(block + 0x18));
          else m.w32(block + 0x10, floatToBits(end));
          m.w16(block + 0x3c, flags & ~1);
        }
      }
      m.w8(MONSTER + THINK, 0);
      this.played = [];
      if (!this.call(runner, MONSTER)) break;
      let restarted = false;
      for (let k = 0; k < PART_COUNT; k++) {
        const motion = m.u16(MONSTER + MOTION + 2 * k);
        let frame = m.f32(this.block(k) + 0x10);
        const before = known[k]!;
        const sameAgain =
          motion === before.motion &&
          frame >= before.frame - 0.5 &&
          this.played.includes(this.slotOf(k));
        if (sameAgain) {
          m.w32(this.block(k) + 0x10, 0);
          frame = 0;
        }
        if (sameAgain || motion !== before.motion || frame < before.frame - 0.5) {
          this.time(k);
          if (k === 0) restarted = true;
        }
        known[k] = { motion, frame };
      }
      const now = m.u32(MONSTER + FACING) | 0;
      const turned = ((now - facing) << 16) >> 16;
      facing = now;
      if (restarted || !play) {
        const slot = this.slotOf(0);
        const played: boolean =
          this.played.includes(slot) ||
          (play ? play.slot === slot && play.played : startedWith.includes(slot));
        play = { slot, yaw: [0], played };
        plays.push(play);
      }
      play.yaw.push(play.yaw[play.yaw.length - 1]! + turned);
      if (m.u8(MONSTER + THINK)) break;
    }
    return plays;
  }

  runner = 0;
}

/** Total turn of a play. */
const total = (play: Play) => play.yaw[play.yaw.length - 1]!;

/**
 * How each of monster `emId`'s motions turns it. `image` is the game with no
 * monster overlay (the EBOOT's segments, game_task and game_sub);
 * `overlays` the emNN.ovl files by emID, `preferred` the one to pick on a
 * tie (overlayForVtable); `timings` its motions' lengths and loops.
 */
export function sweepMonsterTurns(
  image: ImageSegment[],
  overlays: ReadonlyMap<number, ImageSegment>,
  emId: number,
  timings: readonly MotionTiming[],
  preferred = emId,
): MonsterTurnSweep {
  if (emId < 0 || emId >= SPAWN_SWITCH_CASES) return { error: `emID ${emId} has no spawn case` };
  const probe = new Memory();
  for (const { base, bytes } of image) probe.add(base, bytes);
  const vtable = vtableOfCase(probe, probe.u32(SPAWN_SWITCH + emId * 4));
  if (vtable === null) return { error: "no class vtable in its spawn case" };
  const overlay = overlayForVtable(probe, vtable, overlays, preferred);
  const segments = overlay === undefined ? image : [...image, overlays.get(overlay)!];
  const sandbox = new TurnSandbox(segments, vtable, emId, new Map(timings.map((t) => [t.slot, t])));
  const candidates = runnerCandidates(sandbox.memory, sandbox.memory.u32(vtable + 0x7c));
  if (candidates.length === 0) return { error: "no action runner found" };

  let best: { turns: Map<number, SlotTurn>; runner: number } | null = null;
  for (const runner of candidates) {
    sandbox.runner = runner;
    // Per slot, the play that turns most with the target at each place.
    const bySlot = new Map<number, (Play | undefined)[]>();
    for (let group = 0; group < GROUPS; group++)
      for (let id = 0; id < IDS; id++)
        TARGETS.forEach((target, t) => {
          for (const play of sandbox.run(group, id, target)) {
            if (!play.played || total(play) === 0 || !timings.some((x) => x.slot === play.slot))
              continue;
            const plays = bySlot.get(play.slot) ?? [];
            bySlot.set(play.slot, plays);
            if (!plays[t] || Math.abs(total(play)) > Math.abs(total(plays[t]!))) plays[t] = play;
          }
        });
    const turns = new Map<number, SlotTurn>();
    for (const [slot, plays] of [...bySlot].sort((a, b) => a[0] - b[0])) {
      const seen = plays.filter((p): p is Play => p !== undefined);
      const fixed =
        seen.length === TARGETS.length && seen.every((p) => total(p) === total(seen[0]!));
      // An aimed turn as it goes toward a target at its side, so mirrored
      // slots match; behind only for a slot that turns for nothing else.
      const shown = fixed ? seen : plays.slice(0, 2).filter((p): p is Play => p !== undefined);
      const most = (shown.length ? shown : seen).reduce((a, b) =>
        Math.abs(total(b)) > Math.abs(total(a)) ? b : a,
      );
      turns.set(slot, { aimed: !fixed, yaw: most.yaw });
    }
    if (!best || turns.size > best.turns.size) best = { turns, runner };
  }
  return overlay === undefined ? best! : { ...best!, overlay };
}

/** The site's file for a monster: `{ "turns": [{ slot, aimed?, yaw: [degrees at frames 0, 2, 4, …] }] }`. */
export interface SiteTurns {
  turns: { slot: number; aimed?: true; yaw: number[] }[];
}

/** Turns as the site reads them, in degrees to a tenth. */
export function buildSiteTurns(turns: ReadonlyMap<number, SlotTurn>): SiteTurns {
  return {
    turns: [...turns].map(([slot, turn]) => ({
      slot,
      ...(turn.aimed && { aimed: true as const }),
      yaw: turn.yaw.map((v) => Math.round((v / 65536) * 3600) / 10),
    })),
  };
}
