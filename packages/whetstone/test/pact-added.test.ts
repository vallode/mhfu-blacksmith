/** The Hunter's Pact's Added monster: its tables (pact-added.ts) and the blob's load, hold and seal (pact-added.c). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { parseQuest } from "mhfu-extract/src/quests/parser.js";
import {
  ADDED_ENTRY,
  ADDED_MAGIC,
  addedTables,
  encodeAdded,
  outAtOnce,
  RECORD,
  SPECIES,
  smallAreas,
  speciesLoaded,
  stageRooms,
  tracksOf,
  type AddedMonster,
  type AddedTables,
} from "../src/patches/pact-added.js";
import { encodeInfest } from "../src/patches/pact-infest.js";
import {
  CAMP,
  setInfest,
  HEADER,
  LARGE,
  MANAGER,
  QUEST,
  quest,
  offers,
  seal,
  closeWindow,
  setAdded,
  take,
  type Quest,
} from "./pact-harness.js";
import { buildGameTask, buildQuestPayload } from "./fixtures.js";
import { penalty } from "./pact-helpers.js";

const ADDED = /^Added monster/;
/** The per-frame track call's target, as findTrackCall gives it on EU. */
const TRACKS = 0x0886a648;
/** The quest start's spawn, as findStartSpawnCall gives it on EU. */
const START = 0x08871bc4;
/** The game's spawn, spawn(monsters, record), as findSpawn gives it on EU. */
const SPAWN = 0x09ab2958;
/** The monster manager's unit slots, and where the stubbed spawn puts its units. */
const SLOTS = MANAGER + 0x1220;
const UNIT = 0x090f0000;
const BUF = 0x09e80000;
const LOAD = 0x09c50000;
/** The quest object's tracks: track 1's record pointers, species, count, current and "load requested". */
const T0 = QUEST + 0x768;
const T1 = QUEST + 0x794;
const T1_COUNT = T1 + 0x1e;
const T1_REQUESTED = T1 + 0x25;
const T0_COUNT = T0 + 0x1e;
const T0_CURRENT = T0 + 0x1f;
/** The calls the Added monster waits for track 0's monster's slot (ADDED_WAIT in pact-added.c). */
const ADDED_WAIT = 3600;
const GOAL_COUNT = QUEST + 0x67c;

const MAP = 3;
/** A map past the Added monster's table (ADDED_MAPS). */
const ADDED_MAPS_PAST = 64;
/** The stage of the quest's one area (`smallMonsters`). */
const STAGE = 3;
const KUT_KU = 6; // easy, as Giadrome (LARGE) is: the quest's tier
const GYPCEROS = 20; // easy, Kut-Ku's overlay
const RATHIAN = 1; // a tier up, an overlay of its own
const RATHALOS = 11; // a tier up
const TIGREX = 75; // hard: two tiers up

/** A record of `em`'s own, starting in area 5. */
function record(em: number, mode = 0): Buffer {
  const r = Buffer.alloc(RECORD);
  r.writeUInt16LE(em, 0);
  r[4] = 1;
  r[5] = 9;
  r.writeUInt16LE(5, 8);
  r[0xb] = mode;
  r.writeFloatLE(1200, 0x20);
  return r;
}

const monster = (em: number, ranks = 1): AddedMonster => ({ em, ranks, record: record(em) });

/** The tables, of sizes and rooms in KB, as the table holds them (0xFFFFFFFF where unknown). */
function tables(
  monsters: AddedMonster[] = [monster(KUT_KU), monster(RATHALOS), monster(TIGREX)],
  room = { model: 1000, sound: 100 },
  sizes: (em: number) => { model: number; sound: number } = () => ({ model: 100, sound: 10 }),
  stages = new Map([[STAGE, 100_000]]),
): AddedTables {
  const kb = (n: number) => (n === 0xffffffff ? n : n * 1024);
  return {
    sizes: Array.from({ length: SPECIES }, (_, em) => {
      const s = sizes(em);
      return { model: kb(s.model), sound: kb(s.sound) };
    }),
    maps: new Map([
      [
        MAP,
        {
          model: kb(room.model),
          sound: kb(room.sound),
          monsters,
          stages: new Map([...stages].map(([stage, n]) => [stage, kb(n)])),
        },
      ],
    ]),
  };
}

function addedQuest(
  t: AddedTables | null = tables(),
  others?: { rf_endless_on?: number; rf_overrun_on?: number },
) {
  setAdded(
    t && { data: encodeAdded(t), tracks: TRACKS, start: START, spawn: SPAWN, buf: BUF, others },
  );
  const q = quest();
  setAdded(null);
  stubSpawn(q);
  return q;
}

/**
 * The game's spawn, stubbed: the records it was asked for, each let out into
 * the first free slot, as the game's does; none while `free` says no slot is.
 */
function stubSpawn(q: Quest, free = () => true) {
  const asked: number[] = [];
  q.cpu.native.set(SPAWN, () => {
    assert.equal(q.cpu.reg[4]! >>> 0, MANAGER, "the monster manager");
    asked.push(q.cpu.reg[5]! >>> 0);
    if (!free()) return 0;
    for (let k = 0; k < 20; k++) {
      if (q.cpu.u32(SLOTS + k * 4)) continue;
      q.cpu.setU32(SLOTS + k * 4, UNIT + k * 0x100);
      return UNIT + k * 0x100;
    }
    return 0;
  });
  return asked;
}

/** The quest's own monster out in slot 0, as the quest start's spawn lets it out. */
const ownOut = (q: Quest) => q.cpu.setU32(SLOTS, UNIT);

interface Setup {
  id?: number;
  rank?: number;
  map?: number;
  em?: number;
  secondGoal?: boolean;
  /** A horde quest's goal: its Paw Pass Ticket, which comes with the box later. */
  passGoal?: boolean;
  twoRecords?: boolean;
  listFull?: boolean;
  online?: boolean;
  /** The file's small monsters (`smallMonsters`); by default one area with none. */
  smalls?: Smalls | null;
}

/** One area's small monsters: each group's preload list (species, -1 for none), and where the offsets point instead. */
interface Smalls {
  groups: number[][];
  /** The records' offset: 0 or -1 for none, or one past the file. */
  records?: number;
  /** The preload lists' offset: 0 or -1 for none. */
  preload?: number;
  /** The area's stage; STAGE by default. */
  stage?: number;
}

/** The small monster sets: offsets at 0x780, the area at 0x790, its preload lists at 0x7b0, its records at 0x7d0; `null`, no sets. */
function smallMonsters(q: Quest, s: Smalls | null) {
  const { cpu } = q;
  if (!s) return cpu.setU32(HEADER + 0x18, 0);
  cpu.setU32(HEADER + 0x18, 0x780);
  cpu.load(HEADER + 0x780, [0x790, 0]);
  cpu.load(HEADER + 0x790, [
    s.stage ?? STAGE,
    0,
    s.preload ?? 0x7b0,
    s.records ?? 0x7d0,
    0,
    0,
    0,
    0,
  ]);
  s.groups.forEach((list, g) => {
    cpu.load(
      HEADER + 0x7b0 + g * 16,
      [0, 1, 2, 3].map((k) => list[k] ?? 0xffffffff),
    );
  });
  // A record of each group's first species, a 0xFFFE before each later group, then the end.
  let rec = HEADER + 0x7d0;
  s.groups.forEach((list, g) => {
    if (g) (cpu.setU16(rec, 0xfffe), (rec += RECORD));
    (cpu.setU16(rec, list[0]!), (rec += RECORD));
  });
  cpu.setU16(rec, 0xffff);
}

/** The quest load hook, as the game's departing call runs it. */
function load(q: Quest, phase: number, result = 0) {
  q.cpu.setU32(LOAD, QUEST);
  q.cpu.setU32(LOAD + 4, 1001);
  q.cpu.setU32(LOAD + 8, HEADER);
  q.cpu.setU32(LOAD + 12, result);
  q.cpu.setU32(LOAD + 16, phase);
  q.cpu.call(q.symbol("rf_hook3"), [LOAD]);
}

/** The game's setup: the tracks cleared and filled from the file's tables, each table's record k to track k. */
function fillTracks(q: Quest) {
  q.cpu.write(T0, Buffer.alloc(0x58));
  const at = (HEADER + q.cpu.u32(HEADER + 0x14)) >>> 0;
  for (let t = at; q.cpu.u16(t); t += 16) {
    let rec = (HEADER + q.cpu.u32(t + 12)) >>> 0;
    for (let k = 0; q.cpu.u16(rec) !== 0xffff; k++, rec += RECORD) {
      const track = T0 + k * 0x2c;
      const n = q.cpu.u8(track + 0x1e);
      q.cpu.setU32(track + n * 4, rec);
      q.cpu.setU8(track + 0x14 + n, q.cpu.u16(rec));
      q.cpu.setU8(track + 0x19 + n, q.cpu.u8(rec + 4));
      q.cpu.setU8(track + 0x1e, n + 1);
    }
  }
}

/** A quest departed on, as `s` sets it up; the window's offers. */
function depart(q: Quest, n: number, s: Setup = {}) {
  q.setUpQuest(90000 + n, s.rank ?? 1);
  const { cpu } = q;
  cpu.setU16(HEADER + 0x64, s.id ?? 1001);
  cpu.setU8(HEADER + 0x68, s.map ?? MAP);
  cpu.setU16(HEADER + 0x640, s.em ?? LARGE);
  cpu.setU8(HEADER + 0x640 + 5, 7); // its level
  cpu.setU16(HEADER + 0x640 + 0x2c, 3); // its index
  // The first wave's preload list: the monster, then room.
  cpu.setU32(HEADER + 0x608, 0x680);
  cpu.load(HEADER + 0x680, [s.em ?? LARGE, 0xffffffff, 0xffffffff, 0xffffffff]);
  if (s.listFull) cpu.load(HEADER + 0x680, [s.em ?? LARGE, 1, 2, 3]);
  if (s.twoRecords) {
    cpu.setU16(HEADER + 0x640 + RECORD, KUT_KU);
    cpu.setU16(HEADER + 0x640 + 2 * RECORD, 0xffff);
  }
  if (s.secondGoal) cpu.load(HEADER + 0x74, [1, KUT_KU | (1 << 16)]);
  if (s.passGoal) {
    cpu.load(HEADER + 0x6c, [2, 927 | (1 << 16)]);
    cpu.load(HEADER + 0x700, [0x0001_039f, 0x01f4_0000]);
    cpu.setU8(HEADER + 0x46, 2);
  }
  smallMonsters(q, s.smalls === undefined ? { groups: [], records: 0xffffffff } : s.smalls);
  // The game's goals: a hunt of one, which alone completes it.
  for (const at of [0x728, 0x738]) cpu.load(QUEST + at, [0x11, LARGE | (1 << 16), 0, 0]);
  cpu.setU8(GOAL_COUNT, 1);
  q.setOnline(s.online ?? false);
  cpu.setU8(QUEST + 0x716, 0);
  load(q, 1);
  load(q, 2, 1);
  fillTracks(q);
  q.settle();
  return offers(q.frame());
}

/** A quest whose window offers the Added monster. */
function offering(q: Quest, s: Setup = {}) {
  for (let n = 1; n < 2000; n++) {
    const list = depart(q, n, s);
    if (list.some(penalty(ADDED))) return list.find(penalty(ADDED))!;
  }
  throw new Error("no Added monster offered");
}

/** Whether `s`'s quests never offer it, nor get a second record. */
function neverAdded(q: Quest, s: Setup = {}) {
  for (let n = 1; n < 150; n++) {
    assert.ok(!depart(q, n, s).some(penalty(ADDED)), `quest ${n} offered it`);
    assert.equal(q.cpu.u32(HEADER + 0x14), 0x600, "the file's own tables");
    const t1 = q.cpu.u32(T1);
    assert.ok(t1 === 0 || (t1 >= HEADER && t1 < HEADER + 0x6800), "track 1 the file's own, if any");
  }
}

const trackCall = (q: Quest) => q.call(TRACKS, QUEST);

/**
 * The quest start's spawn, through hook 8: the game's spawns every record on
 * the first wave's list, up to a negative species. The species it spawned,
 * and whether the call was the blob's.
 */
function startSpawn(q: Quest, target = START) {
  const spawned: number[] = [];
  q.cpu.native.set(target, () => {
    const tablesAt = (HEADER + q.cpu.u32(HEADER + 0x14)) >>> 0;
    for (let rec = (HEADER + q.cpu.u32(tablesAt + 12)) >>> 0; ; rec += RECORD) {
      const em = q.cpu.u16(rec);
      if (em & 0x8000) break;
      spawned.push(em);
    }
    return spawned.length;
  });
  const handled = q.call(target, QUEST);
  q.cpu.native.delete(target);
  return { spawned, handled };
}

test("tracksOf gives each table's first record to track 0 and its second to track 1", () => {
  const p = Buffer.alloc(0x400);
  p.writeUInt16LE(1, 0x100);
  p.writeUInt32LE(0x200, 0x10c);
  p.writeUInt16LE(1, 0x110);
  p.writeUInt32LE(0x300, 0x11c);
  record(KUT_KU).copy(p, 0x200);
  record(RATHALOS).copy(p, 0x200 + RECORD);
  p.writeUInt16LE(0xffff, 0x200 + 2 * RECORD);
  record(TIGREX).copy(p, 0x300);
  p.writeUInt16LE(0xffff, 0x300 + RECORD);
  const [first, second] = tracksOf(p, 0x100);
  assert.deepEqual(
    first!.map((r) => r.readUInt16LE(0)),
    [KUT_KU, TIGREX],
  );
  assert.deepEqual(
    second!.map((r) => r.readUInt16LE(0)),
    [RATHALOS],
  );
});

test("outAtOnce has a monster that waits for kills out from the start, on the ground", () => {
  const QUEEN = 80;
  const KING = 79;
  const start = (em: number, kills: number, y: number, x = 1200, stage = 5, mode = 0, z = 0) => {
    const r = record(em, mode);
    r[6] = kills;
    r.writeUInt16LE(stage, 8);
    [x, y, z].forEach((v, k) => r.writeFloatLE(v, 0x20 + k * 4));
    return r;
  };
  const queen = start(QUEEN, 30, 2500);
  const before = Buffer.from(queen);
  const ground = start(KUT_KU, 0, 37);
  assert.deepEqual(outAtOnce(queen, [queen, ground]), start(QUEEN, 0, 37));
  assert.deepEqual(queen, before, "the quest's own record is left alone");
  // No other start there: another x, z or area, one drawn from the quest's list, another Queen.
  for (const other of [
    start(KUT_KU, 0, 37, 1300),
    start(KUT_KU, 0, 37, 1200, 5, 0, 100),
    start(KUT_KU, 0, 37, 1200, 6),
    start(KUT_KU, 0, 37, 1200, 5, 1),
    start(QUEEN, 0, 2500),
  ]) {
    assert.equal(outAtOnce(queen, [queen, other]), null);
  }
  // One swapped into another monster's record (randomfu) has her height but not her kills.
  assert.deepEqual(outAtOnce(start(QUEEN, 0, 2500), [ground]), start(QUEEN, 0, 37));
  // King Shakalaka waits where he starts; the rest are as they were.
  assert.deepEqual(outAtOnce(start(KING, 10, 61), []), start(KING, 0, 61));
  assert.deepEqual(outAtOnce(start(QUEEN, 0, 38), []), start(QUEEN, 0, 38));
  assert.deepEqual(outAtOnce(start(RATHALOS, 1, 50), []), start(RATHALOS, 1, 50));
});

test("addedTables has a Vespoid Queen out from the start, from a record that can be", () => {
  const QUEEN = 80;
  const SNOWY = 11; // the fixture quests' map
  const gameTask = { index: 0, ovl: parseOvl(buildGameTask()) };
  let id = 1001;
  /** A quest of one monster, `kills` to wait for, starting at (x, y). */
  const file = (em: number, kills: number, x: number, y: number, rank = 1) => {
    const payload = buildQuestPayload({
      questId: id++,
      rank,
      stars: 1,
      monsters: [em],
      rewards: [[{ chance: 100, itemId: 110, amount: 1 }]],
    });
    const at = tracksOf(payload, payload.readUInt32LE(0x14))[0]![0]!; // a view of the payload
    at[6] = kills;
    at.writeFloatLE(x, 0x20);
    at.writeFloatLE(y, 0x24);
    return payload;
  };
  /** The map's Queen from these quests, as `now` has them. */
  const queen = (payloads: Buffer[], now = payloads) => {
    const quests = payloads.map((payload) => ({ file: { payload }, parsed: parseQuest(payload) }));
    const game = {
      region: "jp",
      gameTask,
      dataBin: { fileCount: 0xffff, lengthOf: () => 1024 },
      quests,
    } as unknown as Parameters<typeof addedTables>[0];
    const edits = { questNow: (q: unknown) => now[quests.indexOf(q as never)]! };
    const out = addedTables(game, edits, gameTask.ovl.loadBase + 0x100);
    if (typeof out === "string") assert.fail(out);
    const m = out.maps.get(SNOWY)!.monsters.find((x) => x.em === QUEEN);
    return m && [m.record[6], m.record.readFloatLE(0x20), m.record.readFloatLE(0x24), m.ranks];
  };
  const waiting = file(QUEEN, 30, 1200, 2500);
  const ground = file(KUT_KU, 0, 1200, 37);
  assert.deepEqual(queen([waiting, ground]), [0, 1200, 37, 1]);
  assert.equal(queen([waiting]), undefined, "no start on the ground there");
  // One that can't be used doesn't keep another out, nor add its rank, in either order.
  const usable = file(QUEEN, 0, 900, 38, 5);
  assert.deepEqual(queen([waiting, usable]), [0, 900, 38, 4]);
  assert.deepEqual(queen([usable, waiting]), [0, 900, 38, 4]);
  // Swapped into the only other quest there, the disc's own file still tells the ground.
  const swapped = file(QUEEN, 0, 1200, 2500);
  assert.deepEqual(queen([waiting, ground], [waiting, swapped]), [0, 1200, 37, 1]);
});

test("encodeAdded lays out sizes, overlays, names and each map's monsters", () => {
  const out = encodeAdded(tables([monster(RATHALOS, 6)]));
  assert.equal(out.readUInt32LE(0), ADDED_MAGIC);
  const [sizes, overlays, names, dir] = [8, 12, 16, 20].map((at) => out.readUInt32LE(at));
  assert.equal(out.readUInt16LE(sizes! + RATHALOS * 4), 100);
  assert.equal(out.readUInt16LE(sizes! + RATHALOS * 4 + 2), 10);
  assert.equal(out[overlays! + RATHALOS], 0, "the Rathian group");
  assert.equal(out[overlays! + LARGE], 0xff, "Giadrome has none");
  const name = out.readUInt16LE(names! + RATHALOS * 2);
  assert.equal(out.toString("latin1", name, out.indexOf(0, name)), "Rathalos");
  assert.equal(out.readUInt16LE(names! + KUT_KU * 2), 0, "no name for a monster no map has");
  const at = dir! + MAP * 8;
  assert.deepEqual(
    [out.readUInt16LE(at), out.readUInt16LE(at + 2), out[at + 6], out[at + 7]],
    [1000, 100, 1, 1],
  );
  const entry = out.readUInt16LE(at + 4);
  assert.deepEqual([out[entry], out[entry + 1]], [RATHALOS, 6]);
  assert.ok(out.subarray(entry + 4, entry + 4 + RECORD).equals(record(RATHALOS)));
  assert.equal(out[dir! + 4 * 8 + 6], 0, "a map with none");
});

test("departing puts a monster of the quest's tier, or one up, on track 1, held until the pact is sealed", () => {
  const q = addedQuest();
  const seen = new Set<string>();
  for (let n = 1; n < 60 && seen.size < 2; n++) {
    const list = depart(q, n);
    assert.notEqual(q.cpu.u32(HEADER + 0x14), 0x600, "the tables are the copy");
    assert.equal(q.cpu.u8(T1_COUNT), 1);
    const em = q.cpu.u8(T1 + 0x14);
    assert.ok(em === KUT_KU || em === RATHALOS, `never Tigrex, two tiers up: ${em}`);
    const rec = q.cpu.u32(T1);
    assert.equal(q.cpu.u8(rec + 5), 7, "the quest's level");
    assert.equal(q.cpu.u16(rec + 0x2c), 4, "an index after the file's");
    assert.equal(q.cpu.u16(rec + 8), 5, "its own start");
    // The preload list names it.
    const tablesAt = (HEADER + q.cpu.u32(HEADER + 0x14)) >>> 0;
    const list0 = (HEADER + q.cpu.u32(tablesAt + 8)) >>> 0;
    assert.deepEqual([q.cpu.u32(list0), q.cpu.u32(list0 + 4)], [LARGE, em]);
    // The file is read afresh next time.
    assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff);
    assert.equal(trackCall(q), false, "the game's call goes on");
    assert.equal(q.cpu.u8(T1_REQUESTED), 1, "held");
    const card = list.find(penalty(ADDED));
    if (card) seen.add(card.penalty);
  }
  assert.deepEqual([...seen].sort(), ["Added monster: Rathalos", "Added monster: Yian Kut-Ku"]);
});

test("the quest start's spawn leaves the Added monster out, and track 1 keeps it", () => {
  const q = addedQuest();
  offering(q);
  const em = q.cpu.u8(T1 + 0x14);
  const { spawned, handled } = startSpawn(q);
  assert.ok(handled, "the blob made the game's call");
  assert.deepEqual(spawned, [LARGE], "the quest's own monster alone");
  assert.equal(q.called(), 1, "the game's result");
  assert.equal(q.cpu.u16(q.cpu.u32(T1)), em, "its record is back for track 1");
  // Sealed with the pact, the per-frame call lets it out through the game's spawn.
  const asked = stubSpawn(q);
  ownOut(q);
  take(q, penalty(ADDED));
  trackCall(q);
  assert.deepEqual(asked, [q.cpu.u32(T1)]);
});

test("not taken before the quest start's spawn, the Added monster is still left out", () => {
  const q = addedQuest();
  offering(q);
  take(q, () => false);
  trackCall(q);
  assert.equal(q.cpu.u8(T1_COUNT), 0, "dropped first");
  const { spawned, handled } = startSpawn(q);
  assert.ok(handled);
  assert.deepEqual(spawned, [LARGE], "the quest's own monster alone");
});

test("the quest start's spawn is the game's own where no Added monster is held", () => {
  // None added: the quest's tables are the file's.
  const none = addedQuest(null);
  depart(none, 1);
  assert.equal(startSpawn(none).handled, false);
  // Added, then let out with the pact: the game's call as it was.
  const q = addedQuest();
  offering(q);
  take(q, penalty(ADDED));
  trackCall(q);
  assert.equal(startSpawn(q).handled, false);
  // Added and held: another call of hook 8's is left alone.
  offering(q);
  assert.equal(startSpawn(q, 0x08871000).handled, false);
});

test("the Added monster sealed is let out by the game's spawn, not the per-frame call, and joins the goals", () => {
  const q = addedQuest();
  offering(q);
  const em = q.cpu.u8(T1 + 0x14);
  const asked = stubSpawn(q);
  ownOut(q);
  take(q, penalty(ADDED));
  assert.deepEqual(asked, [], "not before the per-frame call");
  assert.equal(trackCall(q), false, "the game's call goes on");
  assert.deepEqual(asked, [q.cpu.u32(T1)], "its record, to the game's spawn");
  assert.equal(q.cpu.u32(SLOTS + 4), UNIT + 0x100, "out in slot 1, track 1's");
  assert.equal(q.cpu.u8(T1_REQUESTED), 1, "the per-frame call keeps off it");
  assert.equal(q.cpu.u8(T1_COUNT), 1);
  for (const at of [0x730, 0x740]) {
    assert.equal(q.cpu.u32(QUEST + at), 0x11);
    assert.equal(q.cpu.u32(QUEST + at + 4), em | (1 << 16));
  }
  assert.equal(q.cpu.u8(GOAL_COUNT), 2, "both goals");
  // The quest's details list it.
  for (let k = 0; k < 5; k++) q.frame();
  trackCall(q);
  assert.equal(asked.length, 1, "let out once");
  assert.equal(q.cpu.u8(T1_REQUESTED), 1);
});

test("sealed, it waits for the quest's own monster to take slot 0, two minutes at most", () => {
  // Still to come: it waits, and comes out once the quest's own is out.
  let q = addedQuest();
  offering(q);
  let asked = stubSpawn(q);
  take(q, penalty(ADDED));
  for (let k = 0; k < 5; k++) trackCall(q);
  assert.deepEqual(asked, [], "track 0's monster isn't out yet");
  assert.equal(q.cpu.u8(T1_REQUESTED), 1, "held meanwhile");
  ownOut(q);
  trackCall(q);
  assert.equal(asked.length, 1);
  assert.equal(q.cpu.u32(SLOTS + 4), UNIT + 0x100, "in slot 1");
  // Never out: let out after the wait anyway.
  q = addedQuest();
  offering(q);
  asked = stubSpawn(q);
  take(q, penalty(ADDED));
  for (let k = 1; k < ADDED_WAIT; k++) trackCall(q);
  assert.deepEqual(asked, [], "not before the wait is up");
  trackCall(q);
  assert.equal(asked.length, 1, "after it");
  // Track 0 has none to come: out at once, slot 0 free.
  q = addedQuest();
  offering(q);
  asked = stubSpawn(q);
  q.cpu.setU8(T0_CURRENT, q.cpu.u8(T0_COUNT));
  take(q, penalty(ADDED));
  trackCall(q);
  assert.equal(asked.length, 1);
});

test("sealed with no free slot, it's tried again at the next per-frame call", () => {
  const q = addedQuest();
  offering(q);
  let free = false;
  const asked = stubSpawn(q, () => free);
  ownOut(q);
  take(q, penalty(ADDED));
  trackCall(q);
  assert.equal(asked.length, 1);
  assert.equal(q.cpu.u8(T1_REQUESTED), 1, "still held from the per-frame call");
  free = true;
  trackCall(q);
  trackCall(q);
  assert.equal(asked.length, 2, "out at the second try, and then left be");
});

test("sealed, it isn't let out where the tables were rewritten, nor without the monster manager", () => {
  // Another feature's tables on track 1 since: given up.
  let q = addedQuest();
  offering(q);
  let asked = stubSpawn(q);
  ownOut(q);
  take(q, penalty(ADDED));
  const rec = q.cpu.u32(T1);
  q.cpu.setU32(T1, 0x09a00000);
  q.cpu.setU8(T1_REQUESTED, 0);
  trackCall(q);
  q.cpu.setU32(T1, rec);
  trackCall(q);
  assert.deepEqual(asked, []);
  assert.equal(q.cpu.u8(T1_REQUESTED), 0, "left alone");
  // No monster manager this frame: tried again once there is one.
  q = addedQuest();
  offering(q);
  asked = stubSpawn(q);
  ownOut(q);
  take(q, penalty(ADDED));
  q.cpu.setU32(0x09c121b0, 0);
  trackCall(q);
  assert.deepEqual(asked, []);
  q.cpu.setU32(0x09c121b0, MANAGER);
  trackCall(q);
  assert.equal(asked.length, 1);
});

test("not taken, the Added monster's track is emptied", () => {
  const q = addedQuest();
  offering(q);
  trackCall(q);
  assert.equal(q.cpu.u8(T1_REQUESTED), 1);
  take(q, () => false);
  trackCall(q);
  assert.equal(q.cpu.u8(T1_COUNT), 0);
  assert.equal(q.cpu.u32(T1), 0);
  assert.equal(q.cpu.u8(GOAL_COUNT), 1);
  assert.equal(q.cpu.u32(QUEST + 0x730), 0);
});

test("a pact taken beside it, but not it, still empties its track", () => {
  const q = addedQuest();
  offering(q);
  take(q, (o) => !ADDED.test(o.penalty));
  trackCall(q);
  assert.equal(q.cpu.u8(T1_COUNT), 0);
});

test("held until the window is decided: a quest with no pacts empties the track", () => {
  const q = addedQuest();
  q.cpu.setU8(QUEST + 0x716, 0);
  // Online after the load (the window then skips the pact): the track is let go of, never let out.
  for (let n = 1; n < 3; n++) {
    q.setUpQuest(90000 + n);
    q.cpu.setU8(HEADER + 0x68, MAP);
    q.cpu.setU32(HEADER + 0x608, 0x680);
    q.cpu.load(HEADER + 0x680, [LARGE, 0xffffffff, 0xffffffff, 0xffffffff]);
    smallMonsters(q, { groups: [], records: 0xffffffff });
    load(q, 1);
    load(q, 2, 1);
    fillTracks(q);
    trackCall(q);
    assert.equal(q.cpu.u8(T1_REQUESTED), 1, "held before the window");
    q.setOnline(true);
    q.settle();
    q.frame();
    trackCall(q);
    assert.equal(q.cpu.u8(T1_COUNT), 0, "emptied once skipped");
    q.setOnline(false);
  }
});

test("the hold lets go of a track that isn't the Added monster's", () => {
  const q = addedQuest();
  offering(q);
  q.cpu.setU32(T1, 0x09a00000); // another feature's tables (an endless hunt's)
  q.cpu.setU8(T1_REQUESTED, 0);
  trackCall(q);
  assert.equal(q.cpu.u8(T1_REQUESTED), 0, "left alone");
  assert.equal(q.cpu.u8(T1_COUNT), 1);
});

test("the Added monster keeps Break and Unseen out of its window", () => {
  const q = addedQuest();
  for (let n = 1; n < 400; n++) {
    const list = depart(q, n);
    if (!list.some(penalty(ADDED))) continue;
    assert.ok(!list.some(penalty(/^Break|^Unseen/)), list.map((o) => o.penalty).join(", "));
  }
});

test("Capture or nothing comes beside it only where it can be captured", () => {
  // Rathalos and Kut-Ku can't be captured here (the harness's list is Giadrome alone).
  const q = addedQuest();
  for (let n = 1; n < 400; n++) {
    const list = depart(q, n);
    if (list.some(penalty(ADDED))) assert.ok(!list.some(penalty(/^Capture or nothing/)));
  }
});

test("no Added monster without its tables, its track call or its start spawn", () => {
  neverAdded(addedQuest(null));
  setAdded({ data: encodeAdded(tables()), tracks: 0, start: START, spawn: SPAWN, buf: BUF });
  const q = quest();
  setAdded(null);
  neverAdded(q);
  // Nor without the quest start's spawn, where it would come out unheld.
  setAdded({ data: encodeAdded(tables()), tracks: TRACKS, start: 0, spawn: SPAWN, buf: BUF });
  const r = quest();
  setAdded(null);
  neverAdded(r);
  // Nor without the game's spawn, which lets it out.
  setAdded({ data: encodeAdded(tables()), tracks: TRACKS, start: START, spawn: 0, buf: BUF });
  const s = quest();
  setAdded(null);
  neverAdded(s);
});

test("no Added monster on a training, Challenge or unranked quest", () => {
  const q = addedQuest();
  neverAdded(q, { id: 20001 });
  neverAdded(q, { id: 61001 });
  neverAdded(q, { rank: 3 });
  neverAdded(q, { rank: 4 });
});

test("no Added monster where the second goal is taken", () => {
  neverAdded(addedQuest(), { secondGoal: true });
});

test("no Added monster beside a Paw Pass's goal, which time over wins anyway", () => {
  neverAdded(addedQuest(), { passGoal: true });
  assert.ok(offering(addedQuest()), "the same quest as a hunt offers it");
});

test("no Added monster where a wave already has a second monster, or the preload list is full", () => {
  const q = addedQuest();
  neverAdded(q, { twoRecords: true });
  neverAdded(q, { listFull: true });
});

test("no Added monster where an area's small monsters need more than the two model slots its track leaves", () => {
  const q = addedQuest();
  const VELOCIPREY = 16,
    VESPOID = 19,
    HERMITAUR = 66;
  // Jungle Menace's area: three species, which only fit beside one large monster.
  neverAdded(q, { smalls: { groups: [[VESPOID, HERMITAUR, 9]] } });
  // A later group's list counts too.
  neverAdded(q, { smalls: { groups: [[VELOCIPREY], [VESPOID, HERMITAUR, VELOCIPREY]] } });
  // Records that can't be read: none added, rather than a guess.
  neverAdded(q, { smalls: { groups: [[VELOCIPREY]], records: 0x6800 } });
  // Two species fit, a species named twice and the -1s counted once.
  offering(q, { smalls: { groups: [[VESPOID, HERMITAUR | (1 << 16), VESPOID]] } });
  offering(q, { smalls: { groups: [[VELOCIPREY], [VESPOID, HERMITAUR]] } });
  // An area with no records or no preload list loads none.
  for (const none of [0, 0xffffffff]) {
    offering(q, { smalls: { groups: [[VESPOID, HERMITAUR, 9]], records: none } });
    offering(q, { smalls: { groups: [[VESPOID, HERMITAUR, 9]], preload: none } });
  }
});

test("no Added monster where an area's small monsters leave its stage too little room", () => {
  const VESPOID = 19,
    HERMITAUR = 66;
  // Each species 100 + 10: the quest's own and the Added monster 220, the area's small monsters' models 200.
  const room = (n: number, stage = STAGE) =>
    addedQuest(tables(undefined, undefined, undefined, new Map([[stage, n]])));
  const smalls: Smalls = { groups: [[VESPOID, HERMITAUR]] };
  offering(room(420), { smalls });
  neverAdded(room(419), { smalls });
  // The largest of the area's groups counts.
  neverAdded(room(419), { smalls: { groups: [[VESPOID], [VESPOID, HERMITAUR]] } });
  offering(room(320), { smalls: { groups: [[VESPOID], [HERMITAUR]] } });
  // An area of no small monsters still needs its stage's room for the two tracks.
  offering(room(220));
  neverAdded(room(219));
  // A stage the disc's quests never load, or no areas at all: none added.
  neverAdded(room(100_000, STAGE + 1), { smalls });
  neverAdded(room(100_000), { smalls: null });
  // A small monster whose model isn't known: none added.
  const unknown = addedQuest(
    tables(undefined, undefined, (em) =>
      em === HERMITAUR ? { model: 0xffffffff, sound: 10 } : { model: 100, sound: 10 },
    ),
  );
  neverAdded(unknown, { smalls });
  offering(unknown, { smalls: { groups: [[VESPOID]] } });
});

test("Infested isn't offered beside a held Added monster, whose room its small monsters may take", () => {
  const ROAM_MAP = 2; // the map the harness's roam puts the quest on
  const VESPOID = 19,
    BULLFANGO = 5;
  const t = tables();
  t.maps = new Map([[ROAM_MAP, t.maps.get(MAP)!]]);
  const donor = (stage: number) => {
    const r = Buffer.alloc(RECORD);
    r.writeUInt16LE(BULLFANGO, 0);
    r[4] = 3;
    return { stage, species: [BULLFANGO], records: [r] };
  };
  setAdded({ data: encodeAdded(t), tracks: TRACKS, start: START, spawn: SPAWN, buf: BUF });
  setInfest({
    data: encodeInfest(new Map([[ROAM_MAP, [donor(CAMP + 1), donor(CAMP + 2)]]]), new Map()),
    spawn: 0x09ab2958,
  });
  const q = quest();
  setAdded(null);
  setInfest(null);
  q.roam(4);
  const s: Setup = { map: ROAM_MAP, smalls: { groups: [[VESPOID]] } };
  const INFESTED = /^Infested/;
  for (let n = 1; n < 150; n++) {
    const list = depart(q, n, s);
    assert.equal(q.cpu.u8(T1_COUNT), 1, "an Added monster held");
    assert.ok(!list.some(penalty(INFESTED)), `quest ${n} offered Infested`);
  }
  // Without one (the preload list full), Infested is offered.
  for (let n = 1; ; n++) {
    assert.ok(n < 2000, "Infested never offered");
    const list = depart(q, n, { ...s, listFull: true });
    assert.equal(q.cpu.u8(T1_COUNT), 0, "none held");
    if (list.some(penalty(INFESTED))) break;
  }
});

test("smallAreas reads each set's areas and each group's species, once each", () => {
  const p = Buffer.alloc(0x800);
  p.writeUInt32LE(0x100, 0x18);
  p.writeUInt32LE(0x110, 0x100);
  p.writeUInt32LE(0x110, 0x104); // a second set, the same areas
  // Two areas: stage 5 of two groups, stage 6 of no records; then the end.
  [5, 0, 0x200, 0x300, 6, 0, 0x200, 0xffffffff].forEach((v, k) =>
    p.writeUInt32LE(v, 0x110 + k * 4),
  );
  [19, 66 | (1 << 16), 19, 0xffffffff, 16, 0xffffffff, 0xffffffff, 0xffffffff].forEach((v, k) =>
    p.writeUInt32LE(v >>> 0, 0x200 + k * 4),
  );
  [19, 0xfffe, 16, 0xffff].forEach((em, k) => p.writeUInt16LE(em, 0x300 + k * RECORD));
  const areas = [
    { stage: 5, groups: [[19, 66], [16]] },
    { stage: 6, groups: [] },
  ];
  assert.deepEqual(smallAreas(p), [...areas, ...areas]);
  // Unreadable: the sets, an area past the file, records with no end.
  const bad = Buffer.from(p);
  bad.writeUInt32LE(0x7ff0, 0x18);
  assert.equal(smallAreas(bad), null);
  const past = Buffer.from(p);
  past.writeUInt32LE(0x7f8, 0x100);
  assert.equal(smallAreas(past), null);
  const noEnd = Buffer.alloc(0x2000);
  p.copy(noEnd);
  for (let k = 0; k < 64; k++) noEnd.writeUInt16LE(19, 0x300 + k * RECORD);
  assert.equal(smallAreas(noEnd), null);
  // No sets at all: no areas.
  const none = Buffer.from(p);
  none.writeUInt32LE(0x140, 0x18);
  assert.deepEqual(smallAreas(none), []);
});

test("stageRooms takes the most the disc's quests load in each stage", () => {
  const sizes = Array.from({ length: SPECIES }, (_, em) =>
    em === TIGREX ? { model: 0xffffffff, sound: 10 } : { model: em * 100, sound: em },
  );
  /** A quest on `map` of `large` (a wave each, its records) with one area, stage 5, of `smalls`' groups. */
  const file = (map: number, large: number[][], smalls: number[][]) => {
    const p = Buffer.alloc(0x1000);
    large.forEach((wave, w) => {
      p.writeUInt16LE(1, 0x100 + w * 16);
      p.writeUInt32LE(0x400 + w * 0x100, 0x10c + w * 16);
      wave.forEach((em, k) => p.writeUInt16LE(em, 0x400 + w * 0x100 + k * RECORD));
      p.writeUInt16LE(0xffff, 0x400 + w * 0x100 + wave.length * RECORD);
    });
    p.writeUInt32LE(0x200, 0x18);
    p.writeUInt32LE(0x210, 0x200);
    [5, 0, 0x300, 0x800].forEach((v, k) => p.writeUInt32LE(v, 0x210 + k * 4));
    smalls.forEach((g, n) => {
      [0, 1, 2, 3].forEach((k) =>
        p.writeUInt32LE((g[k] ?? 0xffffffff) >>> 0, 0x300 + n * 16 + k * 4),
      );
      p.writeUInt16LE(n ? 0xfffe : 3, 0x800 + n * RECORD);
    });
    p.writeUInt16LE(0xffff, 0x800 + Math.max(1, smalls.length) * RECORD);
    return { payload: p, map, largeMonPtr: large.length ? 0x100 : 0 };
  };
  const rooms = stageRooms(
    [
      // Two tracks: track 0 Rathian then Fatalis (2, the larger), track 1 Rathalos (11).
      file(MAP, [[1, 11], [2]], [[3]]),
      // One track, but larger small monsters: the largest group counts.
      file(MAP, [[6]], [[4, 5], [3]]),
      // Sizes not known: no room from it.
      file(MAP, [[TIGREX]], [[90]]),
      // No large monster: only its small monsters.
      file(4, [], [[3]]),
    ],
    sizes,
  );
  // Track 0's largest model and sound (2: 200 + 2) and track 1's (11: 1100 + 11), and Kelbi's model (300).
  const twoTracks = 202 + 1111 + 300;
  // Kut-Ku's (6: 600 + 6), Mosswine's and Bullfango's models (400 + 500).
  const largerSmalls = 606 + 900;
  assert.equal(rooms.get(MAP)!.get(5), Math.max(twoTracks, largerSmalls));
  assert.deepEqual([...rooms.get(4)!], [[5, 300]]);
  // A small monster whose model isn't known counts nothing.
  const unknown = stageRooms([file(MAP, [[1]], [[TIGREX, 3]])], sizes);
  assert.equal(unknown.get(MAP)!.get(5), 101 + 300);
  // A map past the table, or a file whose areas can't be read: no room.
  assert.equal(stageRooms([file(ADDED_MAPS_PAST, [[1]], [[3]])], sizes).size, 0);
  const bad = file(MAP, [[1]], [[3]]);
  bad.payload.writeUInt32LE(0xfff0, 0x18);
  assert.equal(stageRooms([bad], sizes).size, 0);
});

test("a species the game loads in a stage of its own counts, once, as one of the area's", () => {
  const DESERT = 148; // the stage of quest 10212's crash: em 10, whatever the list says
  const OWN = 10;
  const VESPOID = 19,
    HERMITAUR = 66;
  const room = (kb: number) =>
    addedQuest(
      tables(
        undefined,
        undefined,
        undefined,
        new Map([
          [STAGE, kb],
          [DESERT, kb],
        ]),
      ),
    );
  const at = (stage: number, ...list: number[]) => ({ smalls: { stage, groups: [list] } });
  const q = room(100_000);
  neverAdded(q, at(DESERT, VESPOID, HERMITAUR));
  neverAdded(q, at(DESERT, VESPOID, HERMITAUR, OWN));
  offering(q, at(STAGE, VESPOID, HERMITAUR));
  offering(q, at(DESERT, VESPOID));
  offering(q, at(DESERT, VESPOID, OWN));
  // Its model takes room too: two tracks (110 each) and two small models (100 each).
  neverAdded(room(419), at(DESERT, VESPOID));
  offering(room(420), at(DESERT, VESPOID));
  offering(room(419), at(STAGE, VESPOID));
  assert.deepEqual(speciesLoaded(DESERT, [9, 23]), [OWN, 9, 23]);
  assert.deepEqual(speciesLoaded(DESERT, [9, OWN]), [OWN, 9]);
  assert.deepEqual(speciesLoaded(STAGE, [9, 23]), [9, 23]);
});

test("stageRooms counts the species the game loads in a stage of its own", () => {
  const sizes = Array.from({ length: SPECIES }, (_, em) => ({ model: em * 100, sound: 0 }));
  const file = (stage: number) => {
    const p = Buffer.alloc(0x400);
    p.writeUInt32LE(0x200, 0x18);
    p.writeUInt32LE(0x210, 0x200);
    [stage, 0, 0x300, 0x340].forEach((v, k) => p.writeUInt32LE(v, 0x210 + k * 4));
    [9, 0xffffffff, 0xffffffff, 0xffffffff].forEach((v, k) => p.writeUInt32LE(v, 0x300 + k * 4));
    p.writeUInt16LE(9, 0x340);
    p.writeUInt16LE(0xffff, 0x340 + RECORD);
    return { payload: p, map: MAP, largeMonPtr: 0 };
  };
  const rooms = stageRooms([file(148), file(5)], sizes).get(MAP)!;
  assert.deepEqual([rooms.get(148), rooms.get(5)], [1900, 900]);
});

test("encodeAdded lays out each map's stages' rooms after its monsters, in KB", () => {
  // Sizes in bytes: rounded up to KB; rooms rounded down.
  const t: AddedTables = {
    sizes: Array.from({ length: SPECIES }, (_, em) => ({
      model: em === RATHALOS ? 1024 * 1024 + 1 : 0xffffffff,
      sound: 10 * 1024,
    })),
    maps: new Map([
      [
        MAP,
        {
          model: 2048 * 1024 + 1023,
          sound: 100 * 1024,
          monsters: [monster(RATHALOS)],
          stages: new Map([
            [9, 900 * 1024 + 1023],
            [STAGE, 300 * 1024],
          ]),
        },
      ],
    ]),
  };
  const out = encodeAdded(t);
  const sizes = out.readUInt32LE(8);
  assert.equal(out.readUInt16LE(sizes + RATHALOS * 4), 1025, "rounded up");
  assert.equal(out.readUInt16LE(sizes + KUT_KU * 4), 0xffff, "unknown");
  const at = out.readUInt32LE(20) + MAP * 8;
  assert.equal(out.readUInt16LE(at), 2048, "rounded down");
  assert.equal(out[at + 7], 2);
  const stages = out.readUInt16LE(at + 4) + out[at + 6]! * ADDED_ENTRY;
  assert.deepEqual(
    [0, 1, 2, 3].map((k) => out.readUInt16LE(stages + k * 2)),
    [STAGE, 300, 9, 900],
    "by stage, rounded down",
  );
  // Past what the entry holds: an error rather than a wrong table.
  const many = new Map(Array.from({ length: 256 }, (_, k) => [k + 1, 100]));
  assert.throws(() => encodeAdded(tables(undefined, undefined, undefined, many)), /too large/);
  assert.throws(
    () => encodeAdded(tables(undefined, undefined, undefined, new Map([[0x10000, 100]]))),
    /past 16 bits/,
  );
});

test("no Added monster on an endless hunt or Snappy Litter!, whose tables are their own", () => {
  for (const name of ["rf_endless_on", "rf_overrun_on"] as const) {
    const fn = 0x08a00000;
    const q = addedQuest(tables(), { [name]: fn });
    q.cpu.native.set(fn, () => 1);
    neverAdded(q);
  }
});

test("taking the quest again in the same round adds the same monster, whatever the frame", () => {
  const drawn = new Set<number>();
  for (let frames = 0; frames < 16; frames++) {
    const q = addedQuest();
    for (let f = 0; f < frames; f++) q.frame();
    depart(q, 1);
    drawn.add(q.cpu.u8(T1 + 0x14));
  }
  assert.equal(drawn.size, 1);
});

test("a new round (a quest cleared, a night's sleep) may add another monster", () => {
  const drawn = new Set<number>();
  const q = addedQuest();
  for (let n = 1; n < 16 && drawn.size < 2; n++) {
    depart(q, n); // the round is the clock's (pact-harness.ts)
    drawn.add(q.cpu.u8(T1 + 0x14));
  }
  assert.deepEqual(
    [...drawn].sort((a, b) => a - b),
    [KUT_KU, RATHALOS],
  );
});

test("no Added monster online", () => {
  neverAdded(addedQuest(), { online: true });
});

test("no Added monster on a map with none, or at a rank the map's monsters aren't met at", () => {
  const q = addedQuest();
  neverAdded(q, { map: 4 });
  neverAdded(q, { map: 70 });
  neverAdded(q, { rank: 2 }); // High Rank: the table's are Low Rank's
});

test("the Added monster isn't one the quest has", () => {
  const q = addedQuest(tables([monster(LARGE), monster(KUT_KU)]));
  for (let n = 1; n < 30; n++) {
    depart(q, n);
    assert.equal(q.cpu.u8(T1 + 0x14), KUT_KU);
  }
  neverAdded(addedQuest(tables([monster(LARGE)])));
});

test("no Added monster past the map's room for models or sounds, or where sizes aren't known", () => {
  neverAdded(addedQuest(tables(undefined, { model: 150, sound: 100 })));
  neverAdded(addedQuest(tables(undefined, { model: 1000, sound: 15 })));
  neverAdded(
    addedQuest(
      tables(undefined, undefined, (em) =>
        em === LARGE ? { model: 0xffffffff, sound: 10 } : { model: 100, sound: 10 },
      ),
    ),
  );
  // Only the one that fits.
  const q = addedQuest(
    tables(undefined, { model: 250, sound: 100 }, (em) => ({
      model: em === RATHALOS ? 200 : 100,
      sound: 10,
    })),
  );
  for (let n = 1; n < 30; n++) {
    depart(q, n);
    assert.equal(q.cpu.u8(T1 + 0x14), KUT_KU);
  }
});

test("a monster with an overlay only beside one that needs the same, or none", () => {
  // The quest's Kut-Ku needs its overlay: Gypceros shares it, Rathian doesn't.
  const q = addedQuest(tables([monster(GYPCEROS), monster(RATHIAN)]));
  for (let n = 1; n < 40; n++) {
    depart(q, n, { em: KUT_KU });
    assert.equal(q.cpu.u8(T1 + 0x14), GYPCEROS);
  }
  // Beside Giadrome, which needs none, Rathian comes too.
  const seen = new Set<number>();
  for (let n = 1; n < 40; n++) {
    depart(q, n);
    seen.add(q.cpu.u8(T1 + 0x14));
  }
  assert.deepEqual(
    [...seen].sort((a, b) => a - b),
    [RATHIAN, GYPCEROS],
  );
});

test("sealing without the Added monster's offer drawn leaves the quest as it was", () => {
  const q = addedQuest();
  for (let n = 1; n < 400; n++) {
    const list = depart(q, n);
    if (list.some(penalty(ADDED))) continue;
    seal(q);
    closeWindow(q);
    trackCall(q);
    assert.equal(q.cpu.u8(T1_COUNT), 0);
    assert.equal(q.cpu.u8(GOAL_COUNT), 1);
    return;
  }
  throw new Error("every window offered it");
});
