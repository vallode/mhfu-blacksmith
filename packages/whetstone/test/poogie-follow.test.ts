import assert from "node:assert/strict";
import { test } from "node:test";
import { jalTo } from "../src/patches/mips.js";
import { findPoogieFollow, poogieFollowObjects } from "../src/patches/poogie-follow.js";
import type { Cpu } from "./mips-cpu.js";
import { HUNTER, SAVE, bootBlob, overlayWith } from "./game.js";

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

const ROW = 0x18;
const [HOUSE, POKKE, FARM, HALL] = [0x42, 0x8b, 0x2e, 0x55];
const POOGIE = 0x1d;

const word = Buffer.alloc(4);
const f32 = (bits: number) => (word.writeUInt32LE(bits >>> 0), word.readFloatLE());
const setF32 = (cpu: Cpu, at: number, v: number) => (
  word.writeFloatLE(v),
  cpu.setU32(at, word.readUInt32LE())
);

const hi = (v: number) => ((v + 0x8000) >>> 16) & 0xffff;
const lo = (v: number) => v & 0xffff;
const lui = (reg: number, v: number) => (0x3c000000 | (reg << 16) | hi(v)) >>> 0;

/** EU's words, at made-up addresses, with `poogie` the last row's NPC and `hall` the hall's count. */
const lobby = ({ poogie = POOGIE, hall = 8 } = {}) => {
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
  const found = findPoogieFollow(lobby());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, {
    rf_poogie_spawns: SPAWNS,
    rf_poogie_consider: CONSIDER,
    rf_poogie_tables: TABLES,
    rf_poogie_script: SCRIPT_AT,
    rf_poogie_town: TOWN_GLOBAL,
  });
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target]),
    [
      [SPAWNER + 9 * 4, SPAWNS],
      [SEARCH + 5 * 4, CONSIDER],
    ],
  );
  assert.equal(found.hallCount, COUNTS + 4);
  const mismatch = "this game's Poogie doesn't match";
  assert.equal(findPoogieFollow(lobby({ poogie: 0x1c })), mismatch, "another NPC in its row");
  assert.equal(findPoogieFollow(lobby({ hall: 9 })), mismatch, "a hall with other rows");
  assert.equal(findPoogieFollow(overlayWith(BASE)), mismatch);
});

function town() {
  const overlay = lobby();
  const found = findPoogieFollow(overlay);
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
  const asked: number[] = [];
  cpu.native.set(CONSIDER, (c) => {
    asked.push(c.reg[6]! >>> 0);
    return 1;
  });
  g.init();
  setF32(cpu, HUNTER + 0x200, 1000);
  setF32(cpu, HUNTER + 0x204, -5);
  setF32(cpu, HUNTER + 0x208, 2000);
  const [spawns, consider] = g.hooks!.calls as [number, number];
  return {
    cpu,
    asked,
    /** The village's code, read from the disc again as after a quest. */
    load,
    met: (yes: boolean) => cpu.setU16(SAVE + 0x508 + 2, yes ? 1 << 13 : 0),
    mood: (mood: number) => cpu.setU8(TOWN + 0x1c, mood),
    face: (yaw: number) => cpu.setU32(HUNTER + 0x1f4, yaw),
    spawns: (stage: number, index: number) => cpu.call(spawns, [0, index, stage]),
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
