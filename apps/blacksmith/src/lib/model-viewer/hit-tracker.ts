/**
 * Which of a monster's attacks show, and the hit on the size hunter the
 * viewer reports (`attacks.ts` does the drawing and the geometry). No
 * three.js.
 */
import type { Vec3 } from "@/lib/hunter-hit";
import type { HunterHit, ModelAttack, MotionNow } from "./types";

/** Whether `attack` can hit at `at`: its motion, from its first frame up to `to`. */
export function attackActive(attack: Pick<ModelAttack, "slot" | "from" | "to">, at: MotionNow) {
  return at.slot === attack.slot && at.frame >= attack.from && at.frame < attack.to;
}

/** Of the attacks reaching the hunter at once, the one reported: one that does damage over a roar or wind. */
export function strongestHit<T extends { attack: Pick<ModelAttack, "harmless"> }>(
  reaching: T[],
): T | undefined {
  return reaching.find(({ attack }) => !attack.harmless) ?? reaching[0];
}

/** The size hunter and what reaches it, in one frame. */
export interface HitFrame {
  at: MotionNow;
  /** Whether the hunter shows. */
  visible: boolean;
  /** Where it stands (the visitor can drag it). */
  position: Readonly<Vec3>;
  /** The attack reaching it (see `strongestHit`), if any. */
  hitting: { harmless?: boolean } | undefined;
}

/**
 * Follows the hit found in the motion shown, kept as it loops until another
 * motion plays or the hunter moves or hides. Playback pauses as a damaging
 * one starts (`pause`); playing on runs through it, and pauses again the
 * next time round.
 */
export function createHitTracker() {
  let found: HunterHit | null = null;
  let struck = false;
  let slot = -1;
  const stoodAt: Vec3 = [0, 0, 0];
  return {
    /** The hit to report after `next`, whether it `changed` from the last, and whether to `pause`. */
    update(next: HitFrame): { hit: HunterHit | null; changed: boolean; pause: boolean } {
      const { at, visible, position, hitting } = next;
      const before = found;
      const moved = position.some((value, i) => value !== stoodAt[i]);
      if (at.slot !== slot || !visible || moved) found = null;
      if (at.slot !== slot) struck = false;
      slot = at.slot;
      stoodAt[0] = position[0];
      stoodAt[1] = position[1];
      stoodAt[2] = position[2];
      const damaged = hitting !== undefined && !hitting.harmless;
      const frame = Math.floor(at.frame);
      let pause = false;
      if (damaged && !struck) {
        found = { frame, harmless: false };
        pause = true;
      } else if (hitting && !found) {
        found = { frame, harmless: !damaged };
      }
      struck = damaged;
      return { hit: found, changed: found !== before, pause };
    },
  };
}
