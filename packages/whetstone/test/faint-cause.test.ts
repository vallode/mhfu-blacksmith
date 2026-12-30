// What a faint was (rf_faint_cause, blob/pact-keep.c): taken as add_health takes the hunter's
// health to 0, for the hunt's record. The drain's four calls are told apart by their caller.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import { BLOB, HOOKS } from "./game.js";
import {
  COMRADE_UNIT,
  DRAIN,
  DRAIN_FROM,
  DRAIN_RETURN,
  EXTERNS,
  HUNTER,
  LARGE,
  UNIT_MANAGER,
  closeWindow,
  next,
  quest,
  take,
  type Quest,
} from "./pact-harness.js";
import { penalty, questOffering } from "./pact-helpers.js";

// RF_FAINT_*, blob/rf.h.
const POISON = 200;
const HEAT = 201;
const LAVA = 202;
const CARRIED = 203;
const BOMB = 204;
const SOULLINK = 205;
const OTHER = 206;

const HP = 0x2e4;
const MOST = 0x41e;
const HIT = 0x285;
const HIT_ATTACK = 0x2f0;
const HIT_BY = 0x2f4;
const TYPE = 0x1e8;
const KIND = 0x1e9;

const MONSTER = 0x09b30000;
const ATTACK = 0x09b31000;
const OTHER_HUNTER = 0x09b32000;

/** A quest under way, with the hunter at `health` and a large monster to hit them. */
function hunting(q: Quest = quest(), health = 40) {
  q.frame();
  q.cpu.setU16(HUNTER + HP, health);
  q.cpu.setU8(HUNTER + KIND, 0);
  q.cpu.setU8(MONSTER + KIND, 1);
  q.cpu.setU8(MONSTER + TYPE, LARGE);
  q.cpu.setU8(OTHER_HUNTER + KIND, 0);
  q.cpu.setU8(ATTACK + 0x0d, 6);
  return q;
}

/** A hit waiting on the hunter: its attacker, and whoever set the attack. */
function hit(q: Quest, by: number, owner = by, attack = ATTACK) {
  q.cpu.setU8(HUNTER + HIT, 2);
  q.cpu.setU32(HUNTER + HIT_BY, by);
  q.cpu.setU32(HUNTER + HIT_ATTACK, attack);
  q.cpu.setU32(ATTACK + 0x10, owner);
}

/** The cause after a loss of `change` (a fatal one by default). */
function lose(q: Quest, change = -40) {
  q.healHook(change);
  return q.faintCause();
}

const monsters = (row: number) => LARGE | ((row + 1) << 8);

test("a monster's attack: its emID and the attack's row, copied at once", () => {
  const q = hunting();
  assert.equal(q.faintCause(), 0);
  hit(q, MONSTER);
  assert.equal(lose(q, -39), 0, "not fatal");
  assert.equal(lose(q), monsters(6));
  // The unit and its attack can go.
  q.cpu.setU8(MONSTER + TYPE, 0);
  q.cpu.setU8(ATTACK + 0x0d, 0);
  assert.equal(q.faintCause(), monsters(6));
});

test("more than the health left, its bomb, and an attack that isn't its own", () => {
  const q = hunting();
  hit(q, MONSTER);
  assert.equal(lose(q, -200), monsters(6));
  hit(q, 0, MONSTER);
  assert.equal(lose(q), monsters(6), "a bomb a monster set");
  hit(q, MONSTER, OTHER_HUNTER);
  assert.equal(lose(q), LARGE, "no row: the attack is another's");
  hit(q, MONSTER, MONSTER, 0);
  assert.equal(lose(q), LARGE, "no attack to read");
  hit(q, MONSTER);
  q.cpu.setU8(ATTACK + 0x0d, 0xff);
  assert.equal(lose(q), monsters(0xff));
});

test("a hunter's or a Comrade's bomb; and everything else is other", () => {
  const q = hunting();
  hit(q, 0, OTHER_HUNTER);
  assert.equal(lose(q), BOMB);
  hit(q, 0, HUNTER);
  assert.equal(lose(q), BOMB, "their own");
  hit(q, 0, 0);
  assert.equal(lose(q), OTHER, "nobody's");
  hit(q, 0, MONSTER, 0);
  assert.equal(lose(q), OTHER, "no attack to read");
  q.cpu.setU8(HUNTER + HIT, 0);
  assert.equal(lose(q), OTHER, "no hit waiting");
  hit(q, MONSTER);
  for (const em of [0, 90, 200, 0x1d]) {
    q.cpu.setU8(MONSTER + TYPE, em);
    assert.equal(lose(q), OTHER, `no monster: ${em}`);
  }
});

test("the drain's four calls, told apart by where each returns to", () => {
  const q = hunting();
  hit(q, MONSTER); // a hit waiting doesn't make the drain's loss its
  for (const [from, cause] of [
    [DRAIN_FROM.poison, POISON],
    [DRAIN_FROM.carried, CARRIED],
    [DRAIN_FROM.heat, HEAT],
    [DRAIN_FROM.lava, LAVA],
    [0x09a70000, OTHER],
  ] as const) {
    q.healHook(-40, HUNTER, DRAIN_RETURN, from);
    assert.equal(q.faintCause(), cause);
  }
  // Only the drain's own call reads past the registers.
  q.healHook(-40, HUNTER, 0x09a70000, DRAIN_FROM.poison);
  assert.equal(q.faintCause(), monsters(6));
});

test("without the drain's calls told apart, or the drain at all, its faint is other", () => {
  for (const externs of [
    { ...EXTERNS, rf_pact_poison: 0, rf_pact_lava: 0 },
    { ...EXTERNS, rf_pact_drain: 0 },
  ]) {
    const q = hunting(
      quest(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        externs as typeof EXTERNS,
      ),
    );
    q.healHook(-40, HUNTER, DRAIN_RETURN, DRAIN_FROM.poison);
    assert.equal(q.faintCause(), OTHER);
    q.healHook(-40, HUNTER, DRAIN_RETURN, DRAIN_FROM.heat);
    assert.equal(q.faintCause(), externs.rf_pact_drain ? HEAT : OTHER);
  }
});

test("only the hunter's own loss, while they have health; a lesser one forgets it", () => {
  const q = hunting();
  hit(q, MONSTER);
  for (const unit of [COMRADE_UNIT, OTHER_HUNTER]) {
    q.cpu.setU16(unit + HP, 10);
    q.healHook(-40, unit);
    assert.equal(q.faintCause(), 0);
  }
  lose(q);
  q.healHook(-40, COMRADE_UNIT);
  q.healHook(30);
  assert.equal(q.faintCause(), monsters(6), "nor a heal");
  // Down already: what took them there stands.
  q.cpu.setU16(HUNTER + HP, 0);
  q.healHook(-1, HUNTER, DRAIN_RETURN, DRAIN_FROM.poison);
  assert.equal(q.faintCause(), monsters(6));
  // Back up, and hurt without fainting: the old cause is gone.
  q.cpu.setU16(HUNTER + HP, 100);
  assert.equal(lose(q, -5), 0);
});

test("a new quest starts with no cause", () => {
  const q = hunting();
  hit(q, MONSTER);
  assert.equal(lose(q), monsters(6));
  q.frame();
  assert.equal(q.faintCause(), monsters(6), "it lasts the quest");
  next(q, 1);
  assert.equal(q.faintCause(), 0);
});

const glass = penalty(/^Glass: 1 health, a faint fails$/);

test("under Glass, only what still takes the hunter's health is a cause", () => {
  const { q } = questOffering(glass);
  take(q, glass);
  hunting(q, 1);
  hit(q, 0, OTHER_HUNTER);
  assert.equal(lose(q), 0, "a bomb takes nothing");
  hit(q, MONSTER);
  assert.equal(lose(q), monsters(6));
  q.healHook(-1, HUNTER, DRAIN_RETURN, DRAIN_FROM.poison);
  assert.equal(q.faintCause(), POISON);
  q.healHook(-1, HUNTER, DRAIN_RETURN, DRAIN_FROM.lava);
  assert.equal(q.faintCause(), LAVA);
});

test("Soullink's faint is Soullink's, unless the hunter's own loss was the end of them", () => {
  const soullink = penalty(/^Soullink: Comrade/);
  const linked = () => {
    const q = quest();
    q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
    q.cpu.setU32(UNIT_MANAGER + 0x10, COMRADE_UNIT);
    q.cpu.setU8(COMRADE_UNIT + TYPE, 12);
    for (const [unit, most] of [
      [HUNTER, 100],
      [COMRADE_UNIT, 130],
    ] as const) {
      q.cpu.setU16(unit + HP, most);
      q.cpu.setU16(unit + MOST, most);
    }
    let n = 1;
    while (!next(q, n).some(soullink)) assert.ok(++n < 400, "offered");
    take(q, soullink);
    closeWindow(q);
    q.frame();
    return q;
  };
  const theirs = linked();
  theirs.cpu.setU16(COMRADE_UNIT + HP, 0);
  theirs.frame();
  assert.equal(theirs.cpu.u16(HUNTER + HP), 0);
  assert.equal(theirs.faintCause(), SOULLINK);

  const own = linked();
  own.cpu.setU8(MONSTER + KIND, 1);
  own.cpu.setU8(MONSTER + TYPE, LARGE);
  own.cpu.setU8(ATTACK + 0x0d, 2);
  hit(own, MONSTER);
  own.healHook(-200);
  own.cpu.setU16(HUNTER + HP, 0);
  own.frame();
  assert.equal(own.faintCause(), monsters(2));
});

test("the hook's stub leaves the drain's caller where the blob reads it", () => {
  const q = hunting();
  const { cpu } = q;
  const stubAt = HOOKS + 0x8000;
  const { code, entryHooks } = assembleHooks(
    stubAt,
    BLOB,
    [],
    undefined,
    undefined,
    [],
    [],
    undefined,
    // add_health is a bare `jr $ra` here, which the stub runs after the blob's hook.
    [{ hook: HOOK.heal, site: 0x09a80000, words: 2, resume: [0x03e00008, 0], regs: true }],
  );
  cpu.load(stubAt, code);
  // The drain's frame, as findDrain checks it, and its call where Glass knows it.
  const end = (DRAIN_RETURN - DRAIN) / 4;
  const drain = new Array<number>(end + 3).fill(0);
  drain.splice(0, 2, 0x27bdfff0, 0xafbf000c);
  drain.splice(end - 2, 5, jalTo(entryHooks[0]!), 0, 0x8fbf000c, 0x03e00008, 0x27bd0010);
  cpu.load(DRAIN, drain);
  for (const [from, cause] of [
    [DRAIN_FROM.poison, POISON],
    [DRAIN_FROM.lava, LAVA],
  ] as const) {
    // A caller of the drain that returns to `from`: addiu sp; sw ra; jal drain; (from) lw ra; jr ra.
    cpu.load(from - 16, [
      0x27bdfff8,
      0xafbf0000,
      jalTo(DRAIN),
      0,
      0x8fbf0000,
      0x03e00008,
      0x27bd0008,
    ]);
    cpu.call(from - 16, [HUNTER, -40 >>> 0]);
    assert.equal(q.faintCause(), cause);
  }
});
