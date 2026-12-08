import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { linkBlob } from "../src/blob/link.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import {
  AMBIENT_SET_SIGNATURE,
  DIM_SIGNATURE,
  LOOK_SIGNATURE,
  NO_PAUSE_SIGNATURE,
  PAUSE_SIGNATURE,
  UNPAUSE_AT,
  PAUSE_AT,
  dimWords,
  dimsPause,
  findPauseSites,
  findPhotoSites,
  findTownSites,
  TOWN_SKIPPED,
  TOWN_UPDATE_SIGNATURE,
  patchDim,
  photoObjects,
} from "../src/patches/photo.js";
import type { LoadedOverlay } from "../src/game/load.js";
import { Cpu } from "./mips-cpu.js";

const VADDR = 0x08804000;
const CODE = 0x100;
/** EU's addresses. */
const PAUSED = 0x088567b4;
const DIM = 0x0885658c;
const NO_PAUSE = 0x0884fa5c;
const LOOK = 0x08815384;
const AMBIENT_UPDATE = 0x088c33e8;
const AMBIENT_SET = 0x088c3138;
const AMBIENT = 0x09a4f060;
/** EU's effects update, as it is (the signature masks the offsets photo mode reads from it). */
const AMBIENT_UPDATE_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0x3c030001, 0xafb00000, 0x00831821, 0x8c72a2e0,
  0x1240000f, 0x00808021, 0x8e590000, 0x8f39001c, 0x0320f809, 0x02402021, 0x8e430004, 0x30630001,
  0x0003182b, 0x14600004, 0x8e510014, 0x02402821, 0x0e231c61, 0x02002021, 0x1620fff3, 0x02209021,
];

function elfWith(parts: [number, number[]][]): Buffer {
  const size = 0x100000;
  const elf = Buffer.alloc(CODE + size);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(size, 0x44);
  for (const [at, words] of parts) {
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + at - VADDR + k * 4));
  }
  return elf;
}
const codeAt = (elf: Buffer, at: number, n: number) =>
  Array.from({ length: n }, (_, k) => elf.readUInt32LE(CODE + at - VADDR + k * 4));

/** An EBOOT with the game's pause, dimming, check and look code where EU has them. */
function eboot(dimCall = PAUSED) {
  const dim = [
    0x03e00008,
    0x00000000,
    0x27bdffb0,
    0xafbf000c,
    jalTo(dimCall),
    0xafb00008,
    0x304400ff,
    0x24030001,
    0x54830080,
    0x8fbf000c,
  ];
  const pause = [...PAUSE_SIGNATURE];
  pause[0] = 0x3c020007; // lui v0, 7
  pause[2] = 0x9042af1a; // lbu v0, -0x50e6(v0)
  return elfWith([
    [PAUSED, pause],
    [DIM - 8, dim],
    [NO_PAUSE, NO_PAUSE_SIGNATURE],
    [LOOK, LOOK_SIGNATURE],
    [AMBIENT_UPDATE, AMBIENT_UPDATE_WORDS],
    // `lui v0, 0x09A5; sw a0, -0xFA0(v0)`: the global, 0x09A4F060.
    [AMBIENT_SET, [0x3c0209a5, 0xac44f060, ...AMBIENT_SET_SIGNATURE.slice(2)]],
  ]);
}

test("photo mode finds the game's pause and camera code", () => {
  const sites = findPhotoSites(eboot());
  assert.deepEqual(sites, {
    paused: PAUSED,
    dim: DIM,
    noPause: NO_PAUSE,
    look: LOOK,
    ambient: AMBIENT,
    ambientList: 0xa2e0,
    ambientNext: 0x14,
    ambientSlot: 0x1c,
  });
  assert.equal(PAUSED + PAUSE_AT, 0x088567c8);
  assert.equal(PAUSED + UNPAUSE_AT, 0x0885683c);
  // The dimming has to call isPaused, as EU's does.
  assert.match(String(findPhotoSites(eboot(0x08850000))), /dimming doesn't match/);
  assert.match(String(findPhotoSites(elfWith([]))), /pause code doesn't match/);
});

test("the pause is found where photo mode's own code isn't", () => {
  const elf = eboot();
  elf.writeUInt32LE(0, CODE + LOOK - VADDR);
  assert.deepEqual(findPauseSites(elf), { paused: PAUSED, dim: DIM, noPause: NO_PAUSE });
  assert.equal(typeof findPhotoSites(elf), "string");
});

test("the dimming is patched for photo mode's code and for the Hunter's Pact", () => {
  const off = { loader: true, lean: false, photo: true, photoOn: false, pact: false };
  // The START menu entry can turn photo mode on, so its code is in.
  assert.equal(dimsPause(off), true);
  const lean = { ...off, lean: true };
  assert.equal(dimsPause(lean), false);
  assert.equal(dimsPause({ ...lean, photoOn: true }), true);
  // The pact stops the game without photo mode's code.
  assert.equal(dimsPause({ ...lean, pact: true }), true);
  assert.equal(dimsPause({ ...off, photo: false, pact: true }), true);
  // No code loader, no blob to stop the game.
  assert.equal(dimsPause({ ...off, photoOn: true, pact: true, loader: false }), false);
});

test("the patched dimming draws for the game's pause only, and keeps the frame", () => {
  const elf = eboot();
  const sites = findPhotoSites(elf);
  assert.ok(typeof sites !== "string");
  patchDim(elf, sites);
  assert.deepEqual(
    codeAt(elf, DIM, 8),
    dimWords({
      frame: 0x27bdffb0,
      swRa: 0xafbf000c,
      swS0: 0xafb00008,
      bnel: 0x54830080,
      luiPause: 0x3c020007,
      lbuPause: 0x9042af1a,
    }),
  );
  const SAVE = 0x09999c60;
  const DREW = 0x08860000;
  const S0 = 0x12345678;
  // Epilogue sits at DIM + 0x18 + 4 + 0x80 * 4 = 0x088567a8 (matching bnel 0x54830080).
  const EPILOGUE = DIM + 0x1c + 0x80 * 4;
  for (const [byte, draws] of [
    [0, false],
    [1, true],
    [2, false],
    [4, false],
  ] as const) {
    const cpu = new Cpu();
    cpu.load(DIM, codeAt(elf, DIM, 8));
    cpu.load(DIM + 0x20, [
      jalTo(DREW),
      0,
      0x8fbf000c, // lw ra, 0xc(sp)
      0x8fb00008, // lw s0, 8(sp)
      0x03e00008, // jr ra
      0x27bd0050, // addiu sp, sp, 0x50
    ]);
    cpu.load(EPILOGUE, [
      0x8fb00008, // lw s0, 8(sp)
      0x03e00008, // jr ra
      0x27bd0050, // addiu sp, sp, 0x50
    ]);
    let drew = false;
    cpu.native.set(DREW, (c) => {
      drew = true;
      c.reg[16] = 0x0bad; // the body uses s0
      return 0;
    });
    cpu.setU8(SAVE + 0x6af1a, byte);
    cpu.reg[16] = S0;
    cpu.reg[29] = 0x09ff0000;
    cpu.call(DIM, [SAVE]);
    assert.equal(drew, draws, `byte ${byte}`);
    assert.equal(cpu.reg[29]! >>> 0, 0x09ff0000, "the stack as it was");
    assert.equal(cpu.reg[16]! >>> 0, S0, "s0 as it was");
  }
});

// --- The blob ---

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const HUD_UPDATE = 0x0883f270;
const PAD_READ = 0x08868f50;
const SAVE = 0x09999c60;
const PAUSE = SAVE + 0x6af1a;
/** `struct rf_save_data`'s photo_mode (`blob/rf.h`): the menu's choice + 1. */
const SAVED_PHOTO = SAVE + 0x666e0 + 188;
const HUD = 0x09a04ba0;
const MANAGER = 0x09a44c70;
const RAIN = 0x09a45550;
const OTHER = 0x09a456c0;
const RAIN_VTABLE = 0x089be370;
const OTHER_VTABLE = 0x089be430;
const RAIN_UPDATE = 0x09cbab70;
const RAIN_ANGLES = 0x20001000;
const OTHER_UPDATE = 0x09cbab90;
const RENDERER = 0x09998d30;
const CTRL = 0x09fff000;
const PAD_GLOBAL = 0x08a62c64;
const PAD = 0x09a00000;
const START = 0x8;
const SELECT = 0x1;
const L = 0x100;
const R = 0x200;
const UP = 0x10;
const RIGHT = 0x20;
const CIRCLE = 0x2000;
const FOV = 0.87266463;
const EYE = [100, 300, 590];
const TARGET = [100, 200, 100];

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

const TOWN = 0x09b0ffc0;
/** What the town's update calls that's skipped: its frame, then the rest. */
const TOWN_CALLED = TOWN_SKIPPED.map((_, k) => 0x09a70000 + k * 0x20);

/** The blob linked, in a quest or town: the game's pause, unpause and look are JavaScript. */
function game({ on = true, online = false } = {}) {
  const externs = {
    rf_camera: 0x089cbbe4,
    rf_pad: PAD_GLOBAL,
    rf_pause: 0x088567c8,
    rf_unpause: 0x0885683c,
    rf_no_pause: NO_PAUSE,
    rf_look: LOOK,
    rf_ambient: AMBIENT,
    rf_ambient_list: 0xa2e0,
    rf_ambient_next: 0x14,
    rf_ambient_slot: 0x1c,
    rf_photo_mode: on ? 2 : 1,
  };
  const runtime = RUNTIME_OBJECTS.map((o) => ({
    name: o.name,
    data: Buffer.from(o.base64, "base64"),
  }));
  const targets = Buffer.alloc(TOWN_CALLED.length * 4);
  TOWN_CALLED.forEach((target, k) => targets.writeUInt32LE(target, k * 4));
  const blob = linkBlob([...runtime, ...photoObjects()], BLOB, externs, Infinity, {
    rf_photo_town: targets,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [
      { hook: HOOK.questFrame, target: HUD_UPDATE },
      { hook: HOOK.pad, target: PAD_READ },
    ],
    undefined,
    undefined,
    [],
    TOWN_CALLED.map((target, k) => ({ call: 0x09a6c000 + k * 12, target })),
  );
  /** The town's calls that reached the game. */
  const ran: number[] = [];
  TOWN_CALLED.forEach((target, k) =>
    cpu.native.set(target, () => {
      ran.push(k);
      return 0;
    }),
  );
  cpu.load(HOOKS, hooks.code);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(PAD_READ, () => 0);
  const calls: string[] = [];
  /** Frames the rain (an ambient effect at the camera) and another effect were updated. */
  const ambient = { frames: 0, other: 0 };
  const looks: { eye: number[]; target: number[]; fov: number }[] = [];
  const vec = (at: number) => [0, 1, 2].map((k) => float(cpu.u32(at + k * 4)));
  cpu.native.set(externs.rf_pause, (c) => {
    assert.equal(c.reg[4]! >>> 0, SAVE);
    calls.push("pause");
    if (!online) c.setU8(PAUSE, 1);
    return 0;
  });
  cpu.native.set(externs.rf_unpause, (c) => {
    assert.equal(c.reg[4]! >>> 0, SAVE);
    calls.push("unpause");
    c.setU8(PAUSE, 4);
    return 0;
  });
  cpu.native.set(NO_PAUSE, () => 0);
  // The manager's list: the rain (type 0xD), then an animated texture (type 0x13).
  cpu.setU32(AMBIENT, MANAGER);
  cpu.setU32(MANAGER + 0xa2e0, RAIN);
  cpu.setU32(RAIN, RAIN_VTABLE);
  cpu.setU32(RAIN + 0x14, OTHER);
  cpu.setU32(RAIN + 0x18, 0x0d);
  cpu.setU32(RAIN + 0x60, RAIN_ANGLES);
  cpu.setU32(OTHER, OTHER_VTABLE);
  cpu.setU32(OTHER + 0x14, 0);
  cpu.setU32(OTHER + 0x18, 0x13);
  cpu.setU32(RAIN_VTABLE + 0x1c, RAIN_UPDATE);
  cpu.setU32(OTHER_VTABLE + 0x1c, OTHER_UPDATE);
  cpu.native.set(RAIN_UPDATE, (c) => {
    assert.equal(c.reg[4]! >>> 0, RAIN);
    ambient.frames++;
    // To the camera, and the texture scrolls (the rain falls).
    [0, 1, 2].forEach((k) => c.setU32(RAIN + 0x50 + k * 4, c.u32(RENDERER + 0x20 + k * 4)));
    c.setU32(RAIN + 0x8c, bits(float(c.u32(RAIN + 0x8c)) + 0.03));
    c.setU32(RAIN + 0x60, 0x40008000 + ambient.frames); // the camera's angles, as it saw them
    return 0;
  });
  cpu.native.set(OTHER_UPDATE, () => {
    ambient.other++;
    return 0;
  });
  cpu.native.set(LOOK, (c) => {
    assert.equal(c.reg[4]! >>> 0, RENDERER);
    // The view is built from the second pair, which agrees with the first.
    assert.deepEqual(vec(RENDERER + 0xb40), vec(RENDERER + 0x20));
    assert.deepEqual(vec(RENDERER + 0xb50), vec(RENDERER + 0x30));
    looks.push({
      eye: vec(RENDERER + 0x20),
      target: vec(RENDERER + 0x30),
      fov: float(c.u32(RENDERER + 0xc)),
    });
    return 0;
  });
  cpu.setU32(externs.rf_camera, RENDERER);
  cpu.setU32(PAD_GLOBAL, PAD);
  const put = (at: number, v: number[]) => v.forEach((x, k) => cpu.setU32(at + k * 4, bits(x)));
  put(RENDERER + 0x20, [...EYE, 0, ...TARGET, 0]);
  put(RENDERER + 0xb40, [...EYE, 0, ...TARGET, 0]);
  cpu.setU32(RENDERER + 0xc, bits(FOV));
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  /** A frame: the pad read with these buttons and stick, then game_task's (a quest's) frame. */
  const frame = (buttons = 0, x = 128, y = 128, quest = true) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU8(CTRL + 8, x);
    cpu.setU8(CTRL + 9, y);
    cpu.call(hooks.stubs[1]!, [CTRL]);
    const seen = { buttons: cpu.u32(CTRL + 4), x: cpu.u8(CTRL + 8), lock: cpu.u8(PAD + 0x17) };
    if (quest) cpu.call(hooks.stubs[0]!, [HUD]);
    return seen;
  };
  /** A frame in town: the pad read, then the town's update's calls. */
  const town = (buttons = 0, x = 128) => {
    const seen = frame(buttons, x, 128, false);
    ran.length = 0;
    hooks.calls.forEach((stub) => cpu.call(stub, [TOWN]));
    return { ...seen, ran: ran.length };
  };
  return { cpu, frame, town, calls, looks, vec, ambient };
}

const near = (got: number[], want: number[], message?: string) =>
  got.forEach((g, k) => assert.ok(Math.abs(g - want[k]!) < 0.05, `${message}: ${got} vs ${want}`));
const distance = (a: number[], b: number[]) => Math.hypot(...a.map((x, k) => x - b[k]!));

test("L+R+START pauses the quest and hands over the camera; START puts it back", () => {
  const g = game();
  g.frame();
  g.frame(L | R);
  assert.equal(g.cpu.u8(PAUSE), 0);
  // START's press: the game sees none of it.
  const first = g.frame(L | R | START);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 2, "paused, as photo mode's 2");
  assert.deepEqual(first, { buttons: 0, x: 128, lock: 1 });
  near(g.looks.at(-1)!.eye, EYE, "it starts where the camera was");
  near(g.looks.at(-1)!.target, TARGET, "looking where it looked");
  assert.equal(g.ambient.other, 0, "the other ambient effects stay still");

  // Held from the start, L, R and START do nothing until let go.
  g.frame(L | R | START);
  near(g.looks.at(-1)!.eye, EYE, "held buttons");
  assert.ok(Math.abs(g.looks.at(-1)!.fov - FOV) < 1e-6);

  // The D-pad turns it round what it looks at, at the same distance.
  for (let k = 0; k < 10; k++) g.frame(RIGHT);
  let { eye, target } = g.looks.at(-1)!;
  near(target, TARGET, "turning keeps what it looks at");
  assert.ok(g.ambient.frames >= 10, "the rain goes to the camera each frame");
  near(g.vec(RAIN + 0x50), eye, "the rain follows the camera");
  assert.equal(g.cpu.u32(RAIN + 0x8c), 0, "the rain doesn't fall");
  assert.ok(Math.abs(distance(eye, target) - distance(EYE, TARGET)) < 0.5);
  assert.ok(eye[0]! < EYE[0]!, "right turns it to the left of the target");
  assert.ok(Math.abs(eye[1]! - EYE[1]!) < 0.01, "at the same height");
  // Up on the D-pad looks up: the camera goes lower.
  for (let k = 0; k < 5; k++) g.frame(UP);
  ({ eye, target } = g.looks.at(-1)!);
  assert.ok(eye[1]! < EYE[1]!);
  assert.ok(Math.abs(distance(eye, target) - distance(EYE, TARGET)) < 0.5);

  // The stick moves both forwards, along the ground; ○ takes it further; L narrows the view.
  const before = g.looks.at(-1)!;
  g.frame(0, 128, 0);
  const moved = g.looks.at(-1)!;
  const ahead = [before.target[0]! - before.eye[0]!, before.target[2]! - before.eye[2]!];
  const step = [moved.target[0]! - before.target[0]!, moved.target[2]! - before.target[2]!];
  assert.ok(ahead[0]! * step[0]! + ahead[1]! * step[1]! > 0, "forwards");
  assert.ok(Math.abs(moved.target[1]! - before.target[1]!) < 1e-3, "along the ground");
  g.frame(CIRCLE);
  assert.ok(distance(g.looks.at(-1)!.eye, g.looks.at(-1)!.target) > distance(EYE, TARGET));
  g.frame(L);
  assert.ok(g.looks.at(-1)!.fov < FOV);

  // SELECT goes back to the start.
  g.frame(SELECT);
  near(g.looks.at(-1)!.eye, EYE, "reset");
  near(g.looks.at(-1)!.target, TARGET, "reset");
  assert.ok(Math.abs(g.looks.at(-1)!.fov - FOV) < 1e-6);
  g.frame(L);
  g.frame(UP);

  // START ends it: the camera as it was, to the bit, and the game's unpause.
  const ended = g.frame(START);
  assert.deepEqual(g.calls, ["pause", "unpause"]);
  assert.equal(g.cpu.u8(PAUSE), 4);
  assert.deepEqual(g.vec(0x09998d30 + 0x20), EYE);
  assert.deepEqual(g.vec(0x09998d30 + 0x30), TARGET);
  assert.deepEqual(g.vec(0x09998d30 + 0xb40), EYE);
  assert.equal(g.cpu.u32(RENDERER + 0xc), bits(FOV));
  assert.deepEqual(g.looks.at(-1)!.eye, EYE, "the view built again from it");
  assert.equal(g.cpu.u32(RAIN + 0x60), RAIN_ANGLES, "the rain's angles as the game had them");
  // The lock goes at once; the buttons stay cleared until every one is up, so START doesn't
  // reach the game, and a lock the game takes meanwhile (a dialogue) is left alone.
  assert.deepEqual(ended, { buttons: 0, x: 128, lock: 0 });
  g.cpu.setU8(PAD + 0x17, 1);
  assert.deepEqual(g.frame(START), { buttons: 0, x: 128, lock: 1 });
  const ambientFrames = g.ambient.frames;
  g.cpu.setU8(PAUSE, 0); // game_task clears the 4
  assert.equal(g.frame().lock, 1, "the game's lock");
  g.cpu.setU8(PAD + 0x17, 0);
  assert.equal(g.frame(UP).buttons, UP, "the game has the buttons again");
  const looked = g.looks.length;
  g.frame(0, 255, 128);
  assert.equal(g.looks.length, looked, "and the camera");
  assert.equal(g.ambient.frames, ambientFrames, "the game updates the rain itself again");
  assert.equal(g.ambient.other, 0);
});

test("photo mode starts only in a quest frame, with the game free to pause", () => {
  // Not in a quest (the village: no quest frame).
  let g = game();
  g.frame(0, 128, 128, false);
  g.frame(L | R, 128, 128, false);
  assert.equal(g.frame(L | R | START, 128, 128, false).buttons, L | R, "START is still kept");
  assert.deepEqual(g.calls, []);

  // The START menu open, the game paused already, or the buttons locked by a dialogue.
  for (const [at, value] of [
    [HUD + 0x52d, 1],
    [PAUSE, 1],
    [PAD + 0x17, 1],
  ] as const) {
    g = game();
    g.frame();
    g.cpu.setU8(at, value);
    g.frame(L | R | START);
    assert.deepEqual(g.calls, [], `${at.toString(16)}`);
    assert.equal(g.cpu.u8(PAUSE), at === PAUSE ? 1 : 0);
  }

  // Online the game doesn't pause: nothing changes.
  g = game({ online: true });
  g.frame();
  g.frame(L | R | START);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 0);
  assert.equal(g.frame(L | R).lock, 0);
  assert.equal(g.looks.length, 0);
  assert.equal(g.ambient.frames, 0, "nor the rain");

  // A START already held when L and R come down doesn't start it.
  g = game();
  g.frame(START);
  g.frame(L | R | START);
  assert.deepEqual(g.calls, []);
});

test("the setting turns photo mode off and on, and the save keeps it", () => {
  const g = game({ on: false });
  g.frame();
  assert.equal(g.frame(L | R | START).buttons, L | R | START, "off: START reaches the game");
  assert.deepEqual(g.calls, []);
  g.frame();
  g.cpu.setU8(SAVED_PHOTO, 2); // the menu's On
  g.frame(L | R | START);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 2);

  const h = game();
  h.cpu.setU8(SAVED_PHOTO, 1); // Off, though the disc's is on
  h.frame();
  h.frame(L | R | START);
  assert.deepEqual(h.calls, []);
});

test("photo mode lets go if the game unpauses by itself", () => {
  const g = game();
  g.frame();
  g.frame(L | R | START);
  g.frame(0, 255, 128);
  g.cpu.setU8(PAUSE, 0);
  g.frame();
  assert.deepEqual(g.calls, ["pause"], "no unpause of its own");
  assert.deepEqual(g.vec(RENDERER + 0x20), EYE, "the camera back");
  assert.equal(g.frame().lock, 0);
});

test("with no ambient effects (no stage loaded), photo mode updates none", () => {
  const g = game();
  g.cpu.setU32(AMBIENT, 0);
  g.frame();
  g.frame(L | R | START);
  g.frame();
  assert.equal(g.cpu.u8(PAUSE), 2);
  assert.equal(g.ambient.frames, 0);
});

test("photo mode ends, the game going on, if the renderer goes", () => {
  const g = game();
  g.frame();
  g.frame(L | R | START);
  assert.equal(g.cpu.u8(PAUSE), 2);
  g.cpu.setU32(0x089cbbe4, 0);
  const seen = g.frame();
  assert.deepEqual(g.calls, ["pause", "unpause"]);
  assert.equal(g.cpu.u8(PAUSE), 4);
  assert.equal(seen.lock, 0);
  g.cpu.setU8(PAUSE, 0);
  assert.equal(g.frame(UP).buttons, UP, "the buttons are the game's again");
});

test("in town it stops the town's update, and leaves the pause byte 0", () => {
  const g = game();
  assert.equal(g.town().ran, TOWN_CALLED.length);
  const first = g.town(L | R | START);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 2);
  assert.equal(first.lock, 1);
  assert.equal(first.ran, 0, "nothing moves, no HUD");
  assert.equal(g.town(0, 255).ran, 0);
  near(g.looks.at(-1)!.target, g.vec(RENDERER + 0x30), "the camera flies");
  assert.notDeepEqual(g.vec(RENDERER + 0x30), TARGET);

  const ended = g.town(START);
  assert.deepEqual(g.calls, ["pause", "unpause"]);
  assert.equal(g.cpu.u8(PAUSE), 0, "nothing in town clears unpause's 4");
  assert.deepEqual(g.vec(RENDERER + 0x20), EYE);
  assert.equal(ended.ran, TOWN_CALLED.length, "the town goes on");
});

test("in town it starts only with the hunter free, and not online", () => {
  // The town's state isn't 0 (its START menu, a talk), paused already, or the buttons locked.
  for (const [at, value] of [
    [TOWN, 12],
    [PAUSE, 1],
    [PAD + 0x17, 1],
  ] as const) {
    const g = game();
    g.town();
    g.cpu.setU8(at, value);
    assert.equal(g.town(L | R | START).ran, TOWN_CALLED.length);
    assert.deepEqual(g.calls, [], `${at.toString(16)}`);
  }

  const g = game({ online: true });
  g.town();
  assert.equal(g.town(L | R | START).ran, TOWN_CALLED.length);
  assert.deepEqual(g.calls, ["pause"]);
  assert.equal(g.cpu.u8(PAUSE), 0);
});

test("photo mode ends if the town's update stops, and a quest's skips nothing there", () => {
  const g = game();
  g.town();
  g.town(L | R | START);
  for (let k = 0; k < 4; k++) g.frame(0, 128, 128, false);
  assert.deepEqual(g.calls, ["pause", "unpause"]);
  assert.equal(g.cpu.u8(PAUSE), 0);

  // The game unpausing by itself there: its 4 goes too, or photo mode couldn't start again.
  const u = game();
  u.town();
  u.town(L | R | START);
  u.cpu.setU8(PAUSE, 4);
  u.town();
  assert.deepEqual(u.calls, ["pause"]);
  assert.equal(u.cpu.u8(PAUSE), 0);

  // Started in a quest, the same calls run (they're only the town's to skip).
  const h = game();
  h.frame();
  h.frame(L | R | START);
  assert.deepEqual(h.calls, ["pause"]);
  assert.equal(h.town().ran, TOWN_CALLED.length);
});

test("the town's calls are found in its update, the town's frame first", () => {
  const base = 0x09a5f200;
  const code = Buffer.alloc(0x1000);
  // The signature with a call of its own at each `jal`.
  TOWN_UPDATE_SIGNATURE.forEach((w, k) => {
    code.writeUInt32LE(w >>> 26 === 3 ? jalTo(0x08800000 + k * 4) : w, 0x100 + k * 4);
  });
  const lobby = { index: 0, ovl: { loadBase: base, reader: { buf: code } } };
  const found = findTownSites(lobby as unknown as LoadedOverlay);
  assert.ok(typeof found !== "string");
  assert.equal(found.calls.length, TOWN_SKIPPED.length);
  assert.equal(found.calls[0]!.call, base + 0x100 + 0x78);
  found.calls.forEach((call, k) => {
    assert.equal(call.call, base + 0x100 + TOWN_SKIPPED[k]!);
    assert.equal(call.target, 0x08800000 + TOWN_SKIPPED[k]!);
    assert.equal(found.targets.readUInt32LE(k * 4), call.target);
  });

  code.writeUInt32LE(0, 0x100);
  assert.match(String(findTownSites(lobby as unknown as LoadedOverlay)), /doesn't match/);
});
