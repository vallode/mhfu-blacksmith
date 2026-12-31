/** The Hunter's Pact's Bloodthirst (blob/pact-keep.c): health drains while a large monster sees the hunter, whose hits give it back. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HUNTER, LARGE, QUEST, next, offers, quest, take, type Quest } from "./pact-harness.js";
import { readInits } from "./inits.js";
import {
  HP,
  JACKPOT,
  OTHER_HUNTER,
  RED,
  SMALL,
  TOP,
  float,
  hitHooked,
  hookHit,
  hookHitElsewhere,
  penalty,
  questOffering,
  weightOf,
} from "./pact-helpers.js";

const THIRST = /^Bloodthirst/;
/** The monster's engagement bits, one a hunter. */
const ENGAGED = 0x503;
const AREA = 0x29a;

/**
 * A quest with Bloodthirst sealed (and nothing else), its large monster in slot 0 engaged with
 * the hunter, who is at `hp` of 150.
 */
function thirsty(hp = 100) {
  const { q } = questOffering(penalty(THIRST), 1, "hunt", quest(...hitHooked()));
  const m = q.monster(0, 3000, 1);
  q.cpu.setU32(m + 0x384, float(1));
  q.cpu.setU8(m + ENGAGED, 1);
  take(q, penalty(THIRST));
  q.cpu.setU16(TOP, 150);
  q.cpu.setU16(HP, hp);
  q.cpu.setU16(RED, hp);
  return { q, m };
}

/** `n` quest frames, the clock ticking one a frame as the game's does. */
function run(q: Quest, n: number, tick = 1) {
  for (let k = 0; k < n; k++) {
    q.cpu.setU32(QUEST + 0x10, q.cpu.u32(QUEST + 0x10) - tick);
    q.frame();
  }
}

/** The monster's part damage this frame (RF_HIT_PART_DAMAGE), the first part's. */
const PARTS = 0x3b8;

/**
 * A hit by `hunter` on `m` of `damage` before defense (hook 7), as the game makes it: the
 * damage added to the part's for the frame first.
 */
function hit(q: Quest, m: number, damage: number, hunter = HUNTER) {
  q.cpu.setU16(m + PARTS, q.cpu.u16(m + PARTS) + damage);
  hookHit(q, m, damage, hunter);
}

/** The monster's update: it takes the frame's part damage off its health (as far as a test needs). */
function update(q: Quest, m: number) {
  for (let k = 0; k < 8; k++) q.cpu.setU16(m + PARTS + k * 2, 0);
}

test("bloodthirst is offered only where the hit hook went in, and only with a large monster", () => {
  const offered = (q: Quest, kind: "hunt" | "delivery") => {
    for (let n = 1; n < 400; n++) {
      if (next(q, n, 1, kind).some(penalty(THIRST))) return true;
    }
    return false;
  };
  assert.equal(offered(quest(), "hunt"), false, "no hit hook");
  assert.equal(offered(quest(...hitHooked()), "delivery"), false, "no large monster");
  assert.equal(offered(quest(...hitHooked()), "hunt"), true);
});

test("bloodthirst: a weight-2 pact, never a jackpot", () => {
  const { q } = questOffering(penalty(THIRST), 1, "hunt", quest(...hitHooked()));
  const card = offers(q.frame()).find(penalty(THIRST))!;
  assert.equal(weightOf(card), 2);
  assert.ok(!JACKPOT.test(card.penalty));
});

test("bloodthirst never shares a window with Glass, Bleeding or a Recovery Speed curse", () => {
  const q = quest(...hitHooked());
  let seen = 0;
  for (let n = 1; n < 1500; n++) {
    const list = next(q, n);
    if (!list.some(penalty(THIRST))) continue;
    seen++;
    for (const o of list) assert.doesNotMatch(o.penalty, /^(Glass|Bleeding|Cursed: Recovery)/);
  }
  assert.ok(seen > 10);
});

test("bloodthirst drains a point every two seconds of the clock, down to 1, and takes the red with it", () => {
  const { q } = thirsty(10);
  q.cpu.setU16(RED, 60);
  run(q, 59);
  assert.equal(q.cpu.u16(HP), 10);
  run(q, 1);
  assert.equal(q.cpu.u16(HP), 9);
  assert.equal(q.cpu.u16(RED), 9, "no red health to win back");
  run(q, 59);
  assert.equal(q.cpu.u16(HP), 9);
  run(q, 1);
  assert.equal(q.cpu.u16(HP), 8);
  run(q, 60 * 20);
  assert.equal(q.cpu.u16(HP), 1, "never to a faint");
});

test("bloodthirst drains only while a large monster sees the hunter", () => {
  const { q, m } = thirsty();
  run(q, 30);
  q.cpu.setU8(m + ENGAGED, 0);
  run(q, 3); // a few frames more, until it counts as lost
  run(q, 600);
  assert.equal(q.cpu.u16(HP), 100, "unseen");
  q.cpu.setU8(m + ENGAGED, 2);
  run(q, 600);
  assert.equal(q.cpu.u16(HP), 100, "engaged with another hunter");
  // The heal doesn't ask to be seen: a sneak attack's hit.
  q.cpu.setU8(m + ENGAGED, 0);
  hit(q, m, 100);
  update(q, m);
  assert.equal(q.cpu.u16(HP), 112);
  // Red health doesn't come back by itself, seen or not.
  q.cpu.setU16(RED, 130);
  run(q, 1);
  assert.equal(q.cpu.u16(RED), 112);
  // Seen again: it goes on from where it stopped.
  q.cpu.setU8(m + ENGAGED, 1);
  run(q, 30);
  assert.equal(q.cpu.u16(HP), 111);
  // In another area than the monster's, still engaged: it stops.
  q.cpu.setU16(m + AREA, 3);
  run(q, 3);
  run(q, 600);
  assert.equal(q.cpu.u16(HP), 111, "left its area");
  q.cpu.setU16(m + AREA, q.cpu.u16(HUNTER + AREA));
  // Dead, it sees no one.
  q.cpu.setU16(m + 0x2e4, 0);
  run(q, 3);
  run(q, 600);
  assert.equal(q.cpu.u16(HP), 111);
});

test("bloodthirst stands still with the clock: a pause, or the clock set at once", () => {
  const { q } = thirsty();
  run(q, 120, 0);
  assert.equal(q.cpu.u16(HP), 100, "the clock stopped");
  run(q, 10, 1000);
  assert.equal(q.cpu.u16(HP), 100, "the clock set, not ticking");
  run(q, 30, 2);
  assert.equal(q.cpu.u16(HP), 99, "two ticks a frame: each tick counts");
});

test("bloodthirst stops once the quest is over", () => {
  const { q } = thirsty();
  q.cpu.setU8(QUEST, 1);
  run(q, 120);
  assert.equal(q.cpu.u16(HP), 100);
  // And hits don't heal then either.
  const m = q.monster(0, 3000, 1);
  q.cpu.setU32(m + 0x384, float(1));
  hit(q, m, 300);
  assert.equal(q.cpu.u16(HP), 100);
});

test("bloodthirst: the hunter's hit on a large monster heals an eighth of what it takes, with the red", () => {
  const { q, m } = thirsty(50);
  hit(q, m, 200);
  update(q, m);
  assert.equal(q.cpu.u16(HP), 75);
  assert.equal(q.cpu.u16(RED), 75);
  // The monster's defense: what the hit takes off it.
  q.cpu.setU32(m + 0x384, float(0.5));
  hit(q, m, 200);
  update(q, m);
  assert.equal(q.cpu.u16(HP), 87);
  // A scratch takes 1 (3 at 0.5): an eighth of a point, kept until the eighth, with the 4 left over, makes one.
  for (let k = 0; k < 3; k++) {
    hit(q, m, 3);
    update(q, m);
  }
  assert.equal(q.cpu.u16(HP), 87);
  hit(q, m, 3);
  update(q, m);
  assert.equal(q.cpu.u16(HP), 88);
  // Never past the top.
  q.cpu.setU32(m + 0x384, float(1));
  hit(q, m, 3000);
  update(q, m);
  assert.equal(q.cpu.u16(HP), 150);
  hit(q, m, 100);
  update(q, m);
  assert.equal(q.cpu.u16(HP), 150);
});

test("bloodthirst counts a hit's HP as the game takes it off: a float product, at least 1", () => {
  const { q, m } = thirsty(50);
  // 10 at 0.7 is a hair under 7 exactly, which the game takes as 7: ten such make 70, 8 points (not 60, 7).
  q.cpu.setU32(m + 0x384, float(0.7));
  for (let k = 0; k < 10; k++) {
    hit(q, m, 10);
    update(q, m);
  }
  assert.equal(q.cpu.u16(HP), 58);
});

test("bloodthirst online: the hunter's hits on a monster another console runs heal them too", () => {
  const { q, m } = thirsty(50);
  hookHitElsewhere(q, m, 200);
  assert.equal(q.cpu.u16(HP), 75);
  assert.equal(q.cpu.u16(RED), 75);
  // Its defense, and no more than its health as last sent.
  q.cpu.setU32(m + 0x384, float(0.5));
  hookHitElsewhere(q, m, 80);
  assert.equal(q.cpu.u16(HP), 80);
  q.cpu.setU16(m + 0x2e4, 16);
  hookHitElsewhere(q, m, 200);
  assert.equal(q.cpu.u16(HP), 82);
  hookHitElsewhere(q, m, 200);
  assert.equal(q.cpu.u16(HP), 82, "nothing left of it, before its health is sent again");
  q.cpu.setU16(m + 0x2e4, 3000);
  hookHitElsewhere(q, m, 200, OTHER_HUNTER);
  assert.equal(q.cpu.u16(HP), 82, "another hunter's hit");
  q.cpu.setU8(m + 0x1e8, SMALL);
  hookHitElsewhere(q, m, 200);
  assert.equal(q.cpu.u16(HP), 82, "a small monster");
});

test("bloodthirst: no heal from another's hit, a small monster, a dead one, nothing, or at 0 health", () => {
  const { q, m } = thirsty(50);
  hit(q, m, 200, OTHER_HUNTER);
  assert.equal(q.cpu.u16(HP), 50, "another hunter's hit");
  hit(q, m, 200, 0);
  assert.equal(q.cpu.u16(HP), 50, "no hunter's");
  hit(q, m, 0);
  assert.equal(q.cpu.u16(HP), 50, "no damage");
  q.cpu.setU8(m + 0x1e8, SMALL);
  hit(q, m, 200);
  assert.equal(q.cpu.u16(HP), 50, "a small monster");
  q.cpu.setU8(m + 0x1e8, LARGE);
  q.cpu.setU16(m + 0x2e4, 0);
  hit(q, m, 200);
  assert.equal(q.cpu.u16(HP), 50, "a dead monster");
  q.cpu.setU16(m + 0x2e4, 3000);
  q.cpu.setU16(HP, 0);
  hit(q, m, 200);
  assert.equal(q.cpu.u16(HP), 0, "fainted");
});

test("without bloodthirst sealed, hits heal nothing and health doesn't drain", () => {
  const { q } = questOffering(penalty(THIRST), 1, "hunt", quest(...hitHooked()));
  const m = q.monster(0, 3000, 1);
  q.cpu.setU32(m + 0x384, float(1));
  take(q, () => false);
  q.cpu.setU16(TOP, 150);
  q.cpu.setU16(HP, 50);
  hit(q, m, 200);
  run(q, 60);
  assert.equal(q.cpu.u16(HP), 50);
});

test("bloodthirst heals no more than the health the monster had left, this frame's earlier hits taken", () => {
  const { q, m } = thirsty(50);
  q.cpu.setU16(m + 0x2e4, 25);
  hit(q, m, 600);
  assert.equal(q.cpu.u16(HP), 53, "25 left: 3 points, and 1 kept");
  // A second hit the same frame: the first already takes all it had.
  hit(q, m, 600);
  assert.equal(q.cpu.u16(HP), 53, "nothing left once the first is taken");
  update(q, m);
  // Two hits in one frame on 50: 50 between them.
  q.cpu.setU16(m + 0x2e4, 50);
  hit(q, m, 30);
  hit(q, m, 200);
  update(q, m);
  assert.equal(q.cpu.u16(HP), 59, "1 kept + 30 + 20 left: 6 points");
});

test("bloodthirst: a defense of 0 takes the game's least, 1 a hit; one that isn't a number, the damage", () => {
  const { q, m } = thirsty(50);
  q.cpu.setU32(m + 0x384, 0);
  for (let k = 0; k < 10; k++) {
    hit(q, m, 600);
    update(q, m);
  }
  assert.equal(q.cpu.u16(HP), 51);
  q.cpu.setU32(m + 0x384, 0x7fc00000); // NaN
  hit(q, m, 200);
  update(q, m);
  assert.equal(q.cpu.u16(HP), 76);
});

test("bloodthirst counts what other hits this frame put on the parts as theirs, not this hit's", () => {
  const { q, m } = thirsty(50);
  q.cpu.setU16(m + PARTS, 500);
  q.cpu.setU16(m + PARTS + 6, 300);
  hit(q, m, 200);
  assert.equal(q.cpu.u16(HP), 75);
});

test("bloodthirst's heal runs after the hit callbacks that add to a hit's damage", () => {
  const inits = readInits();
  const at = (init: string) => inits.indexOf(init);
  const heal = at("rf_pact_hits_init");
  assert.ok(heal >= 0);
  for (const before of ["rf_pact_init", "rf_damage_init", "rf_perks_init", "rf_wounds_init"]) {
    assert.ok(at(before) >= 0 && at(before) < heal, before);
  }
});
