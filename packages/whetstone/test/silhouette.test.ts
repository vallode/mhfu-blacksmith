import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK } from "../src/patches/game-hooks.js";
import { PROJECTION_SIGNATURE } from "../src/patches/hitboxes.js";
import { jalTo } from "../src/patches/mips.js";
import {
  DRAW_WORDS,
  LAYER_WORDS,
  SILHOUETTES,
  SKELETON_LOOP_WORDS,
  SKELETON_WORDS,
  findSkeletonCall,
  prepareSilhouette,
  silhouette,
  silhouetteObjects,
  type Silhouette,
} from "../src/patches/silhouette.js";
import { BLOB, HUD, HUNTER, SAVE, VADDR, bootBlob, elfWith } from "./game.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import type { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";
import { saved } from "./save-data.js";

/** `struct rf_save_data`'s silhouette (`blob/rf.h`). */
const SAVED = saved("silhouette");
/** photo.c's, when it's in the blob. */
const PHOTO_ON = 0x08801000;
const HUD_UPDATE = 0x0883f270;
const RENDERER = 0x09998d30;
const SCENE = 0x09a10000;
const BUCKETS = 0x09a11000;
const VTABLE = 0x08930000;
const HUNTER_DRAW = 0x08870000;
const MONSTER = 0x090bdc90;
const OTHER = 0x090c8000;
const LIST = 0x09100000;
const CALL = 0x0888fdb0;
/** The town HUD's layer-11 draw and the call of it (the welcome window's). */
const TOWN = 0x0884cc00;
const TOWN_CALL = 0x0888fe00;
/** A hunter's skeleton update, the call of it, and another hunter (an online one). */
const SKELETON = 0x088d2894;
const SKELETON_CALL = 0x088db370;
const OTHER_HUNTER = 0x090c0000;
const EXTERNS = {
  rf_silhouette_list: 0x089cc000,
  rf_silhouette_camera: 0x089cbbe4,
  rf_silhouette_draw: 0x0884bb58,
  rf_silhouette_mode: 3, // blue (+ 1)
  rf_silhouette_hand: 1, // right (+ 1)
  rf_silhouette_town: TOWN,
  rf_silhouette_skeleton: SKELETON,
};
const DEPTH = 660;
const TERM = -60;

const bits = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE();
};
/** A GE command's float, its low byte dropped. */
const float = (command: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE((command << 8) >>> 0);
  return b.readFloatLE();
};

/** What a hunter's draw makes: a material, a matrix, the depth test, a texture and triangles. */
const COMMANDS = [
  0x17000001, 0x55808080, 0x3a000000, 0x3b3f8000, 0xc9000100, 0xde000005, 0x21000001, 0x04030030,
];
const TRIANGLES = 0x04030030;
/** Their draw with a silhouette to come: it marks where they show, and what's drawn after unmarks. */
const MARKED = (commands: readonly number[]) => [
  ...[0xdc80ff01, 0xdd020000, 0x24000001],
  ...commands,
  0xdd010000,
];
/** The stencil off again. */
const UNMARKED = [0x24000000];

// --- A hunter's bones (blob/silhouette.c's struct bone) ---

const BONE = 0x250;
const BONES = 3;
/** Where a unit's bones go: after its 0x1000 bytes. */
const bonesOf = (unit: number) => unit + 0x1000;
/** The hunter's world matrix (hunter + 0x10): turned a quarter round, then moved. */
const WORLD_MATRIX = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 100, 5, -40, 1];
/** Each bone's inverse bind pose and the model matrix the game's update gives it. */
const bind = (b: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b, -2 * b, 0, 1];
const posed = (b: number) => [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 3 + b, 7 * b, -2, 1];

const readFloats = (cpu: Cpu, at: number, n = 16) =>
  Array.from({ length: n }, (_, k) => cpu.bytes(at + k * 4, 4).readFloatLE());
const writeFloats = (cpu: Cpu, at: number, values: readonly number[]) =>
  values.forEach((v, k) => cpu.setU32(at + k * 4, bits(v)));
const times = (a: readonly number[], b: readonly number[]) =>
  Array.from({ length: 16 }, (_, k) => {
    const r = k & ~3;
    const c = k & 3;
    return a[r]! * b[c]! + a[r + 1]! * b[4 + c]! + a[r + 2]! * b[8 + c]! + a[r + 3]! * b[12 + c]!;
  });

/**
 * A skeleton of three bones: a root, its child, and the child's sibling (the
 * model at unit + 0x80, its one root at + 0x110, the count at + 0x120).
 */
function setUpSkeleton(cpu: Cpu, unit: number) {
  const at = bonesOf(unit);
  cpu.setU32(unit + 0x80 + 0x110, at);
  cpu.setU16(unit + 0x80 + 0x120, 1);
  writeFloats(cpu, unit + 0x10, WORLD_MATRIX);
  for (let b = 0; b < BONES; b++) writeFloats(cpu, at + b * BONE + 0x10, bind(b));
  cpu.setU32(at + 0x14c, at + BONE); // the root's child
  cpu.setU32(at + BONE + 0x148, at + 2 * BONE); // its sibling
}

/** What the game's skeleton update leaves: each bone's model, world and skinning matrices. */
function poseBones(cpu: Cpu, unit: number) {
  for (let b = 0; b < BONES; b++) {
    const bone = bonesOf(unit) + b * BONE;
    writeFloats(cpu, bone + 0x90, posed(b));
    writeFloats(cpu, bone + 0xd0, times(posed(b), WORLD_MATRIX));
    writeFloats(cpu, bone + 0x50, times(bind(b), posed(b)));
  }
}

/** Whether each of a unit's bones is as the game posed it (false) or mirrored (true). */
function mirroredBones(cpu: Cpu, unit: number): boolean[] {
  return Array.from({ length: BONES }, (_, b) => {
    const bone = bonesOf(unit) + b * BONE;
    const mirror = posed(b).map((v, k) => (k % 4 === 0 ? -v : v));
    const model = readFloats(cpu, bone + 0x90);
    const state = (m: readonly number[]) =>
      readFloats(cpu, bone + 0x90).every((v, k) => v === m[k]) &&
      readFloats(cpu, bone + 0xd0).every((v, k) => v === times(m, WORLD_MATRIX)[k]) &&
      readFloats(cpu, bone + 0x50).every((v, k) => v === times(bind(b), m)[k]);
    if (state(mirror)) return true;
    assert.ok(state(posed(b)), `bone ${b} is neither the game's nor mirrored: ${model.join(" ")}`);
    return false;
  });
}

/** A quest's scene: the monster nearer than the hunter, another thing in the hunter's bucket. */
function quest(
  commands: readonly number[] = COMMANDS,
  setting: Silhouette = "blue",
  hand = 1,
  externs: Partial<typeof EXTERNS> = {},
) {
  const g = bootBlob({
    objects: silhouetteObjects(),
    externs: {
      ...EXTERNS,
      ...externs,
      rf_silhouette_mode: SILHOUETTES.indexOf(setting) + 1,
      rf_silhouette_hand: hand,
      rf_photo_on: PHOTO_ON,
    },
    hooks: {
      originals: [{ hook: HOOK.questFrame, target: HUD_UPDATE }],
      calls: [
        { call: CALL, target: EXTERNS.rf_silhouette_draw },
        { call: TOWN_CALL, target: TOWN },
        { call: SKELETON_CALL, target: SKELETON },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  let photo = 0;
  cpu.native.set(PHOTO_ON, () => photo);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(EXTERNS.rf_silhouette_draw, () => 0);
  cpu.native.set(TOWN, () => 0);
  const updated: number[] = [];
  cpu.native.set(SKELETON, () => {
    const unit = cpu.reg[4]! >>> 0;
    updated.push(unit);
    poseBones(cpu, unit);
    return 0;
  });
  for (const unit of [HUNTER, OTHER_HUNTER]) setUpSkeleton(cpu, unit);
  cpu.native.set(HUNTER_DRAW, () => {
    assert.equal(cpu.reg[4]! >>> 0, HUNTER);
    const at = cpu.u32(EXTERNS.rf_silhouette_list);
    cpu.load(at, commands);
    cpu.setU32(EXTERNS.rf_silhouette_list, at + commands.length * 4);
    return 0;
  });
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(EXTERNS.rf_silhouette_camera, RENDERER);
  cpu.setU32(RENDERER + 0xc38, bits(TERM));
  cpu.setU32(SCENE + 0x1bc + 5 * 4, BUCKETS);
  cpu.setU32(VTABLE + 0xc, HUNTER_DRAW);
  for (const node of [HUNTER, MONSTER, OTHER]) cpu.setU32(node, VTABLE);
  cpu.setU32(HUNTER + 0xc, bits(DEPTH));
  g.init(0, SAVE);

  /** The scene's objects as the game would draw them. */
  const objects = () => {
    const out: number[] = [];
    for (let k = 0; k < 32; k++)
      for (let n = cpu.u32(BUCKETS + k * 4); n; n = cpu.u32(n + 8)) out.push(n);
    return out;
  };
  return {
    cpu,
    photo: (on: number) => (photo = on),
    updated,
    /** A frame: the update, then the scene's draw. Returns the objects in it. */
    frame: (update = true, town = false) => {
      cpu.fill(BUCKETS, 32 * 4, 0);
      cpu.setU32(BUCKETS + 4 * 4, OTHER);
      cpu.setU32(OTHER + 8, HUNTER);
      cpu.setU32(HUNTER + 8, 0);
      cpu.setU32(BUCKETS + 31 * 4, MONSTER);
      cpu.setU32(MONSTER + 8, 0);
      if (update) cpu.call(town ? hooks.calls[1]! : hooks.stubs[0]!, [HUD]);
      for (const unit of [OTHER_HUNTER, HUNTER]) cpu.call(hooks.calls[2]!, [unit]);
      cpu.call(hooks.calls[0]!, [SCENE]);
      return objects();
    },
    /** Draws the hunter's place in `drawn`, then the last object: what each makes the GE run. */
    run: (drawn: number[], between: readonly number[] = []) => {
      let at = LIST;
      const commandsOf = (node: number) => {
        cpu.setU32(EXTERNS.rf_silhouette_list, at);
        cpu.call(cpu.u32(cpu.u32(node) + 0xc), [node]);
        const end = cpu.u32(EXTERNS.rf_silhouette_list);
        const out = [];
        for (; at < end; at += 4) out.push(cpu.u32(at));
        return out;
      };
      const hunter = commandsOf(drawn[1]!);
      cpu.load(at, between);
      at += between.length * 4;
      return { hunter, silhouette: commandsOf(drawn.at(-1)!) };
    },
  };
}

test("the hunter keeps their place in the scene, and the silhouette is drawn last", () => {
  const q = quest();
  for (let k = 0; k < 2; k++) {
    const drawn = q.frame();
    assert.equal(drawn.length, 4);
    assert.deepEqual([drawn[0], drawn[2]], [OTHER, MONSTER]);
    assert.ok(drawn[1]! >= BLOB && drawn[3]! >= BLOB, "the others are the blob's own");
    assert.deepEqual(q.run(drawn).hunter, MARKED(COMMANDS), "drawn as ever, but for the stencil");
  }
});

/** The GE's state after some commands, by the command's number. */
const state = (commands: number[]) => new Map(commands.map((c) => [c >>> 24, c & 0xffffff]));

test("the hunter's draw marks where they show, then one colour is blended where they're hidden", () => {
  const q = quest();
  const { hunter, silhouette } = q.run(q.frame());
  const first = state(hunter.slice(0, hunter.indexOf(TRIANGLES)));
  assert.equal(first.get(0x24), 1);
  assert.equal(first.get(0xdc)! & 0xff, 1, "marks every pixel of theirs");
  assert.equal(first.get(0xdd), 0x020000);
  assert.equal(state(hunter).get(0xdd), 0x010000, "what's drawn over them unmarks");
  assert.equal(state(hunter).get(0x24), 1);

  const hidden = silhouette.indexOf(TRIANGLES);
  assert.equal(silhouette.filter((c) => c === TRIANGLES).length, 1, "their meshes once more");
  const second = state(silhouette.slice(0, hidden));
  assert.equal(second.get(0xdd), 0x020000);
  assert.equal(second.get(0xe7), 1);
  assert.equal(second.get(0xde), 6, "only behind what's there");
  assert.equal(second.get(0xdc)! & 0xff, 3, "once a pixel, and not where they show");
  // The material gives off blue, and no light or vertex colour comes into it.
  assert.deepEqual(
    [0x17, 0x53, 0x54, 0x55, 0x56].map((c) => second.get(c)),
    [1, 0, 0xff9030, 0, 0],
  );
  assert.equal(second.get(0xc9), 0x102);
  assert.equal(second.get(0xca), 0xff9030, "whatever the texture");
  // Subtle: under a quarter of it, and the two weights make a whole.
  const [source, target] = [second.get(0xe0)! & 0xff, second.get(0xe1)! & 0xff];
  assert.ok(source < 0x40);
  assert.equal(source + target, 0xff);
  // With the hunter's matrix.
  assert.ok(silhouette.slice(0, hidden).lastIndexOf(0x3b3f8000) > hidden - 6);

  // Brought nearer by 60, so the ground at their feet doesn't count; then put back.
  const depths = silhouette.filter((c) => c >>> 24 === 0x3f).map(float);
  assert.equal(depths.length, 2);
  assert.ok(Math.abs(depths[0]! - (TERM * DEPTH) / (DEPTH - 60)) < 0.01);
  assert.equal(depths[1], TERM);
});

test("something see-through drawn after the hunter: where they show is marked again first", () => {
  const solid = [0xe7000000, 0x23000001, 0x04030030];
  for (const [between, again] of [
    [[0xe7000001, 0x04030030, 0xe7000000], true],
    [[0x23000000, 0x04030030, 0x23000001], true],
    [[0x08000000], true],
    [solid, false],
  ] as const) {
    const q = quest();
    const { silhouette } = q.run(q.frame(), between);
    assert.equal(silhouette.filter((c) => c === TRIANGLES).length, again ? 2 : 1);
    const marks = state(silhouette.slice(0, silhouette.indexOf(TRIANGLES)));
    assert.equal(marks.get(0x24), 1);
    if (again) {
      assert.equal(marks.get(0xe8), 0xffffff, "no colour written");
      assert.equal(marks.get(0xe7), 1, "nor depth");
      assert.equal(marks.get(0xde), 5, "the game's depth test");
      assert.equal(marks.get(0xdc)! & 0xff, 1, "marks every pixel of theirs");
      assert.equal(marks.get(0xdd), 0x020000);
      assert.ok(!marks.has(0x3f), "at their own depth");
    }
    const tints = state(silhouette.slice(0, silhouette.lastIndexOf(TRIANGLES)));
    assert.equal(tints.get(0xdc)! & 0xff, 3);
    assert.equal(tints.get(0xde), 6);
    assert.equal(tints.get(0xe8) ?? 0, 0);
    assert.equal(state(silhouette).get(0x24), 0);
  }
});

test("what's drawn next finds the GE as the hunter left it", () => {
  const q = quest();
  const { silhouette } = q.run(q.frame());
  const after = state(silhouette);
  for (const [command, value] of state(COMMANDS)) assert.equal(after.get(command), value);
  // And what the hunter doesn't set, as the game has it.
  for (const [command, value] of [
    [0x1f, 1],
    [0x24, 0],
    [0x54, 0],
    [0xca, 0],
    [0xdf, 0x32],
    [0xe0, 0xffffff],
    [0xe1, 0xffffff],
    [0xe7, 0],
  ])
    assert.equal(after.get(command!), value, command!.toString(16));
});

test("no silhouette of commands that jump, of too many, or of a hunter at the camera", () => {
  for (const command of [0x08000000, 0x0b000000, 0x0c000000]) {
    const q = quest([...COMMANDS, command]);
    assert.deepEqual(q.run(q.frame()), {
      hunter: MARKED([...COMMANDS, command]),
      silhouette: UNMARKED,
    });
  }
  const long = (words: number) => [...COMMANDS, ...Array<number>(words - COMMANDS.length).fill(0)];
  const most = quest(long(0x2000));
  assert.ok(most.run(most.frame()).silhouette.length > 0x2000 - 100);
  const over = quest(long(0x2001));
  assert.deepEqual(over.run(over.frame()), {
    hunter: MARKED(long(0x2001)),
    silhouette: UNMARKED,
  });
  const near = quest();
  near.cpu.setU32(HUNTER + 0xc, bits(100));
  assert.deepEqual(near.run(near.frame()), { hunter: COMMANDS, silhouette: [] });
});

test("off, in photo mode and out of a quest, the scene is the game's", () => {
  const untouched = [OTHER, HUNTER, MONSTER];
  assert.deepEqual(quest(COMMANDS, "off").frame(), untouched);
  const q = quest();
  assert.deepEqual(q.frame(false), untouched, "no quest's frame before it");
  q.photo(1);
  assert.deepEqual(q.frame(), untouched, "in photo mode");
  q.photo(0);
  // Hunter's Pact's window stops the game with photo mode's pause: they still show.
  q.cpu.setU8(SAVE + 0x6af1a, 2);
  assert.equal(q.frame().length, 4);
  q.cpu.setU8(SAVED, 1);
  assert.deepEqual(q.frame(), untouched, "off in the START menu");
  q.cpu.setU8(SAVED, SILHOUETTES.indexOf("red") + 1);
  assert.ok(q.run(q.frame()).silhouette.includes(0x544040ff), "red in the START menu");
});

const FRONT_FACE = 0x9b000000;
const FLIPPED = (FRONT_FACE | 1) >>> 0;
const HAND = saved("left_handed");

test("left-handed: the player's bones are mirrored after the game's update, and drawn the other way round", () => {
  const q = quest(COMMANDS, "off", 2);
  const { hunter } = q.run(q.frame());
  assert.deepEqual(q.updated, [OTHER_HUNTER, HUNTER], "the game's update ran for both");
  assert.deepEqual(
    mirroredBones(q.cpu, HUNTER),
    [true, true, true],
    "the root, its child and its sibling",
  );
  assert.deepEqual(
    mirroredBones(q.cpu, OTHER_HUNTER),
    [false, false, false],
    "another player's are theirs",
  );
  // The draw's commands are the game's (the bones did the mirroring), with the other winding round them.
  assert.deepEqual(hunter, [FLIPPED, ...COMMANDS, FRONT_FACE >>> 0]);
});

test("right-handed, the bones and the draw are the game's, though the silhouette is on", () => {
  const q = quest(COMMANDS, "blue", 1);
  const { hunter } = q.run(q.frame());
  assert.deepEqual(q.updated, [OTHER_HUNTER, HUNTER]);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [false, false, false]);
  assert.deepEqual(hunter, MARKED(COMMANDS));
  assert.deepEqual(
    quest(COMMANDS, "off", 1).frame(),
    [OTHER, HUNTER, MONSTER],
    "nothing else: the game's scene",
  );
});

test("switched in game: the save's hand over the disc's, and off again the next frame", () => {
  const q = quest(COMMANDS, "off", 1);
  q.cpu.setU8(HAND, 2); // left
  assert.equal(q.run(q.frame()).hunter[0], FLIPPED);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [true, true, true]);
  // Right-handed with no silhouette: the scene is the game's again.
  q.cpu.setU8(HAND, 1);
  assert.deepEqual(q.frame(), [OTHER, HUNTER, MONSTER]);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [false, false, false]);
  // A value out of range is the disc's.
  q.cpu.setU8(HAND, 9);
  assert.deepEqual(q.frame(), [OTHER, HUNTER, MONSTER]);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [false, false, false]);
});

test("left-handed: before the HUD gives the player's hunter, no hunter is mirrored", () => {
  const q = quest(COMMANDS, "off", 2);
  q.frame(false);
  assert.deepEqual(q.updated, [OTHER_HUNTER, HUNTER]);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [false, false, false]);
});

test("left-handed: a skeleton's tree is walked so far and no further", () => {
  const q = quest(COMMANDS, "off", 2);
  const root = bonesOf(HUNTER);
  q.cpu.setU32(root + BONE + 0x14c, root + BONE); // the child its own child: a loop
  q.frame();
  assert.ok(
    mirroredBones(q.cpu, OTHER_HUNTER).every((m) => !m),
    "and it returned",
  );
  // No skeletons, or more than it takes: what's past the fourth isn't read.
  q.cpu.setU16(HUNTER + 0x80 + 0x120, 0);
  q.frame();
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [false, false, false]);
  q.cpu.setU32(root + BONE + 0x14c, 0);
  q.cpu.setU16(HUNTER + 0x80 + 0x120, 9);
  for (let k = 1; k < 9; k++) q.cpu.setU32(HUNTER + 0x80 + 0x110 + k * 4, 0);
  q.cpu.setU32(HUNTER + 0x80 + 0x110 + 4 * 4, 0x0dead000);
  q.frame();
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [true, true, true]);
});

test("left-handed: a sibling chain that loops back stops too, and each skeleton is walked whole", () => {
  const q = quest(COMMANDS, "off", 2);
  const root = bonesOf(HUNTER);
  q.cpu.setU32(root + 0x148, root); // the root its own sibling
  q.cpu.setU32(root + BONE + 0x148, root + BONE); // and its child's
  q.frame(); // returns: the budget doesn't wrap round past 0
  // A second skeleton, the other hunter's bones: both are mirrored.
  const g = quest(COMMANDS, "off", 2);
  g.cpu.setU16(HUNTER + 0x80 + 0x120, 2);
  g.cpu.setU32(HUNTER + 0x80 + 0x110 + 4, bonesOf(OTHER_HUNTER));
  g.frame();
  assert.deepEqual(mirroredBones(g.cpu, HUNTER), [true, true, true]);
});

test("left-handed: mirrored bones are drawn the other way round on a frame with no HUD", () => {
  const q = quest(COMMANDS, "blue", 2);
  q.frame();
  // The HUD skips a frame (a scene's first): the bones are still mirrored, so is the front face.
  const drawn = q.frame(false);
  assert.equal(drawn.length, 4);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [true, true, true]);
  const { hunter, silhouette } = q.run(drawn);
  assert.deepEqual(hunter, [FLIPPED, ...COMMANDS, FRONT_FACE >>> 0]);
  assert.deepEqual(silhouette, [], "and no silhouette");
  // Right-handed again: the game's update makes the bones its own, and the draw is the game's.
  q.cpu.setU8(HAND, 1);
  q.frame(false);
  assert.deepEqual(q.frame(false), [OTHER, HUNTER, MONSTER]);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [false, false, false]);
});

test("left-handed with no town call: the hunter is let go a few frames after the quest", () => {
  const q = quest(COMMANDS, "off", 2, { rf_silhouette_town: 1 });
  q.frame();
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [true, true, true]);
  for (let k = 0; k < 3; k++) q.frame(false);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [true, true, true], "a few frames' grace");
  for (let k = 0; k < 2; k++) q.frame(false);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [false, false, false]);
  assert.deepEqual(q.frame(false), [OTHER, HUNTER, MONSTER]);
  // With the town call, the hunter it last gave is kept (a quest's frames come every frame).
  const town = quest(COMMANDS, "off", 2);
  town.frame();
  for (let k = 0; k < 8; k++) town.frame(false);
  assert.deepEqual(mirroredBones(town.cpu, HUNTER), [true, true, true]);
});

test("left-handed in town: the hunter is mirrored, with no silhouette", () => {
  const q = quest(COMMANDS, "blue", 2);
  const drawn = q.frame(true, true);
  assert.equal(drawn.length, 4);
  const { hunter, silhouette } = q.run(drawn);
  assert.deepEqual(mirroredBones(q.cpu, HUNTER), [true, true, true]);
  assert.deepEqual(hunter, [FLIPPED, ...COMMANDS, FRONT_FACE >>> 0]);
  assert.deepEqual(silhouette, [], "the silhouette is for quests");
  // In a quest's photo: mirrored too, with no silhouette.
  const photo = quest(COMMANDS, "blue", 2);
  photo.photo(1);
  const shot = photo.run(photo.frame());
  assert.equal(shot.hunter[0], FLIPPED, "left-handed in a photo");
  assert.deepEqual(shot.silhouette, [], "photo mode's pictures go without the silhouette");
  // Right-handed, the town's scene is the game's, though the silhouette is on.
  const right = quest(COMMANDS, "blue", 1);
  assert.deepEqual(right.frame(true, true), [OTHER, HUNTER, MONSTER]);
  assert.deepEqual(mirroredBones(right.cpu, HUNTER), [false, false, false]);
});

test("left-handed with the silhouette: its copy is drawn the other way round too", () => {
  const q = quest(COMMANDS, "blue", 2);
  const { hunter, silhouette } = q.run(q.frame());
  assert.deepEqual(hunter, [FLIPPED, ...MARKED(COMMANDS), FRONT_FACE >>> 0]);
  assert.equal(silhouette[0], FLIPPED);
  assert.ok(silhouette.includes(FRONT_FACE >>> 0), "put back at the end");
  // The commands are copied as the game made them.
  assert.equal(silhouette.filter((c) => c === 0x3b3f8000).length, 1);
  const right = quest(COMMANDS, "blue", 1);
  assert.ok(!right.run(right.frame()).silhouette.includes(FLIPPED));
});

// --- Finding it on a disc ---

const CODE = 0x100;
const SIZE = 0x2000;
const DRAW = VADDR + 0x400;
const PROJECTION = DRAW + 0x40;
const LAYER = DRAW + 0x200;
const COUNTS = VADDR + 0x1800;
const SITE = VADDR + 0x1000;
const LOOP = VADDR + 0x1100;
const UPDATE = VADDR + 0x1200;
const LOOP_CALL = LOOP + 14 * 4;

function eboot({
  buckets = 32,
  ground = 8,
  calls = [SITE],
  loop = [...SKELETON_LOOP_WORDS] as number[],
  update = [...SKELETON_WORDS] as number[],
  updateCall = UPDATE,
} = {}): Buffer {
  loop[14] = jalTo(updateCall);
  const projection = [...PROJECTION_SIGNATURE];
  projection[0]! |= 0x089d; // lui $v0; lw $a0, -0x4000($v0): the list
  projection[1]! |= 0xc000;
  projection[3]! |= 0x089c; // lui $v0; lw $t9, -0x441C($v0): the renderer
  projection[4]! |= 0xbbe4;
  projection[7] = 0x3c023e00;
  projection[14] = 0x8f240c00;
  const elf = elfWith(
    [
      [DRAW, DRAW_WORDS],
      [PROJECTION, projection],
      [
        LAYER,
        [
          0x3c020000 | (COUNTS >>> 16),
          0x24420000 | (COUNTS & 0xffff),
          ...LAYER_WORDS.slice(2).map((w) => w!),
        ],
      ],
      ...calls.map((call): [number, readonly number[]] => [call, [jalTo(DRAW)]]),
      [LOOP, loop],
      [UPDATE, update],
    ],
    { offset: CODE, size: SIZE },
  );
  elf[CODE + COUNTS - VADDR + 5] = buckets;
  elf[CODE + COUNTS - VADDR + 6] = ground;
  return elf;
}

test("finds the scene's draw, its one call and the globals", () => {
  assert.deepEqual(prepareSilhouette(eboot(), "gold"), {
    externs: {
      rf_silhouette_list: 0x089cc000,
      rf_silhouette_camera: 0x089bbbe4,
      rf_silhouette_draw: DRAW,
      rf_silhouette_mode: 5,
      rf_silhouette_hand: 1,
    },
    calls: [{ call: SITE, target: DRAW }],
  });
  assert.equal(
    (prepareSilhouette(eboot(), "off", true) as { externs: Record<string, number> }).externs
      .rf_silhouette_hand,
    2,
  );
  for (const other of [
    eboot({ buckets: 16 }),
    eboot({ ground: 4 }),
    eboot({ calls: [] }),
    eboot({ calls: [SITE, SITE + 8] }),
  ])
    assert.equal(prepareSilhouette(other, "gold"), "this EBOOT's scene drawing doesn't match");
  assert.equal(typeof prepareSilhouette(Buffer.alloc(0x100), "gold"), "string");
});

test("finds the call of the hunters' skeleton update in their loop", () => {
  assert.deepEqual(findSkeletonCall(eboot()), { call: LOOP_CALL, target: UPDATE });
  const skeletons = "this EBOOT's hunter skeletons don't match";
  const changed = (words: readonly number[], k: number) =>
    words.map((w, i) => (i === k ? w ^ 0x100 : w));
  for (const other of [
    eboot({ loop: changed(SKELETON_LOOP_WORDS, 10) }),
    eboot({ update: changed(SKELETON_WORDS, 9) }),
    eboot({ updateCall: UPDATE + 8 }),
  ])
    assert.equal(findSkeletonCall(other), skeletons);
  assert.equal(findSkeletonCall(Buffer.alloc(0x100)), "the EBOOT isn't an ELF");
});

test("without the skeleton update, the silhouette still goes in, with no Left-handed", () => {
  const noSkeleton = eboot({ update: SKELETON_WORDS.map((w, i) => (i === 9 ? w ^ 0x100 : w)) });
  const prepare = (silhouetteSetting: Silhouette, leftHanded: boolean) =>
    silhouette.prepare({
      game: { eboot: noSkeleton },
      settings: { "hud.silhouette": silhouetteSetting, "hunter.leftHanded": leftHanded },
      sites: "none",
    } as never);
  const part = prepare("blue", true);
  assert.ok(typeof part !== "string", String(part));
  assert.equal(part.externs?.rf_silhouette_skeleton, 1);
  assert.deepEqual(part.calls, [{ call: SITE, target: DRAW }]);
  assert.match(part.report!.notes.join(" "), /Left-handed isn't on this disc/);
  assert.ok(!part.report!.summary!.includes("Left-handed"));
  assert.equal(prepare("off", true), "this EBOOT's hunter skeletons don't match");
  // Found: its call goes in after the scene's draw.
  const found = silhouette.prepare({
    game: { eboot: eboot() },
    settings: { "hud.silhouette": "off", "hunter.leftHanded": true },
    sites: "none",
  } as never);
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.externs?.rf_silhouette_skeleton, UPDATE);
  assert.deepEqual(found.calls?.at(-1), { call: LOOP_CALL, target: UPDATE });
});

/** Where it is on each disc: EU and US share their code's addresses, JP and FUC theirs. */
const SKELETON_CALLS = {
  EU: { call: 0x088db370, target: 0x088d2894 },
  US: { call: 0x088db370, target: 0x088d2894 },
  JP: { call: 0x088ddcb8, target: 0x088d51dc },
  FUC: { call: 0x088ddcb8, target: 0x088d51dc },
} as const;

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the hunters' skeleton update is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    assert.deepEqual(findSkeletonCall(game.eboot!), SKELETON_CALLS[region]);
  });
}
