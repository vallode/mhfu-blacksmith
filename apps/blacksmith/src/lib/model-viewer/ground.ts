/**
 * A patch of ground under the model, lit at the rim and shaded in the
 * middle, so a motion that rises or sinks reads as one; the camera stays
 * put meanwhile. Loaded with three.js (see `load.ts`).
 */
import * as THREE from "three";

/** The ground shadow's width, against the model's widest side. */
const GROUND_SCALE = 1.4;

/**
 * The ground under `box` (what the camera frames), at height `floor`; null
 * if `floor` isn't a number or the canvas can't be drawn on.
 */
export function makeGround(box: THREE.Box3, floor: number): THREE.Mesh | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const context = canvas.getContext("2d");
  if (!context || !Number.isFinite(floor)) return null;
  const paint = (stops: [number, string][]) => {
    const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (const [at, color] of stops) gradient.addColorStop(at, color);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
  };
  paint([
    [0, "rgba(255, 255, 255, 0.14)"],
    [0.7, "rgba(255, 255, 255, 0.08)"],
    [1, "rgba(255, 255, 255, 0)"],
  ]);
  paint([
    [0, "rgba(0, 0, 0, 0.6)"],
    [0.35, "rgba(0, 0, 0, 0.35)"],
    [0.55, "rgba(0, 0, 0, 0)"],
  ]);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
  );
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  ground.scale.setScalar(Math.max(size.x, size.z) * GROUND_SCALE);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(center.x, floor, center.z);
  return ground;
}
