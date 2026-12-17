/**
 * A weapon in the hunter's hands, or laid out alone as the game's equipment
 * view shows it. Loaded with three.js (see `load.ts`).
 */
import * as THREE from "three";
import { SHEATHED_TARGET, WEAPON_MOUNTS, type WeaponMount } from "@/lib/hunter";
import type { Vec3 } from "@/lib/hunter-hit";
import { gripWeight } from "./frames";

/** Angle of each blade of a pair from the centre line. */
const PAIR_OFFSET = (32 * Math.PI) / 180;

/**
 * A lance or gunlance shown alone, as the game's equipment view lays it out
 * (by eye from a capture of a lance, Long Tusk): the weapon tilted 27 degrees
 * tip up, square to the viewer's first view (`fit`'s (1, 0.35, 1)), and its
 * shield (`part_1`) clear of the grip, under the shaft's front half, turned
 * end to end with its points back toward the butt. `tilt` turns the whole weapon (Y-X-Z Euler);
 * the shield's `position` and `rotation` are in the weapon's frame, its length
 * along +Z.
 */
const SHIELD_APART: { position: Vec3; rotation: Vec3; tilt: Vec3 } = {
  position: [0, -86, 77],
  rotation: [0, Math.PI, 0],
  tilt: [(-27 * Math.PI) / 180, (135 * Math.PI) / 180, 0],
};

/**
 * Shows `model` (one blade of dual blades) as a pair, as the game does. Weapon
 * models hold the grip at the origin with the blade along +Z, flat in the XZ
 * plane: each copy turns PAIR_OFFSET about Y. The model is the left-hand
 * blade; the second, the right-hand one, turns half round its length first,
 * as the hunter holds it (WEAPON_MOUNTS). Returns the second.
 */
export function pairCopy(model: THREE.Object3D): THREE.Object3D {
  const second = model.clone();
  model.rotation.y = PAIR_OFFSET;
  second.rotation.set(0, -PAIR_OFFSET, Math.PI);
  return second;
}

/** Lays out a lance or gunlance with its shield apart (`SHIELD_APART`). */
export function layShieldApart(model: THREE.Object3D): void {
  const shield = model.getObjectByName("part_1");
  if (shield) {
    shield.position.set(...SHIELD_APART.position);
    shield.rotation.set(...SHIELD_APART.rotation);
  }
  model.rotation.set(...SHIELD_APART.tilt, "YXZ");
}

/**
 * Puts `weapon` (of type `type`) in the hands of `body`, the hunter, and
 * returns `place`, which moves it to the back or into the hands, and
 * `hold`, which each frame hands a two-handed weapon between the fists
 * (`WeaponMount.hold`). Starts sheathed.
 */
export function holdWeapon(
  body: THREE.Object3D,
  weapon: THREE.Object3D,
  type: string,
): { place: (sheathed: boolean) => void; hold: () => void } {
  // A two-piece weapon's nodes are part_0, part_1; a whole one is one mesh.
  const named = weapon.children.filter((child) => child.name.startsWith("part_"));
  const parts = named.length > 0 ? named : [weapon.children[0]!];
  const mounts = WEAPON_MOUNTS[type];
  type Held = {
    part: THREE.Object3D;
    bone: THREE.Object3D;
    holder: THREE.Object3D;
    mount: WeaponMount & { hold: NonNullable<WeaponMount["hold"]> };
  };
  let held: Held[] = [];
  // A posed weapon's bones in the sheathed pose (a bowgun or bow folded),
  // as a morph target on the drawn mesh (mhfu-extract's weapon-pose.ts).
  const poses: { influences: number[]; sheathed: number }[] = [];
  weapon.traverse((node) => {
    const mesh = node as THREE.Mesh;
    const sheathed = mesh.morphTargetDictionary?.[SHEATHED_TARGET];
    if (sheathed !== undefined && mesh.morphTargetInfluences)
      poses.push({ influences: mesh.morphTargetInfluences, sheathed });
  });
  const place = (sheathed: boolean) => {
    const plan = mounts && (sheathed ? mounts.sheathed : mounts.drawn);
    for (const pose of poses) pose.influences[pose.sheathed] = sheathed ? 1 : 0;
    held = [];
    parts.forEach((part, i) => {
      const mount = plan?.[Math.min(i, plan.length - 1)];
      const bone = mount && body.getObjectByName(`bone_${mount.joint}`);
      if (!mount || !bone) return;
      bone.add(part);
      part.position.set(...mount.position);
      part.rotation.set(...mount.rotation);
      const holder = mount.hold && body.getObjectByName(`bone_${mount.hold.joint}`);
      if (mount.hold && holder)
        held.push({ part, bone, holder, mount: { ...mount, hold: mount.hold } });
    });
  };
  const fist = new THREE.Vector3();
  const toHolder = new THREE.Matrix4();
  const inHolder = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);
  const euler = new THREE.Euler();
  const own = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  const taken = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  const scale = new THREE.Vector3();
  const hold = () => {
    if (held.length === 0) return;
    for (const { part, bone, holder, mount } of held) {
      // Only the two hands' chains are read; render updates the rest.
      bone.updateWorldMatrix(true, false);
      holder.updateWorldMatrix(true, false);
      const { hold } = mount;
      // Where the first fist is along the holder's grip line.
      toHolder.copy(holder.matrixWorld).invert();
      fist
        .set(...hold.fist)
        .applyMatrix4(bone.matrixWorld)
        .applyMatrix4(toHolder);
      const weight = gripWeight(fist, hold.grip);
      own.position.set(...mount.position);
      own.quaternion.setFromEuler(euler.set(...mount.rotation));
      // The holder's place, in the first fist's frame (the part's parent).
      inHolder.compose(
        taken.position.set(...hold.position),
        taken.quaternion.setFromEuler(euler.set(...hold.rotation)),
        one,
      );
      inHolder
        .premultiply(holder.matrixWorld)
        .premultiply(toHolder.copy(bone.matrixWorld).invert())
        .decompose(taken.position, taken.quaternion, scale);
      part.position.lerpVectors(own.position, taken.position, weight);
      part.quaternion.slerpQuaternions(own.quaternion, taken.quaternion, weight);
    }
  };
  place(true);
  return { place, hold };
}
