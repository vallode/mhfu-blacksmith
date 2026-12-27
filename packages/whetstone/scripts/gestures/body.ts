import type { Pose } from "./compile.js";

/** How the back, head and weight are, in degrees and model units; all 0 is upright and facing ahead. */
export interface Body {
  /** Forward; back below 0. */
  lean?: number;
  /** To the hunter's right; left below 0. */
  roll?: number;
  /** The head's own, whatever the back does: down, to the left, and tilted to the right. */
  nod?: number;
  look?: number;
  tilt?: number;
  /** The shoulders', up. */
  left?: number;
  right?: number;
  hips?: Pose["hips"];
  /** The hips' turn to the left; the chest goes on facing ahead. */
  turn?: number;
  heels?: number;
}

export function body(b: Body): Pose {
  const {
    lean = 0,
    roll = 0,
    nod = 0,
    look = 0,
    tilt = 0,
    left = 0,
    right = 0,
    turn = 0,
    hips,
    heels,
  } = b;
  const [pitch, side] = [nod - lean + 2, tilt - roll];
  return {
    hips,
    turn,
    heels,
    joints: {
      WAIST: [1 + lean * 0.4, 16 - turn * 0.55, roll * 0.5],
      CHEST: [5 + lean * 0.6, 12 - turn * 0.45, roll * 0.5],
      LEFT_SHOULDER: [6, 5, -10 + left],
      RIGHT_SHOULDER: [8, -3, 10 - right],
      NECK: [pitch * 0.5, 3 + look * 0.4, side * 0.4],
      HEAD: [pitch * 0.5, 2 + look * 0.6, side * 0.6],
    },
  };
}
