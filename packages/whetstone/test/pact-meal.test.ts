/** The Hunter's Pact's Empty stomach (blob/pact-keep.c, lose_meal): the Felyne Kitchen's meal is lost. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EXTERNS,
  HUNTER,
  SAVE,
  SKILL_LIST,
  next,
  quest,
  setSkillsFound,
  take,
} from "./pact-harness.js";
import { HP, PERK, RED, TOP, penalty, perked, questOfferingIn } from "./pact-helpers.js";

const EMPTY = penalty(/^Empty stomach: no kitchen buffs$/);
const EATEN = SAVE + 0x69936;
const STAMINA = SAVE + 0x69938;
const ATTACK = SAVE + 0x6993a;
const SKILLS = SAVE + 0x69942;
const PARTY_SKILLS = SAVE + 0xa9;
/** The most health without a horn's song, which the game puts back as one ends. */
const OWN_TOP = HUNTER + 0x1142;
const MOST_STAMINA = HUNTER + 0x62e;
const NOW_STAMINA = HUNTER + 0x55a;
const DEMONDRUG = HUNTER + 0x38a;
const ARMORSKIN = HUNTER + 0x38b;
/** The save from the eaten flag to the skills' end. */
const MEAL_BYTES = 0x69947 - 0x69936;

interface Meal {
  health?: number;
  stamina?: number;
  attack?: number;
  defense?: number;
  fire?: number;
  skills?: number[];
}

type Q = ReturnType<typeof quest>;
/** The meal in the save, as the kitchen leaves it, and on the hunter, as the quest's start sets it (EU 0x09A654F0). */
function eat(q: Q, meal: Meal, armor = 0) {
  const { health = 0, stamina = 0, attack = 0, defense = 0, fire = 0, skills = [] } = meal;
  q.cpu.setU8(EATEN, 1);
  q.cpu.setU16(STAMINA, stamina & 0xffff);
  [attack, defense, health, fire].forEach((v, k) => q.cpu.setU8(ATTACK + k, v & 0xff));
  for (let k = 0; k < 5; k++) {
    q.cpu.setU8(SKILLS + k, skills[k] ?? 0);
    q.cpu.setU8(PARTY_SKILLS + k, skills[k] ?? 0);
  }
  const most = Math.min(150, 100 + health + armor);
  for (const at of [HP, RED, TOP, OWN_TOP]) q.cpu.setU16(at, most);
  for (const at of [MOST_STAMINA, NOW_STAMINA]) q.cpu.setU16(at, 300 + stamina);
  q.cpu.setU8(DEMONDRUG, attack & 0xff);
  q.cpu.setU8(ARMORSKIN, defense & 0xff);
}

/** A quest after `meal`, with Empty stomach on a card. */
function fed(meal: Meal, armor = 0, q = quest()) {
  eat(q, meal, armor);
  questOfferingIn(q, EMPTY);
  return q;
}
const lose = (q: Q) => {
  take(q, EMPTY);
  for (let k = 0; k < 3; k++) q.frame();
};
const never = (q: Q, windows = 100) => {
  for (let n = 1; n <= windows; n++) assert.ok(!next(q, n).some(EMPTY), `quest ${n}`);
};

const FULL: Meal = {
  health: 30,
  stamina: 75,
  attack: 3,
  defense: 5,
  fire: 5,
  skills: [21, 0, 10, 0, 48],
};

test("Empty stomach: everything the meal gave is gone, from the save and the hunter", () => {
  const q = fed(FULL);
  q.cpu.setU8(SAVE + 0x69937, 0x5a); // not the meal's: the game's own clear leaves it
  q.cpu.setU8(SAVE + 0x69947, 0x5a);
  assert.equal(q.cpu.u16(TOP), 130, "kept until it's sealed");
  assert.equal(q.cpu.u8(EATEN), 1);
  lose(q);
  for (const at of [HP, RED, TOP, OWN_TOP]) assert.equal(q.cpu.u16(at), 100);
  for (const at of [MOST_STAMINA, NOW_STAMINA]) assert.equal(q.cpu.u16(at), 300);
  assert.deepEqual([q.cpu.u8(DEMONDRUG), q.cpu.u8(ARMORSKIN)], [0, 0]);
  const left = [...q.cpu.bytes(EATEN, MEAL_BYTES)];
  assert.deepEqual(left.splice(1, 1), [0x5a]);
  assert.ok(left.every((v) => v === 0));
  assert.equal(q.cpu.u8(SAVE + 0x69947), 0x5a);
  assert.deepEqual([...q.cpu.bytes(PARTY_SKILLS, 5)], [0, 0, 0, 0, 0]);
});

test("Empty stomach takes the meal once: what the hunter drinks later stays", () => {
  const q = fed(FULL);
  lose(q);
  q.cpu.setU16(TOP, 150); // a Max Potion
  q.cpu.setU16(HP, 150);
  q.cpu.setU16(MOST_STAMINA, 450);
  q.cpu.setU8(DEMONDRUG, 3);
  q.frame();
  assert.deepEqual([q.cpu.u16(TOP), q.cpu.u16(HP), q.cpu.u16(MOST_STAMINA)], [150, 150, 450]);
  assert.equal(q.cpu.u8(DEMONDRUG), 3);
});

test("Empty stomach leaves an attack or defense that isn't the meal's", () => {
  const q = fed(FULL);
  q.cpu.setU8(DEMONDRUG, 5);
  q.cpu.setU8(ARMORSKIN, 20);
  lose(q);
  assert.deepEqual([q.cpu.u8(DEMONDRUG), q.cpu.u8(ARMORSKIN)], [5, 20]);
});

test("Empty stomach leaves health below the new most where it was", () => {
  const q = fed({ health: 50 });
  q.cpu.setU16(HP, 40);
  q.cpu.setU16(RED, 60);
  lose(q);
  assert.deepEqual([q.cpu.u16(HP), q.cpu.u16(RED), q.cpu.u16(TOP)], [40, 60, 100]);
});

test("Empty stomach leaves the armor's health, past the 150 the two are capped at", () => {
  // Health +20, +30, +50, -10, -20 and -30: activations 0x11 to 0x16.
  [20, 30, 50, -10, -20, -30].forEach((armor, k) => {
    const q = quest();
    q.cpu.setU8(HUNTER + SKILL_LIST + 2, 0x11 + k);
    fed({ health: 40, stamina: 75 }, armor, q);
    lose(q);
    assert.equal(q.cpu.u16(TOP), 100 + armor);
  });
});

test("Empty stomach still works where the hunter's skills aren't found", (t) => {
  setSkillsFound(false);
  t.after(() => setSkillsFound(true));
  const q = fed({ health: 40 });
  lose(q);
  assert.equal(q.cpu.u16(TOP), 100);
});

test("Empty stomach leaves a meal's drawbacks", () => {
  const q = fed({ health: -10, stamina: -75, attack: 5, defense: -5, fire: -5 });
  lose(q);
  assert.deepEqual([q.cpu.u16(TOP), q.cpu.u16(MOST_STAMINA)], [90, 225]);
  assert.deepEqual([q.cpu.u8(DEMONDRUG), q.cpu.u8(ARMORSKIN)], [0, 0xfb]);
  // In the save: attack gone; defense, health and fire resistance as they were.
  assert.deepEqual([...q.cpu.bytes(ATTACK, 4)], [0, 0xfb, 0xf6, 0xfb]);
  assert.equal(q.cpu.u16(STAMINA), 0xffb5);
});

test("Empty stomach: a quest abandoned gives no meal back, as in the game", () => {
  const q = fed(FULL);
  lose(q);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  assert.equal(q.cpu.u8(EATEN), 0);
  assert.deepEqual([...q.cpu.bytes(SKILLS, 5)], [0, 0, 0, 0, 0]);
});

test("Empty stomach is offered for each stat that counts", () => {
  for (const meal of [{ health: 10 }, { stamina: 75 }, { attack: 3 }, { defense: 5 }]) fed(meal);
});

test("no Empty stomach without a meal, or with nothing to lose by it", () => {
  never(quest());
  const uneaten = quest();
  eat(uneaten, FULL);
  uneaten.cpu.setU8(EATEN, 0);
  never(uneaten);
  for (const meal of [
    {},
    { fire: 5 },
    { skills: [18, 21] },
    { health: -10, stamina: -75, attack: -3, defense: -5 },
  ]) {
    const q = quest();
    eat(q, meal);
    never(q);
  }
  // Armor's Health +50 is at the most already: a health meal adds none.
  const armored = quest();
  armored.cpu.setU8(HUNTER + SKILL_LIST + 2, 0x13);
  eat(armored, { health: 20 }, 50);
  never(armored);
});

test("Empty stomach never comes beside Frail, Glass or Bleeding", () => {
  const q = perked(PERK.fate); // a jackpot every window
  eat(q, FULL);
  let seen = 0;
  for (let n = 1; n < 600; n++) {
    const list = next(q, n);
    if (!list.some(EMPTY)) continue;
    seen++;
    assert.ok(!list.some(penalty(/^(Frail|Glass|Bleeding)/)), `quest ${n}`);
  }
  assert.ok(seen > 0);
});

test("without Empty stomach, the meal stays", () => {
  const q = quest();
  eat(q, FULL);
  const { q: other } = questOfferingIn(q, penalty(/^Instinct/));
  take(other, penalty(/^Instinct/));
  for (let k = 0; k < 3; k++) q.frame();
  assert.deepEqual([q.cpu.u16(TOP), q.cpu.u16(MOST_STAMINA), q.cpu.u8(EATEN)], [130, 375, 1]);
});
