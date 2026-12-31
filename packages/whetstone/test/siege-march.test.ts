import assert from "node:assert/strict";
import { test } from "node:test";
import { SIEGE_MARCH_OBJECTS } from "../src/blob/siege-march-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { PatchableImage } from "../src/disc/image.js";
import { codeSegment } from "../src/patches/mips.js";
import { loadGame } from "../src/game/load.js";
import { tailSpeedProblem } from "../src/patches/aggression.js";
import { findPlateExterns } from "../src/patches/monster-hp.js";
import { HUD, bootBlob } from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

const GAME_TASK = 0x09a5f200;
const MANAGER_GLOBAL = 0x08a62c80;
const MANAGER = 0x09b60000;
const PLAYERS_GLOBAL = 0x08a62c84;
const PLAYERS = 0x09b61000;
const UNIT = 0x088dcebc;
const HUNTERS = [0x09b30000, 0x09b32000, 0x09b34000, 0x09b36000];
const MONSTER = 0x09b40000;
const BONUS = MONSTER + 0x769;
const RATE = MONSTER + 0x4b0;
/** Its four animations: the frame each is at, and its speed at the monster's last update (f32s). */
const FRAMES = [0x90, 0xd0, 0x110, 0x150].map((at) => MONSTER + at);
const LAO = 7;
const START = 14;
const LAST = 12;

const bits = (f: number) => {
  const buf = Buffer.alloc(4);
  buf.writeFloatLE(f);
  return buf.readUInt32LE();
};

/** Lao-Shan Lung in area 30, slot 0; one hunter, where the quest starts. */
function world({ species = LAO, area = 30, hunters = [START] } = {}) {
  const g = bootBlob({
    objects: decodeObjects(SIEGE_MARCH_OBJECTS),
    externs: {
      rf_game_task: GAME_TASK,
      rf_monsters: MANAGER_GLOBAL,
      rf_party_players: PLAYERS_GLOBAL,
      rf_party_unit: UNIT,
    },
  });
  const { cpu } = g;
  // unit(players, place): a place's unit, or 0.
  const units = new Map<number, number>();
  cpu.native.set(UNIT, (c) => {
    assert.equal(c.reg[4]! >>> 0, PLAYERS);
    return units.get(c.reg[5]!) ?? 0;
  });
  const load = (on: boolean) => {
    cpu.setU32(GAME_TASK + 0x20, on ? 0x656d6167 : 0);
    cpu.setU32(GAME_TASK + 0x24, on ? 0x7361745f : 0);
  };
  load(true);
  cpu.setU32(MANAGER_GLOBAL, MANAGER);
  cpu.setU32(PLAYERS_GLOBAL, PLAYERS);
  cpu.setU32(MANAGER + 0x1220, MONSTER);
  cpu.setU8(MONSTER + 0x4, 1);
  cpu.setU8(MONSTER + 0x1e8, species);
  cpu.setU16(MONSTER + 0x2e4, 18666);
  cpu.setU32(RATE, bits(1));
  const animation = (frame: number, speed = 2) => {
    for (const at of FRAMES) {
      cpu.setU32(at, bits(frame));
      cpu.setU32(at + 4, bits(speed));
    }
  };
  animation(50);
  cpu.setU16(MONSTER + 0xbc, 3);
  cpu.setU8(MONSTER + 0x1d5, 1);
  const go = (at: number) => cpu.setU16(MONSTER + 0x29a, at);
  go(area);
  const hunter = (place: number, at: number, active = 1) => {
    units.set(place, HUNTERS[place]!);
    cpu.setU8(HUNTERS[place]! + 0x4, active);
    cpu.setU16(HUNTERS[place]! + 0x29a, at);
  };
  hunters.forEach((at, place) => hunter(place, at));
  g.init();
  /** A quest frame; gives the monster's speed bonus after it. */
  const frame = () => {
    cpu.call(g.symbol("rf_hook0"), [HUD]);
    return cpu.u8(BONUS);
  };
  /** A frame of any task: the pad read. */
  const pad = () => cpu.call(g.symbol("rf_hook2"), [0]);
  const frames = () =>
    FRAMES.map((at) => {
      const buf = Buffer.alloc(4);
      buf.writeUInt32LE(cpu.u32(at) >>> 0);
      return buf.readFloatLE();
    });
  return { cpu, units, load, go, hunter, frame, pad, animation, frames };
}

test("each siege monster goes twice as fast with no hunter in its area", () => {
  for (const species of [LAO, 50, 55]) assert.equal(world({ species }).frame(), 100, `${species}`);
});

test("in every area of the march but the last", () => {
  for (const area of [30, 28, 11]) assert.equal(world({ area }).frame(), 100, `${area}`);
  assert.equal(world({ area: START, hunters: [30] }).frame(), 100);
  for (const area of [LAST, 31, 176]) assert.equal(world({ area }).frame(), 0, `${area}`);
});

test("other monsters are left alone, Yama Tsukami too", () => {
  for (const species of [1, 58]) assert.equal(world({ species }).frame(), 0, `${species}`);
});

test("a dead or inactive one is left alone", () => {
  const dead = world();
  dead.cpu.setU16(MONSTER + 0x2e4, 0);
  assert.equal(dead.frame(), 0);
  const inactive = world();
  inactive.cpu.setU8(MONSTER + 0x4, 0);
  assert.equal(inactive.frame(), 0);
});

test("any hunter of the party in its area keeps the game's pace", () => {
  for (let place = 0; place < 4; place++) {
    const hunters = [START, START, START, START];
    hunters[place] = 30;
    assert.equal(world({ hunters }).frame(), 0, `place ${place}`);
  }
});

test("a place whose unit isn't active doesn't count", () => {
  const w = world();
  w.hunter(1, 30, 0);
  assert.equal(w.frame(), 100);
});

test("with no party to read, nothing changes", () => {
  assert.equal(world({ hunters: [] }).frame(), 0);
  const w = world();
  w.cpu.setU32(PLAYERS_GLOBAL, 0);
  assert.equal(w.frame(), 0);
});

test("the frame a hunter comes in its own speed is back, and again faster once they leave", () => {
  const w = world();
  w.cpu.setU8(BONUS, 20);
  assert.equal(w.frame(), 100);
  assert.equal(w.frame(), 100);
  w.hunter(0, 30);
  assert.equal(w.frame(), 20);
  w.hunter(0, START);
  assert.equal(w.frame(), 100);
});

test("reaching the last area, or dying on the way, gives its speed back", () => {
  const arrives = world({ area: 11 });
  arrives.frame();
  arrives.go(LAST);
  assert.equal(arrives.frame(), 0);
  const dies = world();
  dies.frame();
  dies.cpu.setU16(MONSTER + 0x2e4, 0);
  assert.equal(dies.frame(), 0);
});

test("a speed the game sets meanwhile is the one that goes back", () => {
  const w = world();
  w.frame();
  w.cpu.setU8(BONUS, 30);
  assert.equal(w.frame(), 100);
  w.hunter(0, 30);
  assert.equal(w.frame(), 30);
});

test("one the game set on the frame a hunter comes stays", () => {
  const w = world();
  w.frame();
  w.cpu.setU8(BONUS, 30);
  w.hunter(0, 30);
  assert.equal(w.frame(), 30);
});

test("a speed above it stays", () => {
  const w = world();
  w.cpu.setU8(BONUS, 150);
  assert.equal(w.frame(), 150);
  w.hunter(0, 30);
  assert.equal(w.frame(), 150);
});

test("an empty slot, no manager, a bad pointer or no quest: nothing happens", () => {
  for (const change of [
    (w: ReturnType<typeof world>) => w.cpu.setU32(MANAGER + 0x1220, 0),
    (w: ReturnType<typeof world>) => w.cpu.setU32(MANAGER + 0x1220, 0x1234),
    (w: ReturnType<typeof world>) => w.cpu.setU32(MANAGER_GLOBAL, 0),
    (w: ReturnType<typeof world>) => w.load(false),
  ]) {
    const w = world();
    change(w);
    assert.equal(w.frame(), 0);
  }
});

/**
 * Each tick the move's action looks for its moments from the frame it's at to
 * a step ahead, the animation is stepped by the speed the bonus makes, and the
 * move's attacks look the same way.
 */
test("no moment of a move is lost as its pace changes, and once only for its attacks as it's raised, its action as it slows", () => {
  const w = world();
  w.animation(0);
  const read = (at: number) => {
    const buf = Buffer.alloc(4);
    buf.writeUInt32LE(w.cpu.u32(at) >>> 0);
    return buf.readFloatLE();
  };
  const seen = { action: 0, attack: 2 };
  let raised = 0;
  let slowed = 0;
  for (let k = 0; k < 60; k++) {
    const before = w.frames()[0]!;
    assert.ok(before <= seen.action, `the action's look ${k}`);
    if (slowed) assert.equal(before, seen.action);
    seen.action = before + read(FRAMES[0]! + 4);
    const speed = (2 * (100 + w.cpu.u8(BONUS))) / 100;
    const at = before + speed;
    w.animation(at, speed);
    assert.ok(at <= seen.attack, `the attacks' look ${k}`);
    if (raised) assert.equal(at, seen.attack);
    seen.attack = at + speed;
    if (k % 7 === 3) w.hunter(0, 30);
    if (k % 7 === 6) w.hunter(0, START);
    const was = w.cpu.u8(BONUS);
    const now = w.frame();
    raised = now > was ? 1 : 0;
    slowed = now < was ? 1 : slowed && now === was ? 1 : 0;
  }
  assert.ok(seen.attack > 150);
});

test("its animations go back by the step it gains, and stay as it slows", () => {
  const w = world();
  w.cpu.setU8(BONUS, 50);
  w.cpu.setU32(RATE, bits(2));
  w.animation(50, 6);
  assert.equal(w.frame(), 100);
  assert.deepEqual(w.frames(), [48, 48, 48, 48]);
  assert.equal(w.frame(), 100);
  assert.deepEqual(w.frames(), [48, 48, 48, 48], "once");
  w.animation(56, 8);
  w.hunter(0, 30);
  assert.equal(w.frame(), 50);
  assert.deepEqual(w.frames(), [56, 56, 56, 56]);
});

test("a move too young to go back in waits; an animation it isn't using stays at 0", () => {
  const w = world();
  w.animation(0);
  assert.equal(w.frame(), 0);
  w.animation(2);
  w.cpu.setU32(FRAMES[3]!, 0);
  assert.equal(w.frame(), 100);
  assert.deepEqual(w.frames(), [0, 0, 0, 0]);
});

test("a hunter who comes as its walk starts over gets its own speed at once", () => {
  const w = world();
  w.cpu.setU8(BONUS, 20);
  assert.equal(w.frame(), 100);
  w.animation(0, 4);
  w.hunter(0, 30);
  assert.equal(w.frame(), 20);
  assert.equal(w.frame(), 20);
});

test("a motion's first step is the game's own, alone or not", () => {
  // The last motion is over (+0xBC: not playing, not a loop), blends into the next (+0xBE), or
  // is still on as a new action, yet to start its own, was picked (+0x1D5, its step).
  for (const [state, blends, step] of [
    [4, 0, 1],
    [7, 1, 1],
    [7, 0, 0],
  ] as const) {
    for (const area of [START, 30]) {
      const w = world();
      w.cpu.setU8(BONUS, 20);
      assert.equal(w.frame(), 100);
      w.hunter(0, area);
      w.animation(60, 4);
      w.cpu.setU16(MONSTER + 0xbc, state);
      w.cpu.setU8(MONSTER + 0xbe, blends);
      w.cpu.setU8(MONSTER + 0x1d5, step);
      assert.equal(w.frame(), 20);
      assert.equal(w.frame(), 20);
      assert.deepEqual(w.frames(), [60, 60, 60, 60]);
      w.cpu.setU16(MONSTER + 0xbc, 7);
      w.cpu.setU8(MONSTER + 0xbe, 0);
      w.cpu.setU8(MONSTER + 0x1d5, 1);
      w.animation(2.4, 2.4);
      w.frame();
      w.animation(4.8, 2.4);
      assert.equal(w.frame(), area === START ? 100 : 20);
    }
  }
});

test("its animations are left alone when its bonus is", () => {
  const w = world({ hunters: [30] });
  w.frame();
  assert.deepEqual(w.frames(), [50, 50, 50, 50]);
  const faster = world();
  faster.cpu.setU8(BONUS, 150);
  faster.frame();
  assert.deepEqual(faster.frames(), [50, 50, 50, 50]);
});

test("a pad read during the quest forgets nothing", () => {
  const w = world();
  w.cpu.setU8(BONUS, 20);
  w.frame();
  w.pad();
  w.hunter(0, 30);
  assert.equal(w.frame(), 20);
});

test("another monster in the same slot isn't given the last one's speed", () => {
  const w = world();
  w.cpu.setU8(BONUS, 20);
  w.frame();
  // The quest ends as it marches. The village has no quest frames, only pad reads; the next
  // quest's monster is made in the same place, with 100 of its own.
  w.load(false);
  w.pad();
  w.load(true);
  w.hunter(0, 30);
  w.cpu.setU8(BONUS, 100);
  assert.equal(w.frame(), 100);
});

for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  test(`${region}: its party lookup and speed code are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const { eboot, gameTask } = await loadGame(source, new PatchableImage(source).iso);
    assert.ok(findPlateExterns(eboot!, codeSegment(eboot!)!).rf_party_unit);
    assert.equal(tailSpeedProblem(gameTask.ovl.reader.buf), null);
  });
}
