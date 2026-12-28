import { body, type Body } from "./body.js";
import type { Gesture, Pose, Reach } from "./compile.js";

/** Where a shrugging hand is held: out to its side, up and ahead of the chest, palm up. */
interface Held {
  out: number;
  up: number;
  ahead: number;
  /** How far the elbow is from the ribs, 0 to 1. */
  wing?: number;
}

function hand(side: 1 | -1, { out, up, ahead, wing = 0.4 }: Held): Reach {
  return {
    wrist: [side * out, up, ahead],
    elbow: [side * wing, -0.9, -0.05],
    fingers: [side * 0.75, 0.05, 0.65],
    palm: [side * 0.1, 1, 0.15],
  };
}
const both = (b: Body, held: Held): Pose => ({
  ...body(b),
  leftHand: hand(1, held),
  rightHand: hand(-1, held),
});
const shoulders = (up: number) => ({ left: up, right: up });

/** Up by the shoulders, clear of the widest armor's, and where they sink to from there. */
const HIGH: Held = { out: 46, up: 25, ahead: 14, wing: 0.5 };
const SUNK: Held = { out: 48, up: 14, ahead: 18, wing: 0.5 };

/**
 * "Don't look at me": the hands up, the head sunk between the shoulders,
 * shrinking back. Both feet go to a wide stand, square to whoever asked, as the
 * game's own Wave has them, and back one by one. It holds no pose still (the
 * hands sink), and as the arms fall the head stays up. The shoulders rise no
 * higher than this: big armor turns with them, and shuts over the face.
 */
export const shrug: Gesture = {
  name: "shrug",
  loose: true,
  steps: [
    { foot: "right", from: 10, to: 28, place: [-12, 8], turn: 36 },
    { foot: "left", from: 26, to: 44, place: [10, -13], turn: 14 },
    { foot: "left", from: 90, to: 108, place: [0, 0] },
    { foot: "right", from: 104, to: 124, place: [0, 0] },
  ],
  keys: [
    [0, {}],
    [12, body({ lean: 4, nod: 2, ...shoulders(-4), hips: [6, -2.6, 1], turn: 8 })],
    [
      28,
      both(
        { lean: 0, nod: 2, ...shoulders(13), hips: [-3, -3, 0], turn: 24 },
        { out: 34, up: 6, ahead: 19 },
      ),
    ],
    [46, both({ lean: -10, nod: 3, ...shoulders(32), hips: [0, -2, -3], turn: 33 }, HIGH)],
    [80, both({ lean: -13, nod: 3, ...shoulders(24), hips: [0, -5, -4.5], turn: 32 }, SUNK)],
    [96, body({ lean: 0, ...shoulders(-7), hips: [-8, -3.4, 0], turn: 22 })],
    [112, body({ lean: 1, ...shoulders(4), hips: [5, -2.8, 2], turn: 8 })],
    [126, body({ lean: 0, hips: [2.5, -1.6, 1], turn: -3 })],
    [142, {}],
  ],
};
