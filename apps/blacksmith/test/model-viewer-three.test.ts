/**
 * The model viewer's three.js modules that need no WebGL: the motion player
 * (lib/model-viewer/animate.ts), capsule mounts (capsules.ts) and a weapon
 * laid out alone or held (weapon.ts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Bone, Box3, Group, Mesh, Object3D, Scene, Vector3 } from "three";
import { playMotions } from "../src/lib/model-viewer/animate";
import { jointMounts, skinMounts } from "../src/lib/model-viewer/capsules";
import type { Framing } from "../src/lib/model-viewer/framing";
import type { Stage } from "../src/lib/model-viewer/stage";
import type { MotionState } from "../src/lib/model-viewer/types";
import { holdWeapon, layShieldApart, pairCopy } from "../src/lib/model-viewer/weapon";
import { WEAPON_MOUNTS } from "../src/lib/hunter";
import type { MotionClip, MotionTurn } from "../src/lib/motions";

/** A model of two bones, bone_0 with bone_1 under it. */
function model() {
  const root = new Group();
  const hips = new Bone();
  hips.name = "bone_0";
  const tail = new Bone();
  tail.name = "bone_1";
  hips.add(tail);
  root.add(hips);
  return { root, hips };
}

/** A motion of `duration` seconds lowering bone_0 from 0 to `depth`. */
const sink = (slot: number, duration: number, depth: number, more = {}): MotionClip => ({
  slot,
  duration,
  loop: false,
  loopStart: 0,
  tracks: [
    {
      bone: 0,
      path: "translation",
      times: new Float32Array([0, duration]),
      values: new Float32Array([0, 0, 0, 0, depth, 0]),
    },
  ],
  ...more,
});

function fakeStage(more: Partial<Stage> = {}) {
  let renders = 0;
  const stage = {
    animations: new Set(),
    frameHooks: new Set(),
    interacted: false,
    fit: null,
    resetClock: () => {},
    requestRender: () => {
      renders++;
    },
    ...more,
  } as unknown as Stage;
  return { stage, renders: () => renders };
}

/** Bounds: a unit box around bone_0, as posed. */
function fakeFraming(root: Object3D, hips: Object3D) {
  let measured = 0;
  let fitted = 0;
  const framing = {
    framed: [root],
    bounds: (target: Box3) => {
      root.updateMatrixWorld(true);
      return target.setFromCenterAndSize(
        hips.getWorldPosition(new Vector3()),
        new Vector3(1, 1, 1),
      );
    },
    measure: () => {
      measured++;
    },
    fit: () => {
      fitted++;
    },
  } as unknown as Framing;
  return { framing, measured: () => measured, fitted: () => fitted };
}

function play(
  clips: MotionClip[],
  options: { turns?: Map<number, MotionTurn>; stage?: Partial<Stage> } = {},
) {
  const { root, hips } = model();
  const { stage } = fakeStage(options.stage);
  const fake = fakeFraming(root, hips);
  const states: MotionState[] = [];
  const placed: boolean[] = [];
  const played = playMotions(stage, fake.framing, root, clips, options.turns, {
    placeWeapon: (sheathed) => placed.push(sheathed),
    onMotion: (state) => states.push(state),
  });
  played.start();
  return { ...played, stage, hips, states, placed, ...fake };
}

test("the first motion plays, and the floor is the lowest its samples reach", () => {
  const { states, floor, now, stage } = play([sink(5, 1, -16), sink(7, 2, 0)]);
  assert.deepEqual(states.at(-1), {
    count: 2,
    index: 0,
    slot: 5,
    frames: 60,
    longestFrames: 120,
    playing: true,
    slots: [5, 7],
    motions: undefined,
  });
  // Sampled at eighths of the motion: its lowest, at 7/8, less half the box.
  assert.equal(floor, -14 - 0.5);
  assert.deepEqual(now(), { slot: 5, frame: 0 });
  const [animation] = [...stage.animations];
  assert.equal(animation!.active(), true);
});

test("select wraps either way", () => {
  const { player, states } = play([sink(5, 1, -1), sink(7, 1, -1)]);
  player.select(-1);
  assert.equal(states.at(-1)!.slot, 7);
  player.select(2);
  assert.equal(states.at(-1)!.slot, 5);
});

test("setPlaying pauses and resumes the mixer", () => {
  const { player, states, stage } = play([sink(5, 1, -1)]);
  const [animation] = [...stage.animations];
  player.setPlaying(false);
  assert.equal(states.at(-1)!.playing, false);
  assert.equal(animation!.active(), false);
  player.setPlaying(true);
  assert.equal(animation!.active(), true);
});

test("step pauses and moves within the motion", () => {
  const { player, now, states, hips } = play([sink(5, 1, -60)]);
  player.step(30);
  assert.equal(states.at(-1)!.playing, false);
  assert.deepEqual(now(), { slot: 5, frame: 30 });
  assert.ok(Math.abs(hips.position.y - -30) < 1e-4);
  player.step(-100);
  assert.deepEqual(now(), { slot: 5, frame: 0 });
  player.step(100);
  assert.deepEqual(now(), { slot: 5, frame: 60 });
});

test("the hunter's motions name themselves and move the weapon", () => {
  const idle = sink(0, 1, 0, { motion: { kind: "sheathed-idle" }, sheathed: true });
  const attack = sink(1, 1, 0, { motion: { kind: "attack", n: 1 }, sheathed: false });
  const { player, states, placed } = play([idle, attack]);
  assert.deepEqual(states.at(-1)!.motions, [{ kind: "sheathed-idle" }, { kind: "attack", n: 1 }]);
  player.select(1);
  assert.deepEqual(placed, [true, false]);
});

test("selecting a motion frames its path only for a monster", () => {
  const hunter = play([sink(5, 1, -1), sink(7, 1, -1)], { stage: { fit: () => {} } });
  hunter.player.select(1);
  assert.equal(hunter.measured(), 0);
});

test("selecting a motion frames its path only before the visitor moves the camera", () => {
  const moved = play([sink(5, 1, -1), sink(7, 1, -1)], {
    turns: new Map(),
    stage: { fit: () => {}, interacted: true },
  });
  moved.player.select(1);
  assert.equal(moved.measured(), 0);
});

test("selecting a motion frames its path only once the model is framed", () => {
  const unframed = play([sink(5, 1, -1), sink(7, 1, -1)], { turns: new Map() });
  unframed.player.select(1);
  assert.equal(unframed.measured(), 0);
});

test("selecting a monster's motion frames its path, and starts it over", () => {
  const monster = play([sink(5, 1, -1), sink(7, 1, -1)], {
    turns: new Map(),
    stage: { fit: () => {} },
  });
  monster.player.select(1);
  assert.equal(monster.measured(), 1);
  assert.equal(monster.fitted(), 1);
  assert.deepEqual(monster.now(), { slot: 7, frame: 0 });
});

test("jointMounts: each bone_<joint> once, the first of a name", () => {
  const { root, hips } = model();
  const again = new Bone();
  again.name = "bone_0";
  root.add(again);
  hips.position.set(0, 10, 0);
  root.updateMatrixWorld(true);
  const mounts = jointMounts(root, false);
  assert.deepEqual([...mounts.keys()], [0, 1]);
  assert.equal(mounts.get(0)!.parent, hips);
  assert.deepEqual(new Vector3(0, 10, 0).applyMatrix4(mounts.get(0)!.inverse).toArray(), [0, 0, 0]);
});

test("jointMounts and skinMounts: a pair has none", () => {
  const { root } = model();
  assert.equal(jointMounts(root, true).size, 0);
  assert.equal(skinMounts(new Scene(), root, true)([0, 0, 0], [0, 0, 1], 1), null);
});

test("skinMounts: an unskinned model has no bone for a capsule", () => {
  const scene = new Scene();
  const { root } = model();
  scene.add(root);
  assert.equal(skinMounts(scene, root, false)([0, 0, 0], [0, 0, 1], 1), null);
});

test("pairCopy turns the two blades apart, the second half round", () => {
  const blade = new Group();
  const second = pairCopy(blade);
  assert.ok(blade.rotation.y > 0);
  assert.equal(second.rotation.y, -blade.rotation.y);
  assert.equal(second.rotation.z, Math.PI);
});

test("layShieldApart moves the shield, when there is one, and tilts the weapon", () => {
  const lance = new Group();
  const shield = new Group();
  shield.name = "part_1";
  lance.add(shield);
  layShieldApart(lance);
  assert.deepEqual(shield.position.toArray(), [0, -86, 77]);
  assert.equal(lance.rotation.order, "YXZ");

  const alone = new Group();
  layShieldApart(alone);
  assert.equal(alone.rotation.order, "YXZ");
});

/** The hunter's bones a weapon type's mounts name, as `bone_<joint>`. */
function hunterBody() {
  const body = new Group();
  for (let joint = 0; joint < 80; joint++) {
    const bone = new Bone();
    bone.name = `bone_${joint}`;
    body.add(bone);
  }
  return body;
}

test("holdWeapon: a weapon type with no mounts stays where it was", () => {
  const weapon = new Group();
  const mesh = new Mesh();
  weapon.add(mesh);
  holdWeapon(hunterBody(), weapon, "no-such-weapon");
  assert.equal(mesh.parent, weapon);
});

test("holdWeapon: a whole weapon goes on its bone, sheathed or drawn", () => {
  const body = hunterBody();
  const weapon = new Group();
  const mesh = new Mesh();
  weapon.add(mesh);
  const { place } = holdWeapon(body, weapon, "great-sword");
  const sheathedOn = mesh.parent;
  assert.match(sheathedOn?.name ?? "", /^bone_\d+$/);
  place(false);
  assert.match(mesh.parent?.name ?? "", /^bone_\d+$/);
});

test("holdWeapon: a two-piece weapon's parts each go on a bone", () => {
  const weapon = new Group();
  const parts = [0, 1].map((i) => {
    const part = new Group();
    part.name = `part_${i}`;
    weapon.add(part);
    return part;
  });
  holdWeapon(hunterBody(), weapon, "lance");
  for (const part of parts) assert.match(part.parent?.name ?? "", /^bone_\d+$/);
});

test("holdWeapon: a posed weapon folds while sheathed", () => {
  const weapon = new Group();
  const mesh = new Mesh();
  mesh.morphTargetDictionary = { sheathed: 0 };
  mesh.morphTargetInfluences = [0];
  weapon.add(mesh);
  const { place } = holdWeapon(hunterBody(), weapon, "bow");
  assert.deepEqual(mesh.morphTargetInfluences, [1]);
  place(false);
  assert.deepEqual(mesh.morphTargetInfluences, [0]);
});

test("holdWeapon: a mount whose bone the body lacks leaves the part where it was", () => {
  const weapon = new Group();
  const mesh = new Mesh();
  weapon.add(mesh);
  holdWeapon(new Group(), weapon, "great-sword");
  assert.equal(mesh.parent, weapon);
});

test("holdWeapon: hold leaves a weapon in one hand alone, and hands a two-handed one over", () => {
  const body = hunterBody();
  const weapon = new Group();
  const mesh = new Mesh();
  weapon.add(mesh);
  const { place, hold } = holdWeapon(body, weapon, "great-sword");
  // Sheathed, on the back: nothing to hand over.
  const before = mesh.position.toArray();
  hold();
  assert.deepEqual(mesh.position.toArray(), before);

  // Drawn in both hands. With the other fist far off the grip, the weapon
  // stays in its own hand.
  const mount = WEAPON_MOUNTS["great-sword"]!.drawn[0]!;
  const grip = mount.hold!;
  const holder = body.getObjectByName(`bone_${grip.joint}`)!;
  place(false);
  holder.position.set(1000, 0, 0);
  hold();
  assert.deepEqual(mesh.position.toArray(), mount.position);
  // With it on the grip, the holding hand takes it over wholly: the part
  // sits at the holder's mount, seen from its own bone.
  holder.position.set(
    grip.fist[0] - grip.grip[0],
    grip.fist[1] - grip.grip[1],
    grip.fist[2] - grip.grip[2],
  );
  hold();
  const expected = new Vector3(...grip.position).add(holder.position);
  assert.ok(mesh.position.distanceTo(expected) < 1e-4, `${mesh.position.toArray()}`);
});
