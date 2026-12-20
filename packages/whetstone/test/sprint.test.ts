import assert from "node:assert/strict";
import { test } from "node:test";
import { sprintObjects } from "../src/patches/sprint.js";
import { GAME_TASK, HUNTER, bootBlob, spawnRecords } from "./game.js";

const UNITS_GLOBAL = 0x08a10000;
const MONSTERS_GLOBAL = 0x08a10008;
const UNITS = 0x09b40000;
const MANAGER = 0x09b60000;
const CHUNKS = 0x09bb89b0;
const PAD = 0x08a10100;
const CAPTURE = { rf_quest: 0x08a1000c, rf_spawn_record: 0x0886d000 };
const OTHER_HUNTER = 0x090b8000;
const MONSTER = 0x090bdfd0;

/** Fields (blob/game.h, blob/sprint.c). */
const UNIT = {
  flags: 0x4,
  hunterIndex: 0x1e6,
  type: 0x1e8,
  kind: 0x1e9,
  hp: 0x2e4,
  group: 0x298,
  action: 0x299,
  area: 0x29a,
  motion: 0x324,
  start: 0x32c,
  blend: 0x334,
  motionFlags: 0x614,
  speed: 0x69c,
  engaged: 0x503,
} as const;
const LOAD_BITS = 0x180;
const ONE = 0x3f800000;
const FAST = 0x3f933333; // 1.15f
const KUTKU = 6;
const VELOCIPREY = 16;
const LAO_SHAN = 7;
const COMRADE = 12;
const AREA = 3;

/** A world with the local hunter in unit slot 0, in a quest or in town. */
function world({ quest = true, capture = false } = {}) {
  const g = bootBlob({
    objects: sprintObjects(),
    externs: {
      rf_sprint_units: UNITS_GLOBAL,
      rf_monsters: MONSTERS_GLOBAL,
      rf_game_task: GAME_TASK,
      rf_em_chunks: CHUNKS,
      ...(capture ? CAPTURE : {}),
    },
  });
  const { cpu } = g;
  g.init();
  cpu.setU32(UNITS_GLOBAL, UNITS);
  cpu.setU32(UNITS + 0xc, HUNTER);
  cpu.setU32(MONSTERS_GLOBAL, MANAGER);
  if (quest) cpu.write(GAME_TASK + 0x20, Buffer.from("game_task.ovl"));
  // Kut-Ku and Lao-Shan Lung have stat sets (large); Velociprey none.
  cpu.setU8(CHUNKS + KUTKU * 0x1d0 + 0x14f, 3);
  cpu.setU8(CHUNKS + LAO_SHAN * 0x1d0 + 0x14f, 3);
  const record = capture ? spawnRecords(cpu, CAPTURE) : () => {};
  for (const h of [HUNTER, OTHER_HUNTER]) {
    cpu.setU16(h + UNIT.area, AREA);
    cpu.setU32(h + UNIT.speed, ONE);
  }
  cpu.setU16(OTHER_HUNTER + UNIT.hunterIndex, 1);
  /** `h` doing group 0's `action` with `motion` playing. */
  const doing = (h: number, action: number, motion: number) => {
    cpu.setU8(h + UNIT.group, 0);
    cpu.setU8(h + UNIT.action, action);
    cpu.setU16(h + UNIT.motion, motion);
    cpu.setU16(h + UNIT.motion + 2, motion + 100);
    cpu.setU16(h + UNIT.start, 0);
    cpu.setU32(h + UNIT.motionFlags, LOAD_BITS | 1);
  };
  /** A monster of `type` in slot 0 of the manager, in `area`, engaged with `engaged`'s bits. */
  const monster = (type: number, engaged: number, { area = AREA, hp = 500, active = 1 } = {}) => {
    cpu.setU32(MANAGER + 0x1220, MONSTER);
    cpu.setU8(MONSTER + UNIT.flags, active);
    cpu.setU8(MONSTER + UNIT.type, type);
    cpu.setU8(MONSTER + UNIT.kind, 1);
    cpu.setU16(MONSTER + UNIT.area, area);
    cpu.setU16(MONSTER + UNIT.hp, hp);
    cpu.setU8(MONSTER + UNIT.engaged, engaged);
  };
  /** One frame of the pad hook. */
  const frame = () => g.hook(2, PAD);
  const motion = (h = HUNTER) => [cpu.u16(h + UNIT.motion), cpu.u16(h + UNIT.motion + 2)];
  const speed = (h = HUNTER) => cpu.u32(h + UNIT.speed) >>> 0;
  return { cpu, record, doing, monster, frame, motion, speed };
}

test("a calm run in a quest becomes the sprint, faster", () => {
  const w = world();
  w.doing(HUNTER, 1, 3);
  w.frame();
  assert.deepEqual(w.motion(), [38, 138]);
  assert.equal(w.speed(), FAST);
  assert.equal(w.cpu.u16(HUNTER + UNIT.start), 0);
  assert.equal(w.cpu.u16(HUNTER + UNIT.blend), 8);
  assert.equal(w.cpu.u32(HUNTER + UNIT.motionFlags) & LOAD_BITS, 0);
});

test("the run after putting the weapon away (action 36) sprints too", () => {
  const w = world();
  w.doing(HUNTER, 36, 3);
  w.frame();
  assert.deepEqual(w.motion(), [38, 138]);
});

test("a sprint keeps its motion and gets its speed back if the game set it to 1.0", () => {
  const w = world();
  w.doing(HUNTER, 1, 38);
  w.cpu.setU16(HUNTER + UNIT.start, 12);
  w.frame();
  assert.equal(w.speed(), FAST);
  assert.equal(w.cpu.u16(HUNTER + UNIT.start), 12);
  assert.equal(w.cpu.u32(HUNTER + UNIT.motionFlags) & LOAD_BITS, LOAD_BITS);
});

test("a large monster engaged with the hunter in their area keeps the run", () => {
  const w = world();
  w.monster(KUTKU, 1);
  w.doing(HUNTER, 1, 3);
  w.frame();
  assert.deepEqual(w.motion(), [3, 103]);
  assert.equal(w.speed(), ONE);
});

test("the moment one engages, the sprint goes back to the run's loop at its speed", () => {
  const w = world();
  w.doing(HUNTER, 1, 3);
  w.frame();
  w.monster(KUTKU, 1);
  w.frame();
  assert.deepEqual(w.motion(), [3, 103]);
  assert.equal(w.cpu.u16(HUNTER + UNIT.start), 30);
  assert.equal(w.speed(), ONE);
});

test("monsters that aren't a fight for this hunter leave the sprint", () => {
  const cases: [string, (w: ReturnType<typeof world>) => void][] = [
    ["engaged with another hunter", (w) => w.monster(KUTKU, 2)],
    ["in another area", (w) => w.monster(KUTKU, 1, { area: AREA + 1 })],
    ["not active", (w) => w.monster(KUTKU, 1, { active: 0 })],
    ["dead", (w) => w.monster(KUTKU, 1, { hp: 0 })],
    ["small", (w) => w.monster(VELOCIPREY, 1)],
    ["no manager", (w) => w.cpu.setU32(MONSTERS_GLOBAL, 0)],
  ];
  for (const [what, set] of cases) {
    const w = world();
    set(w);
    w.doing(HUNTER, 1, 3);
    w.frame();
    assert.deepEqual(w.motion(), [38, 138], what);
  }
});

test("a captured monster isn't a fight", () => {
  const w = world({ capture: true });
  w.monster(KUTKU, 1);
  w.record(MONSTER, 8);
  w.doing(HUNTER, 1, 3);
  w.frame();
  assert.deepEqual(w.motion(), [38, 138]);
  const caught = world({ capture: true });
  caught.monster(KUTKU, 1);
  caught.record(MONSTER, 1);
  caught.doing(HUNTER, 1, 3);
  caught.frame();
  assert.deepEqual(caught.motion(), [3, 103]);
});

test("a siege monster in the area is always a fight", () => {
  const w = world();
  w.monster(LAO_SHAN, 0);
  w.doing(HUNTER, 1, 3);
  w.frame();
  assert.deepEqual(w.motion(), [3, 103]);
});

test("other actions and motions are left alone", () => {
  const cases: [string, number, number, number][] = [
    ["the dash", 0, 31, 3],
    ["another action", 0, 2, 3],
    ["another group", 1, 1, 3],
    ["another motion", 0, 1, 5],
  ];
  for (const [what, group, action, motion] of cases) {
    const w = world();
    w.doing(HUNTER, action, motion);
    w.cpu.setU8(HUNTER + UNIT.group, group);
    w.frame();
    assert.deepEqual(w.motion(), [motion, motion + 100], what);
    assert.equal(w.speed(), ONE, what);
  }
});

test("a Comrade or a monster in a hunter's slot is left alone", () => {
  for (const [type, kind] of [
    [COMRADE, 0],
    [KUTKU, 1],
  ]) {
    const w = world();
    w.doing(HUNTER, 1, 3);
    w.cpu.setU8(HUNTER + UNIT.type, type!);
    w.cpu.setU8(HUNTER + UNIT.kind, kind!);
    w.frame();
    assert.deepEqual(w.motion(), [3, 103]);
  }
});

test("every hunter in a quest sprints by their own engagement", () => {
  const w = world();
  w.cpu.setU32(UNITS + 0x10, OTHER_HUNTER);
  w.monster(KUTKU, 1); // engaged with player 0 only
  w.doing(HUNTER, 1, 3);
  w.doing(OTHER_HUNTER, 1, 3);
  w.frame();
  assert.deepEqual(w.motion(HUNTER), [3, 103]);
  assert.deepEqual(w.motion(OTHER_HUNTER), [38, 138]);
});

test("no unit manager, or an empty slot, does nothing", () => {
  const w = world();
  w.doing(HUNTER, 1, 3);
  w.cpu.setU32(UNITS + 0xc, 0);
  w.frame();
  assert.deepEqual(w.motion(), [3, 103]);
  w.cpu.setU32(UNITS_GLOBAL, 0);
  w.frame();
  assert.deepEqual(w.motion(), [3, 103]);
});

test("in town nothing changes", () => {
  const w = world({ quest: false });
  w.doing(HUNTER, 1, 3);
  w.frame();
  assert.deepEqual(w.motion(), [3, 103]);
  assert.equal(w.speed(), ONE);
});
