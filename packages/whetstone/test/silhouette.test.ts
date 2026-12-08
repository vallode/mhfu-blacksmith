import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { PROJECTION_SIGNATURE } from "../src/patches/hitboxes.js";
import { jalTo } from "../src/patches/mips.js";
import {
  DRAW_WORDS,
  LAYER_WORDS,
  SILHOUETTES,
  prepareSilhouette,
  silhouetteObjects,
  type Silhouette,
} from "../src/patches/silhouette.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
/** `struct rf_save_data`'s silhouette (`blob/rf.h`). */
const SAVED = SAVE + 0x666e0 + 0x855;
/** photo.c's, when it's in the blob. */
const PHOTO_ON = 0x08801000;
const HUD_UPDATE = 0x0883f270;
const HUD = 0x09a04ba0;
const RENDERER = 0x09998d30;
const SCENE = 0x09a10000;
const BUCKETS = 0x09a11000;
const VTABLE = 0x08930000;
const HUNTER_DRAW = 0x08870000;
const HUNTER = 0x090b3440;
const MONSTER = 0x090bdc90;
const OTHER = 0x090c8000;
const LIST = 0x09100000;
const CALL = 0x0888fdb0;
/** The town HUD's layer-11 draw and the call of it (the welcome window's). */
const TOWN = 0x0884cc00;
const TOWN_CALL = 0x0888fe00;
const EXTERNS = {
  rf_silhouette_list: 0x089cc000,
  rf_silhouette_camera: 0x089cbbe4,
  rf_silhouette_draw: 0x0884bb58,
  rf_silhouette_mode: 3, // blue (+ 1)
  rf_silhouette_hand: 1, // right (+ 1)
  rf_silhouette_town: TOWN,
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

/** A quest's scene: the monster nearer than the hunter, another thing in the hunter's bucket. */
function quest(commands: readonly number[] = COMMANDS, setting: Silhouette = "blue", hand = 1) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...silhouetteObjects()], BLOB, {
    ...EXTERNS,
    rf_silhouette_mode: SILHOUETTES.indexOf(setting) + 1,
    rf_silhouette_hand: hand,
    rf_photo_on: PHOTO_ON,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [{ hook: HOOK.questFrame, target: HUD_UPDATE }],
    undefined,
    undefined,
    [],
    [
      { call: CALL, target: EXTERNS.rf_silhouette_draw },
      { call: TOWN_CALL, target: TOWN },
    ],
  );
  cpu.load(HOOKS, hooks.code);
  let photo = 0;
  cpu.native.set(PHOTO_ON, () => photo);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(EXTERNS.rf_silhouette_draw, () => 0);
  cpu.native.set(TOWN, () => 0);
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
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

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
    /** A frame: the update, then the scene's draw. Returns the objects in it. */
    frame: (update = true, town = false) => {
      cpu.fill(BUCKETS, 32 * 4, 0);
      cpu.setU32(BUCKETS + 4 * 4, OTHER);
      cpu.setU32(OTHER + 8, HUNTER);
      cpu.setU32(HUNTER + 8, 0);
      cpu.setU32(BUCKETS + 31 * 4, MONSTER);
      cpu.setU32(MONSTER + 8, 0);
      if (update) cpu.call(town ? hooks.calls[1]! : hooks.stubs[0]!, [HUD]);
      cpu.call(hooks.calls[0]!, [SCENE]);
      return objects();
    },
    /** Draws the hunter's place in `drawn`, then the last object: what each makes the GE run. */
    run: (drawn: number[]) => {
      let at = LIST;
      const commandsOf = (node: number) => {
        cpu.setU32(EXTERNS.rf_silhouette_list, at);
        cpu.call(cpu.u32(cpu.u32(node) + 0xc), [node]);
        const end = cpu.u32(EXTERNS.rf_silhouette_list);
        const out = [];
        for (; at < end; at += 4) out.push(cpu.u32(at));
        return out;
      };
      return { hunter: commandsOf(drawn[1]!), silhouette: commandsOf(drawn.at(-1)!) };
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
    assert.deepEqual(q.run(drawn).hunter, COMMANDS, "drawn as ever");
  }
});

/** The GE's state after some commands, by the command's number. */
const state = (commands: number[]) => new Map(commands.map((c) => [c >>> 24, c & 0xffffff]));

test("the silhouette marks where the hunter shows, then blends one colour where they're hidden", () => {
  const q = quest();
  const { silhouette } = q.run(q.frame());
  const shows = silhouette.indexOf(TRIANGLES);
  const hidden = silhouette.lastIndexOf(TRIANGLES);
  assert.equal(silhouette.filter((c) => c === TRIANGLES).length, 2);

  const first = state(silhouette.slice(0, shows));
  assert.equal(first.get(0xe8), 0xffffff, "no colour written");
  assert.equal(first.get(0xe7), 1, "nor depth");
  assert.equal(first.get(0xde), 5, "the game's depth test");
  assert.equal(first.get(0x24), 1);
  assert.equal(first.get(0xdc)! & 0xff, 1, "marks every pixel of theirs");
  assert.equal(first.get(0xdd), 0x020000);
  assert.ok(!first.has(0x3f), "at their own depth");

  const second = state(silhouette.slice(0, hidden));
  assert.equal(second.get(0xe8), 0);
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
  // The hunter's matrix is copied each time.
  for (const at of [shows, hidden])
    assert.ok(silhouette.slice(0, at).lastIndexOf(0x3b3f8000) > at - 6);

  // Brought nearer by 60, so the ground at their feet doesn't count; then put back.
  const depths = silhouette.filter((c) => c >>> 24 === 0x3f).map(float);
  assert.equal(depths.length, 2);
  assert.ok(Math.abs(depths[0]! - (TERM * DEPTH) / (DEPTH - 60)) < 0.01);
  assert.equal(depths[1], TERM);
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
    [0xe8, 0],
  ])
    assert.equal(after.get(command!), value, command!.toString(16));
});

test("no silhouette of commands that jump, of too many, or of a hunter at the camera", () => {
  for (const command of [0x08000000, 0x0b000000, 0x0c000000]) {
    const q = quest([...COMMANDS, command]);
    assert.deepEqual(q.run(q.frame()), { hunter: [...COMMANDS, command], silhouette: [] });
  }
  const long = (words: number) => [...COMMANDS, ...Array<number>(words - COMMANDS.length).fill(0)];
  const most = quest(long(0x2000));
  assert.ok(most.run(most.frame()).silhouette.length > 0x4000 - 100);
  const over = quest(long(0x2001));
  assert.deepEqual(over.run(over.frame()), { hunter: long(0x2001), silhouette: [] });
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

/** A hunter's world matrix: the number, then its 12 words (x, y, z axes and the position). */
const WORLD = [
  0x3a000000,
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((v) => 0x3b000000 | (bits(v) >>> 8)),
];
const FRONT_FACE = 0x9b000000;
const FLIPPED = (FRONT_FACE | 1) >>> 0;

test("left-handed: the hunter's x axes are turned round, with the front face the other way", () => {
  const mirrored = (q: ReturnType<typeof quest>) => q.run(q.frame()).hunter;
  const mirror = mirrored(quest([...COMMANDS, ...WORLD, ...WORLD], "off", 2));
  assert.equal(mirror[0], FLIPPED, "the other winding first");
  assert.equal(mirror.at(-1), FRONT_FACE >>> 0, "the game's again after");
  const body = mirror.slice(1, -1);
  assert.equal(body.length, COMMANDS.length + WORLD.length * 2);
  // Each matrix's first three words change sign (the highest bit of the 24), the rest are as they were.
  for (let m = 0; m < 2; m++)
    WORLD.forEach((w, k) => {
      const got = body[COMMANDS.length + m * WORLD.length + k]!;
      assert.equal(got, k >= 1 && k <= 3 ? (w ^ 0x800000) >>> 0 : w >>> 0, `word ${k}`);
    });
  // The commands before them are as they were, but COMMANDS' own one-word matrix is turned round too.
  assert.deepEqual(
    body.slice(0, COMMANDS.length),
    COMMANDS.map((c) => (c === 0x3b3f8000 ? (c ^ 0x800000) >>> 0 : c)),
  );
  // Right-handed and no silhouette: the scene is the game's. With one, the commands are as they were.
  assert.deepEqual(quest(COMMANDS, "off", 1).frame(), [OTHER, HUNTER, MONSTER]);
  assert.deepEqual(mirrored(quest([...COMMANDS, ...WORLD], "blue", 1)), [...COMMANDS, ...WORLD]);
});

test("left-handed in town: the hunter is mirrored, with no silhouette", () => {
  const q = quest([...COMMANDS, ...WORLD], "blue", 2);
  const drawn = q.frame(true, true);
  assert.equal(drawn.length, 4);
  const { hunter, silhouette } = q.run(drawn);
  assert.equal(hunter[0], FLIPPED);
  assert.equal(hunter.at(-1), FRONT_FACE >>> 0);
  assert.deepEqual(silhouette, [], "the silhouette is for quests");
  // Right-handed, the town's scene is the game's, though the silhouette is on.
  assert.deepEqual(quest(COMMANDS, "blue", 1).frame(true, true), [OTHER, HUNTER, MONSTER]);
});

test("left-handed with the silhouette: its copies are mirrored too", () => {
  const q = quest([...COMMANDS, ...WORLD], "blue", 2);
  const { silhouette } = q.run(q.frame());
  assert.equal(silhouette[0], FLIPPED);
  assert.ok(silhouette.includes(FRONT_FACE >>> 0), "put back at the end");
  // -1 (as COMMANDS' matrix and WORLD's first word) in each of the two copies.
  assert.equal(silhouette.filter((c) => c === 0x3bbf8000).length, 4);
});

test("left-handed skips mirroring during a roll until the motion ends", () => {
  const q = quest([...COMMANDS, ...WORLD], "blue", 2);
  const unmirrored = [...COMMANDS, ...WORLD];
  const draw = () => q.run(q.frame());

  // Standing: mirrored.
  assert.equal(draw().hunter[0], FLIPPED);

  // Roll starts: i-frames set, action and running bit active -> unmirrored (and silhouette too).
  q.cpu.setU16(HUNTER + 0xbc, 1);
  q.cpu.setU8(HUNTER + 0x298, 1);
  q.cpu.setU8(HUNTER + 0x299, 8);
  q.cpu.setU16(HUNTER + 0x35e, 6);
  let res = draw();
  assert.deepEqual(res.hunter, unmirrored, "unmirrored while i-frames are active");
  assert.notEqual(res.silhouette[0], FLIPPED, "silhouette matches unmirrored hunter");

  // I-frames expire, same roll action still running -> still unmirrored.
  q.cpu.setU16(HUNTER + 0x35e, 0);
  res = draw();
  assert.deepEqual(res.hunter, unmirrored, "unmirrored for the rest of the roll animation");

  // Action changes (roll ended) -> mirrored again.
  q.cpu.setU8(HUNTER + 0x299, 0);
  assert.equal(draw().hunter[0], FLIPPED, "mirrored again once the action changes");

  // Another roll whose motion stops (running bit clears before action changes).
  q.cpu.setU8(HUNTER + 0x299, 9);
  q.cpu.setU16(HUNTER + 0x35e, 6);
  assert.deepEqual(draw().hunter, unmirrored);
  q.cpu.setU16(HUNTER + 0x35e, 0);
  q.cpu.setU16(HUNTER + 0xbc, 0);
  assert.equal(draw().hunter[0], FLIPPED, "mirrored again once the motion stops");
});

// --- Finding it on a disc ---

const VADDR = 0x08804000;
const CODE = 0x100;
const SIZE = 0x2000;
const DRAW = VADDR + 0x400;
const PROJECTION = DRAW + 0x40;
const LAYER = DRAW + 0x200;
const COUNTS = VADDR + 0x1800;
const SITE = VADDR + 0x1000;

function eboot({ buckets = 32, calls = [SITE] } = {}): Buffer {
  const elf = Buffer.alloc(CODE + SIZE);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(SIZE, 0x44);
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + vaddr - VADDR + k * 4));
  put(DRAW, DRAW_WORDS);
  const projection = [...PROJECTION_SIGNATURE];
  projection[0]! |= 0x089d; // lui $v0; lw $a0, -0x4000($v0): the list
  projection[1]! |= 0xc000;
  projection[3]! |= 0x089c; // lui $v0; lw $t9, -0x441C($v0): the renderer
  projection[4]! |= 0xbbe4;
  projection[7] = 0x3c023e00;
  projection[14] = 0x8f240c00;
  put(PROJECTION, projection);
  put(LAYER, [
    0x3c020000 | (COUNTS >>> 16),
    0x24420000 | (COUNTS & 0xffff),
    ...LAYER_WORDS.slice(2).map((w) => w!),
  ]);
  elf[CODE + COUNTS - VADDR + 5] = buckets;
  for (const call of calls) put(call, [jalTo(DRAW)]);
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
  for (const other of [
    eboot({ buckets: 16 }),
    eboot({ calls: [] }),
    eboot({ calls: [SITE, SITE + 8] }),
  ])
    assert.equal(prepareSilhouette(other, "gold"), "this EBOOT's scene drawing doesn't match");
  assert.equal(typeof prepareSilhouette(Buffer.alloc(0x100), "gold"), "string");
});
