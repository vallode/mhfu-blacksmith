/**
 * The Hunter's Pact's skill jackpots (blob/pact-hunted.c, pact-keep.c): Clean cuts, lost to a
 * hit that bounces, and Brawl, whose health drains while the hunter keeps out of a large
 * monster's reach.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HUNTER,
  QUEST,
  SKILL_LIST,
  makeLarge,
  next,
  quest,
  take,
  type Quest,
} from "./pact-harness.js";
import {
  HP,
  OTHER_HUNTER,
  PERK,
  RED,
  SMALL,
  TOP,
  float,
  hitHooked,
  hookHit,
  hookHitElsewhere,
  penalty,
  questOfferingIn,
} from "./pact-helpers.js";

const CLEAN = penalty(/^Clean cuts: a bounce loses it$/);
const BRAWL = penalty(/^Brawl: stay close or bleed$/);
const hooked = () => quest(...hitHooked());

const WEAPON_KIND = HUNTER + 0x4e9; // 5: a Blademaster
const QUALITY = HUNTER + 0x397; // the hit's: 1 a bounce
const REWARD = QUEST + 0x14;
const QUEST_STATE = QUEST; // the quest's state byte: 0 under way

/** A hit by `hunter` on `m`, its quality (1 a bounce) in the hunter's byte as the hit function leaves it. */
function hit(q: Quest, m: number, quality: number, hunter = HUNTER) {
  q.cpu.setU8(QUALITY, quality);
  hookHit(q, m, 30, hunter);
}

/** A Blademaster's quest with the hit hook, offering Clean cuts, its monster in slot 0; sealed. */
function clean(perks = 0) {
  const q = hooked();
  if (perks) q.perks(perks);
  q.cpu.setU8(WEAPON_KIND, 5);
  questOfferingIn(q, CLEAN);
  const m = q.monster(0, 3000, 1);
  const list = take(q, CLEAN);
  assert.equal(list.findIndex(CLEAN), 2, "the last pact");
  return { q, m, list };
}

test("clean cuts: a Blademaster's jackpot, only where the hit hook went in", () => {
  // About one window in 60: 250 of them miss it once in 60 runs. A gunner's (pact.test.ts) never has it.
  const offered = (q: Quest) => {
    for (let n = 1; n < 250; n++) if (next(q, n).some(CLEAN)) return true;
    return false;
  };
  const blade = (q: Quest) => (q.cpu.setU8(WEAPON_KIND, 5), q);
  assert.equal(offered(blade(quest())), false, "no hit hook");
  assert.equal(offered(blade(hooked())), true);
});

test("clean cuts isn't offered to a hunter with Mind's Eye, which keeps hits from bouncing", () => {
  const q = hooked();
  q.cpu.setU8(WEAPON_KIND, 5);
  q.cpu.setU8(HUNTER + SKILL_LIST + 2, 0x1f);
  for (let n = 1; n < 250; n++) assert.ok(!next(q, n).some(CLEAN));
});

test("clean cuts pays as Bleeding does, and a bounce on a large monster loses it", () => {
  const { q, m, list } = clean();
  assert.equal(list[2]!.reward, "Dragonite Ore x8 +5500z");
  assert.equal(q.cpu.u32(REWARD), 900 + 5500);
  for (const quality of [0, 2, 3]) hit(q, m, quality);
  q.frame();
  assert.equal(q.cpu.u32(REWARD), 900 + 5500, "a weak, fair or strong hit keeps it");
  assert.notEqual((q.cpu.call(q.symbol("rf_pact_record"), []) >>> 28) & 4, 0, "held so far");
  hit(q, m, 1);
  q.frame();
  assert.equal(q.cpu.u32(REWARD), 900, "the bounce lost it");
  assert.equal(
    (q.cpu.call(q.symbol("rf_pact_said"), []) >>> 24) & 3,
    2,
    "and the server's log hears so",
  );
  const jackpot = 1 << list.findIndex((c) => c.reward === "Dragonite Ore x8 +5500z");
  const kept = q.cpu.call(q.symbol("rf_pact_record"), []) >>> 0;
  assert.equal((kept >>> 24) & 7 & jackpot, jackpot, "the hunt's record: taken");
  assert.equal((kept >>> 28) & jackpot, 0, "but not held");
});

test("clean cuts online: a bounce on a monster another console runs loses it too, the hunter's own only", () => {
  const { q, m } = clean();
  const elsewhere = (quality: number, hunter = HUNTER) => {
    q.cpu.setU8(QUALITY, quality);
    hookHitElsewhere(q, m, 30, hunter);
    q.frame();
    return q.cpu.u32(REWARD);
  };
  assert.equal(elsewhere(2), 900 + 5500);
  assert.equal(elsewhere(1, OTHER_HUNTER), 900 + 5500, "another hunter's hit");
  assert.equal(elsewhere(1), 900, "the bounce lost it");
});

test("a bounce in the frame of a faint takes the jackpot alone, not the faint back", () => {
  const { q, m } = clean();
  q.frame();
  q.cpu.setU32(REWARD, q.cpu.u32(REWARD) - q.cpu.u32(QUEST + 0x18));
  hit(q, m, 1);
  q.frame();
  assert.equal(q.cpu.u32(REWARD), 600);
});

test("the server's log doesn't hear of Second Wind once a bounce has lost the jackpot", () => {
  const { q, m } = clean(PERK.wind);
  hit(q, m, 1);
  q.frame();
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  const said = q.cpu.call(q.symbol("rf_pact_said"), []) >>> 0;
  assert.deepEqual([(said >>> 24) & 3, said >>> 31], [2, 0]);
});

test("clean cuts: only the hunter's own bounce on a living large monster while the quest is under way", () => {
  const kept = (why: string, change: (q: Quest, m: number) => void, hunter = HUNTER) => {
    const { q, m } = clean();
    change(q, m);
    hit(q, m, 1, hunter); // a loss shows at once (lose_jackpot)
    assert.equal(q.cpu.u32(REWARD), 900 + 5500, why);
  };
  kept("another hunter's bounce", () => {}, OTHER_HUNTER);
  kept("a small monster's shell", (q, m) => q.cpu.setU8(m + 0x1e8, SMALL));
  kept("a carcass", (q, m) => q.cpu.setU16(m + 0x2e4, 0));
  kept("the quest is over", (q) => q.cpu.setU8(QUEST_STATE, 1));
});

const run = (q: Quest, n: number) => {
  for (let k = 0; k < n; k++) q.frame();
};

/** Joints for monster `m` at these (x, z) places, its body as Brawl measures it. */
const JOINTS = 0x09a20000;
function joints(q: Quest, m: number, places: [number, number][]) {
  q.cpu.setU32(m + 0x190, JOINTS);
  q.cpu.setU32(m + 0x1a4, places.length);
  places.forEach(([x, z], k) => {
    const at = JOINTS + k * 0x250 + 0xd0;
    q.cpu.setU32(at + 12 * 4, float(x));
    q.cpu.setU32(at + 14 * 4, float(z));
  });
}

/** Its joints far off: out of every hunter's reach. */
const away = (q: Quest, m: number) =>
  joints(q, m, [
    [3000, 0],
    [3400, 200],
  ]);

/**
 * Brawl sealed (a gunner's, the test hunter's weapon), its large monster in slot 0 in the
 * hunter's area and in reach, the hunter at `hp` of 150.
 */
function brawl(hp = 100, blade = false) {
  const q = quest();
  if (blade) q.cpu.setU8(WEAPON_KIND, 5);
  questOfferingIn(q, BRAWL);
  const m = q.monster(0, 3000, 1);
  joints(q, m, [[100, 0]]);
  q.cpu.setU8(m + 0x503, 1); // it has spotted the hunter
  const list = take(q, BRAWL);
  assert.equal(list.findIndex(BRAWL), 2, "the last pact");
  run(q, 3);
  q.cpu.setU16(TOP, 150);
  q.cpu.setU16(HP, hp);
  q.cpu.setU16(RED, hp);
  return { q, m, list };
}
const hp = (q: Quest) => q.cpu.u16(HP);

test("brawl: any hunter's jackpot on a hunt, paying as Bleeding does", () => {
  const { list } = brawl();
  assert.equal(list[2]!.reward, "Dragonite Ore x8 +5500z");
  assert.ok(!list.slice(0, 2).some(penalty(/^Unseen/)), "never with Unseen");
});

test("brawl: out of reach, two seconds' grace, then a point of health every 10 frames, the red with it, down to 1", () => {
  const { q, m } = brawl(100);
  away(q, m);
  run(q, 58);
  assert.equal(hp(q), 100, "the grace");
  run(q, 32);
  assert.ok(hp(q) >= 97 && hp(q) <= 99, `${hp(q)}`);
  const was = hp(q);
  run(q, 100);
  assert.equal(hp(q), was - 10);
  assert.equal(q.cpu.u16(RED), hp(q), "no red health to win back");
  q.cpu.setU16(HP, 3);
  run(q, 100);
  assert.equal(hp(q), 1, "never a faint of its own");
});

test("brawl: a joint within reach holds the drain off, a gunner's reach twice a Blademaster's", () => {
  {
    const { q, m } = brawl(100);
    joints(q, m, [[1100, 0]]); // a gunner's 1200
    run(q, 100);
    assert.equal(hp(q), 100);
    joints(q, m, [[1300, 0]]);
    run(q, 100);
    assert.ok(hp(q) < 100, "just out of it");
  }
  {
    const { q, m } = brawl(100, true);
    joints(q, m, [
      [5000, 0],
      [0, -550], // a Blademaster's 600, by its tail
    ]);
    run(q, 100);
    assert.equal(hp(q), 100);
    joints(q, m, [[0, 700]]);
    run(q, 100);
    assert.ok(hp(q) < 100, "just out of it");
  }
});

test("brawl: no drain without a large monster on the ground in the hunter's area that has spotted them", () => {
  const still = (change: (q: Quest, m: number) => void, why: string) => {
    const { q, m } = brawl(100);
    away(q, m);
    change(q, m);
    run(q, 100);
    assert.equal(hp(q), 100, why);
  };
  still((q, m) => q.cpu.setU16(m + 0x29a, 5), "in another area");
  still((q, m) => q.cpu.setU8(m + 0x503, 0), "not spotted");
  still((q, m) => q.cpu.setU8(m + 0x503, 2), "spotted another hunter only");
  still((q, m) => q.cpu.setU8(m + 0x280, 2), "in the air");
  still((q, m) => q.cpu.setU8(m + 0x280, 4), "under the ground");
  still((q, m) => q.cpu.setU16(m + 0x2e4, 0), "dead");
  still((q, m) => q.cpu.setU8(m + 0x1e8, SMALL), "a small monster");
  still((q, m) => q.cpu.setU32(m + 0x1a4, 0), "its joints unread: held off");
  still(
    (q, m) => (makeLarge(q.cpu, 7), q.cpu.setU8(m + 0x1e8, 7)),
    "a siege monster, fought from where the map puts you",
  );
  still((q) => q.cpu.setU8(QUEST_STATE, 1), "the quest is over");
});

test("brawl: back in reach, the grace starts over", () => {
  const { q, m } = brawl(100);
  away(q, m);
  run(q, 120);
  const was = hp(q);
  assert.ok(was < 100);
  joints(q, m, [[100, 0]]);
  run(q, 5);
  away(q, m);
  run(q, 55);
  assert.equal(hp(q), was, "the grace again");
});

test("brawl: the grace starts when the monster is there to fight, not at the seal", () => {
  const back = (
    leave: (q: Quest, m: number) => void,
    arrive: (q: Quest, m: number, area: number) => void,
    why: string,
  ) => {
    const { q, m } = brawl(100);
    const area = q.cpu.u16(m + 0x29a);
    away(q, m);
    leave(q, m);
    run(q, 200);
    arrive(q, m, area);
    run(q, 55);
    assert.equal(hp(q), 100, why);
    run(q, 40);
    assert.ok(hp(q) < 100, `${why}: then the drain`);
  };
  back(
    (q, m) => q.cpu.setU16(m + 0x29a, 5),
    (q, m, area) => q.cpu.setU16(m + 0x29a, area),
    "arriving in its area",
  );
  back(
    (q, m) => q.cpu.setU8(m + 0x280, 2),
    (q, m) => q.cpu.setU8(m + 0x280, 0),
    "its landing",
  );
  back(
    (q, m) => q.cpu.setU8(m + 0x503, 0),
    (q, m) => q.cpu.setU8(m + 0x503, 1),
    "spotting the hunter",
  );
});
