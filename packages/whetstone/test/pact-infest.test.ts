/** The Hunter's Pact's Infested: its table (pact-infest.ts) and the blob's seal and respawns (pact-infest.c). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RECORD } from "../src/patches/pact-added.js";
import {
  encodeInfest,
  INFEST_DONORS,
  INFEST_HEAD,
  INFEST_MAGIC,
  keepDonors,
  pickTargets,
  scanInfest,
  smallAreas,
  type InfestDonor,
} from "../src/patches/pact-infest.js";
import {
  CAMP,
  EXTERNS,
  HEADER,
  HUD,
  LARGE,
  MANAGER,
  QUEST,
  SAVE,
  quest,
  offers,
  setInfest,
  take,
  type Quest,
} from "./pact-harness.js";
import { penalty } from "./pact-helpers.js";
import { defines } from "../scripts/editor/tables.js";

const INFESTED = /^Infested/;
const SPAWN = 0x09ab2958;
const MAP = 2; // the map `roam` puts the quest on
const VELOCIPREY = 16;
const BULLFANGO = 5;
const APTONOTH = 12;
const KELBI = 3;
const GENPREY = 13;
const HORNETAUR = 24;
/** A second area of the quest's own, with a herd: its preload list and records. */
const HERD_PRELOAD = HEADER + 0xa00;
const HERD = HEADER + 0xa20;
/** An area's records that are only the end. */
const EMPTY = HEADER + 0xc00;
/** Past the quest file's 0x6800 bytes, the most the loader reads. */
const FAR = HEADER + 0x7000;
const STAGE = SAVE + 0x6af0e;
const SETS = HEADER + 0x800;
const RECS = HEADER + 0x860;
const STATE = 0x2e;
const HP = 0x32;
const SLOT = 0x34;

function smallRecord(em: number, count = 1): Buffer {
  const r = Buffer.alloc(RECORD);
  r.writeUInt16LE(em, 0);
  r[4] = count;
  r.writeFloatLE(500, 0x20);
  return r;
}

const donor = (stage: number, em = BULLFANGO, n = 2): InfestDonor => ({
  stage,
  species: [em],
  records: Array.from({ length: n }, () => smallRecord(em, 3)),
});

/** The map's donors: the Base Camp's (never taken), area 1's (the quest has its own; one record, so the entries differ in length) and area 2's. */
const DONORS = new Map([[MAP, [donor(CAMP), donor(CAMP + 1, BULLFANGO, 1), donor(CAMP + 2)]]]);

/** The map's hunter, which takes the herbivores' place. */
const TARGETS = new Map([[MAP, VELOCIPREY]]);

function infestQuest(
  spawn: number | null = SPAWN,
  donors = DONORS,
  targets = TARGETS,
  others?: {
    rf_endless_on?: number;
    rf_overrun_on?: number;
    rf_emergency_on?: number;
    rf_emergency_beside?: number;
  },
) {
  setInfest({ data: encodeInfest(donors, targets), spawn: spawn ?? 0, others });
  const q = quest();
  setInfest(null);
  q.roam(4);
  return q;
}

interface Setup {
  /** The quest's own small monsters: one Velociprey in area 1; none, where false. */
  own?: boolean;
  online?: boolean;
  rank?: number;
  id?: number;
  /** The quest's goal: to hunt this emID. */
  goal?: number;
  /** The quest's goal: a delivery. */
  delivery?: boolean;
  /** A second area of its own, CAMP + 3: Aptonoth and a Kelbi, then (after 0xFFFE) Aptonoth beside Velociprey. */
  herd?: boolean;
  /** The area the hunter is in (area 1). */
  at?: number;
  /** Area 1's Velociprey: this many records (one). */
  many?: number;
  /** A trigger on kills of this emID (header +0x28). */
  trigger?: number;
  /** Area 1's records as two groups: a Velociprey, then (after 0xFFFE) a Bullfango. */
  groups?: boolean;
  /** The file's sets: the same list this many times (three). */
  sets?: number;
  /** The set in use (0). */
  set?: number;
  /** The quest's large monster (77). */
  large?: number;
  /**
   * Area 2 listed with no small monsters: its records just the end, or no records at all; or
   * "far", a Velociprey at an offset past the quest's file.
   */
  empty?: "end" | "none" | "far";
  /** The quest's map (2). */
  map?: number;
}

/**
 * A quest on the map, as the game sets it up: its spawn sets (three, the same
 * list: area 1, a Velociprey) in the file, the quest object pointing at them,
 * the hunter in area 1; the window's offers.
 */
function start(q: Quest, n: number, s: Setup = {}) {
  q.setUpQuest(90000 + n, s.rank ?? 1);
  const { cpu } = q;
  if (s.large) cpu.setU16(HEADER + 0x640, s.large);
  cpu.setU16(HEADER + 0x64, s.id ?? 1001);
  cpu.setU8(HEADER + 0x68, s.map ?? MAP);
  cpu.setU32(QUEST + 0x50, HEADER);
  cpu.load(
    HEADER + 0x6c,
    s.goal ? [0x01, s.goal | (1 << 16)] : s.delivery ? [0x02, 211 | (1 << 16)] : [0, 0],
  );
  cpu.load(HEADER + 0x28, s.trigger ? [0x01, s.trigger | (6 << 16) | (1 << 24)] : [0, 0]);
  if (s.own ?? true) {
    cpu.setU32(HEADER + 0x18, 0x800);
    const sets = s.sets ?? 3;
    cpu.load(SETS, [...Array.from({ length: sets }, () => 0x810), 0]);
    cpu.load(SETS + 0x10, [CAMP + 1, 0, 0x850, 0x860, 0, 0, 0, 0, 0, 0, 0, 0]);
    if (s.herd) {
      cpu.load(SETS + 0x20, [CAMP + 3, 0, 0xa00, 0xa20]);
      cpu.load(HERD_PRELOAD, [APTONOTH, KELBI, 0xffffffff, 0xffffffff]);
      cpu.load(HERD_PRELOAD + 16, [APTONOTH, VELOCIPREY, 0xffffffff, 0xffffffff]);
      const recs = [APTONOTH, KELBI, 0xfffe, APTONOTH, VELOCIPREY, 0xffff];
      recs.forEach((em, k) => {
        if (em >= 0xfffe) cpu.setU16(HERD + k * RECORD, em);
        else {
          cpu.write(HERD + k * RECORD, smallRecord(em, 3));
          cpu.setU16(HERD + k * RECORD + 2, 2);
        }
      });
    }
    if (s.empty) {
      const off = { end: 0xc00, none: 0, far: FAR - HEADER }[s.empty];
      cpu.load(SETS + 0x20, [CAMP + 2, 0, 0x850, off]);
      cpu.setU16(EMPTY, 0xffff);
      cpu.write(FAR, smallRecord(VELOCIPREY, 2));
      cpu.setU16(FAR + RECORD, 0xffff);
    }
    cpu.load(SETS + 0x50, [VELOCIPREY, 0xffffffff, 0xffffffff, 0xffffffff]);
    const many = s.many ?? 1;
    for (let k = 0; k < many; k++) {
      const rec = RECS + k * RECORD;
      cpu.write(rec, smallRecord(VELOCIPREY, 2));
      cpu.setU16(rec + STATE, 2);
      cpu.setU16(rec + HP, 0xffff);
      cpu.setU8(rec + SLOT, 0xff);
      cpu.setU16(rec + 0x2c, 5 + k);
    }
    cpu.setU16(RECS + many * RECORD, 0xffff);
    if (s.groups) {
      cpu.setU16(RECS + RECORD, 0xfffe);
      cpu.write(RECS + 2 * RECORD, smallRecord(BULLFANGO, 2));
      cpu.setU16(RECS + 2 * RECORD + STATE, 2);
      cpu.setU16(RECS + 2 * RECORD + HP, 0xffff);
      cpu.setU8(RECS + 2 * RECORD + SLOT, 0xff);
      cpu.setU16(RECS + 3 * RECORD, 0xffff);
    }
    cpu.setU32(QUEST + 0x718, SETS);
  } else {
    // As the game loads one: +0x718 is the file plus a header +0x18 of 0, the header itself.
    cpu.setU32(HEADER + 0x18, 0);
    cpu.setU32(HEADER, 0x4c); // a quest file's first word, which read as a set would name an area list
    cpu.setU32(QUEST + 0x718, HEADER);
  }
  cpu.setU8(QUEST + 0x20, s.set ?? 0);
  cpu.setU16(STAGE, s.at ?? CAMP + 1);
  q.setOnline(s.online ?? false);
  q.settle();
  return offers(q.frame());
}

function offering(
  q: Quest,
  s: Setup = {},
  want: (o: { penalty: string; reward: string }) => boolean = penalty(INFESTED),
) {
  for (let n = 1; n < 2000; n++) {
    if (start(q, n, s).some(want)) return;
  }
  throw new Error("Infested never offered");
}

function never(q: Quest, s: Setup = {}) {
  for (let n = 1; n < 150; n++) assert.ok(!start(q, n, s).some(penalty(INFESTED)), `quest ${n}`);
}

/** The area list the quest object's set `set` points at now: { stage, preload, records } each. */
function areas(q: Quest, set = 0) {
  const sets = q.cpu.u32(QUEST + 0x718);
  let at = (HEADER + q.cpu.u32(sets + set * 4)) >>> 0;
  const out: { stage: number; preload: number; records: number }[] = [];
  for (; q.cpu.u32(at); at += 16) {
    out.push({
      stage: q.cpu.u32(at),
      preload: (HEADER + q.cpu.u32(at + 8)) >>> 0,
      records: (HEADER + q.cpu.u32(at + 12)) >>> 0,
    });
  }
  return out;
}

/** The game's spawn, stubbed: the records it was asked for; `unit` what it gives back. */
function stubSpawn(q: Quest, unit = () => 0x090c0000) {
  const asked: number[] = [];
  q.cpu.native.set(SPAWN, () => {
    assert.equal(q.cpu.reg[4]! >>> 0, MANAGER, "the monster manager");
    const rec = q.cpu.reg[5]! >>> 0;
    asked.push(rec);
    assert.equal(q.cpu.u16(rec + STATE), 2, "let out as the area's entry does");
    assert.equal(q.cpu.u16(rec + HP), 0xffff, "health unset");
    assert.equal(q.cpu.u8(rec + SLOT), 0xff);
    return unit();
  });
  return asked;
}

/** A kill, as the game's: the count down, the record killed (4) with more to come. */
function kill(q: Quest, rec: number) {
  q.cpu.setU8(rec + 4, q.cpu.u8(rec + 4) - 1);
  q.cpu.setU16(rec + STATE, 4);
  q.cpu.setU16(rec + HP, 0);
}

/** Quest frames for `ticks` of its clock. */
function run(q: Quest, ticks: number) {
  for (let k = 0; k < ticks; k++) {
    q.cpu.setU32(QUEST + 0x10, q.cpu.u32(QUEST + 0x10) - 1);
    q.frame();
  }
}

test("smallAreas reads every set's areas: preload species and the first group's records", () => {
  const p = Buffer.alloc(0x400);
  p.writeUInt32LE(0x100, 0x18);
  p.writeUInt32LE(0x110, 0x100);
  p.writeUInt32LE(0x110, 0x104);
  p.writeUInt32LE(7, 0x110);
  p.writeUInt32LE(0x150, 0x118);
  p.writeUInt32LE(0x200, 0x11c);
  [VELOCIPREY, 0xffffffff, 0xffffffff, 0xffffffff].forEach((w, k) =>
    p.writeUInt32LE(w >>> 0, 0x150 + k * 4),
  );
  smallRecord(VELOCIPREY).copy(p, 0x200);
  p.writeUInt16LE(0xfffe, 0x200 + RECORD); // a later group: not read
  smallRecord(BULLFANGO).copy(p, 0x200 + 2 * RECORD);
  p.writeUInt16LE(0xffff, 0x200 + 3 * RECORD);
  const read = smallAreas(p);
  assert.equal(read.length, 2, "both sets");
  assert.deepEqual(read[0]!.species, [VELOCIPREY]);
  assert.equal(read[0]!.stage, 7);
  assert.deepEqual(
    read[0]!.records.map((r) => r.readUInt16LE(0)),
    [VELOCIPREY],
  );
});

test("encodeInfest lays out each map's donor areas", () => {
  const out = encodeInfest(new Map([[MAP, [donor(9, BULLFANGO, 2)]]]));
  assert.equal(out.readUInt32LE(0), INFEST_MAGIC);
  const dir = 24 + MAP * 8;
  assert.equal(out.readUInt16LE(dir + 4), 1);
  const at = out.readUInt32LE(dir);
  assert.equal(out.readUInt16LE(at), 9);
  assert.equal(out[at + 3], 2);
  assert.deepEqual(
    [0, 1, 2, 3].map((k) => out.readUInt32LE(at + 4 + k * 4)),
    [BULLFANGO, 0xffffffff, 0xffffffff, 0xffffffff],
  );
  assert.equal(out.readUInt16LE(at + INFEST_HEAD + RECORD), BULLFANGO);
  assert.equal(out.length, at + INFEST_HEAD + 2 * RECORD, "as long as its records");
  assert.equal(out.readUInt16LE(24 + 3 * 8 + 4), 0, "a map with none");
});

test("sealed, Infested adds the map's areas the quest leaves empty, but the Base Camp", () => {
  const q = infestQuest();
  offering(q);
  stubSpawn(q);
  take(q, penalty(INFESTED));
  assert.notEqual(q.cpu.u32(QUEST + 0x718), SETS, "the copy");
  for (const set of [0, 1, 2]) {
    const list = areas(q, set);
    assert.deepEqual(
      list.map((a) => a.stage),
      [CAMP + 1, CAMP + 2],
      "its own area, then area 2's donor; neither the camp nor a second area 1",
    );
    assert.equal(list[0]!.records, RECS, "its own records");
    assert.equal(q.cpu.u32(list[1]!.preload), BULLFANGO);
  }
  assert.equal(q.cpu.u32(areas(q)[1]!.preload), BULLFANGO, "past the shorter area 1 donor");
  const added = areas(q)[1]!.records;
  assert.equal(areas(q, 2)[1]!.records, added, "one copy for every set");
  for (let k = 0; k < 2; k++) {
    const rec = added + k * RECORD;
    assert.equal(q.cpu.u16(rec), BULLFANGO);
    assert.equal(q.cpu.u16(rec + STATE), 2);
    assert.equal(q.cpu.u16(rec + HP), 0xffff);
    assert.equal(q.cpu.u8(rec + SLOT), 0xff);
    assert.equal(
      q.cpu.u16(rec + 0x2c),
      0x100 + k,
      "an index of its own, the first copy's, inside the game's 512-bit tally",
    );
    assert.equal(q.cpu.u16(rec + 0x30), 100);
    assert.equal(q.cpu.u8(rec + 4), 99);
  }
  assert.equal(q.cpu.u16(added + 2 * RECORD), 0xffff, "the end");
  assert.equal(q.cpu.u8(RECS + 4), 99, "the quest's own count is up too");
});

test("a quest with no small monsters of its own gets the map's", () => {
  const q = infestQuest();
  offering(q, { own: false });
  stubSpawn(q);
  take(q, penalty(INFESTED));
  assert.deepEqual(
    areas(q).map((a) => a.stage),
    [CAMP + 1, CAMP + 2],
  );
});

test("a small monster killed in the hunter's area is back 20 seconds of quest time later", () => {
  const q = infestQuest();
  offering(q);
  const asked = stubSpawn(q);
  take(q, penalty(INFESTED));
  kill(q, RECS);
  run(q, 590);
  assert.deepEqual(asked, [], "not yet");
  run(q, 20);
  assert.deepEqual(asked, [RECS]);
  assert.equal(q.cpu.u16(RECS + 8), CAMP + 1, "its area, as the game sets it");
  assert.equal(q.cpu.u8(RECS + 4), 98, "a count of its own left: topped up below 50");
  run(q, 700);
  assert.equal(asked.length, 1, "once");
  // Again, and again.
  kill(q, RECS);
  run(q, 610);
  assert.equal(asked.length, 2);
});

test("Infested isn't offered beside an emergency's monster, whose room is taken from the load on", () => {
  const beside = 0x08a00000;
  const q = infestQuest(SPAWN, DONORS, TARGETS, { rf_emergency_beside: beside });
  let held = 1;
  q.cpu.native.set(beside, () => held);
  never(q);
  held = 0;
  offering(q);
});

test("a kill just before an emergency's second hunt doesn't wait for the first one's clock", () => {
  const on = 0x08a00000;
  const q = infestQuest(SPAWN, DONORS, TARGETS, { rf_emergency_on: on });
  let going = 0;
  q.cpu.native.set(on, () => going);
  offering(q);
  const asked = stubSpawn(q);
  take(q, penalty(INFESTED));
  q.cpu.setU32(QUEST + 0x10, 9000);
  kill(q, RECS);
  run(q, 60);
  going = 1;
  q.cpu.setU32(QUEST + 0x10, 36000); // reopened, with 20 minutes
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, LARGE]);
  run(q, 620);
  assert.deepEqual(asked, [RECS], "20 seconds from the second hunt's start at most");
});

test("a respawn with no free slot is tried again a second later", () => {
  const q = infestQuest();
  offering(q);
  let free = false;
  const asked = stubSpawn(q, () => (free ? 0x090c0000 : 0));
  take(q, penalty(INFESTED));
  kill(q, RECS);
  run(q, 605);
  assert.equal(asked.length, 1);
  assert.equal(q.cpu.u16(RECS + STATE), 4, "still killed");
  free = true;
  run(q, 20);
  assert.equal(asked.length, 1, "not before the second");
  run(q, 15);
  assert.equal(asked.length, 2);
  assert.equal(q.cpu.u16(RECS + STATE), 2);
});

test("leaving the area forgets its kills: the game lets them out on the way back", () => {
  const q = infestQuest();
  offering(q);
  const asked = stubSpawn(q);
  take(q, penalty(INFESTED));
  kill(q, RECS);
  run(q, 300);
  q.cpu.setU16(STAGE, CAMP + 2);
  run(q, 400);
  q.cpu.setU16(STAGE, CAMP + 1);
  run(q, 400);
  assert.deepEqual(asked, [], "the clock starts again");
  run(q, 220);
  assert.deepEqual(asked, [RECS]);
});

test("a record slain for good before the seal comes back", () => {
  const q = infestQuest();
  offering(q);
  const asked = stubSpawn(q);
  q.cpu.setU8(RECS + 4, 0);
  q.cpu.setU16(RECS + STATE, 1);
  q.cpu.setU16(RECS + 8, CAMP + 1);
  take(q, penalty(INFESTED));
  assert.equal(q.cpu.u16(RECS + STATE), 4, "in the hunter's area: killed, more to come");
  assert.equal(q.cpu.u8(RECS + 4), 99);
  run(q, 610);
  assert.deepEqual(asked, [RECS]);
});

test("not taken, the quest's small monsters are left as they were", () => {
  const q = infestQuest();
  offering(q);
  const asked = stubSpawn(q);
  take(q, () => false);
  assert.equal(q.cpu.u32(QUEST + 0x718), SETS);
  assert.equal(q.cpu.u8(RECS + 4), 2);
  kill(q, RECS);
  run(q, 700);
  assert.deepEqual(asked, []);
});

test("an area's earlier group runs out as it would; its last never does", () => {
  const q = infestQuest();
  offering(q, { groups: true });
  const asked = stubSpawn(q);
  const later = RECS + 2 * RECORD;
  take(q, penalty(INFESTED));
  assert.equal(q.cpu.u8(RECS + 4), 2, "the first group's count left as it was");
  assert.equal(q.cpu.u8(later + 4), 2, "the next group isn't out yet: not topped up");
  // A kill of the first group still comes back, with its count down.
  kill(q, RECS);
  run(q, 610);
  assert.deepEqual(asked, [RECS]);
  assert.equal(q.cpu.u8(RECS + 4), 1);
  // The last kill slays it; the game, going in, moves the area on to the next group.
  q.cpu.setU8(RECS + 4, 0);
  q.cpu.setU16(RECS + STATE, 1);
  run(q, 700);
  assert.equal(asked.length, 1, "slain: not back");
  const list = (HEADER + q.cpu.u32(q.cpu.u32(QUEST + 0x718))) >>> 0; // set 0's first area
  q.cpu.setU32(list + 12, q.cpu.u32(list + 12) + 2 * RECORD);
  run(q, 1);
  assert.equal(q.cpu.u8(later + 4), 99, "the last group: topped up");
  assert.equal(q.cpu.u16(RECS + STATE), 1, "the first stays slain");
  kill(q, later);
  run(q, 610);
  assert.deepEqual(asked, [RECS, later]);
});

test("a set the quest hasn't isn't an earlier quest's", () => {
  const q = infestQuest();
  offering(q);
  stubSpawn(q);
  take(q, penalty(INFESTED));
  assert.notEqual(areas(q, 2).length, 0, "three sets");
  // The next quest has one set, and the game reads the third.
  offering(q, { sets: 1, set: 2 });
  const asked = stubSpawn(q);
  take(q, penalty(INFESTED));
  assert.equal(q.cpu.u32(q.cpu.u32(QUEST + 0x718) + 4), 0, "one set, then the end");
  kill(q, RECS);
  run(q, 700);
  assert.deepEqual(asked, [], "no area found in a set it hasn't");
});

test("Infested isn't sealed where the quest's file isn't in memory", () => {
  const q = infestQuest();
  const paid = (o: { penalty: string; reward: string }) =>
    penalty(INFESTED)(o) && /^Zenny/.test(o.reward);
  offering(q, {}, paid);
  const asked = stubSpawn(q);
  const zenny = q.cpu.u32(QUEST + 0x14);
  q.cpu.setU32(QUEST + 0x50, 0);
  take(q, penalty(INFESTED));
  assert.equal(q.cpu.u32(QUEST + 0x14), zenny, "not paid for");
  assert.equal(q.cpu.u32(QUEST + 0x718), SETS, "the file's sets");
  assert.equal(q.cpu.u8(RECS + 4), 2);
  q.cpu.setU32(QUEST + 0x50, HEADER);
  kill(q, RECS);
  run(q, 700);
  assert.deepEqual(asked, []);
});

test("keepDonors keeps the areas used most, INFEST_DONORS of them, in stage order", () => {
  const many = Array.from({ length: INFEST_DONORS + 3 }, (_, k) => ({
    ...donor(100 - k),
    used: k === 0 ? 1 : 10 + k,
  }));
  const kept = keepDonors(many);
  assert.equal(kept.length, INFEST_DONORS);
  assert.ok(!kept.some((d) => d.stage === 100), "the least used left out");
  assert.deepEqual(
    kept.map((d) => d.stage),
    [...kept.map((d) => d.stage)].sort((a, b) => a - b),
  );
  assert.equal(keepDonors([{ ...donor(5), used: 1 }]).length, 1, "under the cap: all");
  assert.throws(
    () => encodeInfest(new Map([[MAP, many]])),
    /more than 24 donors/,
    "encodeInfest refuses more",
  );
});

const herd = (q: Quest) => [0, 1, 3, 4].map((k) => q.cpu.u16(HERD + k * RECORD));
const preload = (q: Quest, g: number) =>
  [0, 1, 2, 3].map((k) => q.cpu.u32(HERD_PRELOAD + g * 16 + k * 4));

test("sealed, the map's herbivores become its hunter, every group's", () => {
  const q = infestQuest();
  offering(q, { herd: true });
  stubSpawn(q);
  take(q, penalty(INFESTED));
  assert.deepEqual(herd(q), [VELOCIPREY, VELOCIPREY, VELOCIPREY, VELOCIPREY]);
  assert.equal(q.cpu.u16(HERD + 2), 0, "the halfword after the emID: the raptors' 0");
  assert.equal(q.cpu.u16(HERD + RECORD + 0x30), 0, "nothing else of the record's changed");
  assert.deepEqual(
    preload(q, 0),
    [VELOCIPREY, 0xffffffff, 0xffffffff, 0xffffffff],
    "two herbivores: one Velociprey",
  );
  assert.deepEqual(
    preload(q, 1),
    [VELOCIPREY, 0xffffffff, 0xffffffff, 0xffffffff],
    "beside one already: once",
  );
  assert.equal(q.cpu.u16(RECS), VELOCIPREY, "not a herbivore: left be");
});

test("the hunter's own area is swapped once they leave it, its herbivores' models being loaded", () => {
  const q = infestQuest();
  offering(q, { herd: true, at: CAMP + 3 });
  stubSpawn(q);
  take(q, penalty(INFESTED));
  run(q, 30);
  assert.deepEqual(herd(q), [APTONOTH, KELBI, APTONOTH, VELOCIPREY], "not while they're there");
  q.cpu.setU16(STAGE, CAMP + 1);
  run(q, 1);
  assert.deepEqual(herd(q), [VELOCIPREY, VELOCIPREY, VELOCIPREY, VELOCIPREY]);
  assert.deepEqual(preload(q, 0), [VELOCIPREY, 0xffffffff, 0xffffffff, 0xffffffff]);
});

test("a herbivore donor comes as the map's hunter", () => {
  const q = infestQuest(SPAWN, new Map([[MAP, [donor(CAMP + 2, APTONOTH)]]]));
  offering(q);
  stubSpawn(q);
  take(q, penalty(INFESTED));
  const added = areas(q)[1]!;
  assert.equal(q.cpu.u32(added.preload), VELOCIPREY);
  assert.equal(q.cpu.u16(added.records), VELOCIPREY);
  assert.equal(q.cpu.u16(added.records + RECORD), VELOCIPREY);
});

test("no swap on a delivery, nor on a map with no hunter", () => {
  for (const [q, s] of [
    [infestQuest(), { herd: true, delivery: true }],
    [infestQuest(SPAWN, DONORS, new Map()), { herd: true }],
  ] as const) {
    offering(q, s);
    stubSpawn(q);
    take(q, penalty(INFESTED));
    assert.deepEqual(herd(q), [APTONOTH, KELBI, APTONOTH, VELOCIPREY]);
    assert.deepEqual(preload(q, 0), [APTONOTH, KELBI, 0xffffffff, 0xffffffff]);
  }
});

test("each map's hunter: the raptors' and pelagus' most common, else the rest that attack", () => {
  const targets = pickTargets(
    new Map([
      [
        1,
        new Map([
          [APTONOTH, 50],
          [VELOCIPREY, 3],
          [GENPREY, 7],
          [HORNETAUR, 90],
        ]),
      ],
      [
        2,
        new Map([
          [APTONOTH, 50],
          [HORNETAUR, 4],
          [19, 9],
        ]),
      ],
      [
        3,
        new Map([
          [APTONOTH, 50],
          [23, 9],
        ]),
      ],
    ]),
  );
  assert.deepEqual(
    [...targets],
    [
      [1, GENPREY],
      [2, 19],
    ],
  );
  // The herbivores' bits, and the hunter in the directory.
  const out = encodeInfest(new Map(), new Map([[MAP, VELOCIPREY]]));
  for (const em of [3, 4, 12, 25, 69, 70])
    assert.equal((out.readUInt32LE(8 + (em >> 5) * 4) >>> (em & 31)) & 1, 1);
  assert.equal(out.readUInt32LE(8) & (1 << VELOCIPREY), 0);
  assert.equal(out.readUInt16LE(24 + MAP * 8 + 6), VELOCIPREY);
});

test("an area with more small monsters than the due list once had all come back", () => {
  const q = infestQuest();
  offering(q, { many: 30 });
  const asked = stubSpawn(q);
  take(q, penalty(INFESTED));
  for (let k = 0; k < 30; k++) kill(q, RECS + k * RECORD);
  run(q, 610);
  assert.equal(asked.length, 30);
});

test("no Infested on an endless hunt or Snappy Litter!, whose monsters need the free slots", () => {
  for (const name of ["rf_endless_on", "rf_overrun_on"] as const) {
    const fn = 0x08a00000;
    const q = infestQuest(SPAWN, DONORS, TARGETS, { [name]: fn });
    q.cpu.native.set(fn, () => 1);
    never(q);
  }
});

test("a goal on a species whose stat set byte is negative is a small monster's", () => {
  const q = infestQuest();
  const em = 40;
  q.cpu.setU8(EXTERNS.rf_em_chunks + em * 0x1d0 + 0x14f, 0xff);
  never(q, { goal: em });
});

/** A quest file whose sets each list `areas` ({ stage, em, n records, and another species on its list }), the same area entries `sets` times. */
function smallFile(
  areas: { stage: number; em: number; n: number; and?: number }[],
  sets = 1,
): Buffer {
  const p = Buffer.alloc(0x1000);
  p.writeUInt32LE(0x100, 0x18);
  for (let k = 0; k < sets; k++) p.writeUInt32LE(0x120, 0x100 + k * 4);
  let rec = 0x400;
  areas.forEach((a, i) => {
    const at = 0x120 + i * 16;
    const preload = 0x300 + i * 16;
    p.writeUInt32LE(a.stage, at);
    p.writeUInt32LE(preload, at + 8);
    p.writeUInt32LE(rec, at + 12);
    [a.em, a.and ?? 0xffffffff, 0xffffffff, 0xffffffff].forEach((w, k) =>
      p.writeUInt32LE(w >>> 0, preload + k * 4),
    );
    for (let k = 0; k < a.n; k++, rec += RECORD) smallRecord(a.em).copy(p, rec);
    p.writeUInt16LE(0xffff, rec);
    rec += RECORD;
  });
  return p;
}

test("a quest counts once however many of its sets list an area", () => {
  const { donors, targets } = scanInfest([
    { map: MAP, payload: smallFile([{ stage: 5, em: BULLFANGO, n: 2 }], 3) },
    { map: MAP, payload: smallFile([{ stage: 5, em: VELOCIPREY, n: 1 }]) },
    { map: MAP, payload: smallFile([{ stage: 5, em: VELOCIPREY, n: 1 }]) },
  ]);
  assert.deepEqual(
    donors.get(MAP)!.map((d) => [d.stage, d.species]),
    [[5, [VELOCIPREY]]],
    "two quests over one",
  );
  assert.equal(
    targets.get(MAP),
    VELOCIPREY,
    "two records over two, a tie, the first quest not counted thrice: the first in order",
  );
});

test("a donor's species leave room for the one the game loads in its stage", () => {
  const donorsOf = (area: { stage: number; em: number; n: number; and?: number }) =>
    (scanInfest([{ map: MAP, payload: smallFile([area]) }]).donors.get(MAP) ?? []).map(
      (d) => d.species,
    );
  const two = { em: VELOCIPREY, and: BULLFANGO, n: 2 };
  assert.deepEqual(donorsOf({ stage: 5, ...two }), [[VELOCIPREY, BULLFANGO]]);
  assert.deepEqual(donorsOf({ stage: 148, ...two }), [], "em 10 is loaded there too");
  assert.deepEqual(donorsOf({ stage: 148, em: VELOCIPREY, n: 2 }), [[VELOCIPREY]]);
  assert.deepEqual(donorsOf({ stage: 148, em: 10, and: VELOCIPREY, n: 2 }), [[10, VELOCIPREY]]);
});

test("no Infested without its table or the game's spawn", () => {
  never(infestQuest(null));
  never(quest());
});

test("no Infested online, on a training, Challenge or unranked quest, or where the goal is a small monster", () => {
  const q = infestQuest();
  never(q, { online: true });
  never(q, { rank: 3 });
  never(q, { id: 20001 });
  never(q, { id: 61001 });
  never(q, { goal: VELOCIPREY });
  never(q, { trigger: VELOCIPREY });
  // A large monster's trigger is no bar.
  offering(q, { trigger: 77 });
  // A large monster's goal is no bar.
  offering(q, { goal: 77 });
});

test("no Infested where small monsters would be in one area only", () => {
  // The map's only donor is the camp's: the quest's one area is all.
  never(infestQuest(SPAWN, new Map([[MAP, [donor(CAMP)]]])));
  // No stage lists to tell the camp by: no donors, and one area of its own.
  const q = infestQuest();
  q.cpu.setU32(EXTERNS.rf_pact_stage_lists + MAP * 8 - 4, 0);
  never(q);
});

test("no Infested on a siege quest: Lao-Shan Lung, Ashen Lao-Shan Lung, Shen Gaoren, Yama Tsukami", () => {
  const q = infestQuest();
  for (const large of [7, 50, 55, 58]) never(q, { large });
  offering(q, { large: 77 });
});

test("no Infested on the Fortress or Tower 2, whatever their large monsters", () => {
  const donors = DONORS.get(MAP)!;
  const q = infestQuest(SPAWN, new Map([1, 14, 3].map((m) => [m, donors])));
  // The maps' stages, as `roam` gives map 2's.
  for (const m of [1, 14, 3]) {
    q.cpu.setU32(
      EXTERNS.rf_pact_stage_lists + m * 8 - 4,
      q.cpu.u32(EXTERNS.rf_pact_stage_lists + 2 * 8 - 4),
    );
    q.cpu.setU32(
      EXTERNS.rf_pact_stage_lists + m * 8,
      q.cpu.u32(EXTERNS.rf_pact_stage_lists + 2 * 8),
    );
  }
  never(q, { map: 1 });
  never(q, { map: 14 });
  offering(q, { map: 3 });
});

test("an area listed with no small monsters doesn't count towards two", () => {
  // Area 1's own and area 2 listed empty, the map's only donor the camp's: one area.
  // "far": records past the quest's file, which aren't its.
  for (const empty of ["end", "none", "far"] as const) {
    never(infestQuest(SPAWN, new Map([[MAP, [donor(CAMP)]]])), { empty });
  }
});

test("sealed, an area the quest lists with no small monsters gets the map's", () => {
  for (const empty of ["end", "none"] as const) {
    const q = infestQuest();
    offering(q, { empty });
    stubSpawn(q);
    take(q, penalty(INFESTED));
    for (const set of [0, 1, 2]) {
      const list = areas(q, set);
      assert.deepEqual(
        list.map((a) => a.stage),
        [CAMP + 1, CAMP + 2],
        `${empty}: area 2 once, the donor's`,
      );
      assert.notEqual(list[1]!.records, EMPTY);
      assert.equal(q.cpu.u16(list[1]!.records), BULLFANGO, empty);
      assert.equal(q.cpu.u32(list[1]!.preload), BULLFANGO, empty);
    }
  }
});

test("every NEEDS_ bit past 31, which a vote can't carry, is an offline penalty's, or sent as another", () => {
  const src = readFileSync(new URL("../blob/pact.c", import.meta.url), "utf8");
  const high = [...defines(src).values()].filter(
    (d) => d.name.startsWith("NEEDS_") && d.value >= 2 ** 32,
  );
  assert.ok(high.some((d) => d.name === "NEEDS_INFEST"));
  const offline = src
    .match(/^#define NEEDS_OFFLINE (.+)$/m)![1]!
    .split("|")
    .map((s) => s.replace(/[()\s]/g, ""));
  // One cart's is offered online too: the vote carries it as VOTE_ONE_FAINT (test/pact-vote.test.ts).
  for (const d of high.filter((d) => d.name !== "NEEDS_FAINTS"))
    assert.ok(offline.includes(d.name), `${d.name} in NEEDS_OFFLINE`);
  assert.match(src, /#define ONLINE_OUT \(.*NEEDS_OFFLINE\)/);
});
