import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import {
  EASE_SIGNATURE,
  EASE_WORD,
  EASE_WORDS,
  READ_WORDS,
  prepareTargetCamera,
  targetCameraObjects,
} from "../src/patches/target-camera.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { BLOB, BUTTON, HUD, HUNTER, bootBlob, spawnRecords } from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";

const PAD_READ = 0x0890e120;
/** EU's ease and the game's read in the projection update's spare words. */
const EASE = 0x08887614;
const READ = 0x08815374;
const RENDERER = 0x09998d30;
const FOLLOW = RENDERER + 0x150;
const MANAGER = 0x09b00000;
const TIME = 0x0890f000;
const GAUGES = 0x088405e4;
/** Whetstone's save data: camera_mark (after photo_mode and camera_target). */
const SAVED_MARK = saved("camera_mark");
const EXTERNS = {
  rf_camera: 0x089cbbe4,
  rf_monsters: 0x09c121b0,
  rf_game_task: 0x09a5f200,
  rf_em_chunks: 0x09bb89b0,
  rf_target_yaw: READ,
  rf_fill: 0x0882d8dc,
  sceKernelGetSystemTimeLow: TIME,
  rf_quest: 0x08a62c7c,
  rf_spawn_record: 0x0886dd3c,
};
const L = BUTTON.l;
const RIGHT = BUTTON.right;
const LEFT = BUTTON.left;
const RATHALOS = 11;
const VELOCIDROME = 23;
const FRAME_US = 33333;
/** Where the game's L turns to. */
const BEHIND = 0x0800;
const S4 = 20;

/** The yaw that looks at a monster at (mx, mz) past the hunter at (hx, hz), as the game keeps it. */
const yawTo = (hx: number, hz: number, mx: number, mz: number) =>
  ((Math.round((Math.atan2(hx - mx, hz - mz) * 65536) / (2 * Math.PI)) << 16) >> 16) & 0xffff;
/** A place the camera looks at, past the hunter at 0, 0, from this yaw. */
const at = (yaw: number) => {
  const a = (yaw / 65536) * 2 * Math.PI;
  return [-Math.sin(a) * 1000, -Math.cos(a) * 1000] as const;
};
const near = (got: number, want: number, message?: string) => {
  const d = (((got - want) << 16) >> 16) as number;
  assert.ok(Math.abs(d) <= 0x30, `${message ?? ""} ${got.toString(16)} vs ${want.toString(16)}`);
};

/** The follow camera in a CPU: the patched ease, hook 8's stub, the blob, a hunter and monsters. */
function camera(mode: number, o: { loaded?: boolean; captureCode?: boolean } = {}) {
  const { rf_quest, rf_spawn_record, ...found } = EXTERNS;
  const g = bootBlob({
    objects: targetCameraObjects(),
    externs: {
      ...found,
      ...(o.captureCode === false ? {} : { rf_quest, rf_spawn_record }),
      rf_camera_target: mode + 1,
    },
    load: o.loaded,
    hooks: {
      originals: [
        { hook: HOOK.pad, target: PAD_READ },
        { hook: HOOK.hud, target: GAUGES },
      ],
      calls: [{ call: EASE, target: READ }],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  cpu.load(READ, READ_WORDS);
  // The ease as the disc has it, in a function that keeps $ra as the camera's does.
  cpu.load(EASE - 8, [0x27bdfff0, 0xafbf000c, jalTo(hooks.calls[0]!), ...EASE_WORDS]);
  cpu.load(EASE + 32, [0x8fbf000c, 0x03e00008, 0x27bd0010]);
  cpu.native.set(GAUGES, () => 0);
  /** What the HUD's translucent fill drew: x, y, w, h, and the colour and alpha. */
  const fills: { x: number; y: number; w: number; h: number; rgba: number[] }[] = [];
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.native.set(EXTERNS.rf_fill, () => {
    assert.equal(reg(4), HUD);
    const s16 = (v: number) => (v << 16) >> 16;
    fills.push({
      x: s16(reg(5)),
      y: s16(reg(6)),
      w: s16(reg(7)),
      h: s16(reg(8)),
      rgba: [reg(9), reg(10), reg(11), cpu.u32(reg(29))],
    });
    return 0;
  });
  const record = spawnRecords(cpu, EXTERNS);
  const clock = { now: 0x10000000 };
  cpu.native.set(TIME, () => clock.now >>> 0);
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(EXTERNS.rf_camera, RENDERER);
  cpu.setU32(RENDERER + 0xa84, HUNTER);
  cpu.setU32(HUD + 0x530, HUNTER);
  // The camera at the origin looking down -z: the view the identity, w = -z.
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  identity.forEach((v, k) => cpu.setU32(RENDERER + 0xb80 + k * 4, f32(v)));
  [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -60, 0].forEach((v, k) =>
    cpu.setU32(RENDERER + 0xc00 + k * 4, f32(v)),
  );
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  // Large monsters have a stat set; Velocidrome's 0 makes it small here.
  cpu.setU8(EXTERNS.rf_em_chunks + RATHALOS * 0x1d0 + 0x14f, 1);
  const place = (at: number, x: number, z: number, area = 3) => {
    cpu.setU32(at + 0x40, f32(x));
    cpu.setU32(at + 0x48, f32(z));
    cpu.setU16(at + 0x29a, area);
  };
  place(HUNTER, 0, 0);
  const monsters: number[] = [];
  const monster = (slot: number, x: number, z: number, em = RATHALOS) => {
    const m = 0x090c0000 + slot * 0x4000;
    cpu.setU32(MANAGER + 0x1220 + slot * 4, m);
    cpu.setU8(m + 4, 3);
    cpu.setU8(m + 0x1e8, em);
    cpu.setU16(m + 0x2e4, 400);
    place(m, x, z);
    monsters[slot] = m;
    return m;
  };
  /** The monster's joints, at these places in the world. */
  const joints = (m: number, at: [number, number, number][]) => {
    const list = m + 0x1000;
    cpu.setU32(m + 0x190, list);
    cpu.setU32(m + 0x1a4, at.length);
    at.forEach((p, k) =>
      [...identity.slice(0, 12), ...p, 1].forEach((v, i) =>
        cpu.setU32(list + k * 0x250 + 0xd0 + i * 4, f32(v)),
      ),
    );
  };
  /** The HUD's draw this frame: what the mark filled. */
  const hud = () => {
    fills.length = 0;
    cpu.call(hooks.stubs[1]!, [HUD]);
    return [...fills];
  };
  /**
   * The camera's buttons this frame, and what the game set the yaw to turn to: `game`, or as it was,
   * but for L let go within 10 frames, which turns it behind the hunter (unless the D-pad turns it).
   */
  const frame = (o: { game?: number; held?: number; pressed?: number } = {}) => {
    clock.now += FRAME_US;
    const held = (o.held ?? 0) | (o.pressed ?? 0);
    const letGo = down & ~held;
    if (o.pressed! & L) lFrames = 0;
    else if (held & L) lFrames++;
    down = held;
    cpu.setU32(HUNTER + 0x488, letGo);
    cpu.setU32(HUNTER + 0x61c, lFrames);
    const tapped = letGo & L && lFrames < 10 && !(held & (LEFT | RIGHT));
    cpu.setU16(FOLLOW + 0x80, o.game ?? (tapped ? BEHIND : cpu.u16(FOLLOW + 0x80)));
    cpu.setU16(FOLLOW + 0x84, held);
    cpu.setU16(FOLLOW + 0x86, o.pressed ?? 0);
    cpu.reg[S4] = FOLLOW;
    cpu.call(EASE - 8);
    return { to: cpu.u16(FOLLOW + 0x80), has: cpu.u16(FOLLOW + 0x82) };
  };
  /** The camera at rest, at this yaw. */
  const look = (yaw: number) => {
    cpu.setU16(FOLLOW + 0x80, yaw & 0xffff);
    cpu.setU16(FOLLOW + 0x82, yaw & 0xffff);
  };
  let down = 0;
  let lFrames = 0;
  if (o.loaded !== false) g.init();
  return { cpu, clock, frame, look, monster, place, monsters, joints, hud, record };
}

const f32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE(0);
};

test("the ease's signature ends with the game's ease, which the patch keeps", () => {
  assert.equal(EASE_SIGNATURE[EASE_WORD], 0x86820080, "lh $v0, 0x80($s4)");
  // The patched ease without its first word: the game's, less the second seh.
  const ease = EASE_SIGNATURE.slice(EASE_WORD + 1);
  assert.deepEqual(EASE_WORDS.slice(1), [...ease.slice(0, 4), ...ease.slice(5)]);
});

test("without the blob, or off, the camera turns as the game says", () => {
  for (const c of [camera(1, { loaded: false }), camera(0)]) {
    if (c.cpu.u32(BLOB)) c.monster(0, 0, 1000);
    c.cpu.setU16(FOLLOW + 0x82, 0x1000);
    const got = c.frame({ game: 0x2000, pressed: L });
    assert.equal(got.to, 0x2000);
    assert.equal(got.has, 0x1400, "a quarter of the way");
  }
});

test("Tap: L turns the camera to the large monster, behind the hunter, then lets go", () => {
  const c = camera(1);
  c.monster(0, 600, 800);
  c.monster(1, -50, -900, VELOCIDROME); // small: never a target
  const want = yawTo(0, 0, 600, 800);
  c.look(0x3000);
  let got = c.frame({ pressed: L });
  assert.deepEqual(got, { to: 0x3000, has: 0x3000 }, "still while L is down");
  got = c.frame({ held: L });
  assert.deepEqual(got, { to: 0x3000, has: 0x3000 });
  got = c.frame();
  near(got.to, want, "as it's let go, when the game would turn behind the hunter");
  for (let k = 0; k < 40; k++) got = c.frame({ game: got.to });
  near(got.has, want, "faces the monster");
  // Let go: the game's own yaw again (D-pad turning, say).
  got = c.frame({ game: 0x1234 });
  assert.equal(got.to, 0x1234);
});

test("Tap: the camera follows the monster while it turns; L twice is the game's L", () => {
  const c = camera(1);
  const m = c.monster(0, 0, 1000);
  c.frame({ pressed: L });
  let got = c.frame();
  near(got.to, yawTo(0, 0, 0, 1000));
  c.place(m, 1000, 0);
  got = c.frame({ game: 0 });
  near(got.to, yawTo(0, 0, 1000, 0), "where it is now");
  c.frame({ pressed: L });
  assert.equal(c.frame().to, BEHIND, "a second L soon after: the game's");
  c.clock.now += 1_000_000;
  c.frame({ pressed: L });
  got = c.frame();
  near(got.to, yawTo(0, 0, 1000, 0), "an L later: the monster again");
});

/** Holds L for `frames` from yaw 0x3000, the monster moving; the camera must not turn. */
function holdStill(c: ReturnType<typeof camera>, m: number, frames: number) {
  c.look(0x3000);
  let got = c.frame({ pressed: L });
  for (let k = 0; k < frames; k++) {
    c.place(m, k * 50, 1000);
    got = c.frame({ held: L });
    assert.deepEqual(got, { to: 0x3000, has: 0x3000 }, `frame ${k}`);
  }
}

test("Tap: L held neither turns to the monster nor follows it, nor does letting go", () => {
  const c = camera(1);
  const m = c.monster(0, 0, 1000);
  holdStill(c, m, 120);
  for (let k = 0; k < 5; k++) assert.equal(c.frame().to, 0x3000, "let go");
  assert.deepEqual(c.hud(), [], "never marked");
  // The D-pad with L held is still the next monster.
  c.monster(1, 1000, 0);
  holdStill(c, m, 20);
  c.place(m, 0, 1000);
  const { to } = c.frame({ held: L, pressed: RIGHT });
  assert.ok(to !== 0x3000, "turned to one");
});

test("Tap: L held stops the turn an earlier tap began", () => {
  const c = camera(1);
  const m = c.monster(0, 0, 1000);
  c.frame({ pressed: L });
  const { to } = c.frame();
  near(to, yawTo(0, 0, 0, 1000));
  c.clock.now += 500_000;
  c.frame({ pressed: L });
  for (let k = 0; k < 60; k++) {
    c.place(m, k * 50, 1000);
    assert.equal(c.frame({ held: L }).to, to, "not after it as it moves");
  }
});

for (const [name, button, weapon = 0] of [
  ["□", BUTTON.square],
  ["○", BUTTON.circle],
  ["START", BUTTON.start],
  ["SELECT", BUTTON.select],
  ["△ with a heavy bowgun", BUTTON.triangle, 1],
  ["× with a light bowgun", BUTTON.cross, 5],
  ["△ with a bow", BUTTON.triangle, 10],
] as [string, number, number?][]) {
  test(`Tap: L with ${name} isn't a tap: the camera stays`, () => {
    for (const together of [false, true]) {
      const c = camera(1);
      c.cpu.setU8(HUNTER + 0x1e8, weapon);
      c.monster(0, 0, 1000);
      c.look(0x3000);
      if (!together) c.frame({ pressed: L });
      const got = c.frame({ held: L, pressed: button | (together ? L : 0) });
      assert.equal(got.to, 0x3000);
      assert.equal(c.frame().to, 0x3000, "let go at once");
    }
  });
}

test("Tap: the monster gone before L is let go, L is the game's", () => {
  const c = camera(1);
  const m = c.monster(0, 0, 1000);
  c.look(0x3000);
  c.frame({ pressed: L });
  c.cpu.setU8(m + 4, 0);
  assert.equal(c.frame().to, BEHIND);
});

test("Tap: the game's 10 frames tell a tap from L held", () => {
  for (const [frames, tap] of [
    [9, true],
    [10, false],
  ] as const) {
    const c = camera(1);
    c.monster(0, 0, 1000);
    c.look(0x3000);
    c.frame({ pressed: L });
    for (let k = 0; k < frames; k++) c.frame({ held: L });
    near(c.frame().to, tap ? yawTo(0, 0, 0, 1000) : 0x3000, `${frames}`);
  }
});

test("Tap: L held and the D-pad: the monster tapped before, but not the one in front", () => {
  const c = camera(1);
  const south = yawTo(0, 0, 0, 1000);
  c.monster(0, 0, 1000);
  c.frame({ pressed: L });
  for (let k = 0; k < 40; k++) c.frame();
  // The player turns away, then asks for it again.
  c.look(0x3000);
  c.clock.now += 1_000_000;
  c.frame({ pressed: L });
  near(c.frame({ held: L, pressed: RIGHT }).to, south, "the only one there is");
  // In front of the camera, just to the right of its middle: the next is the other one.
  for (const off of [-0x100, 0x100]) {
    const d = camera(1);
    d.monster(0, 0, 1000);
    d.monster(1, 1000, 0);
    d.look((south + off) & 0xffff);
    d.frame({ pressed: L });
    near(d.frame({ held: L, pressed: RIGHT }).to, yawTo(0, 0, 1000, 0));
  }
});

test("Tap: a Blademaster's △ or ×, or a button as L comes up, is still a tap", () => {
  for (const button of [BUTTON.triangle, BUTTON.cross]) {
    const c = camera(1);
    c.monster(0, 0, 1000);
    c.frame({ game: 0, pressed: L });
    c.frame({ held: L, pressed: button });
    near(c.frame().to, yawTo(0, 0, 0, 1000));
  }
  const c = camera(1);
  c.monster(0, 0, 1000);
  c.frame({ game: 0, pressed: L });
  near(c.frame({ pressed: BUTTON.square }).to, yawTo(0, 0, 0, 1000));
});

test("Tap: L while the D-pad turns the camera, or the D-pad as L comes up: the player's turn", () => {
  // The game's L does nothing while the D-pad turns (seen on EU).
  const c = camera(1);
  c.monster(0, 0, 1000);
  assert.equal(c.frame({ game: 0x3400, held: RIGHT, pressed: L }).to, 0x3400);
  assert.equal(c.frame({ game: 0x3800, held: L | RIGHT }).to, 0x3800);
  assert.equal(c.frame({ held: L }).to, 0x3800);
  assert.equal(c.frame().to, 0x3800, "nor behind the hunter, L let go last");
  const d = camera(1);
  d.monster(0, 0, 1000);
  d.frame({ game: 0, pressed: L });
  assert.equal(d.frame({ game: 0x3400, pressed: RIGHT }).to, 0x3400);
  assert.equal(d.frame({ game: 0x3800, held: RIGHT }).to, 0x3800);
});

test("Tap: the D-pad held on after choosing a monster doesn't turn the camera past it", () => {
  const c = camera(1);
  c.monster(0, 1000, 0);
  const there = yawTo(0, 0, 1000, 0);
  c.frame({ game: 0, pressed: L });
  c.frame({ held: L, pressed: RIGHT });
  for (let k = 0; k < 40; k++) near(c.frame({ game: 0x1111, held: L | RIGHT }).to, there);
  c.frame({ held: RIGHT });
  assert.equal(c.frame({ game: 0x1111, held: RIGHT }).to, 0x1111, "L let go: the player's turn");
});

test("Tap: L and the D-pad again, before the camera gets there, goes on from the one chosen", () => {
  const c = camera(1);
  c.monster(0, ...at(0x8000));
  c.monster(1, ...at(0xe000));
  c.monster(2, ...at(0x2000));
  c.look(0x8000);
  c.frame({ pressed: L });
  near(c.frame({ held: L, pressed: RIGHT }).to, 0x2000);
  for (let k = 0; k < 3; k++) c.frame();
  c.frame({ pressed: L });
  near(c.frame({ held: L, pressed: RIGHT }).to, 0xe000);
});

test("Tap: the monster gone as L comes up, then L and the D-pad: nothing to turn to", () => {
  const c = camera(1);
  const m = c.monster(0, 0, 1000);
  c.look(0x3000);
  c.frame({ pressed: L });
  c.cpu.setU8(m + 4, 0);
  c.frame();
  c.frame({ game: 0x3000, pressed: L });
  assert.equal(c.frame({ game: 0x3400, held: L, pressed: RIGHT }).to, 0x3400);
});

test("Tap: after L twice, L held and the D-pad go on from where the camera is", () => {
  const c = camera(1);
  c.monster(0, ...at(0x4000));
  c.monster(1, ...at(0xf000));
  c.monster(2, ...at(0x2000));
  c.look(0x4000);
  c.frame({ pressed: L });
  c.frame();
  c.frame({ pressed: L });
  c.look(0); // behind the hunter by now
  near(c.frame({ held: L, pressed: RIGHT }).to, 0xf000);
});

test("Tap: a monster on top of the hunter as L comes up doesn't turn the camera", () => {
  const c = camera(1);
  const m = c.monster(0, 0, 45);
  c.look(0x3000);
  c.frame({ pressed: L });
  c.place(m, 0, 30);
  assert.equal(c.frame().to, 0x3000);
});

test("Tap: L and the D-pad on one frame choose a monster too", () => {
  const c = camera(1);
  c.look(0x3000);
  c.monster(0, 0, 1000);
  near(c.frame({ game: 0x3400, pressed: L | RIGHT }).to, yawTo(0, 0, 0, 1000));
});

test("Tap: L let go at once after choosing the monster in front doesn't turn behind the hunter", () => {
  const c = camera(1);
  c.monster(0, 0, 1000);
  c.look(yawTo(0, 0, 0, 1000));
  c.frame({ pressed: L });
  c.frame({ held: L, pressed: RIGHT });
  c.frame({ held: L });
  near(c.frame().to, yawTo(0, 0, 0, 1000));
});

test("L held and the D-pad finds the only monster, in front of the camera already", () => {
  for (const mode of [1, 2]) {
    const c = camera(mode);
    const m = c.monster(0, 0, 1000);
    c.cpu.setU8(m + 4, 0);
    c.look(yawTo(0, 0, 0, 1000) + 0x600);
    c.frame({ pressed: L });
    c.cpu.setU8(m + 4, 3);
    near(c.frame({ held: L, pressed: RIGHT }).to, yawTo(0, 0, 0, 1000));
  }
});

test("Tap: L held through an interruption: the camera is the game's after it", () => {
  const c = camera(1);
  c.monster(0, 0, 1000);
  c.look(0x3000);
  c.frame({ pressed: L });
  c.cpu.setU32(RENDERER + 0xa84, 0);
  c.frame({ game: 0x9000, held: L });
  c.cpu.setU32(RENDERER + 0xa84, HUNTER);
  assert.equal(c.frame({ held: L }).to, 0x9000);
  assert.equal(c.frame().to, BEHIND);
});

test("Tap: a second L soon after is no tap either with □, but is the game's alone", () => {
  for (const [pressed, want] of [
    [BUTTON.square, null],
    [0, BEHIND],
  ] as const) {
    const c = camera(1);
    c.monster(0, 0, 1000);
    c.look(0x3000);
    c.frame({ pressed: L });
    c.frame();
    const { to } = c.frame({ pressed: L });
    c.frame({ held: L, pressed });
    assert.equal(c.frame().to, want ?? to);
  }
});

test("Tap: with no large monster, L brushing the D-pad is still the game's", () => {
  const c = camera(1);
  c.look(0x3000);
  c.frame({ pressed: L });
  c.frame({ held: L, pressed: RIGHT });
  c.frame({ held: L });
  assert.equal(c.frame().to, BEHIND);
});

test("Tap: with no large monster, L is the game's", () => {
  const c = camera(1);
  c.frame({ pressed: L });
  assert.equal(c.frame().to, BEHIND);
});

test("with no large monster in the area, L is the game's", () => {
  const c = camera(2);
  const m = c.monster(0, 0, 1000);
  c.cpu.setU16(m + 0x29a, 4);
  assert.equal(c.frame({ game: 0x3000, pressed: L }).to, 0x3000, "another area");
  c.cpu.setU16(m + 0x29a, 3);
  c.cpu.setU16(m + 0x2e4, 0);
  assert.equal(c.frame({ game: 0x3000, pressed: L }).to, 0x3000, "fallen");
});

test("the target is the monster nearest the middle; L and D-pad right or left goes to the next", () => {
  const c = camera(2);
  // The camera looks down -z (its yaw 0: the eye at +z): ahead is -z.
  c.look(0);
  c.monster(0, 0, -1000); // ahead
  c.monster(3, 1000, 0); // to one side
  c.monster(5, -1000, 0); // to the other
  const ahead = yawTo(0, 0, 0, -1000);
  const east = yawTo(0, 0, 1000, 0);
  const west = yawTo(0, 0, -1000, 0);
  let got = c.frame({ game: 0, pressed: L });
  near(got.to, ahead);
  // Yaw going down is to the right on screen (a savestate: Rathalos left of
  // the hunter, at a yaw above the camera's).
  got = c.frame({ game: got.to, held: L, pressed: RIGHT });
  near(got.to, east, "right: the yaw goes down");
  got = c.frame({ game: got.to, held: L, pressed: LEFT });
  near(got.to, ahead, "back left");
  got = c.frame({ game: got.to, held: L, pressed: LEFT });
  near(got.to, west, "on to the left");
  got = c.frame({ game: got.to, held: L, pressed: LEFT });
  near(got.to, east, "round again");
});

test("Follow keeps the monster in view until the D-pad turns the camera", () => {
  const c = camera(2);
  const m = c.monster(0, 0, 1000);
  let got = c.frame({ game: 0, pressed: L });
  for (let k = 0; k < 60; k++) got = c.frame({ game: 0x7000 });
  near(got.to, yawTo(0, 0, 0, 1000), "still on it, whatever the game asks");
  c.place(m, -800, 300);
  got = c.frame({ game: 0x7000 });
  near(got.to, yawTo(0, 0, -800, 300));
  got = c.frame({ game: 0x7000, pressed: RIGHT });
  assert.equal(got.to, 0x7000, "the player turns it: let go");
  got = c.frame({ game: 0x7100, held: RIGHT });
  assert.equal(got.to, 0x7100);
});

test("Follow lets go when the monster leaves the area", () => {
  const c = camera(2);
  const m = c.monster(0, 0, 1000);
  c.frame({ game: 0, pressed: L });
  c.cpu.setU8(m + 4, 0);
  assert.equal(c.frame({ game: 0x5000 }).to, 0x5000);
  c.cpu.setU8(m + 4, 3);
  assert.equal(c.frame({ game: 0x5000 }).to, 0x5000, "and doesn't take it back by itself");
});

for (const how of ["slain", "captured"]) {
  test(`once ${how}, the target is let go and isn't picked again`, () => {
    const c = camera(2);
    const m = c.monster(0, 0, -1000);
    c.record(m, 0);
    near(c.frame({ game: 0x5000, pressed: L }).to, yawTo(0, 0, 0, -1000));
    assert.ok(c.hud().length > 0, "marked");
    if (how === "slain") c.cpu.setU16(m + 0x2e4, 0);
    else c.record(m, 8); // its health left
    assert.equal(c.frame({ game: 0x5000 }).to, 0x5000, "let go");
    assert.deepEqual(c.hud(), [], "and not marked");
    c.clock.now += 1_000_000;
    assert.equal(c.frame({ game: 0x5000, pressed: L }).to, 0x5000, "L is the game's");
    // Another still standing is the one L, and L with the D-pad, find.
    c.monster(1, 1000, 0);
    c.clock.now += 1_000_000;
    near(c.frame({ game: 0x5000, pressed: L }).to, yawTo(0, 0, 1000, 0));
    near(c.frame({ game: 0x5000, held: L, pressed: LEFT }).to, yawTo(0, 0, 1000, 0));
  });
}

/** The ground's height here, and +0x280 in the air and under the surface. */
const GROUND = 50;
const [STANDING, AIR, UNDER] = [0, 2, 4];
/** How a monster is, by its posture, its place's height and its joints' (seen on EU). */
const SHOWING: Record<string, [posture: number, y: number, joints: number[]]> = {
  standing: [STANDING, GROUND, [50, 250, 450]],
  "half out of the ground": [STANDING, GROUND, [-300, 50, 94]],
  "hanging from a ceiling, as Khezu does": [AIR, 900, [700, 800, 900]],
  "swimming in sand with its fin out, as Cephadrome does": [UNDER, -400, [-400, -60]],
};
const BURROWED: Record<string, [posture: number, y: number, joints: number[]]> = {
  "sunk under its place, as Daimyo Hermitaur is": [STANDING, GROUND, [-700, -300, 50]],
  "travelling underground, as Diablos does": [UNDER, -950, [-950, -700, -450]],
  "dived deep, as Cephadrome does to leave": [UNDER, -950, [-950, -549]],
};

function pose(c: ReturnType<typeof camera>, m: number, how: [number, number, number[]]) {
  const [posture, y, joints] = how;
  c.cpu.setU8(m + 0x280, posture);
  c.cpu.setU32(m + 0x44, f32(y));
  c.cpu.setU32(m + 0x2a0, f32(GROUND));
  c.joints(
    m,
    joints.map((at) => [0, at, -1000]),
  );
}

for (const [name, how] of Object.entries(BURROWED)) {
  test(`a monster ${name} is let go, and found again once it's out`, () => {
    const c = camera(2);
    const m = c.monster(0, 0, -1000);
    const there = yawTo(0, 0, 0, -1000);
    pose(c, m, SHOWING["standing"]!);
    near(c.frame({ game: 0x5000, pressed: L }).to, there);
    assert.ok(c.hud().length > 0, "marked");
    pose(c, m, how);
    assert.equal(c.frame({ game: 0x5000 }).to, 0x5000, "let go");
    assert.deepEqual(c.hud(), [], "and not marked");
    c.clock.now += 1_000_000;
    assert.equal(c.frame({ game: 0x5000, pressed: L }).to, 0x5000, "L is the game's");
    pose(c, m, SHOWING["standing"]!);
    assert.equal(c.frame({ game: 0x5000 }).to, 0x5000, "not taken back by itself");
    c.clock.now += 1_000_000;
    near(c.frame({ game: 0x5000, pressed: L }).to, there, "L finds it again");
  });
}

for (const [name, how] of Object.entries(SHOWING)) {
  test(`a monster ${name} can be a target`, () => {
    const c = camera(2);
    pose(c, c.monster(0, 0, -1000), how);
    near(c.frame({ game: 0x5000, pressed: L }).to, yawTo(0, 0, 0, -1000));
    near(c.frame({ game: 0x5000 }).to, yawTo(0, 0, 0, -1000), "and stays one");
  });
}

test("L and the D-pad pass over a burrowed monster", () => {
  const c = camera(2);
  c.monster(0, 0, -1000);
  pose(c, c.monster(1, 1000, 0), BURROWED["travelling underground, as Diablos does"]!);
  c.monster(2, -1000, 0);
  near(c.frame({ game: 0, pressed: L }).to, yawTo(0, 0, 0, -1000));
  near(c.frame({ game: 0, held: L, pressed: RIGHT }).to, yawTo(0, 0, -1000, 0));
});

test("without the disc's capture code, a captured monster can be a target", () => {
  const c = camera(2, { captureCode: false });
  c.record(c.monster(0, 0, 1000), 8);
  near(c.frame({ game: 0x5000, pressed: L }).to, yawTo(0, 0, 0, 1000));
});

test("another camera's ease, or another call, is the game's", () => {
  const c = camera(2);
  c.monster(0, 0, 1000);
  c.cpu.setU16(FOLLOW + 0x80 + 0x100, 0x2222);
  c.cpu.setU16(FOLLOW + 0x84 + 0x100, L);
  c.cpu.setU16(FOLLOW + 0x86 + 0x100, L);
  c.cpu.reg[S4] = FOLLOW + 0x100;
  c.cpu.call(EASE - 8);
  assert.equal(c.cpu.u16(FOLLOW + 0x180), 0x2222);
});

/** The box a mark's fills cover: left, top, right, bottom. */
const bounds = (fills: { x: number; y: number; w: number; h: number }[]) => [
  Math.min(...fills.map((f) => f.x)),
  Math.min(...fills.map((f) => f.y)),
  Math.max(...fills.map((f) => f.x + f.w)),
  Math.max(...fills.map((f) => f.y + f.h)),
];

test("the mark: a small reticle at the target's body while the camera has it, fading after", () => {
  const c = camera(2);
  const m = c.monster(0, 0, -1000);
  // Its joints' middle is 100 up, 1000 in front of the camera: on screen at 240, 122.4.
  c.joints(m, [
    [0, 0, -1000],
    [-500, 100, -1000],
    [500, 200, -1000],
  ]);
  assert.deepEqual(c.hud(), [], "no target, no mark");
  c.frame({ game: 0, pressed: L });
  const reticle = c.hud();
  assert.equal(reticle.length, 8, "four corners of two bars");
  for (const f of reticle) assert.deepEqual(f.rgba, [0xff, 0xb0, 0x20, 0xc0]);
  assert.deepEqual(bounds(reticle), [230, 112, 250, 132], "20 pixels square");
  // The player turns away: the mark fades, then goes.
  c.frame({ game: 0x1000, pressed: RIGHT });
  c.clock.now += 300_000;
  const fading = c.hud();
  assert.ok(fading.length > 0 && fading[0]!.rgba[3]! < 0xc0 && fading[0]!.rgba[3]! > 0);
  c.clock.now += 400_000;
  assert.deepEqual(c.hud(), []);
});

test("the mark holds still as the monster moves its joints, the same size far off; Off hides it", () => {
  const c = camera(2);
  const m = c.monster(0, 0, -1000);
  const pose = (head: number) =>
    c.joints(m, [
      [0, 0, -1000],
      [-500, 100, -1000],
      [500, head, -1000],
    ]);
  pose(200);
  c.frame({ game: 0, pressed: L });
  const before = bounds(c.hud());
  // It rears up, its head from 200 to 800 (the joints' middle 100 to 300): the mark rises slowly.
  pose(800);
  c.frame({ game: 0 });
  const after = bounds(c.hud());
  assert.ok(before[1]! - after[1]! <= 2, `${before} to ${after}`);
  assert.equal(after[2]! - after[0]!, 20);
  for (let k = 0; k < 120; k++) {
    c.frame({ game: 0 });
    c.hud();
  }
  // In four seconds it's at the body's new height, 300 up: 136 × 0.7.
  const settled = bounds(c.hud())[1]! + 10;
  assert.ok(Math.abs(settled - 95) <= 2, `settled at ${settled}`);
  // Three times as far: the same size.
  c.place(m, 0, -3000);
  c.joints(m, [
    [0, 0, -3000],
    [0, 300, -3000],
  ]);
  c.frame({ game: 0 });
  const far = bounds(c.hud());
  assert.deepEqual([far[2]! - far[0]!, far[3]! - far[1]!], [20, 20]);
  c.cpu.setU8(SAVED_MARK, 1); // Off
  assert.deepEqual(c.hud(), []);
});

test("Target mark's shapes: brackets (a save's ON), ticks, a dot, a bracket at the feet", () => {
  const c = camera(2);
  const m = c.monster(0, 0, -1000);
  // The joints' middle 100 up: the body on screen at 240, 122; the feet at 240, 136.
  c.joints(m, [
    [0, 0, -1000],
    [0, 200, -1000],
  ]);
  c.frame({ game: 0, pressed: L });
  const shape = (saved: number) => {
    c.cpu.setU8(SAVED_MARK, saved);
    const fills = c.hud();
    return { count: fills.length, box: bounds(fills) };
  };
  assert.deepEqual(shape(2), { count: 8, box: [230, 112, 250, 132] }, "brackets");
  assert.deepEqual(shape(3), { count: 4, box: [230, 112, 250, 132] }, "ticks");
  assert.deepEqual(shape(4), { count: 1, box: [238, 120, 242, 124] }, "dot");
  assert.deepEqual(shape(5), { count: 4, box: [227, 131, 253, 138] }, "at the feet");
  assert.deepEqual(shape(0), shape(2), "never chosen: brackets");
  assert.deepEqual(shape(6), shape(2), "a byte past the choices: brackets");
});

/** The quest's global and its spawn record lookup, without which a captured monster stays a target. */
const CAPTURE: Record<Region, [number, number]> = {
  EU: [0x08a62c7c, 0x0886dd3c],
  US: [0x08a62d9c, 0x0886dd3c],
  JP: [0x08a5dd4c, 0x0886dd34],
  FUC: [0x08a5dd4c, 0x0886dd34],
};
for (const [region, want] of Object.entries(CAPTURE) as [Region, [number, number]][]) {
  const disc = realDisc(region);
  test(
    `${region}: the capture code and the game's tap of L are found`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const { ovl } = game.gameTask;
      const found = prepareTargetCamera(
        game.eboot!,
        ovl.reader.buf,
        ovl,
        defaultWhetstoneSettings(),
      );
      assert.ok(typeof found !== "string", String(found));
      assert.deepEqual([found.externs.rf_quest, found.externs.rf_spawn_record], want);
      // lw v0, 0x61c(s0); slti at, v0, 10; beqzl; move; lw v0, 0x488(s0); andi v0, v0, 0x100
      const tap = Buffer.alloc(8);
      [0x8e02061c, 0x2841000a].forEach((w, k) => tap.writeUInt32LE(w, k * 4));
      const at = ovl.reader.buf.indexOf(tap);
      assert.ok(
        at > 0 && ovl.reader.buf.readUInt32LE(at + 16) === 0x8e020488,
        "the game's tap of L",
      );
    },
  );
}
