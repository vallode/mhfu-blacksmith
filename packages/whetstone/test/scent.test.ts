import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import { MANAGER_SIGNATURE } from "../src/patches/monster-hp.js";
import {
  CLOUDS_SIGNATURE,
  CLOUDS_SIGNATURE_JP,
  HITS_SIGNATURE,
  MERGE_SIGNATURE,
  MERGE_START,
  findScentSites,
  scentObjects,
} from "../src/patches/scent.js";
import { TASK_LOAD, buildGameTask } from "./fixtures.js";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { GAME_TASK_JP } from "mhfu-extract/src/monsters/hitzones.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const ARG = 0x09900000;
const MANAGER = 0x09c10f20;
const HUNTERS = 0x09980000;
const CLOUD = 0x09990000;
const EXTERNS = {
  rf_game_task: 0x09a5f200,
  rf_monsters: 0x09c121b0,
  rf_em_chunks: 0x09bb89b0,
  rf_scent_merge: 0x09ac9b08,
  rf_scent_hunters: 0x09a4f0c4,
  rf_scent_hunter: 0x088dcebc,
};
const ROOT = 0x09d2c930;
const STATES = 0x09d2b3c0;
const SEARCH = 0x09d2b640;
const SEARCH_END = 0x09d2b768;
const FIGHT = 0x09d2b4b0;
const KHEZU = 15;
const RED_KHEZU = 45;
const TIGREX = 75;
const AREA = 0x9a;
const RANGE = 5000;

const f32 = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!;

/** A quest with one monster, one hunter in its area and nothing sensed yet. */
function quest(em = KHEZU) {
  const objects = [...decodeObjects(RUNTIME_OBJECTS), ...scentObjects()];
  const blob = linkBlob(objects, BLOB, EXTERNS, Infinity, {});
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  cpu.setU32(EXTERNS.rf_scent_hunters, HUNTERS);
  const hunter = (h: number) => HUNTERS + 0x100 + h * 0x2000;
  cpu.native.set(EXTERNS.rf_scent_hunter, (c) => (c.reg[5]! < 2 ? hunter(c.reg[5]!) : 0));
  cpu.setU32(hunter(0) + 4, 1);
  cpu.setU16(hunter(0) + 0x29a, AREA);

  let m = 0x090bd2e0;
  const senses = EXTERNS.rf_em_chunks + em * 0x1d0 + 0x60;
  cpu.setU32(senses, f32(RANGE));
  cpu.setU32(MANAGER + 0x1220, m);
  cpu.setU32(m + 4, 1);
  cpu.setU8(m + 0x1e8, em);
  cpu.setU16(m + 0x29a, AREA);
  cpu.setU16(m + 0x2e4, 3000);
  cpu.setU32(m + 0x644, senses);
  cpu.setU32(m + 0x668, f32(2000));
  cpu.setU32(m + 0x4c8, ROOT);
  cpu.setU32(ROOT, STATES);
  cpu.setU32(STATES + 3 * 4, FIGHT);
  cpu.setU32(STATES + 5 * 4, SEARCH);
  cpu.setU32(STATES + 6 * 4, SEARCH_END);
  cpu.setU32(m + 0x4cc, FIGHT + 8);
  cpu.call(blob.symbols.get("rf_init")!, [0, 0x09999c60, BLOB]);

  /** One frame of its senses: what the game saw goes in, what the blob left comes out. */
  const frame = (saw = 0) => {
    cpu.setU8(m + 0x513, saw);
    cpu.setU32(ARG, m);
    cpu.setU32(ARG + 28, EXTERNS.rf_scent_merge);
    cpu.setU32(ARG + 32, 0);
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
    assert.equal(cpu.u32(ARG + 32), 0, "the game's own call still runs");
    return cpu.u8(m + 0x513);
  };
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) frame();
  };
  /** A cloud in the manager's list: a Dung Bomb's unless `kind` says otherwise. */
  const cloud = (place = 3, { kind = 2, x = 0, area = AREA } = {}) => {
    const c = CLOUD + place * 0x40;
    cpu.setU32(c, f32(x));
    cpu.setU32(c + 0x10, f32(3000));
    cpu.setU8(c + 0x16, kind);
    cpu.setU16(c + 0x18, area);
    cpu.setU32(MANAGER + 0x108 + place * 4, c);
  };
  const clear = (place = 3) => cpu.setU32(MANAGER + 0x108 + place * 4, 0);
  /** Frames from a Dung Bomb until it smells the hunter again. */
  const lostFor = () => {
    cloud();
    let n = 0;
    while (!frame()) assert.ok(++n < 2000);
    clear();
    frame();
    return n;
  };
  /** A quest frame, in which the blob looks for slots a monster has left. */
  const questFrame = () => cpu.call(blob.symbols.get("rf_hook0")!, [0x09a04ba0]);
  const pad = () => cpu.call(blob.symbols.get("rf_hook2")!, [0x08a62c00]);
  const setMonster = (other: number) => (m = other);
  return { cpu, m, setMonster, hunter, frame, frames, cloud, clear, lostFor, questFrame, pad };
}

test("Khezu and Red Khezu notice a hunter in range whichever way they face", () => {
  for (const em of [KHEZU, RED_KHEZU]) {
    const q = quest(em);
    assert.equal(q.frame(), 1);
    assert.ok(q.cpu.u32(q.m + 0x554) >= 9000, "enough to notice");
  }
  assert.equal(quest(TIGREX).frame(), 0, "other monsters use their eyes");
});

test("smoke doesn't hide a hunter from it", () => {
  const q = quest();
  q.cloud(3, { kind: 1 });
  assert.equal(q.frame(), 1);
});

test("it smells no one out of range, in another area, fainted or hidden, or while it lies down", () => {
  const far = quest();
  far.cpu.setU32(far.m + 0x668, f32(RANGE + 1));
  assert.equal(far.frame(), 0);
  assert.equal(far.frame(1), 1, "what it sees is left alone");

  const away = quest();
  away.cpu.setU16(away.hunter(0) + 0x29a, AREA + 1);
  assert.equal(away.frame(), 0);

  const fainted = quest();
  fainted.cpu.setU8(fainted.hunter(0) + 0x298, 3);
  assert.equal(fainted.frame(), 0);

  const hidden = quest();
  hidden.cpu.setU32(hidden.hunter(0) + 0x111c, 0x200);
  assert.equal(hidden.frame(), 0);

  const lying = quest();
  lying.cpu.setU32(lying.m + 0x644, lying.cpu.u32(lying.m + 0x644) + 0x20);
  assert.equal(lying.frame(), 0);
});

test("it smells no one while the game has its senses off", () => {
  const q = quest();
  q.cpu.setU8(q.m + 0x4b6, 2);
  assert.equal(q.frame(), 0);
  q.cpu.setU8(q.m + 0x4b6, 0);
  assert.equal(q.frame(), 1);
});

test("a Dung Bomb's cloud makes it lose every hunter, even one it sees", () => {
  const q = quest();
  q.cpu.setU8(q.m + 0x503, 1);
  q.cpu.setU16(q.m + 0x514, 1800);
  q.cpu.setU32(q.m + 0x554, 9500);
  q.cloud();
  assert.equal(q.frame(1), 0);
  assert.equal(q.cpu.u8(q.m + 0x503), 0);
  assert.equal(q.cpu.u16(q.m + 0x514), 0);
  assert.equal(q.cpu.u32(q.m + 0x554), 0);
});

test("a cloud too far off or in another area does nothing, until it's inside one", () => {
  const q = quest();
  q.cloud(3, { x: 3001 });
  q.cloud(4, { area: AREA + 1 });
  assert.equal(q.frame(), 1);
  q.cpu.setU32(q.m + 0x200, f32(500));
  assert.equal(q.frame(), 0);
});

test("its nose is gone 10 seconds, then 5, then 2.5 each time; a cloud counts once", () => {
  const q = quest();
  const lost = [q.lostFor(), q.lostFor(), q.lostFor(), q.lostFor()];
  assert.deepEqual(
    lost.map((n) => n + 1),
    [300, 150, 75, 75],
  );
  const still = quest();
  still.cloud();
  still.frames(300);
  still.frames(390);
  assert.equal(still.frame(), 1, "still in the same cloud");
});

test("hitting it gives away that hunter only", () => {
  const q = quest();
  q.cpu.setU32(q.hunter(1) + 4, 1);
  q.cpu.setU16(q.hunter(1) + 0x29a, AREA);
  q.cpu.setU32(q.m + 0x668 + 4, f32(1000));
  q.cpu.setU16(q.m + 0x482, 7);
  assert.equal(q.frame(), 3);
  q.cloud();
  assert.equal(q.frame(), 0, "hits from before the bomb don't count");
  q.cpu.setU16(q.m + 0x482 + 2, 1);
  assert.equal(q.frame(), 2);
  assert.equal(q.frame(), 2);
});

test("while its nose is gone it stays in the search, then its AI picks anew", () => {
  const q = quest();
  const resume = () => q.cpu.u32(q.m + 0x4cc);
  q.cpu.setU16(q.m + 0x500, 5);
  q.cpu.setU8(q.m + 0x298, 0);
  q.cloud();
  q.cpu.setU32(q.m + 0x4cc, SEARCH + 0x80);
  q.frame();
  const look = resume();
  assert.deepEqual([...q.cpu.bytes(look, 6)], [5, 0, 13, 0, 0xff, 0]);
  q.frame();
  assert.equal(resume(), look, "once a move");
  q.cpu.setU32(q.m + 0x4cc, look + 4);
  q.frame();
  assert.equal(resume(), SEARCH, "the search's own choice next");
  // On the ceiling it only has the one move.
  q.cpu.setU8(q.m + 0x280, 2);
  q.cpu.setU8(q.m + 0x298, 2);
  q.cpu.setU8(q.m + 0x299, 16);
  q.cpu.setU32(q.m + 0x4cc, SEARCH + 0x20);
  q.frame();
  assert.equal(resume(), SEARCH);
  // Taking off to leave: it's let go.
  q.cpu.setU8(q.m + 0x299, 0);
  q.cpu.setU32(q.m + 0x4cc, SEARCH + 0x20);
  q.frame();
  assert.equal(resume(), SEARCH + 0x20);
  q.cpu.setU32(q.m + 0x4cc, SEARCH);
  q.frames(300);
  assert.deepEqual([...q.cpu.bytes(resume(), 2)], [0xff, 0]);
});

test("losing a hunter mid-fight, it finishes an attack's script but not a turn's", () => {
  const q = quest();
  q.cpu.setU16(q.m + 0x500, 3);
  q.cpu.setU8(q.m + 0x298, 3);
  q.cloud();
  q.frame();
  assert.equal(q.cpu.u32(q.m + 0x4cc), FIGHT + 8);
  q.cpu.setU8(q.m + 0x298, 1);
  q.frame();
  assert.deepEqual([...q.cpu.bytes(q.cpu.u32(q.m + 0x4cc), 2)], [0xff, 0]);
});

test("in a fight, the count starts once its move is done, and waits 10 seconds at most", () => {
  const count = (q: ReturnType<typeof quest>) => {
    let n = 0;
    while (!q.frame()) assert.ok(++n < 2000);
    return n + 1;
  };
  const q = quest();
  q.cpu.setU16(q.m + 0x500, 3);
  q.cloud();
  q.frames(100);
  q.cpu.setU16(q.m + 0x500, 5);
  assert.equal(count(q), 300);

  const stuck = quest();
  stuck.cpu.setU16(stuck.m + 0x500, 3);
  stuck.cloud();
  assert.equal(count(stuck), 600);

  // Once someone has hit it, it's fighting them: the count runs for the others.
  const hit = quest();
  hit.cpu.setU16(hit.m + 0x500, 3);
  hit.cpu.setU32(hit.hunter(1) + 4, 1);
  hit.cpu.setU16(hit.hunter(1) + 0x29a, AREA);
  hit.cloud();
  hit.frame();
  hit.cpu.setU16(hit.m + 0x482 + 2, 1);
  let n = 0;
  while (hit.frame() !== 3) assert.ok(++n < 2000);
  assert.ok(n < 301, `${n}`);
});

test("a bomb after a hit lasts its own time, not what the one before had left", () => {
  const q = quest();
  q.cloud();
  q.frames(30);
  q.cpu.setU16(q.m + 0x482, 1);
  assert.equal(q.frame(), 1);
  q.clear();
  q.frame();
  assert.equal(q.lostFor() + 1, 150);
  // With no hit in between, a second one never cuts the first short.
  const two = quest();
  two.cloud(3);
  two.frames(30);
  two.cloud(4);
  let n = 30;
  while (!two.frame()) assert.ok(++n < 2000);
  assert.equal(n + 1, 300);
});

test("a monster that takes another's slot starts with its nose working", () => {
  const slot = MANAGER + 0x1220;
  for (const leave of ["dies", "goes", "is replaced"]) {
    const q = quest();
    q.cloud();
    assert.equal(q.frame(), 0);
    q.clear();
    q.questFrame();
    assert.equal(q.frame(), 0, "a living monster keeps its own");
    if (leave === "dies") {
      // Dead, the game no longer works out its senses: only quest frames see it.
      q.cpu.setU16(q.m + 0x2e4, 0);
      q.questFrame();
      q.cpu.setU16(q.m + 0x2e4, 3000);
    } else if (leave === "goes") {
      q.cpu.setU32(slot, 0);
      q.questFrame();
      q.cpu.setU32(slot, q.m);
    } else {
      const other = q.m + 0x53b0;
      q.cpu.write(other, Buffer.from(q.cpu.bytes(q.m, 0x700)));
      q.cpu.setU32(slot, other);
      q.setMonster(other);
    }
    assert.equal(q.frame(), 1, leave);
    assert.equal(q.lostFor() + 1, 300, leave);
  }
});

test("the next quest starts with its nose working", () => {
  const q = quest();
  q.cloud();
  assert.equal(q.frame(), 0);
  q.clear();
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0"));
  q.pad();
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  assert.equal(q.frame(), 1);
  assert.equal(q.lostFor() + 1, 300);
});

/** `game_task` with the code `findScentSites` looks for, at made-up addresses. */
function gameTask(
  change: (put: (at: number, words: readonly number[]) => void) => void = () => {},
) {
  const buf = buildGameTask();
  const put = (at: number, words: readonly number[]) =>
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - TASK_LOAD + k * 4));
  put(AT.merge, [...MERGE_START, 0x3c080000 | hi16(0x09bb89b0), 0x250889b0, ...MERGE_SIGNATURE]);
  put(AT.call, [jalTo(AT.merge), 0x02402021]);
  put(AT.hits, HITS_SIGNATURE);
  put(AT.hits, [
    0x3c020000 | hi16(EXTERNS.rf_scent_hunters),
    0x8c440000 | (EXTERNS.rf_scent_hunters & 0xffff),
    jalTo(EXTERNS.rf_scent_hunter),
  ]);
  put(AT.clouds, CLOUDS_SIGNATURE);
  put(AT.clouds, [0x8c4b0108]);
  put(AT.manager, MANAGER_SIGNATURE);
  put(AT.manager + 8, [
    0x3c020000 | hi16(EXTERNS.rf_monsters),
    0x8c420000 | (EXTERNS.rf_monsters & 0xffff),
  ]);
  put(AT.manager + 20, [0x8c421220]);
  change(put);
  return { index: 0, ovl: parseOvl(buf) };
}
const AT = {
  merge: TASK_LOAD + 0x1000,
  call: TASK_LOAD + 0x2000,
  hits: TASK_LOAD + 0x3000,
  clouds: TASK_LOAD + 0x4000,
  manager: TASK_LOAD + 0x5000,
};

test("the call and the blob's addresses are found by their code", () => {
  const task = gameTask();
  const found = findScentSites(task);
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.calls, [{ call: AT.call, target: AT.merge, overlay: task }]);
  assert.deepEqual(found.externs, {
    rf_game_task: TASK_LOAD,
    rf_monsters: EXTERNS.rf_monsters,
    rf_em_chunks: GAME_TASK_JP.monsterChunks - GAME_TASK_JP.loadBase + TASK_LOAD,
    rf_scent_merge: AT.merge,
    rf_scent_hunters: EXTERNS.rf_scent_hunters,
    rf_scent_hunter: EXTERNS.rf_scent_hunter,
  });
});

/** The Dung Bomb check as JP and FUC have it, at `at`. */
const jpClouds = (put: (at: number, words: readonly number[]) => void, at = AT.clouds) => {
  put(at, CLOUDS_SIGNATURE_JP);
  put(at, [0x8c4a0108]);
};

test("JP and FUC's Dung Bomb code, with the cloud in another register, is found too", () => {
  const found = findScentSites(gameTask(jpClouds));
  const western = findScentSites(gameTask());
  assert.ok(typeof found !== "string", String(found));
  assert.ok(typeof western !== "string", String(western));
  assert.deepEqual(found.externs, western.externs);
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target]),
    [[AT.call, AT.merge]],
  );
});

test("where the code differs, it says which part and nothing is patched", () => {
  const cases: [RegExp, Parameters<typeof gameTask>[0]][] = [
    [/monster senses/, (put) => put(AT.merge, [0])],
    [/monster senses/, (put) => put(AT.merge + 0x20, [0])],
    [/monster senses/, (put) => put(AT.hits + 0x18, [0])],
    [/Dung Bomb/, (put) => put(AT.clouds, [0x8c4b0188])],
    [/Dung Bomb/, (put) => (jpClouds(put), put(AT.clouds, [0x8c4a0188]))],
    [/Dung Bomb/, (put) => jpClouds(put, AT.clouds + 0x100)],
    // Two of one form don't make room for the other.
    [
      /Dung Bomb/,
      (put) => (put(AT.clouds + 0x100, CLOUDS_SIGNATURE), jpClouds(put, AT.clouds + 0x200)),
    ],
    [/monster update/, (put) => put(AT.call, [0])],
    [/monster update/, (put) => put(AT.call + 0x100, [jalTo(AT.merge)])],
    [/monster list/, (put) => put(AT.manager + 20, [0x8c421224])],
  ];
  for (const [why, change] of cases) {
    const found = findScentSites(gameTask(change));
    assert.ok(typeof found === "string", String(why));
    assert.match(found, why);
  }
});
