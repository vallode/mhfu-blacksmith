/**
 * Capsules drawn over a model (hitboxes, attacks), and the bones they ride
 * so they follow it as it moves. Loaded with three.js (see `load.ts`).
 */
import * as THREE from "three";
import { capsuleBone } from "@/lib/capsule-bone";
import type { CapsuleStyle, ModelCapsule } from "./types";

/** Where a capsule rides once the model animates: under `parent`, after `inverse` (its bind-pose world matrix, inverted). */
export interface CapsuleMount {
  parent: THREE.Object3D;
  inverse: THREE.Matrix4;
}

type CapsuleShape = Pick<ModelCapsule, "start" | "end" | "radius">;

/** Rim-lit shell: faint face-on, bright where the surface turns away from the camera. */
const GLOW_VERTEX = `
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormal = normalize(normalMatrix * normal);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const GLOW_FRAGMENT = `
uniform vec3 color;
uniform float opacity;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
  float alpha = opacity * (0.12 + 1.8 * pow(rim, 2.5));
  gl_FragColor = vec4(color * (0.7 + 0.6 * rim), clamp(alpha, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

/**
 * A capsule (a sphere of `radius` swept from `start` to `end`) over the
 * model, drawn after it, in one of the `CapsuleStyle`s:
 * - `fill`: flat and translucent, not hidden by the model, so capsules inside
 *   the body still show.
 * - `wire`: a latitude/longitude cage with a faint fill.
 * - `glow`: a rim-lit shell, added to what's behind it.
 * - `xray`: solid where it stands in front of the model, a ghost where the
 *   body hides it.
 * None writes depth, so overlaps stay visible. `opacity` scales each style.
 */
export function capsuleShape(
  { start, end, radius }: CapsuleShape,
  color: string,
  opacity: number,
  style: CapsuleStyle = "glow",
): THREE.Object3D {
  const from = new THREE.Vector3(...start);
  const to = new THREE.Vector3(...end);
  const length = from.distanceTo(to);
  const tint = new THREE.Color(color);
  const group = new THREE.Group();
  const basic = (alpha: number, depthTest: boolean) =>
    new THREE.MeshBasicMaterial({
      color: tint,
      transparent: true,
      opacity: Math.min(1, alpha),
      depthTest,
      depthWrite: false,
    });
  const add = (object: THREE.Object3D, order: number) => {
    object.renderOrder = order;
    object.userData.overlay = true;
    group.add(object);
  };
  switch (style) {
    case "fill":
      add(
        new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, 8, 24), basic(opacity, false)),
        1,
      );
      break;
    case "wire": {
      const geometry = new THREE.CapsuleGeometry(radius, length, 3, 12);
      add(new THREE.Mesh(geometry, basic(opacity * 0.25, false)), 1);
      // Each quad of the capsule is flat, so only the grid's lines are edges.
      add(
        new THREE.LineSegments(
          new THREE.EdgesGeometry(geometry, 1),
          new THREE.LineBasicMaterial({
            color: tint,
            transparent: true,
            opacity: Math.min(1, opacity * 2),
            depthTest: false,
            depthWrite: false,
          }),
        ),
        2,
      );
      break;
    }
    case "glow":
      add(
        new THREE.Mesh(
          new THREE.CapsuleGeometry(radius, length, 8, 24),
          new THREE.ShaderMaterial({
            uniforms: { color: { value: tint }, opacity: { value: opacity } },
            vertexShader: GLOW_VERTEX,
            fragmentShader: GLOW_FRAGMENT,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthTest: false,
            depthWrite: false,
          }),
        ),
        1,
      );
      break;
    case "xray": {
      const geometry = new THREE.CapsuleGeometry(radius, length, 8, 24);
      add(new THREE.Mesh(geometry, basic(opacity * 0.3, false)), 1);
      add(new THREE.Mesh(geometry, basic(opacity * 1.6, true)), 2);
      break;
    }
  }
  group.position.copy(from).lerp(to, 0.5);
  if (length > 0)
    group.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      to.clone().sub(from).normalize(),
    );
  group.userData.overlay = true;
  return group;
}

/** Frees what `capsuleShape` made, and takes it out of the scene. */
export function disposeShape(shape: THREE.Object3D): void {
  shape.removeFromParent();
  shape.traverse((child) => {
    const { geometry, material } = child as THREE.Mesh;
    geometry?.dispose();
    (material as THREE.Material | undefined)?.dispose();
  });
}

/** Puts `shape` (placed in the bind pose) on its bone, at the same place while the bone holds that pose. */
export function mountShape(shape: THREE.Object3D, mounted: CapsuleMount): void {
  shape.updateMatrix();
  shape.matrix.premultiply(mounted.inverse);
  shape.matrixAutoUpdate = false;
  mounted.parent.add(shape);
}

/**
 * Finds the bone a capsule (in the bind pose) rides: the one that carries
 * most of the mesh it covers (see capsuleBone); null for an unskinned
 * model, or one shown as a pair. Read when called, so call it while the
 * model holds its bind pose, with `scene` holding it.
 */
export function skinMounts(
  scene: THREE.Scene,
  model: THREE.Object3D,
  pair: boolean,
): (start: ModelCapsule["start"], end: ModelCapsule["end"], radius: number) => CapsuleMount | null {
  if (pair) return () => null;
  scene.updateMatrixWorld(true);
  const bones: THREE.Object3D[] = [];
  const boneIndex = new Map<THREE.Object3D, number>();
  const skin = {
    positions: [] as number[],
    bones: [] as number[],
    weights: [] as number[],
  };
  const vertex = new THREE.Vector3();
  model.traverse((object) => {
    const mesh = object as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!position || !skinIndex || !skinWeight) return;
    for (let i = 0; i < position.count; i++) {
      mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld);
      skin.positions.push(vertex.x, vertex.y, vertex.z);
      for (let k = 0; k < 4; k++) {
        const bone = mesh.skeleton.bones[skinIndex.getComponent(i, k)];
        let index = bone ? boneIndex.get(bone) : 0;
        if (bone && index === undefined) {
          index = bones.push(bone) - 1;
          boneIndex.set(bone, index);
        }
        skin.bones.push(index ?? 0);
        skin.weights.push(bone ? skinWeight.getComponent(i, k) : 0);
      }
    }
  });
  const inverses = bones.map((bone) => bone.matrixWorld.clone().invert());
  // The capsule effect re-runs on every highlight; the bones don't change.
  const found = new Map<string, CapsuleMount | null>();
  return (start, end, radius) => {
    const key = `${start}|${end}|${radius}`;
    if (!found.has(key)) {
      const index = capsuleBone(skin, start, end, radius);
      found.set(key, index === null ? null : { parent: bones[index]!, inverse: inverses[index]! });
    }
    return found.get(key)!;
  };
}

/**
 * Where attack capsules, which name their joint, ride: each on that bone
 * (`bone_<joint>`), read in the bind pose like the hitboxes, so the world
 * matrices must be current. None for a pair.
 */
export function jointMounts(model: THREE.Object3D, pair: boolean): Map<number, CapsuleMount> {
  const mounts = new Map<number, CapsuleMount>();
  if (!pair)
    model.traverse((object) => {
      const match = /^bone_(\d+)$/.exec(object.name);
      if (match && !mounts.has(Number(match[1])))
        mounts.set(Number(match[1]), {
          parent: object,
          inverse: object.matrixWorld.clone().invert(),
        });
    });
  return mounts;
}

/**
 * Draws `capsules` over the model, each on the bone `mount` finds for it or
 * else in the scene; the returned function frees them. Capsules live in
 * their own shapes, rebuilt when they change; there are few (Rathian has
 * 32), so rebuilding is cheaper than diffing.
 */
export function showCapsules(
  scene: THREE.Scene,
  mount: ReturnType<typeof skinMounts>,
  capsules: ModelCapsule[],
  style: CapsuleStyle,
  resolveColor: (color: string) => string,
): () => void {
  const shapes: THREE.Object3D[] = [];
  for (const capsule of capsules) {
    if (capsule.opacity <= 0) continue;
    const shape = capsuleShape(capsule, resolveColor(capsule.color), capsule.opacity, style);
    const mounted = mount(capsule.start, capsule.end, capsule.radius);
    if (mounted) mountShape(shape, mounted);
    else scene.add(shape);
    shapes.push(shape);
  }
  return () => {
    for (const shape of shapes) disposeShape(shape);
  };
}
