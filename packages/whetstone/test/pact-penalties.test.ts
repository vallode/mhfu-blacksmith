import assert from "node:assert/strict";
import { test } from "node:test";
import { findSharpnessLevel } from "../src/patches/pact.js";
import { encodeDrops } from "../src/patches/pact-tables.js";
import {
  HUD,
  QUEST,
  HEADER,
  HUNTER,
  CAMP,
  REWARD_BOX,
  POUCH,
  ITEM_BOX,
  HUNTER_POUCH,
  EXTERNS,
  LARGE,
  B,
  POOL,
  ANY_LEVEL,
  setPartBreaks,
  quest,
  Quest,
  offers,
  seal,
  take,
  next,
  questOfferingIn,
  questOffering,
  penalty,
  reward,
  goals,
  jackpot,
  sharpness,
  left,
  supplyBox,
  PRTBL_SHOCK,
  TRANQ_BOMB,
  UNIT_MANAGER,
  UNITS,
  COMRADE_UNIT,
  DESPAWN,
  setDespawnFound,
} from "./pact-harness.js";

test("half the time", () => {
  const { q, time } = questOffering(penalty(/^Half the time$/));
  take(q, penalty(/^Half the time$/));
  assert.equal(q.cpu.u32(QUEST + 0x10), Math.floor(time / 2));
  assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff, "the quest file is read again next time");
  assert.deepEqual(q.frame(), [], "sealed");
});

test("one cart: the first faint takes the whole reward", () => {
  const { q } = questOffering(penalty(/^One cart/));
  take(q, penalty(/^One cart/));
  assert.equal(q.cpu.u32(QUEST + 0x18), q.cpu.u32(QUEST + 0x14));
});

test("monsters' health and attack go up once each, and attack again after rage resets it", () => {
  const { q } = questOffering(penalty(/^Monsters' attack/));
  const m = q.monster(0, 3000, 1.5);
  const list = take(q, penalty(/^Monsters' (attack|health)/));
  const hp = list.find(penalty(/health/))?.penalty.match(/\+(\d+)%/)?.[1];
  const atk = Number(list.find(penalty(/attack/))!.penalty.match(/\+(\d+)%/)![1]);
  for (let k = 0; k < 3; k++) q.frame();
  const expectHp = hp ? Math.floor((3000 * (100 + Number(hp))) / 100) : 3000;
  assert.equal(q.cpu.u16(m + 0x41e), expectHp);
  assert.equal(q.cpu.u16(m + 0x2e4), expectHp);
  assert.ok(Math.abs(q.attackOf(m) - (1.5 * (100 + atk)) / 100) < 1e-5);
  // Rage sets the multiplier again.
  const f = Buffer.alloc(4);
  f.writeFloatLE(2);
  q.cpu.setU32(m + 0x380, f.readUInt32LE());
  q.frame();
  assert.ok(Math.abs(q.attackOf(m) - (2 * (100 + atk)) / 100) < 1e-5);
  q.frame();
  assert.ok(Math.abs(q.attackOf(m) - (2 * (100 + atk)) / 100) < 1e-5, "once per change");
});

test("no supply box empties the list, keeping its end marker, and the game's copy in the save", () => {
  const { q } = questOffering(penalty(/^No supply box$/));
  // The game copies the supplies into the reward box when the quest loads.
  q.cpu.load(REWARD_BOX, [0x0002_0064, 0x000a_0065]);
  take(q, penalty(/^No supply box$/));
  assert.deepEqual(q.cpu.bytes(REWARD_BOX, 16), Buffer.alloc(16));
  assert.equal(q.cpu.u16(HEADER + 0x700), 0);
  assert.equal(q.cpu.u16(HEADER + 0x702), 500);
});

test("no supply box leaves the key items: Paw Passes, siege shot and what the quest asks for", () => {
  const { q } = questOffering(penalty(/^No supply box$/));
  // An item objective: 1 of item 205.
  q.cpu.load(HEADER + 0x28, [2, 205 | (1 << 16)]);
  // 2× 100, a Paw Pass Ticket, 10 Ballista S, 5× 101, 1× 205, 2 Limited Paw Passes, end (quest 500).
  const list = [0x0002_0064, 0x0001_039f, 0x000a_0369, 0x0005_0065, 0x0001_00cd, 0x0002_03a0];
  q.cpu.load(HEADER + 0x700, [...list, 0x01f4_0000]);
  // The game's copy, with a gap before its last two: every slot is looked at.
  q.cpu.load(REWARD_BOX, [...list.slice(0, 4), 0, 0x0001_0064, ...list.slice(4)]);
  take(q, penalty(/^No supply box$/));
  const kept = [0x0001_039f, 0x000a_0369, 0x0001_00cd, 0x0002_03a0];
  const words = (at: number, n: number) =>
    Array.from({ length: n }, (_, k) => q.cpu.u32(at + k * 4));
  assert.deepEqual(words(HEADER + 0x700, 5), [...kept, 0x01f4_0000]);
  assert.deepEqual(words(REWARD_BOX, 16), [...kept, ...Array(12).fill(0)]);
});

test("no supply box empties all 32 slots of the game's copy, a long box's last ones too", () => {
  const { q } = questOffering(penalty(/^No supply box$/));
  // 31 supplies, as the Guild's hunts have for four, then a Paw Pass Ticket.
  const list = [...Array.from({ length: 31 }, (_, k) => 0x0001_0064 + k), 0x0001_039f];
  q.cpu.load(HEADER + 0x700, [...list, 0x01f4_0000]);
  q.cpu.load(REWARD_BOX, list);
  // What follows the 32 slots in the save stays.
  q.cpu.setU32(REWARD_BOX + 32 * 4, 0x1234_5678);
  take(q, penalty(/^No supply box$/));
  const words = Array.from({ length: 33 }, (_, k) => q.cpu.u32(REWARD_BOX + k * 4));
  assert.deepEqual(words, [0x0001_039f, ...Array(31).fill(0), 0x1234_5678]);
  assert.deepEqual(
    [0, 4].map((k) => q.cpu.u32(HEADER + 0x700 + k)),
    [0x0001_039f, 0x01f4_0000],
  );
});

test("no supply box isn't offered where the box holds only key items, or key items with supplies that come later", () => {
  const q = quest();
  // A Paw Pass Ticket alone; or 2× 100 and a Ballista S on a quest whose supplies come later (SupplyCond).
  const boxes = [
    { list: [0x0001_039f, 0x01f4_0000], cond: 0, offered: false },
    { list: [0x0002_0064, 0x000a_0369, 0x01f4_0000], cond: 1, offered: false },
    { list: [0x0002_0064, 0x01f4_0000], cond: 1, offered: true },
  ];
  for (const [i, box] of boxes.entries()) {
    let seen = false;
    for (let n = 1; n < 200; n++) {
      q.setUpQuest(90000 + i * 1000 + n);
      q.cpu.load(HEADER + 0x700, box.list);
      q.cpu.setU8(HEADER + 0x46, box.cond);
      q.settle();
      if (offers(q.frame()).some((o) => o.penalty === "No supply box")) seen = true;
    }
    assert.equal(seen, box.offered, JSON.stringify(box));
  }
});
test("no supply box isn't offered in High or G Rank", () => {
  const q = quest();
  for (const rank of [2, 5]) {
    let seen = false;
    for (let n = 1; n < 200; n++) {
      q.setUpQuest(95000 + rank * 1000 + n);
      q.cpu.load(HEADER + 0x700, [0x0002_0064, 0x01f4_0000]);
      q.cpu.setU8(HEADER + 0x44, rank);
      q.settle();
      if (offers(q.frame()).some((o) => o.penalty === "No supply box")) seen = true;
    }
    assert.equal(seen, false, `rank ${rank}`);
  }
});

test("frail and weary cap the hunter's health and stamina", () => {
  const { q } = questOffering(penalty(/^Frail/));
  take(q, penalty(/^Frail|^Weary/));
  assert.equal(q.cpu.u16(HUNTER + 0x41e), 50);
  assert.equal(q.cpu.u16(HUNTER + 0x2e4), 50);
});

test("lost pouch on a quest that asks for a capture stocks the traps; on any other it doesn't", () => {
  const lost = penalty(/^Lost pouch/);
  for (const goal of [0x101, 0x1]) {
    const { q } = questOffering(lost);
    q.cpu.setU32(HEADER + 0x6c, goal);
    q.cpu.load(POUCH, [0x000a_0001]);
    q.cpu.load(HUNTER_POUCH, [0x000a_0001]);
    q.cpu.load(REWARD_BOX, [0x0002_0064]);
    take(q, lost);
    assert.deepEqual(
      supplyBox(q).map(([item]) => item),
      goal === 0x101 ? [100, PRTBL_SHOCK, TRANQ_BOMB] : [100],
    );
  }
  // The second goal slot counts too.
  const { q } = questOffering(lost);
  q.cpu.setU32(HEADER + 0x74, 0x101);
  q.cpu.load(POUCH, [0x000a_0001]);
  q.cpu.load(HUNTER_POUCH, [0x000a_0001]);
  take(q, lost);
  assert.deepEqual(
    supplyBox(q).map(([item]) => item),
    [PRTBL_SHOCK, TRANQ_BOMB],
  );
});

test("lost pouch: everything in it goes to the item box, onto its stacks first", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  const BOX = ITEM_BOX;
  // The box: 95 Potions (item 1), 99 Herbs (2), then free. The pouch: 10 Potions, 5 Herbs, 3 Antidotes (3).
  q.cpu.load(BOX, [0x005f_0001, 0x0063_0002]);
  q.cpu.load(POUCH, [0x000a_0001, 0x0005_0002, 0x0003_0003]);
  q.cpu.load(HUNTER_POUCH, [0x000a_0001, 0x0005_0002, 0x0003_0003]);
  take(q, lost);
  assert.deepEqual([...q.cpu.bytes(POUCH, 24 * 4)].filter(Boolean), [], "an empty pouch");
  assert.deepEqual([...q.cpu.bytes(HUNTER_POUCH, 24 * 4)].filter(Boolean), [], "the hunter's too");
  const box = (k: number) => [q.cpu.u16(BOX + k * 4), q.cpu.u16(BOX + k * 4 + 2)];
  assert.deepEqual(
    [box(0), box(1), box(2), box(3), box(4), box(5)],
    [
      [1, 99],
      [2, 99],
      [1, 6],
      [2, 5],
      [3, 3],
      [0, 0],
    ],
  );
});

test("lost pouch keeps what the item box has no room for, in every copy, and the item bar's copy follows", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  // A full box: 1000 slots of 99 Herbs (item 2) but one holding 95 Potions (item 1).
  q.cpu.load(
    ITEM_BOX,
    Array.from({ length: 1000 }, (_, k) => (k ? 0x0063_0002 : 0x005f_0001)),
  );
  // The pouch: 10 Potions, 5 Antidotes (3), 2 Mega Potions (4); the hunter's and the HUD's copies hold the same.
  const HUD_POUCH = HUD - 0x9a;
  const pouch = [0x000a_0001, 0x0005_0003, 0x0002_0004];
  q.cpu.load(POUCH, pouch);
  q.cpu.load(HUNTER_POUCH, pouch);
  [1, 10, 3, 5, 4, 2].forEach((v, k) => q.cpu.setU16(HUD_POUCH + k * 2, v));
  take(q, lost);
  // 4 Potions fit onto the stack of 95; 6 Potions, the Antidotes and the Mega Potions stay.
  assert.deepEqual([q.cpu.u16(ITEM_BOX), q.cpu.u16(ITEM_BOX + 2)], [1, 99]);
  const left = [0x0006_0001, 0x0005_0003, 0x0002_0004, 0];
  for (const at of [POUCH, HUNTER_POUCH]) {
    assert.deepEqual(
      [0, 1, 2, 3].map((k) => q.cpu.u32(at + k * 4)),
      left,
      at.toString(16),
    );
  }
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((k) => q.cpu.u16(HUD_POUCH + k * 2)),
    [1, 6, 3, 5, 4, 2, 0],
  );
});

test("lost pouch leaves memory before the HUD alone where too few slots match to trust it", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  // One Potion stack: the same words before the HUD could be anything's.
  const HUD_POUCH = HUD - 0x9a;
  [1, 10].forEach((v, k) => q.cpu.setU16(HUD_POUCH + k * 2, v));
  take(q, lost);
  assert.deepEqual([q.cpu.u16(HUD_POUCH), q.cpu.u16(HUD_POUCH + 2)], [1, 10]);
  assert.equal(q.cpu.u32(HUNTER_POUCH), 0, "the hunter's copy is emptied");
});

test("lost pouch isn't offered where the hunter's copy differs or the pouch is empty", () => {
  const lost = penalty(/^Lost pouch/);
  // Fate's Favour: a jackpot every window.
  for (const pouch of [[0x0005_0001], [0]]) {
    const r = quest();
    r.perks(1 << 4);
    r.cpu.load(POUCH, pouch);
    r.cpu.load(HUNTER_POUCH, [pouch[0] ? 0x000a_0001 : 0]);
    for (let n = 1; n < 60; n++) assert.ok(!next(r, n).some(lost));
  }
});

test("lost pouch whose pouch changed before the seal: nothing is moved, and nothing paid", () => {
  const lost = penalty(/^Lost pouch/);
  const { q } = questOffering(lost);
  // An item used as the window opened: the hunter's copy has one Potion fewer than the save's.
  q.cpu.load(HUNTER_POUCH, [0x0009_0001]);
  take(q, lost);
  assert.equal(q.cpu.u32(POUCH), 0x000a_0001);
  assert.equal(q.cpu.u32(HUNTER_POUCH), 0x0009_0001);
  assert.equal(q.cpu.u32(ITEM_BOX), 0);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900, "the quest's own zenny");
  q.complete();
  assert.equal(q.cpu.u32(REWARD_BOX), 0, "and no item");
});

const BLADE = /^(Dull blade|Brittle blade|Broken blade)/;

/** A quest for a Blademaster (melee weapon kind 5), its offers until one matches. */
function bladeQuestOffering(wanted: (o: { penalty: string; reward: string }) => boolean) {
  const q = quest();
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  return questOfferingIn(q, wanted).q;
}

test("blade pacts only for a Blademaster, and only where the level function was found", () => {
  const gunner = quest();
  const found = new Set<string>();
  for (let n = 1; n < 200; n++) {
    for (const o of next(gunner, n))
      assert.doesNotMatch(o.penalty, BLADE, "a gunner has no sharpness");
  }
  const missing = quest(POOL, [LARGE], ANY_LEVEL, encodeDrops([]), null);
  missing.cpu.setU8(HUNTER + 0x4e9, 5);
  for (let n = 1; n < 200; n++) {
    for (const o of next(missing, n)) assert.doesNotMatch(o.penalty, BLADE);
  }
  const q = quest();
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  for (let n = 1; n < 900; n++) {
    const list = next(q, n);
    for (const o of list) {
      const name = BLADE.exec(o.penalty)?.[1];
      if (name) found.add(name);
    }
    // One sharpness pact a window: Dull and Brittle share a group, and Broken leaves both out.
    assert.ok(list.filter(penalty(BLADE)).length <= 1, list.map((o) => o.penalty).join(", "));
  }
  assert.deepEqual([...found].sort(), ["Brittle blade", "Broken blade", "Dull blade"]);
});

test("dull blade: the bar ends a colour lower, and a whetstone sharpens only to there", () => {
  const q = bladeQuestOffering(penalty(/^Dull blade/));
  take(q, penalty(/^Dull blade/));
  assert.deepEqual(sharpness(q), [250, 250], "the top of blue, under white");
  q.cpu.setU16(HUNTER + 0x10f2, 120); // worn to yellow, then a whetstone
  q.frame();
  assert.equal(sharpness(q)[0], 120);
  q.cpu.setU16(HUNTER + 0x10f2, 250);
  q.frame();
  assert.equal(sharpness(q)[0], 250);
  // A cart: the game refills the bar to its full length; it's held again.
  q.cpu.setU16(HUNTER + 0x60c, 300);
  q.cpu.setU16(HUNTER + 0x10f2, 300);
  q.frame();
  assert.deepEqual(sharpness(q), [250, 250]);
});

test("brittle blade: hits wear it twice as fast, a whetstone sharpens as ever", () => {
  const q = bladeQuestOffering(penalty(/^Brittle blade/));
  take(q, penalty(/^Brittle blade/));
  assert.deepEqual(sharpness(q), [300, 300]);
  q.cpu.setU16(HUNTER + 0x10f2, 290); // a hit took 10
  q.frame();
  assert.equal(sharpness(q)[0], 280);
  q.frame();
  assert.equal(sharpness(q)[0], 280, "once");
  q.cpu.setU16(HUNTER + 0x10f2, 300); // a whetstone
  q.frame();
  assert.equal(sharpness(q)[0], 300);
  q.cpu.setU16(HUNTER + 0x10f2, 140); // a hit took 160: twice is more than is left
  q.frame();
  assert.equal(sharpness(q)[0], 0, "never below nothing");
});

test("broken blade: a jackpot, sharpness held at red", () => {
  const broken = penalty(/^Broken blade: red sharpness$/);
  const q = bladeQuestOffering(broken);
  const list = take(q, broken);
  assert.equal(list.findIndex(broken), 2, "the last pact");
  assert.equal(list[2]!.reward, "Dragonite Ore x10 +30000z", "as much as Glass");
  assert.ok(!list.slice(0, 2).some(penalty(/^(Dull|Brittle) blade/)));
  assert.deepEqual(sharpness(q), [50, 50]);
  q.cpu.setU16(HUNTER + 0x10f2, 300);
  q.frame();
  assert.equal(sharpness(q)[0], 50);
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + 30000);
});

/** level(hunter, sharpness) as the EU and FUC EBOOTs have it (EU 0x088DAB94, FUC 0x088DD4DC). */
const LEVEL_EU = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x908304e9, 0x24020005, 0x00a08021, 0x10620003,
  0x00808821, 0x10000022, 0x00001021, 0x3c0208a6, 0x8c442c54, 0x0e21733a, 0x262504e8, 0x304200ff,
  0x00022880, 0x3c020898, 0x2442923c, 0x00451021, 0x962304ea, 0x8c460000, 0x7c102620, 0x00031040,
  0x00431021, 0x000218c0, 0x3c020896, 0x24429fd4, 0x00431021, 0x90450000, 0x000518c0, 0x00651823,
  0x00031840, 0x00001021, 0x00c32821, 0x84a30000, 0x0064082a, 0x10200006, 0x00000000, 0x24420001,
  0x304200ff, 0x28430007, 0x1460fff8, 0x24a50002, 0x8fbf000c, 0x8fb10008, 0x8fb00004, 0x03e00008,
];

/** FUC's differs only in the addresses it loads (the item and sharpness tables, a call). */
const LEVEL_FUC = LEVEL_EU.map(
  (w, k) =>
    ({
      12: 0x8c44dd24,
      13: 0x0e217338,
      17: 0x3c020897,
      18: 0x24426738,
      26: 0x3c020895,
      27: 0x244274d0,
    })[k] ?? w,
);

test("the sharpness level function is found by its code, on EU and FUC alike", () => {
  const segment = { offset: 0, vaddr: 0x08804000, size: 0x400 };
  const eboot = (...copies: [number, number[]][]) => {
    const buf = Buffer.alloc(segment.size);
    for (const [at, words] of copies)
      words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
    return buf;
  };
  assert.equal(findSharpnessLevel(eboot([0x100, LEVEL_EU]), segment), 0x08804100);
  assert.equal(findSharpnessLevel(eboot([0x40, LEVEL_FUC]), segment), 0x08804040);
  assert.equal(
    findSharpnessLevel(eboot([0x40, LEVEL_EU], [0x200, LEVEL_FUC]), segment),
    null,
    "two",
  );
  // The fields the blade pacts rest on: the weapon's kind, melee's 5, its ID.
  for (const [k, w] of [
    [4, 0x908304e8],
    [5, 0x24020006],
    [20, 0x962304ec],
  ] as const) {
    const changed = LEVEL_EU.map((x, j) => (j === k ? w : x));
    assert.equal(findSharpnessLevel(eboot([0x100, changed]), segment), null, `word ${k}`);
  }
});

test("dull blade only where the best colour is a fair share of the bar; none on an all-red one", () => {
  const sliver = quest();
  sliver.cpu.setU8(HUNTER + 0x4e9, 5);
  sliver.cpu.setU16(HUNTER + 0x60c, 260); // white is 250 to 260: a sliver
  const seen = new Set<string>();
  for (let n = 1; n < 300; n++) {
    for (const o of next(sliver, n)) {
      assert.doesNotMatch(o.penalty, /^Dull blade/);
      if (/^Brittle blade/.test(o.penalty)) seen.add(o.penalty);
    }
  }
  assert.equal(seen.size, 1, "Brittle still is");
  const red = quest();
  red.cpu.setU8(HUNTER + 0x4e9, 5);
  red.cpu.setU16(HUNTER + 0x60c, 40); // all red
  for (let n = 1; n < 300; n++) {
    for (const o of next(red, n)) assert.doesNotMatch(o.penalty, BLADE);
  }
});

test("a blade pact the hunter can't be read for at its seal holds, and takes once it can be", () => {
  const brittleZenny = (o: { penalty: string; reward: string }) =>
    /^Brittle blade/.test(o.penalty) && /^Zenny/.test(o.reward);
  const q = bladeQuestOffering(brittleZenny);
  const list = offers(q.frame());
  list.forEach((o, k) => {
    if (k > 0) q.press(B.right);
    if (brittleZenny(o)) q.press(B.cross);
  });
  q.cpu.setU32(HUD + 0x530, 0); // the HUD's hunter, gone for the seal
  seal(q);
  q.frame();
  q.cpu.setU32(HUD + 0x530, HUNTER);
  q.frame(); // the first frame it can be read
  assert.ok(q.cpu.u32(QUEST + 0x14) > 900, "its zenny");
  q.cpu.setU16(HUNTER + 0x10f2, 290);
  q.frame();
  assert.equal(sharpness(q)[0], 280, "and double wear");
});

const HUNTED = /^Hunted/;

test("Hunted is only offered where a monster can follow", () => {
  const never = (q: Quest) => {
    for (let n = 1; n < 60; n++) assert.ok(!next(q, n).some(penalty(HUNTED)));
  };
  never(quest());
  const arena = quest();
  arena.roam(2);
  never(arena);
});

test("Hunted keeps a monster on the hunter, and out of Base Camp", () => {
  const q = quest();
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const m = q.monster(0, 3000, 1.5);
  const chunk = EXTERNS.rf_em_chunks + LARGE * 0x1d0;
  q.cpu.setU16(chunk + 0x146, 1800);
  q.cpu.setU16(chunk + 0x148, 900);
  q.cpu.setU16(HUNTER + 0x29a, CAMP);
  q.cpu.setU16(m + 0x29a, CAMP + 1);
  q.cpu.setU16(m + 0x550, 500);
  take(q, penalty(HUNTED));
  q.frame();
  assert.equal(q.cpu.u8(m + 0x503), 0, "the hunter is in camp");
  assert.equal(q.cpu.u16(m + 0x550), 500);

  // Out of camp: it knows, and leaves for them.
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x506, 3);
  q.cpu.setU16(m + 0x504, CAMP + 3);
  q.cpu.setU8(m + 0x298, 1);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x4b9), 1);
  assert.equal(q.cpu.u16(m + 0x4be), 900);
  assert.equal(q.cpu.u8(m + 0x503), 1);
  assert.equal(q.cpu.u16(m + 0x514), 1800);
  assert.equal(q.cpu.u16(m + 0x550), 0);
  for (const at of [0x504, 0x508, 0x2e0]) assert.equal(q.cpu.u16(m + at), CAMP + 2);
  assert.equal(q.cpu.u16(m + 0x540), 0xffff);
  assert.equal(q.cpu.u8(m + 0x769), 84);

  assert.equal(q.cpu.u8(m + 0x53d), 0xff, "no call to move on while it's after them");

  // With them: it stays, whatever call to move on the game made (Bulldrome out of its areas, limping).
  q.cpu.setU16(m + 0x29a, CAMP + 2);
  q.cpu.setU8(m + 0x544, 1);
  q.cpu.setU8(m + 0x545, 1);
  q.cpu.setU8(m + 0x53d, 0x80);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 900);
  assert.deepEqual([q.cpu.u8(m + 0x544), q.cpu.u8(m + 0x545), q.cpu.u8(m + 0x53d)], [0, 0, 0xff]);

  // Between areas: still held, until the hunter is in the next.
  q.cpu.setU16(HUNTER + 0x29a, 0xffff);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0xff, "the hunter between areas");
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);

  // Back in camp: the calls are the game's again.
  q.cpu.setU16(HUNTER + 0x29a, CAMP);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0);
  q.cpu.setU8(m + 0x544, 1);
  q.cpu.setU8(m + 0x53d, 0x80);
  q.frame();
  assert.deepEqual(
    [q.cpu.u8(m + 0x544), q.cpu.u8(m + 0x53d)],
    [1, 0x80],
    "a call of the game's own stands",
  );
});

test("Hunted gives a monster's calls to move on back once it's down, or the quest is over", () => {
  const q = quest();
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const down = q.monster(0, 3000, 1.5);
  const other = q.monster(1, 3000, 1.5);
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  for (const m of [down, other]) q.cpu.setU16(m + 0x29a, CAMP + 2);
  take(q, penalty(HUNTED));
  q.frame();
  for (const m of [down, other]) assert.equal(q.cpu.u8(m + 0x53d), 0xff, "after the hunter");

  q.cpu.setU16(down + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u8(down + 0x53d), 0, "down");
  assert.equal(q.cpu.u8(other + 0x53d), 0xff, "the other still after them");

  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(q.cpu.u8(other + 0x53d), 0, "the quest over");
});

const UNSEEN = /^Unseen/;

/** A delivery with a large monster about, on a map to go round it. */
function sneakQuest(q: Quest, n: number) {
  q.setUpQuest(90000 + n, 1, "delivery");
  q.cpu.setU32(HEADER + 0x14, 0x600);
  q.cpu.setU16(HEADER + 0x600, 1);
  q.cpu.setU32(HEADER + 0x60c, 0x640);
  q.cpu.setU16(HEADER + 0x640, LARGE);
  q.cpu.setU16(HEADER + 0x640 + 60, 0xffff);
  q.settle();
  return offers(q.frame());
}

test("Unseen fails the quest once a large monster is engaged with the hunter", () => {
  const q = quest();
  q.roam();
  for (let n = 1; n < 40; n++) assert.ok(!next(q, n).some(penalty(UNSEEN)), "not on a hunt");
  let n = 100;
  let list = sneakQuest(q, n);
  while (!list.some(penalty(UNSEEN))) {
    assert.ok(n < 300, "offered on a delivery");
    list = sneakQuest(q, ++n);
  }
  assert.ok(!list.some(penalty(/^Hunted|^Monsters'|^Capture/)));
  const m = q.monster(0, 3000, 1.5);
  take(q, penalty(UNSEEN));
  const time = q.cpu.u32(QUEST + 0x10);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), time, "unnoticed: the clock as it was");
  q.cpu.setU8(m + 0x503, 1);
  const lines = q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
  assert.ok(lines.some((l) => /You were noticed/.test(l)));
});
const FRENZY_RAGE = HEADER + 0x700;
/** A hunt of the large monster with rage parameters (threshold 1000), offering a Frenzied of `weight`. */
function frenzyQuest(weight: 2 | 3, enraged = false) {
  const q = quest();
  q.cpu.setU32(EXTERNS.rf_em_chunks + LARGE * 0x1d0 + 0x1ac, FRENZY_RAGE);
  const tier = weight === 3 ? /^Frenzied: rage comes at once/ : /^Frenzied: rage comes sooner/;
  questOffering(penalty(tier), weight, "hunt", q);
  q.cpu.setU16(FRENZY_RAGE, 1000); // the quest's header memory, after it was written
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU16(m + 0x570, 1000);
  if (enraged) {
    q.cpu.setU32(m + 0x638, q.cpu.u32(m + 0x638) | 0x20);
    q.cpu.setU16(m + 0x56c, 900);
  }
  take(q, penalty(tier));
  return { q, m };
}

for (const [weight, needs, longer] of [
  [2, 500, 1350],
  [3, 250, 1800],
] as const) {
  test(`Frenzied (weight ${weight}) cuts the rage threshold once and stretches a rage as it starts`, () => {
    const { q, m } = frenzyQuest(weight);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x570), needs);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x570), needs, "cut once");
    q.cpu.setU32(m + 0x638, q.cpu.u32(m + 0x638) | 0x20);
    q.cpu.setU16(m + 0x56c, 900);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x56c), longer);
    q.frame();
    assert.equal(q.cpu.u16(m + 0x56c), longer, "stretched once");
  });
}

test("Frenzied lowers a threshold an elite already cut, never raises it", () => {
  const { q, m } = frenzyQuest(2);
  q.cpu.setU16(m + 0x570, 600);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x570), 500);
  q.cpu.setU16(m + 0x570, 300);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x570), 300);
});

test("Frenzied leaves a rage already under way when first seen, and a dead monster, alone", () => {
  const { q, m } = frenzyQuest(3, true);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x56c), 900);
  const dead = frenzyQuest(3);
  dead.q.cpu.setU16(dead.m + 0x2e4, 0);
  dead.q.cpu.setU16(dead.m + 0x570, 1000);
  dead.q.frame();
  assert.equal(dead.q.cpu.u16(dead.m + 0x570), 1000);
});

test("Frenzied isn't offered where no large monster enrages", () => {
  const q = quest();
  for (let n = 1; n < 300; n++) assert.ok(!next(q, n).some(penalty(/^Frenzied/)));
});

test("Hunted leaves off after a while apart, until the hunter changes area", () => {
  const q = quest();
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x29a, CAMP + 1);
  take(q, penalty(HUNTED));
  for (let k = 0; k < 2700; k++) q.frame(0, false);
  q.cpu.setU16(m + 0x550, 500);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 500, "given up");
  assert.equal(q.cpu.u8(m + 0x53d), 0, "its calls to move on given back");
  q.cpu.setU16(HUNTER + 0x29a, 0xffff);
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0, "not held again while the hunter is between areas");
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 500, "still given up in the same area");
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 3);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 0, "after them again");
});

test("Hunted goes after a new monster in a given-up one's slot, even if it shows up between areas", () => {
  const q = quest();
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x29a, CAMP + 1);
  take(q, penalty(HUNTED));
  for (let k = 0; k <= 2700; k++) q.frame(0, false);
  // Slain, and another comes into its slot while the hunter is between areas.
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, 0xffff);
  q.cpu.setU16(m + 0x2e4, 3000);
  q.frame();
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x550, 500);
  q.frame();
  assert.equal(q.cpu.u16(m + 0x550), 0, "after them, not given up");
  assert.equal(q.cpu.u8(m + 0x53d), 0xff);
});

test("Hunted gives a captured monster's calls to move on back", () => {
  const RF_QUEST = 0x08a62c7c;
  const SPAWN_RECORD = 0x0886dd3c;
  const RECORD = 0x09f80000;
  // The capture code's externs, as monster-hp.c finds them.
  const capture = { rf_quest: RF_QUEST, rf_spawn_record: SPAWN_RECORD };
  const externs = { ...EXTERNS, ...capture };
  const q = quest(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    externs,
  );
  q.cpu.setU32(RF_QUEST, QUEST);
  q.cpu.native.set(SPAWN_RECORD, () => RECORD);
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU16(HUNTER + 0x29a, CAMP + 2);
  q.cpu.setU16(m + 0x29a, CAMP + 2);
  take(q, penalty(HUNTED));
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0xff, "after the hunter");
  q.cpu.setU16(RECORD + 0x2e, 8); // captured: it keeps its health
  q.frame();
  assert.equal(q.cpu.u8(m + 0x53d), 0, "captured");
});

test("Unseen waits for the sealing to end before it fails the quest", () => {
  const q = quest();
  q.roam();
  let n = 100;
  while (!sneakQuest(q, n).some(penalty(UNSEEN))) assert.ok(++n < 300);
  const m = q.monster(0, 3000, 1.5);
  const list = offers(q.frame());
  list.forEach((o, k) => {
    if (k > 0) q.press(B.right);
    if (UNSEEN.test(o.penalty)) q.press(B.cross);
  });
  q.cpu.setU8(m + 0x503, 1);
  const time = q.cpu.u32(QUEST + 0x10);
  seal(q);
  assert.equal(q.cpu.u32(QUEST + 0x10), time, "sealing: the clock held, the pact not yet broken");
  assert.ok(!q.frame().some((l) => /You were noticed/.test(l)));
  // Once the cards are gone it breaks, and the clock stays run down.
  for (let k = 0; k < 100; k++) q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
});

const BREAK = /^Break/;

/** A hunt of one monster whose head (part 6) breaks on its second flinch, 300 damage each. */
function breakQuest(q: Quest, n: number, hp: number) {
  q.setUpQuest(90000 + n);
  // The quest object's goals: a hunt of one, which alone completes it.
  for (const at of [0x728, 0x738]) q.cpu.load(QUEST + at, [0x11, LARGE | (1 << 16), 0, 0]);
  q.cpu.setU8(QUEST + 0x67c, 1);
  q.cpu.setU8(QUEST + 0x5c2 + LARGE, 0);
  const m = q.monster(0, hp, 1.5);
  q.cpu.setU16(m + 0x580 + 6 * 8, 300);
  q.settle();
  return { m, list: offers(q.frame()) };
}

function breaking(hp: number) {
  setPartBreaks([{ emId: LARGE, bit: 1, flinches: 2, all: false, parts: [6], name: "head" }]);
  const q = quest();
  setPartBreaks([]);
  let n = 1;
  let at = breakQuest(q, n, hp);
  while (!at.list.some(penalty(BREAK))) {
    assert.ok(++n < 300, "offered");
    at = breakQuest(q, n, hp);
  }
  return { q, ...at };
}

test("Break adds the part as a goal and takes health off, and the part broken keeps the quest", () => {
  const { q, m, list } = breaking(3000);
  assert.equal(list.find(penalty(BREAK))!.penalty, "Break head or fail, -25% HP");
  assert.ok(!list.some(penalty(/^Monsters' health/)));
  take(q, penalty(BREAK));
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x730), 0x4014);
  assert.equal(q.cpu.u32(QUEST + 0x734), LARGE | (1 << 16));
  assert.equal(q.cpu.u32(QUEST + 0x740), 0x4014);
  assert.equal(q.cpu.u8(QUEST + 0x67c), 2);
  assert.equal(q.cpu.u16(m + 0x41e), 2250);
  assert.equal(q.cpu.u16(m + 0x2e4), 2250);
  const time = q.cpu.u32(QUEST + 0x10);
  q.cpu.setU8(QUEST + 0x5c2 + LARGE, 2);
  q.cpu.setU16(m + 0x2e4, 0);
  for (let k = 0; k < 60; k++) q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), time);
});

test("Break fails the quest when its monster falls with the part whole", () => {
  const { q, m } = breaking(3000);
  take(q, penalty(BREAK));
  q.frame();
  const time = q.cpu.u32(QUEST + 0x10);
  q.cpu.setU16(m + 0x2e4, 0);
  q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), time, "a moment's grace");
  let lines: string[] = [];
  for (let k = 0; k < 30; k++) lines = q.frame();
  assert.ok(
    lines.some((l) => /fell unbroken/.test(l)),
    "said while the HUD is up",
  );
  assert.equal(q.cpu.u32(QUEST + 0x10), time);
  for (let k = 0; k < 70; k++) q.frame();
  assert.equal(q.cpu.u32(QUEST + 0x10), 1);
});

test("Break takes only the health its part can spare, and isn't offered without room", () => {
  const { q, m } = breaking(1300);
  take(q, penalty(BREAK));
  q.frame();
  assert.equal(q.cpu.u16(m + 0x41e), 1209, "7%: the part's 600 stays within half");
  setPartBreaks([{ emId: LARGE, bit: 1, flinches: 2, all: false, parts: [6], name: "head" }]);
  const small = quest();
  setPartBreaks([]);
  for (let n = 1; n < 100; n++) assert.ok(!breakQuest(small, n, 1199).list.some(penalty(BREAK)));
});

test("Solo: offered with a Comrade along, and takes its unit out of the table", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  // No Comrade in unit slot 1: never offered.
  for (let n = 1; n < 150; n++) assert.ok(!next(q, n, 1, "hunt").some(solo));
  // Not a Comrade's unit (type 12): nor.
  const slot = UNIT_MANAGER + 0x10;
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(slot, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 5);
  for (let n = 1; n < 150; n++) assert.ok(!next(q, n, 1, "hunt").some(solo));
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  assert.equal(q.cpu.u32(slot), COMRADE_UNIT, "offering it leaves the Comrade be");
  const list = take(q, solo);
  assert.equal(list.find(solo)!.penalty, "Solo: your Comrade stays home");
  q.frame();
  assert.equal(q.cpu.u32(slot), 0, "the Comrade's slot is empty once sealed");
  // It follows the hunter on its own list, so it is kept far off, each frame.
  const bits = (f: number) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(f);
    return b.readUInt32LE();
  };
  q.cpu.setU32(COMRADE_UNIT + 0x200, bits(5));
  q.frame();
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x200), bits(30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x204), bits(-30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x208), bits(30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x40), bits(30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x44), bits(-30000));
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x210), bits(30000));
  assert.equal(q.cpu.u32(UNIT_MANAGER + 0xc), HUNTER, "the hunter's stays");
  // Another call of hook 8's leaves it benched.
  assert.equal(q.call(DESPAWN + 4, UNIT_MANAGER), false);
  assert.equal(q.cpu.u32(slot), 0);
  // The quest end's despawn reads slot 1's unit with no test: it's put back first.
  assert.equal(q.call(DESPAWN, UNIT_MANAGER), false, "the game's despawn still runs");
  assert.equal(q.cpu.u32(slot), COMRADE_UNIT);
  // And no longer kept far off, nor put back again.
  q.cpu.setU32(COMRADE_UNIT + 0x200, bits(5));
  q.cpu.setU32(slot, 0);
  q.frame();
  q.call(DESPAWN, UNIT_MANAGER);
  assert.equal(q.cpu.u32(COMRADE_UNIT + 0x200), bits(5));
  assert.equal(q.cpu.u32(slot), 0);
});

test("Solo's despawn call puts back no unit when none was benched, nor over one in the slot", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  const slot = UNIT_MANAGER + 0x10;
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(slot, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  // Not taken: nothing benched, the slot as it is.
  seal(q);
  q.frame();
  q.cpu.setU32(slot, 0);
  q.call(DESPAWN, UNIT_MANAGER);
  assert.equal(q.cpu.u32(slot), 0, "nothing benched");
  // Taken, then the slot holds another unit by the quest's end: that one stays.
  q.cpu.setU32(slot, COMRADE_UNIT);
  while (!next(q, ++n, 1, "hunt").some(solo)) assert.ok(n < 800, "offered again");
  take(q, solo);
  q.frame();
  assert.equal(q.cpu.u32(slot), 0);
  q.cpu.setU32(slot, COMRADE_UNIT + 0x2000);
  q.call(DESPAWN, UNIT_MANAGER);
  assert.equal(q.cpu.u32(slot), COMRADE_UNIT + 0x2000);
  // The unit manager gone by then: benched is forgotten, nothing written.
  q.cpu.setU32(slot, COMRADE_UNIT);
  while (!next(q, ++n, 1, "hunt").some(solo)) assert.ok(n < 1200, "offered a third time");
  take(q, solo);
  q.frame();
  q.cpu.setU32(UNITS, 0);
  q.call(DESPAWN, UNIT_MANAGER);
  q.cpu.setU32(UNITS, UNIT_MANAGER);
  q.call(DESPAWN, UNIT_MANAGER);
  assert.equal(q.cpu.u32(slot), 0, "forgotten, not put back later");
});

test("Solo leaves the Comrade where it is when the pact isn't taken", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  const slot = UNIT_MANAGER + 0x10;
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(slot, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  seal(q);
  q.frame();
  assert.equal(q.cpu.u32(slot), COMRADE_UNIT);
});

test("Solo benches a second Comrade too, and isn't offered without the unit manager", () => {
  const solo = penalty(/^Solo/);
  const q = quest();
  const slots = [UNIT_MANAGER + 0x10, UNIT_MANAGER + 0x14];
  const units = [COMRADE_UNIT, COMRADE_UNIT + 0x1000];
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  for (const [k, u] of units.entries()) {
    q.cpu.setU32(slots[k]!, u);
    q.cpu.setU32(u + 0x1e8, 12);
  }
  let n = 1;
  while (!next(q, n, 1, "hunt").some(solo)) assert.ok(++n < 400, "offered");
  take(q, solo);
  q.frame();
  for (const s of slots) assert.equal(q.cpu.u32(s), 0);
  assert.equal(q.cpu.u32(UNIT_MANAGER + 0xc), HUNTER);
  // The quest end's despawn: both go back, each in its own slot.
  q.call(DESPAWN, UNIT_MANAGER);
  for (const [k, s] of slots.entries()) assert.equal(q.cpu.u32(s), units[k]);
  // A manager pointer that isn't an address: no Comrade found, so never offered.
  const none = quest();
  none.cpu.setU32(UNITS, 0);
  for (let m = 1; m < 150; m++) assert.ok(!next(none, m, 1, "hunt").some(solo));
});

test("Solo isn't offered where the quest end's despawn wasn't found", () => {
  setDespawnFound(false);
  try {
    const solo = penalty(/^Solo/);
    const q = quest();
    q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
    q.cpu.setU32(UNIT_MANAGER + 0x10, COMRADE_UNIT);
    q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
    for (let n = 1; n < 400; n++) assert.ok(!next(q, n, 1, "hunt").some(solo));
  } finally {
    setDespawnFound(true);
  }
});
