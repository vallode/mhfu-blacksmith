// Soullink offline (blob/pact-soul.c): the hunter and their Felyne Comrades share one health.
// Online, with the vote's server, is in pact-vote.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMRADE_UNIT,
  HUD,
  HUNTER,
  LARGE,
  QUEST,
  UNIT_MANAGER,
  closeWindow,
  next,
  quest,
  seal,
  take,
  type Quest,
} from "./pact-harness.js";
import { penalty } from "./pact-helpers.js";

const HP = 0x2e4;
const RED = 0x41c;
const MOST = 0x41e;
const HIT = 0x285;
const HIT_BY = 0x2f4;
const REACTION = 0x3ca;
const GROUP = 0x298;
const FAINTED = 3;
const POSTURE = 0x280;
const SECOND = COMRADE_UNIT + 0x1000;
const soullink = penalty(/^Soullink: Comrade/);

const s16 = (q: Quest, at: number) => (q.cpu.u16(at) << 16) >> 16;
const set = (q: Quest, unit: number, hp: number, most = hp, red = hp) => {
  q.cpu.setU16(unit + HP, hp & 0xffff);
  q.cpu.setU16(unit + MOST, most);
  q.cpu.setU16(unit + RED, red & 0xffff);
};
const hp = (q: Quest, unit: number) => s16(q, unit + HP);
const red = (q: Quest, unit: number) => s16(q, unit + RED);

/** A quest with the hunter (100 health) and a Comrade (130) in unit slots 0 and 1, and a second in slot 2 if asked. */
function party(second = false) {
  const q = quest();
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(UNIT_MANAGER + 0x10, COMRADE_UNIT);
  q.cpu.setU8(COMRADE_UNIT + 0x1e8, 12);
  if (second) {
    q.cpu.setU32(UNIT_MANAGER + 0x14, SECOND);
    q.cpu.setU8(SECOND + 0x1e8, 12);
    set(q, SECOND, 200);
  }
  set(q, HUNTER, 100);
  set(q, COMRADE_UNIT, 130);
  return q;
}

/** Soullink offered and taken (or, with `taken` false, sealed without it), the window closed. */
function linked(q: Quest, taken = true) {
  let n = 1;
  while (!next(q, n).some(soullink)) assert.ok(++n < 400, "offered");
  // The draw's quests reset nothing of the units: set them again for the one that offered it.
  if (taken) take(q, soullink);
  else seal(q);
  closeWindow(q);
  q.frame();
  return q;
}

test("Soullink is offered only with a Comrade along, and is a weight 2 pact", () => {
  const alone = quest();
  for (let n = 1; n < 200; n++) assert.ok(!next(alone, n).some(soullink));
  const q = party();
  let n = 1;
  while (!next(q, n).some(soullink)) assert.ok(++n < 400, "offered");
  assert.ok(!next(q, n).some(penalty(/^Soullink: party/)), "the party's is for online");
});

test("a hit on the Comrade takes its share of the hunter's health, and of their red with it", () => {
  const q = linked(party());
  assert.equal(hp(q, HUNTER), 100);
  assert.equal(hp(q, COMRADE_UNIT), 130);
  // A third of the Comrade's.
  q.cpu.setU16(COMRADE_UNIT + HP, 130 - 43);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 87);
  assert.equal(hp(q, HUNTER), 67);
  assert.equal(red(q, HUNTER), 67, "no red to win back: the Comrade's hit isn't the hunter's own");
  // The hunter's own hit: the game leaves red above the health, which stays.
  set(q, HUNTER, 47, 100, 67);
  q.frame();
  assert.equal(hp(q, HUNTER), 47);
  assert.equal(red(q, HUNTER), 67);
  assert.equal(hp(q, COMRADE_UNIT), 61, "47% of 130, to the nearest");
  // Another Comrade hit: the hunter's red comes down as much as their health.
  q.cpu.setU16(COMRADE_UNIT + HP, 61 - 13);
  q.frame();
  assert.equal(hp(q, HUNTER), 37);
  assert.equal(red(q, HUNTER), 57);
});

test("a heal on either heals both, never past the most; the hunter's red rises with their health", () => {
  const q = linked(party());
  set(q, HUNTER, 50, 100, 50);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 65);
  // A Potion: 20 of the hunter's 100.
  q.cpu.setU16(HUNTER + HP, 70);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 91);
  // The Comrade's horn heals it past full: the whole stops at full.
  q.cpu.setU16(COMRADE_UNIT + HP, 130);
  q.cpu.setU16(HUNTER + HP, 100);
  q.frame();
  assert.equal(hp(q, HUNTER), 100);
  assert.equal(red(q, HUNTER), 100);
  assert.equal(hp(q, COMRADE_UNIT), 130);
});

test("the Comrade taken to 0 is the hunter's faint, the game's own, and back from the cart the whole is full", () => {
  const q = linked(party());
  q.cpu.setU16(COMRADE_UNIT + HP, 0);
  q.frame();
  assert.equal(hp(q, HUNTER), 0);
  assert.equal(red(q, HUNTER), 0);
  assert.equal(q.cpu.u8(HUNTER + HIT), 2, "a hit waiting, which the step answers with the faint");
  assert.equal(q.cpu.u32(HUNTER + HIT_BY), HUNTER);
  assert.equal(q.cpu.u16(HUNTER + REACTION), 0xe, "one that no weapon blocks");
  q.cpu.setU8(HUNTER + GROUP, FAINTED);
  // While the hunter is down, nothing is set: the Comrade's own return isn't touched.
  q.cpu.setU8(HUNTER + HIT, 0);
  set(q, COMRADE_UNIT, 130);
  for (let k = 0; k < 5; k++) q.frame();
  assert.equal(hp(q, HUNTER), 0);
  assert.equal(q.cpu.u8(HUNTER + HIT), 0, "the faint asked for once");
  assert.equal(hp(q, COMRADE_UNIT), 130);
  q.cpu.setU8(HUNTER + GROUP, 4);
  // Back at camp, full: the refill isn't a heal, and a hit after counts as before.
  set(q, HUNTER, 100);
  q.cpu.setU16(COMRADE_UNIT + HP, 0); // down meanwhile: it comes back to the share
  q.frame();
  assert.equal(hp(q, HUNTER), 100);
  q.cpu.setU16(HUNTER + HP, 80);
  q.frame();
  assert.equal(hp(q, HUNTER), 80);
  assert.equal(hp(q, COMRADE_UNIT), 0, "still down");
  q.cpu.setU16(COMRADE_UNIT + HP, 130);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 104, "back, at the whole's share");
  assert.equal(hp(q, HUNTER), 80, "its return no heal");
});

test("the hunter's own faint takes the Comrades down with them; no hit is added to the game's", () => {
  const q = linked(party(true));
  q.cpu.setU16(HUNTER + HP, 0);
  q.frame();
  assert.equal(q.cpu.u8(HUNTER + HIT), 0);
  assert.equal(hp(q, COMRADE_UNIT), 0);
  assert.equal(hp(q, SECOND), 0);
});

test("hits in one frame that together take more than is left are a faint as well", () => {
  const q = linked(party());
  set(q, HUNTER, 10, 100, 10);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 13);
  // 6% of the hunter's and 6.2% of the Comrade's: neither at 0, but more than the whole's 10%.
  q.cpu.setU16(HUNTER + HP, 4);
  q.cpu.setU16(COMRADE_UNIT + HP, 5);
  q.frame();
  assert.equal(hp(q, HUNTER), 0);
  assert.equal(q.cpu.u8(HUNTER + HIT), 2);
  assert.equal(hp(q, COMRADE_UNIT), 0);
});

test("a second Comrade shares it too", () => {
  const q = linked(party(true));
  q.cpu.setU16(SECOND + HP, 150); // a quarter of 200
  q.frame();
  assert.equal(hp(q, HUNTER), 75);
  assert.equal(hp(q, COMRADE_UNIT), 98);
  assert.equal(hp(q, SECOND), 150);
});

test("not taken, or once the quest is over, nobody's health is touched", () => {
  const q = linked(party(), false);
  q.cpu.setU16(COMRADE_UNIT + HP, 30);
  q.frame();
  assert.equal(hp(q, HUNTER), 100);
  const done = linked(party());
  done.cpu.setU8(QUEST, 1); // over: the banner and wait
  done.cpu.setU16(COMRADE_UNIT + HP, 0);
  done.frame();
  assert.equal(hp(done, HUNTER), 100);
  assert.equal(done.cpu.u8(HUNTER + HIT), 0);
});

test("the quest over with the faint's hit lost, the hunter isn't left standing at 0", () => {
  const over = (at?: number, value = 0) => {
    const q = linked(party());
    q.cpu.setU16(COMRADE_UNIT + HP, 0);
    q.frame();
    q.cpu.setU8(HUNTER + HIT, 0);
    if (at) q.cpu.setU8(HUNTER + at, value);
    q.cpu.setU8(QUEST, 1);
    q.frame();
    return hp(q, HUNTER);
  };
  assert.equal(over(), 1);
  // The faint on its way, or under way, is the game's.
  assert.equal(over(HIT, 2), 0);
  assert.equal(over(POSTURE, 2), 0);
  assert.equal(over(POSTURE, 3), 0);
  assert.equal(over(GROUP, FAINTED), 0);
});

test("a faint cut short by the first hunt's end isn't an emergency's second hunt's", () => {
  const q = linked(party());
  q.cpu.setU16(COMRADE_UNIT + HP, 0);
  q.frame();
  q.cpu.setU8(HUNTER + HIT, 0); // its hit lost
  q.cpu.setU8(QUEST, 1);
  q.frame();
  set(q, HUNTER, 60, 100);
  set(q, COMRADE_UNIT, 130);
  q.cpu.setU8(QUEST, 0);
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, LARGE]);
  for (let k = 0; k < 5; k++) q.frame();
  assert.equal(hp(q, HUNTER), 60, "no heal either");
  assert.equal(hp(q, COMRADE_UNIT), 78);
  assert.equal(q.cpu.u8(HUNTER + HIT), 0, "no hit asked for");
});

test("a Comrade knocked out between an emergency's two hunts isn't a faint", () => {
  const q = linked(party());
  q.frame();
  q.cpu.setU8(QUEST, 1);
  q.frame();
  q.cpu.setU16(COMRADE_UNIT + HP, 0);
  set(q, HUNTER, 80, 100);
  q.cpu.setU8(QUEST, 0);
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, LARGE]);
  for (let k = 0; k < 5; k++) q.frame();
  assert.equal(hp(q, HUNTER), 80);
  assert.equal(q.cpu.u8(HUNTER + HIT), 0);
  // The link holds from here: a hit is everyone's again.
  set(q, COMRADE_UNIT, 104, 130);
  q.frame();
  q.cpu.setU16(COMRADE_UNIT + HP, 52);
  q.frame();
  assert.equal(hp(q, HUNTER), 40);
});

test("a unit with no most health is left alone", () => {
  const q = linked(party());
  set(q, COMRADE_UNIT, 50, 0, 0);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 50);
  assert.equal(hp(q, HUNTER), 100);
});

test("a hunter left standing at 0 health, the hit lost, is asked to faint again; one thrown or lying isn't", () => {
  const q = linked(party());
  q.cpu.setU16(COMRADE_UNIT + HP, 0);
  q.frame();
  assert.equal(q.cpu.u8(HUNTER + HIT), 2);
  // A monster's hit took its place, and was blocked.
  q.cpu.setU8(HUNTER + HIT, 0);
  q.cpu.setU16(HUNTER + REACTION, 2);
  for (const posture of [2, 3]) {
    q.cpu.setU8(HUNTER + POSTURE, posture);
    for (let k = 0; k < 10; k++) q.frame();
    assert.equal(q.cpu.u8(HUNTER + HIT), 0, "the game faints them as they'd get up");
  }
  q.cpu.setU8(HUNTER + POSTURE, 0);
  q.frame();
  q.frame();
  assert.equal(q.cpu.u8(HUNTER + HIT), 0, "the game may yet answer it");
  q.frame();
  assert.equal(q.cpu.u8(HUNTER + HIT), 2);
  assert.equal(q.cpu.u16(HUNTER + REACTION), 0xe);
  // Lost again, and again asked for.
  q.cpu.setU8(HUNTER + HIT, 0);
  for (let k = 0; k < 3; k++) q.frame();
  assert.equal(q.cpu.u8(HUNTER + HIT), 2);
  // Answered: no more.
  q.cpu.setU8(HUNTER + HIT, 0);
  q.cpu.setU8(HUNTER + GROUP, FAINTED);
  for (let k = 0; k < 10; k++) q.frame();
  assert.equal(q.cpu.u8(HUNTER + HIT), 0);
});

const FLAGS = 0x111c;
const UNDERGROUND = 0x400;
const ACTION = 0x299;
const BRAVE = 0x11ea;

/** The Comrade underground, resting (or, with `on` false, back up). */
const rest = (q: Quest, on = true) => {
  q.cpu.setU8(COMRADE_UNIT + GROUP, 0);
  q.cpu.setU8(COMRADE_UNIT + ACTION, 0);
  q.cpu.setU32(COMRADE_UNIT + FLAGS, on ? UNDERGROUND : 0);
  q.cpu.setU8(COMRADE_UNIT + BRAVE, 80); // rests at 20% or less
};

test("a heal before the faint isn't the cart's: the hunter still faints, and only then is the whole full", () => {
  for (const posture of [0, 2, 3]) {
    const q = linked(party());
    q.cpu.setU16(COMRADE_UNIT + HP, 0);
    q.frame();
    q.cpu.setU8(HUNTER + HIT, 0); // lost
    q.cpu.setU8(HUNTER + POSTURE, posture);
    set(q, HUNTER, 30, 100, 30); // a Potion
    q.frame();
    assert.equal(hp(q, HUNTER), 0);
    assert.equal(red(q, HUNTER), 0);
    q.cpu.setU8(HUNTER + POSTURE, 0);
    for (let k = 0; k < 3; k++) q.frame();
    assert.equal(q.cpu.u8(HUNTER + HIT), 2, "asked for again");
    // Fainted, and healed while down: not back yet.
    q.cpu.setU8(HUNTER + HIT, 0);
    q.cpu.setU8(HUNTER + GROUP, FAINTED);
    set(q, COMRADE_UNIT, 50, 130);
    set(q, HUNTER, 30, 100, 30);
    q.frame();
    assert.equal(hp(q, HUNTER), 30, "the game's own, left alone");
    assert.equal(hp(q, COMRADE_UNIT), 50);
    q.cpu.setU8(HUNTER + GROUP, 4);
    q.cpu.setU16(HUNTER + HP, 100);
    q.frame();
    assert.equal(hp(q, HUNTER), 100);
    assert.equal(hp(q, COMRADE_UNIT), 130);
  }
});

test("a resting Comrade's healing is its own, and it takes the whole's share once it's back", () => {
  const q = linked(party());
  set(q, HUNTER, 50, 100, 50);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 65);
  rest(q);
  q.frame();
  q.cpu.setU16(COMRADE_UNIT + HP, 100);
  q.frame();
  assert.equal(hp(q, HUNTER), 50, "no heal of the hunter's");
  q.cpu.setU16(HUNTER + HP, 40);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 100, "nor the hunter's hit the Comrade's");
  q.cpu.setU16(COMRADE_UNIT + HP, 130);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 130, "free to come back");
  rest(q, false);
  q.frame();
  assert.equal(hp(q, HUNTER), 40);
  assert.equal(hp(q, COMRADE_UNIT), 52);
});

test("a Comrade digging as its move, not resting, stays in the link", () => {
  const q = linked(party());
  rest(q);
  q.cpu.setU8(COMRADE_UNIT + ACTION, 0x19);
  q.cpu.setU16(HUNTER + HP, 50);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 65);
  rest(q);
  q.cpu.setU8(COMRADE_UNIT + GROUP, 2);
  q.cpu.setU16(HUNTER + HP, 40);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 52);
});

test("a Comrade rests on while the shared health would only send it off again", () => {
  const q = linked(party());
  q.cpu.setU16(HUNTER + HP, 20);
  q.frame();
  rest(q);
  q.cpu.setU16(COMRADE_UNIT + HP, 126);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 126);
  q.cpu.setU16(COMRADE_UNIT + HP, 129);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 126, "held short of full");
  // A Potion: enough to fight on.
  q.cpu.setU16(HUNTER + HP, 40);
  q.cpu.setU16(COMRADE_UNIT + HP, 130);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 130);
});

test("what a Comrade loses in the frame it goes under still counts, once", () => {
  const q = linked(party());
  q.cpu.setU16(COMRADE_UNIT + HP, 117); // a tenth
  rest(q);
  q.frame();
  assert.equal(hp(q, HUNTER), 90);
  q.frame();
  assert.equal(hp(q, HUNTER), 90);
  // Its last health: the hunter's faint, and the Comrade's own fall goes on.
  const fell = linked(party());
  fell.cpu.setU16(COMRADE_UNIT + HP, 0);
  rest(fell);
  fell.frame();
  assert.equal(hp(fell, HUNTER), 0);
  assert.equal(fell.cpu.u8(HUNTER + HIT), 2);
});

test("a Comrade of the usual style rests on at half the health", () => {
  const q = linked(party());
  q.cpu.setU16(HUNTER + HP, 50);
  q.frame();
  rest(q);
  q.cpu.setU8(COMRADE_UNIT + BRAVE, 50);
  q.cpu.setU16(COMRADE_UNIT + HP, 130);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 126);
  q.cpu.setU16(HUNTER + HP, 52);
  q.cpu.setU16(COMRADE_UNIT + HP, 130);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 130);
});

test("the hunter's faint leaves a resting Comrade to its rest", () => {
  const q = linked(party());
  rest(q);
  q.cpu.setU16(COMRADE_UNIT + HP, 60);
  q.cpu.setU16(HUNTER + HP, 0);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 60);
});
