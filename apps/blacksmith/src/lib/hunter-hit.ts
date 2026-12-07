/**
 * Whether a monster's attack reaches the hunter, as the game tests it. Each
 * frame `game_sub` (EU 0x09C42650) tests an attack's shapes against two
 * spheres on the hunter, which it places (0x09C374D8) from the posed
 * skeleton: one up from midway between the feet, one down from the head,
 * each by one radius towards the other. Plain data here, so it can be tested
 * without three.js.
 */

export type Vec3 = [number, number, number];

/** The joints the game places the spheres from: the two feet and the head. */
export const HURT_JOINTS = [5, 8, 20] as const;
/** Each sphere's radius, in the hunter model's units. */
export const HURT_RADIUS = 40;

/** The centres of the hunter's two spheres, from where those joints are. */
export function hurtSpheres(
  left: Vec3,
  right: Vec3,
  head: Vec3,
  radius: number = HURT_RADIUS,
): [Vec3, Vec3] {
  const feet: Vec3 = [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2, (left[2] + right[2]) / 2];
  const up: Vec3 = [head[0] - feet[0], head[1] - feet[1], head[2] - feet[2]];
  const length = Math.hypot(...up);
  const by = length > 0 ? radius / length : 0;
  return [
    [feet[0] + up[0] * by, feet[1] + up[1] * by, feet[2] + up[2] * by],
    [head[0] - up[0] * by, head[1] - up[1] * by, head[2] - up[2] * by],
  ];
}

/**
 * Whether a capsule (a sphere of `radius` swept from `start` to `end`; a
 * sphere when they meet) overlaps the sphere of `sphereRadius` at `center`.
 */
export function capsuleHitsSphere(
  start: Vec3,
  end: Vec3,
  radius: number,
  center: Vec3,
  sphereRadius: number,
): boolean {
  const along: Vec3 = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  const to: Vec3 = [center[0] - start[0], center[1] - start[1], center[2] - start[2]];
  const lengthSq = along[0] ** 2 + along[1] ** 2 + along[2] ** 2;
  const dot = to[0] * along[0] + to[1] * along[1] + to[2] * along[2];
  const t = lengthSq > 0 ? Math.min(1, Math.max(0, dot / lengthSq)) : 0;
  const distance = Math.hypot(to[0] - along[0] * t, to[1] - along[1] * t, to[2] - along[2] * t);
  return distance <= radius + sphereRadius;
}
