/**
 * Makes a gesture's two motions, the legs' and the upper body's, from poses at
 * a few frames: `[frame, pose]`, a pose naming only the joints that leave the
 * stand the hunter gestures from. Angles are in degrees, X then Y then Z, as
 * the game turns a joint; the hunter faces +Z with the left hand at +X. A hand
 * can be given a place instead, and the arm's angles are worked out.
 */
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import {
  composeMatrix,
  eulerToQuat,
  multiplyMatrices,
  transform,
  type Mat4,
  type Vec3,
} from "mhfu-extract/src/models/animation.js";
import { JOINT } from "mhfu-extract/src/models/hunter.js";
import {
  sampleChannel,
  type Motion,
  type MotionChannel,
  type MotionKey,
} from "mhfu-extract/src/models/motion.js";

export type JointName = keyof typeof JOINT;

/** Where a hand goes, in model units from the chest joint, before the chest turns. */
export interface Reach {
  wrist: Vec3;
  /** Which way the elbow points from the shoulder. */
  elbow: Vec3;
  /** Which way the fingers point, and the palm faces. */
  fingers: Vec3;
  palm: Vec3;
}

export interface Pose {
  /** The hips' move from the stand, in model units: the legs bend to it and the feet stay put. */
  hips?: Vec3;
  /** The hips' turn from the stand, to the left, in degrees. */
  turn?: number;
  /** Both heels off the ground, in degrees. */
  heels?: number;
  joints?: Partial<Record<JointName, Vec3>>;
  leftHand?: Reach;
  rightHand?: Reach;
}

/** A foot lifted and put down, from `from` to `to`; it stays there until its next. */
export interface Step {
  foot: "left" | "right";
  from: number;
  to: number;
  /** Where it lands, from its place in the stand: to the left, and ahead. */
  place: [x: number, z: number];
  /** Which way it lands pointing, from the stand's, to the left in degrees. */
  turn?: number;
  /** How high it's carried. */
  lift?: number;
}

export interface Gesture {
  name: string;
  /** Frames are 1/60 s, two a game frame: even ones only. */
  keys: [frame: number, pose: Pose][];
  /** The frame it goes back to at its end; none to play once. */
  loopTo?: number;
  /** The arms, shoulders and head hang loose: they trail, swing past and settle (flow.ts). */
  loose?: boolean;
  steps?: Step[];
}

const RADIANS = Math.PI / 180;
const LEGS = 9;
const JOINTS = 21;

/** A motion pair's joint angles at `frame`, in radians, and each joint's channels. */
function standAt(stand: readonly [Motion, Motion], frame: number): Vec3[] {
  return Array.from({ length: JOINTS }, (_, j) => {
    const part = j < LEGS ? 0 : 1;
    const turned: Vec3 = [0, 0, 0];
    for (const c of stand[part].bones[j - part * LEGS]!)
      if (c.property === "rotation") turned[c.axis] = sampleChannel(c.keys, frame);
    return turned;
  });
}

export const local = (bone: Bone, turned: Vec3) =>
  composeMatrix(bone.translation, eulerToQuat(turned), bone.scale);
const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};
const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The arm's angles (upper arm, forearm, hand) that put the hand as asked, nearest to `from`. */
export function solveArm(
  bones: readonly Bone[],
  side: "left" | "right",
  shoulder: Vec3,
  from: [Vec3, Vec3, Vec3],
  reach: Reach,
): { angles: [Vec3, Vec3, Vec3]; miss: number } {
  const first = side === "left" ? JOINT.LEFT_SHOULDER : JOINT.RIGHT_SHOULDER;
  const along: Vec3 = [side === "left" ? 1 : -1, 0, 0];
  const root = local(bones[first]!, shoulder);
  // The upper arm turns every way, the elbow is a hinge (Y), the hand every way.
  const angles = (v: readonly number[]): [Vec3, Vec3, Vec3] => [
    [v[0]!, v[1]!, v[2]!],
    [0, v[3]!, 0],
    [v[4]!, v[5]!, v[6]!],
  ];
  const wrist = (v: readonly number[]) => {
    const [arm, forearm, hand] = angles(v);
    const m1 = multiplyMatrices(root, local(bones[first + 1]!, arm));
    const m2 = multiplyMatrices(m1, local(bones[first + 2]!, forearm));
    const m3 = multiplyMatrices(m2, local(bones[first + 3]!, hand));
    return { m1, m2, m3 };
  };
  const at = (m: Mat4) => transform(m, [0, 0, 0], 1);
  const [elbowTo, fingersTo, palmTo] = [reach.elbow, reach.fingers, reach.palm].map(unit) as [
    Vec3,
    Vec3,
    Vec3,
  ];
  const start = [...from[0], from[1][1], ...from[2]];
  const cost = (v: readonly number[]) => {
    const { m1, m2, m3 } = wrist(v);
    const [s, e] = [at(m1), at(m2)];
    const upper = unit([e[0] - s[0], e[1] - s[1], e[2] - s[2]]);
    const bend = v[3]! * (side === "left" ? -1 : 1); // how an elbow bends
    return (
      apart(at(m3), reach.wrist) ** 2 +
      40 * apart(upper, elbowTo) ** 2 +
      60 * apart(transform(m3, along, 0), fingersTo) ** 2 +
      40 * apart(transform(m3, [0, -1, 0], 0), palmTo) ** 2 +
      500 * (Math.max(0, -bend) ** 2 + Math.max(0, bend - 2.6) ** 2) +
      // Wrists hardly turn, and the way there is shorter from near angles.
      4 * (v[5]! ** 2 + v[6]! ** 2 + v[4]! ** 2) +
      0.5 * v.reduce((sum, a, k) => sum + (a - start[k]!) ** 2, 0)
    );
  };
  let best = start;
  let low = cost(best);
  for (let k = 0; k < 24; k++) {
    const v = search(
      start.map((a, i) => (k ? a + Math.sin(k * 12.9898 + i * 78.233) * 1.6 : a)),
      cost,
      0.5,
    );
    if (cost(v) < low) [best, low] = [v, cost(v)];
  }
  return { angles: angles(best), miss: apart(at(wrist(best).m3), reach.wrist) };
}

/** Bends a leg so its foot stays where the stand has it, as flat, with the hips moved. */
function plantLeg(
  bones: readonly Bone[],
  thigh: number,
  hips: { was: Mat4; now: Mat4 },
  rest: readonly Vec3[],
): { angles: [Vec3, Vec3]; miss: number } {
  const footOf = (root: Mat4, upper: Vec3, knee: Vec3) =>
    [upper, knee, rest[thigh + 2]!].reduce(
      (m, turned, k) => multiplyMatrices(m, local(bones[thigh + k]!, turned)),
      root,
    );
  const start = [...rest[thigh]!, rest[thigh + 1]![0]];
  const stood = footOf(hips.was, rest[thigh]!, rest[thigh + 1]!);
  const angles = (v: readonly number[]): [Vec3, Vec3] => [
    [v[0]!, v[1]!, v[2]!],
    [v[3]!, rest[thigh + 1]![1], rest[thigh + 1]![2]],
  ];
  const points: Vec3[] = [
    [0, 0, 0],
    [0, 0, 10],
  ];
  const off = (v: readonly number[], point: Vec3) =>
    apart(transform(footOf(hips.now, ...angles(v)), point, 1), transform(stood, point, 1));
  const cost = (v: readonly number[]) =>
    off(v, points[0]!) ** 2 * 20 +
    off(v, points[1]!) ** 2 +
    1000 * Math.max(0, -v[3]!) ** 2 + // a knee only bends back
    0.01 * v.reduce((sum, a, k) => sum + (a - start[k]!) ** 2, 0);
  const v = search(start, cost, 0.1);
  return { angles: angles(v), miss: off(v, points[0]!) };
}

/** Pattern search: few angles, and no need for speed. */
export function search(
  from: readonly number[],
  cost: (v: readonly number[]) => number,
  first: number,
) {
  let v = [...from];
  let low = cost(v);
  for (let step = first; step > 1e-4;) {
    let better = false;
    for (let i = 0; i < v.length; i++)
      for (const by of [step, -step]) {
        const next = v.map((a, n) => (n === i ? a + by : a));
        const now = cost(next);
        if (now < low) [v, low, better] = [next, now, true];
      }
    if (!better) step /= 2;
  }
  return v;
}

/** Keys that never overshoot: a hold is still, and a turn slows into its end. */
export function eased(values: readonly { frame: number; value: number }[]): MotionKey[] {
  return values.map(({ frame, value }, k) => {
    const [a, b] = [values[k - 1], values[k + 1]];
    let slope = 0;
    if (a && b) {
      const before = (value - a.value) / (frame - a.frame);
      const after = (b.value - value) / (b.frame - frame);
      if (before * after > 0) slope = (2 * before * after) / (before + after);
    }
    return { frame, value, tangentIn: slope, tangentOut: slope };
  });
}

export interface Compiled {
  legs: Motion;
  upper: Motion;
  /** How far, in model units, each hand is from where it was asked to be, and each foot from its place. */
  misses: number[];
}

/**
 * `stand` is the idle the hunter gestures from, legs and upper body. Joints a
 * gesture never names stay as the stand has them at its first frame.
 */
export function compileGesture(
  gesture: Gesture,
  bones: readonly Bone[],
  stand: readonly [Motion, Motion],
): Compiled {
  const { keys, name } = gesture;
  if (bones.length !== JOINTS) throw new Error(`The skeleton has ${bones.length} joints`);
  keys.forEach(([frame], k) => {
    if (frame % 2 || (k ? frame <= keys[k - 1]![0] : frame !== 0))
      throw new Error(`${name}: key ${k} is at frame ${frame}`);
  });
  const rest = standAt(stand, 0);
  const hipsAt = ([0, 1, 2] as const).map((axis) => {
    const c = stand[0].bones[JOINT.HIPS]!.find(
      (c) => c.property === "translation" && c.axis === axis,
    );
    return c ? sampleChannel(c.keys, 0) : bones[JOINT.HIPS]!.translation[axis];
  }) as Vec3;
  const misses: number[] = [];
  /** Each arm as it was last: the next is worked out from there, so it goes the short way. */
  const last: Partial<Record<"left" | "right", [Vec3, Vec3, Vec3]>> = {};
  const poses = keys.map(([, pose]) => {
    const turned = rest.map((v) => [...v] as Vec3);
    for (const [joint, angles] of Object.entries(pose.joints ?? {}))
      turned[JOINT[joint as JointName]] = angles.map((a) => a * RADIANS) as Vec3;
    for (const [side, reach] of [
      ["left", pose.leftHand],
      ["right", pose.rightHand],
    ] as const) {
      if (!reach) {
        delete last[side];
        continue;
      }
      const first = side === "left" ? JOINT.LEFT_SHOULDER : JOINT.RIGHT_SHOULDER;
      const from = last[side] ?? ([1, 2, 3].map((k) => rest[first + k]!) as [Vec3, Vec3, Vec3]);
      const { angles, miss } = solveArm(bones, side, turned[first]!, from, reach);
      last[side] = angles;
      angles.forEach((a, k) => (turned[first + 1 + k] = a));
      misses.push(miss);
    }
    turned[JOINT.HIPS]![1] += (pose.turn ?? 0) * RADIANS;
    if (pose.hips || pose.turn) {
      const place = hipsAt.map((v, k) => v + (pose.hips?.[k] ?? 0)) as Vec3;
      const body = [JOINT.ROOT, JOINT.BASE].reduce<Mat4 | undefined>((m, j) => {
        const own = local(bones[j]!, turned[j]!);
        return m ? multiplyMatrices(m, own) : own;
      }, undefined)!;
      const rooted = (at: Vec3, turns: Vec3) =>
        multiplyMatrices(body, local({ ...bones[JOINT.HIPS]!, translation: at }, turns));
      const hips = {
        was: rooted(hipsAt, rest[JOINT.HIPS]!),
        now: rooted(place, turned[JOINT.HIPS]!),
      };
      for (const thigh of [JOINT.LEFT_THIGH, JOINT.RIGHT_THIGH]) {
        const { angles, miss } = plantLeg(bones, thigh, hips, rest);
        angles.forEach((a, k) => (turned[thigh + k] = a));
        misses.push(miss);
      }
    }
    return turned;
  });
  const end = keys.at(-1)![0];
  const channels = (j: number): MotionChannel[] => {
    const places = ([0, 1, 2] as const).flatMap((axis): MotionChannel[] => {
      if (j !== JOINT.HIPS) return [];
      const all = keys.map(([frame, pose]) => ({
        frame,
        value: hipsAt[axis] + (pose.hips?.[axis] ?? 0),
      }));
      return [{ property: "translation", axis, keys: eased(all) }];
    });
    const turns = ([0, 1, 2] as const).map((axis): MotionChannel => {
      const all = poses.map((p, k) => ({ frame: keys[k]![0], value: p[j]![axis] }));
      const still = all.every(({ value }) => Math.abs(value - all[0]!.value) < 1e-6);
      return {
        property: "rotation",
        axis,
        keys: eased(still ? [all[0]!, all.at(-1)!] : all),
      };
    });
    return [...turns, ...places];
  };
  const motion = (from: number, to: number): Motion => ({
    loop: gesture.loopTo !== undefined,
    loopStart: gesture.loopTo ?? 0,
    frames: end,
    bones: Array.from({ length: to - from }, (_, k) => channels(from + k)),
  });
  return { legs: motion(0, LEGS), upper: motion(LEGS, JOINTS), misses };
}
