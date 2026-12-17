/**
 * A model's motions, played: three.js clips of them, a mixer, and the
 * player the motion controls drive. Loaded with three.js (see `load.ts`).
 */
import * as THREE from "three";
import * as boneScaling from "@/lib/bone-scaling";
import type { GamePose } from "@/lib/bone-scaling";
import type { HunterClip } from "@/lib/hunter";
import {
  inPlace,
  MOTION_FPS,
  ROOT_BONE,
  rootPath,
  underneath,
  type MotionClip,
  type MotionTurn,
  type RootPath,
} from "@/lib/motions";
import type { Framing } from "./framing";
import { frameAt, lastFrame, stepFrames, wrapTime } from "./frames";
import type { Stage } from "./stage";
import type { MotionNow, MotionPlayer, MotionState } from "./types";

/** Poses of the first motion sampled for the ground's height. */
const GROUND_SAMPLES = 8;
/** Poses of a motion sampled to frame the path it travels. */
const PATH_SAMPLES = 24;

/**
 * Motions made playable on a model whose bones are named `bone_<joint>`:
 * each clip as a three.js clip, a mixer for them, and the game's bone
 * scaling where a motion needs it. Clips play in place (see `inPlace`),
 * except a monster's (`turns` given): its walks, charges and steps, and
 * the turns the game makes in code, move the whole model (`rootPath`), so
 * they read against the hunter and the ground.
 */
export function animate3d(
  root: THREE.Object3D,
  loaded: MotionClip[],
  turns?: ReadonlyMap<number, MotionTurn>,
): {
  sources: MotionClip[];
  clips: THREE.AnimationClip[];
  /** A three.js clip of a motion, as `clips` are made. */
  toClip: (clip: MotionClip, name: string) => THREE.AnimationClip;
  mixer: THREE.AnimationMixer;
  pose: GamePose | null;
} {
  const node = (bone: number) => root.getObjectByName(`bone_${bone}`);
  const parentOf = (bone: number) => {
    const match = /^bone_(\d+)$/.exec(node(bone)?.parent?.name ?? "");
    return match ? Number(match[1]) : -1;
  };
  const bind = (bone: number) =>
    (node(bone)?.position.toArray() ?? [0, 0, 0]) as [number, number, number];
  const sources: (MotionClip & { root?: RootPath })[] = turns
    ? loaded.map((source) => {
        const { clip, path } = rootPath(source, bind(ROOT_BONE), turns.get(source.slot));
        return { ...clip, root: path };
      })
    : loaded.map((source) => inPlace(source, parentOf, bind));
  const toClip = (clip: MotionClip & { root?: RootPath }, name: string) => {
    const tracks: THREE.KeyframeTrack[] = clip.tracks.map((track) => {
      const bone = `bone_${track.bone}`;
      if (track.path === "rotation")
        return new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, track.times, track.values);
      const property = track.path === "translation" ? "position" : "scale";
      return new THREE.VectorKeyframeTrack(`${bone}.${property}`, track.times, track.values);
    });
    // The whole model's place and facing (a track with no node name moves the mixer's root).
    if (clip.root) {
      const { times, positions, yaw } = clip.root;
      const quaternions = new Float32Array(yaw.length * 4);
      yaw.forEach((angle, i) => {
        quaternions[i * 4 + 1] = Math.sin(angle / 2);
        quaternions[i * 4 + 3] = Math.cos(angle / 2);
      });
      tracks.push(
        new THREE.VectorKeyframeTrack(".position", times, positions),
        new THREE.QuaternionKeyframeTrack(".quaternion", times, quaternions),
      );
    }
    return new THREE.AnimationClip(name, clip.duration, tracks);
  };
  const clips = sources.map((clip) => toClip(clip, `Motion ${clip.slot}`));
  // Only a motion that scales a bone with bones under it poses differently
  // the game's way; the rest keep three.js's own.
  const hasChildBones = (bone: number) =>
    node(bone)?.children.some((child) => (child as THREE.Bone).isBone) ?? false;
  const pose = sources.some((clip) => boneScaling.scalesParent(clip.tracks, hasChildBones))
    ? new boneScaling.GamePose(root)
    : null;
  return { sources, clips, toClip, mixer: new THREE.AnimationMixer(root), pose };
}

/** Stands the size hunter in its idle, looping while it shows. */
export function idleStandIn(stage: Stage, standIn: THREE.Object3D, idle: MotionClip[]): void {
  const { mixer, pose, clips } = animate3d(standIn, idle);
  mixer.clipAction(clips[0]!).play();
  mixer.update(0);
  pose?.update();
  stage.animations.add({ mixer, pose, active: () => standIn.visible });
}

/**
 * Plays `loaded` (motions of `model`) on the stage, from the first, and
 * makes the player the motion controls drive. With `turns` (a monster's),
 * the motions travel and turn, and a motion selected is framed whole until
 * the visitor moves the camera; the hunter's (holding or wearing) stay put.
 * Leaves the model posed in the first motion's first frame.
 */
export function playMotions(
  stage: Stage,
  framing: Framing,
  model: THREE.Object3D,
  loaded: MotionClip[],
  turns: ReadonlyMap<number, MotionTurn> | undefined,
  {
    placeWeapon,
    onMotion,
  }: {
    /** Moves a held weapon to the back or into the hands, as the motion has it. */
    placeWeapon: ((sheathed: boolean) => void) | null;
    onMotion: (state: MotionState) => void;
  },
): {
  player: MotionPlayer;
  now: () => MotionNow | null;
  /** The lowest the first motion (standing, for most monsters) reaches; Infinity if unmeasured. */
  floor: number;
  /** Poses the model as the motion shown has it now, and requests a frame. */
  start: () => void;
} {
  const { sources, clips, toClip, mixer, pose } = animate3d(model, loaded, turns);
  let playing = false;
  stage.animations.add({ mixer, pose, active: () => playing });
  // Each action plays once and stops on its last frame; the
  // "finished" handler below restarts it where the game would.
  const actions = clips.map((clip) => mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1));
  for (const action of actions) action.clampWhenFinished = true;
  // A head or tail motion (Rathian's 20-28) is one the game plays
  // over the rest of the body's motion: the first whole-body one
  // (standing, for most monsters) plays on the other bones meanwhile,
  // looping on its own.
  const base = sources.find((clip) => !clip.bones);
  const under = sources.map((clip) => {
    const rest = base && underneath(clip, base);
    // Only the motion shown moves the model: two actions on the root
    // would be averaged, halving its turn and travel.
    if (!rest) return null;
    const body: MotionClip & { root?: RootPath } = { ...rest, root: undefined };
    return mixer.clipAction(toClip(body, `Motion ${clip.slot} under`));
  });

  // The ground: the lowest the first motion (standing, for most
  // monsters) reaches. Its height differs between models (Rathian
  // stands ~290 units below her origin, most monsters near it).
  const first = actions[0]!;
  first.play();
  let floor = Infinity;
  const sample = new THREE.Box3();
  for (let i = 0; i < GROUND_SAMPLES; i++) {
    first.time = (i / GROUND_SAMPLES) * clips[0]!.duration;
    mixer.update(0);
    pose?.update();
    floor = Math.min(floor, framing.bounds(sample).min.y);
  }
  first.stop();

  // The last frame a playing motion reaches, as the counter shows it.
  const lastFrames = sources.map((clip) => lastFrame(clip.duration));
  const longestFrames = Math.max(...lastFrames);
  const state = { index: 0, playing: true };
  const now = () => {
    const clip = sources[state.index];
    const action = actions[state.index];
    return clip && action ? { slot: clip.slot, frame: frameAt(action.time) } : null;
  };
  // A looping motion goes on from its loop start, as in the game, so
  // its lead-in plays once; any other replays from the start.
  mixer.addEventListener("finished", ({ action }) => {
    const clip = sources[actions.indexOf(action)];
    if (!clip) return;
    action.time = clip.loop ? clip.loopStart : 0;
    action.paused = !state.playing;
  });
  const apply = () => {
    const action = actions[state.index]!;
    playing = state.playing;
    if (playing) stage.resetClock();
    placeWeapon?.((sources[state.index] as HunterClip | undefined)?.sheathed === true);
    for (const running of [action, under[state.index]]) {
      if (!running) continue;
      if (!running.isRunning() && !running.paused) running.play();
      running.paused = !state.playing;
    }
    onMotion({
      count: actions.length,
      index: state.index,
      slot: sources[state.index]!.slot,
      frames: lastFrames[state.index]!,
      longestFrames,
      playing: state.playing,
      slots: sources.map((clip) => clip.slot),
      motions: sources.some((clip) => (clip as HunterClip).motion)
        ? sources.map((clip) => (clip as HunterClip).motion)
        : undefined,
    });
    stage.requestRender();
  };
  /**
   * Frames the whole path of the motion shown, sampled from start to
   * end, so a charge or step stays in view as it travels; then
   * starts it over. Only for a monster, whose motions travel, and
   * only before the visitor moves the camera.
   */
  const frameMotion = () => {
    if (!turns || stage.interacted || !stage.fit) return;
    const action = actions[state.index]!;
    const layer = under[state.index];
    const swept = new THREE.Box3();
    const sample = new THREE.Box3();
    for (let i = 0; i <= PATH_SAMPLES; i++) {
      action.time = (i / PATH_SAMPLES) * action.getClip().duration;
      // The body's own motion loops under a head or tail one.
      if (layer) layer.time = action.time % layer.getClip().duration;
      mixer.update(0);
      pose?.update();
      swept.union(framing.bounds(sample, framing.framed));
    }
    action.time = 0;
    if (layer) layer.time = 0;
    mixer.update(0);
    pose?.update();
    framing.measure(swept);
    framing.fit();
  };
  const player: MotionPlayer = {
    select: (index) => {
      actions[state.index]!.stop();
      under[state.index]?.stop();
      state.index = (index + actions.length) % actions.length;
      apply();
      frameMotion();
    },
    setPlaying: (next) => {
      state.playing = next;
      apply();
    },
    step: (by) => {
      const action = actions[state.index]!;
      const layer = under[state.index];
      const { from, to } = stepFrames(action.time, action.getClip().duration, by);
      state.playing = false;
      apply();
      action.time = to / MOTION_FPS;
      // The body's own motion under a head or tail one steps with it.
      if (layer)
        layer.time = wrapTime(layer.time + (to - from) / MOTION_FPS, layer.getClip().duration);
      mixer.update(0);
      pose?.update();
      stage.requestRender();
    },
  };
  return {
    player,
    now,
    floor,
    start: () => {
      apply();
      mixer.update(0);
      pose?.update();
    },
  };
}
