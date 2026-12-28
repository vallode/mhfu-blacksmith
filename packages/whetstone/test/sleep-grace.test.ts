import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { SLEEP_GRACE_OBJECTS } from "../src/blob/sleep-grace-object.js";
import { HUD, HUNTER, SAVE, bootBlob } from "./game.js";

const GAME_TASK = 0x09a5f200;
const MANAGER = 0x09c10f20;
const MONSTERS = 0x09c121b0;
const MONSTER = 0x090bdfd0;
const HIT = 0x09a12100;
const ATTACK = 0x09a12200;
const BOX = 0x09a12300;
const CHUNKS = 0x09bb89b0;
const SHOCK = CHUNKS + 6 * 0x1d0 + 0x14c; // how long a shock trap holds the species
const HP = 1000;
const PAUSE = MONSTER + 0x4c0;
const QUIET = 120;

function setup({ asleep = true, pause = 30, here = 1, hp = HP } = {}) {
  const g = bootBlob({
    objects: decodeObjects(SLEEP_GRACE_OBJECTS),
    externs: { rf_game_task: GAME_TASK, rf_monsters: MONSTERS, rf_em_chunks: CHUNKS },
  });
  const { cpu } = g;
  cpu.write(GAME_TASK + 0x20, Buffer.from("game_task.ovl\0"));
  cpu.setU32(MONSTERS, MANAGER);
  cpu.setU32(MANAGER + 0x1220, MONSTER);
  cpu.setU16(MONSTER + 0x2e4, hp);
  cpu.setU16(MONSTER + 0x41e, HP);
  cpu.setU32(MONSTER + 0x384, 0x3f000000); // defense: half
  cpu.setU8(MONSTER + 0x6db, here);
  cpu.setU8(MONSTER + 0x1e8, 6);
  const sleep = (count = 30) => {
    cpu.setU8(MONSTER + 0x521, 2);
    cpu.setU8(PAUSE, count);
  };
  if (asleep) sleep(pause);
  g.init();
  /** The game's frames: the monster's update takes one off the count, then the blob's frame. */
  const frames = (n = 1) => {
    for (let k = 0; k < n; k++) {
      cpu.setU8(PAUSE, Math.max(0, cpu.u8(PAUSE) - 1));
      for (let p = 0; p < 8; p++) cpu.setU16(MONSTER + 0x3b8 + p * 2, 0);
      cpu.call(g.symbol("rf_hook0"), [HUD]);
    }
  };
  /** A hit of `damage` before defense, half of which it takes. */
  const hit = (damage: number, { reaction = 0, flags = 0 } = {}) => {
    cpu.setU8(ATTACK + 0x1f, reaction);
    cpu.setU16(ATTACK + 0x28, flags);
    cpu.setU16(BOX + 6, 1);
    cpu.setU16(MONSTER + 0x3ba, cpu.u16(MONSTER + 0x3ba) + damage);
    [MONSTER, ATTACK, HUNTER, BOX, 0, damage, 0, 0].forEach((v, k) => cpu.setU32(HIT + k * 4, v));
    cpu.call(g.symbol("rf_hook7"), [HIT]);
  };
  /** Whether the next hit would find it held asleep: the count is up after its update. */
  const held = () => cpu.u8(PAUSE) - 1 > 0;
  return { cpu, frames, hit, held, sleep, symbol: g.symbol };
}

test("a monster put to sleep is held asleep past the game's 30 frames, until 4 seconds without a hit", () => {
  const { frames, held } = setup();
  frames(60);
  assert.ok(held());
  frames(QUIET - 60);
  assert.ok(held());
  frames(4);
  assert.ok(!held());
  frames(100);
  assert.ok(!held(), "and it doesn't start again");
});

test("each hit starts the 4 seconds again, one of no damage too", () => {
  const { frames, hit, held } = setup();
  frames(100);
  hit(10);
  frames(100);
  hit(0, { flags: 1 }); // a Sleep S shot
  frames(100);
  assert.ok(held());
  frames(24);
  assert.ok(!held());
});

test("hits worth a tenth of its health, after defense, use the grace up; the last is slept through", () => {
  const { cpu, frames, hit, held } = setup();
  frames(40);
  hit(198); // 99 of 100
  frames();
  assert.ok(held());
  hit(2);
  assert.ok(cpu.u8(PAUSE) > 0, "this hit doesn't wake it");
  frames(4);
  assert.ok(!held());
});

test("a trap or a tranquilizer ends it at once, so a capture works", () => {
  for (const attack of [{ reaction: 8 }, { reaction: 9 }, { reaction: 0xc }, { flags: 8 }]) {
    const { cpu, frames, hit, held } = setup();
    frames(40);
    hit(0, attack);
    assert.equal(cpu.u8(PAUSE), 0);
    frames(2);
    assert.ok(!held());
  }
});

test("a trap that can't catch it neither ends the grace nor keeps it going", () => {
  const cases: [string, number, number, number][] = [
    ["a pitfall it lies in", MONSTER + 0x5f0, 5, 8],
    ["the pitfall's other reaction", MONSTER + 0x5f0, 5, 0xc],
    ["a shock trap, in a pitfall", MONSTER + 0x5f0, 5, 9],
    ["a shock trap it lies in", MONSTER + 0x5f2, 5, 9],
    ["a shock trap it's immune to", SHOCK, 0xff, 9],
  ];
  for (const [name, at, value, reaction] of cases) {
    const { cpu, frames, hit, held } = setup();
    cpu.setU8(at, value);
    frames(40);
    for (let k = 0; k < 40; k++) {
      hit(0, { reaction });
      frames();
    }
    assert.ok(held(), `${name}: held`);
    for (let k = 0; k < 44; k++) {
      hit(0, { reaction });
      frames();
    }
    assert.ok(!held(), `${name}: over after 4 seconds`);
  }
});

test("a pitfall catches one in a shock trap, as in the game", () => {
  const { cpu, frames, hit } = setup();
  cpu.setU8(MONSTER + 0x5f2, 5);
  frames(40);
  hit(0, { reaction: 8 });
  assert.equal(cpu.u8(PAUSE), 0);
});

test("in the game's own 30 frames a trap or tranquilizer is thrown away, and the grace goes on", () => {
  for (const attack of [{ reaction: 8 }, { reaction: 9 }, { flags: 8 }]) {
    const { cpu, frames, hit, held } = setup();
    frames(10);
    hit(0, attack);
    assert.equal(cpu.u8(PAUSE), 20);
    frames(60);
    assert.ok(held());
  }
});

test("a killing hit kills, but not within the game's own 30 frames", () => {
  const late = setup({ hp: 20 });
  late.frames(40);
  late.hit(38);
  assert.ok(late.cpu.u8(PAUSE) > 0, "19 of 20 doesn't");
  late.hit(2);
  assert.equal(late.cpu.u8(PAUSE), 0);
  const early = setup({ hp: 20 });
  early.frames(5);
  early.hit(40);
  assert.equal(early.cpu.u8(PAUSE), 25);
  early.frames(40);
  assert.ok(early.held(), "and it sleeps on");
});

test("a killing hit in the same frame as the one that uses the grace up kills too", () => {
  const g = setup({ hp: 200 });
  g.frames(40);
  g.hit(210);
  assert.ok(g.cpu.u8(PAUSE) > 0);
  g.hit(400);
  assert.equal(g.cpu.u8(PAUSE), 0);
  // And in the frames after it, while the count it was held at runs down.
  const next = setup({ hp: 200 });
  next.frames(40);
  next.hit(210);
  next.frames();
  assert.ok(next.cpu.u8(PAUSE) > 0);
  next.hit(400);
  assert.equal(next.cpu.u8(PAUSE), 0);
});

test("one awake, already long asleep, or run by another console is left alone", () => {
  for (const state of [{ asleep: false }, { pause: 0 }]) {
    const { cpu, frames } = setup(state);
    frames(5);
    assert.equal(cpu.u8(PAUSE), 0);
  }
  const away = setup({ here: 0 });
  away.frames(40);
  assert.equal(away.cpu.u8(PAUSE), 0);
});

test("where another console runs it, its hits aren't tripled during the grace, and the monster is only read", () => {
  const setupAway = () => {
    const q = setup({ here: 0 });
    const { cpu, symbol } = q;
    cpu.setU8(MONSTER + 0x3cf, 2);
    /** What the runtime works out for a hit of this power, which stops before its damage here. */
    const elsewhere = (power: number, { flags = 0 } = {}) => {
      const one = 0x3f800000;
      cpu.setU8(ATTACK + 0x1e, power);
      cpu.setU8(ATTACK + 0x1f, 0);
      cpu.setU16(ATTACK + 0x28, flags);
      [MONSTER, ATTACK, HUNTER, BOX, 0, 0, 0, 0, 0, one, one, 0].forEach((v, k) =>
        cpu.setU32(HIT + k * 4, v),
      );
      cpu.call(symbol("rf_hook16"), [HIT]);
      return cpu.u32(HIT + 20);
    };
    return { ...q, elsewhere };
  };
  const used = setupAway();
  used.frames(40);
  assert.equal(used.cpu.u8(PAUSE), 0, "the game's count has run out here");
  assert.equal(used.elsewhere(100), 100); // 50 of 100, after defense
  used.frames(100);
  const paused = () => used.cpu.call(used.symbol("rf_sleeps_through"), [MONSTER]) as number;
  assert.equal(used.elsewhere(100), 100, "the first hit started the 4 seconds again");
  assert.equal(
    paused(),
    1,
    "the hit that uses it up builds no status, for those that read it after",
  );
  assert.equal(used.cpu.u8(PAUSE), 0);
  used.frames();
  assert.equal(paused(), 0);
  assert.equal(used.elsewhere(100), 300, "used up: the next is tripled");

  const quiet = setupAway();
  quiet.frames(QUIET + 1);
  assert.equal(quiet.elsewhere(10), 30, "and after 4 seconds without a hit");

  const caught = setupAway();
  caught.frames(40);
  caught.elsewhere(0, { flags: 8 });
  assert.equal(caught.elsewhere(10), 30, "and after a tranquilizer");
});

test("a monster put to sleep again has its grace again", () => {
  const { cpu, frames, hit, held, sleep } = setup();
  frames(40);
  hit(400);
  frames(4);
  assert.ok(!held());
  cpu.setU8(MONSTER + 0x521, 0); // it wakes
  frames(10);
  sleep();
  frames(60);
  assert.ok(held());
});

test("no time passes while the game is paused", () => {
  const { cpu, frames, held } = setup();
  frames(100);
  cpu.setU8(SAVE + 0x6af1a, 1);
  for (let k = 0; k < 200; k++) {
    cpu.setU8(PAUSE, 3); // the monster's update doesn't run
    frames();
  }
  cpu.setU8(SAVE + 0x6af1a, 0);
  cpu.setU8(PAUSE, 3);
  frames(10);
  assert.ok(held());
});
