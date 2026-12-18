import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK } from "../src/patches/game-hooks.js";
import {
  ASPECT_WORD,
  DISTANCE_SCALES,
  FOV_SCALES,
  SCALE_WORD,
  SCREEN_RATIOS,
  TILT_RATES,
  START_TILTS,
  aspectFactor,
  cameraObjects,
  GROUND_CODE,
  PUSH_CODE,
  SWEEP_CODE,
  TEST_WORDS,
  findCameraCode,
  findCameraStart,
  findCameraWalls,
  fovScale,
  patchProjection,
  projectionWords,
} from "../src/patches/camera.js";
import { READ_WORD, READ_WORDS } from "../src/patches/target-camera.js";
import { codeSegment, jalsTo } from "../src/patches/mips.js";
import { HUNTER, SAVE, VADDR, bootBlob, elfWith as elf, overlayWith } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { saved } from "./save-data.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

const CODE = 0x100;
/** EU's projection update and the perspective builder it calls. */
const UPDATE = 0x08815348;
const PERSPECTIVE = 0x088145c4;
const UPDATE_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0xc48c000c, 0xc48d0008, 0xc48e0000, 0xc48f0004, 0x0e205171,
  0x00808021, 0xc600000c, 0xe6000010, 0x8fbf000c, 0x8fb00008, 0x03e00008, 0x27bd0010,
];
const RATIOS = Object.keys(SCREEN_RATIOS) as (keyof typeof SCREEN_RATIOS)[];
const FOVS = Object.keys(FOV_SCALES) as (keyof typeof FOV_SCALES)[];
const RENDERER = 0x09998d30;
const FOV = 0.87266463;
const f = Math.fround;
const bits = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE(0);
};
const float = (word: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(word);
  return b.readFloatLE(0);
};

const elfWith = (at: number, words: number[]) =>
  elf([[at, words]], { offset: CODE, size: 0x20000 });

const codeAt = (elf: Buffer, at: number, n: number) =>
  Array.from({ length: n }, (_, k) => elf.readUInt32LE(CODE + at - VADDR + k * 4));

/** A CPU with the projection update's words and a renderer; the perspective builder records its arguments. */
function projection(words: number[]) {
  const cpu = new Cpu();
  cpu.load(UPDATE, words);
  const got: number[][] = [];
  cpu.native.set(PERSPECTIVE, (c) => (got.push([c.f[12]!, c.f[13]!, c.f[14]!, c.f[15]!]), 0));
  [30, 65000, 480 / 272, FOV, 0].forEach((v, k) => cpu.setU32(RENDERER + k * 4, bits(v)));
  const update = () => {
    cpu.call(UPDATE, [RENDERER]);
    return { args: got.at(-1)!, builtWith: float(cpu.u32(RENDERER + 0x10)) };
  };
  return { cpu, update };
}

test("the patched projection update scales the angle and the aspect by its last words", () => {
  const before = projection(UPDATE_WORDS).update();
  assert.deepEqual(before.args, [f(FOV), f(480 / 272), 30, 65000]);

  for (const ratio of RATIOS) {
    for (const fov of FOVS) {
      const elf = elfWith(UPDATE, UPDATE_WORDS);
      assert.equal(patchProjection(elf, fov, ratio), UPDATE);
      const { cpu, update } = projection(codeAt(elf, UPDATE, UPDATE_WORDS.length));
      const after = update();
      assert.equal(after.args[0], f(f(FOV) * f(fovScale(fov, ratio))), `${ratio} ${fov}: angle`);
      assert.equal(after.args[1], f(f(480 / 272) * f(aspectFactor(ratio))), `${ratio}: aspect`);
      assert.deepEqual(after.args.slice(2), before.args.slice(2));
      // It records the angle as the game has it, so it still rebuilds only on a change.
      assert.equal(after.builtWith, f(FOV));
      // The blob changes the words, not the code.
      cpu.setU32(UPDATE + SCALE_WORD * 4, bits(1.5));
      cpu.setU32(UPDATE + ASPECT_WORD * 4, bits(0.5));
      assert.deepEqual(update().args.slice(0, 2), [f(f(FOV) * 1.5), f(f(480 / 272) * 0.5)]);
    }
  }
});

test("the target camera's read fits between the new code and the factors", () => {
  const elf = elfWith(UPDATE, UPDATE_WORDS);
  patchProjection(elf, "wide", "4:3");
  const words = codeAt(elf, UPDATE, UPDATE_WORDS.length);
  // Its words go where the function never gets: past the jump's delay slot.
  assert.equal(projectionWords(UPDATE, words[7]!).length, READ_WORD);
  assert.ok(READ_WORD + READ_WORDS.length <= ASPECT_WORD);
  words.splice(READ_WORD, READ_WORDS.length, ...READ_WORDS);
  const { args } = projection(words).update();
  assert.deepEqual(args.slice(0, 2), [
    f(f(FOV) * f(fovScale("wide", "4:3"))),
    f(f(480 / 272) * f(aspectFactor("4:3"))),
  ]);
});

test("the game's own ratio leaves the aspect as it was, bit for bit", () => {
  const elf = elfWith(UPDATE, UPDATE_WORDS);
  patchProjection(elf, "normal", "16:9");
  const { update } = projection(codeAt(elf, UPDATE, UPDATE_WORDS.length));
  assert.deepEqual(update().args, [f(FOV), f(480 / 272), 30, 65000]);
});

test("a narrower screen sees as far across and more up and down, a wider one more across", () => {
  const across = (high: number, aspect: number) => Math.tan(high / 2) * aspect;
  for (const fov of FOVS) {
    const own = FOV * FOV_SCALES[fov];
    for (const ratio of RATIOS) {
      const high = FOV * fovScale(fov, ratio);
      if (SCREEN_RATIOS[ratio] <= SCREEN_RATIOS["16:9"]) {
        const want = across(own, SCREEN_RATIOS["16:9"]);
        assert.ok(Math.abs(across(high, SCREEN_RATIOS[ratio]) - want) < 1e-6, `${ratio} ${fov}`);
        assert.ok(high >= own - 1e-9);
      } else {
        assert.equal(high, own, `${ratio} ${fov}: the same height`);
      }
    }
  }
});

test("the projection update is found by its code, not its address", () => {
  // JP's is elsewhere and calls a perspective builder elsewhere.
  const jp = [...UPDATE_WORDS];
  jp[7] = 0x0e2054e1;
  const elf = elfWith(0x08816108, jp);
  assert.equal(patchProjection(elf, "wider", "16:10"), 0x08816108);
  assert.equal(codeAt(elf, 0x08816108, 11)[9], 0x0a2054e1, "j to JP's perspective builder");
  const unmatched = patchProjection(elfWith(UPDATE, [0, 0, 0]), "wider", "16:9");
  assert.match(String(unmatched), /doesn't match/);
});

// --- The blob ---

const PAD_READ = 0x08868f50;
/** `struct rf_save_data`'s camera_fov and camera_distance (`blob/rf.h`): the menu's choice + 1. */
const SAVED_FOV = saved("camera_fov");
const SAVED_DISTANCE = saved("camera_distance");
/** camera_aspect, past the presets and the photo and target settings. */
const SAVED_ASPECT = saved("camera_aspect");
/** camera_tilt, camera_pitched and camera_pitch (sine × 32000, s16). */
const SAVED_TILT = saved("camera_tilt");
const SAVED_PITCHED = saved("camera_pitched");
const SAVED_PITCH = saved("camera_pitch");
/** camera_start: the starting tilt step chosen in game + 1. */
const SAVED_START = saved("camera_start");
/** camera_through: through walls chosen in game, off 0 or on 1, + 1. */
const SAVED_THROUGH = saved("camera_through");
/** The renderer's tilt step (0 the highest, preset 4, to 4); the pad hook's SceCtrlData. */
const LEVEL = RENDERER + 0x14;
const CTRL = 0x09fff000;
/** The pad object's global, the pad object (its +0x17 locks the buttons), and the system timer. */
const PAD_GLOBAL = 0x08a62c64;
const PAD = 0x09a00000;
const TIME = 0x08880000;
/** µs a frame, at 30 frames a second. */
const FRAME_US = 33333;
const UP = 0x10;
const DOWN = 0x40;
const SCALE = UPDATE + SCALE_WORD * 4;
const ASPECT = UPDATE + ASPECT_WORD * 4;
const BLOCK = 0x0958b9d0;
const PRESETS = [
  [0, 300, 160, 184, 80],
  [0, 270, 490, 170, 80],
  [-501.3, 140, 490, 170, 80],
  [0, 60, 450, 210, 60],
  [0, 400, 220, 195, 80],
];

/** EU's camera setup: `addiu v1, zero, 3` (the step it starts on), and the words after it. */
const START = 0x08812afc;
const START_WORDS = [0x24030003, 0xa2030014, 0xa2000a80, 0xae000a7c];
/** EU's sweep and push against the stage in game_sub, its ground under the eye, and their first words. */
const SWEEP = 0x09c3aaa8;
const PUSH = 0x09c36aa8;
const GROUND = 0x0888e5b8;
const SWEEP_GAME = SWEEP_CODE.slice(0, TEST_WORDS);
const SWEEP_OURS = [0x03e00008, 0x00001021, 0xafbe0038];
const PUSH_GAME = PUSH_CODE.slice(0, TEST_WORDS);
const PUSH_OURS = [0x03e00008, 0xaca00000, 0xafb10008];
const GROUND_GAME = GROUND_CODE.slice(0, TEST_WORDS);
/** lui at, 0xce6e; jr ra; mtc1 at, f0: the ground far below. */
const GROUND_OURS = [0x3c01ce6e, 0x03e00008, 0x44810000];
const ADD_SETTING = 0x08870000;
const CACHE = 0x08870100;

/** The blob linked, with a renderer whose camera uses a stage's block; the disc's choices given. */
function game(
  fov: number,
  distance: number,
  blockFov = FOV,
  tilt = 0,
  level = 0x14 + 1,
  ratio = 0,
  start: { at?: number; tilt?: number; word?: number } = {},
  walls: { sweep?: number; push?: number; ground?: number; through?: boolean } = {},
) {
  const externs = {
    rf_add_setting: ADD_SETTING,
    rf_camera_start: start.at ?? START,
    rf_camera_start_tilt: (start.tilt ?? 3) + 1,
    rf_camera_sweep: walls.sweep ?? SWEEP,
    rf_camera_push: walls.push ?? PUSH,
    rf_camera_ground: walls.ground ?? GROUND,
    rf_camera_through: walls.through ? 2 : 1,
    sceKernelDcacheWritebackAll: CACHE,
    sceKernelIcacheInvalidateAll: CACHE,
    rf_camera: 0x089cbbe4,
    rf_fov_scale: SCALE,
    rf_aspect_factor: ASPECT,
    rf_camera_aspect: ratio + 1,
    rf_camera_fov: fov + 1,
    rf_camera_distance: distance + 1,
    rf_camera_tilt: tilt + 1,
    rf_camera_level: level,
    rf_pad: PAD_GLOBAL,
    sceKernelGetSystemTimeLow: TIME,
  };
  const g = bootBlob({
    objects: cameraObjects(),
    externs,
    hooks: { originals: [{ hook: HOOK.pad, target: PAD_READ }] },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const settings = new Map<string, number>();
  const flushes = { count: 0 };
  cpu.native.set(ADD_SETTING, (c) => {
    const at = c.reg[4]! >>> 0;
    settings.set(cpu.string(cpu.u32(at)), at);
    return 0;
  });
  cpu.native.set(CACHE, () => (flushes.count++, 0));
  cpu.setU32(START, start.word ?? START_WORDS[0]!);
  const loadGameSub = () => {
    SWEEP_GAME.forEach((w, k) => cpu.setU32(SWEEP + k * 4, w));
    PUSH_GAME.forEach((w, k) => cpu.setU32(PUSH + k * 4, w));
    GROUND_GAME.forEach((w, k) => cpu.setU32(GROUND + k * 4, w));
  };
  loadGameSub();
  cpu.native.set(PAD_READ, () => 0);
  const clock = { now: 0x10000000, step: FRAME_US };
  cpu.native.set(TIME, () => (clock.now = (clock.now + clock.step) >>> 0));
  cpu.setU32(PAD_GLOBAL, PAD);
  cpu.setU32(externs.rf_camera, RENDERER);
  cpu.setU32(RENDERER + 0xc, bits(FOV));
  cpu.setU32(RENDERER + 0x10, bits(FOV));
  cpu.setU32(RENDERER + 0x1bc, BLOCK);
  cpu.setU32(LEVEL, 2);
  cpu.setU32(SCALE, bits([1, 1.15, 1.25, 1.4][fov]!));
  const writeBlock = () => {
    cpu.fill(BLOCK, 0xc0, 0);
    cpu.setU32(BLOCK, bits(blockFov));
    PRESETS.forEach((p, k) => {
      const at = BLOCK + 0x20 + k * 0x20;
      [p[0]!, p[1]!, p[2]!, 0, p[3]!, 0, p[4]!, 0].forEach((v, i) =>
        cpu.setU32(at + i * 4, bits(v)),
      );
    });
  };
  writeBlock();
  const presets = () =>
    PRESETS.map((_, k) => {
      const at = BLOCK + 0x20 + k * 0x20;
      return [1, 2, 4].map((i) => float(cpu.u32(at + i * 4)));
    });
  const init = () => {
    settings.clear();
    g.init(0, SAVE);
  };
  const frame = (buttons = 0) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.call(hooks.stubs[0]!, [CTRL]);
  };
  /** A setting of the START menu entry's, by name: its choice now, and choosing one. */
  const setting = (name: string) => {
    const at = settings.get(name);
    if (at === undefined) return undefined;
    return {
      get: () => cpu.call(cpu.u32(at + 16)),
      set: (choice: number) => cpu.call(cpu.u32(at + 20), [choice]),
    };
  };
  init();
  const words = (at: number) => Array.from({ length: TEST_WORDS }, (_, k) => cpu.u32(at + k * 4));
  const tests = () => ({ sweep: words(SWEEP), push: words(PUSH), ground: words(GROUND) });
  return { cpu, clock, flushes, frame, init, loadGameSub, presets, setting, tests, writeBlock };
}

/** The presets `scale` times as far back: eye height, distance, look height. */
const expected = (scale: number) =>
  PRESETS.map(([, eye, distance, look]) => [
    look! + (eye! - look!) * scale,
    distance! * scale,
    look!,
  ]);

function near(got: number[][], want: number[][], message?: string) {
  got.forEach((row, k) =>
    row.forEach((v, i) =>
      assert.ok(
        Math.abs(v - want[k]![i]!) < 1e-3,
        `${message} [${k}][${i}]: ${v} vs ${want[k]![i]}`,
      ),
    ),
  );
}

test("the disc's camera distance moves every preset back down its line", () => {
  const scales = Object.values(DISTANCE_SCALES);
  scales.forEach((scale, choice) => {
    const g = game(0, choice);
    g.frame();
    near(g.presets(), expected(scale), `×${scale}`);
    // Again: nothing compounds.
    g.frame();
    g.frame();
    near(g.presets(), expected(scale), `×${scale} after more frames`);
  });
});

test("a choice made in game rescales from the game's values", () => {
  const g = game(0, 2);
  g.frame();
  g.cpu.setU8(SAVED_DISTANCE, 4); // farthest
  g.frame();
  near(g.presets(), expected(1.5));
  g.cpu.setU8(SAVED_DISTANCE, 1); // normal
  g.frame();
  near(g.presets(), expected(1));
});

test("a block the game loads again is scaled again", () => {
  const g = game(0, 2);
  g.frame();
  g.writeBlock();
  g.frame();
  near(g.presets(), expected(1.3));
});

test("a block at another angle is scaled too", () => {
  // 20 stages' blocks are 50° or 51° to a few bits (EU and JP: st012's is 0x3F63DEC4).
  for (const word of [0x3f63dec4, 0x3f5f66b6]) {
    const g = game(0, 2, float(word));
    g.frame();
    near(g.presets(), expected(1.3), word.toString(16));
  }
});

test("what the game writes over a scaled block is scaled from the game's value", () => {
  const g = game(0, 2);
  g.frame();
  // The game sets one preset's distance, and another's look height.
  g.cpu.setU32(BLOCK + 0x40 + 2 * 4, bits(600));
  g.cpu.setU32(BLOCK + 0x60 + 4 * 4, bits(100));
  g.frame();
  const want = expected(1.3);
  want[1]![1] = 600 * 1.3;
  const [, eye] = PRESETS[2]!;
  want[2] = [100 + (eye! - 100) * 1.3, want[2]![1]!, 100];
  near(g.presets(), want);
  g.frame();
  near(g.presets(), want, "settled");
});

test("a blob loaded again doesn't scale a block twice", () => {
  const g = game(0, 2);
  g.frame();
  // A save load: the blob starts over, the block it scaled is still there.
  g.init();
  g.frame();
  near(g.presets(), expected(1.3));
  g.cpu.setU8(SAVED_DISTANCE, 2); // far
  g.init();
  g.frame();
  near(g.presets(), expected(1.15));
});

test("what isn't a camera block is left alone", () => {
  const g = game(0, 3);
  g.cpu.setU32(BLOCK + 8, 1);
  const before = g.cpu.bytes(BLOCK, 0xc0);
  g.frame();
  assert.deepEqual(g.cpu.bytes(BLOCK, 0xc0), before);
  // Nor a renderer or block that isn't one.
  g.cpu.setU32(RENDERER + 0x1bc, 0);
  g.frame();
  g.cpu.setU32(0x089cbbe4, 0);
  g.frame();
});

test("the field of view follows the save's choice, and the projection is rebuilt", () => {
  const g = game(2, 0);
  assert.equal(float(g.cpu.u32(SCALE)), f(1.25), "the disc's");
  assert.equal(g.cpu.u32(RENDERER + 0x10), 0, "rebuilt");
  g.cpu.setU8(SAVED_FOV, 4); // widest
  g.cpu.setU32(RENDERER + 0x10, bits(FOV));
  g.init();
  assert.equal(float(g.cpu.u32(SCALE)), f(1.4));
  assert.equal(g.cpu.u32(RENDERER + 0x10), 0);
});

/** The hunter the renderer follows (`+0xA84`, EU's seen in savestates), and its stage (`+0x29A`). */
const STAGE = HUNTER + 0x29a;
const HOUSE = 0x42;

test("in the Hunter's House the field of view is the game's own, rebuilt on the way in and out", () => {
  const g = game(2, 0); // wider
  const scale = () => float(g.cpu.u32(SCALE));
  const built = () => g.cpu.u32(RENDERER + 0x10);
  const settle = () => g.cpu.setU32(RENDERER + 0x10, bits(FOV));
  g.cpu.setU32(RENDERER + 0xa84, HUNTER);
  g.cpu.setU16(STAGE, 0x8b); // the village
  settle();
  g.frame();
  assert.equal(scale(), f(1.25));
  assert.equal(built(), bits(FOV), "not rebuilt outside");
  // The Gathering Hall and the Felyne Kitchen keep the wider view.
  for (const stage of [0x55, 0x0d]) {
    g.cpu.setU16(STAGE, stage);
    g.frame();
    assert.equal(scale(), f(1.25), stage.toString(16));
  }
  g.cpu.setU16(STAGE, HOUSE);
  g.frame();
  assert.equal(scale(), 1, "the House");
  assert.equal(built(), 0, "rebuilt on the way in");
  settle();
  g.frame();
  assert.equal(built(), bits(FOV), "once");
  // A choice made in the House, or a save loaded there, waits for the way out.
  g.cpu.setU8(SAVED_FOV, 4); // widest
  g.init();
  assert.equal(scale(), 1, "loaded in the House");
  settle();
  g.cpu.setU16(STAGE, 0x8b);
  g.frame();
  assert.equal(scale(), f(1.4), "the save's, outside");
  assert.equal(built(), 0, "rebuilt on the way out");
});

test("the House keeps a narrower screen's own adjustment", () => {
  const g = game(3, 0, FOV, 0, 0x14 + 1, RATIOS.indexOf("4:3"));
  g.cpu.setU32(RENDERER + 0xa84, HUNTER);
  g.cpu.setU16(STAGE, HOUSE);
  g.frame();
  const scale = float(g.cpu.u32(SCALE));
  assert.ok(Math.abs(scale - fovScale("normal", "4:3")) < 1e-5, `${scale}`);
  assert.ok(Math.abs(float(g.cpu.u32(ASPECT)) - aspectFactor("4:3")) < 1e-5);
});

test("no hunter followed is outside the House", () => {
  const g = game(2, 0);
  g.cpu.setU32(RENDERER + 0xa84, 0x42);
  g.frame();
  assert.equal(float(g.cpu.u32(SCALE)), f(1.25));
});

test("the save's ratios keep their places: new ones only go at the end", () => {
  assert.deepEqual(RATIOS.slice(0, 6), ["16:9", "16:10", "3:2", "4:3", "21:9", "32:9"]);
});

test("the screen ratio follows the save's choice, with the field of view", () => {
  const g = game(2, 0, FOV, 0, 0x14 + 1, 1);
  const factors = () => [float(g.cpu.u32(ASPECT)), float(g.cpu.u32(SCALE))];
  const near2 = (ratio: number, fov: number) => {
    const [aspect, scale] = factors();
    assert.ok(Math.abs(aspect! - aspectFactor(RATIOS[ratio]!)) < 1e-5, `${ratio}: ${aspect}`);
    const want = fovScale(FOVS[fov]!, RATIOS[ratio]!);
    assert.ok(Math.abs(scale! - want) < 1e-5, `${ratio} ${fov}: ${scale} vs ${want}`);
  };
  near2(1, 2); // the disc's
  RATIOS.forEach((_, ratio) => {
    FOVS.forEach((_, fov) => {
      g.cpu.setU8(SAVED_ASPECT, ratio + 1);
      g.cpu.setU8(SAVED_FOV, fov + 1);
      g.cpu.setU32(RENDERER + 0x10, bits(FOV));
      g.init();
      near2(ratio, fov);
      assert.equal(g.cpu.u32(RENDERER + 0x10), 0, "rebuilt");
    });
  });
});

// --- Smooth tilt ---

/** Every preset as preset 1's camera, `scale` times as far from what it looks at, at `sine`. */
const tilted = (sine: number, scale = 1) => {
  const [, eye, distance, look] = PRESETS[1]!;
  const r = Math.hypot(distance!, eye! - look!) * scale;
  return PRESETS.map(() => [look! + r * sine, r * Math.sqrt(1 - sine * sine), look!]);
};
const sineOf = ([eye, distance, look]: number[]) =>
  (eye! - look!) / Math.hypot(distance!, eye! - look!);
const savedPitch = (cpu: Cpu) => ((cpu.u16(SAVED_PITCH) << 16) >> 16) / 32000;
const smooth = Object.keys(TILT_RATES).indexOf("smooth");
/** Smooth's step a frame, in radians. */
const RATE = (((TILT_RATES.smooth * Math.PI) / 180) * FRAME_US) / 1e6;

test("smooth tilt makes every step the usual camera, at the angle of the step the game is on", () => {
  const g = game(0, 0, FOV, smooth);
  g.cpu.setU32(LEVEL, 3); // preset 2, a little below what it looks at
  g.frame();
  near(g.presets(), tilted(sineOf([140, 490, 170])));
  assert.equal(g.cpu.u32(LEVEL), 2, "the game's step goes back to the middle");
});

test("a step the game takes tilts the camera while its button is held", () => {
  const g = game(0, 0, FOV, smooth);
  g.frame();
  const start = sineOf([270, 490, 170]);
  near(g.presets(), tilted(start), "the usual camera to start");
  // D-pad down: the game steps a level higher.
  g.cpu.setU32(LEVEL, 1);
  g.frame(DOWN);
  assert.equal(g.cpu.u32(LEVEL), 2);
  let sine = start;
  for (let k = 0; k < 10; k++) {
    sine += RATE * Math.sqrt(1 - sine * sine);
    if (k) g.frame(DOWN);
    near(g.presets(), tilted(sine), `frame ${k}`);
  }
  assert.ok(sine > start + 0.15, "it looks further down");
  // Let go: it stays, and the save keeps it.
  g.frame();
  g.frame();
  near(g.presets(), tilted(sine), "held");
  assert.equal(g.cpu.u8(SAVED_PITCHED), 1);
  assert.ok(Math.abs(savedPitch(g.cpu) - sine) < 1e-4);
  // Up, without a step of the game's (a menu has the D-pad): nothing.
  g.frame(UP);
  near(g.presets(), tilted(sine), "no step, no tilt");
  // Up, with one.
  g.cpu.setU32(LEVEL, 3);
  g.frame(UP);
  g.frame(UP);
  assert.ok(sineOf(g.presets()[1]!) < sine, "looks up");
});

test("smooth tilt stops at its limits and above the ground", () => {
  const g = game(0, 3, FOV, smooth); // farthest: the floor comes first going up
  g.frame();
  g.cpu.setU32(LEVEL, 1);
  for (let k = 0; k < 200; k++) g.frame(DOWN);
  near(g.presets(), tilted(0.82, 1.5), "55° down");
  g.cpu.setU32(LEVEL, 3);
  for (let k = 0; k < 200; k++) g.frame(UP);
  const lowest = g.presets()[0]!;
  assert.ok(Math.abs(lowest[0]! - 40) < 1e-3, `40 above the ground: ${lowest[0]}`);
  near(g.presets(), tilted((40 - 170) / (Math.hypot(490, 100) * 1.5), 1.5), "the floor");
});

test("smooth tilt keeps the distance, and the save's angle", () => {
  const g = game(0, 2, FOV, smooth);
  g.cpu.setU8(SAVED_PITCHED, 1);
  g.cpu.setU16(SAVED_PITCH, Math.round(0.3 * 32000));
  g.init();
  g.frame();
  near(g.presets(), tilted(Math.round(0.3 * 32000) / 32000, 1.3));
  // Steps again, from the menu: the game's presets, scaled.
  g.cpu.setU8(SAVED_TILT, 1);
  g.frame();
  near(g.presets(), expected(1.3));
  g.cpu.setU8(SAVED_TILT, 3);
  g.frame();
  near(g.presets(), tilted(Math.round(0.3 * 32000) / 32000, 1.3), "smooth again");
});

test("a blob loaded again finds the game's presets under a tilted block", () => {
  for (const distance of [0, 2]) {
    const g = game(0, distance, FOV, smooth);
    g.cpu.setU32(LEVEL, 1);
    g.frame(DOWN);
    g.frame(DOWN);
    const before = g.presets();
    // A save load: the blob starts over, the block it wrote is still there.
    g.init();
    g.frame();
    near(g.presets(), before, `as it was (distance ${distance})`);
    g.cpu.setU8(SAVED_TILT, 1); // steps
    g.frame();
    // Preset 1 as it was; the others are the EBOOT's, which these are.
    near(
      g.presets(),
      expected([1, 1.15, 1.3, 1.5][distance]!),
      `the game's (distance ${distance})`,
    );
  }
});

test("the game's steps leave the tilt step alone", () => {
  const g = game(0, 2);
  g.cpu.setU32(LEVEL, 0);
  g.frame(DOWN);
  assert.equal(g.cpu.u32(LEVEL), 0);
  near(g.presets(), expected(1.3));
});

test("only a step of one just after a press tilts, and a tap tilts a frame", () => {
  const g = game(0, 0, FOV, smooth);
  g.frame(UP); // held already
  g.frame(UP);
  const start = sineOf(g.presets()[1]!);
  // The game moves the level while the button was held all along (an area loading): nothing.
  g.cpu.setU32(LEVEL, 0);
  g.frame(UP);
  g.frame(UP);
  near(g.presets(), tilted(start), "not a press");
  assert.equal(g.cpu.u32(LEVEL), 2);
  // Two levels at once, just after a press: nothing.
  g.frame();
  g.cpu.setU32(LEVEL, 0);
  g.frame(DOWN);
  g.frame(DOWN);
  near(g.presets(), tilted(start), "not a step of one");
  // A tap: pressed one frame, the game's step seen the next, with the button up.
  g.frame();
  g.frame(DOWN);
  g.cpu.setU32(LEVEL, 1);
  g.frame();
  const once = start + RATE * Math.sqrt(1 - start * start);
  near(g.presets(), tilted(once), "a frame's tilt");
  g.frame();
  near(g.presets(), tilted(once), "and no more");
});

test("tilting stops when the game locks the buttons", () => {
  const g = game(0, 0, FOV, smooth);
  g.frame();
  g.cpu.setU32(LEVEL, 1);
  g.frame(DOWN);
  g.frame(DOWN);
  const before = sineOf(g.presets()[1]!);
  g.cpu.setU8(PAD + 0x17, 1);
  g.frame(DOWN);
  g.frame(DOWN);
  near(g.presets(), tilted(before), "locked");
  // A step while locked doesn't start one either.
  g.frame();
  g.cpu.setU32(LEVEL, 3);
  g.frame(UP);
  near(g.presets(), tilted(before), "locked step");
});

test("smooth tilt turns as fast at 60 frames a second", () => {
  const at = (step: number) => {
    const g = game(0, 0, FOV, smooth);
    g.clock.step = step;
    g.frame();
    g.cpu.setU32(LEVEL, 1);
    for (let k = 0; k < (FRAME_US * 10) / step; k++) g.frame(DOWN);
    return sineOf(g.presets()[1]!);
  };
  assert.ok(Math.abs(at(FRAME_US) - at(FRAME_US / 2)) < 2e-3);
});

test("the save's copy brings back every preset of a tilted block, and only that block's", () => {
  const word0 = (cpu: Cpu) => float(cpu.u32(BLOCK + 0x20 + 2 * 0x20));
  const g = game(0, 2, FOV, smooth);
  g.frame();
  g.init();
  g.frame();
  g.cpu.setU8(SAVED_TILT, 1); // steps
  g.frame();
  assert.equal(word0(g.cpu), f(-501.3), "preset 2's first word, the stage's");
  // A copy of another block: preset 1 as kept, the EBOOT's others.
  const h = game(0, 2, FOV, smooth);
  h.frame();
  h.cpu.setU32(saved("camera_block"), BLOCK + 0x1000);
  h.init();
  h.frame();
  h.cpu.setU8(SAVED_TILT, 1);
  h.frame();
  assert.equal(word0(h.cpu), 0);
  near(h.presets(), expected(1.3));
});

test("tilt stays off where the renderer's level isn't known", () => {
  const g = game(0, 0, FOV, smooth, 1);
  g.cpu.setU32(LEVEL, 0);
  g.frame(DOWN);
  assert.equal(g.cpu.u32(LEVEL), 0);
  near(g.presets(), expected(1));
});

// --- Starting tilt ---

test("the camera setup is found by its code, whatever step FUComplete gave it", () => {
  const find = (eboot: Buffer) => findCameraStart(eboot, codeSegment(eboot)!);
  assert.equal(find(elfWith(START, START_WORDS)), START);
  const fuc = [0x24030001, ...START_WORDS.slice(1)];
  assert.equal(find(elfWith(0x088138bc, fuc)), 0x088138bc);
  assert.equal(find(elfWith(START, [0x24030003, 0xa2030015])), null);
});

test("the game's own starting step leaves the setup's word as the disc has it", () => {
  // A FUComplete disc: its CONFIG.BIN gave the word step 1 at boot.
  const g = game(0, 0, FOV, 0, 0x14 + 1, 0, { word: 0x24030001 });
  g.frame();
  assert.equal(g.cpu.u32(START), 0x24030001);
  assert.equal(g.flushes.count, 0);
  assert.equal(g.setting("Starting tilt")!.get(), 3, "the disc's choice");
});

test("a disc's starting step goes into the setup's word, with the caches flushed", () => {
  START_TILTS.forEach((name, step) => {
    if (name === "level") return;
    const g = game(0, 0, FOV, 0, 0x14 + 1, 0, { tilt: step });
    assert.equal(g.cpu.u32(START), (0x24030000 | step) >>> 0, name);
    assert.equal(g.flushes.count, 2, `${name}: the data cache, then the instructions`);
    // Loaded again: already written, nothing to flush.
    g.init();
    assert.equal(g.flushes.count, 2);
  });
});

test("a step chosen in game wins over the disc's, the game's own step included", () => {
  const g = game(0, 0, FOV, 0, 0x14 + 1, 0, { tilt: 0 });
  g.cpu.setU32(START, 0x24030001);
  g.cpu.setU8(SAVED_START, 3 + 1);
  g.init();
  assert.equal(g.cpu.u32(START), 0x24030003, "LEVEL chosen: written, over FUComplete's");
  assert.equal(g.setting("Starting tilt")!.get(), 3);
});

test("a word that isn't the setup's is left alone", () => {
  const g = game(0, 0, FOV, 0, 0x14 + 1, 0, { tilt: 0, word: 0x24040003 });
  assert.equal(g.cpu.u32(START), 0x24040003);
  assert.equal(g.flushes.count, 0);
});

test("choosing a step in game keeps it and moves the camera there with the game's steps", () => {
  const g = game(0, 0);
  g.frame();
  const start = g.setting("Starting tilt")!;
  start.set(0);
  assert.equal(g.cpu.u8(SAVED_START), 1);
  assert.equal(g.cpu.u32(START), 0x24030000);
  assert.equal(g.cpu.u32(LEVEL), 0, "the overhead step now");
  assert.equal(start.get(), 0);
  // Out of range: nothing.
  start.set(5);
  assert.equal(g.cpu.u8(SAVED_START), 1);
  assert.equal(g.cpu.u32(LEVEL), 0);
});

test("with smooth tilt, choosing a step turns the camera to that step's angle and keeps it", () => {
  const g = game(0, 0, FOV, smooth);
  g.frame();
  near(g.presets(), tilted(sineOf([270, 490, 170])), "the usual camera");
  g.setting("Starting tilt")!.set(1); // preset 0, close and looking down
  assert.equal(g.cpu.u32(LEVEL), 2, "smooth tilt keeps the level on the middle");
  g.frame();
  const high = sineOf([300, 160, 184]);
  near(g.presets(), tilted(high), "the high step's angle");
  assert.equal(g.cpu.u8(SAVED_PITCHED), 1);
  assert.ok(Math.abs(savedPitch(g.cpu) - high) < 1e-4);
});

test("with smooth tilt, a step chosen before any block is seen only keeps the choice", () => {
  const g = game(0, 0, FOV, smooth);
  g.setting("Starting tilt")!.set(0);
  assert.equal(g.cpu.u8(SAVED_START), 1);
  assert.equal(g.cpu.u8(SAVED_PITCHED), 0);
  assert.equal(g.cpu.u32(START), 0x24030000);
});

test("choosing a step with no renderer only keeps the choice", () => {
  const g = game(0, 0);
  g.cpu.setU32(0x089cbbe4, 0);
  g.setting("Starting tilt")!.set(1);
  assert.equal(g.cpu.u8(SAVED_START), 2);
  assert.equal(g.cpu.u32(START), 0x24030001);
  assert.equal(g.cpu.u32(LEVEL), 2);
});

test("no starting tilt where the setup or the renderer's level isn't known", () => {
  const unfound = game(0, 0, FOV, 0, 0x14 + 1, 0, { at: 1, tilt: 0 });
  assert.equal(unfound.setting("Starting tilt"), undefined);
  assert.equal(unfound.cpu.u32(START), 0x24030003);
  assert.ok(unfound.setting("Camera tilt"), "tilt itself stays");
  const noLevel = game(0, 0, FOV, 0, 1, 0, { tilt: 0 });
  assert.equal(noLevel.setting("Starting tilt"), undefined);
  assert.equal(noLevel.cpu.u32(START), 0x24030003);
});

// --- Through walls ---

const GAME_TESTS = { sweep: SWEEP_GAME, push: PUSH_GAME, ground: GROUND_GAME };
const OUR_TESTS = { sweep: SWEEP_OURS, push: PUSH_OURS, ground: GROUND_OURS };
const walls = (through: boolean, more: { sweep?: number; push?: number; ground?: number } = {}) =>
  game(0, 0, FOV, 0, 0x14 + 1, 0, {}, { through, ...more });

test("the camera's tests against the stage are found by their code", () => {
  const find = (words: number[]) =>
    findCameraWalls(overlayWith(0x09c19000, [[0x09c19100, words]], { size: 0x4000 }).ovl);
  // Its call masked: JP's sweep calls another address.
  const jp = SWEEP_CODE.map((w, k) => (k === 18 ? 0x0e70d690 : w));
  assert.deepEqual(find([...jp, ...PUSH_CODE]), {
    sweep: 0x09c19100,
    push: 0x09c19100 + jp.length * 4,
  });
  assert.deepEqual(find(SWEEP_CODE), { sweep: 0x09c19100, push: null });
  // Twice is no answer.
  assert.deepEqual(find([...PUSH_CODE, ...PUSH_CODE]), { sweep: null, push: null });
  // A word the blob writes over, off (the signature masks it): no answer either.
  const off = SWEEP_CODE.map((w, k) => (k === 1 ? 0xafbf0040 : w));
  assert.deepEqual(find(off), { sweep: null, push: null });
});

test("the camera's ground under the eye is found by its code, with the starting tilt", () => {
  const find = (words: number[]) => {
    const eboot = elf(
      [
        [GROUND, words],
        [START, START_WORDS],
      ],
      { offset: CODE, size: 0x100000 },
    );
    return findCameraCode(eboot, codeSegment(eboot)!);
  };
  assert.deepEqual(find(GROUND_CODE), { start: START, ground: GROUND });
  // JP's global and query elsewhere: masked.
  const jp = GROUND_CODE.map((w, k) => (k === 4 ? 0x3c0209d3 : k === 7 ? 0x0e70d000 : w));
  assert.equal(find(jp).ground, GROUND);
  // A word of its code off, or one the blob writes over.
  assert.equal(find(GROUND_CODE.map((w, k) => (k === 9 ? 0xc6010208 : w))).ground, null);
  assert.equal(find(GROUND_CODE.map((w, k) => (k === 1 ? 0xafbf0010 : w))).ground, null);
});

test("off, the game's tests are left as they are, and the setting shows OFF", () => {
  const g = walls(false);
  g.frame();
  assert.deepEqual(g.tests(), GAME_TESTS);
  assert.equal(g.flushes.count, 0);
  assert.equal(g.setting("Through walls")!.get(), 0);
});

test("a disc made with through walls writes every test at load, with the caches flushed", () => {
  const g = walls(true);
  assert.deepEqual(g.tests(), OUR_TESTS);
  assert.equal(g.flushes.count, 2, "the data cache, then the instructions");
  assert.equal(g.setting("Through walls")!.get(), 1);
  // Every frame looks, and finds nothing more to write.
  g.frame();
  g.frame();
  assert.equal(g.flushes.count, 2);
  // Loaded again over written tests: nothing to do.
  g.init();
  assert.deepEqual(g.tests(), OUR_TESTS);
  assert.equal(g.flushes.count, 2);
});

test("the tests are written again once game_sub is loaded again", () => {
  const g = walls(true);
  g.loadGameSub();
  g.frame();
  assert.deepEqual(g.tests(), OUR_TESTS);
  assert.equal(g.flushes.count, 4);
});

test("choosing in game writes the tests, or puts the game's back, and keeps the choice", () => {
  const g = walls(false);
  const through = g.setting("Through walls")!;
  through.set(1);
  assert.equal(g.cpu.u8(SAVED_THROUGH), 2);
  assert.deepEqual(g.tests(), OUR_TESTS);
  assert.equal(through.get(), 1);
  through.set(0);
  assert.equal(g.cpu.u8(SAVED_THROUGH), 1);
  assert.deepEqual(g.tests(), GAME_TESTS);
  assert.equal(through.get(), 0);
  assert.equal(g.flushes.count, 4);
  // Out of range: nothing.
  through.set(2);
  assert.equal(g.cpu.u8(SAVED_THROUGH), 1);
  assert.deepEqual(g.tests(), GAME_TESTS);
});

test("the save's choice wins over the disc's, off included", () => {
  const g = walls(true);
  g.cpu.setU8(SAVED_THROUGH, 0 + 1);
  g.frame();
  assert.deepEqual(g.tests(), GAME_TESTS, "turned off: the game's words back");
  assert.equal(g.setting("Through walls")!.get(), 0);
  const on = walls(false);
  on.cpu.setU8(SAVED_THROUGH, 1 + 1);
  on.init();
  assert.deepEqual(on.tests(), OUR_TESTS);
});

test("words that aren't the tests' are left alone", () => {
  const g = walls(false);
  g.cpu.setU32(SWEEP + 4, 0xafbf0040);
  g.cpu.setU32(PUSH, 0x27bdff68);
  g.setting("Through walls")!.set(1);
  assert.equal(g.cpu.u32(SWEEP), SWEEP_GAME[0]);
  assert.equal(g.cpu.u32(SWEEP + 4), 0xafbf0040);
  assert.deepEqual(g.tests().push, [0x27bdff68, PUSH_GAME[1], PUSH_GAME[2]]);
  assert.deepEqual(g.tests().ground, GROUND_OURS, "the others are written");
  // The ground's third word off: left as well.
  const k = walls(false);
  k.cpu.setU32(GROUND + 8, 0);
  k.setting("Through walls")!.set(1);
  assert.deepEqual(k.tests().ground, [GROUND_GAME[0], GROUND_GAME[1], 0]);
  assert.deepEqual(k.tests().sweep, SWEEP_OURS);
  // Something else at our words, turned off: also left.
  const h = walls(true);
  h.cpu.setU32(SWEEP + 4, 0);
  h.setting("Through walls")!.set(0);
  assert.deepEqual(h.tests().sweep, [SWEEP_OURS[0], 0, SWEEP_OURS[2]]);
  assert.deepEqual(h.tests().push, PUSH_GAME, "the push still goes back");
});

test("no through walls where any test isn't found", () => {
  for (const missing of [{ sweep: 1 }, { push: 1 }, { ground: 1 }]) {
    const g = walls(true, missing);
    g.frame();
    assert.equal(g.setting("Through walls"), undefined);
    assert.deepEqual(g.tests(), GAME_TESTS);
    assert.equal(g.flushes.count, 0);
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  test(
    `${region}: the camera's tests are found, and only the camera calls them`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const sub = game.gameSub.ovl;
      const { sweep, push } = findCameraWalls(sub);
      const { ground } = findCameraCode(game.eboot, codeSegment(game.eboot)!);
      assert.ok(sweep !== null && push !== null && ground !== null, `${sweep} ${push} ${ground}`);
      const calls = (buf: Buffer, segment: Parameters<typeof jalsTo>[1]) =>
        [sweep, push, ground].map((target) => jalsTo(buf, segment, target).length);
      assert.deepEqual(
        calls(game.eboot, codeSegment(game.eboot)!),
        [11, 2, 3],
        "the EBOOT's camera",
      );
      for (const ovl of [sub, game.gameTask.ovl, game.lobbyTask.ovl]) {
        const buf = ovl.reader.buf;
        assert.deepEqual(
          calls(buf, { offset: 0, vaddr: ovl.loadBase, size: buf.length & ~3 }),
          [0, 0, 0],
          ovl.name,
        );
      }
    },
  );
}
