/**
 * What turns a finished gesture (`drafts.ts`) into one that breathes: a
 * gesture is all ours but for the hunter's own idle, which is taken from the
 * player's disc as it's patched and laid under it (`borrowBody`). The rest of
 * the pipeline, which makes the drafts, is in `scripts/gestures/`.
 */
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import {
  composeMatrix,
  eulerToQuat,
  multiplyMatrices,
  type Mat4,
  type Quat,
  type Vec3,
} from "mhfu-extract/src/models/animation.js";
import { JOINT } from "mhfu-extract/src/models/hunter.js";
import {
  sampleChannel,
  type Motion,
  type MotionChannel,
  type MotionKey,
} from "mhfu-extract/src/models/motion.js";

export type Pair = readonly [legs: Motion, upper: Motion];
export interface Source {
  /** Bank and number, as `plcom 620`. */
  name: string;
  motion: Pair;
}
export interface Match {
  source: Source;
  from: number;
  /** The motion's frames to one of the draft's. */
  rate: number;
  cost: number;
  /** It ends in its own stand, at this frame, so it needn't be eased out: the idle going on. */
  standsAt?: number;
}

export const LEGS = 9;
export const JOINTS = 21;
export const STEP = 2;
/** Frames the body takes from the hunter's stand into the borrowed motion, and back. */
const EASE_IN = 10;
const EASE_OUT = 28;

export interface Posed {
  turn: Quat[];
  place: Vec3[];
}

export function poseAt(pair: Pair, bones: readonly Bone[], frame: number): Posed {
  const turn: Quat[] = [];
  const place: Vec3[] = [];
  bones.forEach((bone, j) => {
    const r: Vec3 = [...bone.rotation];
    const p: Vec3 = [...bone.translation];
    for (const c of j < LEGS ? pair[0].bones[j]! : pair[1].bones[j - LEGS]!) {
      if (c.property === "rotation") r[c.axis] = sampleChannel(c.keys, frame);
      if (c.property === "translation") p[c.axis] = sampleChannel(c.keys, frame);
    }
    turn.push(eulerToQuat(r));
    place.push(p);
  });
  return { turn, place };
}

export function worldOf({ turn, place }: Posed, bones: readonly Bone[]): Mat4[] {
  const world: Mat4[] = [];
  bones.forEach((bone, j) => {
    const own = composeMatrix(place[j]!, turn[j]!, bone.scale);
    world.push(bone.parent < 0 ? own : multiplyMatrices(world[bone.parent]!, own));
  });
  return world;
}

export const squared = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, v, k) => sum + (v - b[k]!) ** 2, 0);

/** A motion that loops from its start, gone round until it lasts `frames`; any other as it is. */
export function goneRound(pair: Pair, frames: number): Pair {
  const length = pair[0].frames;
  if (!pair.every((m) => m.loop && !m.loopStart && m.frames === length && length)) return pair;
  const rounds = Math.ceil(frames / length);
  const [legs, upper] = pair.map((m) => ({
    ...m,
    frames: length * rounds,
    bones: m.bones.map((channels) =>
      channels.map((c) => ({
        ...c,
        keys: Array.from({ length: rounds }, (_, k) =>
          c.keys.map((key) => ({ ...key, frame: key.frame + k * length })),
        ).flat(),
      })),
    ),
  }));
  return [legs!, upper!];
}

/** The idle under a gesture `frames` long, placed so that it comes round to its start as that ends. */
export function idleUnder(source: Source, frames: number): Match {
  const round = source.motion[0].frames;
  const motion = goneRound(source.motion, frames + round);
  if (motion === source.motion) throw new Error(`${source.name} doesn't loop.`);
  return {
    source: { ...source, motion },
    from: (round - (frames % round)) % round,
    rate: 1,
    cost: 0,
    standsAt: 0,
  };
}

export const times = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const back = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];
function between(a: Quat, b: Quat, t: number): Quat {
  const sign = a.reduce((s, c, k) => s + c * b[k]!, 0) < 0 ? -1 : 1;
  const q = a.map((c, k) => c + (sign * b[k]! - c) * t);
  const length = Math.hypot(...q);
  return q.map((c) => c / length) as Quat;
}

/** The angles of a turn, those nearest `near`, so a key never spins the long way round. */
function anglesOf([x, y, z, w]: Quat, near: Vec3): Vec3 {
  const sin = Math.max(-1, Math.min(1, 2 * (w * y - x * z)));
  const first: Vec3 = [
    Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + y * y)),
    Math.asin(sin),
    Math.atan2(2 * (x * y + w * z), 1 - 2 * (y * y + z * z)),
  ];
  const other: Vec3 = [first[0] + Math.PI, Math.PI - first[1], first[2] + Math.PI];
  const close = (v: Vec3) =>
    v.map((a, k) => a - 2 * Math.PI * Math.round((a - near[k]!) / (2 * Math.PI))) as Vec3;
  const [a, b] = [close(first), close(other)];
  return squared(a, near) <= squared(b, near) ? a : b;
}

/** As few keys as keep every sample within `slack`, sloped as the samples run. */
export function fitted(values: readonly number[], slack: number): MotionKey[] {
  const key = (k: number): MotionKey => {
    const [a, b] = [Math.max(0, k - 1), Math.min(values.length - 1, k + 1)];
    const slope = b > a ? (values[b]! - values[a]!) / ((b - a) * STEP) : 0;
    return { frame: k * STEP, value: values[k]!, tangentIn: slope, tangentOut: slope };
  };
  const kept = new Set([0, values.length - 1]);
  const split = (a: number, b: number) => {
    const ends = [key(a), key(b)];
    let [worst, off] = [0, slack];
    for (let k = a + 1; k < b; k++) {
      const miss = Math.abs(sampleChannel(ends, k * STEP) - values[k]!);
      if (miss > off) [worst, off] = [k, miss];
    }
    if (!worst) return;
    kept.add(worst);
    split(a, worst);
    split(worst, b);
  };
  split(0, values.length - 1);
  return [...kept].sort((a, b) => a - b).map(key);
}

/** How much of the borrowed motion each part takes, 0 (the draft's own) to 1. */
export interface Shares {
  legs: number;
  back: number;
  head: number;
  arms: number;
}
export const QUIET: Shares = { legs: 1, back: 0.5, head: 0.12, arms: 0.12 };

/** Parts that hold their way in the world, not on the back they sit on: the first joint of each. */
const HELD = [
  { joint: JOINT.NECK, share: "head" },
  { joint: JOINT.LEFT_SHOULDER, share: "arms" },
  { joint: JOINT.RIGHT_SHOULDER, share: "arms" },
] as const;

/** Every joint's turn in the world: the joints' own scales are 1. */
export function facings(turn: readonly Quat[], bones: readonly Bone[]): Quat[] {
  const out: Quat[] = [];
  bones.forEach(({ parent }, j) => out.push(parent < 0 ? turn[j]! : times(out[parent]!, turn[j]!)));
  return out;
}

/** The draft with a share of `match`'s body under it. */
export function borrowBody(
  draft: Pair,
  match: Match,
  bones: readonly Bone[],
  shares: Shares = QUIET,
): [Motion, Motion] {
  const end = draft[0].frames;
  const count = end / STEP + 1;
  const first = poseAt(match.source.motion, bones, match.standsAt ?? match.from);
  const posed = Array.from({ length: count }, (_, k): Posed => {
    const real = poseAt(match.source.motion, bones, match.from + k * STEP * match.rate);
    const drafted = poseAt(draft, bones, k * STEP);
    // The stretch may start and stop anywhere: the draft's stand is at both ends.
    const t = Math.min(
      1,
      (k * STEP) / EASE_IN,
      match.standsAt === undefined ? (end - k * STEP) / EASE_OUT : 1,
    );
    const w = t * t * (3 - 2 * t);
    const share = (j: number) => w * (j < LEGS ? shares.legs : j <= JOINT.CHEST ? shares.back : 0);
    // Only how the motion moves from where it starts: its stand isn't the draft's.
    const still: Quat = [0, 0, 0, 1];
    const turn = drafted.turn.map((q, j) =>
      times(q, between(still, times(back(first.turn[j]!), real.turn[j]!), share(j))),
    );
    const place = drafted.place.map(
      (at, j) =>
        at.map(
          (v, axis) => v + (real.place[j]![axis]! - first.place[j]![axis]!) * share(j),
        ) as Vec3,
    );
    // As the back moves, the head goes on looking, and the arms pointing, where the draft has them.
    const [was, now] = [facings(drafted.turn, bones), facings(turn, bones)];
    for (const { joint, share: of } of HELD) {
      const chest = now[bones[joint]!.parent]!;
      const held = times(back(chest), was[joint]!);
      turn[joint] = between(held, turn[joint]!, shares[of]);
    }
    return { turn, place };
  });
  const bone = (j: number): MotionChannel[] => {
    let near: Vec3 = [0, 0, 0];
    const turns = posed.map(({ turn }) => (near = anglesOf(turn[j]!, near)));
    const axes = [0, 1, 2] as const;
    return [
      ...axes.map((axis) => ({
        property: "rotation" as const,
        axis,
        keys: fitted(
          turns.map((t) => t[axis]),
          0.006,
        ),
      })),
      ...(j === JOINT.HIPS
        ? axes.map((axis) => ({
            property: "translation" as const,
            axis,
            keys: fitted(
              posed.map(({ place }) => place[j]![axis]),
              0.08,
            ),
          }))
        : []),
    ];
  };
  const motion = (from: number, to: number): Motion => ({
    loop: draft[0].loop,
    loopStart: draft[0].loopStart,
    frames: end,
    bones: Array.from({ length: to - from }, (_, k) => bone(from + k)),
  });
  return [motion(0, LEGS), motion(LEGS, JOINTS)];
}
