/**
 * Which of a monster's motions the game can play, so the site can mark the
 * rest unused: motions left in the bank that no code ever plays.
 *
 * A monster plays a motion by its index in a table of 8-byte records
 * (0x09BD3780[emID], kept at monster `+0x640`): byte 0 is the motion's
 * slot, byte 1 the body part it's for (-1 every part), byte 2 a blend, and
 * byte 3, where set, an index into a shared table the monster can switch to
 * (below). Two functions in game_task play one, PLAY_MOTION(monster, index,
 * blend, …) and PLAY_RECORD(monster, index), and no monster code writes its
 * motion (`+0x324`) any other way. The tables are near enough the identity
 * (record n plays slot n), so which motions are used is up to the code: the
 * record indices the monster's class hands those two.
 *
 * This reads them out of the class's code without running it. From every
 * method in the class's vtable it follows the code, both ways at every
 * branch and through jump tables, keeping for each register the set of
 * values it can hold: constants, the function's own arguments (a0-a3, then
 * t0-t3), what they point at, the stack, or a call's result. A function's
 * summary is the plays it makes, which object on and which index, in those
 * terms; a caller puts its own values in. A play on another object (one a
 * call returned, or one the monster points at: effects, attack objects)
 * counts its constant records as used too, in case that object is the
 * monster, but an index there that can't be followed is let go. Every call
 * to the two players on the disc, tail calls included, is reached this way
 * from some class, so no monster motion is played from anywhere else.
 *
 * Species sharing a class (Rathian and Rathalos and their variants) aren't
 * told apart: a motion one of them plays counts as used for all, which can
 * only under-report unused motions. Where an index can't be followed (worked
 * out from state, or handed in from outside) the result is `uncertain` and
 * the export writes nothing for that monster.
 *
 * Byte 3: with monster `+0x638` bit 0 set, playing a record whose byte 3 is
 * set switches the monster's table to the shared one (0x09BD38F0) for good,
 * so index i then plays shared record i. The shared records are Lao-Shan
 * Lung's alternates of its walking motions 1-10 (slots 20-31); what sets
 * the bit wasn't found, so for a table holding such records the shared
 * table's slots are `undecided`, neither used nor unused.
 *
 * The addresses are the EU disc's (ULES01213).
 */
import type { ImageSegment } from "./attacks.js";
import { overlayForVtable, vtableOfCase } from "./attacks.js";
import { Memory } from "./mips.js";

const SPAWN_SWITCH = 0x09c0ccf8;
const SPAWN_SWITCH_CASES = 90;
/** PLAY_MOTION(monster, record index, blend, …) and PLAY_RECORD(monster, record index). */
const PLAY_MOTION = 0x09ac5228;
const PLAY_RECORD = 0x09ac8ee0;
const PLAYERS = new Set([PLAY_MOTION, PLAY_RECORD]);
/** Each emID's motion record table. */
export const RECORD_TABLES = 0x09bd3780;
/** Record indices above this aren't taken as real. */
const MAX_RECORDS = 0x200;
/** The shared record table byte 3 points into, and its length (row 11 on is other data). */
const SHARED_RECORDS = 0x09bd38f0;
const SHARED_RECORD_COUNT = 11;
/** Code the walk follows into: game_task and the per-monster overlays (the EBOOT's is library code). */
const CODE_RANGE = [0x09a00000, 0x09e00000] as const;
/** Where the per-monster overlays (emNN.ovl) load. */
const EM_OVERLAY_START = 0x09d1a180;
const isUserAddress = (v: number) => v >= 0x08800000 && v < 0x0a000000;

/** At most this many values for a register before it counts as anything. */
const MAX_VALUES = 48;
/** Instruction visits per function before giving up on it. */
const MAX_VISITS = 40_000;
/** Rounds a join point may change before what still changes is widened to anything. */
const WIDEN_AFTER = 3;
/**
 * How far back from a method load its object's vtable load is looked for:
 * further when following one species, whose walk counts a call it can't
 * place as code not followed rather than ignoring it.
 */
const VTABLE_LOOKBACK = 4;
const SPECIES_VTABLE_LOOKBACK = 8;
/** Functions walked inside one another to find what a call returns (Walker.returnOf). */
const MAX_RETURN_DEPTH = 6;
/** Call depth from a vtable method; a function past it may play anything. */
const MAX_DEPTH = 24;

/**
 * One value a register can hold:
 * - `c`: a constant. When following one species (WalkerOptions.emId),
 *   `src` says where it came from: `sp`, worked out from the monster's
 *   species byte, the only constants branches are decided on; `mem`, read
 *   from the image (game state, whose value there means nothing)
 * - `a`: the function's argument register `n` (ARG_REGS) plus `off`
 * - `l`: what that argument plus `off` points at, `size` bytes, `signed`
 * - `s`: the stack pointer at entry plus `off`
 * - `r`: what a call returned (a new object, or one looked up), or a pointer into it
 * - `m`: the method at `off` in argument `n`'s vtable (only when following one species)
 */
type Value =
  | { k: "r" }
  | { k: "c"; v: number; src?: Src }
  | { k: "a"; n: number; off: number }
  | { k: "l"; n: number; off: number; size: number; signed: boolean }
  | { k: "s"; off: number }
  | { k: "m"; n: number; off: number };

type Src = "sp" | "mem";
/** What a constant worked out from two others came from: memory over the species over neither. */
const mix = (a: Src | undefined, b: Src | undefined): Src | undefined =>
  a === "mem" || b === "mem" ? "mem" : (a ?? b);

/** A register's possible values, or null for anything. */
type Values = ReadonlyMap<string, Value> | null;

const keyOf = (v: Value): string =>
  v.k === "r"
    ? "r"
    : v.k === "c"
      ? `${v.src === "sp" ? "e" : v.src === "mem" ? "m" : "c"}${v.v >>> 0}`
      : v.k === "a"
        ? `a${v.n}:${v.off}`
        : v.k === "l"
          ? `l${v.n}:${v.off}:${v.size}${v.signed ? "s" : "u"}`
          : v.k === "s"
            ? `s${v.off}`
            : `m${v.n}:${v.off}`;

/** A constant, and where it came from. */
const cv = (v: number, src?: Src): Value =>
  src ? { k: "c", v: v >>> 0, src } : { k: "c", v: v >>> 0 };

function values(list: Value[]): Values {
  if (list.length > MAX_VALUES) return null;
  const out = new Map<string, Value>();
  for (const value of list) {
    const v: Value = value.k === "c" ? cv(value.v, value.src) : value;
    out.set(keyOf(v), v);
  }
  return out.size > MAX_VALUES ? null : out;
}
const constant = (v: number): Values => values([{ k: "c", v }]);

function join(a: Values, b: Values): Values {
  if (a === null || b === null) return null;
  if (a === b) return a;
  let subset = true;
  for (const k of b.keys())
    if (!a.has(k)) {
      subset = false;
      break;
    }
  if (subset) return a;
  const out = new Map(a);
  for (const [k, v] of b) out.set(k, v);
  return out.size > MAX_VALUES ? null : out;
}

function sameValues(a: Values, b: Values): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.size !== b.size) return false;
  for (const k of a.keys()) if (!b.has(k)) return false;
  return true;
}

/** Applies `f` to every value; null if `f` gives null for any. */
function mapValues(a: Values, f: (v: Value) => Value | Value[] | null): Values {
  if (a === null) return null;
  const out: Value[] = [];
  for (const v of a.values()) {
    const r = f(v);
    if (r === null) return null;
    if (Array.isArray(r)) out.push(...r);
    else out.push(r);
  }
  return values(out);
}

/** Every pair of constants; null unless both are all constants. */
function constPairs(a: Values, b: Values, f: (x: number, y: number) => number): Values {
  if (a === null || b === null) return null;
  const out: Value[] = [];
  for (const x of a.values())
    for (const y of b.values()) {
      if (x.k !== "c" || y.k !== "c") return null;
      out.push(cv(f(x.v, y.v), mix(x.src, y.src)));
    }
  return values(out);
}

const onlyZero = (a: Values) => a !== null && a.size === 1 && a.has("c0");
const BOOL = values([
  { k: "c", v: 0 },
  { k: "c", v: 1 },
]);

interface State {
  regs: Values[];
  /** Stack slots by offset from the stack pointer at entry. */
  stack: Map<number, Values>;
  /**
   * The monster's fields the function wrote since its last call, by
   * `offset:size` (only when following one species).
   */
  fields: Map<string, Values>;
}

const cloneState = (s: State): State => ({
  regs: s.regs.slice(),
  stack: new Map(s.stack),
  fields: new Map(s.fields),
});

function joinMaps<K>(a: Map<K, Values>, b: Map<K, Values>): Map<K, Values> {
  const out = new Map<K, Values>();
  for (const [k, v] of a) if (b.has(k)) out.set(k, join(v, b.get(k)!));
  return out;
}

function sameMaps<K>(a: Map<K, Values>, b: Map<K, Values>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (!b.has(k) || !sameValues(v, b.get(k)!)) return false;
  return true;
}

/** Fields written on only one side may hold anything after the join: not what wasn't written. */
function joinFields(a: Map<string, Values>, b: Map<string, Values>): Map<string, Values> {
  const out = joinMaps(a, b);
  for (const [k] of a) if (!b.has(k)) out.set(k, null);
  for (const [k] of b) if (!a.has(k)) out.set(k, null);
  return out;
}

/** Sets the field at `at` (`size` bytes) to `v`, forgetting every field it overlaps. */
function writeField(fields: Map<string, Values>, at: number, size: number, v: Values) {
  for (const k of [...fields.keys()]) {
    const [off, n] = k.split(":").map(Number) as [number, number];
    if (off < at + size && at < off + n) fields.delete(k);
  }
  fields.set(`${at}:${size}`, v);
}

/**
 * Registers instruction `w` may write (over-counted: an instruction only
 * some of whose forms write a register counts as writing it).
 */
function writes(w: number): number[] {
  const op = w >>> 26;
  const rt = (w >>> 16) & 31;
  const rd = (w >>> 11) & 31;
  if (op === 0x00) {
    const fn = w & 0x3f;
    // jr, syscall, break, sync, mthi, mtlo, mult, div, madd, msub
    if (
      [0x08, 0x0c, 0x0d, 0x0f, 0x11, 0x13, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x2e, 0x2f].includes(
        fn,
      )
    )
      return [];
    return [rd];
  }
  if (op === 0x1c || op === 0x1f) return [rd, rt];
  if (op === 0x03) return [31];
  if (op === 0x01 && (rt & 0x10) !== 0) return [31]; // bltzal, bgezal
  if ((op >= 0x08 && op <= 0x0f) || (op >= 0x20 && op <= 0x27) || op === 0x30 || op === 0x38)
    return [rt];
  if ((op === 0x11 || op === 0x12) && ((w >>> 21) & 31) <= 3) return [rt]; // mfc1, cfc1, mfv, mfvc
  return [];
}

function joinState(a: State, b: State): State {
  const regs = a.regs.map((v, i) => join(v, b.regs[i]!));
  return { regs, stack: joinMaps(a.stack, b.stack), fields: joinFields(a.fields, b.fields) };
}

function sameState(a: State, b: State): boolean {
  for (let i = 0; i < 32; i++) if (!sameValues(a.regs[i]!, b.regs[i]!)) return false;
  return sameMaps(a.stack, b.stack) && sameMaps(a.fields, b.fields);
}

/** Argument registers: a0-a3, then t0-t3 (the PSP's calling convention). */
const ARG_REGS = [4, 5, 6, 7, 8, 9, 10, 11];
/** Registers a call may change: at, v0-v1, a0-a3, t0-t9, ra. */
const CALLER_SAVED = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 24, 25, 31];

interface CallSite {
  at: number;
  /** Where it goes; empty when that can't be told. */
  targets: number[];
  /** The argument registers at the call (ARG_REGS). */
  args: Values[];
  /** Its target can't be told and it isn't one of the monster's own methods. */
  unknown?: true;
}

/** One function's calls, found by following its code. */
interface Walked {
  calls: CallSite[];
  /** True if the walk hit its limit or code it couldn't follow. */
  partial: boolean;
  /** What it returns in v0, or null for anything. */
  returns: Values;
}

/**
 * A call a function makes, directly or through what it calls, to one of the
 * functions watched (the motion players, by default): which one (null: code
 * not followed, which may call anything, at `at`), and what each argument
 * register held (null: can't tell), in terms of the function's own arguments.
 */
export interface Play {
  target: number | null;
  args: (Value[] | null)[];
  /** The watched call's site, or the code not followed. */
  at: number;
  /**
   * Per argument, where the walk lost track of it: the call that handed
   * it something the walk couldn't follow (an argument holding a stack
   * pointer was never followed, and stays at `at`).
   */
  lostAt: number[];
}

/** A value an argument of a watched call held. */
export type PlayValue = Value;

const playKey = (p: Play) =>
  `${p.target ?? `?${p.at}`}|${p.args.map((a, i) => (a ? a.map(keyOf).join(",") : `?${p.lostAt[i]}`)).join("|")}`;

const unknownPlay = (at: number): Play => ({
  target: null,
  args: ARG_REGS.map(() => null),
  at,
  lostAt: ARG_REGS.map(() => at),
});

/** What the walker looks for. */
export interface WalkerOptions {
  /** Calls to record rather than follow; the motion players by default. */
  watched?: (target: number) => boolean;
  /**
   * The species, for a class several species share: a byte load at +0x1E8
   * from the monster (the method's `this`, or an argument a callee was
   * handed it in) reads it. A branch or switch on what's worked out from it
   * takes only the side this species would, so code for another species
   * isn't followed; branches on anything else (game state read from the
   * image, whose values there mean nothing) are followed both ways.
   */
  emId?: number;
  /** Count a call whose target can't be told (but a method of the monster's own) as code not followed. */
  unknownCalls?: boolean;
  /**
   * With `emId`: the monster's class vtable, so a call through one of its
   * methods (`this->vtable[off]`) goes to that method and what it returns
   * is known (a species test such as "is a Blango or a Conga").
   */
  vtable?: number;
  /**
   * With `emId`: the motion slot the monster plays, for its spawner (which
   * switches on it), so only that motion's code is followed.
   */
  motion?: number;
}

/** The monster's species byte, which family classes branch on. */
const SPECIES_OFFSET = 0x1e8;
/** Halfwords holding the motion the monster plays, 1000 + its slot (attacks.ts's setUpMonster). */
const MOTION_OFFSETS = [0x324, 0x792];

const s16 = (v: number) => (v << 16) >> 16;
const sorted = (s: Set<number>) => [...s].sort((a, b) => a - b);
const lessThan = (signed: boolean) => (x: number, y: number) =>
  (signed ? (x | 0) < (y | 0) : x >>> 0 < y >>> 0) ? 1 : 0;

/** Bit i: argument register ARG_REGS[i] holds the monster (at offset 0). */
type SelfMask = number;
const THIS: SelfMask = 1;
const DEEP_KEY = "deep";

export class Walker {
  /** Keyed by entry and SelfMask: what's the monster changes what the species fold sees. */
  private readonly walked = new Map<string, Walked>();
  private readonly summaries = new Map<string, Play[]>();
  private readonly busy = new Set<string>();
  /**
   * Where the summary being worked out was cut short: functions it reached
   * again while still working them out (recursion), or DEEP_KEY past MAX_DEPTH.
   * A summary is cached only once nothing it depends on was cut, so one
   * found partway through a cycle isn't reused from elsewhere.
   */
  private cuts = new Set<string>();
  /** Calls to the watched functions followed. */
  readonly playerSites = new Set<number>();
  private readonly watched: (target: number) => boolean;
  private readonly emId: number | undefined;
  private readonly motion: number | undefined;
  private readonly unknownCalls: boolean;
  /** The SelfMask of the function being walked. */
  private self: SelfMask = 0;
  /** Functions being walked, by entry and SelfMask: returnOf walks callees from inside a walk. */
  private readonly walking = new Set<string>();
  private readonly vtable: number | undefined;
  /**
   * Where returnOf gave up for the walk being worked out: functions being
   * walked already (recursion), or DEEP_KEY past MAX_RETURN_DEPTH. As with
   * `cuts`, a walk is cached only once nothing it depends on was cut, so a
   * species test lost deep in one walk doesn't stay lost from elsewhere.
   */
  private returnCuts = new Set<string>();
  /**
   * Walks cut only by MAX_RETURN_DEPTH, with the depth (functions being
   * walked) they were walked at: good wherever that many or more are.
   */
  private readonly shallow = new Map<string, { depth: number; walked: Walked }>();

  constructor(
    private readonly memory: Memory,
    options: WalkerOptions = {},
  ) {
    this.watched = options.watched ?? ((t) => PLAYERS.has(t));
    this.emId = options.emId;
    this.motion = options.motion;
    this.unknownCalls = options.unknownCalls ?? false;
    this.vtable = options.emId === undefined ? undefined : options.vtable;
  }

  /** Follows callees for mayPlay: one species, any motion, the motion players watched. */
  private players: Walker | undefined;

  /**
   * Whether a call to `targets` handed `args` may play a motion, so the one
   * WalkerOptions.motion says is playing is no longer known: a call that
   * can't be told, a motion player, or one whose code reaches either.
   */
  private mayPlay(targets: number[], args: Values[]): boolean {
    if (this.motion === undefined) return false;
    if (targets.length === 0) return true;
    this.players ??= new Walker(this.memory, { emId: this.emId, vtable: this.vtable });
    const self = this.selfOf(args, this.self);
    return targets.some(
      (t) => PLAYERS.has(t) || (this.isCode(t) && this.players!.summary(t, 0, self).length > 0),
    );
  }

  /** The monster's methods a call through `v` goes to, when it's one of them and its vtable is known. */
  private ownMethods(v: Values): number[] {
    if (this.vtable === undefined || v === null) return [];
    const out: number[] = [];
    for (const x of v.values()) {
      if (x.k !== "m" || !((this.self >> (x.n - 4)) & 1)) return [];
      const at = this.vtable + x.off;
      if (!isUserAddress(at) || this.memory.code(at & ~3) === null) return [];
      const target = this.memory.u32(at);
      if (!this.isCode(target)) return [];
      out.push(target);
    }
    return out;
  }

  private isCode(address: number): boolean {
    return (
      address >= CODE_RANGE[0] && address < CODE_RANGE[1] && this.memory.code(address) !== null
    );
  }

  /**
   * True unless `address` is in the overlay slot and doesn't look like a
   * function's start. Only asked of calls from game_task: an overlay's own
   * calls land on its own functions, prologue or not.
   */
  private isFunctionStart(address: number): boolean {
    if (address < EM_OVERLAY_START) return true;
    const word = this.memory.code(address);
    if (word === null) return false;
    // addiu $sp, $sp, -n; or anything just after a `jr $ra; delay slot`
    return (
      (word >>> 16 === 0x27bd && (word & 0x8000) !== 0) ||
      this.memory.code(address - 8) === 0x03e00008
    );
  }

  /** Reads `size` bytes at a constant address; null outside the image. */
  private load(address: number, size: number, signed: boolean): number | null {
    if (!isUserAddress(address) || address % size !== 0) return null;
    if (this.memory.code(address & ~3) === null) return null;
    const v =
      size === 1
        ? this.memory.u8(address)
        : size === 2
          ? this.memory.u16(address)
          : this.memory.u32(address);
    return signed ? (size === 1 ? (v << 24) >> 24 : size === 2 ? s16(v) : v | 0) : v;
  }

  /**
   * The object register if `jr reg` / `jalr reg` at `at` calls a method
   * through an object's vtable (`lw reg, off(t)` after `lw t, 0(obj)`), or
   * null. A monster's own methods are all walked from its vtable anyway.
   */
  private virtualObject(at: number, reg: number): number | null {
    const lookback = this.emId === undefined ? VTABLE_LOOKBACK : SPECIES_VTABLE_LOOKBACK;
    // Whether an instruction between `from` and `to` words back writes `r`.
    const written = (r: number, from: number, to: number) => {
      for (let i = from; i < to; i++) {
        const w = this.memory.code(at - 4 * i);
        if (w === null || writes(w).includes(r)) return true;
      }
      return false;
    };
    for (let k = 1; k <= 4; k++) {
      const w = this.memory.code(at - 4 * k);
      if (w === null) return null;
      if (w >>> 26 === 0x23 && ((w >>> 16) & 31) === reg) {
        if (written(reg, 1, k)) return null;
        const base = (w >>> 21) & 31;
        for (let j = k + 1; j <= k + lookback; j++) {
          const v = this.memory.code(at - 4 * j);
          if (v === null) return null;
          if (writes(v).includes(base)) {
            if (v >>> 26 !== 0x23 || (v & 0xffff) !== 0) return null;
            const obj = (v >>> 21) & 31;
            // The object must still be in its register at the call.
            return written(obj, 1, j) ? null : obj;
          }
        }
        return null;
      }
    }
    return null;
  }

  /**
   * Whether a call at `at` through `reg`, whose target can't be told, may
   * go to code not followed: anything but a method of the monster itself.
   */
  private unknownCall(at: number, reg: number, before: State): boolean {
    const target = before.regs[reg]!;
    if (target !== null && [...target.values()].every((x) => x.k === "m"))
      return ![...target.values()].every(
        (x) => x.k === "m" && (x.n === 4 || (this.self >> (x.n - 4)) & 1),
      );
    const obj = this.virtualObject(at, reg);
    if (obj === null) return true;
    const v = before.regs[obj]!;
    if (v === null || v.size !== 1) return true;
    const [x] = v.values();
    return !(x!.k === "a" && x!.off === 0 && (x!.n === 4 || (this.self >> (x!.n - 4)) & 1));
  }

  /**
   * Targets of `jr reg` at `at` through a jump table, or null: the table
   * from a `lui`/`addiu` pair before it (compilers hoist it, sometimes well
   * back) whose entries point at code near the jump, as many as the nearest
   * `sltiu` allows. Where that bound check is in another block, entries are
   * read while they point near: reading too many only follows more code, so
   * counts more motions used, never fewer.
   */
  private jumpTable(at: number): number[] | null {
    let bound: number | null = null;
    for (let k = 1; k <= 12 && bound === null; k++) {
      const w = this.memory.code(at - 4 * k);
      if (w !== null && w >>> 26 === 0x0b) bound = w & 0xffff; // sltiu
    }
    if (bound === 0 || (bound !== null && bound > 512)) return null;
    const near = (t: number) => Math.abs(t - at) < 0x8000 && this.isCode(t);
    for (let k = 1; k <= 96; k++) {
      const w = this.memory.code(at - 4 * k);
      if (w === null) break;
      if (w >>> 26 !== 0x09) continue; // addiu r, r, lo after lui r, hi
      const r = (w >>> 16) & 31;
      if (((w >>> 21) & 31) !== r) continue;
      for (let j = k + 1; j <= k + 8; j++) {
        const v = this.memory.code(at - 4 * j);
        if (v === null || v >>> 26 !== 0x0f || ((v >>> 16) & 31) !== r) continue;
        const table = (((v & 0xffff) << 16) + s16(w & 0xffff)) >>> 0;
        const targets: number[] = [];
        if (bound === null) {
          for (let i = 0; i < 128 && near(this.memory.u32(table + 4 * i)); i++)
            targets.push(this.memory.u32(table + 4 * i));
          if (targets.length >= 2) return targets;
        } else {
          for (let i = 0; i < bound; i++) targets.push(this.memory.u32(table + 4 * i));
          if (targets.every(near)) return targets;
        }
        break;
      }
    }
    return null;
  }

  /** Follows the function at `entry`, collecting its calls; `self` says which arguments are the monster. */
  walk(entry: number, self: SelfMask = THIS): Walked {
    if (this.emId === undefined) self = 0;
    const cacheKey = `${entry}/${self}`;
    const cached = this.walked.get(cacheKey);
    if (cached) return cached;
    const depth = this.walking.size;
    const shallow = this.shallow.get(cacheKey);
    if (shallow && shallow.depth <= depth) {
      this.returnCuts.add(DEEP_KEY);
      return shallow.walked;
    }
    this.self = self;
    this.walking.add(cacheKey);
    const outerCuts = this.returnCuts;
    this.returnCuts = new Set();
    const start: State = {
      regs: new Array<Values>(32).fill(null),
      stack: new Map(),
      fields: new Map(),
    };
    start.regs[0] = constant(0);
    for (const n of ARG_REGS) start.regs[n] = values([{ k: "a", n, off: 0 }]);
    start.regs[29] = values([{ k: "s", off: 0 }]);

    const states = new Map<number, State>();
    const changes = new Map<number, number>();
    const calls = new Map<number, CallSite>();
    const todo: number[] = [];
    let partial = false;
    /** v0 at each return; `opaque` once a tail call leaves it to another function. */
    let returns: Values | undefined;
    let opaque = false;
    const enqueue = (pc: number, state: State) => {
      if (!this.isCode(pc)) {
        partial = true;
        return;
      }
      const old = states.get(pc);
      const next = old ? joinState(old, state) : state;
      if (old && sameState(old, next)) return;
      // Widening: a register still changing after a few rounds (a loop's
      // counter) can be anything from then on.
      const rounds = (changes.get(pc) ?? 0) + 1;
      changes.set(pc, rounds);
      if (old && rounds > WIDEN_AFTER) {
        for (let i = 0; i < 32; i++)
          if (!sameValues(old.regs[i]!, next.regs[i]!)) next.regs[i] = null;
        for (const [k, v] of next.stack)
          if (!sameValues(old.stack.get(k) ?? null, v)) next.stack.set(k, null);
        for (const [k, v] of next.fields)
          if (!sameValues(old.fields.get(k) ?? null, v)) next.fields.set(k, null);
      }
      states.set(pc, next);
      todo.push(pc);
    };
    const call = (at: number, targets: number[], state: State, unknown = false) => {
      const args = ARG_REGS.map((r) => state.regs[r]!);
      const old = calls.get(at);
      calls.set(at, {
        at,
        targets: [...new Set([...(old?.targets ?? []), ...targets])],
        args: old ? old.args.map((v, i) => join(v, args[i]!)) : args,
        ...(unknown || old?.unknown ? { unknown: true as const } : {}),
      });
    };
    const afterCall = (state: State, targets: number[]) => {
      const s = cloneState(state);
      // A call handed a pointer into the stack may write anything from there up.
      let escaped = Infinity;
      for (const r of ARG_REGS)
        for (const v of state.regs[r]?.values() ?? [])
          if (v.k === "s") escaped = Math.min(escaped, v.off);
      for (const k of s.stack.keys()) if (k >= escaped) s.stack.delete(k);
      for (const r of CALLER_SAVED) s.regs[r] = null;
      // It may write the monster's fields too, and play another motion.
      s.fields.clear();
      if (
        this.mayPlay(
          targets,
          ARG_REGS.map((r) => state.regs[r]!),
        )
      )
        for (const off of MOTION_OFFSETS) s.fields.set(`${off}:2`, null);
      const returned =
        targets.length === 1
          ? this.returnOf(
              targets[0]!,
              this.selfOf(
                ARG_REGS.map((r) => state.regs[r]!),
                this.self,
              ),
            )
          : null;
      s.regs[2] = returned ?? values([{ k: "r" }]);
      return s;
    };
    const constTargets = (v: Values) =>
      v === null
        ? []
        : [...v.values()].flatMap((x) => (x.k === "c" && this.isCode(x.v) ? [x.v] : []));

    enqueue(entry, start);
    let visits = 0;
    while (todo.length) {
      if (++visits > MAX_VISITS) {
        partial = true;
        break;
      }
      let pc = todo.pop()!;
      const state = cloneState(states.get(pc)!);
      // Straight-line code runs on one state; it's stored again only where
      // something else has already joined.
      let w = this.memory.code(pc)!;
      let flow = this.flow(w, pc);
      while (flow === null && visits < MAX_VISITS) {
        this.exec(w, state);
        pc += 4;
        visits++;
        const next = this.memory.code(pc);
        if (next === null || states.has(pc)) break;
        w = next;
        flow = this.flow(w, pc);
      }
      if (flow === null) {
        enqueue(pc, state);
        continue;
      }
      // A branch or jump: its delay slot runs first (only when taken, for a likely branch).
      const before = cloneState(state);
      if (flow.link) state.regs[31] = constant(pc + 8);
      const slot = this.memory.code(pc + 4);
      if (slot !== null && this.flow(slot, pc + 4) === null) this.exec(slot, state);
      switch (flow.kind) {
        case "branch": {
          const taken = this.emId === undefined ? null : this.decided(w, before);
          const op = w >>> 26;
          const equalWhenTaken = op === 0x04 || op === 0x14;
          const equalWhenNot = op === 0x05 || op === 0x15;
          const next = flow.likely ? before : state;
          if (taken !== false)
            enqueue(flow.target, equalWhenTaken ? this.equal(w, before, state) : state);
          if (taken !== true) enqueue(pc + 8, equalWhenNot ? this.equal(w, before, next) : next);
          break;
        }
        case "jump":
          // A tail call to a player is a play like any other; one out of
          // game code is a tail call into the library. A `b` that leaves the
          // image is code not followed.
          if (this.watched(flow.target)) {
            call(pc, [flow.target], state);
            opaque = true;
          } else if (this.isCode(flow.target)) enqueue(flow.target, state);
          else if (w >>> 26 === 0x02) {
            call(pc, [], state);
            opaque = true;
          } else partial = true;
          break;
        case "call": {
          const targets =
            flow.target === null
              ? [
                  ...constTargets(before.regs[flow.reg]!),
                  ...this.ownMethods(before.regs[flow.reg]!),
                ]
              : [flow.target];
          call(pc, targets, state, targets.length === 0 && this.unknownCall(pc, flow.reg, before));
          enqueue(pc + 8, afterCall(state, targets));
          break;
        }
        case "return":
          returns = returns === undefined ? state.regs[2]! : join(returns, state.regs[2]!);
          break;
        case "jr": {
          // A switch on the species goes one way.
          const species = this.speciesConstant(before.regs[flow.reg]!);
          if (species !== null && this.isCode(species)) {
            enqueue(species, state);
            break;
          }
          const table = this.jumpTable(pc);
          if (table) for (const t of table) enqueue(t, state);
          else {
            // A tail call through a register, or a switch not understood.
            const targets = [
              ...constTargets(before.regs[flow.reg]!),
              ...this.ownMethods(before.regs[flow.reg]!),
            ];
            opaque = true;
            if (targets.length) call(pc, targets, state);
            else if (
              this.virtualObject(pc, flow.reg) !== null ||
              [...(before.regs[flow.reg]?.values() ?? [])].some((x) => x.k === "m")
            )
              call(pc, [], state, this.unknownCall(pc, flow.reg, before));
            else partial = true;
          }
          break;
        }
      }
    }
    const result: Walked = {
      calls: [...calls.values()],
      partial,
      returns: partial || opaque || returns === undefined ? null : returns,
    };
    this.walking.delete(cacheKey);
    const cuts = this.returnCuts;
    cuts.delete(cacheKey);
    // A walk from the top always meets the same depth limit.
    if (this.walking.size === 0) cuts.delete(DEEP_KEY);
    if (cuts.size === 0) this.walked.set(cacheKey, result);
    else if (cuts.size === 1 && cuts.has(DEEP_KEY))
      this.shallow.set(cacheKey, { depth, walked: result });
    for (const cut of cuts) outerCuts.add(cut);
    this.returnCuts = outerCuts;
    return result;
  }

  /**
   * `f` of constants (`slt`, `xor`, …) where every result was worked out
   * from the species, when following one species; null otherwise.
   */
  private fold(a: Values, b: Values, f: (x: number, y: number) => number): Values {
    if (this.emId === undefined) return null;
    const out = constPairs(a, b, f);
    return out && [...out.values()].every((v) => v.k === "c" && v.src === "sp") ? out : null;
  }

  /**
   * What a load of `size` bytes at `off` from argument `x` reads, when `x`
   * is the monster and that's known: a field the function wrote, its
   * species byte, or the motion it plays (WalkerOptions.motion). Undefined
   * when not known.
   */
  private field(s: State, x: Value & { k: "a" }, off: number, size: number): Values | undefined {
    if (this.emId === undefined || !((this.self >> (x.n - 4)) & 1)) return undefined;
    const written = s.fields.get(`${off}:${size}`);
    if (written !== undefined) return written;
    // Part of a wider write, or under a narrower one: not followed.
    for (const k of s.fields.keys()) {
      const [at, n] = k.split(":").map(Number) as [number, number];
      if (at < off + size && off < at + n) return null;
    }
    if (off === SPECIES_OFFSET && size === 1) return values([cv(this.emId, "sp")]);
    if (this.motion !== undefined && size === 2 && MOTION_OFFSETS.includes(off))
      return values([cv(1000 + this.motion, "sp")]);
    return undefined;
  }

  /** Where a value read at a constant address from `src` came from. */
  private loadedSrc(src: Src | undefined): Src | undefined {
    if (this.emId === undefined) return undefined;
    return src === "sp" ? "sp" : "mem";
  }

  /**
   * What the function at `entry` returns, when following one species and
   * it's constants not read from memory (a test of the species, such as
   * `isCongalala(monster)`): those, counted as worked out from the species.
   * Null otherwise.
   */
  private returnOf(entry: number, self: SelfMask): Values {
    if (this.emId === undefined || !this.isCode(entry) || this.watched(entry)) return null;
    const key = `${entry}/${self}`;
    if (this.walking.has(key)) {
      this.returnCuts.add(key);
      return null;
    }
    if (this.walking.size >= MAX_RETURN_DEPTH) {
      this.returnCuts.add(DEEP_KEY);
      return null;
    }
    const outer = this.self;
    const { returns } = this.walk(entry, self);
    this.self = outer;
    if (returns === null || ![...returns.values()].every((v) => v.k === "c" && v.src !== "mem"))
      return null;
    return mapValues(returns, (v) => (v.k === "c" ? cv(v.v, "sp") : null));
  }

  /**
   * `state` on the side of `beq`/`bne` `w` where its registers are equal:
   * where one held a known constant (`sp`) and the other a field of the
   * monster, the field holds it too (a spawner keeping its own copy of the
   * motion: `if (copy != motion) copy = motion`).
   */
  private equal(w: number, before: State, state: State): State {
    if (this.emId === undefined) return state;
    const rs = (w >>> 21) & 31;
    const rt = (w >>> 16) & 31;
    const one = (v: Values) => (v !== null && v.size === 1 ? [...v.values()][0]! : null);
    for (const [k, other] of [
      [rs, rt],
      [rt, rs],
    ] as const) {
      const c = one(before.regs[k]!);
      const field = one(before.regs[other]!);
      if (c?.k !== "c" || c.src !== "sp" || field?.k !== "l") continue;
      if (!((this.self >> (field.n - 4)) & 1)) continue;
      const out = cloneState(state);
      writeField(out.fields, field.off, field.size, values([c]));
      if (state.regs[other] === before.regs[other]) out.regs[other] = values([c]);
      return out;
    }
    return state;
  }

  /** The one constant `v` holds if it was worked out from the species; null otherwise. */
  private speciesConstant(v: Values): number | null {
    if (this.emId === undefined || v === null || v.size !== 1) return null;
    const [x] = v.values();
    return x!.k === "c" && x!.src === "sp" ? x!.v >>> 0 : null;
  }

  /**
   * Whether `beq`/`bne` (likely or not) `w` is taken when both registers
   * hold one constant each and one was worked out from the species; null
   * when that can't be told.
   */
  private decided(w: number, s: State): boolean | null {
    const op = w >>> 26;
    if (op !== 0x04 && op !== 0x05 && op !== 0x14 && op !== 0x15) return null;
    const one = (v: Values) => {
      if (v === null || v.size !== 1) return null;
      const [x] = v.values();
      return x!.k === "c" ? x! : null;
    };
    const a = one(s.regs[(w >>> 21) & 31]!);
    const b = one(s.regs[(w >>> 16) & 31]!);
    if (a === null || b === null || mix(a.src, b.src) !== "sp") return null;
    return (a.v >>> 0 === b.v >>> 0) === (op === 0x04 || op === 0x14);
  }

  /** What `w` at `pc` does to control flow; null for a plain instruction. */
  private flow(
    w: number,
    pc: number,
  ):
    | { kind: "branch"; target: number; likely: boolean; link: boolean }
    | { kind: "jump"; target: number; link: false }
    | { kind: "call"; target: number | null; reg: number; link: true }
    | { kind: "return"; link: false }
    | { kind: "jr"; reg: number; link: false }
    | null {
    const op = w >>> 26;
    const rs = (w >>> 21) & 31;
    const rt = (w >>> 16) & 31;
    const target = (pc + 4 + (s16(w & 0xffff) << 2)) >>> 0;
    const jump = ((pc & 0xf0000000) | ((w & 0x3ffffff) << 2)) >>> 0;
    if (op === 0x00 && (w & 0x3f) === 0x08)
      return rs === 31 ? { kind: "return", link: false } : { kind: "jr", reg: rs, link: false };
    if (op === 0x00 && (w & 0x3f) === 0x09)
      return { kind: "call", target: null, reg: rs, link: true };
    if (op === 0x02) return { kind: "jump", target: jump, link: false };
    if (op === 0x03) return { kind: "call", target: jump, reg: 0, link: true };
    if (op === 0x01) {
      if (rt === 0x10 || rt === 0x11 || rt === 0x12 || rt === 0x13) {
        // bltzal, bgezal: `bal` (bgezal $zero) is a call.
        if (rs === 0 && (rt === 0x11 || rt === 0x13))
          return { kind: "call", target, reg: 0, link: true };
        return { kind: "branch", target, likely: rt >= 0x12, link: true };
      }
      if (rt <= 3) {
        // bgez $zero is `b`.
        if (rs === 0 && rt === 1) return { kind: "jump", target, link: false };
        return { kind: "branch", target, likely: rt >= 2, link: false };
      }
      return null;
    }
    if ((op >= 0x04 && op <= 0x07) || (op >= 0x14 && op <= 0x17)) {
      if (op === 0x04 && rs === 0 && rt === 0) return { kind: "jump", target, link: false }; // b
      return { kind: "branch", target, likely: op >= 0x14, link: false };
    }
    // bc1f/bc1t(l), and the VFPU's bvf/bvt(l)
    if ((op === 0x11 || op === 0x12) && rs === 0x08)
      return { kind: "branch", target, likely: ((w >>> 17) & 1) === 1, link: false };
    return null;
  }

  /** Runs a non-branch instruction on the abstract state. */
  private exec(w: number, s: State): void {
    const r = s.regs;
    const op = w >>> 26;
    const rs = (w >>> 21) & 31;
    const rt = (w >>> 16) & 31;
    const rd = (w >>> 11) & 31;
    const sa = (w >>> 6) & 31;
    const imm = w & 0xffff;
    const simm = s16(imm);
    const set = (reg: number, v: Values) => {
      if (reg !== 0) r[reg] = v;
    };
    const add = (v: Values, n: number) =>
      mapValues(v, (x) =>
        x.k === "c"
          ? cv(x.v + n, x.src)
          : x.k === "a"
            ? { ...x, off: x.off + n }
            : x.k === "s"
              ? { k: "s", off: x.off + n }
              : x.k === "r"
                ? x
                : n === 0
                  ? x
                  : null,
      );
    const consts = (v: Values, f: (n: number) => number) =>
      mapValues(v, (x) => (x.k === "c" ? cv(f(x.v), x.src) : null));

    switch (op) {
      case 0x00: {
        const fn = w & 0x3f;
        const a = r[rs]!;
        const b = r[rt]!;
        switch (fn) {
          case 0x21: // addu
          case 0x20:
          case 0x25: // or
            set(
              rd,
              onlyZero(a)
                ? b
                : onlyZero(b)
                  ? a
                  : fn === 0x25
                    ? constPairs(a, b, (x, y) => x | y)
                    : constPairs(a, b, (x, y) => x + y),
            );
            return;
          case 0x23:
          case 0x22:
            set(
              rd,
              constPairs(a, b, (x, y) => x - y),
            );
            return;
          case 0x24:
            set(
              rd,
              constPairs(a, b, (x, y) => x & y),
            );
            return;
          case 0x00:
            set(
              rd,
              consts(b, (x) => x << sa),
            );
            return;
          case 0x02:
            set(
              rd,
              consts(b, (x) => x >>> sa),
            );
            return;
          case 0x03:
            set(
              rd,
              consts(b, (x) => (x | 0) >> sa),
            );
            return;
          case 0x0a: // movz, movn: maybe
          case 0x0b:
            set(rd, join(r[rd]!, a));
            return;
          case 0x2a:
          case 0x2b:
            set(rd, this.fold(a, b, lessThan(fn === 0x2a)) ?? BOOL);
            return;
          case 0x26: // xor
            set(
              rd,
              this.fold(a, b, (x, y) => x ^ y),
            );
            return;
          case 0x08:
          case 0x09:
          case 0x0c:
          case 0x0d:
          case 0x0f:
          case 0x11:
          case 0x13:
          case 0x18:
          case 0x19:
          case 0x1a:
          case 0x1b:
          case 0x1c:
          case 0x1d:
          case 0x2e:
          case 0x2f:
            return; // no general register written (hi/lo, syscall, sync, …)
          default:
            set(rd, null);
            return;
        }
      }
      case 0x08:
      case 0x09:
        set(rt, add(r[rs]!, simm));
        return;
      case 0x0a:
      case 0x0b:
        set(rt, this.fold(r[rs]!, constant(simm >>> 0), lessThan(op === 0x0a)) ?? BOOL);
        return;
      case 0x0c: {
        // andi: masking an index to a byte or half keeps it
        const v = r[rs]!;
        set(
          rt,
          mapValues(v, (x) =>
            x.k === "c"
              ? cv(x.v & imm, x.src)
              : (imm === 0xff || imm === 0xffff) && x.k !== "s"
                ? x
                : null,
          ),
        );
        return;
      }
      case 0x0d:
        set(rt, imm === 0 ? r[rs]! : consts(r[rs]!, (x) => x | imm));
        return;
      case 0x0e:
        set(
          rt,
          consts(r[rs]!, (x) => x ^ imm),
        );
        return;
      case 0x0f:
        set(rt, constant(imm << 16));
        return;
      case 0x1f: {
        const fn = w & 0x3f;
        if (fn === 0x20 && (sa === 0x10 || sa === 0x18)) {
          // seb, seh
          const bits = sa === 0x10 ? 24 : 16;
          set(
            rd,
            mapValues(r[rt]!, (x) => (x.k === "c" ? cv((x.v << bits) >> bits, x.src) : x)),
          );
        } else if (fn === 0x00)
          set(
            rt,
            consts(r[rs]!, (x) => (rd === 31 ? x >>> sa : (x >>> sa) & ((1 << (rd + 1)) - 1))),
          );
        else if (fn === 0x04) set(rt, null);
        else if (fn === 0x20) set(rd, null);
        return;
      }
      case 0x20:
      case 0x21:
      case 0x23:
      case 0x24:
      case 0x25: {
        const size = op === 0x23 ? 4 : op === 0x21 || op === 0x25 ? 2 : 1;
        const signed = op === 0x20 || op === 0x21;
        set(
          rt,
          mapValues(r[rs]!, (x) => {
            if (x.k === "c") {
              // A table read at an index worked out from the species is too.
              const v = this.load((x.v + simm) >>> 0, size, signed);
              return v === null ? null : cv(v, this.loadedSrc(x.src));
            }
            if (x.k === "a") {
              const known = this.field(s, x, x.off + simm, size);
              if (known !== undefined) return known === null ? null : [...known.values()];
              return { k: "l", n: x.n, off: x.off + simm, size, signed };
            }
            // A method looked up in an argument's vtable.
            if (x.k === "l" && x.off === 0 && x.size === 4 && size === 4 && this.emId !== undefined)
              return { k: "m", n: x.n, off: simm };
            if (x.k === "s") {
              const slot = s.stack.get(x.off + simm);
              if (slot === undefined || slot === null) return null;
              return [...slot.values()];
            }
            return null;
          }),
        );
        return;
      }
      case 0x22:
      case 0x26:
      case 0x30:
        set(rt, null);
        return;
      case 0x28: // sb
      case 0x29: // sh
      case 0x2b: // sw
      case 0x2a: // swl
      case 0x2e: // swr
      case 0x38: // sc
      case 0x39: // swc1
      case 0x3a: // sv.s
      case 0x3d: // svl.q, svr.q
      case 0x3e: {
        // sv.q
        const base = r[rs]!;
        if (op === 0x38) set(rt, BOOL);
        if (base === null) return;
        // Bytes written: the word swl/swr write part of, the quadword of a VFPU store.
        const width = op === 0x28 ? 1 : op === 0x29 ? 2 : op === 0x3d || op === 0x3e ? 16 : 4;
        const offset = op >= 0x3a ? simm & ~3 : simm;
        const align = (at: number) =>
          op === 0x2a || op === 0x2e ? at & ~3 : width === 16 ? at & ~15 : at;
        // Only sb, sh and sw through one known register store a value the walk can follow.
        const exact = base.size === 1 && (op === 0x28 || op === 0x29 || op === 0x2b);
        if (this.emId !== undefined)
          for (const x of base.values())
            if (x.k === "a" && (this.self >> (x.n - 4)) & 1)
              writeField(s.fields, align(x.off + offset), width, exact ? r[rt]! : null);
        const slots = [...base.values()].flatMap((x) =>
          x.k === "s" ? [align(x.off + offset)] : [],
        );
        if (slots.length === 1 && exact && op === 0x2b) s.stack.set(slots[0]!, r[rt]!);
        else
          for (const slot of slots)
            for (const k of [...s.stack.keys()])
              if (k < slot + width && slot < k + 4) s.stack.delete(k);
        return;
      }
      case 0x11: {
        // mfc1, cfc1 write a general register.
        if (rs === 0x00 || rs === 0x02) set(rt, null);
        return;
      }
      case 0x12: // mfv, mfvc
        if (rs === 0x03) set(rt, null);
        return;
      default:
        return;
    }
  }

  /**
   * What the function at `entry` plays, in terms of its arguments; `self`
   * says which of them are the monster (a method's `this`, by default).
   */
  summary(entry: number, depth = 0, self: SelfMask = THIS): Play[] {
    if (this.emId === undefined) self = 0;
    const key = `${entry}/${self}`;
    const cached = this.summaries.get(key);
    if (cached) return cached;
    if (this.busy.has(key)) {
      // Its plays are counted where it's being worked out.
      this.cuts.add(key);
      return [];
    }
    if (depth > MAX_DEPTH) {
      this.cuts.add(DEEP_KEY);
      return [unknownPlay(entry)];
    }
    this.busy.add(key);
    const outer = this.cuts;
    this.cuts = new Set();
    const { calls, partial } = this.walk(entry, self);
    const plays = new Map<string, Play>();
    const add = (p: Play) => plays.set(playKey(p), p);
    // Code the walk couldn't follow may play anything.
    if (partial) add(unknownPlay(entry));
    const list = (v: Values) => (v === null ? null : [...v.values()]);

    for (const site of calls) {
      if (site.unknown && this.unknownCalls) add(unknownPlay(site.at));
      for (const target of site.targets) {
        if (this.watched(target)) {
          this.playerSites.add(site.at);
          add({
            target,
            args: site.args.map(list),
            at: site.at,
            lostAt: site.args.map(() => site.at),
          });
          continue;
        }
        // game_task calls into the overlay slot are meant for whichever
        // family's overlay is loaded: one landing mid-function isn't this one's.
        if (!this.isCode(target)) continue;
        if (site.at < EM_OVERLAY_START && !this.isFunctionStart(target)) continue;
        for (const play of this.summary(target, depth + 1, this.selfOf(site.args, self))) {
          const lostAt = play.lostAt.slice();
          const args = play.args.map((a, i) => {
            const put = a && this.substitute(a, site.args);
            if (a && !put && !a.some((v) => v.k === "s")) lostAt[i] = site.at;
            return put;
          });
          add({ target: play.target, args, at: play.at, lostAt });
        }
      }
    }
    this.busy.delete(key);
    const result = [...plays.values()];
    const cuts = this.cuts;
    cuts.delete(key);
    if (cuts.size === 0) this.summaries.set(key, result);
    for (const cut of cuts) outer.add(cut);
    this.cuts = outer;
    return result;
  }

  /** Which of a call's arguments `args` are the monster, given the caller's `self`. */
  private selfOf(args: Values[], self: SelfMask): SelfMask {
    let out = 0;
    args.forEach((v, i) => {
      if (v === null || v.size !== 1) return;
      const [x] = v.values();
      if (x!.k === "a" && x!.off === 0 && (self >> (x!.n - 4)) & 1) out |= 1 << i;
    });
    return out;
  }

  /** Callee values in the caller's terms, given its arguments; null if lost. */
  private substitute(list: Value[], args: Values[]): Value[] | null {
    const out: Value[] = [];
    for (const v of list) {
      const put = this.substituteOne(v, args);
      if (put === null) return null;
      out.push(...put);
    }
    return out.length > MAX_VALUES ? null : out;
  }

  private substituteOne(v: Value, args: Values[]): Value[] | null {
    if (v.k === "c" || v.k === "r") return [v];
    if (v.k === "s" || v.k === "m") return null;
    const arg = args[v.n - 4]!;
    if (arg === null) return null;
    const out: Value[] = [];
    for (const x of arg.values()) {
      if (v.k === "a") {
        if (x.k === "c") out.push(cv(x.v + v.off, x.src));
        else if (x.k === "a") out.push({ ...x, off: x.off + v.off });
        else if (x.k === "r") out.push(x);
        else if (x.k === "l" && v.off === 0) out.push(x);
        else return null;
      } else {
        if (x.k === "c") {
          const loaded = this.load((x.v + v.off) >>> 0, v.size, v.signed);
          if (loaded === null) return null;
          out.push(cv(loaded, this.loadedSrc(x.src)));
        } else if (x.k === "a") out.push({ ...v, n: x.n, off: x.off + v.off });
        else return null;
      }
    }
    return out;
  }
}

/**
 * Whether a play in a method's terms may be on the monster itself (`this`,
 * a0): not when it's on an object a call returned, a constant, the stack,
 * or something the monster points at.
 */
function mayBeThis(on: Value[] | null): boolean {
  if (on === null) return true;
  return on.some((v) => (v.k === "a" && (v.n !== 4 || v.off === 0)) || (v.k === "l" && v.n !== 4));
}

/** What a class's methods play: record indices, and calls whose index couldn't be followed. */
export interface PlayedRecords {
  records: number[];
  /** Calls (vaddr) whose record index couldn't be followed to a constant. */
  unresolved: number[];
  /** Calls to the motion players the walk reached. */
  playerSites: number[];
}

/** The motion records the methods at `methods` (a class's vtable) may play on the monster. */
export function playedRecords(
  memory: Memory,
  methods: readonly number[],
  options: Pick<WalkerOptions, "emId" | "vtable"> = {},
): PlayedRecords {
  const walker = new Walker(memory, options);
  const records = new Set<number>();
  const unresolved = new Set<number>();
  for (const method of methods) {
    if (method < CODE_RANGE[0] || method >= CODE_RANGE[1]) continue;
    for (const { args, lostAt } of walker.summary(method)) {
      const index = args[1] ?? null;
      const play = {
        on: args[0] ?? null,
        index: index && index.every((v) => v.k !== "s" && v.k !== "r") ? index : null,
        at: lostAt[1]!,
      };
      // A play on another object (an effect, an attack object, or one a
      // call looked up) may still be on the monster: its constant records
      // count as used, which can only hide an unused motion, but an index it
      // can't follow doesn't make the monster's result uncertain.
      const own = mayBeThis(play.on);
      if (play.index === null) {
        if (own) unresolved.add(play.at);
      } else
        for (const v of play.index)
          if (v.k === "c") records.add(v.v | 0);
          // An index from the monster's state, or handed in by whoever
          // calls the method: not followed.
          else if (own) unresolved.add(play.at);
    }
  }
  return {
    records: sorted(records),
    unresolved: sorted(unresolved),
    playerSites: sorted(walker.playerSites),
  };
}

export interface MotionUse extends PlayedRecords {
  /** Motion slots the monster's code can play. */
  used: number[];
  /** Motion slots neither used nor known unused (the shared table's, when a record can switch to it). */
  undecided: number[];
  /** Why `used` can't be trusted, if it can't: a record index the walk couldn't follow. */
  uncertain?: string;
  /** The emNN.ovl the class's code came from, if any. */
  overlay?: number;
}

/**
 * The motion slots that playing `records` from the record table at `table`
 * can reach.
 */
export function recordSlots(
  memory: Memory,
  table: number,
  records: readonly number[],
): { used: number[]; undecided: number[] } {
  const indices = records.filter((i) => i >= 0 && i < MAX_RECORDS);
  const used = new Set(indices.map((i) => memory.u8(table + 8 * i)));
  // A record with byte 3 set can switch the monster to the shared table
  // (Lao-Shan Lung's alternates of its walking motions 1-10), after which
  // index i plays the shared table's record i. What sets the flag allowing
  // it, and so when, wasn't found: where the table (its length isn't
  // stored: up to the last record played) has such a record, the shared
  // table's motions are left undecided rather than called unused.
  const last = Math.max(-1, ...indices);
  let switching = false;
  for (let i = 0; i <= last && !switching; i++) switching = memory.u8(table + 8 * i + 3) !== 0;
  const undecided = new Set<number>();
  if (switching)
    for (let i = 0; i < SHARED_RECORD_COUNT; i++) undecided.add(memory.u8(SHARED_RECORDS + 8 * i));
  for (const slot of used) undecided.delete(slot);
  return { used: sorted(used), undecided: sorted(undecided) };
}

/**
 * The motion slots monster `emId`'s class can play. `image` is the game
 * with no monster overlay (the EBOOT's segments, game_task and game_sub);
 * `overlays` the emNN.ovl files by emID, `preferred` the one to pick on a
 * tie (overlayForVtable).
 */
export function findMotionUse(
  image: ImageSegment[],
  overlays: ReadonlyMap<number, ImageSegment>,
  emId: number,
  preferred = emId,
): MotionUse | { error: string } {
  if (emId < 0 || emId >= SPAWN_SWITCH_CASES) return { error: `emID ${emId} has no spawn case` };
  const probe = new Memory();
  for (const { base, bytes } of image) probe.add(base, bytes);
  const vtable = vtableOfCase(probe, probe.u32(SPAWN_SWITCH + emId * 4));
  if (vtable === null || !isUserAddress(vtable))
    return { error: "no class vtable in its spawn case" };
  const overlay = overlayForVtable(probe, vtable, overlays, preferred);
  const memory = new Memory();
  for (const { base, bytes } of overlay === undefined ? image : [...image, overlays.get(overlay)!])
    memory.add(base, bytes);
  const table = memory.u32(RECORD_TABLES + emId * 4);
  if (!isUserAddress(table)) return { error: "no motion record table" };

  const methods: number[] = [];
  for (let at = vtable + 8; memory.u32(at) && methods.length < 256; at += 4)
    methods.push(memory.u32(at));
  const played = playedRecords(memory, methods);
  const result: MotionUse = { ...played, ...recordSlots(memory, table, played.records) };
  if (played.unresolved.length)
    result.uncertain = `record index not followed at ${played.unresolved.map((a) => `0x${a.toString(16)}`).join(", ")}`;
  if (overlay !== undefined) result.overlay = overlay;
  return result;
}
