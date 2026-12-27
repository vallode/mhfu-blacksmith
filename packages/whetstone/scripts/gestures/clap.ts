import { body, type Body } from "./body.js";
import type { Gesture, Pose, Reach } from "./compile.js";

/** Hands before the chest, `apart` from touching: they swing out and back round to the sides. */
function hands(apart: number, lift = 0): Pick<Pose, "leftHand" | "rightHand"> {
  const hand = (side: 1 | -1, x: number, y: number): Reach => ({
    wrist: [side * x, y + lift, 29 - apart * 0.35],
    elbow: [side * (0.7 + apart * 0.01), -0.6, 0.3],
    fingers: [side * x * 0.012, 0.6, 0.75],
    palm: [-side, side > 0 ? 0.25 : -0.25, apart * 0.012],
  });
  return {
    leftHand: hand(1, 3.5 + apart * 0.8, 17),
    rightHand: hand(-1, 3.5 + apart * 1.1, 20 + apart * 0.15),
  };
}
const pose = (apart: number, b: Body, lift = 0): Pose => ({ ...body(b), ...hands(apart, lift) });

/** A slow clap thrown to one side: opened wide leaning away, shut with the whole body, held. */
const mock = (at: number, side: 1 | -1): Gesture["keys"] => {
  const shut = (deep: number) =>
    pose(0, {
      lean: 20 * deep,
      roll: 9 * side,
      nod: 14 * deep,
      tilt: 20 * side,
      hips: [-6 * side, -5 * deep, -2],
    });
  return [
    [
      at,
      pose(
        30,
        { lean: -15, roll: -6 * side, nod: -14, tilt: -9 * side, hips: [3 * side, -0.8, 2.5] },
        3,
      ),
    ],
    [at + 16, shut(1)],
    [at + 24, shut(0.8)],
  ];
};

/** Thrown back laughing, face up, still clapping: the shoulders and knees shake with it. */
const laugh = (at: number, shakes: number): Gesture["keys"] =>
  Array.from({ length: shakes * 2 }, (_, k): [number, Pose] => {
    const up = k % 2 === 0;
    return [
      at + k * 10,
      pose(
        up ? 17 : 0,
        {
          lean: up ? -26 : -19,
          nod: up ? -36 : -29,
          look: k % 4 < 2 ? 7 : -7,
          left: up ? 20 : 0,
          right: up ? 20 : 0,
          hips: [k % 4 < 2 ? 2 : -2, up ? -1.5 : -5, 5],
        },
        up ? 2 : -2,
      ),
    ];
  });

/** Folded over, clapping fast and small, the head shaking. */
const wheeze = (at: number, claps: number): Gesture["keys"] =>
  Array.from({ length: claps * 2 }, (_, k): [number, Pose] => {
    const shut = k % 2;
    return [
      at + k * 10,
      pose(
        shut ? 0 : 14,
        {
          lean: shut ? 42 : 30,
          nod: shut ? 32 : 20,
          look: k % 4 < 2 ? 14 : -14,
          left: shut ? 0 : 14,
          right: shut ? 0 : 14,
          hips: [0, shut ? -8 : -5, -7],
        },
        -3,
      ),
    ];
  });

/** Slow mocking claps, then laughing at its own joke. */
export const clap: Gesture = {
  name: "clap",
  keys: [
    [0, {}],
    ...mock(22, 1),
    ...mock(64, -1),
    ...mock(106, 1),
    ...laugh(150, 3),
    ...wheeze(216, 3),
    [290, body({ lean: 3, nod: -3, tilt: 5, hips: [0, -0.6, 0] })],
    [316, {}],
  ],
};
