/** The Hunter's Pact's Added monster: its tables (pact-added.ts) and the blob's load, hold and seal (pact-added.c). */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ADDED_MAGIC,
  encodeAdded,
  RECORD,
  SPECIES,
  tracksOf,
  type AddedMonster,
  type AddedTables,
} from "../src/patches/pact-added.js";
import {
  HEADER,
  LARGE,
  QUEST,
  quest,
  offers,
  seal,
  closeWindow,
  setAdded,
  take,
  type Quest,
} from "./pact-harness.js";
import { penalty } from "./pact-helpers.js";

const ADDED = /^Added monster/;
/** The per-frame track call's target, as findTrackCall gives it on EU. */
const TRACKS = 0x0886a648;
/** The quest start's spawn, as findStartSpawnCall gives it on EU. */
const START = 0x08871bc4;
const BUF = 0x09e80000;
const LOAD = 0x09c50000;
/** The quest object's tracks: track 1's record pointers, species, count, current and "load requested". */
const T0 = QUEST + 0x768;
const T1 = QUEST + 0x794;
const T1_COUNT = T1 + 0x1e;
const T1_REQUESTED = T1 + 0x25;
const GOAL_COUNT = QUEST + 0x67c;

const MAP = 3;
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

function tables(
  monsters: AddedMonster[] = [monster(KUT_KU), monster(RATHALOS), monster(TIGREX)],
  room = { model: 1000, sound: 100 },
  sizes: (em: number) => { model: number; sound: number } = () => ({ model: 100, sound: 10 }),
): AddedTables {
  return {
    sizes: Array.from({ length: SPECIES }, (_, em) => sizes(em)),
    maps: new Map([[MAP, { ...room, monsters }]]),
  };
}

function addedQuest(
  t: AddedTables | null = tables(),
  others?: { rf_endless_on?: number; rf_overrun_on?: number },
) {
  setAdded(t && { data: encodeAdded(t), tracks: TRACKS, start: START, buf: BUF, others });
  const q = quest();
  setAdded(null);
  return q;
}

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
  /** The file's small monsters (`smallMonsters`). */
  smalls?: Smalls;
}

/** One area's small monsters: each group's preload list (species, -1 for none), and where the offsets point instead. */
interface Smalls {
  groups: number[][];
  /** The records' offset: 0 or -1 for none, or one past the file. */
  records?: number;
  /** The preload lists' offset: 0 or -1 for none. */
  preload?: number;
}

/** The small monster sets: offsets at 0x780, the area at 0x790, its preload lists at 0x7b0, its records at 0x7d0. */
function smallMonsters(q: Quest, s: Smalls) {
  const { cpu } = q;
  cpu.setU32(HEADER + 0x18, 0x780);
  cpu.load(HEADER + 0x780, [0x790, 0]);
  cpu.load(HEADER + 0x790, [3, 0, s.preload ?? 0x7b0, s.records ?? 0x7d0, 0, 0, 0, 0]);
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
  if (s.smalls) smallMonsters(q, s.smalls);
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

test("encodeAdded lays out sizes, overlays, names and each map's monsters", () => {
  const out = encodeAdded(tables([monster(RATHALOS, 6)]));
  assert.equal(out.readUInt32LE(0), ADDED_MAGIC);
  const [sizes, overlays, names, dir] = [8, 12, 16, 20].map((at) => out.readUInt32LE(at));
  assert.equal(out.readUInt32LE(sizes! + RATHALOS * 8), 100);
  assert.equal(out.readUInt32LE(sizes! + RATHALOS * 8 + 4), 10);
  assert.equal(out[overlays! + RATHALOS], 0, "the Rathian group");
  assert.equal(out[overlays! + LARGE], 0xff, "Giadrome has none");
  const name = out.readUInt16LE(names! + RATHALOS * 2);
  assert.equal(out.toString("latin1", name, out.indexOf(0, name)), "Rathalos");
  assert.equal(out.readUInt16LE(names! + KUT_KU * 2), 0, "no name for a monster no map has");
  const at = dir! + MAP * 16;
  assert.deepEqual(
    [out.readUInt32LE(at), out.readUInt32LE(at + 4), out.readUInt16LE(at + 12)],
    [1000, 100, 1],
  );
  const entry = out.readUInt32LE(at + 8);
  assert.deepEqual([out[entry], out[entry + 1]], [RATHALOS, 6]);
  assert.ok(out.subarray(entry + 4, entry + 4 + RECORD).equals(record(RATHALOS)));
  assert.equal(out.readUInt16LE(dir! + 4 * 16 + 12), 0, "a map with none");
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
  // Sealed with the pact, the per-frame call lets it out.
  take(q, penalty(ADDED));
  trackCall(q);
  assert.equal(q.cpu.u8(T1_REQUESTED), 0);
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

test("the Added monster sealed is let out and joins the goals", () => {
  const q = addedQuest();
  offering(q);
  const em = q.cpu.u8(T1 + 0x14);
  take(q, penalty(ADDED));
  trackCall(q);
  assert.equal(q.cpu.u8(T1_REQUESTED), 0, "let out");
  assert.equal(q.cpu.u8(T1_COUNT), 1);
  for (const at of [0x730, 0x740]) {
    assert.equal(q.cpu.u32(QUEST + at), 0x11);
    assert.equal(q.cpu.u32(QUEST + at + 4), em | (1 << 16));
  }
  assert.equal(q.cpu.u8(GOAL_COUNT), 2, "both goals");
  // The quest's details list it.
  for (let k = 0; k < 5; k++) q.frame();
  trackCall(q);
  assert.equal(q.cpu.u8(T1_REQUESTED), 0, "and stays out");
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
  setAdded({ data: encodeAdded(tables()), tracks: 0, start: START, buf: BUF });
  const q = quest();
  setAdded(null);
  neverAdded(q);
  // Nor without the quest start's spawn, where it would come out unheld.
  setAdded({ data: encodeAdded(tables()), tracks: TRACKS, start: 0, buf: BUF });
  const r = quest();
  setAdded(null);
  neverAdded(r);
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

test("no Added monster on an endless hunt or Snappy Litter!, whose tables are their own", () => {
  for (const name of ["rf_endless_on", "rf_overrun_on"] as const) {
    const fn = 0x08a00000;
    const q = addedQuest(tables(), { [name]: fn });
    q.cpu.native.set(fn, () => 1);
    neverAdded(q);
  }
});

test("the first quest after booting doesn't always draw the same monster", () => {
  const drawn = new Set<number>();
  for (let frames = 0; frames < 16 && drawn.size < 2; frames++) {
    const q = addedQuest();
    for (let f = 0; f < frames; f++) q.frame();
    depart(q, 1);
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
