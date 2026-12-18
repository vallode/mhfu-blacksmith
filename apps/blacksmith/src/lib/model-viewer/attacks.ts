/**
 * A monster's attacks over its model. Their capsules are all built up
 * front, hidden, and shown each frame while the motion playing is within an
 * attack's frames. Each is also tested against the size hunter, as the game
 * tests it (hunter-hit.ts). Loaded with three.js (see `load.ts`).
 */
import * as THREE from "three";
import {
  capsuleHitsSphere,
  HURT_JOINTS,
  HURT_RADIUS,
  hurtSpheres,
  type Vec3,
} from "@/lib/hunter-hit";
import { capsuleShape, disposeShape, mountShape, type CapsuleMount } from "./capsules";
import { attackActive, createHitTracker, strongestHit } from "./hit-tracker";
import type { AttackOptions, ModelAttack, MotionNow } from "./types";

/** Opacity of an attack's capsules while it can hit. */
const ATTACK_OPACITY = 0.5;

/** What the attacks need of the shown model. */
export interface AttackTarget {
  scene: THREE.Scene;
  /** Where a capsule on joint `joint` (in the bind pose) rides; null if the model has no such bone. */
  jointMount: (joint: number) => CapsuleMount | null;
  frameHooks: Set<() => void>;
  now: () => MotionNow | null;
  /** The hunter standing beside the model for its size, if any. */
  sizeHunter: THREE.Object3D | null;
}

/** Draws and tests `attacks` every frame; the returned function stops and frees them. */
export function trackAttacks(
  target: AttackTarget,
  attacks: ModelAttack[],
  { show, style, resolveColor, onHit, pause }: AttackOptions,
): () => void {
  const { scene, jointMount, frameHooks, now, sizeHunter: hunterModel } = target;
  const colors = new Map<string, string>();
  const colorOf = (css: string) => {
    let color = colors.get(css);
    if (color === undefined) colors.set(css, (color = resolveColor(css)));
    return color;
  };
  const shown = attacks.map((attack) => ({
    attack,
    shapes: attack.capsules.flatMap((capsule) => {
      const mounted = jointMount(capsule.joint);
      if (!mounted) return [];
      const shape = capsuleShape(
        capsule,
        colorOf(attack.color ?? "var(--color-attack)"),
        ATTACK_OPACITY,
        style,
      );
      shape.visible = false;
      mountShape(shape, mounted);
      // A sphere's size is the model's scale, not the bone's: a bone an
      // animation stretches (Chameleos' tongue, six times as long) would
      // otherwise make a hit of a huge sphere, as the shape is drawn.
      const scale = new THREE.Matrix4().copy(mounted.inverse).invert().getMaxScaleOnAxis();
      return [{ shape, capsule, mounted, scale }];
    }),
  }));

  // The hunter's two hurt spheres, drawn while an attack is in them.
  const joints = HURT_JOINTS.map((joint) => hunterModel?.getObjectByName(`bone_${joint}`));
  const radius = HURT_RADIUS * (hunterModel?.scale.x ?? 1);
  const spheres =
    hunterModel && joints.every(Boolean)
      ? [0, 1].map(() => {
          const sphere = capsuleShape(
            { start: [0, 0, 0], end: [0, 0, 0], radius },
            colorOf("var(--color-attack)"),
            1,
            style,
          );
          sphere.visible = false;
          scene.add(sphere);
          return sphere;
        })
      : [];
  const point = new THREE.Vector3();
  const jointAt = (object: THREE.Object3D) => object.getWorldPosition(point).toArray() as Vec3;
  const onBone = (at: Vec3, { parent, inverse }: CapsuleMount) =>
    point
      .set(...at)
      .applyMatrix4(inverse)
      .applyMatrix4(parent.matrixWorld)
      .toArray() as Vec3;

  const tracker = createHitTracker();
  const update = () => {
    const at = now();
    const active = at ? shown.filter(({ attack }) => attackActive(attack, at)) : [];
    for (const entry of shown)
      for (const { shape } of entry.shapes) shape.visible = show && active.includes(entry);

    if (!at || spheres.length === 0) return;
    let centers: Vec3[] = [];
    let hitting: (typeof active)[number] | undefined;
    if (hunterModel!.visible && active.length > 0) {
      scene.updateMatrixWorld(true);
      const [left, right, head] = joints.map((joint) => jointAt(joint!)) as [Vec3, Vec3, Vec3];
      centers = hurtSpheres(left, right, head, radius);
      const reaches = ({ shapes }: (typeof active)[number]) =>
        shapes.some(({ capsule, mounted, scale }) => {
          const start = onBone(capsule.start, mounted);
          const end = onBone(capsule.end, mounted);
          const size = capsule.radius * scale;
          return centers.some((center) => capsuleHitsSphere(start, end, size, center, radius));
        });
      hitting = strongestHit(active.filter(reaches));
    }
    spheres.forEach((sphere, i) => {
      sphere.visible = hitting !== undefined;
      if (hitting) sphere.position.set(...centers[i]!);
    });
    const {
      hit,
      changed,
      pause: pauses,
    } = tracker.update({
      at,
      visible: hunterModel!.visible,
      position: hunterModel!.position.toArray() as Vec3,
      hitting: hitting?.attack,
    });
    if (pauses) pause();
    if (changed) onHit(hit);
  };
  frameHooks.add(update);
  return () => {
    frameHooks.delete(update);
    for (const { shapes } of shown) for (const { shape } of shapes) disposeShape(shape);
    for (const sphere of spheres) disposeShape(sphere);
  };
}
