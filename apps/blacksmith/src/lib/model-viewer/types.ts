/**
 * Types the 3D model viewer (`components/ModelViewer.tsx`) shares with its
 * modules here. Types only, so the component can import them without
 * loading three.js, which comes with `load.ts` on demand.
 */
import type { HunterMotion } from "@/lib/hunter";
import type { HunterLook } from "@/lib/hunter-look";

/** A capsule drawn over the model, in the model's space: a sphere of `radius` swept from `start` to `end`. */
export interface ModelCapsule {
  start: [number, number, number];
  end: [number, number, number];
  radius: number;
  /** A CSS colour, or a `var(--color-…)` token. */
  color: string;
  /** 0 hides it. */
  opacity: number;
}

/**
 * An attack a monster's motion makes: capsules on its joints that show only
 * while motion `slot` is between frames `from` (inclusive) and `to`.
 */
export interface ModelAttack {
  slot: number;
  from: number;
  to: number;
  /** Its capsules' colour, a CSS colour or `var(…)`; `var(--color-attack)` if unset. */
  color?: string;
  /** It deals no damage (a roar, wind), which the hit notice says. */
  harmless?: boolean;
  /** Each on the model's `bone_<joint>`, placed in the bind pose like `ModelCapsule`. */
  capsules: (Pick<ModelCapsule, "start" | "end" | "radius"> & { joint: number })[];
}

/**
 * How capsules over a model are drawn (see `capsuleShape`). Only `glow` is
 * used for now; the others are kept to switch back to.
 */
export type CapsuleStyle = "fill" | "wire" | "glow" | "xray";

/** An attack of the motion shown that reaches the size hunter, from `frame`. */
export interface HunterHit {
  frame: number;
  /** It deals no damage (a roar, wind). */
  harmless: boolean;
}

/** The model's motions, once loaded (monsters only; see src/lib/motions.ts). */
export interface MotionState {
  count: number;
  index: number;
  /** The game's slot of the motion shown. */
  slot: number;
  /** Its last frame (60 fps): its frames run from 0 to this. */
  frames: number;
  /** The latest last frame of any motion, which the frame counter makes room for. */
  longestFrames: number;
  playing: boolean;
  /** The game's slot of each clip, in order. */
  slots: number[];
  /** What each clip is, when the clips are the hunter's (named by `motionLabel`). */
  motions?: HunterMotion[];
}

/** A monster's motions split in two: those that attack, and the rest (its moves). */
export type MotionGroup = "moves" | "attacks";

/** Drives the loaded motions from React; set while a model with motions shows. */
export interface MotionPlayer {
  select: (index: number) => void;
  setPlaying: (playing: boolean) => void;
  /** Pauses the motion shown and moves it `by` frames, staying within it. */
  step: (by: number) => void;
}

/** The motion playing and its frame (60 fps). */
export interface MotionNow {
  slot: number;
  frame: number;
}

/** What the component can do with a shown model (see `load.ts`). */
export interface ViewerHandle {
  /** Whether the size hunter (`sizeHunter`) stands beside the model; false if it has none. */
  hasSizeHunter: boolean;
  /** Shows or hides the size hunter where it stands. */
  setSizeHunterVisible: (visible: boolean) => void;
  /** Dresses the hunter wearing armor in a look; absent for other models. */
  relook?: (look: HunterLook) => Promise<void>;
  /** Draws `capsules` over the model; the returned function takes them away. */
  showCapsules: (
    capsules: ModelCapsule[],
    style: CapsuleStyle,
    resolveColor: (color: string) => string,
  ) => () => void;
  /**
   * Draws `attacks` while the motion playing can hit with them, and tests
   * them against the size hunter; the returned function takes them away.
   */
  showAttacks: (attacks: ModelAttack[], options: AttackOptions) => () => void;
  /** Calls `hook` every frame, after the motion moves on; the returned function stops it. */
  onFrame: (hook: () => void) => () => void;
  /** The motion playing and its frame; null before motions load. */
  now: () => MotionNow | null;
}

export interface AttackOptions {
  /** Whether the attacks' capsules are drawn (they're tested either way). */
  show: boolean;
  style: CapsuleStyle;
  resolveColor: (color: string) => string;
  /** Called when the hit on the size hunter changes. */
  onHit: (hit: HunterHit | null) => void;
  /** Called as a damaging attack starts to reach the hunter, to pause playback. */
  pause: () => void;
}
