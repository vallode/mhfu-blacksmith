/**
 * A gesture's legs, worked out again frame by frame once its hips move as they
 * will (flow.ts): a foot on the ground stays there, and one that steps is
 * peeled off by the heel, carried and set down. The game's own gestures all
 * step, there or back: hips that only slide between two poses look like a doll's.
 */
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import {
  multiplyMatrices,
  transform,
  type Mat4,
  type Vec3,
} from "mhfu-extract/src/models/animation.js";
import { JOINT } from "mhfu-extract/src/models/hunter.js";
import { sampleChannel, type Motion, type MotionChannel } from "mhfu-extract/src/models/motion.js";
import { fitted, type Pair } from "../../src/gestures/breathe.js";
import { eased, local, type Gesture } from "./compile.js";

const RADIANS = Math.PI / 180;
const FRAMES = 2;
/** The heel's most, as a foot is peeled off, in degrees; the game's feet get to 35. */
const PEEL = 30;
/** From the ankle to the ball of the foot, which stays down as the heel goes up. */
const BALL: Vec3 = [0, -8, 12];

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Where a foot is at `frame`, from its place in the stand. */
export function footAt(gesture: Gesture, foot: "left" | "right", frame: number) {
  const at = { x: 0, z: 0, turn: 0, lift: 0, heel: 0 };
  for (const step of gesture.steps ?? []) {
    if (step.foot !== foot || frame <= step.from) continue;
    const t = Math.min(1, (frame - step.from) / (step.to - step.from));
    // The heel is up before the foot goes anywhere, and down as it lands.
    const [going, peel] = [
      smooth(Math.min(1, Math.max(0, (t - 0.15) / 0.8))),
      Math.sin(Math.PI * t ** 0.75),
    ];
    at.x += (step.place[0] - at.x) * going;
    at.z += (step.place[1] - at.z) * going;
    at.turn += ((step.turn ?? 0) - at.turn) * going;
    at.lift = (step.lift ?? 2) * Math.sin(Math.PI * going);
    at.heel = PEEL * peel ** 2;
  }
  return at;
}

/** The angles near `from` that leave the least of `off`, all it returns squared: damped Gauss-Newton. */
function settled(from: readonly number[], off: (v: readonly number[]) => number[]): number[] {
  const size = (r: readonly number[]) => r.reduce((sum, a) => sum + a * a, 0);
  let [v, now, damping] = [[...from], off(from), 1e-2];
  for (let round = 0; round < 40; round++) {
    const slopes = v.map((_, i) => {
      const by = off(v.map((a, k) => (k === i ? a + 1e-5 : a)));
      return by.map((a, k) => (a - now[k]!) / 1e-5);
    });
    const dot = (a: readonly number[], b: readonly number[]) =>
      a.reduce((s, x, k) => s + x * b[k]!, 0);
    const rows = slopes.map((a, i) => [
      ...slopes.map((b, k) => dot(a, b) + (i === k ? damping : 0)),
      -dot(a, now),
    ]);
    // Symmetric and damped, so no row needs swapping.
    rows.forEach((row, i) => {
      for (const other of rows)
        if (other !== row) {
          const by = other[i]! / row[i]!;
          for (let k = i; k < row.length; k++) other[k] = other[k]! - by * row[k]!;
        }
    });
    const move = rows.map((row, i) => row.at(-1)! / row[i]!);
    const next = v.map((a, k) => a + move[k]!);
    const then = off(next);
    if (size(then) < size(now)) {
      const done = size(now) - size(then) < 1e-6;
      [v, now, damping] = [next, then, damping / 4];
      if (done) break;
    } else if ((damping *= 8) > 1e6) break;
  }
  return v;
}

const SIDES = [
  ["left", JOINT.LEFT_THIGH],
  ["right", JOINT.RIGHT_THIGH],
] as const;

export function stepped(
  gesture: Gesture,
  [legs, upper]: Pair,
  bones: readonly Bone[],
  stand: readonly [Motion, Motion],
): Pair {
  /** A leg joint's own matrix at `frame`, its angles `turned` if given. */
  const jointAt = (motion: Motion, j: number, frame: number, turned?: Vec3) => {
    const [r, p] = [[...bones[j]!.rotation] as Vec3, [...bones[j]!.translation] as Vec3];
    for (const c of motion.bones[j]!)
      if (c.property !== "scale")
        (c.property === "rotation" ? r : p)[c.axis] = sampleChannel(c.keys, frame);
    return { turned: turned ?? r, matrix: local({ ...bones[j]!, translation: p }, turned ?? r) };
  };
  const hipsAt = (motion: Motion, frame: number) =>
    [JOINT.ROOT, JOINT.BASE, JOINT.HIPS]
      .map((j) => jointAt(motion, j, frame).matrix)
      .reduce((m, own) => multiplyMatrices(m, own));
  const heels = eased(gesture.keys.map(([frame, pose]) => ({ frame, value: pose.heels ?? 0 })));

  const made = new Map<number, MotionChannel[]>();
  for (const [side, thigh] of SIDES) {
    const joints = [thigh, thigh + 1, thigh + 2];
    const rest = joints.map((j) => jointAt(stand[0], j, 0).turned);
    const reach = (hips: Mat4, v: readonly number[]) =>
      joints.reduce(
        (m, j, k) =>
          multiplyMatrices(m, local(bones[j]!, [v[k * 3]!, v[k * 3 + 1]!, v[k * 3 + 2]!])),
        hips,
      );
    const start = rest.flat();
    const stood = reach(hipsAt(stand[0], 0), start);
    let last = start;
    const samples: number[][] = [];
    for (let frame = 0; frame <= legs.frames; frame += FRAMES) {
      const hips = hipsAt(legs, frame);
      const foot = footAt(gesture, side, frame);
      const up = Math.max(foot.heel, sampleChannel(heels, frame)) * RADIANS;
      const [sin, cos] = [Math.sin(foot.turn * RADIANS), Math.cos(foot.turn * RADIANS)];
      const ankle = transform(stood, [0, 0, 0], 1);
      /** A point of the foot, its heel up about the ball and turned about the ankle, where it should be. */
      const wanted = (p: Vec3): Vec3 => {
        const [y, z] = [p[1] - BALL[1], p[2] - BALL[2]];
        const tipped: Vec3 = [
          p[0],
          BALL[1] + y * Math.cos(up) - z * Math.sin(up),
          BALL[2] + y * Math.sin(up) + z * Math.cos(up),
        ];
        const [x0, y0, z0] = transform(stood, tipped, 1).map((v, k) => v - ankle[k]!) as Vec3;
        return [
          ankle[0] + foot.x + x0 * cos + z0 * sin,
          ankle[1] + foot.lift + y0,
          ankle[2] + foot.z + z0 * cos - x0 * sin,
        ];
      };
      const points: Vec3[] = [
        [0, 0, 0],
        [0, 0, 12],
        [8, 0, 0],
      ];
      const goals = points.map(wanted);
      last = settled(last, (v) => {
        const m = reach(hips, v);
        return [
          ...points.flatMap((p, k) => {
            const got = transform(m, p, 1);
            return goals[k]!.map((g, x) => (k ? 1 : 4) * (got[x]! - g));
          }),
          30 * Math.min(0, v[3]! - 0.03), // a knee only bends back
          40 * (v[4]! - start[4]!), // and is a hinge
          40 * (v[5]! - start[5]!),
          ...v.map((a, k) => 0.5 * (a - last[k]!)),
          ...v.map((a, k) => 0.2 * (a - start[k]!)),
        ];
      });
      samples.push(last);
    }
    joints.forEach((j, k) =>
      made.set(
        j,
        ([0, 1, 2] as const).map((axis) => ({
          property: "rotation",
          axis,
          keys: fitted(
            samples.map((v) => v[k * 3 + axis]!),
            0.004,
          ),
        })),
      ),
    );
  }
  return [{ ...legs, bones: legs.bones.map((channels, j) => made.get(j) ?? channels) }, upper];
}
