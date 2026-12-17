/**
 * Framing the model for a turntable, viewed from slightly above. Loaded
 * with three.js (see `load.ts`).
 */
import * as THREE from "three";
import type { Stage } from "./stage";

/** The share of the frame the model may fill, each way. */
const MARGIN = 0.92;

export interface Framing {
  /** The model's copies (two for a pair). */
  copies: THREE.Object3D[];
  /** What the camera frames: the model and the size hunter, shown or not. */
  framed: THREE.Object3D[];
  /** The box last measured, and its centre. */
  box: THREE.Box3;
  center: THREE.Vector3;
  /**
   * Bounds of the model (or of `objects`) as posed, leaving out the
   * capsules on its bones.
   */
  bounds: (target: THREE.Box3, objects?: THREE.Object3D[]) => THREE.Box3;
  /** Measures what the camera frames, as posed or as `swept` (a motion's whole path). */
  measure: (swept?: THREE.Box3) => void;
  /** Moves the camera to the closest distance that frames what was measured. */
  fit: () => void;
}

/**
 * Frames `copies` and `standIn` on `stage`, measured as posed (precise), so
 * it's redone once a motion poses it. Sets the stage's `fit`.
 */
export function createFraming(
  stage: Stage,
  copies: THREE.Object3D[],
  standIn: THREE.Object3D | null,
): Framing {
  const { scene, camera, controls } = stage;
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  let radius = 0;
  // Fit by projection: the closest camera distance at which every corner
  // of the bounding box stays inside the frame (with a small margin)
  // from all around the turntable, at the current viewing elevation.
  // Exact for any shape and aspect ratio, unlike a bounding sphere.
  let corners: THREE.Vector3[] = [];
  const bounds = (target: THREE.Box3, objects = copies) => {
    // A skinned mesh comes before its bones in the scene, so their
    // world matrices must be current before the box reads them.
    scene.updateMatrixWorld(true);
    target.makeEmpty();
    for (const object of objects)
      object.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && !child.userData.overlay)
          target.expandByObject(child, true);
      });
    return target;
  };
  const framed = standIn ? [...copies, standIn] : copies;
  const measure = (swept?: THREE.Box3) => {
    if (swept) box.copy(swept);
    else bounds(box, framed);
    box.getCenter(center);
    radius = box.getSize(new THREE.Vector3()).length() / 2;
    corners = [0, 1, 2, 3, 4, 5, 6, 7].map(
      (i) =>
        new THREE.Vector3(
          i & 1 ? box.max.x : box.min.x,
          i & 2 ? box.max.y : box.min.y,
          i & 4 ? box.max.z : box.min.z,
        ),
    );
  };
  const probe = camera.clone();
  const projected = new THREE.Vector3();
  const fitsAt = (distance: number, elevation: number): boolean => {
    probe.near = distance / 100;
    probe.far = distance * 10;
    probe.aspect = camera.aspect;
    probe.updateProjectionMatrix();
    for (let step = 0; step < 16; step++) {
      const azimuth = (step / 16) * Math.PI * 2;
      probe.position.set(
        center.x + distance * Math.cos(elevation) * Math.sin(azimuth),
        center.y + distance * Math.sin(elevation),
        center.z + distance * Math.cos(elevation) * Math.cos(azimuth),
      );
      probe.lookAt(center);
      probe.updateMatrixWorld();
      for (const corner of corners) {
        projected.copy(corner).project(probe);
        if (projected.z > 1 || Math.abs(projected.x) > MARGIN || Math.abs(projected.y) > MARGIN)
          return false;
      }
    }
    return true;
  };
  const fit = () => {
    // Keep the current viewing elevation; change only the distance.
    const offset = camera.position.clone().sub(controls.target);
    const elevation = offset.lengthSq()
      ? Math.asin(THREE.MathUtils.clamp(offset.y / offset.length(), -1, 1))
      : 0.33;
    let near = radius * 0.5;
    let far = radius * 50;
    for (let i = 0; i < 30; i++) {
      const mid = (near + far) / 2;
      if (fitsAt(mid, elevation)) far = mid;
      else near = mid;
    }
    const distance = far;
    const direction = offset.lengthSq()
      ? offset.normalize()
      : new THREE.Vector3(1, 0.35, 1).normalize();
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, distance);
    camera.near = distance / 100;
    camera.far = distance * 10;
    camera.updateProjectionMatrix();
    controls.minDistance = radius * 0.5;
    controls.maxDistance = distance * 3;
    controls.update();
  };
  stage.fit = fit;
  return { copies, framed, box, center, bounds, measure, fit };
}
