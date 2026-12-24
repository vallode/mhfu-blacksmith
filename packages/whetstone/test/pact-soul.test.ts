// Soullink offline (blob/pact-soul.c): the hunter and their Felyne Comrades share one health.
// Online, with the vote's server, is in pact-vote.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMRADE_UNIT,
  HUNTER,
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
  // While the hunter is down, nothing is set: the Comrade's own return isn't touched.
  q.cpu.setU8(HUNTER + HIT, 0);
  set(q, COMRADE_UNIT, 130);
  for (let k = 0; k < 5; k++) q.frame();
  assert.equal(hp(q, HUNTER), 0);
  assert.equal(q.cpu.u8(HUNTER + HIT), 0, "the faint asked for once");
  assert.equal(hp(q, COMRADE_UNIT), 130);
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

test("a unit with no most health is left alone", () => {
  const q = linked(party());
  set(q, COMRADE_UNIT, 50, 0, 0);
  q.frame();
  assert.equal(hp(q, COMRADE_UNIT), 50);
  assert.equal(hp(q, HUNTER), 100);
});
