/**
 * Gives a drafted gesture (compile.ts) a real motion's body. The hunter's own
 * 463 motions are searched for the stretch whose hands go most nearly where
 * the draft's do. Only what carries no meaning is taken from it: the legs, the
 * hips and a share of the back. What a gesture says is said by the head and the
 * hands, so those stay the draft's: whole, a nod's body nods through a salute.
 */
import type { Bone } from "mhfu-extract/src/models/ahi.js";
import {
  invertAffine,
  transform,
  type Mat4,
  type Vec3,
} from "mhfu-extract/src/models/animation.js";
import { JOINT } from "mhfu-extract/src/models/hunter.js";
import {
  back,
  facings,
  poseAt,
  squared,
  STEP,
  times,
  worldOf,
  type Match,
  type Pair,
  type Posed,
  type Source,
} from "../../src/gestures/breathe.js";

/** What a stretch is judged by: the hands from the chest, the hips' height and the feet. */
function features(pair: Pair, bones: readonly Bone[]): number[][] {
  const end = Math.max(pair[0].frames, pair[1].frames);
  const out: number[][] = [];
  for (let f = 0; f <= end; f += STEP) {
    const world = worldOf(poseAt(pair, bones, f), bones);
    const at = (j: number) => transform(world[j]!, [0, 0, 0], 1);
    const chest = invertAffine(world[JOINT.CHEST]!);
    out.push([
      ...transform(chest, at(JOINT.RIGHT_HAND), 1),
      ...transform(chest, at(JOINT.LEFT_HAND), 1),
      ...at(JOINT.HIPS),
      ...at(JOINT.LEFT_FOOT),
      ...at(JOINT.RIGHT_FOOT),
      ...transform(world[JOINT.CHEST]!, [0, 0, 60], 0),
    ]);
  }
  return out;
}

/** The stretches nearest the draft, the best of each motion, best first. */
export function findBodies(draft: Pair, bones: readonly Bone[], library: Source[]): Match[] {
  const want = features(draft, bones);
  const matches = library.map((source): Match => {
    const have = features(source.motion, bones);
    let best: Match = { source, from: 0, rate: 1, cost: Infinity };
    for (const rate of [0.85, 1, 1.15]) {
      const length = Math.round((want.length - 1) * rate);
      for (let from = 0; from + length < have.length; from += 2) {
        let cost = 0;
        for (let k = 0; k < want.length && cost < best.cost * want.length; k += 2)
          cost += 2 * squared(want[k]!, have[from + Math.round(k * rate)]!);
        cost /= want.length;
        if (cost < best.cost) best = { source, from: from * STEP, rate, cost };
      }
    }
    return best;
  });
  return matches.filter((m) => Number.isFinite(m.cost)).sort((a, b) => a.cost - b.cost);
}

/** What can be told of a gesture without looking: in degrees and model units. */
export interface Judged {
  /** The head's most turn from where the draft has it. */
  head: number;
  /** Each hand's most drift from its place by the head in the draft. */
  hands: number;
  /** The feet's farthest slide from where the draft has them. */
  feet: number;
  /** The hips' most drift from where the draft has them: a sway it didn't ask for. */
  sway: number;
  /** The knees' most bend past the draft's, in degrees. */
  knees: number;
  /** The hardest pull on the head and on a hand, in model units a game frame, each frame: a jerk. */
  pull: { head: number; hands: number };
  /** The longest the head and hands all but stop for, in frames: a freeze. */
  still: number;
}

/** How sharply the head and hands change their way, at the worst. */
export function pullOf(pair: Pair, bones: readonly Bone[]): Judged["pull"] {
  const worlds: Mat4[][] = [];
  for (let f = 0; f <= pair[0].frames; f += STEP)
    worlds.push(worldOf(poseAt(pair, bones, f), bones));
  const most = (j: number, point: Vec3) => {
    const at = worlds.map((w) => transform(w[j]!, point, 1));
    return Math.max(
      0,
      ...at
        .slice(2)
        .map((c, k) => Math.hypot(...c.map((v, x) => v - 2 * at[k + 1]![x]! + at[k]![x]!))),
    );
  };
  return {
    head: most(JOINT.HEAD, [0, 15, 0]),
    hands: Math.max(most(JOINT.LEFT_HAND, [0, 0, 0]), most(JOINT.RIGHT_HAND, [0, 0, 0])),
  };
}

/** The longest run of frames in which neither the head nor a hand moves `SLOW` a game frame. */
const SLOW = 0.25;
export function stillOf(pair: Pair, bones: readonly Bone[]): number {
  let [run, most] = [0, 0];
  let last: Vec3[] | undefined;
  for (let f = 0; f <= pair[0].frames; f += STEP) {
    const world = worldOf(poseAt(pair, bones, f), bones);
    const now = [JOINT.HEAD, JOINT.LEFT_HAND, JOINT.RIGHT_HAND].map((j) =>
      transform(world[j]!, [0, j === JOINT.HEAD ? 15 : 0, 0], 1),
    );
    const slow = last && now.every((p, k) => squared(p, last![k]!) < SLOW ** 2);
    run = slow ? run + STEP : 0;
    most = Math.max(most, run);
    last = now;
  }
  return most;
}

export function judge(made: Pair, draft: Pair, bones: readonly Bone[]): Judged {
  const out: Judged = {
    head: 0,
    hands: 0,
    feet: 0,
    sway: 0,
    knees: 0,
    pull: pullOf(made, bones),
    still: stillOf(made, bones),
  };
  const at = (world: Mat4[], j: number) => transform(world[j]!, [0, 0, 0], 1);
  const apart = (a: Vec3, b: Vec3) => Math.sqrt(squared(a, b));
  for (let f = 0; f <= draft[0].frames; f += STEP) {
    const [a, b] = [poseAt(made, bones, f), poseAt(draft, bones, f)];
    const [wa, wb] = [worldOf(a, bones), worldOf(b, bones)];
    const turned = times(
      back(facings(b.turn, bones)[JOINT.HEAD]!),
      facings(a.turn, bones)[JOINT.HEAD]!,
    );
    out.head = Math.max(
      out.head,
      (2 * Math.acos(Math.min(1, Math.abs(turned[3]))) * 180) / Math.PI,
    );
    for (const hand of [JOINT.LEFT_HAND, JOINT.RIGHT_HAND]) {
      const by = (world: Mat4[]) =>
        at(world, hand).map((v, k) => v - at(world, JOINT.HEAD)[k]!) as Vec3;
      out.hands = Math.max(out.hands, apart(by(wa), by(wb)));
    }
    for (const j of [JOINT.LEFT_FOOT, JOINT.RIGHT_FOOT])
      out.feet = Math.max(out.feet, apart(at(wa, j), at(wb, j)));
    out.sway = Math.max(out.sway, apart(at(wa, JOINT.HIPS), at(wb, JOINT.HIPS)));
    const bend = ({ turn }: Posed, j: number) =>
      (2 * Math.acos(Math.min(1, Math.abs(turn[j]![3]))) * 180) / Math.PI;
    for (const knee of [JOINT.LEFT_LEG, JOINT.RIGHT_LEG])
      out.knees = Math.max(out.knees, bend(a, knee) - bend(b, knee));
  }
  return out;
}
