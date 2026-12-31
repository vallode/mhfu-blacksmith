import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  AFTER_CALL,
  AFTER_CALL_WORDS,
  CLIMB_CALL,
  CLIMB_CALL_SIGNATURE,
  GROUND_LUI,
  GROUND_LW,
  INPUT_CHECK,
  LOOK_CALL,
  autoClimb,
  autoClimbObjects,
  findAutoClimb,
} from "../src/patches/auto-climb.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { floatBits } from "../src/patches/mips.js";
import { GAME_TASK, SAVE, bootBlob, overlayOf } from "./game.js";
import { applyWhetstoneSettings, defaultWhetstoneSettings } from "../src/settings.js";
import { openDisc, realDisc } from "./real-discs.js";
import { saved } from "./save-data.js";

const HUNTER = 0x09b30000;
/** The quest frame's argument, which has the console's own hunter. */
const HUD = 0x09b2f000;
/** The global holding the area's collision, that, and its floor: a grid 4,000 by 3,000. */
const GROUND = 0x09b2e000;
const COLLISION = 0x09b2e100;
const FLOOR = 0x09b2e400;
/** EU's: the climb, the call after ○'s part and what it calls. */
const CLIMB = 0x09aa8868;
const AFTER = 0x09aa5c38;
const ROUTINE = 0x09aa83d8;
/** Ivy's input check and its calls. */
const INPUT = 0x09aa99b0;
const INPUT_AT = [0x09a9ecc0, 0x09a9ee28, 0x09a9f048];

/** `rf_add_setting`, stubbed. */
const ADD_SETTING = 0x08a80020;

/** Fields (blob/game.h, blob/auto-climb.c). */
const X = 0x200;
const Y = 0x204;
const Z = 0x208;
const FACING = 0x1f4;
const HEADING = 0x320;
const CONTACT = 0x278;
const AREA = 0x29a;
const GROUP = 0x298;
const ACTION = 0x299;
const CONTROL = 0x410;
const BUTTONS = 0x480;
const PRESSED = 0x484;
const STICK = 0x49e;
/** The stick's angle on the screen. */
const WAY = 0x49c;
const LOADED = 0x614;
/** Bit 0: the animator is playing a motion. */
const MOTION = 0xbc;
const HUD_HUNTER = 0x530;

const RUN = 1;
const DASH = 31;
/** The dash from a monster, tired, and each taken up again. */
const DASHES = [DASH, 32, 34, 69, 70];
const RUN_ON = 36;
const LEAP = 21;
const IVY = 43;
/** The stick on the screen, and R (BUTTONS). */
const UP = 0x100000;
const RIGHT = 0x200000;
const DOWN = 0x400000;
const LEFT = 0x800000;
const R = 0x200;
const CROSS = 0x4000;
const CLIMBS = [LEAP, 27, 30, 43];
/** Frames up against something before the climb: with no wall touched, and with one in front. */
const STUCK = 8;
const WALL = 4;

/** A hunter running with the stick right over; the climb starts a leap where `ledge` is set. */
function world({ before = 0, mode = 2, menu = false } = {}) {
  const g = bootBlob({
    objects: autoClimbObjects(),
    externs: {
      rf_auto_climb_site: FIRST_CALL_SITE + before,
      rf_auto_climb_input: FIRST_CALL_SITE + before + 1,
      rf_auto_climb: CLIMB,
      rf_auto_climb_ground: GROUND,
      rf_auto_climb_mode: mode + 1,
      ...(menu && { rf_add_setting: ADD_SETTING }),
    },
    hooks: {
      calls: [
        ...Array.from({ length: before }, (_, k) => ({
          call: 0x09b90000 + k * 4,
          target: ROUTINE,
        })),
        { call: AFTER, target: ROUTINE },
        ...INPUT_AT.map((call) => ({ call, target: INPUT })),
      ],
    },
  });
  const { cpu } = g;
  /** The `rf_setting`s it added, with `menu`. */
  const added: number[] = [];
  cpu.native.set(ADD_SETTING, (c) => (added.push(c.reg[4]! >>> 0), 0));
  const state = {
    ledge: true,
    action: LEAP,
    climbs: [] as number[],
    contacts: [] as number[],
    asked: [] as number[],
    routine: 0,
  };
  cpu.native.set(CLIMB, (c) => {
    state.climbs.push(c.reg[4]! >>> 0);
    state.contacts.push(cpu.u32(HUNTER + CONTACT) >>> 0);
    if (state.ledge) cpu.setU8(HUNTER + ACTION, state.action);
    return 0;
  });
  cpu.native.set(ROUTINE, () => {
    state.routine++;
    return 0;
  });
  cpu.native.set(INPUT, (c) => {
    state.asked.push(cpu.u32(c.reg[4]! + BUTTONS) >>> 0);
    return 1;
  });
  const input = (k: number, h: number) => cpu.call(g.hooks!.calls[before + 1 + k]!, [h, 0, 0, 0]);
  g.init();
  const at = { x: 1000, y: 0, z: 2000 };
  const place = () => {
    cpu.setU32(HUNTER + X, floatBits(at.x));
    cpu.setU32(HUNTER + Y, floatBits(at.y));
    cpu.setU32(HUNTER + Z, floatBits(at.z));
  };
  cpu.setU32(GROUND, COLLISION);
  [400, 300, 10, 10].forEach((n, k) => cpu.setU32(FLOOR + k * 4, n));
  cpu.setU32(COLLISION + 0x214, FLOOR);
  cpu.setU32(HUD + HUD_HUNTER, HUNTER);
  cpu.setU8(HUNTER + ACTION, RUN);
  cpu.setU16(HUNTER + STICK, 0x7f);
  place();
  /** A quest frame in which the pad's code leaves before the call. */
  const away = () => g.hook(0, HUD);
  /** One frame, the hunter `by` further along z. */
  const frame = (by = 0, h = HUNTER, call = before) => {
    away();
    at.z += by;
    place();
    cpu.call(g.hooks!.calls[call]!, [h, 0, 0, 0]);
  };
  const frames = (n: number, by = 0) => {
    for (let k = 0; k < n; k++) frame(by);
  };
  frame(15); // from nowhere, so it counts as having moved
  return { cpu, added, state, at, input, away, frame, frames };
}

test("a hunter who runs and gets nowhere for eight frames climbs", () => {
  for (const action of [RUN, RUN_ON, ...DASHES]) {
    const w = world();
    w.cpu.setU8(HUNTER + ACTION, action);
    w.frames(STUCK - 1);
    assert.deepEqual(w.state.climbs, [], `action ${action}`);
    w.frame();
    assert.deepEqual(w.state.climbs, [HUNTER], `action ${action}`);
    assert.equal(w.state.routine, STUCK + 1, "the game's own call always runs");
  }
});

test("one who gets on, even one frame in eight, doesn't", () => {
  const w = world();
  w.frames(20, 15);
  for (let k = 0; k < 5; k++) {
    w.frames(STUCK - 1, 2);
    w.frame(8);
  }
  assert.deepEqual(w.state.climbs, []);
});

test("a run's own start isn't being stopped", () => {
  const w = world();
  w.cpu.setU8(HUNTER + ACTION, 0);
  w.frames(5);
  w.cpu.setU8(HUNTER + ACTION, RUN);
  for (const by of [0, 0, 1.4, 4.4, 7.5, 8.9, 8.9, 9.2, 9.6]) w.frame(by); // measured, EU
  assert.deepEqual(w.state.climbs, []);
});

test("a dash needs the stick over only as far as a walk", () => {
  for (const action of DASHES) {
    const w = world();
    w.cpu.setU8(HUNTER + ACTION, action);
    w.cpu.setU16(HUNTER + STICK, 0x28);
    w.frames(STUCK);
    assert.equal(w.state.climbs.length, 1, `action ${action}`);
  }
});

test("a wall in front that turns the hunter aside counts as being stopped", () => {
  for (const bit of [0, 4, 27, 31]) {
    const w = world();
    w.cpu.setU32(HUNTER + CONTACT, (1 << bit) >>> 0);
    w.frames(WALL - 1, 12);
    assert.equal(w.state.climbs.length, 0, `bit ${bit}`);
    w.frames(1, 12);
    assert.equal(w.state.climbs.length, 1, `bit ${bit}`);
  }
  const w = world();
  w.cpu.setU32(HUNTER + CONTACT, 0x07ffffe0); // walls to the sides and behind
  w.frames(20, 12);
  assert.deepEqual(w.state.climbs, []);
});

test("a wall brushed on the way up a steep slope isn't being stopped", () => {
  const climbs = (by: number, up: number) => {
    const w = world();
    w.cpu.setU32(HUNTER + CONTACT, 1);
    for (let k = 0; k < 20 && !w.state.climbs.length; k++) {
      w.at.y += up;
      w.frame(by);
    }
    return w.state.climbs.length;
  };
  assert.equal(climbs(12, 6), 0); // seen, EU, area 95
  assert.equal(climbs(13, 12), 0);
  assert.equal(climbs(12, 3), 1, "hardly rising");
  assert.equal(climbs(12, -6), 1, "going down");
  assert.equal(climbs(3, 3), 1, "stopped");
});

test("only a run or a dash the way they face, with the pad free, climbs", () => {
  const cases: [string, (cpu: ReturnType<typeof world>["cpu"]) => void][] = [
    ["standing", (c) => c.setU8(HUNTER + ACTION, 0)],
    ["another action", (c) => c.setU8(HUNTER + ACTION, 28)],
    ["another group's action 1", (c) => c.setU8(HUNTER + GROUP, 2)],
    ["walking", (c) => c.setU16(HUNTER + STICK, 0x77)],
    [
      "a dash with the stick let go",
      (c) => {
        c.setU8(HUNTER + ACTION, DASH);
        c.setU16(HUNTER + STICK, 0x27);
      },
    ],
    ["an action started this frame", (c) => c.setU32(HUNTER + CONTROL, 4)],
    ["L held to pick an item", (c) => c.setU32(HUNTER + LOADED, 1)],
    ["the stick to the left", (c) => c.setU16(HUNTER + HEADING, 0x2001)],
    ["the stick to the right", (c) => c.setU16(HUNTER + HEADING, 0xdfff)],
    ["the stick back", (c) => c.setU16(HUNTER + HEADING, 0x8000)],
  ];
  for (const [what, set] of cases) {
    const w = world();
    set(w.cpu);
    w.frames(10);
    assert.deepEqual(w.state.climbs, [], what);
  }
});

test("facing is told across a full turn", () => {
  for (const [facing, heading] of [
    [0xf800, 0x0800],
    [0x0800, 0xf800],
  ] as const) {
    const w = world();
    w.cpu.setU32(HUNTER + FACING, facing);
    w.cpu.setU16(HUNTER + HEADING, heading);
    w.frames(STUCK);
    assert.equal(w.state.climbs.length, 1);
  }
});

test("letting go of the stick starts the count again", () => {
  const w = world();
  w.frames(STUCK - 1);
  w.cpu.setU16(HUNTER + STICK, 0);
  w.frame();
  w.cpu.setU16(HUNTER + STICK, 0x7f);
  w.frames(STUCK - 1);
  assert.deepEqual(w.state.climbs, []);
  w.frame();
  assert.equal(w.state.climbs.length, 1);
});

test("an action that skips the call starts the count again", () => {
  const w = world();
  w.state.ledge = false;
  w.frames(10); // up against a plain wall, the count full
  const asked = w.state.climbs.length;
  w.away();
  w.frames(STUCK - 1);
  assert.equal(w.state.climbs.length, asked);
  w.frame();
  assert.equal(w.state.climbs.length, asked + 1);
});

test("the climb sees the wall touched, which is how it finds ivy", () => {
  const w = world();
  w.cpu.setU32(HUNTER + CONTACT, 0x80000001);
  w.frames(STUCK);
  assert.deepEqual(w.state.contacts, [0x80000001]);
  assert.equal(w.cpu.u32(HUNTER + CONTACT) >>> 0, 0x80000001);
});

/** The stick over at `angle` on the screen, up 0 and clockwise, or let go: with the bits the game makes of it. */
function stick(cpu: ReturnType<typeof world>["cpu"], angle: number | null, h = HUNTER) {
  const near = (to: number) => angle != null && Math.abs(((angle - to + 540) % 360) - 180) < 67.5;
  const ways = [UP, RIGHT, DOWN, LEFT].reduce((w, bit, k) => (near(k * 90) ? w | bit : w), 0) >>> 0;
  cpu.setU32(h + BUTTONS, (ways | R) >>> 0);
  cpu.setU16(h + WAY, Math.round(((angle ?? 0) * 0x10000) / 360) & 0xffff);
  cpu.setU16(h + STICK, angle == null ? 0 : 0x7f);
  return (ways | R) >>> 0;
}

/** Ivy taken hold of with the stick at `angle`; `ask` is one of the climb's calls of its input check. */
function onIvy(angle: number | null, start: "run" | "○" = "run", action = IVY) {
  const w = world();
  stick(w.cpu, angle);
  w.state.action = action;
  if (start === "run") w.frames(STUCK);
  else {
    w.cpu.setU8(HUNTER + ACTION, action);
    w.frame();
  }
  assert.equal(w.cpu.u8(HUNTER + ACTION), action);
  /** Whether the game was told up instead of the stick's own ways. */
  const ask = (now: number | null, call = 0, h = HUNTER) => {
    const pad = stick(w.cpu, now, h);
    w.state.asked.length = 0;
    assert.equal(w.input(call, h), 1, "the check's answer goes back");
    assert.equal(w.cpu.u32(h + BUTTONS) >>> 0, pad, "the pad's copy comes back");
    assert.equal(w.state.asked.length, 1);
    const read = w.state.asked[0]!;
    if (read === pad) return false;
    assert.equal(read, ((pad & ~DOWN) | UP) >>> 0);
    return true;
  };
  return { ...w, ask };
}

test("on ivy, the way the hunter ran in is up while it's held", () => {
  for (const start of ["run", "○"] as const)
    for (const angle of [100, 135, 180, 225, 260])
      for (const call of [0, 1, 2]) {
        const w = onIvy(angle, start);
        for (const by of [0, 30, -30, 0]) assert.ok(w.ask(angle + by, call), `${angle} ${by}`);
      }
});

test("the way they ran in, let go or turned, stops being up for good", () => {
  for (const now of [null, 180, 225, 0]) {
    const w = onIvy(270);
    assert.ok(w.ask(270));
    assert.equal(w.ask(now), false);
    assert.equal(w.ask(270), false);
  }
  // Between two asks: every quest frame sees it.
  const w = onIvy(180);
  stick(w.cpu, null);
  w.away();
  assert.equal(w.ask(180), false);
  // ○, the stick at rest.
  assert.equal(onIvy(null, "○").ask(270), false);
});

test("× ends it too, whenever it's pressed, and is the game's from then on", () => {
  const w = onIvy(270);
  w.cpu.setU32(HUNTER + PRESSED, CROSS);
  assert.equal(w.ask(270), false);
  const between = onIvy(270);
  between.cpu.setU32(HUNTER + PRESSED, CROSS);
  between.away();
  between.cpu.setU32(HUNTER + PRESSED, 0);
  assert.equal(between.ask(270), false);
});

test("a way held isn't carried into another quest's hunter", () => {
  const w = onIvy(270);
  w.cpu.setU8(HUNTER + ACTION, 27);
  w.cpu.setU16(HUNTER + MOTION, 1);
  w.cpu.setU32(HUD + HUD_HUNTER, HUNTER + 0x8000);
  w.away();
  assert.equal(w.cpu.u16(HUNTER + MOTION), 1);
  w.cpu.setU32(HUD + HUD_HUNTER, HUNTER);
  assert.equal(w.ask(270), false);
});

test("only the hunter who took hold, and only until they're back on foot", () => {
  assert.equal(onIvy(270).ask(270, 0, 0x09b38000), false);
  for (const start of [IVY, LEAP]) {
    const w = onIvy(270, "run", start);
    w.cpu.setU8(HUNTER + ACTION, RUN);
    w.frame();
    assert.equal(w.ask(270), false);
  }
});

test("over the top, a climb goes on without a wait while that way is held", () => {
  /** The motion bits after a quest frame of `action`, the stick at `now`. */
  const over = (action: number, now: number | null, { start = IVY, group = 0 } = {}) => {
    const w = world();
    w.state.action = start;
    stick(w.cpu, 250);
    w.frames(STUCK);
    w.cpu.setU8(HUNTER + GROUP, group);
    w.cpu.setU8(HUNTER + ACTION, action);
    const pad = stick(w.cpu, now);
    w.cpu.setU16(HUNTER + MOTION, 0x8003);
    w.away();
    assert.equal(w.cpu.u32(HUNTER + BUTTONS) >>> 0, pad);
    return w.cpu.u16(HUNTER + MOTION);
  };
  for (const start of CLIMBS) assert.equal(over(27, 250, { start }), 0x8002, `from ${start}`);
  assert.equal(over(27, 270), 0x8002);
  assert.equal(over(27, null), 0x8003, "let go");
  assert.equal(over(27, 90), 0x8003, "another way");
  assert.equal(over(40, 250), 0x8003, "still climbing");
  assert.equal(over(27, 250, { group: 2 }), 0x8003, "another group's action 27");
});

test("nothing is climbed where the look ahead could leave the collision's grid", () => {
  const cases: [number, number, boolean][] = [
    [62, 1500, false],
    [64, 1500, true],
    [3936, 1500, true],
    [3938, 1500, false],
    [2000, 62, false],
    [2000, 64, true],
    [2000, 2936, true],
    [2000, 2938, false],
  ];
  for (const [x, z, climbs] of cases) {
    const w = world();
    Object.assign(w.at, { x, z });
    w.frames(STUCK + 2);
    assert.equal(w.state.climbs.length, climbs ? 1 : 0, `${x}, ${z}`);
  }
  const w = world();
  w.cpu.setU32(GROUND, 0);
  w.frames(STUCK * 2);
  assert.deepEqual(w.state.climbs, []);
});

test("at a plain wall the climb is asked each frame, and answers once there's a ledge", () => {
  const w = world();
  w.state.ledge = false;
  w.frames(10);
  assert.equal(w.state.climbs.length, 10 - STUCK + 1);
  w.state.ledge = true;
  w.frame();
  assert.equal(w.cpu.u8(HUNTER + ACTION), LEAP);
});

/** A climb, its leap `up` high, then the hunter running again at `y`. */
function climbed(y: number) {
  const w = world();
  w.frames(STUCK);
  assert.equal(w.state.climbs.length, 1);
  w.at.y = 126;
  w.frames(5); // in the air, high up: that isn't having got anywhere
  w.at.y = y;
  w.cpu.setU8(HUNTER + ACTION, RUN);
  return w;
}

test("a leap that fell short isn't tried again from there", () => {
  const w = climbed(0);
  w.frames(100);
  assert.equal(w.state.climbs.length, 1);
});

test("nor when the climb, a dash's start or the camera changes the way they face", () => {
  const w = climbed(0);
  for (const facing of [0x4000, 0xc000]) {
    w.cpu.setU32(HUNTER + FACING, facing);
    w.cpu.setU16(HUNTER + HEADING, facing);
    w.frames(STUCK * 2);
  }
  assert.equal(w.state.climbs.length, 1);
});

test("nor is a climb ○ started, before this call in the same frame", () => {
  for (const action of CLIMBS) {
    const w = world();
    w.cpu.setU8(HUNTER + ACTION, action);
    w.frame();
    w.at.y = 126;
    w.frames(5);
    w.at.y = 0;
    w.cpu.setU8(HUNTER + ACTION, RUN);
    w.frames(20);
    assert.deepEqual(w.state.climbs, [], `action ${action}`);
    w.frames(14, 15);
    w.frames(STUCK);
    assert.equal(w.state.climbs.length, 1, `action ${action}, elsewhere`);
  }
});

test("another action, or another group's, isn't a climb", () => {
  for (const [group, action] of [
    [0, 28],
    [2, LEAP],
  ] as const) {
    const w = world();
    w.cpu.setU8(HUNTER + GROUP, group);
    w.cpu.setU8(HUNTER + ACTION, action);
    w.frame();
    w.cpu.setU8(HUNTER + GROUP, 0);
    w.cpu.setU8(HUNTER + ACTION, RUN);
    w.frames(STUCK);
    assert.equal(w.state.climbs.length, 1);
  }
});

test("it is once the stick is let go or turned, or the area is another", () => {
  const changes: [string, (w: ReturnType<typeof world>) => void][] = [
    ["let go", (w) => w.cpu.setU16(HUNTER + STICK, 0)],
    [
      "let go, and over again before the run's stop is done",
      (w) => {
        w.cpu.setU8(HUNTER + ACTION, 44);
        w.cpu.setU16(HUNTER + STICK, 0);
        w.frame();
        w.cpu.setU16(HUNTER + STICK, 0x7f);
        w.frame();
        w.cpu.setU8(HUNTER + ACTION, RUN);
      },
    ],
    [
      "landed at a walk, then let go",
      (w) => {
        w.cpu.setU8(HUNTER + ACTION, 30); // ○'s, coming back too
        w.frames(5);
        w.cpu.setU8(HUNTER + ACTION, 73);
        w.frame();
        w.cpu.setU8(HUNTER + ACTION, 44);
        w.cpu.setU16(HUNTER + STICK, 0);
        w.frame();
        w.cpu.setU8(HUNTER + ACTION, RUN);
      },
    ],
    ["another area", (w) => w.cpu.setU16(HUNTER + AREA, 7)],
    [
      "turned",
      (w) => {
        w.cpu.setU16(HUNTER + WAY, 0x2100);
      },
    ],
  ];
  for (const [what, change] of changes) {
    const w = climbed(0);
    w.frames(20);
    assert.equal(w.state.climbs.length, 1, what);
    change(w);
    w.frame();
    w.cpu.setU16(HUNTER + STICK, 0x7f);
    w.frames(STUCK);
    assert.equal(w.state.climbs.length, 2, what);
  }
});

test("the stick let go in the air isn't letting go", () => {
  const w = world();
  w.frames(STUCK);
  w.cpu.setU16(HUNTER + STICK, 0);
  w.frames(5);
  w.cpu.setU16(HUNTER + STICK, 0x7f);
  w.cpu.setU8(HUNTER + ACTION, RUN);
  w.frames(20);
  assert.equal(w.state.climbs.length, 1);
});

test("a second climb is remembered where it started, not where the first did", () => {
  const w = climbed(0);
  w.frames(12, 15); // 180 along: near the first still
  w.cpu.setU8(HUNTER + ACTION, LEAP); // ○'s
  w.frames(5);
  w.cpu.setU8(HUNTER + ACTION, RUN);
  w.frames(3, 15); // 225 from the first, 45 from the second
  w.frames(20);
  assert.equal(w.state.climbs.length, 1);
});

test("it is once the hunter has been elsewhere", () => {
  const w = climbed(0);
  w.frames(14, 15);
  w.frames(STUCK);
  assert.equal(w.state.climbs.length, 2);
});

test("a climb that got somewhere, up or down, leaves the next one free", () => {
  for (const y of [180, -180]) {
    const w = climbed(y);
    w.frames(STUCK);
    assert.equal(w.state.climbs.length, 2, `at ${y}`);
  }
  // Standing at the top is enough: back down, the same ledge is climbed again.
  const w = climbed(180);
  w.cpu.setU8(HUNTER + ACTION, 0);
  w.frame();
  w.at.y = 0;
  w.cpu.setU8(HUNTER + ACTION, RUN);
  w.frames(STUCK);
  assert.equal(w.state.climbs.length, 2);
});

test("another call of hook 8, or one with no hunter, is left alone", () => {
  const w = world({ before: 1 });
  for (let k = 0; k < 10; k++) w.frame(0, HUNTER, 0);
  assert.deepEqual(w.state.climbs, []);
  for (let k = 0; k < 10; k++) w.frame(0, 0);
  assert.deepEqual(w.state.climbs, []);
  w.frames(STUCK);
  assert.equal(w.state.climbs.length, 1);
});

/** The modes, and one as chosen in game, where a save has it. */
const [OFF, DASH_ONLY, RUN_TOO] = [0, 1, 2];
const choose = (w: ReturnType<typeof world>, mode: number) =>
  w.cpu.setU8(saved("auto_climb", SAVE), mode + 1);

test("dash only: every dash climbs, a run doesn't", () => {
  for (const action of [RUN, RUN_ON, ...DASHES]) {
    const w = world({ mode: DASH_ONLY });
    w.cpu.setU8(HUNTER + ACTION, action);
    w.frames(STUCK * 2);
    assert.equal(w.state.climbs.length, DASHES.includes(action) ? 1 : 0, `action ${action}`);
  }
});

test("dash only: a run that turns into a dash at the wall counts from the dash", () => {
  const w = world({ mode: DASH_ONLY });
  w.frames(STUCK * 2);
  w.cpu.setU8(HUNTER + ACTION, DASH);
  w.frames(STUCK - 1);
  assert.deepEqual(w.state.climbs, []);
  w.frame();
  assert.equal(w.state.climbs.length, 1);
});

test("the START menu's row: its choices, on the Hunter tab, and what each climbs", () => {
  const w = world({ mode: OFF, menu: true });
  const [at, ...more] = w.added;
  assert.ok(at !== undefined && !more.length);
  const word = (offset: number) => w.cpu.u32(at + offset) >>> 0;
  const names = Array.from({ length: word(12) }, (_, k) =>
    w.cpu.string(w.cpu.u32(word(8) + k * 4)),
  );
  assert.deepEqual(
    [w.cpu.string(word(0)), ...names],
    ["Climb by running", "OFF", "DASH", "ALWAYS"],
  );
  assert.equal(word(24), 4, "RF_GROUP_HUNTER");
  const get = () => w.cpu.call(word(16), []) >>> 0;
  const set = (choice: number) => w.cpu.call(word(20), [choice]);
  assert.equal(get(), OFF, "the disc's");
  w.state.ledge = false;
  const climbs = (action: number) => {
    const before = w.state.climbs.length;
    w.cpu.setU8(HUNTER + ACTION, action);
    w.frame(15);
    w.frames(STUCK);
    return w.state.climbs.length > before;
  };
  for (const [choice, run, dash] of [
    [RUN_TOO, true, true],
    [DASH_ONLY, false, true],
    [OFF, false, false],
  ] as const) {
    set(choice);
    assert.equal(w.cpu.u8(saved("auto_climb", SAVE)), choice + 1);
    assert.equal(get(), choice);
    assert.equal(climbs(RUN), run, `${names[choice]}: a run`);
    assert.equal(climbs(DASH), dash, `${names[choice]}: a dash`);
  }
  set(3);
  assert.equal(get(), OFF, "no fourth choice");
});

test("off: neither climbs, and the game's own call still runs", () => {
  for (const action of [RUN, ...DASHES]) {
    const w = world({ mode: OFF });
    w.cpu.setU8(HUNTER + ACTION, action);
    w.frames(STUCK * 2);
    assert.deepEqual(w.state.climbs, [], `action ${action}`);
    assert.equal(w.state.routine, STUCK * 2 + 1);
  }
});

test("the choice made in game holds over the disc's, and one that isn't a mode doesn't", () => {
  const climbs = (disc: number, chosen: number, action: number) => {
    const w = world({ mode: disc });
    choose(w, chosen);
    w.cpu.setU8(HUNTER + ACTION, action);
    w.frames(STUCK);
    return w.state.climbs.length;
  };
  assert.equal(climbs(RUN_TOO, OFF, DASH), 0);
  assert.equal(climbs(RUN_TOO, DASH_ONLY, RUN), 0);
  assert.equal(climbs(OFF, DASH_ONLY, DASH), 1);
  assert.equal(climbs(OFF, RUN_TOO, RUN), 1);
  assert.equal(climbs(RUN_TOO, 3, RUN), 1);
  assert.equal(climbs(OFF, 3, RUN), 0);
});

/** ○ takes hold of ivy with the stick held to the right; then what ivy's input check sees. */
function ivyByButton(mode: number) {
  const w = world({ mode });
  stick(w.cpu, 90);
  w.cpu.setU8(HUNTER + ACTION, IVY);
  w.frame();
  return w;
}
const upSeen = (w: ReturnType<typeof world>) => {
  w.input(0, HUNTER);
  return (w.state.asked.at(-1)! & UP) !== 0;
};

test("a climb ○ starts has the way held as up, but not with it off", () => {
  assert.equal(upSeen(ivyByButton(RUN_TOO)), true);
  assert.equal(upSeen(ivyByButton(DASH_ONLY)), true);
  assert.equal(upSeen(ivyByButton(OFF)), false);
});

test("switched off on the ivy, up is the game's again, and stays so once it's back on", () => {
  const w = ivyByButton(RUN_TOO);
  choose(w, OFF);
  w.frame();
  assert.equal(upSeen(w), false);
  choose(w, RUN_TOO);
  w.frame();
  assert.equal(upSeen(w), false, "that climb isn't a new one");
});

test("switched off on the ivy where the pad's call isn't made, up is the game's again too", () => {
  const w = ivyByButton(RUN_TOO);
  choose(w, OFF);
  w.away();
  assert.equal(upSeen(w), false);
});

test("settings from when it was a switch, or a choice, still load", () => {
  const read = (key: string, value: unknown) =>
    applyWhetstoneSettings(defaultWhetstoneSettings(), { [key]: value });
  for (const [value, mode] of [
    [true, "run"],
    ["true", "run"],
    ["on", "run"],
    [false, "off"],
    ["false", "off"],
    ["off", "off"],
    ["dash", "dash"],
    ["run", "run"],
  ] as const) {
    assert.equal(read("hunter.autoClimb", value)["hunter.autoClimb"], mode, String(value));
  }
  assert.throws(() => read("hunter.autoClimb", "walk"), /must be one of off, dash, run/);
  assert.throws(() => read("camera.target", true), /must be one of/, "never a switch");
  assert.throws(() => read("camera.target", false), /must be one of/, "never a switch");
});

const AT = 0x400;
const CHECK = 0xa00;
/** The climb, its look for a ledge, and that look's collision global. */
const CLIMB_AT = 0xc40;
const LOOK_AT = 0xd00;
const INPUT_CALLED = [0xb00, 0xb40, 0xb80];
const jal = (target: number) => ((0x03 << 26) | ((target >>> 2) & 0x3ffffff)) >>> 0;
function gameTask(): Buffer {
  const file = Buffer.alloc(0x1000);
  CLIMB_CALL_SIGNATURE.forEach((word, k) => file.writeUInt32LE(word, AT + k * 4));
  file.writeUInt32LE(jal(GAME_TASK + CLIMB_AT), AT + CLIMB_CALL);
  file.writeUInt32LE(jal(GAME_TASK + LOOK_AT), CLIMB_AT + LOOK_CALL);
  file.writeUInt32LE(0x3c0209d2, LOOK_AT + GROUND_LUI);
  file.writeUInt32LE(0x8c44a060, LOOK_AT + GROUND_LW);
  INPUT_CHECK.forEach((word, k) => file.writeUInt32LE(word, CHECK + k * 4));
  for (const at of INPUT_CALLED) file.writeUInt32LE(jal(GAME_TASK + CHECK), at);
  for (const [at, word] of AFTER_CALL_WORDS) file.writeUInt32LE(word, AT + at);
  file.writeUInt32LE(jal(ROUTINE), AT + AFTER_CALL);
  return file;
}
const find = (file: Buffer) => findAutoClimb(overlayOf(file, GAME_TASK));

test("the climb and the call after it are found, or why not is said", () => {
  const found = find(gameTask());
  assert.ok(typeof found !== "string");
  assert.equal(found.climb, GAME_TASK + CLIMB_AT);
  assert.equal(found.ground, 0x09d1a060);
  assert.deepEqual(
    found.calls.map(({ call, target, site }) => [call, target, site]),
    [
      [GAME_TASK + AT + AFTER_CALL, ROUTINE, "rf_auto_climb_site"],
      [GAME_TASK + 0xb00, GAME_TASK + CHECK, "rf_auto_climb_input"],
      [GAME_TASK + 0xb40, GAME_TASK + CHECK, undefined],
      [GAME_TASK + 0xb80, GAME_TASK + CHECK, undefined],
    ],
  );
  const broken: [string, (file: Buffer) => void][] = [
    ["no ○ test", (f) => f.writeUInt32LE(0, AT)],
    ["another button's", (f) => f.writeUInt32LE(0x8e220480, AT + 8)],
    ["no call after it", (f) => f.writeUInt32LE(0, AT + AFTER_CALL)],
    ["another argument", (f) => f.writeUInt32LE(0, AT + AFTER_CALL - 4)],
    ["another second argument", (f) => f.writeUInt32LE(0, AT + AFTER_CALL + 4)],
    ["no look for a ledge", (f) => f.writeUInt32LE(0, CLIMB_AT + LOOK_CALL)],
    ["no climb in the file", (f) => f.writeUInt32LE(jal(CLIMB), AT + CLIMB_CALL)],
    ["another collision, high", (f) => f.writeUInt32LE(0x3c0309d2, LOOK_AT + GROUND_LUI)],
    ["another collision, low", (f) => f.writeUInt32LE(0x8c45a060, LOOK_AT + GROUND_LW)],
    ["no input check", (f) => f.writeUInt32LE(0, CHECK + 16)],
    ["two input checks", (f) => f.copy(f, 0xc00, CHECK, CHECK + 0x20)],
    ["a call of it short", (f) => f.writeUInt32LE(0, 0xb40)],
    ["a call of it more", (f) => f.writeUInt32LE(jal(GAME_TASK + CHECK), 0xbc0)],
    ["twice", (f) => f.copy(f, 0x800, AT, AT + 0x100)],
  ];
  for (const [what, damage] of broken) {
    const file = gameTask();
    damage(file);
    assert.equal(find(file), "this game's climbing code doesn't match", what);
  }
  assert.equal(typeof find(gameTask().subarray(0, AT + AFTER_CALL)), "string", "cut short");
});

test("the disc's mode goes to the blob, and the report says only what it starts with", () => {
  for (const [mode, value, starts] of [
    ["off", 1, /^Only ○ climbs/],
    ["dash", 2, /^Dashing into/],
    ["run", 3, /^Running or dashing into/],
  ] as const) {
    const part = autoClimb.prepare({
      game: { gameTask: overlayOf(gameTask(), GAME_TASK) },
      settings: { ...defaultWhetstoneSettings(), "hunter.autoClimb": mode },
    } as unknown as Parameters<typeof autoClimb.prepare>[0]);
    assert.ok(typeof part !== "string");
    assert.equal(part.externs.rf_auto_climb_mode, value);
    assert.match(part.report!.notes[0]!, starts);
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the climb is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findAutoClimb(game.gameTask);
    assert.ok(typeof found !== "string", String(found));
    if (region === "EU") {
      assert.equal(found.climb, CLIMB);
      assert.equal(found.ground, 0x09d1a060);
      assert.deepEqual(
        found.calls.map(({ call, target }) => [call, target]),
        [[AFTER, ROUTINE], ...INPUT_AT.map((call) => [call, INPUT])],
      );
    }
  });
}
