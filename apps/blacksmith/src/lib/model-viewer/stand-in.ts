/**
 * The size hunter: a hunter standing beside a monster at the game's scale
 * against it, which the visitor can drag along the ground. Loaded with
 * three.js (see `load.ts`).
 */
import * as THREE from "three";
import type { Framing } from "./framing";
import type { Stage } from "./stage";

/** Gap between a model and the hunter beside it, in the hunter's units (about centimetres). */
const SIZE_HUNTER_GAP = 60;

/**
 * Puts `standIn` in the scene at 1/`sizeHunter` (the model's base scale),
 * facing the model from its right; shown if `visible`.
 */
export function addStandIn(
  stage: Stage,
  standIn: THREE.Object3D,
  sizeHunter: number,
  visible: boolean,
): void {
  standIn.scale.setScalar(1 / sizeHunter);
  standIn.rotation.y = -Math.PI / 2;
  standIn.visible = visible;
  standIn.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) object.frustumCulled = false;
  });
  stage.scene.add(standIn);
}

/**
 * Lets the visitor drag `standIn` along the ground, and returns `place`,
 * which stands it beside the model as posed, on `floor` (the model's
 * lowest point if not given), past its widest reach on +X; once the
 * visitor has moved it, only its floor follows the pose.
 */
export function placeableStandIn(
  stage: Stage,
  framing: Framing,
  standIn: THREE.Object3D,
  sizeHunter: number,
): (floor?: number) => void {
  const { bounds } = framing;
  let moved = false;
  const place = (floor?: number) => {
    const own = bounds(new THREE.Box3());
    const hunter = bounds(new THREE.Box3(), [standIn]);
    if (moved) {
      standIn.position.y += (floor ?? own.min.y) - hunter.min.y;
      return;
    }
    const ownCenter = own.getCenter(new THREE.Vector3());
    const hunterCenter = hunter.getCenter(new THREE.Vector3());
    standIn.position.x += own.max.x + SIZE_HUNTER_GAP / sizeHunter - hunter.min.x;
    standIn.position.y += (floor ?? own.min.y) - hunter.min.y;
    standIn.position.z += ownCenter.z - hunterCenter.z;
  };

  const { canvas, camera, controls, signal } = stage;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const grab = new THREE.Vector3();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const box = new THREE.Box3();
  let dragId: number | null = null;
  const aim = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
  };
  const overHunter = (event: PointerEvent) => {
    if (!standIn.visible) return false;
    aim(event);
    return raycaster.ray.intersectBox(bounds(box, [standIn]), hit) !== null;
  };
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (!overHunter(event)) return;
      // Before OrbitControls sees it, so the camera stays put.
      event.stopImmediatePropagation();
      plane.constant = -bounds(box, [standIn]).min.y;
      if (!raycaster.ray.intersectPlane(plane, hit)) return;
      grab.set(standIn.position.x - hit.x, 0, standIn.position.z - hit.z);
      dragId = event.pointerId;
      canvas.setPointerCapture(event.pointerId);
      canvas.style.cursor = "grabbing";
      moved = true;
      stage.interacted = true;
      controls.autoRotate = false;
      stage.dragging = true;
      stage.requestRender();
    },
    { capture: true, signal },
  );
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (dragId === null) {
        canvas.style.cursor = overHunter(event) ? "grab" : "";
        return;
      }
      if (event.pointerId !== dragId) return;
      aim(event);
      if (!raycaster.ray.intersectPlane(plane, hit)) return;
      standIn.position.x = hit.x + grab.x;
      standIn.position.z = hit.z + grab.z;
      stage.requestRender();
    },
    { signal },
  );
  const release = (event: PointerEvent) => {
    if (event.pointerId !== dragId) return;
    dragId = null;
    stage.dragging = false;
    canvas.style.cursor = overHunter(event) ? "grab" : "";
    stage.requestRender();
  };
  canvas.addEventListener("pointerup", release, { signal });
  canvas.addEventListener("pointercancel", release, { signal });
  return place;
}
