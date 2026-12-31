/** An elder dragon's goal under the Hunter's Pact (blob/pact-keep.c, elder_call; `findElderClock`): it leaves hurt with half the limit gone, but under Time limit only at the end. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { codeSegment } from "../src/patches/mips.js";
import { findElderClock } from "../src/patches/pact.js";
import {
  EXTERNS,
  HUD,
  HEADER,
  HUNTER,
  HUNTER_POUCH,
  LIVE_POUCH,
  POUCH,
  QUEST,
  next,
  quest,
  take,
  type Quest,
} from "./pact-harness.js";
import { penalty, questOffering } from "./pact-helpers.js";
import { type Region, openDisc, realDisc } from "./real-discs.js";

const QUEST_TIME_FN = EXTERNS.rf_pact_elder_clock;
const CLOCK = QUEST + 0x10;

/** Whether the pact answers the goal's call for the limit, and whether a dragon hurt enough leaves with `left` ticks. */
function leaves(q: Quest, left: number, limit: number) {
  const handled = q.call(QUEST_TIME_FN, QUEST, 1);
  const answer = handled ? q.called() : limit;
  return { handled, leaves: Math.trunc(answer / 2) >= left };
}

for (const [name, wanted, limit] of [
  ["a third", penalty(/^Time limit: 16 minutes$/), 30000],
  ["a fifth", penalty(/^Time limit: 10 minutes$/), 18000],
] as const) {
  test(`Time limit, ${name}: a hurt elder stays past half of it, until the last 10 seconds`, () => {
    const { q } = questOffering(wanted);
    take(q, wanted);
    q.frame();
    assert.deepEqual(leaves(q, limit / 2, limit), { handled: true, leaves: false });
    assert.equal(leaves(q, 301, limit).leaves, false);
    assert.equal(leaves(q, 300, limit).leaves, true);
    assert.equal(q.call(QUEST_TIME_FN + 4, QUEST, 1), false, "another function's call");
  });
}

test("without Time limit, the goal is the game's own", () => {
  const { q } = questOffering(penalty(/^Winded: /));
  assert.equal(leaves(q, 45000, 90000).handled, false, "nothing sealed");
  take(q, penalty(/^Winded: /));
  q.frame();
  assert.equal(leaves(q, 45000, 90000).handled, false);
});

const LIMIT = HEADER + 0x5c;
const FLASH_BOMB = 65;

test("No Flash failed: the clock is run down, and no elder leaves for it", () => {
  const wanted = penalty(/^No Flash/);
  const q = quest();
  let n = 1;
  do {
    assert.ok(++n < 2000, "offered");
    for (const at of [POUCH, HUNTER_POUCH, LIVE_POUCH])
      q.cpu.load(at, [0x000a_0001, 0x0003_0000 | FLASH_BOMB]);
  } while (!next(q, n).some(wanted));
  take(q, wanted);
  for (let k = 0; k < 40; k++) q.frame();
  assert.equal(leaves(q, 45000, 90000).handled, false, "not failed yet: the game's own");
  q.cpu.setU32(CLOCK, 200); // too late for the fall alone to show it
  q.frame();
  q.cpu.setU16(HUNTER + 0x694, FLASH_BOMB);
  q.cpu.setU16(LIVE_POUCH + 6, 2);
  q.frame();
  assert.equal(q.cpu.u32(CLOCK), 1, "failed");
  for (const left of [1, 0]) {
    assert.deepEqual(leaves(q, left, 90000), { handled: true, leaves: false });
  }
  // Won all the same, on that very frame, and an emergency's second hunt is on: its clock is its own.
  q.cpu.setU32(CLOCK, 36000);
  q.cpu.setU32(LIMIT, 36000);
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, 60]);
  assert.equal(leaves(q, 18000, 36000).handled, false);
});

/** A quest with no pact of this hunter's, its clock `played` ticks in. */
function without(played = 600) {
  const q = quest();
  q.setUpQuest(90000);
  q.settle();
  take(q, () => false);
  q.cpu.setU32(CLOCK, 90000 - played);
  q.frame();
  return q;
}

test("online, another hunter's failed pact runs this clock down: no elder leaves for it", () => {
  for (const left of [1, 0, -1]) {
    const q = without();
    assert.equal(leaves(q, 45000, 90000).handled, false);
    // The network's, seen by the goal before the quest's next frame.
    q.cpu.setU32(CLOCK, left >>> 0);
    assert.deepEqual(leaves(q, Math.max(left, 0), 90000), { handled: true, leaves: false });
    q.frame();
    assert.deepEqual(leaves(q, 0, 90000), { handled: true, leaves: false }, "and after it");
  }
});

test("online, another hunter's Time limit cuts this clock: the elder stays until the end", () => {
  for (const share of [3, 5]) {
    const q = without();
    q.cpu.setU32(CLOCK, 90000 / share - 600);
    assert.deepEqual(leaves(q, 90000 / share - 600, 90000), { handled: true, leaves: false });
    q.frame();
    assert.equal(leaves(q, 301, 90000).leaves, false);
    assert.equal(leaves(q, 300, 90000).leaves, true);
    // Then a pact fails too.
    q.cpu.setU32(CLOCK, 1);
    assert.equal(leaves(q, 1, 90000).leaves, false);
  }
});

test("a clock that was cut before this hunter's first look at it counts as cut", () => {
  const q = quest();
  q.setUpQuest(90000);
  q.cpu.setU32(CLOCK, 17000);
  q.frame();
  assert.deepEqual(leaves(q, 17000, 90000), { handled: true, leaves: false });
});

test("time going by, a lag made up, or a clock and limit set together isn't a cut", () => {
  const q = without();
  q.cpu.setU32(CLOCK, 60000); // a long cutscene, or another's clock well ahead
  q.frame();
  assert.equal(leaves(q, 45000, 90000).handled, false);
  q.cpu.setU32(CLOCK, 14400); // an endless hunt's next monster
  q.cpu.setU32(LIMIT, 14400);
  q.frame();
  assert.equal(leaves(q, 7200, 14400).handled, false);
  for (const left of [7300, 200, 1, 0]) {
    q.cpu.setU32(CLOCK, left);
    q.frame();
    assert.equal(leaves(q, left, 14400).handled, false, `${left} left`);
  }
});

test("the next quest starts with a clock of its own", () => {
  const q = without();
  q.cpu.setU32(CLOCK, 1);
  q.frame();
  assert.equal(leaves(q, 1, 90000).handled, true);
  q.setUpQuest(90001);
  q.settle();
  q.frame();
  assert.equal(leaves(q, 45000, 90001).handled, false);
});

/** The goal's call for the limit, and quest_time, per disc. */
const WEST = { call: 0x0886e478, target: 0x0886a35c };
const JAPAN = { call: 0x0886e470, target: 0x0886a354 };
const CALLS: Record<Region, typeof WEST> = { EU: WEST, US: WEST, JP: JAPAN, FUC: JAPAN };
for (const name of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(name);
  test(`${name}: the elder's goal is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const { eboot } = await loadGame(source, new PatchableImage(source).iso);
    const segment = codeSegment(eboot!)!;
    const found = findElderClock(eboot!, segment);
    assert.ok(typeof found !== "string", String(found));
    assert.deepEqual(found, CALLS[name]);
    eboot!.writeUInt32LE(0, segment.offset + found.call - segment.vaddr);
    assert.equal(typeof findElderClock(eboot!, segment), "string");
  });
}
