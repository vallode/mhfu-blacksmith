import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { failureOf } from "../scripts/hunt/hunt.js";
import { Found, seeded } from "../scripts/hunt/player.js";
import { afterMissedStop, PspGone, PspHung, crashIn, findCrash } from "../scripts/hunt/psp.js";
import { isPointer, readPouch, readUnit, type Unit, type World } from "../scripts/hunt/world.js";
import { tempDir } from "./temp.js";

/** A unit with every field set, for tests that only need it to exist. */
function makeUnit(overrides: Partial<Unit> = {}): Unit {
  return {
    address: 0x09a50000,
    kind: 1,
    area: 1,
    health: 100,
    maxHealth: 100,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    group: 0,
    action: 0,
    step: 0,
    raw: Buffer.alloc(0x700),
    ...overrides,
  };
}

function makeWorld(overrides: Partial<World> = {}): World {
  return {
    time: 0,
    frames: 0,
    place: "loading",
    hunter: null,
    monsters: [],
    pouch: [],
    ...overrides,
  };
}

const INVALID_JUMP =
  "09:04:898              E[sceIo]: Core/Core.cpp:259 CPU Jump: Invalid jump to 00000000 [MonsterHunterPortable2ndG.seg1+0] from PC 00000000(invalid)  [MonsterHunterPortable2ndG.seg1+0] RA 09c3942c [MonsterHunterPortable2ndG.seg0+143";
const SIGSEGV =
  "09:05:215              E[sceIo]: Core/Core.cpp:259 Write Word: SIGSEGV at 00000000 [MonsterHunterPortable2ndG.seg1+0] (size: 4 bytes) JIT: (PC approximate)=08864348 [MonsterHunterPortable2ndG.text+60348]";

test("findCrash reads the PC and RA of an invalid jump", () => {
  const crash = findCrash(INVALID_JUMP);
  assert.ok(crash);
  assert.equal(crash.line, INVALID_JUMP.trim());
  assert.equal(crash.pc, 0);
  assert.equal(crash.ra, 0x09c3942c);
});

test("findCrash reads an approximate PC and no RA from a SIGSEGV", () => {
  const crash = findCrash(SIGSEGV);
  assert.ok(crash);
  assert.equal(crash.line, SIGSEGV.trim());
  assert.equal(crash.pc, 0x08864348);
  assert.equal(crash.ra, null);
});

test("findCrash finds no crash in an ordinary log", () => {
  const log = [
    "09:04:100 I[System]: Debugger: memory.read 0x09999c60 1",
    "09:04:200 I[sceIo]: Loaded State",
    "09:04:500 I[CPU]: stepping stopped",
  ].join("\n");
  assert.equal(findCrash(log), null);
});

test("findCrash takes the first crash when the log has more than one", () => {
  const crash = findCrash(`${INVALID_JUMP}\n${SIGSEGV}\n`);
  assert.ok(crash);
  assert.equal(crash.line, INVALID_JUMP.trim());
  assert.equal(crash.pc, 0);
  assert.equal(crash.ra, 0x09c3942c);
});

test("findCrash leaves addresses it can't read as null", () => {
  const crash = findCrash("09:05:215 E[sceIo]: SIGSEGV at 00000000 (PC 123)");
  assert.ok(crash);
  assert.equal(crash.pc, null);
  assert.equal(crash.ra, null);
});

test("seeded gives the same sequence for the same seed, and different ones for another", () => {
  const draw = (seed: number, count = 100) => {
    const random = seeded(seed);
    return Array.from({ length: count }, () => random());
  };
  const first = draw(42);
  assert.deepEqual(draw(42), first);
  assert.notDeepEqual(draw(43), first);
  for (const n of [...first, ...draw(0), ...draw(0xffffffff)]) {
    assert.ok(n >= 0 && n < 1, `out of range: ${n}`);
  }
});

test("isPointer accepts aligned addresses in the game's memory only", () => {
  assert.equal(isPointer(0x087ffffc), false, "just below the first word");
  assert.equal(isPointer(0x08800000), true, "the first word");
  assert.equal(isPointer(0x08800004), true);
  assert.equal(isPointer(0x08800002), false, "unaligned");
  assert.equal(isPointer(0x09fffffc), true, "the last word");
  assert.equal(isPointer(0x0a000000), false, "just past the end");
  assert.equal(isPointer(0), false);
  assert.equal(isPointer(-4), false);
});

test("readUnit reads each field from its offset", () => {
  const raw = Buffer.alloc(0x700);
  raw[0x1e8] = 56;
  raw.writeUInt16LE(0x1234, 0x29a);
  raw.writeInt16LE(-12, 0x2e4);
  raw.writeInt16LE(640, 0x41e);
  raw.writeFloatLE(12.5, 0x200);
  raw.writeFloatLE(-3.25, 0x204);
  raw.writeFloatLE(42, 0x208);
  raw.writeUInt16LE(0x4000, 0x1f4);
  raw[0x298] = 2;
  raw[0x299] = 7;
  raw[0x1d5] = 3;
  const unit = readUnit(raw, 0x09a50000);
  assert.equal(unit.address, 0x09a50000);
  assert.equal(unit.kind, 56);
  assert.equal(unit.area, 0x1234);
  assert.equal(unit.health, -12);
  assert.equal(unit.maxHealth, 640);
  assert.equal(unit.x, 12.5);
  assert.equal(unit.y, -3.25);
  assert.equal(unit.z, 42);
  assert.ok(Math.abs(unit.yaw - Math.PI / 2) < 1e-9, String(unit.yaw));
  assert.equal(unit.group, 2);
  assert.equal(unit.action, 7);
  assert.equal(unit.step, 3);
  assert.equal(unit.raw, raw);
});

test("readPouch keeps filled slots, in order, and leaves out empty ones", () => {
  const raw = Buffer.alloc(0x5d0);
  const slot = (n: number, item: number, count: number) => {
    raw.writeUInt16LE(item, 0x568 + 4 * n);
    raw.writeUInt16LE(count, 0x56a + 4 * n);
  };
  slot(0, 1, 10);
  slot(1, 0, 99); // empty, whatever the count says
  slot(2, 5, 0);
  slot(23, 0x1ff, 9);
  slot(24, 999, 1); // past the pouch's 24 slots
  assert.deepEqual(readPouch(raw), [
    { item: 1, count: 10 },
    { item: 5, count: 0 },
    { item: 0x1ff, count: 9 },
  ]);
  assert.deepEqual(readPouch(Buffer.alloc(0x5d0)), []);
});

test("failureOf reports a check's finding with the hunt's time", () => {
  const found = new Found(
    "hunter",
    "fell through the floor",
    makeWorld({
      time: 12.5,
      place: "quest",
      hunter: makeUnit(),
      monsters: [makeUnit({ address: 0x09a51000 })],
    }),
  );
  assert.deepEqual(failureOf(found, 12.5), {
    check: "hunter",
    what: "fell through the floor",
    time: 12.5,
  });
});

test("failureOf reports the emulator going away as a crash, with the log's addresses", () => {
  const jump = new PspGone({ line: INVALID_JUMP.trim(), pc: 0, ra: 0x09c3942c });
  assert.deepEqual(failureOf(jump, 30), {
    check: "crash",
    what: INVALID_JUMP.trim(),
    time: 30,
    pc: 0,
    ra: 0x09c3942c,
  });
  const segv = new PspGone({ line: SIGSEGV.trim(), pc: 0x08864348, ra: null });
  assert.deepEqual(failureOf(segv, 31), {
    check: "crash",
    what: SIGSEGV.trim(),
    time: 31,
    pc: 0x08864348,
    ra: null,
  });
});

test("failureOf reports a crash with nothing in the log and no addresses", () => {
  assert.deepEqual(failureOf(new PspGone(null), 4), {
    check: "crash",
    what: "PPSSPP closed with nothing in its log",
    time: 4,
    pc: undefined,
    ra: undefined,
  });
});

test("failureOf reports a hang with the emulator's message", () => {
  const hung = new PspHung("no answer in 30 s");
  assert.deepEqual(failureOf(hung, 7), {
    check: "hang",
    what: "no answer in 30 s",
    time: 7,
  });
});

test("failureOf leaves an ordinary error to the bot", () => {
  assert.equal(failureOf(new Error("the script broke"), 3), null);
});

test("crashIn finds a crash anywhere in a long log, where its parts meet too", () => {
  const file = path.join(tempDir(), "ppsspp.log");
  const part = 1 << 24;
  for (const at of [0, part - 4096 - 20, part - 150, part - 20, part + 100]) {
    const log = Buffer.alloc(part + 5000, "quiet line\n");
    log.write(`\n${INVALID_JUMP}\n`, at);
    writeFileSync(file, log);
    assert.equal(crashIn(file)?.line, findCrash(INVALID_JUMP)!.line, `at ${at}`);
  }
  writeFileSync(file, "");
  assert.equal(crashIn(file), null);
});

test("a dropped stop is made up for 15 s later, or as many times that as it was noticed late", () => {
  const target = 354_670_175;
  assert.equal(afterMissedStop(target, target), target + 15e6);
  assert.equal(afterMissedStop(target, target + 14_999_999), target + 15e6);
  // Already there is too late to stop at.
  assert.equal(afterMissedStop(target, target + 15e6), target + 30e6);
  assert.equal(afterMissedStop(target, target + 44e6), target + 45e6);
  // A party's games can't be that far apart.
  assert.equal(afterMissedStop(target, target + 250_000, 1e5), target + 3e5);
});
