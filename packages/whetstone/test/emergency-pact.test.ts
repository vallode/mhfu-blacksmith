import assert from "node:assert/strict";
import { test } from "node:test";
import { amount, HP, penalty, questOffering, reward } from "./pact-helpers.js";
import {
  EQUIPMENT_BOX,
  HUD,
  LARGE,
  next,
  offers,
  QUEST,
  quest,
  REWARD_BOX,
  setInfest,
  take,
  TABLES,
  type Quest,
} from "./pact-harness.js";
import { saved } from "./save-data.js";

const EMERGENCY_ON = 0x08a00000;
const EMERGENCY_HOLDING = 0x08a00010;
const EMERGENCY_STAKE = 0x08a00020;
const EMERGENCY_SECOND = 0x08a00030;
const PACT_DRAWS = 0x08900000; // rf_reward_pact_draws, as reward-colors.c is stood in for
const BLEEDING = penalty(/^Bleeding/);
const CAPTURE = penalty(/^Capture/);
/** The Time limit pact's tiers on the test quest's 50 minutes: cut to a third, and to a fifth. */
const THIRD_TIME = penalty(/^Time limit: (16|17) minutes$/);
const FIFTH_TIME = penalty(/^Time limit: 10 minutes$/);
/** The pact whose reward is equipment, which no reward box can hold. */
const KRIS = reward(/^Bone Kris$/);
const moreDraws = reward(/^Quest rewards/);

/**
 * A quest with `rf_emergency_on`, `rf_emergency_holding` and (with `draws`)
 * `rf_reward_pact_draws` linked to native stubs whose answers `set`,
 * `holding` and `told.draws` change (0 until then), as `blob/pact.c` checks
 * the first two weakly. The stubs are in place for the quest's first frames,
 * too.
 */
function emergencyQuest(draws = false, stake?: number) {
  let on = 0;
  let holding = 0;
  const told = { draws: [] as number[] };
  setInfest({
    data: Buffer.alloc(4), // no Infested: its magic isn't there
    spawn: 0,
    others: {
      rf_emergency_on: EMERGENCY_ON,
      rf_emergency_holding: EMERGENCY_HOLDING,
      ...(draws ? { rf_reward_pact_draws: PACT_DRAWS } : {}),
      ...(stake === undefined
        ? {}
        : { rf_emergency_stake: EMERGENCY_STAKE, rf_emergency_second: EMERGENCY_SECOND }),
    } as unknown as {
      rf_endless_on?: number;
      rf_overrun_on?: number;
    },
  });
  const q = quest();
  setInfest(null);
  q.cpu.native.set(EMERGENCY_ON, () => on);
  q.cpu.native.set(EMERGENCY_HOLDING, () => holding);
  if (stake !== undefined) {
    q.cpu.native.set(EMERGENCY_STAKE, () => stake);
    q.cpu.native.set(EMERGENCY_SECOND, () => (on ? LARGE : 0));
  }
  if (draws) q.cpu.native.set(PACT_DRAWS, (cpu) => (told.draws.push(cpu.reg[4]! >>> 0), 0));
  return {
    q,
    told,
    set: (value: boolean) => (on = value ? 1 : 0),
    holding: (value: boolean) => (holding = value ? 1 : 0),
  };
}

const pactOpen = (q: Quest) => q.cpu.call(q.symbol("rf_pact_open"), []) >>> 0;
const again = (q: Quest, em: number, count = 1) =>
  q.cpu.call(q.symbol("rf_pact_again"), [HUD, em, count]);
const owed = (q: Quest, times: number) => q.cpu.call(q.symbol("rf_pact_owed"), [times]);
const timeShare = (q: Quest) => q.cpu.call(q.symbol("rf_pact_time_share"), []) >>> 0;
/** The Kris as the equipment box's slot `s` has it: [owned, type 5, id 40, 0]. */
const inSlot = (q: Quest, s: number) => q.cpu.u32(EQUIPMENT_BOX + s * 12);
const KRIS_WORDS = 0x00280501;

/** The quest's goals name `em` as the one to hunt, as the second hunt's reopen writes them. */
const goalIs = (q: Quest, em: number) => {
  for (const at of [0x728, 0x738]) q.cpu.load(QUEST + at, [0x11, em | (1 << 16)]);
};

test("a sealed pact keeps its state and strength into the second hunt", () => {
  const e = emergencyQuest();
  questOffering(BLEEDING, 1, "hunt", e.q);
  take(e.q, BLEEDING);
  e.q.cpu.setU16(HP, 50);
  for (let k = 0; k < 120; k++) e.q.frame();
  assert.equal(e.q.cpu.u16(HP), 48, "Bleeding drains a point every two seconds");
  e.q.cpu.setU32(QUEST + 0x10, 3000);
  e.q.frame();
  e.set(true); // the second hunt is under way
  // The second hunt's clock, up from what was left of the first (reopen).
  e.q.cpu.setU32(QUEST + 0x10, 20 * 60 * 30);
  for (let k = 0; k < 120; k++) e.q.frame();
  assert.equal(e.q.cpu.u16(HP), 46, "the sealed pact drains on, at the same rate");
  assert.equal(pactOpen(e.q), 0, "and opens no window of its own");
  for (let k = 0; k < 3000; k++) e.q.frame();
  assert.equal(e.q.cpu.u16(HP), 1, "still only down to 1");
});

test("the second hunt opens no pact window: an unsealed one is skipped", () => {
  const e = emergencyQuest();
  assert.equal(offers(e.q.frame()).length, 3, "the first quest's window");
  assert.equal(pactOpen(e.q), 1);
  e.set(true);
  assert.deepEqual(offers(e.q.frame()), [], "the open window is forgotten");
  assert.equal(pactOpen(e.q), 0, "the hunt goes on without a pact");
  e.q.setUpQuest(90001);
  e.q.settle();
  for (let k = 0; k < 300; k++) {
    assert.deepEqual(e.q.frame(), [], `frame ${k}`);
    if (k % 50 === 0) assert.equal(pactOpen(e.q), 0);
  }
  assert.equal(pactOpen(e.q), 0);
});

test("with Emergency off again, a new quest's window opens as usual", () => {
  const e = emergencyQuest();
  e.set(true);
  e.q.setUpQuest(90001);
  e.q.settle();
  for (let k = 0; k < 100; k++) e.q.frame();
  assert.equal(pactOpen(e.q), 0);
  e.set(false);
  // The quest was spent while Emergency was on: its clock didn't go up again.
  assert.deepEqual(offers(e.q.frame()), []);
  assert.equal(pactOpen(e.q), 0);
  const list = next(e.q, 2);
  assert.equal(list.length, 3);
  assert.equal(pactOpen(e.q), 1);
  assert.equal(e.q.frame()[0], "Hunter's Pact");
});

test("without the Emergency extern linked, a clock jump opens a window as before", () => {
  const q = quest();
  assert.equal(offers(q.frame()).length, 3);
  assert.equal(pactOpen(q), 1);
  q.setUpQuest(90001);
  q.settle();
  assert.equal(offers(q.frame()).length, 3);
  assert.equal(pactOpen(q), 1);
  assert.equal(q.frame()[0], "Hunter's Pact");
});

test("rf_pact_again leaves a quest that hasn't sealed a pact alone", () => {
  const q = quest();
  next(q, 1);
  assert.equal(pactOpen(q), 1, "the window is open");
  again(q, LARGE);
  assert.equal(pactOpen(q), 1, "and still open after the call");
  assert.equal(offers(q.frame()).length, 3, "still offering its pacts");
});

test("rf_pact_again keeps Capture or nothing for a monster that can be captured", () => {
  const e = emergencyQuest();
  questOffering(CAPTURE, 1, "hunt", e.q);
  take(e.q, CAPTURE);
  e.set(true);
  again(e.q, LARGE);
  const m = e.q.monster(0, 3000, 1); // the second hunt's monster, one a trap can hold
  e.q.frame(); // seen alive in the second hunt
  e.q.cpu.setU16(m + 0x2e4, 0);
  assert.ok(e.q.frame().includes("Killed, not captured: no pay"));
  assert.equal(e.q.cpu.u32(QUEST + 0x14), 0, "the kill is no clear's pay");
});

/** The quest's supplies still to come (blob/game.h, QUEST_LATE). */
const LATE = 0x12d;

test("rf_pact_again stocks the supply box for Capture or nothing's second hunt", () => {
  const SHOCK = [868, 1];
  const bombs = (n: number) => [74, n];
  const box = (q: Quest) =>
    Array.from({ length: 32 }, (_, k) => [
      q.cpu.u16(REWARD_BOX + k * 4),
      q.cpu.u16(REWARD_BOX + k * 4 + 2),
    ])
      .filter(([item]) => item)
      .reverse();
  const sealedWith = (pact: typeof CAPTURE) => {
    const { q } = emergencyQuest();
    questOffering(pact, 1, "hunt", q);
    q.cpu.write(REWARD_BOX, Buffer.alloc(32 * 4));
    take(q, pact);
    return q;
  };
  const q = sealedWith(CAPTURE);
  const first = [SHOCK, bombs(2)];
  assert.deepEqual(box(q), first);
  q.cpu.setU8(QUEST + LATE, 1);
  again(q, LARGE);
  assert.deepEqual(box(q), first, "a trap again; the bombs left there count");
  assert.equal(q.cpu.u8(QUEST + LATE), 0, "the box opens, its supplies late or not");
  // What was taken stays listed, and makes way.
  const full = sealedWith(CAPTURE);
  for (let k = 0; k < 32; k++) full.cpu.setU32(REWARD_BOX + k * 4, (3 << 16) | (k ? 74 : 200));
  full.cpu.setU32(REWARD_BOX + 0x80, 0xfffffffe);
  again(full, LARGE, 3);
  assert.deepEqual(box(full), [SHOCK, bombs(4), SHOCK, bombs(2), SHOCK, [200, 3]]);
  assert.equal(full.cpu.u32(REWARD_BOX + 0x80), 0, "and can be taken again");
  // Nothing taken, two slots free (2126): spare copies make way for a pack, as many as it needs.
  const spares = sealedWith(CAPTURE);
  const listed = Array.from({ length: 30 }, (_, k) => 200 + Math.floor(k / 4));
  listed.forEach((item, k) => spares.cpu.setU32(REWARD_BOX + k * 4, (1 << 16) | item));
  spares.cpu.setU32(REWARD_BOX + 30 * 4, 0);
  spares.cpu.setU32(REWARD_BOX + 31 * 4, 0);
  again(spares, LARGE, 4);
  const after = box(spares);
  assert.deepEqual(
    after.filter(([item]) => item === 868 || item === 74),
    [SHOCK, bombs(4), SHOCK, bombs(4), SHOCK, SHOCK],
  );
  assert.equal(after.length, 32);
  assert.equal(new Set(after.map(([item]) => item)).size, new Set(listed).size + 2, "none is lost");
  const elder = sealedWith(CAPTURE);
  again(elder, 7);
  assert.deepEqual(box(elder), first, "none for one that can't be captured");
  const other = sealedWith(BLEEDING);
  again(other, LARGE);
  assert.deepEqual(box(other), [], "nor under another pact");
});

test("one of a pack killed under Capture or nothing leaves its faints, then only the first hunt's stake", () => {
  const e = emergencyQuest(false, 1800);
  questOffering(CAPTURE, 1, "hunt", e.q);
  take(e.q, CAPTURE);
  e.set(true);
  again(e.q, LARGE);
  e.q.cpu.setU32(QUEST + 0x14, 900);
  e.q.cpu.setU32(QUEST + 0x18, 300);
  const m = e.q.monster(0, 3000, 1);
  e.q.frame();
  e.q.cpu.setU16(m + 0x2e4, 0);
  assert.ok(e.q.frame().includes("Killed, not captured: no pay"));
  e.q.frame();
  assert.deepEqual([e.q.cpu.u32(QUEST + 0x14), e.q.cpu.u32(QUEST + 0x18)], [900, 300]);
  e.q.cpu.setU8(QUEST, 1); // the rest hunted
  e.q.frame();
  assert.equal(e.q.cpu.u32(QUEST + 0x14), 1800, "the stake alone");
});

test("rf_pact_again lets Capture or nothing go of a monster that can't be captured", () => {
  const e = emergencyQuest();
  questOffering(CAPTURE, 1, "hunt", e.q);
  take(e.q, CAPTURE);
  e.set(true);
  goalIs(e.q, 7);
  again(e.q, 7);
  const m = e.q.monster(0, 3000, 1); // the second hunt's, which no trap holds
  e.q.cpu.setU8(m + 0x1e8, 7);
  e.q.frame(); // seen alive, but the pact has let go
  e.q.cpu.setU16(m + 0x2e4, 0);
  assert.ok(!e.q.frame().some((line) => line.includes("no pay")), "no kill counts");
  assert.equal(e.q.cpu.u32(QUEST + 0x14), 900, "the reward is untouched");
});

test("rf_pact_again counts no faint for the zenny the second hunt is put back to", () => {
  const e = emergencyQuest();
  questOffering(BLEEDING, 1, "hunt", e.q);
  take(e.q, BLEEDING);
  const sealed = e.q.cpu.u32(QUEST + 0x14); // 900z and the pact's 5500z
  assert.ok(sealed > 900);
  e.q.frame();
  // A bonus as the first hunt ends, then reopen(): the quest's zenny back as it was last under way.
  e.q.cpu.setU8(QUEST, 1);
  e.q.cpu.setU32(QUEST + 0x14, sealed + 500);
  e.q.frame();
  e.set(true);
  e.q.cpu.setU8(QUEST, 0);
  e.q.cpu.setU32(QUEST + 0x14, sealed);
  again(e.q, LARGE);
  e.q.frame();
  // A faint in the second hunt: the game cuts one penalty off the zenny.
  e.q.cpu.setU32(QUEST + 0x14, sealed - e.q.cpu.u32(QUEST + 0x18));
  e.q.cpu.setU16(HP, 0);
  e.q.frame();
  assert.equal(e.q.cpu.u32(QUEST + 0x14), 600, "the faint alone costs the jackpot its share");
});

test("rf_pact_again adds the pact's draws to the second hunt's file again", () => {
  const e = emergencyQuest(true);
  questOffering(moreDraws, 1, "hunt", e.q);
  const more = amount(take(e.q, moreDraws).find(moreDraws)!);
  assert.equal(e.q.cpu.u8(TABLES + 3), 3 + more, "sealed: the table draws them");
  assert.deepEqual(e.told.draws, [((1 << more) - 1) << 3]);
  e.set(true);
  // put_back_pay(): the file's own draws, as it was loaded.
  e.q.cpu.setU8(TABLES + 3, 3);
  again(e.q, LARGE);
  assert.equal(e.q.cpu.u8(TABLES + 3), 3 + more, "the pact's draws are on it again");
  assert.deepEqual(e.told.draws, [((1 << more) - 1) << 3, ((1 << more) - 1) << 3]);
});

test("equipment a pact pays while the rewards are held is owed, not given", () => {
  const e = emergencyQuest();
  questOffering(KRIS, 1, "hunt", e.q);
  take(e.q, KRIS);
  e.holding(true); // the first hunt's clear: emergency.c rolls its rewards to hold them
  e.q.complete();
  assert.equal(inSlot(e.q, 0), 0, "the equipment box has nothing");
  e.holding(false);
  e.q.complete();
  assert.equal(inSlot(e.q, 0), 0, "the roll that completes it doesn't pay twice either");
});

test("rf_pact_owed(0) loses the owed equipment", () => {
  const e = emergencyQuest();
  questOffering(KRIS, 1, "hunt", e.q);
  take(e.q, KRIS);
  e.holding(true);
  e.q.complete();
  e.holding(false);
  owed(e.q, 0); // the stake, lost
  assert.equal(inSlot(e.q, 0), 0, "nothing is given");
  owed(e.q, 2);
  assert.equal(inSlot(e.q, 0), 0, "and nothing is owed any more");
});

test("rf_pact_owed(1) gives the owed equipment once, and only once", () => {
  const e = emergencyQuest();
  questOffering(KRIS, 1, "hunt", e.q);
  take(e.q, KRIS);
  e.holding(true);
  e.q.complete();
  e.holding(false);
  owed(e.q, 1); // going home with the stake
  assert.equal(inSlot(e.q, 0), KRIS_WORDS, "the Kris, in the first slot");
  owed(e.q, 1);
  assert.equal(inSlot(e.q, 1), 0, "nothing more is owed");
});

test("rf_pact_owed(2) gives the owed equipment twice", () => {
  const e = emergencyQuest();
  questOffering(KRIS, 1, "hunt", e.q);
  take(e.q, KRIS);
  e.holding(true);
  e.q.complete();
  e.holding(false);
  owed(e.q, 2); // a win: everything twice over
  assert.equal(inSlot(e.q, 0), KRIS_WORDS);
  assert.equal(inSlot(e.q, 1), KRIS_WORDS, "the second Kris beside it");
  assert.equal(inSlot(e.q, 2), 0);
});

test("a new quest forgets what a hunt's rewards owed", () => {
  const e = emergencyQuest();
  const { time } = questOffering(KRIS, 1, "hunt", e.q);
  take(e.q, KRIS);
  e.holding(true);
  e.q.complete();
  e.holding(false);
  e.q.setUpQuest(time + 1); // the quest after: its clock is fuller than the last one's
  e.q.settle();
  e.q.frame();
  owed(e.q, 2);
  assert.equal(inSlot(e.q, 0), 0, "no equipment of the last quest's pacts");
  assert.equal(inSlot(e.q, 1), 0);
});

test("rf_pact_time_share: a Time limit sealed to a third shares at 3, to a fifth at 5", () => {
  const e = emergencyQuest();
  assert.equal(timeShare(e.q), 1, "nothing sealed");
  questOffering(BLEEDING, 1, "hunt", e.q);
  take(e.q, BLEEDING);
  assert.equal(timeShare(e.q), 1, "a pact that isn't a Time limit");
  questOffering(THIRD_TIME, 1, "hunt", e.q);
  take(e.q, THIRD_TIME);
  assert.equal(timeShare(e.q), 3);
  questOffering(FIFTH_TIME, 1, "hunt", e.q);
  take(e.q, FIFTH_TIME);
  assert.equal(timeShare(e.q), 5);
});

test("the clear is counted once over both hunts", () => {
  const e = emergencyQuest();
  questOffering(BLEEDING, 1, "hunt", e.q);
  take(e.q, BLEEDING);
  const marks = saved("pact_marks");
  const before = e.q.cpu.u16(marks);
  e.holding(true);
  e.q.complete(); // the first hunt's clear, its rewards held
  const once = e.q.cpu.u16(marks);
  assert.ok(once > before, "the clear counts the sealed pact");
  assert.equal(e.q.cpu.u16(saved("pact_jackpots")), 1, "and the jackpot kept");
  // The second hunt won: its roll is the emergency's to settle, and even one
  // that ran the rewards hook again counts nothing more.
  e.holding(false);
  e.q.complete();
  assert.equal(e.q.cpu.u16(marks), once);
  assert.equal(e.q.cpu.u16(saved("pact_jackpots")), 1);
});
