import assert from "node:assert/strict";
import { test } from "node:test";
import { jalTo } from "../src/patches/mips.js";
import { findPoogieFollow, poogieFollowObjects } from "../src/patches/poogie-follow.js";
import type { Cpu } from "./mips-cpu.js";
import { HUNTER, SAVE, VADDR, bootBlob, elfWith, overlayWith } from "./game.js";

const BASE = 0x09a5f200;
const SPAWNER = BASE + 0x100;
const SPAWNS = BASE + 0x200;
const SEARCH = BASE + 0x700;
const CONSIDER = BASE + 0x800;
const OVERRIDE = BASE + 0x900;
const POKKE_ROWS = BASE + 0x1000;
const HALL_ROWS = BASE + 0x1200;
const TABLES = BASE + 0x1300;
const COUNTS = BASE + 0x1318;
const SCRIPT_AT = BASE + 0x1320;
const OWN_SCRIPT = BASE + 0x1400;
const TOWN_GLOBAL = BASE + 0x1500;
const TOWN = 0x09b30000;
const PLAYERS_GLOBAL = 0x09a4f0c4;
const PLAYERS = 0x09a41000;
const HUNTER_AT = 0x088dcebc;
const UNIT = 0x090e0000;
const OTHER = 0x090d0000;
const FOUND = 0x090f0000;
const LOADER = BASE + 0xa00;
const PET = BASE + 0xb00;
const TRACKS = BASE + 0x1600;
const POKKE_LIST = BASE + 0x1700;
const HALL_LIST = BASE + 0x1780;
const LOADING = 0x08881970;
const TURN_DOWN = 0x08882c24;
const LAYOUT_CODE = VADDR + 0x100;
const LAYOUTS = VADDR + 0x400;
const LAYOUT_BYTES = 84;
const HALL_LAYOUT = 4;
/** The pet's tracks, and the sizes of the village's slots for them. */
const PET_TRACKS = [0x18ec, 0x18ed, 0x18f4];
const PET_SIZES = [0x12000, 0x5800, 0x3800];
const HALL_TRACKS = [0x18ea, 0x18eb, 0x18f6, 0x18f7, 0x18f8, 0x18f9, 0x18e9, 0x19f6];
const listOf = (tracks: number[]) => [...tracks.map((t, k) => ((t << 16) | k) >>> 0), 0xffff];

const ROW = 0x18;
const [HOUSE, POKKE, FARM, HALL] = [0x42, 0x8b, 0x2e, 0x55];
const POOGIE = 0x1d;

const word = Buffer.alloc(4);
const f32 = (bits: number) => (word.writeUInt32LE(bits >>> 0), word.readFloatLE());
const setF32 = (cpu: Cpu, at: number, v: number) => (
  word.writeFloatLE(v),
  cpu.setU32(at, word.readUInt32LE())
);

/** The finder: each track is as big as its slot in the hall, but for `sizes`. */
const find = (
  elf: Parameters<typeof findPoogieFollow>[0],
  overlay: Parameters<typeof findPoogieFollow>[1],
  sizes: Record<number, number> = {},
) => findPoogieFollow(elf, overlay, (index) => sizes[index] ?? 0x1000);

const hi = (v: number) => ((v + 0x8000) >>> 16) & 0xffff;
const lo = (v: number) => v & 0xffff;
const lui = (reg: number, v: number) => (0x3c000000 | (reg << 16) | hi(v)) >>> 0;

/** An EBOOT with the slots' sizes of the village's layout, 0, and the hall's: `spare` is its ninth. */
const eboot = ({ spare = 0, first = 0x1000 } = {}) =>
  elfWith([
    [
      LAYOUT_CODE,
      [
        0x000520c0,
        0x00852823,
        0x00052080,
        lui(3, LAYOUTS),
        0x00852023,
        0x24630000 | lo(LAYOUTS),
        0x00042080,
        0x00641821,
        0x02231821,
        0x8c700000,
      ],
    ],
    [LAYOUTS, [...Array(6).fill(0x8000), ...PET_SIZES, 0x90000]],
    [LAYOUTS + HALL_LAYOUT * LAYOUT_BYTES, [first, ...Array(7).fill(0x1000), spare]],
  ]);

/**
 * EU's words, at made-up addresses, with `poogie` the last row's NPC, `hall` the
 * hall's count, `passes` the stage whose Poogie the search passes over and
 * `last` the hall's last track.
 */
const lobby = ({ poogie = POOGIE, hall = 8, passes = 0x8b, last = HALL_TRACKS[7]! } = {}) => {
  const rows = (count: number, last: number) =>
    Array.from({ length: count }, (_, k) => [k === count - 1 ? last : k + 1, 0, 0, 0, 0, 0]).flat();
  const pokke = rows(16, poogie);
  pokke[15 * 6 + 5] = OWN_SCRIPT;
  return overlayWith(
    BASE,
    [
      [
        SPAWNER,
        [
          lui(3, COUNTS),
          0x3044ffff,
          0x24630000 | lo(COUNTS),
          0x00641821,
          0x90760000,
          0x1ac0005c,
          0x00008821,
          0x02a02021,
          0x02202821,
          jalTo(SPAWNS),
          0x02803021,
          0x304400ff,
          0x24030001,
          0x54830051,
          0x26310001,
        ],
      ],
      [SPAWNS + 0x30, [lui(2, TABLES), 0x24420000 | lo(TABLES)]],
      [SPAWNS + 0x404, [lui(2, TOWN_GLOBAL), 0x8c420000 | lo(TOWN_GLOBAL), 0x9042001c, 0x38420002]],
      [SEARCH - 13 * 4, [0x24030000 | passes, 0x52830005]],
      [
        LOADER,
        [
          lui(6, TRACKS),
          0xafb0000c,
          0x24c60000 | lo(TRACKS),
          0x27a50028,
          0x24040009,
          0x8cc30000,
          0x8cc20004,
          0x2484ffff,
          0xaca30000,
          0xaca20004,
          0x24c60008,
          0x1c80fff9,
          0x24a50008,
          0x3c0208a6,
          jalTo(LOADING),
          0x8c442d8c,
          0x304200ff,
        ],
      ],
      [
        PET,
        [
          0x2404008b,
          0x3c030007,
          0x00a31821,
          0x9463af0e,
          0x1464012b,
          0,
          0x3c0208a6,
          0x8c442d8c,
          0x00002821,
          0x2406000f,
          jalTo(TURN_DOWN),
          0x24070032,
        ],
      ],
      [TRACKS + 12, [0, 0, POKKE_LIST]],
      [TRACKS + 48, [HALL_LAYOUT << 16, 0, HALL_LIST]],
      [POKKE_LIST, listOf([1, 2, 3, 4, 5, 6, ...PET_TRACKS, 7])],
      [HALL_LIST, listOf([...HALL_TRACKS.slice(0, 7), last])],
      [
        SEARCH,
        [
          0x02402021,
          0x02202821,
          0x00403021,
          0x27a7003c,
          0x4600a306,
          jalTo(CONSIDER),
          0x24082aab,
          0x304200ff,
          0x02028021,
        ],
      ],
      [
        OVERRIDE,
        [
          0x9604029a,
          0x2403008b,
          0x50830009,
          lui(3, SCRIPT_AT),
          0x24030042,
          0x50830003,
          lui(3, SCRIPT_AT),
          0x10000006,
          0,
          0x8c630000 | lo(SCRIPT_AT - 4),
          0x10000003,
          0xae0304e0,
          0x8c630000 | lo(SCRIPT_AT),
          0xae0304e0,
        ],
      ],
      [POKKE_ROWS, pokke],
      [HALL_ROWS, rows(8, 0x14)],
      [TABLES, [0, POKKE_ROWS, 0, 0, HALL_ROWS, 0]],
      [COUNTS, Buffer.from([2, 16, 22, 10, hall, 2])],
    ],
    { size: 0x2000 },
  );
};

test("poogie follows: the finder takes the spawner's and the search's calls, or says why not", () => {
  const found = find(eboot(), lobby());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, {
    rf_poogie_spawns: SPAWNS,
    rf_poogie_consider: CONSIDER,
    rf_poogie_tables: TABLES,
    rf_poogie_script: SCRIPT_AT,
    rf_poogie_town: TOWN_GLOBAL,
    rf_poogie_loading: LOADING,
    rf_poogie_tracks: TRACKS,
    rf_poogie_turn_down: TURN_DOWN,
  });
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target]),
    [
      [SPAWNER + 9 * 4, SPAWNS],
      [SEARCH + 5 * 4, CONSIDER],
      [LOADER + 14 * 4, LOADING],
      [PET + 10 * 4, TURN_DOWN],
    ],
  );
  assert.equal(found.hallCount, COUNTS + 4);
  assert.equal(found.passes, SEARCH - 13 * 4);
  assert.equal(found.duck, PET);
  assert.deepEqual(found.slots, {
    at: LAYOUTS + HALL_LAYOUT * LAYOUT_BYTES,
    sizes: [...Array(8).fill(0x1000), ...PET_SIZES],
  });
  const mismatch = "this game's Poogie doesn't match";
  assert.equal(find(eboot(), lobby({ poogie: 0x1c })), mismatch, "another NPC in its row");
  assert.equal(find(eboot(), lobby({ hall: 9 })), mismatch, "a hall with other rows");
  assert.equal(find(eboot(), overlayWith(BASE)), mismatch);
  assert.equal(find(eboot(), lobby({ passes: 0x42 })), mismatch, "another search");
  assert.equal(find(elfWith([]), lobby()), mismatch, "no layouts");
  assert.equal(find(eboot({ spare: 1 }), lobby()), mismatch, "the ninth slot is taken");
  assert.equal(find(eboot({ first: 0xc0000 }), lobby()), mismatch, "no room for them");
});

test("poogie follows: the pet's tracks go after all of a hall track bigger than its slot, as FUComplete's", () => {
  const music = HALL_TRACKS[7]!;
  const found = find(eboot(), lobby(), { [music]: 0x51800, [HALL_TRACKS[0]!]: 0x800 });
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.slots.sizes, [...Array(7).fill(0x1000), 0x51800, ...PET_SIZES]);
  assert.equal(
    find(eboot(), lobby(), { [music]: 0xc0000 }),
    "this game's Poogie doesn't match",
    "too big for the pet's to fit after it",
  );
});

function town() {
  const overlay = lobby();
  const found = find(eboot(), overlay);
  assert.ok(typeof found !== "string");
  const g = bootBlob({
    objects: poogieFollowObjects(),
    externs: {
      ...found.externs,
      rf_poogie_at: HUNTER_AT,
      rf_poogie_players: PLAYERS_GLOBAL,
    },
    hooks: { calls: found.calls.map(({ call, target }) => ({ call, target })) },
  });
  const { cpu } = g;
  const load = () => cpu.write(BASE, overlay.ovl.reader.buf);
  load();
  cpu.setU32(TOWN_GLOBAL, TOWN);
  cpu.setU32(PLAYERS_GLOBAL, PLAYERS);
  cpu.native.set(HUNTER_AT, (c) => (assert.equal(c.reg[4]! >>> 0, PLAYERS), HUNTER));
  cpu.native.set(SPAWNS, () => 7);
  cpu.native.set(LOADING, () => 5);
  cpu.native.set(TURN_DOWN, () => 6);
  const asked: number[] = [];
  cpu.native.set(CONSIDER, (c) => {
    asked.push(c.reg[6]! >>> 0);
    return 1;
  });
  g.init();
  setF32(cpu, HUNTER + 0x200, 1000);
  setF32(cpu, HUNTER + 0x204, -5);
  setF32(cpu, HUNTER + 0x208, 2000);
  const [spawns, consider, loading, pet] = g.hooks!.calls as [number, number, number, number];
  return {
    cpu,
    asked,
    /** The village's code, read from the disc again as after a quest. */
    load,
    met: (yes: boolean) => cpu.setU16(SAVE + 0x508 + 2, yes ? 1 << 13 : 0),
    mood: (mood: number) => cpu.setU8(TOWN + 0x1c, mood),
    face: (yaw: number) => cpu.setU32(HUNTER + 0x1f4, yaw),
    spawns: (stage: number, index: number) => cpu.call(spawns, [0, index, stage]),
    loading: () => cpu.call(loading, [0]),
    pet: () => cpu.call(pet, [0, 0, 0xf, 0x32]),
    script: (row: number) => cpu.u32(row + 20),
    place: (script: number) => [0, 4, 8].map((at) => f32(cpu.u32(script + at))),
    unit: (id: number, stage: number) => {
      cpu.setU8(UNIT + 0x480, id);
      cpu.setU16(UNIT + 0x29a, stage);
    },
    consider: (first = 0) => {
      cpu.setU32(FOUND, first);
      asked.length = 0;
      return cpu.call(consider, [TOWN, HUNTER, UNIT, FOUND]);
    },
  };
}

test("poogie follows: in the village once met, unless it sulks or just had its tumble", () => {
  const t = town();
  t.met(true);
  for (const [mood, comes] of [
    [0, 1],
    [1, 0],
    [2, 1],
    [3, 0],
  ] as const) {
    t.mood(mood);
    assert.equal(t.spawns(POKKE, 15), comes, `mood ${mood}`);
  }
  assert.equal(t.spawns(POKKE, 3), 7, "everyone else is the game's");
  assert.equal(t.spawns(HOUSE, 0), 7, "and the House");
  assert.equal(t.spawns(FARM, 0), 7, "and the farm");
});

test("poogie follows: before they've met it's the game's, with its own script", () => {
  const t = town();
  t.met(false);
  const row = POKKE_ROWS + 15 * ROW;
  assert.equal(t.spawns(POKKE, 15), 7);
  assert.equal(t.script(row), OWN_SCRIPT);
  for (let k = 0; k < 8; k++) assert.equal(t.spawns(HALL, k), 7);
  assert.equal(t.spawns(HALL, 8), 0, "not in the hall");
  // They meet, and a new game after that.
  t.met(true);
  t.spawns(POKKE, 15);
  assert.notEqual(t.script(row), OWN_SCRIPT);
  t.met(false);
  t.spawns(POKKE, 15);
  assert.equal(t.script(row), OWN_SCRIPT);
});

test("poogie follows: it starts at the hunter's side, whichever way they face", () => {
  const t = town();
  t.met(true);
  const row = POKKE_ROWS + 15 * ROW;
  for (const [yaw, x, z] of [
    [0, 90, 0],
    [0x4000, 0, -90],
    [0x8000, -90, 0],
    [0xc000, 0, 90],
    [0xf000, 90, 0],
    [0x3000, 0, -90],
  ] as const) {
    t.face(yaw);
    t.spawns(POKKE, 15);
    assert.deepEqual(t.place(t.script(row)), [1000 + x, -5, 2000 + z], yaw.toString(16));
  }
  assert.equal(t.cpu.u32(t.script(row) + 12), 0x86, "resting until the hunter is off");
  assert.equal(t.cpu.u32(SCRIPT_AT), t.script(row), "the script a happy Poogie gets too");
});

test("poogie follows: the hall's rows are copied with Poogie's after them, each time they load", () => {
  const t = town();
  t.met(true);
  for (let again = 0; again < 2; again++) {
    t.load();
    t.cpu.setU32(TOWN_GLOBAL, TOWN);
    const poogie = [];
    for (let k = 0; k < 9; k++) poogie.push(t.spawns(HALL, k));
    assert.deepEqual(poogie, [7, 7, 7, 7, 7, 7, 7, 7, 1]);
    const rows = t.cpu.u32(TABLES + 4 * 4);
    assert.notEqual(rows, HALL_ROWS);
    for (let at = 0; at < 8 * ROW; at += 4) {
      assert.equal(t.cpu.u32(rows + at), t.cpu.u32(HALL_ROWS + at));
    }
    assert.equal(t.cpu.u8(rows + 8 * ROW), POOGIE);
    assert.equal(t.script(rows + 8 * ROW), t.cpu.u32(SCRIPT_AT));
  }
  t.mood(1);
  assert.equal(t.spawns(HALL, 8), 0, "sulking");
});

test("poogie follows: it gives way to anyone else in reach, and has one happy pet a hunt", () => {
  const t = town();
  t.met(true);
  for (const stage of [POKKE, HALL]) {
    t.unit(POOGIE, stage);
    t.mood(0);
    assert.equal(t.consider(), 1);
    assert.deepEqual(t.asked, [UNIT]);
    t.cpu.setU32(UNIT + 0x2f4, OTHER);
    assert.equal(t.consider(OTHER), 0, "someone else is in reach");
    assert.deepEqual(t.asked, []);
    assert.equal(t.cpu.u32(UNIT + 0x2f4), 0);
    assert.equal(t.cpu.u16(UNIT + 0x2fc), 0xffff, "so the hunter lets go of it");
    t.mood(2);
    assert.equal(t.consider(), 0, "petted already");
  }
  t.mood(0);
  t.unit(POOGIE, HOUSE);
  assert.equal(t.consider(OTHER), 1, "at home it's the game's");
  t.unit(0x0e, HALL);
  assert.equal(t.consider(OTHER), 1, "and so is everyone else");
  t.met(false);
  t.unit(POOGIE, POKKE);
  assert.equal(t.consider(OTHER), 1, "and a Poogie not met yet");
});

test("poogie follows: a pet let go too soon has it stay by the hunter, not walk back to where it started", () => {
  const t = town();
  t.met(true);
  t.spawns(POKKE, 15);
  t.unit(POOGIE, POKKE);
  [70, -3, 80].forEach((v, k) => setF32(t.cpu, UNIT + 0x200 + k * 4, v));
  t.consider();
  assert.deepEqual(t.place(t.cpu.u32(SCRIPT_AT)), [70, -3, 80]);
});

test("poogie follows: the hall loads the pet's tracks after its own, each time its code loads", () => {
  const t = town();
  const row = TRACKS + 4 * 12;
  for (let again = 0; again < 2; again++) {
    t.load();
    let list = 0;
    // The loader asks before each track.
    for (let k = 0; k < 3; k++) {
      assert.equal(t.loading(), 5, "the game's answer");
      if (k) assert.equal(t.cpu.u32(row + 8), list);
      list = t.cpu.u32(row + 8);
    }
    assert.notEqual(list, HALL_LIST);
    const want = listOf([...HALL_TRACKS, ...PET_TRACKS]);
    assert.deepEqual(
      want.slice(0, -1).map((_, k) => t.cpu.u32(list + k * 4)),
      want.slice(0, -1),
    );
    assert.equal(t.cpu.u16(list + 11 * 4), 0xffff);
    assert.equal(t.cpu.u32(TRACKS + 12 + 8), POKKE_LIST, "the village keeps its own");
  }
});

/** A Poogie the hunter's just been tumbled by, at a place in a stage. */
function tumbled(stage: number, action: number, x = 4500, z = 5100) {
  const t = town();
  const { cpu } = t;
  t.met(true);
  t.mood(1);
  t.unit(POOGIE, stage);
  cpu.setU8(UNIT + 0x230, 255);
  cpu.setU8(UNIT + 0x4e9, 0x16);
  cpu.setU8(UNIT + 0x299, action);
  cpu.setU8(UNIT + 0x1d5, 2);
  cpu.setU16(UNIT + 0x4d6, 3);
  const at = { x, z };
  setF32(cpu, UNIT + 0x200, at.x);
  setF32(cpu, UNIT + 0x208, at.z);
  const step = (dx: number) => {
    at.x += dx;
    if (dx) setF32(cpu, UNIT + 0x200, at.x);
    assert.equal(t.consider(), 0, "it can't be petted");
  };
  return {
    ...t,
    /** Frames of the search, with it moving `dx` in each. */
    frames: (count: number, dx = 0) => {
      for (let k = 0; k < count; k++) step(dx);
    },
    act: (a: number) => cpu.setU8(UNIT + 0x299, a),
    action: () => cpu.u8(UNIT + 0x299),
    alpha: () => cpu.u8(UNIT + 0x230),
    fades: () => cpu.u8(UNIT + 0x4e9),
    at: () => [f32(cpu.u32(UNIT + 0x200)), f32(cpu.u32(UNIT + 0x208))],
  };
}

test("poogie follows: a tumble in the hall sends it to the door, where it fades out", () => {
  const t = tumbled(HALL, 0x87);
  t.frames(40);
  assert.deepEqual([t.action(), t.alpha()], [0x87, 255], "the tumble is the game's");
  t.act(0x8a);
  t.frames(1, 8);
  assert.equal(t.action(), 0x8b, "to its waypoint, not straight on for 700 frames");
  assert.equal(t.cpu.u8(UNIT + 0x1d5), 0, "from the action's start");
  assert.equal(t.cpu.u16(UNIT + 0x4d6), 0, "and the script's");
  const script = t.cpu.u32(UNIT + 0x4e0);
  assert.deepEqual(t.place(script), [4340, 5, 5840]);
  assert.deepEqual(
    [t.cpu.u32(script + 12), t.cpu.u32(script + 32)],
    [0x8b, 0x83],
    "it runs there, then stands",
  );
  t.frames(200, 8);
  assert.deepEqual([t.alpha(), t.fades()], [255, 0x16], "in sight while it runs");
  t.act(0x83);
  t.frames(1);
  assert.equal(t.alpha(), 239);
  assert.equal(t.fades(), 0x06, "the game's own fading leaves it alone");
  t.frames(15);
  assert.equal(t.alpha(), 0);
  assert.equal(t.at()[1], 11258, "out of the hunter's way");
  const gone = t.at();
  t.cpu.setU8(UNIT + 0x299, 0x8a);
  t.consider();
  assert.deepEqual([t.alpha(), t.action(), t.at()], [0, 0x8a, gone], "and left at that");
});

test("poogie follows: held on its way after a tumble, it fades out where it is", () => {
  for (const [stage, z] of [
    [HALL, 11258],
    [POKKE, 8940],
  ] as const) {
    const t = tumbled(stage, 0x8b);
    t.frames(90, 8);
    assert.equal(t.alpha(), 255, "on its way");
    t.frames(80);
    assert.equal(t.alpha(), 0, `held in ${stage.toString(16)}`);
    assert.equal(t.action(), 0x83, "it runs no more");
    assert.equal(t.at()[1], z);
  }
});

test("poogie follows: a happy Poogie, and the House's, are never sent off", () => {
  const happy = tumbled(HALL, 0x8a);
  happy.mood(2);
  happy.frames(60);
  assert.deepEqual([happy.action(), happy.alpha()], [0x8a, 255]);
  const home = town();
  home.met(true);
  home.mood(1);
  home.unit(POOGIE, HOUSE);
  home.cpu.setU8(UNIT + 0x230, 255);
  home.cpu.setU8(UNIT + 0x299, 0x8a);
  for (let k = 0; k < 60; k++) assert.equal(home.consider(), 1, "the game's answer");
  assert.deepEqual([home.cpu.u8(UNIT + 0x299), home.cpu.u8(UNIT + 0x230)], [0x8a, 255]);
});

test("poogie follows: a pet lets a Poogie that lies down move, to come up to the hand", () => {
  const t = town();
  t.met(true);
  const state = UNIT + 0x288;
  t.cpu.setU32(state, 0x20008);
  assert.equal(t.pet(), 6, "the music's still turned down");
  assert.equal(t.cpu.u32(state), 0x20008, "no Poogie about");
  for (const stage of [POKKE, HALL]) {
    t.unit(POOGIE, stage);
    t.cpu.setU32(state, 0x20008);
    t.consider();
    assert.equal(t.cpu.u32(state), 0x20008, "it lies on until then");
    t.pet();
    assert.equal(t.cpu.u32(state), 8);
  }
  t.spawns(HALL, 0);
  t.cpu.setU32(state, 0x20008);
  t.pet();
  assert.equal(t.cpu.u32(state), 0x20008, "the last stage's is gone");
});
