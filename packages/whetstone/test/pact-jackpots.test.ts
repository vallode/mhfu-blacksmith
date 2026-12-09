import assert from "node:assert/strict";
import { test } from "node:test";
import {
  QUEST,
  HUNTER,
  REWARD_BOX,
  HEADER,
  LARGE,
  supplyBox,
  PRTBL_SHOCK,
  SPLY_PITFALL,
  TRANQ_BOMB,
  B,
  POOL,
  quest,
  offers,
  take,
  next,
  questOffering,
  penalty,
  reward,
  glass,
  jackpot,
  JACKPOT_REWARDS,
  COIN_ITEM,
  left,
  gather,
  perked,
  PERK,
} from "./pact-harness.js";

test("a jackpot: rarely, on a hunt, the last pact, each leaving out what it already holds", () => {
  const q = quest();
  let windows = 0;
  const seen = new Set<string>();
  for (let n = 1; n < 1500; n++) {
    const list = next(q, n);
    const k = list.findIndex(jackpot);
    if (k < 0) continue;
    windows++;
    assert.equal(k, 2, "the last");
    assert.equal(list.filter(jackpot).length, 1);
    const name = list[2]!.penalty.split(/[: ]/)[0]!;
    seen.add(name);
    assert.equal(list[2]!.reward, JACKPOT_REWARDS[name]);
    const others = list.slice(0, 2);
    assert.ok(!others.some(reward(/^Dragonite/)), "its item no other pact gives");
    const left = { Glass: /^One cart|^Frail/, Exhausted: /^Weary/, Bleeding: /^Frail/ }[name];
    if (left) assert.ok(!others.some(penalty(left)), list.map((o) => o.penalty).join(", "));
  }
  // About one window in 10, and each of the five comes up.
  assert.ok(windows > 90 && windows < 220, `${windows} of 1499`);
  assert.deepEqual([...seen].sort(), ["Bleeding", "Capture", "Exhausted", "Glass", "Lost"]);
  for (const kind of ["delivery"] as const) {
    for (let n = 1; n < 300; n++) {
      assert.ok(
        !next(q, 2000 + n, 1, kind).some(jackpot),
        "only where there's a monster to hunt or points to gather from",
      );
    }
  }
});

test("capture or nothing only where every large monster can be captured", () => {
  const q = quest(POOL, []);
  for (let n = 1; n < 1000; n++) {
    assert.ok(!next(q, n).some(penalty(/^Capture/)));
  }
});

test("a jackpot shows its item's icon and no more words; zenny alone where the rank has no rare item", () => {
  const { q } = questOffering(glass);
  q.frame();
  assert.ok(
    q.icons().some(([id]) => id === 204),
    "Dragonite Ore's icon",
  );
  q.press(B.right);
  const on = q.press(B.right); // the cursor on the jackpot, the last pact
  assert.ok(!on.some((line) => /faster/i.test(line)), "no rule");
  assert.equal(
    on.filter((line) => /faint/.test(line)).length,
    offers(on).filter((o) => /faint/.test(o.penalty)).length,
    "faints only in penalties",
  );
  assert.ok(on.at(-1)!.includes("Choose"), "the controls, last");
  // High Rank's pool has no items: 100000z, as 900z ten times is less.
  const high = questOffering(glass, 2).q;
  const list = offers(high.frame());
  assert.equal(list.find(glass)!.reward, "Zenny +100000z");
  assert.ok(
    high.icons().some(([id]) => id === COIN_ITEM),
    "the game's coin",
  );
});

test("Glass holds health at 1, one cart, and pays its jackpot for a completed quest", () => {
  const { q } = questOffering(glass);
  take(q, glass);
  q.frame();
  for (const at of [0x2e4, 0x41c, 0x41e]) assert.equal(q.cpu.u16(HUNTER + at), 1);
  // A potion: still 1.
  q.cpu.setU16(HUNTER + 0x2e4, 80);
  q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 1);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000);
  assert.equal(q.cpu.u32(QUEST + 0x18), q.cpu.u32(QUEST + 0x14), "a faint fails");
  q.complete();
  assert.deepEqual([q.cpu.u16(REWARD_BOX), q.cpu.u16(REWARD_BOX + 2)], [204, 10]);
});

test("a faint loses the jackpot: no item, its zenny off the reward, and no speed bonus", () => {
  const { q } = questOffering(glass);
  take(q, glass);
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900, "once");
  assert.equal(q.cpu.u32(QUEST + 0x18), 900, "the penalty is still the whole reward");
  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900);
  q.complete();
  assert.equal(q.cpu.u16(REWARD_BOX), 0);
});

test("a cart that loses a jackpot costs the ordinary penalty, not the quest's reward", () => {
  const exhausted = penalty(/^Exhausted: a quarter stamina$/);
  // The game's own cart takes the penalty off the reward: not yet, in the frame health reaches 0, or a frame before.
  for (const when of ["later", "same frame", "frame before"] as const) {
    const { q } = questOffering(exhausted);
    const plain = q.cpu.u32(QUEST + 0x14);
    const third = q.cpu.u32(QUEST + 0x18);
    take(q, exhausted);
    const total = q.cpu.u32(QUEST + 0x14);
    assert.ok(total > plain * 3, "a jackpot far above this small quest's pay");
    q.frame();
    const cart = () =>
      q.cpu.setU32(QUEST + 0x14, q.cpu.u32(QUEST + 0x14) - q.cpu.u32(QUEST + 0x18));
    if (when === "frame before") {
      cart();
      q.frame();
    }
    if (when === "same frame") cart();
    q.cpu.setU16(HUNTER + 0x2e4, 0);
    q.frame();
    if (when === "later") cart();
    assert.equal(q.cpu.u32(QUEST + 0x14), plain - third, when);
    assert.equal(q.cpu.u32(QUEST + 0x18), third, "the next cart costs the same");
  }
});

test("Second Wind: the cart that keeps the jackpot is refunded the jackpot's share when a second one loses it", () => {
  const exhausted = penalty(/^Exhausted: a quarter stamina$/);
  const { q } = questOffering(exhausted, 1, "hunt", perked(PERK.wind | PERK.fate));
  const plain = q.cpu.u32(QUEST + 0x14);
  const third = q.cpu.u32(QUEST + 0x18);
  take(q, exhausted);
  const cart = () => q.cpu.setU32(QUEST + 0x14, q.cpu.u32(QUEST + 0x14) - q.cpu.u32(QUEST + 0x18));
  q.frame();
  cart();
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.ok(q.cpu.u32(QUEST + 0x14) > plain, "the first faint keeps the jackpot");
  q.cpu.setU16(HUNTER + 0x2e4, 1); // up again
  q.frame();
  cart();
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), plain - 2 * third, "two ordinary carts");
  assert.equal(q.cpu.u32(QUEST + 0x18), third);
});

test("the speed bonus: the jackpot's zenny again, times the share of the time left", () => {
  for (const [left, extra] of [
    [0.5, 15000],
    [0.25, 7500],
    [0, 0],
  ] as const) {
    const { q } = questOffering(glass);
    take(q, glass);
    const start = q.cpu.u32(QUEST + 0x10);
    q.cpu.setU32(QUEST + 0x10, Math.floor(start * left));
    q.frame();
    assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000, "nothing while it's under way");
    q.cpu.setU8(QUEST, 1); // completed (or, with no time left, timed out)
    q.frame();
    q.frame();
    // A share in whole percents of 30000z: 49% of the clock is 14700z.
    const share = Math.floor((Math.floor(start * left) * 100) / start);
    assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000 + 300 * share, `${left} left`);
    assert.ok(Math.abs(300 * share - extra) <= 300);
  }
});

test("a faint after the quest is completed keeps the jackpot", () => {
  const { q } = questOffering(glass);
  take(q, glass);
  q.cpu.setU8(QUEST, 1); // the quest's banner, then the wait
  q.frame();
  const paid = q.cpu.u32(QUEST + 0x14);
  q.cpu.setU16(HUNTER + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), paid);
  q.complete();
  assert.deepEqual([q.cpu.u16(REWARD_BOX), q.cpu.u16(REWARD_BOX + 2)], [204, 10]);
});

test("exhausted holds stamina at a quarter", () => {
  const { q } = questOffering(penalty(/^Exhausted/));
  take(q, penalty(/^Exhausted/));
  q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x55a), 75);
  assert.equal(q.cpu.u16(HUNTER + 0x62e), 75);
});

test("bleeding drains a point of health every two seconds, down to 1, and takes the red with it", () => {
  const { q } = questOffering(penalty(/^Bleeding/));
  take(q, penalty(/^Bleeding/));
  q.cpu.setU16(HUNTER + 0x2e4, 5);
  q.cpu.setU16(HUNTER + 0x41c, 40);
  for (let k = 0; k < 60; k++) q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 4);
  assert.equal(q.cpu.u16(HUNTER + 0x41c), 4, "no red health to win back");
  for (let k = 0; k < 600; k++) q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 1, "never to a faint");
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 21000, "the jackpot holds");
  // Once the quest is completed, it stops.
  q.cpu.setU16(HUNTER + 0x2e4, 50);
  q.cpu.setU8(QUEST, 1);
  for (let k = 0; k < 120; k++) q.frame();
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 50);
});

test("capture or nothing: a kill loses the jackpot, a capture keeps it", () => {
  const capture = penalty(/^Capture/);
  const { q } = questOffering(capture);
  const m = q.monster(0, 3000, 1);
  take(q, capture);
  q.frame();
  // Captured: asleep, its health above 0, to the end of the quest.
  q.cpu.setU16(m + 0x2e4, 200);
  for (let k = 0; k < 5; k++) q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 18000);
  // Killed.
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 900);
  q.complete();
  // Nothing paid beyond the traps and bombs the box was stocked with.
  assert.equal(q.cpu.u16(REWARD_BOX + 8), 0);

  // A monster already dead when first seen isn't a kill of the hunter's.
  const again = questOffering(capture).q;
  const dead = again.monster(1, 0, 1);
  take(again, capture);
  again.frame();
  assert.equal(again.cpu.u32(QUEST + 0x14), 900 + 18000);
  assert.ok(dead);
});
const PIT_ONLY = 20; // a Rathian-sized monster the shock trap doesn't work on

test("capture or nothing stocks the supply box with the trap its monster takes and tranquilizer bombs", () => {
  const capture = penalty(/^Capture/);
  // The shock-only monster of the harness (77), then a pitfall-only one (20), then both listed (77 and 20).
  for (const [ems, want] of [
    [[LARGE], [PRTBL_SHOCK]],
    [[PIT_ONLY], [SPLY_PITFALL]],
    [
      [LARGE, PIT_ONLY],
      [SPLY_PITFALL, PRTBL_SHOCK],
    ],
  ] as const) {
    const { q } = questOffering(capture, 1, "hunt", quest(POOL, [LARGE, PIT_ONLY]));
    ems.forEach((em, k) => q.cpu.setU16(HEADER + 0x640 + k * 60, em));
    q.cpu.setU16(HEADER + 0x640 + ems.length * 60, 0xffff);
    q.cpu.load(REWARD_BOX, [0x0002_0064]);
    take(q, capture);
    assert.deepEqual(supplyBox(q), [
      [100, 2],
      ...want.map((i) => [i, 1]),
      [TRANQ_BOMB, 2 * ems.length],
    ]);
  }
});

test("capture or nothing counts a monster listed in two tables once", () => {
  const capture = penalty(/^Capture/);
  const { q } = questOffering(capture);
  // A second table, with the same emID, after the first's.
  q.cpu.setU16(HEADER + 0x600 + 16, 1);
  q.cpu.setU32(HEADER + 0x600 + 16 + 12, 0x680);
  q.cpu.setU16(HEADER + 0x680, LARGE);
  q.cpu.setU16(HEADER + 0x680 + 60, 0xffff);
  take(q, capture);
  assert.deepEqual(
    supplyBox(q).find(([item]) => item === TRANQ_BOMB),
    [TRANQ_BOMB, 2],
  );
});

test("capture or nothing stacks onto what the box has, up to 99, and leaves a full box be", () => {
  const capture = penalty(/^Capture/);
  const a = questOffering(capture).q;
  a.cpu.load(REWARD_BOX, [(98 << 16) | PRTBL_SHOCK, (1 << 16) | TRANQ_BOMB]);
  take(a, capture);
  assert.deepEqual(supplyBox(a), [
    [PRTBL_SHOCK, 99],
    [TRANQ_BOMB, 3],
  ]);
  // Every slot filled with something else: nothing is added.
  const b = questOffering(capture).q;
  b.cpu.load(
    REWARD_BOX,
    Array.from({ length: 32 }, (_, k) => (1 << 16) | (200 + k)),
  );
  take(b, capture);
  assert.equal(supplyBox(b).length, 32);
  assert.ok(supplyBox(b).every(([item]) => item! >= 200));
});

test("the jackpot's zenny keeps the reward within six digits, the speed bonus too", () => {
  const q = quest();
  let list: ReturnType<typeof offers> = [];
  for (let n = 1; n < 3000 && !list.some(glass); n++) {
    q.setUpQuest(90000 + n, 5);
    q.cpu.setU32(QUEST + 0x14, 150000);
    q.cpu.setU32(QUEST + 0x18, 50000);
    q.settle();
    list = offers(q.frame());
  }
  // G Rank, 150000z: ten times would be 1500000z; 849999z brings it to 999999z.
  assert.equal(list.find(glass)!.reward, "Zenny +849999z");
  take(q, (o) => glass(o) || /^Zenny/.test(o.reward));
  assert.equal(q.cpu.u32(QUEST + 0x14), 999999);
  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), 999999);
});
