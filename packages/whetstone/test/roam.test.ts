import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeMaps, roamObjects } from "../src/patches/roam.js";
import type { LoadedQuest } from "../src/game/load.js";
import { bootBlob } from "./game.js";

const ARG = 0x09900000;
const SAVE = 0x09a00000;
const MANAGER = 0x09a10000;
const LISTS = 0x09a20000;
const TABLES = 0x09a30000;
const ROOT = 0x09a40000;
const MONSTER = 0x090bdfd0;
const EXTERNS = {
  rf_game_task: 0x09a5f200,
  rf_em_chunks: 0x09bb89b0,
  rf_roam_stage_manager: 0x09a4f060,
  rf_roam_stage_lists: LISTS,
  rf_roam_save: 0x089cc438,
  rf_roam_night_maps: TABLES,
  rf_roam_stage_times: TABLES + 0x100,
  rf_roam_stage_twins: TABLES + 0x400,
  rf_roam_lookup: 0x09ad1bb8,
  rf_roam_stage_bounds: TABLES + 0x800,
};
/** The ops' functions: the map test, an area test, an area named. */
const MAP_TEST = 0x09ac3cd0;
const AREA_TEST = 0x09abc500;
const GO_TO = 0x09ab8d48;
/** Op 3F, the dig path, and the movement table lookup it and the game call. */
const DIG = 0x09abbc90;
const LOOKUP = EXTERNS.rf_roam_lookup;
const SCRIPT = 0x09d00000;
const SPECIES = 0x09d10000;
const MOVES = SPECIES + 0x100;

const TIGREX = 75;
const LAO = 7;
const SWAMP = 4;
const SNOWY = 11;
const SWAMP_AREAS = [152, 153, 154, 155, 156];
const SNOWY_AREAS = [94, 96, 97, 99, 100];
const DIABLOS = 14;
const DESERT = 3;
const DESERT_AREAS = [141, 142, 143, 145];

function quest({
  map = SWAMP,
  em = TIGREX,
  nativeOnSnowy = true,
  routes = [
    [100, 96, 97],
    [94, 99],
  ],
  moves = [] as number[],
} = {}) {
  const native = Buffer.alloc(96 * 4);
  if (nativeOnSnowy) native.writeUInt32LE(1 << SNOWY, TIGREX * 4);
  const ops = Buffer.alloc(20);
  [MAP_TEST, DIG, AREA_TEST, GO_TO].forEach((fn, k) => ops.writeUInt32LE(fn, k * 4));
  const g = bootBlob({
    objects: roamObjects(),
    externs: EXTERNS,
    data: { rf_roam_ops: ops, rf_roam_native: native },
  });
  const { cpu } = g;
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  // The maps' stage lists: Base Camp first.
  const list = (m: number, stages: number[], at: number) => {
    stages.forEach((s, k) => cpu.setU16(at + k * 2, s));
    cpu.setU32(LISTS + m * 8 - 4, stages.length);
    cpu.setU32(LISTS + m * 8, at);
  };
  list(SWAMP, [151, ...SWAMP_AREAS], LISTS + 0x400);
  list(SNOWY, [98, ...SNOWY_AREAS], LISTS + 0x500);
  list(DESERT, [140, ...DESERT_AREAS], LISTS + 0x600);
  // Each Swamp area's frame: 20000 wide, 16000 deep.
  for (const a of SWAMP_AREAS) {
    cpu.setU32(EXTERNS.rf_roam_stage_bounds + a * 32 + 0x10, 0x469c4000);
    cpu.setU32(EXTERNS.rf_roam_stage_bounds + a * 32 + 0x14, 0x467a0000);
  }
  // The species' movement table, as its data has it: a record per area, 0xFFFF last.
  cpu.setU32(EXTERNS.rf_em_chunks + em * 0x1d0 + 0x158, SPECIES);
  cpu.setU32(SPECIES + 0x18, moves.length ? MOVES : 0);
  [...moves, 0xffff].forEach((a, k) => cpu.setU16(MOVES + k * 8, a));
  for (let m = 0; m < 32; m++) cpu.setU16(TABLES + m * 2, 0xffff);
  for (let s = 0; s < 268; s++) cpu.setU16(EXTERNS.rf_roam_stage_twins + s * 2, 0xffff);
  cpu.setU32(EXTERNS.rf_roam_stage_manager, MANAGER);
  cpu.setU32(MANAGER + 0x284, map);
  cpu.setU32(EXTERNS.rf_roam_save, SAVE);
  cpu.setU8(SAVE + 0x6af10, map);
  cpu.setU8(EXTERNS.rf_em_chunks + TIGREX * 0x1d0 + 0x14f, 1);
  cpu.setU8(EXTERNS.rf_em_chunks + LAO * 0x1d0 + 0x14f, 1);
  cpu.setU8(EXTERNS.rf_em_chunks + DIABLOS * 0x1d0 + 0x14f, 1);
  // The root's route lists, 0 ending each.
  cpu.setU32(ROOT + 0x14, ROOT + 0x100);
  routes.forEach((r, k) => {
    cpu.setU32(ROOT + 0x100 + k * 4, ROOT + 0x200 + k * 0x20);
    [...r, 0].forEach((s, i) => cpu.setU16(ROOT + 0x200 + k * 0x20 + i * 2, s));
  });
  cpu.setU8(MONSTER + 0x1e8, em);
  cpu.setU32(MONSTER + 0x4c8, ROOT);
  cpu.setU16(MONSTER + 0x29a, 154);
  cpu.setU16(MONSTER + 0x53e, 0xffff);
  for (const f of [0x540, 0x504, 0x508, 0x2e0]) cpu.setU16(MONSTER + f, 0xffff);

  const seen: { area: number; map: number }[] = [];
  cpu.native.set(
    MAP_TEST,
    () => (seen.push({ area: cpu.u16(MONSTER + 0x29a), map: cpu.u8(SAVE + 0x6af10) }), 0x1234),
  );
  cpu.native.set(
    AREA_TEST,
    () => (seen.push({ area: cpu.u16(MONSTER + 0x29a), map: cpu.u8(SAVE + 0x6af10) }), 0x1234),
  );
  // Op 3F: it reads `area.hi area.lo speed`, keeps where its script goes on and gives a move script.
  const dug: number[] = [];
  let moveScript = 0;
  cpu.native.set(DIG, () => {
    const pc = cpu.reg[5]! >>> 0;
    dug.push((cpu.u8(pc) << 8) | cpu.u8(pc + 1));
    cpu.setU32(MONSTER + 0x4fc, pc + 3);
    return moveScript || pc + 3;
  });
  const looked: number[] = [];
  cpu.native.set(LOOKUP, () => (looked.push(cpu.reg[5]! >>> 0), 0x1234));
  let named = 97;
  cpu.native.set(GO_TO, () => {
    cpu.setU16(MONSTER + 0x506, 3);
    cpu.setU16(MONSTER + 0x504, named);
    cpu.setU16(MONSTER + 0x508, named);
    return 0x1234;
  });
  g.init(0, SAVE);

  /** The AI's call of `fn` for the monster: whether the blob went round it. */
  const op = (fn: number, arg1 = SCRIPT) => {
    cpu.setU32(ARG, MONSTER);
    cpu.setU32(ARG + 4, arg1);
    cpu.setU32(ARG + 28, fn);
    cpu.setU32(ARG + 32, 0);
    cpu.setU32(ARG + 36, 0);
    seen.length = 0;
    g.hook(8, ARG);
    const handled = cpu.u32(ARG + 32) === 1;
    if (handled && fn !== DIG)
      assert.equal(cpu.u32(ARG + 36), 0x1234, "the game's answer is passed on");
    return handled;
  };
  return {
    cpu,
    op,
    seen,
    g,
    dug,
    looked,
    name: (s: number) => (named = s),
    moveTo: (pc: number) => (moveScript = pc),
  };
}

test("a monster on a map its AI doesn't know tests its own map's areas", () => {
  const q = quest();
  assert.equal(q.op(AREA_TEST), true);
  assert.ok(SNOWY_AREAS.includes(q.seen[0]!.area), "an area of its own map");
  assert.equal(q.seen[0]!.map, SWAMP, "the map is only changed for the map test");
  assert.equal(q.cpu.u16(MONSTER + 0x29a), 154, "its area is back afterwards");
  assert.equal(q.op(MAP_TEST), true);
  assert.equal(q.seen[0]!.map, SNOWY, "the map test sees its own map");
  assert.equal(q.cpu.u8(SAVE + 0x6af10), SWAMP, "and the map is back afterwards");
});

test("a species can be brought to a map it isn't native to, if there are two areas to walk", () => {
  const { cpu, g } = quest();
  const foreign = (em: number, map: number) => cpu.call(g.symbol("rf_roam_foreign"), [em, map]);
  assert.equal(foreign(TIGREX, SWAMP), 1);
  assert.equal(foreign(TIGREX, SNOWY), 0, "its own map");
  cpu.setU32(LISTS + SWAMP * 8 - 4, 2); // the camp and an arena
  assert.equal(foreign(TIGREX, SWAMP), 0);
});

test("a species reaches the maps its AI knows, however few their areas, and any with two to walk", () => {
  const { cpu, g } = quest();
  const reaches = (em: number, map: number) => cpu.call(g.symbol("rf_roam_reaches"), [em, map]);
  assert.equal(reaches(TIGREX, SWAMP), 1);
  assert.equal(reaches(TIGREX, SNOWY), 1);
  for (const map of [SWAMP, SNOWY]) cpu.setU32(LISTS + map * 8 - 4, 2);
  assert.equal(reaches(TIGREX, SWAMP), 0);
  assert.equal(reaches(TIGREX, SNOWY), 1);
});

test("an area its AI names is one of this map's, never the one it's in", () => {
  const q = quest();
  for (const named of SNOWY_AREAS) {
    q.name(named);
    assert.equal(q.op(GO_TO), true);
    const to = q.cpu.u16(MONSTER + 0x504);
    assert.ok(SWAMP_AREAS.includes(to), `${named} became ${to}`);
    assert.notEqual(to, 154);
    assert.equal(q.cpu.u16(MONSTER + 0x508), to);
  }
});

test("each area of this map stands for one of its own", () => {
  const q = quest();
  const seen = new Set<number>();
  for (const area of SWAMP_AREAS) {
    q.cpu.setU16(MONSTER + 0x29a, area);
    q.op(AREA_TEST);
    seen.add(q.seen[0]!.area);
  }
  assert.deepEqual([...seen].sort(), [...SNOWY_AREAS].sort());
});

test("monsters whose AI knows the map are left to the game", () => {
  const cases: [string, Parameters<typeof quest>[0]][] = [
    ["a disc quest puts it there", { map: SNOWY }],
    ["its routes name an area here", { routes: [[100, 96], [155]] }],
    ["it has no routes", { routes: [] }],
    ["its routes name one area", { routes: [[100, 100]] }],
    ["a siege monster", { em: LAO }],
  ];
  for (const [why, o] of cases) {
    const q = quest(o);
    assert.equal(q.op(AREA_TEST), false, why);
    assert.equal(q.op(GO_TO), false, why);
  }
  const q = quest();
  assert.equal(q.op(0x09abcdef), false, "another call of the hook");
});

test("a species is native to the maps the disc's quests put it on, and their twins", () => {
  const quests = [
    { parsed: { header: { map: 16 }, largeMonsters: [{ monsterId: 11 }] } },
    { parsed: { header: { map: 4 }, largeMonsters: [{ monsterId: 75 }, { monsterId: 0 }] } },
  ] as unknown as LoadedQuest[];
  const night = (m: number) => (m === 16 ? 2 : m === 18 ? 4 : 0xffff);
  const masks = nativeMaps(quests, night);
  assert.equal(masks.readUInt32LE(11 * 4), (1 << 16) | (1 << 2));
  assert.equal(masks.readUInt32LE(75 * 4), (1 << 4) | (1 << 18));
  assert.equal(masks.readUInt32LE(0), 0);
});

/** A burrower whose dig paths are the Desert's, in the Swamp; its script at SCRIPT names `area`. */
function burrower(area = 143) {
  const q = quest({ em: DIABLOS, routes: [], nativeOnSnowy: false, moves: [141, 142, 143, 145] });
  q.cpu.setU8(SCRIPT, area >> 8);
  q.cpu.setU8(SCRIPT + 1, area & 0xff);
  q.cpu.setU8(SCRIPT + 2, 10);
  return q;
}

test("a burrower's dig path goes to an area of this map, and its script goes on as it was", () => {
  const q = burrower();
  assert.equal(q.op(DIG), true);
  const to = q.dug[0]!;
  assert.ok(SWAMP_AREAS.includes(to), `143 became ${to}`);
  assert.notEqual(to, 154, "never the area it's in");
  assert.equal(q.cpu.u32(MONSTER + 0x4fc), SCRIPT + 3, "it goes on in its own script");
  assert.equal(q.cpu.u32(ARG + 36), SCRIPT + 3, "past the op");
  assert.equal(q.cpu.u8(SCRIPT), 0, "the script is unchanged");
  assert.equal(q.cpu.u8(SCRIPT + 1), 143);
  q.moveTo(0x09d20000);
  q.op(DIG);
  assert.equal(q.cpu.u32(ARG + 36), 0x09d20000, "or the move script it jumps to");
});

test("a dig path that names no area names none here either", () => {
  const q = burrower(0xffff);
  assert.equal(q.op(DIG), true);
  assert.equal(q.dug[0], 0xffff);
});

test("a burrower's lookups are in a table of this map's areas, each to every one", () => {
  const q = burrower();
  q.cpu.setU32(MONSTER + 0x200, 0x45000000);
  q.cpu.setU32(MONSTER + 0x204, 0x447a0000);
  q.cpu.setU32(MONSTER + 0x208, 0x45800000);
  assert.equal(q.op(LOOKUP, MOVES), true);
  const table = q.looked[0]!;
  assert.notEqual(table, MOVES);
  const { cpu } = q;
  SWAMP_AREAS.forEach((area, k) => {
    const rec = table + k * 8;
    assert.equal(cpu.u16(rec), area);
    assert.equal(cpu.u16(rec + 2), SWAMP_AREAS.length);
    const paths = cpu.u32(rec + 4);
    const path = paths + k * 24;
    assert.equal(cpu.u16(path), area, "a path to each area");
    assert.equal(cpu.u16(path + 2), 1, "of one point");
    assert.equal(cpu.u32(path + 8), 0x461c4000, "up at the middle of its frame: half its width");
    assert.equal(cpu.u32(path + 12), 0xc47a0000, "underground");
    assert.equal(cpu.u32(path + 16), 0x45fa0000, "half its depth");
    const point = cpu.u32(path + 4);
    assert.deepEqual(
      [cpu.u32(point), cpu.u32(point + 4), cpu.u32(point + 8)],
      [0x45000000, 0x447a0000, 0x45800000],
      "the point is where it is",
    );
  });
  assert.equal(cpu.u16(table + SWAMP_AREAS.length * 8), 0xffff, "then the end");
});

/** A burrower's species with walks between areas too. */
function walker(q: ReturnType<typeof burrower>) {
  q.cpu.setU32(EXTERNS.rf_em_chunks + DIABLOS * 0x1d0 + 0x15c, 0x09d30000);
  return q;
}

test("other lookups are left to the game", () => {
  const cases: [string, ReturnType<typeof burrower>, number][] = [
    ["another table", burrower(), MOVES + 8],
    ["a walker", quest(), MOVES],
    [
      "dig paths here",
      quest({ em: DIABLOS, routes: [], nativeOnSnowy: false, moves: [141, 155] }),
      MOVES,
    ],
    ["it walks too", walker(burrower()), MOVES],
    [
      "dig paths with one area",
      quest({ em: DIABLOS, routes: [], nativeOnSnowy: false, moves: [141, 141] }),
      MOVES,
    ],
  ];
  for (const [why, q, table] of cases) assert.equal(q.op(LOOKUP, table), false, why);
});

test("a walker's dig op is the game's own", () => {
  const q = quest();
  q.cpu.setU8(SCRIPT, 0);
  q.cpu.setU8(SCRIPT + 1, 97);
  assert.equal(q.op(DIG), true, "it's an op it goes round, as the others");
  assert.equal(q.dug[0], 97, "with the area its script names");
});
