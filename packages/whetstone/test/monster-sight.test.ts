import assert from "node:assert/strict";
import { test } from "node:test";
import { OVL_HEADER_SIZE } from "mhfu-extract/src/container/ovl.js";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { decodeObjects } from "../src/blob/link.js";
import { MONSTERS_OBJECTS } from "../src/blob/monsters-object.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { findSightGate } from "../src/patches/monster-sight.js";
import { GAME_TASK, bootBlob, overlayWith } from "./game.js";
import { realDisc } from "./real-discs.js";

/** The EU monster update's words from its area test's call to its sight's (0x09AC5CEC). */
const EU_WORDS = [
  0x0e6b6936, 0x00000000, 0x304200ff, 0x104000f4, 0x00000000, 0x8e590000, 0x8f390090, 0x0320f809,
  0x02402021, 0x9243052d, 0x24020001, 0x50620004, 0x02402021, 0x0e6b3286, 0x02402021, 0x02402021,
  0x0e6b26ee,
];
const EU_CALL = 0x09ac5cec;
const EU_GATE = 0x09ada4d8;
const EU_SIGHT = 0x09ac9bb8;

const taskWith = (at: number, words: readonly number[]) =>
  overlayWith(GAME_TASK, [[at, words]], { size: 0x80000 });

test("the update's area test and sight are found where the EU disc has them", () => {
  const found = findSightGate(taskWith(EU_CALL, EU_WORDS));
  assert.notEqual(typeof found, "string");
  if (typeof found === "string") return;
  assert.equal(found.call.call, EU_CALL);
  assert.equal(found.call.target, EU_GATE);
  assert.deepEqual(found.externs, { rf_sight_gate: EU_GATE, rf_monster_sight: EU_SIGHT });
});

test("branches elsewhere still match: their offsets aren't part of the signature", () => {
  const words = [...EU_WORDS];
  words[3] = 0x10400080;
  words[11] = 0x50620009;
  assert.notEqual(typeof findSightGate(taskWith(EU_CALL, words)), "string");
});

test("no such code, or the code twice, says why", () => {
  assert.equal(
    findSightGate(overlayWith(GAME_TASK, [], { size: 0x1000 })),
    "game_task's monster sight call doesn't match",
  );
  const other = [...EU_WORDS];
  other[9] = 0x92430530; // another field than +0x52D
  assert.equal(typeof findSightGate(taskWith(EU_CALL, other)), "string");
  const twice = overlayWith(
    GAME_TASK,
    [
      [EU_CALL, EU_WORDS],
      [EU_CALL + 0x1000, EU_WORDS],
    ],
    { size: 0x80000 },
  );
  assert.equal(typeof findSightGate(twice), "string");
  // Before the overlay's code (its header) isn't searched.
  const header = overlayWith(GAME_TASK, [[GAME_TASK, EU_WORDS]], { size: OVL_HEADER_SIZE + 0x100 });
  assert.equal(typeof findSightGate(header), "string");
});

/** Each disc's call of the area test, the test and the sight. */
const SITES = {
  EU: [EU_CALL, EU_GATE, EU_SIGHT],
  US: [0x09ac5dec, 0x09ada5d8, 0x09ac9cb8],
  JP: [0x09ac0fbc, 0x09ad57a0, 0x09ac4e88],
  FUC: [0x09ac0fbc, 0x09ad57a0, 0x09ac4e88],
} as const;
for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the update's area test and sight are found`, { skip: disc.skip }, async () => {
    const source = new OverlaySource(new FileSource(disc.path));
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findSightGate(game.gameTask);
    assert.ok(typeof found !== "string", String(found));
    const [call, gate, sight] = SITES[region];
    assert.deepEqual(found.call, { call, target: gate, overlay: game.gameTask });
    assert.deepEqual(found.externs, { rf_sight_gate: gate, rf_monster_sight: sight });
  });
}

const GATE = 0x09ada4d8;
const SIGHT = 0x09ac9bb8;
const OTHER = 0x09ab0000;
const MONSTER = 0x090bd2e0;
const ARG = 0x09900000;
const ENGAGED = 0x503;
const FLOOR = 0x292;

/** The shared monster code with or without the area test's call, and a monster. */
function world(withGate = true) {
  const g = bootBlob({
    objects: decodeObjects(MONSTERS_OBJECTS),
    externs: {
      rf_em_chunks: 0x09bb89b0,
      rf_monsters: 0x09c121b0,
      rf_game_task: GAME_TASK,
      ...(withGate && { rf_sight_gate: GATE, rf_monster_sight: SIGHT }),
    },
  });
  const { cpu, blob } = g;
  let listed = 0;
  const tested: number[] = [];
  const seen: number[] = [];
  cpu.native.set(GATE, (c) => (tested.push(c.reg[4]! >>> 0), listed));
  cpu.native.set(SIGHT, (c) => (seen.push(c.reg[4]! >>> 0), 0));
  cpu.native.set(OTHER, () => 7);
  g.init();
  /** The update's call of `game` through hook 8: whether the blob took it, and what it returned. */
  const call = (game = GATE) => {
    cpu.setU32(ARG, MONSTER);
    cpu.setU32(ARG + 28, game);
    cpu.setU32(ARG + 32, 0);
    cpu.setU32(ARG + 36, 0xdead);
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
    return { handled: cpu.u32(ARG + 32) === 1, result: cpu.u32(ARG + 36) };
  };
  return {
    cpu,
    call,
    tested,
    seen,
    list: (on: boolean) => (listed = on ? 1 : 0),
    monster: ({ engaged = 1, floor = 0x12 }: { engaged?: number; floor?: number }) => {
      cpu.setU8(MONSTER + ENGAGED, engaged);
      cpu.setU16(MONSTER + FLOOR, floor);
    },
  };
}

test("in an area its species fights in, the game's test stands and the update runs the sight itself", () => {
  const w = world();
  w.monster({});
  w.list(true);
  assert.deepEqual(w.call(), { handled: true, result: 1 });
  assert.deepEqual(w.tested, [MONSTER]);
  assert.deepEqual(w.seen, []);
});

test("an engaged monster over a floor in an area its species only passes through still has its sight", () => {
  const w = world();
  w.monster({});
  w.list(false);
  // The test's answer is the game's: the rest of the update is skipped as before.
  assert.deepEqual(w.call(), { handled: true, result: 0 });
  assert.deepEqual(w.seen, [MONSTER]);
});

test("a monster engaged with no hunter there is left as the game has it", () => {
  const w = world();
  w.monster({ engaged: 0 });
  w.list(false);
  assert.deepEqual(w.call(), { handled: true, result: 0 });
  assert.deepEqual(w.seen, []);
});

test("one with no floor under it, flying off to find one, is left as the game has it", () => {
  for (const floor of [0, 0x8012]) {
    const w = world();
    w.monster({ floor });
    w.list(false);
    assert.deepEqual(w.call(), { handled: true, result: 0 });
    assert.deepEqual(w.seen, [], `floor ${floor.toString(16)}`);
  }
});

test("another call through hook 8 is left to the game", () => {
  const w = world();
  w.monster({});
  assert.equal(w.call(OTHER).handled, false);
  assert.deepEqual(w.tested, []);
});

test("without the test's call found, the shared code takes no call", () => {
  const w = world(false);
  w.monster({});
  w.list(false);
  assert.equal(w.call().handled, false);
  assert.deepEqual(w.seen, []);
});
