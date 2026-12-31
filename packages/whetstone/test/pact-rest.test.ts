/** The Hunter's Pact's Winded and Exhausted (blob/pact-keep.c, rest_call): stamina recovery halved, or cut by 80%, while a large monster sees the hunter. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EXTERNS, HUNTER, QUEST, next, quest, take, type Quest } from "./pact-harness.js";
import { penalty, questOffering } from "./pact-helpers.js";

const WINDED = penalty(/^Winded: seen, half stamina recovery$/);
const EXHAUSTED = penalty(/^Exhausted: seen, -80% stamina regen$/);
const STAMINA_ADD = EXTERNS.rf_pact_rest;
const ENGAGED = 0x503;
const HP = 0x2e4;
const AREA = 0x29a;
const SIEGE = 7; // Lao-Shan Lung

/** A quest with `wanted` sealed, its large monster in slot 0 and stamina_add answered natively, its gains recorded. */
function sealed(wanted: typeof WINDED) {
  const { q } = questOffering(wanted);
  const m = q.monster(0, 3000, 1.5);
  take(q, wanted);
  const gains: number[] = [];
  q.cpu.native.set(STAMINA_ADD, () => {
    gains.push(q.cpu.reg[5]! | 0);
    return 0;
  });
  return { q, m, gains };
}

/** The hunter's frame's recovery call, `stamina_add(hunter, gain)`: whether the pact took it. */
const recover = (q: Quest, gain = 2) => q.call(STAMINA_ADD, HUNTER, gain);

test("Winded: half the recovery while a large monster sees the hunter, all of it otherwise", () => {
  const { q, m, gains } = sealed(WINDED);
  q.frame();
  assert.equal(recover(q), false, "unseen: the game's own");
  q.cpu.setU8(m + ENGAGED, 1);
  q.frame();
  assert.equal(recover(q), true);
  assert.deepEqual(gains, [1], "half of 2");
  assert.equal(recover(q, 1), true);
  assert.deepEqual(gains, [1], "half of 1 is none yet: it's carried to the next");
  assert.equal(recover(q, -1), false, "a drain is the game's");
  assert.equal(q.call(0x09a6a270, HUNTER, 2), false, "and another function's call");
});

test("Winded: a few frames after the monster loses the hunter, the recovery comes back", () => {
  const { q, m, gains } = sealed(WINDED);
  q.cpu.setU8(m + ENGAGED, 1);
  q.frame();
  assert.equal(recover(q), true);
  assert.deepEqual(gains, [1], "half");
  q.cpu.setU8(m + ENGAGED, 0);
  q.frame();
  assert.equal(recover(q), true, "still held, a frame after");
  for (let k = 0; k < 3; k++) q.frame();
  assert.equal(recover(q), false);
});

test("Winded: a monster engaged with another hunter, a dead one, or the quest over doesn't hold it", () => {
  const { q, m } = sealed(WINDED);
  q.cpu.setU8(m + ENGAGED, 2);
  for (let k = 0; k < 4; k++) q.frame();
  assert.equal(recover(q), false, "another hunter's");
  q.cpu.setU8(m + ENGAGED, 1);
  q.cpu.setU16(m + HP, 0);
  for (let k = 0; k < 4; k++) q.frame();
  assert.equal(recover(q), false, "dead");
  q.cpu.setU16(m + HP, 3000);
  q.frame();
  assert.equal(recover(q), true, "alive again");
  q.cpu.setU8(QUEST, 1);
  for (let k = 0; k < 4; k++) q.frame();
  assert.equal(recover(q), false, "the quest over");
});

test("Winded: leaving the monster's area brings the recovery back, though it stays engaged", () => {
  const { q, m } = sealed(WINDED);
  q.cpu.setU8(m + ENGAGED, 1);
  q.cpu.setU16(m + AREA, 3);
  q.cpu.setU16(HUNTER + AREA, 3);
  q.frame();
  assert.equal(recover(q), true, "in its area");
  q.cpu.setU16(HUNTER + AREA, 2);
  for (let k = 0; k < 4; k++) q.frame();
  assert.equal(recover(q), false, "in another");
  q.cpu.setU16(HUNTER + AREA, 3);
  q.frame();
  assert.equal(recover(q), true, "back in it");
});

test("Winded: a siege monster in the hunter's area holds it, one elsewhere doesn't", () => {
  const { q, m } = sealed(WINDED);
  q.cpu.setU8(EXTERNS.rf_em_chunks + SIEGE * 0x1d0 + 0x14f, 1); // a large monster's chunk, as the harness's own
  q.cpu.setU8(m + 0x1e8, SIEGE);
  q.cpu.setU16(m + AREA, 3);
  q.cpu.setU16(HUNTER + AREA, 2);
  for (let k = 0; k < 4; k++) q.frame();
  assert.equal(recover(q), false, "elsewhere");
  q.cpu.setU16(HUNTER + AREA, 3);
  q.frame();
  assert.equal(recover(q), true, "in its area");
});

test("Exhausted: a fifth of the recovery while seen, what's held back of a point carried on; unseen, all of it", () => {
  const { q, m, gains } = sealed(EXHAUSTED);
  q.frame();
  assert.equal(recover(q), false, "unseen, on the way to it: the game's own");
  q.cpu.setU8(m + ENGAGED, 1);
  q.frame();
  // The game's 2 a frame: a point every two or three calls.
  const taken = Array.from({ length: 10 }, () => recover(q));
  assert.ok(taken.every(Boolean), "every call the pact's");
  assert.deepEqual(gains, [1, 1, 1, 1], "4 of the 20");
  q.cpu.setU8(m + ENGAGED, 0);
  for (let k = 0; k < 4; k++) q.frame();
  assert.equal(recover(q), false, "a few frames after the monster loses the hunter");
});

test("without them, the game's recovery is untouched", () => {
  const { q, m } = sealed(penalty(/^Frail/));
  q.cpu.setU8(m + ENGAGED, 1);
  q.frame();
  assert.equal(recover(q), false);
});

test("neither is offered where the recovery isn't found, nor on a quest with no large monster", () => {
  const off = quest(undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
    ...EXTERNS,
    rf_pact_rest: 0,
  });
  for (let n = 1; n < 1500; n++) {
    assert.ok(!next(off, n).some((o) => WINDED(o) || EXHAUSTED(o)), "not found");
  }
  const q = quest();
  for (let n = 1; n < 600; n++) {
    assert.ok(
      !next(q, n, 1, "delivery").some((o) => WINDED(o) || EXHAUSTED(o)),
      "no large monster",
    );
  }
  assert.ok(questOffering(WINDED).q, "offered on a hunt");
  assert.ok(questOffering(EXHAUSTED).q, "and the jackpot");
});
