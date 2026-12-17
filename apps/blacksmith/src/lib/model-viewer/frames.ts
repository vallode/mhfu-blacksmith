/**
 * Frame arithmetic for the viewer's motion controls, and how a two-handed
 * weapon passes between the hunter's fists. Plain numbers, no three.js.
 */
import type { Vec3 } from "@/lib/hunter-hit";
import { MOTION_FPS } from "@/lib/motions";

/**
 * Where `time` (seconds) is in a motion, in frames (60 fps), rounded off so
 * a frame stepped to (frame / 60 seconds) reads as that frame, not a hair
 * before it.
 */
export function frameAt(time: number): number {
  return Math.round(time * MOTION_FPS * 1e4) / 1e4;
}

/** The last frame a motion of `duration` seconds reaches, as the counter shows it. */
export function lastFrame(duration: number): number {
  return Math.floor(frameAt(duration));
}

/**
 * A step of `by` frames through a motion of `duration` seconds, now at
 * `time`: from the frame the counter shows (which it rounds down), to one
 * kept within the motion's frames.
 */
export function stepFrames(
  time: number,
  duration: number,
  by: number,
): { from: number; to: number } {
  const last = lastFrame(duration);
  const from = Math.min(Math.floor(frameAt(time)), last);
  const to = Math.min(Math.max(from + by, 0), last);
  return { from, to };
}

/** `time` moved into a looping motion of `span` seconds, forwards or backwards. */
export function wrapTime(time: number, span: number): number {
  return ((time % span) + span) % span;
}

/**
 * A two-handed weapon is wholly in its holding hand (`WeaponMount.hold`) while
 * the other fist is within GRIP_ON of the handle line, wholly in that fist
 * from GRIP_OFF, and blended between the two in between (no latch: each frame
 * stands alone). The fist can slide GRIP_SLIDE along the handle and still
 * count as on it.
 */
export const GRIP_ON = 8;
export const GRIP_OFF = 16;
export const GRIP_SLIDE = 20;

/** three.js's `MathUtils.smoothstep`: 0 up to `min`, 1 from `max`, eased between. */
export function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

/**
 * How far the holding hand takes the weapon (1 wholly, 0 not at all), with
 * the first fist at `fist` in the holder's frame and its handle line through
 * `grip`, along Z.
 */
export function gripWeight(fist: { x: number; y: number; z: number }, grip: Vec3): number {
  const off = Math.hypot(
    fist.x - grip[0],
    fist.y - grip[1],
    Math.max(0, Math.abs(fist.z - grip[2]) - GRIP_SLIDE),
  );
  return 1 - smoothstep(off, GRIP_ON, GRIP_OFF);
}
