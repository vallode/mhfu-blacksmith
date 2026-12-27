/**
 * Takes the stop and start out of a compiled gesture. Its keys bring every
 * joint to rest on the same frame, as a machine does; a body's weight goes
 * first, its head comes after, and nothing starts or stops at once.
 */
import { JOINT } from "mhfu-extract/src/models/hunter.js";
import { sampleChannel, type MotionChannel } from "mhfu-extract/src/models/motion.js";
import { fitted, type Pair } from "../../src/gestures/breathe.js";

const LEGS = 9;
const STEP = 2;

/** Frames each part is evened out over, and how many it comes after its keys. */
const BODY = { over: 3.5, late: 0 };
/** Little, so a clap still shuts. */
const ARMS = { over: 1.8, late: 0 };
const NECK = { over: 3.5, late: 2 };
const HEAD = { over: 3.5, late: 4 };

function partOf(joint: number) {
  if (joint === JOINT.NECK) return NECK;
  if (joint === JOINT.HEAD) return HEAD;
  const shoulder = joint === JOINT.LEFT_SHOULDER || joint === JOINT.RIGHT_SHOULDER;
  return joint > JOINT.CHEST && !shoulder ? ARMS : BODY;
}

/** Each sample is the mean of those round it, near ones counting most; the ends stay put. */
function evened({ keys }: MotionChannel, end: number, joint: number): number[] {
  const { over, late } = partOf(joint);
  return Array.from({ length: end / STEP + 1 }, (_, k) => {
    const frame = k * STEP;
    // Nothing is evened out at either end: the stand is there.
    const free = Math.min(1, frame / 12, (end - frame) / 12);
    // The head undoes the chest's turn from the stand, so it's only late once that's done.
    const lag = late * Math.max(0, Math.min(1, (frame - 16) / 24, (end - 28 - frame) / 24));
    const width = Math.max(1e-3, over * free);
    let [sum, weight] = [0, 0];
    for (let by = -12; by <= 12; by++) {
      const w = Math.exp(-0.5 * (by / width) ** 2);
      const at = Math.max(0, Math.min(end, frame - lag + by));
      sum += w * sampleChannel(keys, at);
      weight += w;
    }
    return sum / weight;
  });
}

/** How a loose part swings after what carries it: times a second, and how soon it dies down (1: no swing). */
const SPRINGS: Partial<Record<number, { rate: number; damping: number }>> = {
  [JOINT.NECK]: { rate: 5, damping: 0.8 },
  [JOINT.HEAD]: { rate: 4, damping: 0.65 },
};
// Farther out is looser, so an arm unrolls from the shoulder to the hand.
for (const first of [JOINT.LEFT_SHOULDER, JOINT.RIGHT_SHOULDER])
  [
    { rate: 3, damping: 0.5 },
    { rate: 3, damping: 0.6 },
    { rate: 2.6, damping: 0.55 },
    { rate: 2.1, damping: 0.45 },
  ].forEach((spring, k) => (SPRINGS[first + k] = spring));

/** What a weight on a spring does when pulled along `values`, there at the end. */
function sprung(values: readonly number[], rate: number, damping: number): number[] {
  const w = (2 * Math.PI * rate) / 60;
  let [at, speed] = [values[0]!, 0];
  const out = values.map((to, k) => {
    for (let n = 0; k && n < STEP; n++) {
      speed += w * w * (to - at) - 2 * damping * w * speed;
      at += speed;
    }
    return at;
  });
  const off = values.at(-1)! - at;
  return out.map((v, k) => {
    const t = Math.max(0, 1 - ((out.length - 1 - k) * STEP) / 16);
    return v + off * t * t * (3 - 2 * t);
  });
}

export function flowing(pair: Pair, loose = false): Pair {
  const moved = (c: MotionChannel, end: number, joint: number) => {
    const spring = loose ? SPRINGS[joint] : undefined;
    // The head's Y undoes the chest's turn from the stand: loose, it would flick aside.
    const held = c.axis === 1 && (joint === JOINT.NECK || joint === JOINT.HEAD);
    const values = evened(c, end, joint);
    return spring && !held ? sprung(values, spring.rate, spring.damping) : values;
  };
  const [legs, upper] = pair.map((motion, part) => ({
    ...motion,
    bones: motion.bones.map((channels, k) =>
      channels.map((c) => ({
        ...c,
        keys: fitted(
          moved(c, motion.frames, k + part * LEGS),
          c.property === "translation" ? 0.04 : 0.003,
        ),
      })),
    ),
  }));
  return [legs!, upper!];
}
