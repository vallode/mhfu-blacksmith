import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HUD,
  QUEST,
  HEADER,
  HUNTER,
  REWARD_BOX,
  POUCH,
  ITEM_BOX,
  HUNTER_POUCH,
  quest,
  Quest,
  offers,
  take,
  next,
  questOffering,
  penalty,
  reward,
  FIND,
  POINTS_AT,
  left,
  gather,
  EXTERNS,
  B,
  POOL,
  LARGE,
  ANY_LEVEL,
  DEFAULT_DROPS,
  LEVEL_FN,
  FREE_SLOT_FN,
} from "./pact-harness.js";

/** A gathering point: its gathers left. */
type Point = { left: number };

const HAND = (left: number): Point => ({ left });

/** A delivery on map 11, its area 1 holding `points`. */
function gatheringQuest(q: Quest, n: number, points: Point[]) {
  q.setUpQuest(90000 + n, 1, "delivery");
  q.cpu.setU8(HEADER + 0x68, 11);
  q.cpu.setU32(HEADER + 0x1c, 0x200);
  q.cpu.setU32(HEADER + 0x24, 0x380);
  q.cpu.setU32(HEADER + 0x204, POINTS_AT);
  points.forEach((p, k) => {
    q.cpu.setU16(HEADER + POINTS_AT + k * 24 + 0x12, p.left);
  });
  q.cpu.setU32(HEADER + POINTS_AT + points.length * 24, 0xbf800000);
  q.cpu.load(HEADER + 0x380, [0x390]);
  q.cpu.load(HEADER + 0x390, [(FIND << 16) | 100, 0xffff]);
  q.settle();
  return offers(q.frame());
}

/** Six points of 10 by hand: 60 gathers, a quota of 15. */
const SIX = Array.from({ length: 6 }, () => HAND(10));

/** A gathering quest offering `wanted`, on `points`; its offers. */
function gatheringOffering(
  wanted: (o: { penalty: string; reward: string }) => boolean,
  points = SIX,
) {
  const q = quest();
  for (let n = 1; n < 2000; n++) {
    if (gatheringQuest(q, n, points).some(wanted)) return q;
  }
  throw new Error("no offer matched");
}

test("gathering points bring the gathering pacts, and the jackpots that need no monster", () => {
  const seen = (points: Point[]) => {
    const q = quest();
    const out = new Set<string>();
    for (let n = 1; n < 600; n++) {
      const list = gatheringQuest(q, n, points);
      for (const o of list) out.add(o.penalty.split(/[:]/)[0]!);
    }
    return out;
  };
  const hand = seen(SIX);
  for (const p of ["Quota", "Butterfingers", "Glass", "Exhausted", "Lost pouch"]) {
    assert.ok(hand.has(p), `${p} in ${[...hand].join(", ")}`);
  }
  for (const p of ["Bleeding", "Capture or nothing", "Monsters' health +30%"]) {
    assert.ok(!hand.has(p), p);
  }
  // A third of 12 gathers is under 10: no quota.
  assert.ok(!seen([HAND(6), HAND(6)]).has("Quota"));
});

test("Quota asks for a third of the points' gathers, in fives, and says so on its card", () => {
  const q = gatheringOffering(penalty(/^Quota/));
  const card = offers(q.frame()).find(penalty(/^Quota/))!;
  assert.equal(card.penalty, "Quota: 15 gathers, or no pay");
});

test("Quota: each gather counts and shows; short of it when the quest ends, no pay", () => {
  const q = gatheringOffering(penalty(/^Quota/));
  const list = take(q, penalty(/^Quota/));
  const pays = q.cpu.u32(QUEST + 0x14);
  // The strip shows the count once the sealing has gone.
  assert.ok(q.frame().includes("Quota 0/15"));
  gather(q, 0);
  assert.ok(q.frame().includes("Quota 1/15"));
  // A refill (a perk's) isn't a gather, nor is it taken back.
  q.cpu.setU16(HEADER + POINTS_AT + 0x12, 10);
  q.frame();
  gather(q, 1);
  q.frame();
  // A point that runs dry, emptied at once, is one gather.
  q.cpu.setU16(HEADER + POINTS_AT + 2 * 24 + 0x12, 0);
  assert.ok(q.frame().includes("Quota 3/15"));
  q.cpu.setU8(QUEST, 1); // the quest ends: time over
  assert.ok(q.frame().includes("Quota missed: no pay"));
  assert.ok(pays >= 900, "the quest paid");
  assert.equal(q.cpu.u32(QUEST + 0x14), 0);
  q.complete();
  const box = [...Array(32).keys()].map((k) => q.cpu.u16(REWARD_BOX + k * 4)).filter(Boolean);
  assert.deepEqual(box, [], list.find(penalty(/^Quota/))!.reward + " isn't paid");
});

test("Quota met: the strip says so, and the quest pays", () => {
  const q = gatheringOffering(penalty(/^Quota/));
  take(q, penalty(/^Quota/));
  const pays = q.cpu.u32(QUEST + 0x14);
  for (let k = 0; k < 15; k++) {
    gather(q, k % 6);
    q.frame();
  }
  assert.ok(q.frame().includes("Quota met"));
  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x14), pays);
});

test("Butterfingers: a hit drops a find; never what was carried in, nor at a scratch", () => {
  const q = gatheringOffering(penalty(/^Butterfingers/));
  // Carried in: 10 Potions and 2 of the find.
  for (const at of [POUCH, HUNTER_POUCH]) q.cpu.load(at, [0x000a_0001, 0x0002_0000 | FIND]);
  take(q, penalty(/^Butterfingers/));
  const finds = () => [POUCH, HUNTER_POUCH].map((at) => q.cpu.u16(at + 6));
  const hit = (by: number) => {
    q.cpu.setU16(HUNTER + 0x2e4, q.cpu.u16(HUNTER + 0x2e4) - by);
    return q.frame();
  };
  for (let k = 0; k < 40; k++) q.frame();
  assert.deepEqual(finds(), [2, 2], "only the find's own");
  hit(20);
  assert.deepEqual(finds(), [2, 2], "nothing found yet");
  // Three more found.
  for (const at of [POUCH, HUNTER_POUCH]) q.cpu.setU16(at + 6, 5);
  q.frame();
  assert.ok(
    hit(2).every((l) => !/Butterfingers/.test(l)),
    "a scratch (poison, heat) drops nothing",
  );
  const lines = hit(10);
  assert.deepEqual(finds(), [4, 4]);
  assert.ok(lines.includes("Butterfingers: dropped"));
  assert.ok(
    q.icons().some((i) => i[0] === FIND),
    "with the find's icon",
  );
  hit(10);
  assert.deepEqual(finds(), [4, 4], "a moment before the next");
  for (let k = 0; k < 30; k++) q.frame();
  hit(10);
  hit(0);
  for (let k = 0; k < 30; k++) q.frame();
  hit(10);
  assert.deepEqual(finds(), [2, 2], "down to what was carried in, and no further");
  for (let k = 0; k < 30; k++) q.frame();
  hit(10);
  assert.deepEqual(finds(), [2, 2]);
  assert.equal(q.cpu.u16(POUCH + 2), 10, "the Potions stay");
});
const DRY_HUD_POUCH = HUD - 0x9a;
/** A quest on which Dry is offered, its pouch (in the save, the hunter's copy and the item bar's) as given. */
function dryQuest(pouch: number[], box: number[] = []) {
  const q = quest();
  q.cpu.load(POUCH, pouch);
  q.cpu.load(HUNTER_POUCH, pouch);
  pouch.forEach((v, k) => {
    q.cpu.setU16(DRY_HUD_POUCH + k * 4, v & 0xffff);
    q.cpu.setU16(DRY_HUD_POUCH + k * 4 + 2, v >>> 16);
  });
  q.cpu.load(ITEM_BOX, box);
  return questOffering(penalty(/^Dry/), 1, "hunt", q).q;
}
// Potion (7) x10, Antidote (3) x2, Herb (163) x5, Lifepowder (37) x3, Whetstone (5) x4.
const DRY_POUCH = [0x000a_0007, 0x0002_0003, 0x0005_00a3, 0x0003_0025, 0x0004_0005];

test("Dry: healing items go to the box at the seal, and none stay in the pouch after", () => {
  const dry = penalty(/^Dry/);
  const q = dryQuest(DRY_POUCH, [0x0005_0007]);
  take(q, dry);
  const left = [0, 0x0002_0003, 0, 0, 0x0004_0005];
  for (const at of [POUCH, HUNTER_POUCH]) {
    assert.deepEqual(
      left.map((_, k) => q.cpu.u32(at + k * 4)),
      left,
      at.toString(16),
    );
  }
  assert.deepEqual(
    left.map((_, k) => q.cpu.u16(DRY_HUD_POUCH + k * 4)),
    [0, 3, 0, 0, 5],
    "the item bar's copy follows",
  );
  const box = (k: number) => [q.cpu.u16(ITEM_BOX + k * 4), q.cpu.u16(ITEM_BOX + k * 4 + 2)];
  assert.deepEqual(
    [box(0), box(1), box(2)],
    [
      [7, 15],
      [163, 5],
      [37, 3],
    ],
  );
  // A herb picked up on the way, or handed out from the supply box: gone the next frame, with a notice.
  q.cpu.setU32(HUNTER_POUCH + 4 * 5, 0x0001_00a3);
  q.cpu.setU32(POUCH + 4 * 5, 0x0001_00a3);
  const lines = q.frame();
  assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 5), 0);
  assert.equal(q.cpu.u32(POUCH + 4 * 5), 0);
  assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 1), 0x0002_0003, "other items stay");
  assert.ok(lines.includes("Dry: no healing items"));
  assert.ok(
    q.icons().some((i) => i[0] === 163),
    "with the herb's icon",
  );
  // Once the quest is completed, nothing is taken.
  q.cpu.setU8(QUEST, 1);
  q.cpu.setU32(HUNTER_POUCH + 4 * 5, 0x0001_00a3);
  q.frame();
  assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 5), 0x0001_00a3);
});

test("Dry: what the item box has no room for stays, as much as there was and no more", () => {
  const dry = penalty(/^Dry/);
  // A full box: 99 Antidotes (item 3) in every slot but one of 95 Potions (item 7).
  const box = Array.from({ length: 1000 }, (_, k) => (k ? 0x0063_0003 : 0x005f_0007));
  const q = dryQuest(DRY_POUCH, box);
  take(q, dry);
  // 4 Potions fit the stack; 6 stay, and the herbs and Lifepowder with them.
  const want = [0x0006_0007, 0x0002_0003, 0x0005_00a3, 0x0003_0025, 0x0004_0005];
  for (const at of [POUCH, HUNTER_POUCH]) {
    assert.deepEqual(
      want.map((_, k) => q.cpu.u32(at + k * 4)),
      want,
    );
  }
  // More Potions picked up on the same stack: back down to what stayed. Fewer (a drink) is left alone.
  q.cpu.setU16(HUNTER_POUCH + 2, 9);
  q.frame();
  assert.equal(q.cpu.u16(HUNTER_POUCH + 2), 6);
  q.cpu.setU16(HUNTER_POUCH + 2, 4);
  q.frame();
  assert.equal(q.cpu.u16(HUNTER_POUCH + 2), 4);
  // A new stack elsewhere isn't what stayed.
  q.cpu.setU32(HUNTER_POUCH + 4 * 5, 0x0002_0007);
  q.frame();
  assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 5), 0);
});

test("Dry isn't offered with an empty pouch, a pouch without healing items, or a pouch copy that differs", () => {
  const never = (q: Quest) => {
    for (let n = 1; n < 300; n++) {
      assert.ok(!next(q, n).some(penalty(/^Dry/)), `offered at ${n}`);
    }
  };
  never(quest());
  const bare = quest();
  bare.cpu.load(POUCH, [0x0002_0003, 0x0004_0005]);
  bare.cpu.load(HUNTER_POUCH, [0x0002_0003, 0x0004_0005]);
  never(bare);
  const odd = quest();
  odd.cpu.load(POUCH, DRY_POUCH);
  odd.cpu.load(HUNTER_POUCH, [0x0001_0001]);
  never(odd);
});

test("Dry: sealing with no pact taken, or with the pouch copy changed since, leaves the healing items", () => {
  const dry = penalty(/^Dry/);
  const q = dryQuest(DRY_POUCH);
  take(q, () => false);
  q.frame();
  assert.equal(q.cpu.u32(HUNTER_POUCH), 0x000a_0007);
  const r = dryQuest(DRY_POUCH);
  // The hunter's copy differs when the pact is sealed: it neither holds nor pays.
  r.cpu.setU16(HUNTER_POUCH + 2, 9);
  take(r, dry);
  r.frame();
  assert.equal(r.cpu.u16(HUNTER_POUCH + 2), 9);
  assert.equal(r.cpu.u16(POUCH + 2), 10);
});

test("Dry removes healing items from the supply box and catches First-Aid Med, Health Flute and Herbal Medicine", () => {
  const dry = penalty(/^Dry/);
  // Non-healing pouch (Whetstones, Antidotes, Paintballs) + First-Aid Meds (864) in the supply box: Dry is offered.
  const pouch = [0x0004_0005, 0x0002_0003, 0x0005_00b9];
  const supplies = [0x0001_035f, 0x0003_0360, 0x0002_0361, 0x0001_0366];
  const q = quest();
  for (const at of [POUCH, HUNTER_POUCH]) q.cpu.load(at, pouch);
  pouch.forEach((v, k) => {
    q.cpu.setU16(DRY_HUD_POUCH + k * 4, v & 0xffff);
    q.cpu.setU16(DRY_HUD_POUCH + k * 4 + 2, v >>> 16);
  });
  let found = false;
  for (let n = 1; n < 2000; n++) {
    q.setUpQuest(90000 + n, 1, "hunt", 50);
    q.cpu.load(HEADER + 0x700, [...supplies, 0x01f4_0000]);
    q.settle();
    if (offers(q.frame()).some(dry)) {
      found = true;
      break;
    }
  }
  assert.ok(found, "Dry is offered when only the supply box has First-Aid Meds");
  q.cpu.load(REWARD_BOX, supplies);
  take(q, dry);
  const words = (at: number, n: number) =>
    Array.from({ length: n }, (_, k) => q.cpu.u32(at + k * 4));
  // Healing items are stripped from both the quest's supply list and the save's copy, keeping Map and Rations.
  assert.deepEqual(words(HEADER + 0x700, 3), [0x0001_035f, 0x0002_0361, 0x01f4_0000]);
  assert.deepEqual(words(REWARD_BOX, 4), [0x0001_035f, 0x0002_0361, 0, 0]);
  // First-Aid Med (864), Health Flute (157) and Herbal Medicine (30) are also caught in the pouch.
  for (const id of [864, 157, 30]) {
    q.cpu.setU32(HUNTER_POUCH + 4 * 3, (1 << 16) | id);
    q.cpu.setU32(POUCH + 4 * 3, (1 << 16) | id);
    const lines = q.frame();
    assert.equal(q.cpu.u32(HUNTER_POUCH + 4 * 3), 0, `item ${id} removed from hunter pouch`);
    assert.equal(q.cpu.u32(POUCH + 4 * 3), 0, `item ${id} removed from save pouch`);
    assert.ok(lines.includes("Dry: no healing items"), `toast shown for item ${id}`);
  }
});

test("Dry leaves the quest's supply list unshifted when SupplyCond hands out supplies later", () => {
  const dry = penalty(/^Dry/);
  const q = dryQuest(DRY_POUCH);
  const supplies = [0x0001_035f, 0x0003_0360, 0x0002_0361];
  q.cpu.setU8(HEADER + 0x46, 1); // SupplyCond
  q.cpu.load(HEADER + 0x700, [...supplies, 0x01f4_0000]);
  q.cpu.load(REWARD_BOX, supplies);
  take(q, dry);
  const words = (at: number, n: number) =>
    Array.from({ length: n }, (_, k) => q.cpu.u32(at + k * 4));
  assert.deepEqual(
    words(REWARD_BOX, 3),
    [0x0001_035f, 0x0002_0361, 0],
    "save's copy is still stripped",
  );
  assert.deepEqual(
    words(HEADER + 0x700, 4),
    [...supplies, 0x01f4_0000],
    "quest list stays unshifted",
  );
});

/** A hunt whose offers include `re`, with `held` (pouch words) carried in both pouches. */
function carrying(re: RegExp, held: number[]) {
  const q = quest();
  for (let n = 1; n < 2000; n++) {
    for (const at of [POUCH, HUNTER_POUCH]) q.cpu.load(at, [0x000a_0001, ...held]);
    if (next(q, n).some(penalty(re))) return q;
  }
  throw new Error("no offer matched");
}

const FLASH_BOMB = 65;
const PITFALL = 78;

test("No Flash and No Traps are only offered to a hunter carrying one", () => {
  const q = quest();
  for (let n = 1; n < 300; n++) {
    assert.ok(
      !next(q, n).some(penalty(/^No Flash|^No Traps/)),
      "an empty pouch has none to give up",
    );
  }
  carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB]);
  carrying(/^No Traps/, [0x0001_0000 | PITFALL]);
});

test("No Flash: a flash bomb used fails the quest; other items don't", () => {
  const q = carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB]);
  take(q, penalty(/^No Flash/));
  const time = q.cpu.u32(QUEST + 0x10);
  for (let k = 0; k < 40; k++) q.frame();
  q.cpu.setU16(HUNTER_POUCH + 2, 9); // a Potion used
  q.frame();
  assert.ok(q.cpu.u32(QUEST + 0x10) > 1, "a potion is fine: " + time);
  q.cpu.setU16(HUNTER_POUCH + 6, 2);
  const lines = q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
  assert.ok(lines.some((l) => /flash bomb was used/.test(l)));
});

test("No Traps: a trap set fails the quest; flash bombs don't", () => {
  const q = carrying(/^No Traps/, [0x0001_0000 | PITFALL, 0x0002_0000 | FLASH_BOMB]);
  take(q, penalty(/^No Traps/));
  for (let k = 0; k < 40; k++) q.frame();
  q.cpu.setU16(HUNTER_POUCH + 10, 1); // a flash bomb thrown
  q.frame();
  assert.ok(q.cpu.u32(QUEST + 0x10) > 1, "not a trap");
  q.cpu.setU16(HUNTER_POUCH + 6, 0);
  const lines = q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
  assert.ok(lines.some((l) => /trap was set/.test(l)));
});

test("No Flash and No Traps watch each item: one gained the same frame doesn't hide one used", () => {
  const q = carrying(/^No Flash/, [0x0003_0000 | FLASH_BOMB, 0x0001_0000 | 869]);
  take(q, penalty(/^No Flash/));
  for (let k = 0; k < 40; k++) q.frame();
  q.cpu.setU16(HUNTER_POUCH + 6, 2); // a Flash Bomb thrown
  q.cpu.setU16(HUNTER_POUCH + 10, 2); // a Supply Flash Bomb picked up
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
});

test("No Traps counts a Shock Trap and a supply Pitfall Trap", () => {
  for (const id of [79, 868, 871]) {
    const q = carrying(/^No Traps/, [0x0002_0000 | id]);
    take(q, penalty(/^No Traps/));
    for (let k = 0; k < 40; k++) q.frame();
    q.cpu.setU16(HUNTER_POUCH + 6, 1);
    q.frame();
    assert.equal(q.cpu.u32(QUEST + 0x10), 1, `item ${id}`);
  }
});

test("No Flash and No Traps aren't offered where the hunter's copy of the pouch isn't the save's", () => {
  const q = quest();
  for (let n = 1; n < 300; n++) {
    q.cpu.load(POUCH, [0x000a_0001, 0x0003_0000 | FLASH_BOMB, 0x0001_0000 | PITFALL]);
    q.cpu.load(HUNTER_POUCH, [0x000a_0001]);
    assert.ok(!next(q, n).some(penalty(/^No Flash|^No Traps/)));
  }
});

test("No combines: the START menu's Combine is greyed and refused; other rows and other pacts leave it", () => {
  const COMBINE = EXTERNS.rf_pact_combine_id;
  const { q } = questOffering(penalty(/^No combines/));
  take(q, penalty(/^No combines/));
  for (let k = 0; k < 5; k++) q.frame();
  assert.equal(q.menuRow(COMBINE), 0xa, "greyed");
  assert.equal(q.menuRow(COMBINE + 1), 0, "another row keeps its colour");
  assert.equal(q.menuSelect(1), 1, "refused");
  assert.equal(q.menuSelect(0), 0, "another entry opens");
  assert.equal(q.menuRun(0), 0, "another entry runs");
  q.sounds();
  assert.equal(q.menuRun(1), B.start, "Combine, open already, closes the menu");
  assert.deepEqual(q.sounds(), [21], "refused");

  // Without the pact, Combine is the game's.
  const other = questOffering((o) => !/^No combines/.test(o.penalty));
  take(other.q, (o) => !/^No combines/.test(o.penalty));
  for (let k = 0; k < 5; k++) other.q.frame();
  assert.equal(other.q.menuRow(COMBINE), 0);
  assert.equal(other.q.menuSelect(1), 0);
  assert.equal(other.q.menuRun(1), 0);
});

test("No combines isn't offered without the START menu's calls", () => {
  const q = quest(POOL, [LARGE], ANY_LEVEL, DEFAULT_DROPS, LEVEL_FN, 800, FREE_SLOT_FN, {
    ...EXTERNS,
    rf_menu_settings: 0,
  });
  assert.throws(() => questOffering(penalty(/^No combines/), 1, "hunt", q), /no offer matched/);
});
