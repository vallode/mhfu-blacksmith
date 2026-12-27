import type { Gesture, Pose } from "./compile.js";

/** Straightened up, the free arm at the side; `lean` is the chest's, forward. */
const attention = (lean = 5): Pose => ({
  joints: {
    WAIST: [1, 14, 0],
    CHEST: [lean, 10, 0],
    // The eyes stay level and ahead whatever the chest does.
    NECK: [7 - lean, 6, 0],
    HEAD: [0, 2, 0],
    LEFT_ARM: [6, 0, -74],
    LEFT_FOREARM: [0, -8, 0],
    LEFT_HAND: [-10, 0, -4],
  },
});
/** The fingertips at the brow, the elbow out to the side and a little forward. */
const brow: NonNullable<Pose["rightHand"]> = {
  wrist: [-18, 40, 9],
  elbow: [-0.95, 0.05, 0.3],
  fingers: [0.8, 0.6, 0.05],
  palm: [0.45, -0.6, 0.65],
};

export const salute: Gesture = {
  name: "salute",
  keys: [
    [0, {}],
    // A small dip as the arm starts, then the chest comes up with the hand and settles.
    [
      12,
      {
        ...attention(9),
        hips: [0.4, -1.8, 0.3],
        rightHand: {
          wrist: [-30, 8, 22],
          elbow: [-0.75, -0.6, 0.2],
          fingers: [0.35, 0.9, 0.2],
          palm: [0.8, -0.3, 0.2],
        },
      },
    ],
    [24, { ...attention(2), hips: [0, 0.3, 0.2], rightHand: { ...brow, wrist: [-17, 42, 10] } }],
    [34, { ...attention(4), rightHand: brow }],
    [80, { ...attention(5), rightHand: brow }],
    [96, { ...attention(7), hips: [0.2, -0.7, 0.2] }],
    [120, {}],
  ],
};
