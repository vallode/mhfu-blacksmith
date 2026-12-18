/**
 * The pact's round (pact_round in the save): the offers are drawn from it and
 * the quest, so taking a quest again deals the same cards until the village
 * moves on: the game's roll at a quest's end, or the hunter's sleep.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { B, EXTERNS, quest, type Quest, offers } from "./pact-harness.js";
import { PERK, perked } from "./pact-helpers.js";
import { saved } from "./save-data.js";

const ROUND = saved("pact_round");

/** A quest taken (its clock fuller than the last, as a new one is) in round `round`, after `idle` frames; its offers. */
function dealIn(q: Quest, clock: number, round: number, idle = 0) {
  for (let f = 0; f < idle; f++) q.frame();
  q.setUpQuest(clock);
  q.cpu.setU32(ROUND, round); // setUpQuest gives each clock a round of its own
  q.settle();
  return offers(q.frame());
}

test("taking a quest again in the same round deals the same cards, whatever the frame", () => {
  const q = quest();
  const first = dealIn(q, 90001, 7);
  assert.equal(first.length, 3);
  for (const [k, idle] of [17, 101, 333].entries()) {
    assert.deepEqual(dealIn(q, 90002 + k, 7, idle), first, `after ${idle} frames`);
  }
});

test("another round deals other cards", () => {
  const q = quest();
  const first = dealIn(q, 90001, 7);
  const others = [8, 9, 10, 11].map((round, k) => dealIn(q, 90002 + k, round));
  assert.ok(
    others.some((o) => JSON.stringify(o) !== JSON.stringify(first)),
    "four rounds all dealt the same",
  );
});

/** The game's call of the village's roll at a quest's end, as the loader makes it (hook 8). */
const villageRoll = (q: Quest) => q.call(EXTERNS.rf_pact_village_roll);

test("the village's roll at a quest's end moves the round on, and the game's roll goes ahead", () => {
  const q = quest();
  dealIn(q, 90001, 7);
  assert.equal(q.cpu.u32(ROUND), 7, "dealing leaves it");
  assert.equal(villageRoll(q), false, "not handled: the game rolls the village");
  assert.equal(q.cpu.u32(ROUND), 8);
});

test("with the roll found, a clear alone and a quest taken again don't move the round on", () => {
  const q = quest();
  dealIn(q, 90001, 7);
  q.complete();
  assert.equal(q.cpu.u32(ROUND), 7, "the rewards: the roll comes after, as the quest ends");
  dealIn(q, 90002, 7, 50);
  assert.equal(q.cpu.u32(ROUND), 7, "taken again with no roll between");
  q.call(0x08812340); // another of the game's calls
  assert.equal(q.cpu.u32(ROUND), 7);
});

/** A quest on a disc whose village roll wasn't found. */
const noRoll = () =>
  quest(undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
    ...EXTERNS,
    rf_pact_village_roll: 0,
  });

test("where the roll isn't found, a quest cleared moves the round on, with or without a pact", () => {
  const q = noRoll();
  dealIn(q, 90001, 7);
  q.complete();
  assert.equal(q.cpu.u32(ROUND), 8, "cleared, a pact window left open");
  dealIn(q, 90002, 8);
  q.press(B.up); // the foot: "Hunt without a pact"
  q.press(B.cross);
  for (let k = 0; k < 10; k++) q.frame();
  q.complete();
  assert.equal(q.cpu.u32(ROUND), 9, "cleared without a pact");
  dealIn(q, 90003, 9, 50);
  assert.equal(q.cpu.u32(ROUND), 9, "taken again without a clear");
});

test("sleeping in the House's bed moves the round on", () => {
  const q = quest();
  q.cpu.setU32(ROUND, 41);
  q.cpu.call(q.symbol("rf_pact_rested"), []);
  assert.equal(q.cpu.u32(ROUND), 42);
  q.cpu.setU32(ROUND, 0xffffffff);
  q.cpu.call(q.symbol("rf_pact_rested"), []);
  assert.equal(q.cpu.u32(ROUND), 1, "past the last, round to 1: 0 is a save's first");
});

test("Second Look redraws the same card again when the quest is taken again in the same round", () => {
  const redrawn = (clock: number, idle: number) => {
    const q = perked(PERK.look);
    dealIn(q, clock, 7, idle);
    q.frame(B.square);
    return offers(q.frame());
  };
  const first = redrawn(90001, 0);
  assert.deepEqual(redrawn(90002, 77), first);
});
