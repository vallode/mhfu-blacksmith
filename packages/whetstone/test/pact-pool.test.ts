import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readRawData } from "game-data";
import { codeSegment } from "../src/patches/mips.js";
import {
  findFreeSlot,
  findSharpnessLevel,
  pieceKey,
  pieceMaterials,
  readPactPool,
  slaysSmall,
} from "../src/patches/pact.js";
import {
  GATHERED,
  LAST,
  OWN,
  bossParts,
  demandCaps,
  mainParts,
  pactLevels,
  pactPool,
  POOL_BANDS,
  RANK_PIECES,
  readItemValues,
  scarceCaps,
  tiedItems,
  trainingTokens,
  type PactPool,
  type PactQuest,
} from "../src/patches/pact-pool.js";
import {
  encodeDrops,
  encodePactPool,
  encodePieceMaterials,
  packNames,
  encodeTokens,
} from "../src/patches/pact-tables.js";
import {
  EQUIPMENT_ICON_SIGNATURE,
  FILL_SIGNATURE,
  findTextExterns,
  ITEM_ICON_SIGNATURE,
  ITEM_ICON_SIGNATURE_AT,
  TEXT_SETTERS,
  WINDOW_SIGNATURE,
} from "../src/patches/hud-text.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { inAll } from "../src/game/monster-rewards.js";
import { Edits } from "../src/edits.js";
import {
  ACCOUNT_ITEM_BIT,
  ACCOUNT_ITEMS,
  FLAGS_FIELD,
  STACK_FIELD,
  findItemTable,
} from "../src/game/item-table.js";
import { ITEM_ENTRY_SIZE } from "mhfu-extract/src/tables/offsets.js";
import { openDisc, realDisc } from "./real-discs.js";
import {
  HUD,
  QUEST,
  HEADER,
  HUNTER,
  PAD,
  REWARD_BOX,
  EQUIPMENT_BOX,
  EXTERNS,
  FREE_SLOT_FN,
  PAUSE,
  FREE_SLOT_EU,
  LARGE,
  LEVEL_FN,
  B,
  POOL,
  DEFAULT_DROPS,
  ANY_LEVEL,
  quest,
  type Quest,
  offers,
  seal,
  take,
  closeWindow,
  next,
} from "./pact-harness.js";
import {
  questOfferingIn,
  questOffering,
  penalty,
  reward,
  slay,
  tally,
  glass,
  JACKPOT,
  COIN_ITEM,
  TIED_POOL,
  TIGREX_DROPS,
  PERK,
} from "./pact-helpers.js";

const DATA = fileURLToPath(new URL("../../../data", import.meta.url));

/** A quest over a box of `boxSlots`, searched by the game's routine, or by the blob where it's null. */
const boxQuest = (boxSlots = 800, freeSlotFn: number | null = FREE_SLOT_FN) =>
  quest(POOL, [LARGE], ANY_LEVEL, DEFAULT_DROPS, LEVEL_FN, boxSlots, freeSlotFn);
const fillBox = (q: Quest, full: number) => {
  for (let s = 0; s < full; s++) q.cpu.setU32(EQUIPMENT_BOX + s * 12, 0x00030501);
};

/**
 * Takes the Bone Kris, then completes the quest with the box's first `full`
 * slots taken (after the offers, which a full box wouldn't make).
 */
function payKris(full: number, box = boxQuest()) {
  const { q } = questOffering(reward(/^Bone Kris$/), 1, "hunt", box);
  fillBox(q, full);
  take(q, reward(/^Bone Kris$/));
  // The whole of the largest box, and the item box's first bytes past it.
  const bytes = () => [...q.cpu.bytes(EQUIPMENT_BOX, 1000 * 12 + 24)];
  const before = bytes();
  q.complete();
  return { before, after: bytes(), slot: (s: number) => bytes().slice(s * 12, s * 12 + 4) };
}

test("an equipment reward goes past slot 400, as far as the hunter's box does", () => {
  const kris = [1, 5, 40, 0];
  assert.deepEqual(payKris(400).slot(400), kris);
  assert.deepEqual(payKris(799).slot(799), kris);
  assert.deepEqual(payKris(999, boxQuest(1000)).slot(999), kris);
});

test("with the box full, an equipment reward isn't paid and nothing is overwritten", () => {
  const { before, after } = payKris(800);
  assert.deepEqual(after, before);
});

test("where the game's routine isn't found, the first 800 slots are searched", () => {
  assert.deepEqual(payKris(400, boxQuest(1000, null)).slot(400), [1, 5, 40, 0]);
  const { before, after } = payKris(800, boxQuest(1000, null));
  assert.deepEqual(after, before);
});

test("equipment is offered only while the box has room for it", () => {
  for (const freeSlotFn of [FREE_SLOT_FN, null]) {
    const q = boxQuest(800, freeSlotFn);
    fillBox(q, 800);
    const before = [...q.cpu.bytes(EQUIPMENT_BOX, 800 * 12)];
    for (let n = 1; n < 300; n++) {
      for (const o of next(q, n)) assert.doesNotMatch(o.reward, /^Bone Kris$/);
    }
    // One slot free: offered again, and looking for room leaves the box as it was.
    q.cpu.setU32(EQUIPMENT_BOX + 799 * 12, 0);
    let offered = false;
    for (let n = 300; n < 2000 && !offered; n++) offered = next(q, n).some(reward(/^Bone Kris$/));
    assert.ok(offered);
    assert.deepEqual([...q.cpu.bytes(EQUIPMENT_BOX, 799 * 12)], before.slice(0, 799 * 12));
    assert.equal(q.cpu.u32(EQUIPMENT_BOX + 799 * 12), 0);
  }
});

test("each of a rank's owned pieces is found among many, whatever its type", () => {
  const pieces = [0, 4, 5, 6].flatMap((type) =>
    Array.from({ length: 75 }, (_, k) => ({
      ...POOL[0]![3]![0]!,
      type,
      id: 3 + k * 7,
      name: `Piece ${type}-${k + 100}`,
      materials: [202],
    })),
  );
  const pool: PactPool = [[[], [], [], pieces], POOL[1]!, POOL[2]!];
  const q = quest(pool);
  q.perks(PERK.armory);
  const left = [0, 149, 299]; // the first, one between and the last
  pieces.forEach((e, k) => {
    if (left.includes(k)) return;
    q.cpu.setU32(EQUIPMENT_BOX + k * 12, 1 | (e.type << 8) | (e.id << 16));
  });
  const seen = { new: 0, had: 0 };
  for (let n = 1; n <= 400; n++) {
    q.setUpQuest(90000 + n);
    q.settle();
    for (const o of offers(q.frame())) {
      const at = pieces.findIndex((e) => o.reward.startsWith(e.name) && !JACKPOT.test(o.penalty));
      if (at >= 0) seen[left.includes(at) ? "new" : "had"]++;
    }
  }
  assert.ok(seen.new > 20 && seen.had < seen.new / 3, JSON.stringify(seen));
});

test("a piece the hunter already has comes up far less than a new one", () => {
  const kris = POOL[0]![3]![0]!;
  const two: PactPool = [
    [[], [], [], [kris, { ...kris, id: 0x129, name: "Bone Axe" }]],
    POOL[1]!,
    POOL[2]!,
  ];
  /** How often 500 windows offer each piece. */
  const count = (slots: [at: number, slot: number][]) => {
    const q = quest(two);
    q.perks(PERK.armory);
    for (const [at, slot] of slots) q.cpu.setU32(EQUIPMENT_BOX + at * 12, slot);
    const seen = { kris: 0, axe: 0 };
    for (let n = 1; n <= 500; n++) {
      const list = next(q, n);
      assert.equal(list.length, 3, "still three pacts");
      seen.kris += list.filter(reward(/^Bone Kris$/)).length;
      seen.axe += list.filter(reward(/^Bone Axe$/)).length;
    }
    return seen;
  };
  const KRIS = 0x0028_0501;
  const AXE = 0x0129_0501;
  // Neither owned: the same IDs as another type, or left in an emptied slot, aren't the pieces.
  const none = count([
    [0, 0x0028_0601],
    [1, 0x0129_0500],
  ]);
  assert.ok(none.kris < none.axe * 2 && none.axe < none.kris * 2, JSON.stringify(none));
  // One owned, the axe in the box's last slot.
  const axe = count([[999, AXE]]);
  assert.ok(axe.axe > 0 && axe.axe * 4 < axe.kris, JSON.stringify(axe));
  // Both owned: still offered, but seldom.
  const both = count([
    [3, KRIS],
    [7, AXE],
  ]);
  const all = both.kris + both.axe;
  assert.ok(all > 0 && all * 4 < none.kris + none.axe, JSON.stringify({ none, both }));
});

test("a piece made from the quest's own materials comes up far more than another, which is rare", () => {
  const kris = POOL[0]![3]![0]!;
  const hunted = { ...kris, name: "Bone Kris", materials: [900, 202] }; // 202: the hunt's monster drops it
  const other = { ...kris, id: 41, name: "Bone Axe", materials: [901] };
  /** How often 800 windows offer each piece. */
  const count = (pieces: PactPool[0][0], owned?: number) => {
    const q = quest([[[], [], [], pieces], POOL[1]!, POOL[2]!]);
    q.perks(PERK.armory);
    if (owned) q.cpu.setU32(EQUIPMENT_BOX, owned);
    return tally(q, 800, { kris: "Bone Kris", axe: "Bone Axe" });
  };
  const both = count([hunted, other]);
  // 100 to 5, the 5 either.
  assert.ok(both.axe > 0 && both.axe * 15 < both.kris, JSON.stringify(both));
  const none = count([{ ...hunted, materials: [900] }, other]);
  const rare = none.kris + none.axe;
  assert.ok(
    rare > 0 && rare * 10 < both.kris + both.axe,
    `with nothing related, rarely any: ${JSON.stringify({ none, both })}`,
  );
  const had = count([hunted, other], 0x0028_0501);
  assert.ok(
    had.axe < both.axe * 3,
    `related but owned: not another instead ${JSON.stringify(had)}`,
  );
  assert.ok(had.kris > 0 && had.kris * 4 < both.kris, `owned, seldom: ${JSON.stringify(had)}`);
});

test("a piece made from a boss's parts comes only from a quest that gives one", () => {
  const bow = { ...POOL[0]![3]![0]!, name: "White Bow", boss: true };
  const axe = { ...POOL[0]![3]![0]!, id: 41, name: "Bone Axe", materials: [203] };
  /** How often 300 windows offer the boss's bow and the other piece. */
  const count = (pieces: PactPool[0][0]) => {
    const q = quest([[[], [], [], pieces], POOL[1]!, POOL[2]!]);
    q.perks(PERK.armory);
    return tally(q, 300, { bow: "White Bow", axe: "Bone Axe" });
  };
  const other = count([{ ...bow, materials: [801] }, axe]);
  assert.equal(other.bow, 0, "the quest's rest, and any piece, leave it out");
  assert.ok(other.axe > 50, JSON.stringify(other));
  const own = count([{ ...bow, materials: [202] }, axe]); // the hunt's monster drops it
  assert.ok(own.bow > 50, JSON.stringify(own));
  assert.equal(count([{ ...bow, materials: [801] }]).bow, 0, "not where it's the only piece");
});

test("a jackpot sometimes pays a piece a rarity or two above the quest's stars, in place of its item", () => {
  const blade = (id: number, name: string, rarity: number) => ({
    ...POOL[0]![3]![0]!,
    id,
    name,
    rarity,
    materials: [202], // the hunt's monster drops it
  });
  const pool: PactPool = [
    [
      ...POOL[0]!.slice(0, 3),
      [blade(40, "Low Blade", 2), blade(41, "High Blade", 4), blade(42, "Top Blade", 5)],
    ],
    POOL[1]!,
    POOL[2]!,
  ];
  // Low Rank's first stars pay rarity 1 or 2, its last 5; the jackpot's are 3 and 4.
  const levels = Buffer.alloc(3 * 16, 1 | (2 << 4));
  levels[15] = 5 | (5 << 4);
  const q = quest(pool, [LARGE], levels);
  q.perks(PERK.fate | PERK.armory); // a jackpot in every window, and pieces more often
  const seen = { piece: 0, item: 0, zenny: 0, beside: 0 };
  let at = 0;
  for (let n = 1; n <= 400; n++) {
    const list = next(q, n);
    const jack = list.find((o) => JACKPOT.test(o.penalty))!;
    for (const o of list.filter((o) => o !== jack)) {
      assert.doesNotMatch(o.reward, /High|Top/, "the quest's stars on the other cards");
    }
    assert.doesNotMatch(jack.reward, /Low|Top/, "only above the quest's stars");
    const pieces = list.filter((o) => o !== jack && /Blade$/.test(o.reward)).length;
    if (/^High Blade \+\d+z$/.test(jack.reward)) {
      seen.piece++;
      at ||= n;
      assert.equal(pieces, 0, "one piece a window: the jackpot's");
    } else {
      // Beside an item jackpot, a card can still pay a piece.
      seen.beside += pieces;
      if (/^Zenny/.test(jack.reward)) seen.zenny++;
      else {
        assert.match(jack.reward, / x\d+ \+\d+z$/, "its item otherwise");
        seen.item++;
      }
    }
  }
  // Glass and Lost pouch 50 and 40 in 100.
  assert.ok(seen.piece > 60 && seen.item > seen.piece / 2 && seen.beside > 0, JSON.stringify(seen));
  // Taken and the quest completed: the piece goes to the equipment box, no item to the rewards.
  q.setUpQuest(90000 + at);
  q.settle();
  take(q, (o) => JACKPOT.test(o.penalty));
  q.complete();
  assert.equal(q.cpu.u32(EQUIPMENT_BOX), 0x0029_0501, "High Blade, in the first slot");
  assert.equal(q.cpu.u16(REWARD_BOX), 0, "no item");

  // With none of its own that high, the best of its own there is: the Low Blade, never a weaker one.
  const below: PactPool = [
    [...POOL[0]!.slice(0, 3), [blade(40, "Low Blade", 2), blade(43, "Old Blade", 1)]],
    POOL[1]!,
    POOL[2]!,
  ];
  const r = quest(below, [LARGE], levels);
  r.perks(PERK.fate);
  const fell = { low: 0, old: 0 };
  for (let n = 1; n <= 300; n++) {
    const jack = next(r, n).find((o) => JACKPOT.test(o.penalty))!;
    if (/^Low Blade \+/.test(jack.reward)) fell.low++;
    if (/^Old Blade \+/.test(jack.reward)) fell.old++;
  }
  assert.ok(fell.low > 40 && fell.old === 0, JSON.stringify(fell));
});

test("a boss's parts are what only bosses drop", () => {
  const drop = (emId: number | undefined, itemId: number) => ({
    band: "high" as const,
    emId,
    itemId,
  });
  const drops = [
    drop(71, 801), // White Fatalis's horn
    drop(2, 784),
    drop(36, 784), // Fatalis and Crimson Fatalis
    drop(7, 600),
    drop(11, 600), // Rathalos too
    drop(76, 803), // Akantor's
    drop(88, 809), // Ukanlos's
    drop(55, 704), // Shen Gaoren's: no boss here
    drop(undefined, 500), // a quest's reward
    drop(71, 0),
  ];
  assert.deepEqual([...bossParts(drops)], [801, 784, 803, 809]);
});

test("the pool has a boss's pieces for its own quests alone, tied by its parts", () => {
  const ROAST = { band: "high" as const, stars: 8, items: new Set([10]), own: new Set([10]) };
  const fatalis = { ...ROAST, items: new Set([784]), own: new Set([784]) };
  const others = Array.from({ length: 20 }, (_, n) => ({
    ...ROAST,
    items: new Set([100 + n]),
    own: new Set([100 + n]),
  }));
  const piece = (id: number, name: string, materials: number[]) => ({
    type: 6,
    id,
    name,
    rarity: 5, // shown as 6: what a rank of one star level pays
    materials,
  });
  const gear = [piece(1, "Mask", [10, 784]), piece(2, "Bow", [10])];
  const pieces = (quests: PactQuest[]) =>
    pactPool(
      new Map(),
      gear,
      new Map(),
      new Map(),
      quests,
      new Set(),
      new Set(),
      new Set([784]),
    )[1]![3]!;
  assert.deepEqual(
    pieces([ROAST, ...others]).map((e) => e.name),
    ["Bow"],
    "not to fill a rarity, nor for a hunt that gives its other materials",
  );
  const [mask, bow] = pieces([ROAST, fatalis, ...others]);
  assert.deepEqual([mask!.name, mask!.materials, mask!.boss], ["Mask", [784], true]);
  assert.deepEqual([bow!.name, bow!.materials, bow!.boss], ["Bow", [10], false]);
  const gatherable = { ...ROAST, own: undefined, gathered: new Set([784]) };
  assert.ok(
    pieces([ROAST, gatherable, ...others]).every((e) => !e.boss),
    "a part that's gathered too ties nothing to the boss",
  );
});

test("a slaying of small monsters pays its rank's top rarity next to never, a hunt as ever", () => {
  const piece = (id: number, name: string, rarity: number) => ({
    ...POOL[0]![3]![0]!,
    id,
    name,
    rarity,
    materials: [202],
  });
  const pool: PactPool = [
    [[], [], [], [piece(40, "Good Sword", 4), piece(41, "Top Sword", 5)]],
    POOL[1]!,
    POOL[2]!,
  ];
  const SMALL = 63;
  /** What `windows` offer at rarities `low` to `high`; `target` is what a slaying is to slay. */
  const count = (windows: number, low: number, high: number, target?: number) => {
    const q = quest(pool, [LARGE], Buffer.alloc(3 * 16, low | (high << 4)));
    q.perks(PERK.armory);
    return tally(q, windows, { good: "Good Sword", top: "Top Sword" }, () => {
      if (target === undefined) return;
      slay(q, target);
      // A trigger on small monsters' deaths, as the Vespoid Queen's quests have: not what's to slay.
      q.cpu.load(HEADER + 0x28, [1, SMALL | (9 << 16)]);
    });
  };
  const hunt = count(600, 4, 5);
  assert.ok(hunt.top > 50 && hunt.good < hunt.top * 2, JSON.stringify(hunt));
  const large = count(600, 4, 5, LARGE);
  assert.ok(large.top > 50, `a slaying of the large monster is a hunt: ${JSON.stringify(large)}`);
  const slaying = count(600, 4, 5, SMALL);
  assert.ok(slaying.good > 100 && slaying.top < slaying.good / 40, JSON.stringify(slaying));
  const last = count(3000, 5, 5, SMALL);
  assert.ok(
    last.good > 200 && last.top > 0 && last.top < last.good / 20,
    `at the rank's last stars, the rarity below: ${JSON.stringify(last)}`,
  );
});

test("a jackpot on a slaying of small monsters pays its item, never a piece", () => {
  const SMALL = 63;
  const blade = { ...POOL[0]![3]![0]!, id: 41, name: "High Blade", rarity: 4, materials: [202] };
  const pool: PactPool = [[...POOL[0]!.slice(0, 3), [blade]], POOL[1]!, POOL[2]!];
  // The stars pay rarity 1 or 2, the rank's last 5: the jackpot's are 3 and 4.
  const levels = Buffer.alloc(3 * 16, 1 | (2 << 4));
  levels[15] = 5 | (5 << 4);
  /** What the jackpots of 300 windows pay on a slaying of `target`. */
  const count = (target: number) => {
    const q = quest(pool, [LARGE], levels);
    q.perks(PERK.fate);
    const seen = { piece: 0, item: 0 };
    for (let n = 1; n <= 300; n++) {
      q.setUpQuest(90000 + n);
      slay(q, target);
      q.settle();
      const jack = offers(q.frame()).find((o) => JACKPOT.test(o.penalty));
      if (/^High Blade/.test(jack?.reward ?? "")) seen.piece++;
      if (/ x\d+ \+\d+z$/.test(jack?.reward ?? "")) seen.item++;
    }
    return seen;
  };
  const small = count(SMALL);
  assert.ok(small.piece === 0 && small.item > 100, JSON.stringify(small));
  const large = count(LARGE);
  assert.ok(large.piece > 30, `a slaying of the large monster is a hunt: ${JSON.stringify(large)}`);
});

test("a piece made from the hunted monster's own parts comes up over twice as often as one from the rest", () => {
  const piece = (id: number, name: string, material: number) => ({
    ...POOL[0]![3]![0]!,
    id,
    name,
    materials: [material],
  });
  // 202 is the monster's own; three species drop 203.
  const pool: PactPool = [
    [[], [], [], [piece(40, "Own Sword", 202), piece(41, "Shared Sword", 203)]],
    POOL[1]!,
    POOL[2]!,
  ];
  const drops = encodeDrops(
    [
      [LARGE, 202],
      [LARGE, 203],
      [6, 203],
      [11, 203],
    ].map(([emId, itemId]) => ({ band: "low" as const, emId, itemId: itemId! })),
  );
  /** What 1200 windows offer; `target` is what a slaying is to slay, none for a hunt. */
  const count = (target?: number) => {
    const q = quest(pool, [LARGE], ANY_LEVEL, drops);
    return tally(q, 1200, { own: "Own Sword", shared: "Shared Sword" }, () => {
      if (target !== undefined) slay(q, target);
    });
  };
  // 70 to 30, and 10 for either.
  const hunt = count();
  assert.ok(hunt.shared * 1.5 < hunt.own && hunt.own < hunt.shared * 3.5, JSON.stringify(hunt));
  const slaying = count(LARGE);
  assert.ok(slaying.shared * 1.5 < slaying.own, JSON.stringify(slaying));
  const other = count(50);
  assert.ok(
    other.own < other.shared * 2 && other.shared < other.own * 2,
    `a slaying of something else isn't about the monster: ${JSON.stringify(other)}`,
  );
});

test("a pile of something gathered is a gathering quest's hard reward, never a hunt's nor a jackpot's", () => {
  const item = (id: number, amount: number, name: string) => ({ id, type: 0xff, amount, name });
  const pool: PactPool = [
    [[], [item(300, 5, "Iron Ore")], [item(300, 8, "Iron Ore")], []],
    POOL[1]!,
    POOL[2]!,
  ];
  /** The rewards 300 windows offer with Iron Ore tied to the quest: gathered, or the monster's drop. */
  const rewards = (type: number) => {
    const drops = encodeDrops([{ band: "low", emId: LARGE, itemId: 300 }]);
    const q = quest(pool, [LARGE], ANY_LEVEL, drops);
    const seen = { plain: new Set<string>(), jackpot: new Set<string>() };
    for (let n = 1; n <= 300; n++) {
      q.setUpQuest(90000 + n);
      q.cpu.setU8(HEADER + 0x4c, type);
      q.cpu.setU8(HEADER + 0x68, 11);
      q.cpu.setU32(HEADER + 0x1c, 0x200);
      q.cpu.setU32(HEADER + 0x24, 0x280);
      q.cpu.setU32(HEADER + 0x204, 0x240);
      q.cpu.setU32(HEADER + 0x240 + 24, 0xbf800000);
      q.cpu.load(HEADER + 0x280, [0x290]);
      q.cpu.load(HEADER + 0x290, [(300 << 16) | 100, 0xffff]);
      q.settle();
      for (const o of offers(q.frame())) {
        const ore = o.reward.match(/^Iron Ore x\d+/)?.[0];
        if (ore) seen[JACKPOT.test(o.penalty) ? "jackpot" : "plain"].add(ore);
      }
    }
    return seen;
  };
  const gathering = rewards(2);
  assert.deepEqual([...gathering.plain].sort(), ["Iron Ore x5", "Iron Ore x8"]);
  assert.ok(gathering.jackpot.size > 0, "a jackpot multiplies the middle grade's");
  for (const ore of gathering.jackpot) assert.ok(Number(ore.slice(10)) <= 25, ore);
  const hunt = rewards(4);
  assert.deepEqual(
    [...hunt.plain].sort(),
    ["Iron Ore x10", "Iron Ore x5"],
    "the middle grade's, twice",
  );
  assert.equal(hunt.jackpot.size, 0);
});

test("what's gathered comes in piles where a few of it aren't worth a hard penalty", () => {
  const values = new Map([
    [1, { price: 2000, carry: 99 }], // ten are worth over a third of Low Rank's 35000z
    [2, { price: 500, carry: 99 }], // too little, however many
    [3, { price: 15000, carry: 99 }], // two do without a pile
    [4, { price: 2000, carry: 99 }], // not gathered
  ]);
  const tied = tiedItems([1, 2, 3, 4].map((itemId) => ({ band: "low" as const, itemId })));
  const quests = [
    { band: "low" as const, stars: 1, items: new Set([4]), gathered: new Set([1, 2, 3]) },
  ];
  const pool = pactPool(values, [], new Map(), tied, quests);
  assert.deepEqual(
    pool[0]![2]!.map((e) => [e.id, e.amount]),
    [
      [1, 10],
      [3, 2],
    ],
  );
});

test("a piece is the monster's whose parts it takes most of, and each hunt has its own", () => {
  const hunt = (own: number[]) => ({
    band: "low" as const,
    stars: 1,
    items: new Set([...own, 50]),
    own: new Set(own),
  });
  const quests = [hunt([10, 11]), hunt([20, 21])];
  const blade = (id: number, materials: number[]) => ({
    type: 5,
    id,
    name: `Blade ${id}`,
    rarity: 0,
    materials,
  });
  // 1 takes a part of the first monster's, but more of the second's.
  const equipment = [blade(1, [10, 20, 21]), blade(2, [10, 11]), blade(3, [50])];
  const pool = pactPool(new Map(), equipment, new Map(), new Map(), quests);
  assert.deepEqual(
    pool[0]![3]!.map((e) => [...e.materials!].sort()),
    [[20, 21], [10, 11], []],
  );
});

test("a piece keeps everything that ties it to a quest, however many", () => {
  const low = { band: "low" as const, stars: 1 };
  const hunt = (...ids: number[]) => ({ ...low, items: new Set(ids), own: new Set(ids) });
  const quests = [
    ...[10, 20, 30, 40, 50].map((id) => hunt(id)),
    { ...low, items: new Set([60]), slaying: true },
    { ...low, items: new Set([70]), gathered: new Set([1, 2]) },
    { ...low, items: new Set([70]), gathered: new Set([3]) },
  ];
  const materials = [1, 2, 3, 10, 20, 30, 40, 50, 60];
  const blade = { type: 5, id: 1, name: "Blade", rarity: 0, materials };
  const pool = pactPool(new Map(), [blade], new Map(), new Map(), quests);
  assert.deepEqual(pool[0]![3]![0]!.materials, [
    ...[1, 2, 3].map((id) => id | GATHERED),
    ...[10, 20, 30, 40, 50], // not 60, the slaying's: the piece is the five monsters'
  ]);
  const nobodys = pactPool(
    new Map(),
    [{ ...blade, materials: [1, 60, 70] }],
    new Map(),
    new Map(),
    quests,
  );
  assert.deepEqual(
    nobodys[0]![3]![0]!.materials,
    [1 | GATHERED, 60],
    "no monster's: what few quests give, not what many do",
  );
});

test("the blob reads a piece's list of materials to its last, and no further", () => {
  const piece = (id: number, name: string, materials: number[]) => ({
    ...POOL[0]![3]![0]!,
    id,
    name,
    materials,
  });
  // Only 202 is the hunt's; the next list starts with it.
  const pieces = [
    piece(40, "Long List", [900, 901, 902, 903, 904, 202]),
    piece(41, "Not Its", [905, 906]),
    piece(42, "Its Own", [202, 907]),
  ];
  const q = quest([[[], [], [], pieces], POOL[1]!, POOL[2]!]);
  q.perks(PERK.armory);
  const seen = tally(q, 800, { long: "Long List", not: "Not Its", own: "Its Own" });
  assert.ok(seen.long > 20 && seen.own > 20, JSON.stringify(seen));
  assert.ok(seen.not * 8 < seen.long, `only the rare card's: ${JSON.stringify(seen)}`);
});

test("a gathering quest pays what its points give and pieces made from it, seldom its large monster's", () => {
  const item = (id: number, name: string) => ({ id, type: 0xff, amount: 5, name });
  const piece = (id: number, name: string, materials: number[]) => ({
    ...POOL[0]![3]![0]!,
    id,
    name,
    materials,
  });
  const pool: PactPool = [
    [
      [item(202, "Monster Scale"), item(300, "Iron Ore")],
      [item(203, "Monster Shell"), item(301, "Earth Crystal")],
      [item(204, "Monster Plate")],
      [
        piece(40, "Monster Sword", [202]),
        piece(41, "Iron Sword", [300 | GATHERED]),
        piece(42, "Far Sword", [302 | GATHERED]),
      ],
    ],
    POOL[1]!,
    POOL[2]!,
  ];
  /** What 300 windows offer; as a gathering quest, or a hunt with the same gathering points. */
  const count = (type: number) => {
    const q = quest(pool);
    q.perks(PERK.armory);
    const seen: Record<string, number> = {};
    for (let n = 1; n <= 300; n++) {
      q.setUpQuest(90000 + n);
      q.cpu.setU8(HEADER + 0x4c, type);
      // Map 11: area 1 has a point on table 1, Iron Ore and Earth Crystal; no point uses table 0.
      q.cpu.setU8(HEADER + 0x68, 11);
      q.cpu.setU32(HEADER + 0x1c, 0x200);
      q.cpu.setU32(HEADER + 0x24, 0x280);
      q.cpu.setU32(HEADER + 0x204, 0x240);
      q.cpu.setU16(HEADER + 0x240 + 16, 1);
      q.cpu.setU32(HEADER + 0x240 + 24, 0xbf800000);
      q.cpu.load(HEADER + 0x280, [0x290, 0x2a0]);
      q.cpu.load(HEADER + 0x290, [(302 << 16) | 100, 0xffff]);
      q.cpu.load(HEADER + 0x2a0, [(300 << 16) | 60, (301 << 16) | 40, 0xffff]);
      q.settle();
      const list = offers(q.frame());
      assert.equal(list.length, 3);
      for (const o of list.filter((o) => !JACKPOT.test(o.penalty))) {
        const what = o.reward.match(/^(Monster|Iron|Earth|Far|Quest rewards)/)?.[1];
        if (what) seen[what] = (seen[what] ?? 0) + 1;
      }
    }
    return seen;
  };
  const gathering = count(2);
  const own = gathering.Iron! + gathering.Earth!;
  assert.ok(gathering.Monster! > 0 && gathering.Monster! * 5 < own, JSON.stringify(gathering));
  assert.equal(gathering["Quest rewards"], undefined, "no extra draws on a gathering quest");
  const hunt = count(4);
  assert.ok(hunt["Quest rewards"]! > 0, "a hunt offers them");
  assert.ok(hunt.Monster! > 5 * (hunt.Iron ?? 0), JSON.stringify(hunt));
  assert.equal(hunt.Earth, undefined, "a hunt's items are its monster's");
});

test("a gathering quest's pieces take what's gathered, and no monster's parts", () => {
  const quests = [
    { band: "low" as const, stars: 1, items: new Set([50]), gathered: new Set([10, 11]) },
    { band: "low" as const, stars: 1, items: new Set([50, 60]) },
  ];
  const blade = (id: number, materials: number[]) => ({
    type: 5,
    id,
    name: `Blade ${id}`,
    rarity: 0,
    materials,
  });
  const pool = pactPool(
    new Map(),
    [blade(1, [10, 12]), blade(2, [10, 60]), blade(3, [11, 70])],
    new Map(),
    new Map(),
    quests,
    new Set([50, 60, 11]),
  );
  assert.deepEqual(
    pool[0]![3]!.map((e) => e.materials),
    [[10 | GATHERED], [60], [11 | GATHERED]],
  );
});

test("a piece keeps its monster's parts where they can be gathered too, and all its rank's gathered materials", () => {
  const low = { band: "low" as const, stars: 1 };
  const pool = pactPool(
    new Map(),
    [
      { type: 5, id: 1, name: "Scale Blade", rarity: 0, materials: [60, 61] },
      { type: 5, id: 2, name: "Ore Blade", rarity: 0, materials: [5, 10, 11, 12] },
    ],
    new Map(),
    new Map(),
    [
      { ...low, items: new Set([60, 61]), own: new Set([60, 61]) },
      { ...low, items: new Set([70]), gathered: new Set([10, 11, 60, 61]) },
      { ...low, items: new Set([70]), gathered: new Set([10, 12]) },
      // Only High Rank's points give 5.
      { band: "high", stars: 1, items: new Set([70]), gathered: new Set([5]) },
    ],
    new Set([60, 61]),
  );
  assert.deepEqual(
    pool[0]![3]!.map((e) => e.materials),
    [
      [60 | GATHERED, 61 | GATHERED, 60, 61],
      [10 | GATHERED, 11 | GATHERED, 12 | GATHERED],
    ],
  );
});

test("the pool has pieces made from each quest's materials, and tells the blob what those are", () => {
  // 30 hunts, each giving its own material (100 on) and one every hunt gives.
  const quests = Array.from({ length: 30 }, (_, n) => ({
    band: "low" as const,
    stars: 1,
    items: new Set([100 + n, 50]),
  }));
  const equipment = quests.flatMap((_, n) =>
    Array.from({ length: 10 }, (_, k) => ({
      type: 5,
      id: 1 + n * 10 + k,
      name: `Blade ${n}-${k}`,
      rarity: 0,
      materials: [50, 100 + n],
    })),
  );
  const pool = pactPool(new Map(), equipment, new Map(), new Map(), quests);
  const pieces = pool[0]![3]!;
  for (const n of quests.keys()) {
    const related = pieces.filter((e) => e.materials!.includes(100 + n));
    assert.equal(related.length, 10, `hunt ${n}: every piece, none left out`);
  }
  assert.ok(
    pieces.every((e) => !e.materials!.includes(50)),
    "what every quest gives says nothing",
  );

  const piece = { id: 1, type: 5, amount: 1, name: "A" };
  const bytes = encodePieceMaterials([
    [[], [], [], [piece, { ...piece, materials: [7, 8] }, { ...piece, materials: [7, 8] }]],
    [[], [], [], [{ ...piece, materials: [9] }]],
    [[], [], [], []],
  ]);
  const words = Array.from({ length: bytes.length / 2 }, (_, k) => bytes.readUInt16LE(k * 2));
  // The ranks' first pieces, where each piece's list starts, then the lists.
  assert.deepEqual(words, [0, 3, 4, 7, 8, 8, 10, LAST, 7, 8 | LAST, 9 | LAST]);
});

test("an item reward goes past the quest's own 16 reward slots when they're full", () => {
  // Not No supply box's: it empties the save's copy of the box, which is these slots.
  const item = (o: { penalty: string; reward: string }) =>
    /x\d+$/.test(o.reward) && !/^No supply box/.test(o.penalty);
  const { q } = questOffering(item);
  for (let s = 0; s < 16; s++) q.cpu.setU32(REWARD_BOX + s * 4, 0x0001_00c8);
  const list = take(q, item);
  q.complete();
  const amount = Number(list.find(item)!.reward.match(/x(\d+)$/)![1]);
  assert.equal(q.cpu.u16(REWARD_BOX + 16 * 4 + 2), amount);
  assert.notEqual(q.cpu.u16(REWARD_BOX + 16 * 4), 0);
});

test("the free-slot routine is found by its code, on EU and FUC alike", () => {
  const segment = { offset: 0, vaddr: 0x08804000, size: 0x400 };
  const eboot = (...copies: [number, number[]][]) => {
    const buf = Buffer.alloc(segment.size);
    for (const [at, words] of copies)
      words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
    return buf;
  };
  // FUC's differs only in where the box size's routine is.
  const fuc = FREE_SLOT_EU.map((w, k) => (k === 3 ? 0x0e214382 : w));
  assert.equal(findFreeSlot(eboot([0x100, FREE_SLOT_EU]), segment), 0x08804100);
  assert.equal(findFreeSlot(eboot([0x40, fuc]), segment), 0x08804040);
  assert.equal(findFreeSlot(eboot([0x40, FREE_SLOT_EU], [0x200, fuc]), segment), null, "two");
  const elsewhere = FREE_SLOT_EU.map((w, k) => (k === 10 ? 0x904200b8 : w));
  assert.equal(findFreeSlot(eboot([0x100, elsewhere]), segment), null, "another box");
  const otherFull = FREE_SLOT_EU.map((w, k) => (k === 19 ? 0x34027fff : w));
  assert.equal(findFreeSlot(eboot([0x100, otherFull]), segment), null, "another full value");
});

test("a failed quest pays nothing: the next quest forgets the pact", () => {
  const { q } = questOffering(reward(/^Bone Kris$/));
  take(q, reward(/^Bone Kris$/));
  // Back to the village without completing it, then another quest.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  q.setUpQuest(30000);
  q.settle();
  q.frame();
  seal(q);
  q.frame();
  q.complete();
  assert.equal(q.cpu.u32(EQUIPMENT_BOX), 0);
});

test("rewards come from the quest's rank", () => {
  const { q } = questOffering(reward(/^Rathalos Cap$/), 2);
  for (let n = 1; n < 200; n++) {
    for (const o of next(q, 3000 + n, 2)) {
      assert.doesNotMatch(o.reward, /Ore|Bone Kris/, "nothing from Low Rank");
    }
  }
  // G Rank's pool is empty: bonuses only.
  for (let n = 1; n < 50; n++) {
    for (const o of next(q, 6000 + n, 5)) {
      assert.match(o.reward, /^Zenny \+\d+z$|^Quest rewards \+\d$/);
    }
  }
});

test("the next quest starts afresh, and a hidden HUD lets go of the pad", () => {
  const q = quest();
  q.frame();
  q.press(B.cross);
  seal(q);
  closeWindow(q);
  q.setUpQuest(90000);
  // The new quest's clock is full again.
  q.cpu.setU32(QUEST + 0x10, 80000);
  q.frame();
  q.setUpQuest(90000);
  q.settle();
  const lines = q.frame();
  assert.ok(offers(lines).every((o) => !o.taken));
  for (let k = 0; k < 4; k++) q.frame(0, false);
  q.frame(B.circle, false);
  assert.equal(q.pad()[0], B.circle);
});

test("the text externs are found in an EBOOT with the game's own words", () => {
  const VADDR = 0x08804000;
  const CODE = 0x100;
  const elf = Buffer.alloc(CODE + 0x2000);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(0x2000, 0x44);
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + vaddr - VADDR + k * 4));
  const setters = VADDR + 0x100;
  const fill = VADDR + 0x400;
  const pad = VADDR + 0xc00;
  const print = VADDR + 0x1800;
  const itemIcon = VADDR + 0x1400;
  const equipmentIcon = VADDR + 0x1c00;
  // Unmasked, as on the disc: `li a1, 5` and the stores' offsets are real.
  put(setters, TEXT_SETTERS);
  put(fill, FILL_SIGNATURE);
  put(itemIcon, [0x27bdffb0]);
  put(itemIcon + ITEM_ICON_SIGNATURE_AT, ITEM_ICON_SIGNATURE);
  put(equipmentIcon, EQUIPMENT_ICON_SIGNATURE);
  const window = VADDR + 0x1000;
  put(window, WINDOW_SIGNATURE);
  put(window + 0xfc, [0x0c000000 | ((print >>> 2) & 0x3ffffff)]);
  // `lui v0, hi; jal padRead; lw a0, lo(pad)(v0); lui v0, hi; jal reset; lw a0, lo(printer)(v0)`
  put(pad - 4, [0x3c020000 | 0x08a6, 0x0c000000, 0x8c440000 | 0x2c64]);
  put(pad + 8, [0x3c020000 | 0x08a6, 0x0c000000, 0x8c440000 | 0x31a8]);
  const found = findTextExterns(elf, { segment: codeSegment(elf)!, pad } as never);
  assert.deepEqual(found, {
    rf_printer: 0x08a631a8,
    rf_print: print,
    rf_window: window,
    rf_fill: fill,
    rf_item_icon: itemIcon,
    rf_equipment_icon: equipmentIcon,
    rf_pad: 0x08a62c64,
  });
});

test("a quest after the village starts afresh even with less time on its clock", () => {
  const { q } = questOffering(penalty(/^Monsters' attack/));
  const m = q.monster(0, 3000, 1.5);
  const list = take(q, penalty(/^Monsters' attack/));
  const atk = Number(list.find(penalty(/^Monsters' attack/))!.penalty.match(/\+(\d+)%/)![1]);
  q.frame();
  const boosted = (1.5 * (100 + atk)) / 100;
  assert.ok(Math.abs(q.attackOf(m) - boosted) < 1e-5);

  // Back to the village, where lobby_task loads in game_task's place.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  // A shorter quest; its monster in the same memory, as fierce as the last one ended.
  q.setUpQuest(30000);
  q.settle();
  assert.equal(offers(q.frame()).length, 3, "the window opens");
  assert.ok(Math.abs(q.attackOf(m) - boosted) < 1e-5, "no pact yet: left as the game has it");
  assert.equal(q.cpu.u32(QUEST + 0x10), 30000);
});

test("the window is three parchment cards under a floating header and above a foot strip", () => {
  const q = quest();
  const lines = q.frame();
  const windows = q.windows();
  assert.equal(windows.length, 1, "the foot strip");
  for (const [x, y, w, h, glyph, style] of windows) {
    assert.equal(glyph, 14);
    assert.equal(style, 0, "the card's frame");
    assert.ok(
      x! >= 0 && y! >= 34 && x! + w! <= 480 && y! + h! <= 272,
      "on screen, under the gauges",
    );
  }
  const cards = q.sprites().filter(([, , w, h]) => w === 144 && h === 144);
  assert.deepEqual(
    cards.map(([x, y, w, h]) => [x, y, w, h]),
    [
      [12, 59, 144, 144], // under the cursor: lifted
      [168, 64, 144, 144],
      [324, 64, 144, 144],
    ],
  );
  assert.ok(
    cards.every(
      ([, , , , u, v, , , tex]) =>
        tex === 0x8001 && ((u === 89 && v === 97) || (u === 140 && v === 224)),
    ),
    "drawn from the HUD's parchment or dark hide sprite",
  );
  const stars = q.sprites().filter(([, , , , u, v]) => u === 122 && v === 1);
  assert.ok(stars.length >= 3, "gold weight stars on the cards");
  const fills = q.fills();
  assert.deepEqual(fills[0], [0, 0, 480, 272, 0, 0, 0, 0x70], "the screen, darkened");
  for (const [fx, fy, fw, fh] of fills) {
    assert.ok(fx! >= 0 && fy! >= 0 && fx! + fw! <= 480 && fy! + fh! <= 272, "on screen");
  }
  assert.ok(fills.length < 2500, "within the HUD's fill budget");
  // The cursor: a yellow frame round the first card.
  const marks = fills.filter(([, , , , r, g, b]) => r === 0xf0 && g === 0xd0 && b === 0x40);
  assert.equal(marks.length, 4);
  assert.ok(
    marks.every(([mx, , mw]) => mx! >= 10 && mx! + mw! <= 158),
    "round the first card",
  );
  assert.ok(lines.at(-1)!.includes("Choose"), "the controls");
  assert.deepEqual(q.layers(), [9, 1], "the HUD's own layers back after");
});

test("taking a zenny pact updates the header payout live", () => {
  const { q } = questOffering(reward(/^Zenny \+(\d+)z$/));
  const before = q.frame();
  assert.ok(before.includes("Quest pays 900z"));
  const index = offers(before).findIndex(reward(/^Zenny \+(\d+)z$/));
  for (let k = 0; k < index; k++) q.press(B.right);
  q.press(B.cross);
  const after = q.frame();
  assert.ok(
    after.some((l) => /^Quest pays \d+z \(\+\d+z\)$/.test(l)),
    `live payout in ${after}`,
  );
});

test("a card's text breaks where its phrase does: after a colon or comma, before a value", () => {
  const { q } = questOffering(penalty(/^Monsters' attack \+\d+%$/));
  const lines = q.frame();
  const o = offers(lines).find(penalty(/^Monsters'/))!;
  assert.ok(lines.includes(o.penalty.replace(/ \+\d+%$/, "")), "Monsters' attack, then");
  assert.ok(lines.includes(o.penalty.match(/\+\d+%$/)![0]), "+60%");
  const glassQuest = questOffering(glass).q;
  const g = glassQuest.frame();
  assert.ok(g.includes("Glass: 1 health,") && g.includes("a faint fails"));
});

/** The crimson paw stamp on a taken card (HUD texture 0x8001, u=0 v=94). */
const stamps = (q: Quest) => q.sprites().filter(([, , , , u, v]) => u === 0 && v === 94);
/** The light that crosses a card as it's sealed. */
const shine = (q: Quest) =>
  q.fills().filter(([, , , , r, g, b]) => r === 0xff && g === 0xf4 && b === 0xc0);

test("sounds: the cursor ticks, a pact is taken and put back, and each card chimes as it's sealed", () => {
  const q = quest();
  q.frame();
  q.frame(B.down);
  assert.deepEqual(q.sounds(), [9]);
  q.frame();
  q.frame(B.up); // back to the card
  q.frame();
  q.frame(B.cross);
  assert.deepEqual(q.sounds(), [0x13], "taken");
  q.frame();
  q.frame(B.cross);
  assert.deepEqual(q.sounds(), [0x14], "put back");
  q.frame();
  q.frame(B.cross);
  q.frame();
  q.frame(B.down); // to the seal row
  q.frame();
  q.frame(B.cross); // sealed this frame: the first card's chime with it
  let chimes = q.sounds().filter((s) => s === 25).length;
  for (let k = 0; k < 80; k++) {
    q.frame();
    chimes += q.sounds().filter((s) => s === 25).length;
  }
  assert.equal(chimes, 1, "one card");
  // Hunting without a pact closes at once, with the choose sound.
  const none = quest();
  none.frame();
  none.frame(B.up);
  none.frame();
  none.frame(B.cross);
  assert.deepEqual(none.sounds(), [0x13]);
  assert.deepEqual(none.frame(), []);
  assert.equal(none.windows().length, 0);
});

test("only the disc's confirm button takes a pact and seals; the other does nothing", () => {
  const q = quest(); // EU: Cross confirms
  q.frame();
  q.press(B.circle);
  assert.ok(
    offers(q.frame()).every((o) => !o.taken),
    "Circle takes nothing",
  );
  q.press(B.cross);
  assert.deepEqual(
    offers(q.frame()).map((o) => o.taken),
    [true, false, false],
  );
  q.press(B.up);
  q.press(B.circle);
  assert.ok(q.frame().includes("Seal the pact"), "Circle doesn't seal");
  assert.deepEqual(q.sounds(), []);
});

test("left and right go along the cards, round the ends; from the foot, to the end they face", () => {
  const q = quest();
  q.frame();
  const lifted = () =>
    q
      .sprites()
      .filter(([, , w, h]) => w === 144 && h === 144)
      .findIndex(([, y]) => y === 59);
  assert.equal(lifted(), 0);
  q.press(B.right);
  assert.equal(lifted(), 1);
  q.press(B.right);
  q.press(B.right);
  assert.equal(lifted(), 0, "round from the last to the first");
  q.press(B.left);
  assert.equal(lifted(), 2, "and back");
  q.frame(0, true, 0x80, 0x10); // the stick, left
  q.frame();
  assert.equal(lifted(), 1);
  q.press(B.down);
  assert.equal(lifted(), -1, "on the foot");
  q.press(B.up);
  assert.equal(lifted(), 1, "back to the card left");
  q.press(B.up);
  assert.equal(lifted(), -1, "up reaches the foot too");
  q.press(B.down);
  assert.equal(lifted(), 1);
  q.press(B.down);
  q.press(B.right);
  assert.equal(lifted(), -1, "right stays on the foot");
  q.press(B.left);
  assert.equal(lifted(), -1, "and so does left");
  q.press(B.up);
  assert.equal(lifted(), 1);
});

test("sealing: the rest fall away, a gleam crosses each taken card in turn, the clock held, then it fades", () => {
  const q = quest();
  q.frame();
  q.press(B.cross);
  q.press(B.right);
  q.press(B.right);
  q.press(B.cross); // the first and third
  assert.equal(stamps(q).length, 2, "two stamped");
  q.press(B.down);
  q.frame(B.cross);
  const time = q.cpu.u32(QUEST + 0x10);
  let lines = q.frame();
  assert.ok(lines.includes("Pact sealed"));
  assert.ok(!lines.some((l) => l.includes("Choose")), "no controls while it's sealed");
  const gleams: number[] = [];
  let frames = 0;
  let faded = false;
  while (q.windows().length && frames < 100) {
    gleams.push(Math.min(...shine(q).map(([x]) => x!)));
    q.cpu.setU32(QUEST + 0x10, 1); // the game ticks the clock
    lines = q.frame();
    if (q.windows().length) assert.equal(q.cpu.u32(QUEST + 0x10), time, "the clock waits");
    faded ||= q.windows().length > 0 && !lines.length;
    frames++;
  }
  assert.ok(frames > 20 && frames < 60, `about a second: ${frames} frames`);
  assert.ok(gleams[0]! < 160, "the first card's gleam first");
  assert.ok(
    gleams.some((x) => x >= 320 && x < 480),
    "then the third's",
  );
  assert.ok(faded, "the frames fade after the text");
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0, "the hunter can move");

  const skip = quest();
  skip.frame();
  skip.press(B.cross);
  skip.press(B.up);
  skip.frame(B.cross);
  skip.frame();
  assert.deepEqual(skip.frame(B.cross), [], "closed by the press");
  assert.equal(skip.windows().length, 0);
  assert.equal(skip.cpu.u8(PAD + 0x17), 1, "held until the button is up");
  skip.frame();
  assert.equal(skip.cpu.u8(PAD + 0x17), 0);
});
const UNKNOWN_ITEM = 883;

test("item and equipment rewards show their own icons; zenny the game's coin and more rewards its ?", () => {
  const item = reward(/ x\d+$/);
  const piece = reward(/^Bone Kris$/);
  const { q } = questOffering((o) => item(o));
  const list = offers(q.frame());
  const all = q.icons();
  assert.equal(all.length + q.pieces().length, 3, "an icon on every card");
  assert.equal(q.pieces().length, list.filter(piece).length);
  const ids0: Record<string, number> = {
    "Iron Ore": 202,
    "Machalite Ore": 203,
    "Dragonite Ore": 204,
  };
  assert.deepEqual(
    all.map(([id]) => id),
    list
      .filter((o) => !piece(o))
      .map((o) =>
        /^Zenny/.test(o.reward)
          ? COIN_ITEM
          : /^Quest rewards/.test(o.reward)
            ? UNKNOWN_ITEM
            : ids0[o.reward.replace(/ x\d+( \+\d+z)?$/, "")],
      ),
    "in card order",
  );
  const icons = all.filter(([id]) => id !== COIN_ITEM && id !== UNKNOWN_ITEM);
  const items = list.filter(item);

  // Bone Kris: a melee weapon (type 5), ID 40, by the game's routine in its rarity's colour.
  const kris = questOffering(piece).q;
  offers(kris.frame());
  const [[type, id, x, y, w, h, alpha, dim]] = kris.pieces() as [number[]];
  assert.deepEqual([type, id, w, h, alpha, dim], [5, 40, 32, 32, 0xff, 0]);
  assert.ok(x! > 0 && y! > 0 && x! + w! <= 480 && y! + h! <= 272, "on screen");
  const ids: Record<string, number> = {
    "Iron Ore": 202,
    "Machalite Ore": 203,
    "Dragonite Ore": 204,
  };
  items.forEach((o, k) => {
    const [id, x, y, w, h, marks, alpha] = icons[k]!;
    assert.equal(id, ids[o.reward.replace(/ x\d+$/, "")]);
    assert.deepEqual(
      [w, h, marks, alpha],
      [32, 32, 0, 0xff],
      "twice the pouch's icon, without overlays",
    );
    assert.ok(x! > 0 && y! > 0 && x! + w! <= 480 && y! + h! <= 272, "on screen");
  });
});

/** A quest on a disc whose pause was found, its window just opened. */
function pausingQuest(refuses = false, online = false) {
  const q = quest(
    POOL,
    [LARGE],
    ANY_LEVEL,
    DEFAULT_DROPS,
    LEVEL_FN,
    800,
    FREE_SLOT_FN,
    EXTERNS,
    null,
    { refuses, online },
  );
  for (let k = 0; k < 3 && !q.cpu.u8(PAD + 0x17); k++) q.frame();
  return q;
}

test("the game stops while the window is open, and goes on once it's closed", () => {
  const q = pausingQuest();
  assert.equal(q.cpu.u8(PAUSE), 2, "paused, without the game's dimming");
  assert.deepEqual(q.pauses, ["pause"]);
  // Stopped, the game skips the HUD hook: the window is drawn all the same, once a frame.
  for (let k = 0; k < 5; k++) {
    assert.equal(offers(q.frame()).length, 3);
    assert.equal(q.windows().length, 1);
  }
  q.press(B.cross);
  q.press(B.up);
  q.frame(B.cross);
  assert.equal(q.cpu.u8(PAUSE), 2, "the sealing shows while it's still stopped");
  let n = 0;
  while (q.cpu.u8(PAUSE) && n++ < 100) {
    assert.ok(q.windows().length, "drawn until the game goes on");
    q.frame();
  }
  assert.ok(n > 10 && n < 100);
  assert.deepEqual(q.pauses, ["pause", "unpause"]);
  for (let k = 0; k < 5; k++) assert.deepEqual(q.frame(), []);
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
  assert.deepEqual(q.pauses, ["pause", "unpause"]);
});

test("without a pact the game goes on at once", () => {
  const q = pausingQuest();
  q.press(B.up);
  q.frame(B.cross);
  assert.equal(q.cpu.u8(PAUSE), 0);
  assert.deepEqual(q.pauses, ["pause", "unpause"]);
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
});

test("where the game can't pause, the window opens all the same", () => {
  const q = pausingQuest(true);
  assert.equal(offers(q.frame()).length, 3);
  assert.equal(q.windows().length, 1);
  assert.equal(q.cpu.u8(PAUSE), 0);
  q.press(B.up);
  q.press(B.cross);
  assert.deepEqual(q.frame(), []);
  assert.deepEqual(q.pauses, []);
});

test("where the pact can't tell the game is online, the game's pause refuses and the window opens all the same", () => {
  const q = pausingQuest(false, true);
  assert.equal(offers(q.frame()).length, 3);
  assert.equal(q.cpu.u8(PAUSE), 0);
  assert.ok(q.pauses.length > 0, "asked (each frame), and refused");
  q.press(B.up);
  q.press(B.cross);
  assert.deepEqual(q.frame(), []);
  assert.ok(
    q.pauses.every((p) => p === "pause"),
    "nothing to unpause",
  );
});

test("the game's input lock holds while the window is open, and is handed back after", () => {
  const q = quest();
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 1);
  // The stick moves the cursor too: down to the last row, then Cross (the disc's confirm).
  for (let k = 0; k < 3; k++) {
    q.frame(0, true, 0xff);
    q.frame();
  }
  q.frame(B.cross);
  assert.equal(q.cpu.u8(PAD + 0x17), 1, "held while Cross is down");
  assert.deepEqual(q.frame(), [], "the window is closed");
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
});

test("a lock the game holds itself is left alone", () => {
  const q = quest();
  seal(q);
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0);
  q.cpu.setU8(PAD + 0x17, 1); // say, a dialogue, as the next quest starts
  q.setUpQuest(95000);
  q.settle();
  q.frame();
  q.frame(B.up);
  q.frame(B.cross);
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 1);
  q.cpu.setU8(PAD + 0x17, 0); // the dialogue closes
  q.frame();
  assert.equal(q.cpu.u8(PAD + 0x17), 0, "not set again: the pact was sealed with nothing");
});

test("the pool: items by rank and worth, equipment by rarity, wearable by anyone", () => {
  const values = new Map([
    [1, { price: 300, carry: 99 }], // a handful is worth grade 1, never more
    [2, { price: 2500, carry: 99 }], // four make grade 2
    [3, { price: 25000, carry: 99 }], // one is grade 3
    [4, { price: 3000, carry: 99 }],
    [5, { price: 0, carry: 10 }], // a supply item: worth nothing
    [6, { price: 12000, carry: 1 }], // an egg: doesn't stack
    [7, { price: 20, carry: 99 }], // a Herb: never worth a pact
  ]);
  const equipment = [
    { type: 5, id: 7, name: "Bone Kris", rarity: 0 },
    { type: 6, id: 9, name: "Hunter's Bow", rarity: 6 }, // rarity 7: High Rank
    { type: 1, id: 3, name: "Male Cap", rarity: 0, bits: 1 | 4 | 8 },
    { type: 1, id: 4, name: "Leather Cap", rarity: 0, bits: 1 | 2 | 4 | 8 },
  ];
  const tied = tiedItems([
    ...[1, 2, 3, 5, 6, 7].map((itemId) => ({ band: "low" as const, itemId })),
    { band: "high" as const, itemId: 4 },
  ]);
  const pool = pactPool(values, equipment, new Map(), tied);
  const ids = (b: number, k: number) => pool[b]![k]!.map((e) => e.id);
  assert.deepEqual(
    [0, 1, 2].map((g) => ids(0, g)),
    [[1], [2], [3]],
  );
  assert.deepEqual(
    pool[0]!.slice(0, 3).map((g) => g[0]!.amount),
    [10, 4, 1],
  );
  assert.deepEqual(ids(1, 0), [4], "High Rank's own items");
  assert.deepEqual(ids(0, 3), [4, 7], "armor first, and no male-only cap");
  assert.deepEqual(ids(1, 3), [9]);
  assert.deepEqual(pool[2], [[], [], [], []]);

  const bytes = encodePactPool(pool);
  // Low Rank's equipment: its span, then its first entry and that entry's name.
  const first = bytes.readUInt16LE(3 * 4);
  assert.equal(bytes.readUInt16LE(3 * 4 + 2), 2);
  // After the spans: how many item entries and items there are, where the names and their dictionary start.
  const [entries, items, names, dictionary] = [48, 50, 52, 54].map((at) => bytes.readUInt16LE(at));
  assert.deepEqual([entries, items], [4, 4]);
  // The entries and the items (2 bytes each), then the pieces (3).
  const piece = 56 + entries! * 2 + items! * 2 + (first - entries!) * 3;
  assert.equal(bytes.readUInt16LE(piece) & 0xfff, 4);
  assert.equal(bytes.readUInt16LE(piece) >> 12, 1, "a piece's rarity, as shown");
  assert.equal(bytes[piece + 2], 1);
  const strings = (from: number, to?: number) => bytes.toString("latin1", from, to).split("\0");
  const parts = strings(dictionary!);
  assert.equal(
    strings(names!, dictionary)[items! + first - entries!]!.replace(
      /[\x80-\xff]/g,
      (c) => parts[c.charCodeAt(0) - 0x80]!,
    ),
    "Leather Cap",
  );
});

test("no reward gives more than a third of what the recipes need of an item", () => {
  // Lost Umbrella: five recipes take 1, two take 5: 15 in all, so 5 at most.
  const umbrella = [1, 1, 1, 1, 1, 5, 5].map((quantity) => ({ itemId: 818, quantity }));
  const caps = demandCaps([...umbrella, { itemId: 202, quantity: 1 }]);
  assert.equal(caps.get(818), 5);
  assert.equal(caps.get(202), 1, "at least 1");
  assert.equal(caps.get(204), undefined, "no recipe: no limit");

  const values = new Map([
    [1, { price: 300, carry: 99 }], // grade 1 wants 10, at least 3
    [2, { price: 12000, carry: 99 }], // grade 3 wants 3 (35000z), 2 at least (21000z)
  ]);
  const tied = tiedItems([1, 2].map((itemId) => ({ band: "low" as const, itemId })));
  const pool = pactPool(
    values,
    [],
    new Map([
      [1, 2],
      [2, 1],
    ]),
    tied,
  );
  assert.deepEqual(pool[0]![0], [], "2 at most is fewer than grade 1 gives: not a reward");
  assert.deepEqual(
    pool[0]![2]!.map((e) => [e.id, e.amount, e.most]),
    [],
    "nor where 1 is worth too little",
  );
  const loose = pactPool(values, [], new Map([[2, 5]]), tied);
  assert.deepEqual(
    loose[0]![2]!.map((e) => [e.id, e.amount, e.most]),
    [[2, 3, 5]],
  );
  // A jackpot gives its multiple only up to that most: Glass's ×5 of 3 is 15, capped at 5.
  const bytes = encodePactPool(loose);
  const packed = bytes.readUInt16LE(56 + bytes.readUInt16LE(2 * 4) * 2);
  assert.equal(packed & 15, 3, "its amount");
  const item = bytes.readUInt16LE(56 + bytes.readUInt16LE(48) * 2 + (packed >> 4) * 2);
  assert.deepEqual([item & 0x7ff, item >> 11], [2, 5]);
});

test("an item a list has twice is as likely as both together", () => {
  const list = [1, 2, 1].map((itemId) => ({ itemId, chance: 10 }));
  assert.deepEqual(
    inAll(list).map((i) => i.inAll),
    [20, 10, 20],
  );
});

test("a middling penalty gives few of what seldom drops, a light one none", () => {
  const at = (band: "low" | "high", itemId: number, chance: number) => ({ band, itemId, chance });
  const caps = scarceCaps(
    [
      at("low", 1, 5),
      at("low", 2, 60),
      at("low", 3, 4),
      at("low", 4, 5),
      at("high", 2, 5),
      at("low", 6, 5),
      at("low", 7, 15),
    ],
    [at("low", 1, 10), at("high", 1, 15), at("low", 5, 5)],
    new Map([
      ["low", new Set([4])],
      ["high", new Set([6])],
    ]),
  );
  assert.deepEqual(
    [...caps.get("low")!],
    [
      [1, 2],
      [3, 1],
      [6, 1],
      [7, 3],
    ],
    "the best chance; not what drops often (2), is gathered (4) or no monster drops (5)",
  );
  assert.equal(caps.get("high")!.get(1), 3);
  assert.equal(caps.get("high")!.get(4), undefined, "gathered in Low Rank");
  assert.equal(caps.get("high")!.get(6), undefined, "gathered from High Rank on: scarce in Low");
  assert.equal(caps.get("high")!.get(2), undefined, "still easy to get in Low Rank");

  const values = new Map([
    [1, { price: 1300, carry: 99 }], // a Bullfango Head: 3 in grade 1, 5 in grade 2 by price
    [2, { price: 1300, carry: 99 }],
    [3, { price: 35000, carry: 99 }], // a plate
    [7, { price: 1300, carry: 99 }], // 3 at most: as many as a light one would give
  ]);
  const tied = tiedItems([1, 2, 3, 7].map((itemId) => ({ band: "low" as const, itemId })));
  const none = new Set<number>();
  const pool = pactPool(
    values,
    [],
    new Map([1, 2, 3, 7].map((id) => [id, 30])),
    tied,
    [],
    none,
    none,
    none,
    caps,
  );
  assert.deepEqual(
    pool[0]!.slice(0, 3).map((grade) => grade.map((e) => [e.id, e.amount, e.most])),
    [
      [[2, 3, 30]],
      [
        [1, 2, 2],
        [2, 5, 30],
        [7, 3, 3],
      ],
      [[3, 1, 30]],
    ],
  );
  assert.deepEqual(
    pool[0]!.slice(0, 3).map((grade) => grade.map((e) => e.few)),
    [[undefined], [undefined, undefined, undefined], [1]],
    "the hardest grade's keeps its amount, and says what a middling one raised to it gives",
  );
  const packed = encodePactPool(pool);
  const plate = packed.readUInt16LE(56 + packed.readUInt16LE(2 * 4) * 2);
  assert.deepEqual([plate >> 15, (plate >> 2) & 3, plate & 3], [1, 1, 1]);
  const unused = new Map<number, number>();
  const loose = pactPool(values, [], unused, tied, [], none, none, none, caps);
  assert.equal(
    loose[0]![1]!.find((e) => e.id === 1)?.amount,
    5,
    "no recipe takes it: by its price",
  );
});

test("a jackpot's pile stops at the item's share of what recipes need", () => {
  const capped: PactPool = [
    [[], [], [{ id: 204, type: 0xff, amount: 2, name: "Dragonite Ore", most: 5 }], []],
    [[], [], [], []],
    [[], [], [], []],
  ];
  const { q } = questOfferingIn(quest(capped), glass);
  const list = offers(q.frame());
  assert.equal(list.find(glass)!.reward, "Dragonite Ore x5 +8000z");
  take(q, glass);
  q.complete();
  assert.deepEqual([q.cpu.u16(REWARD_BOX), q.cpu.u16(REWARD_BOX + 2)], [204, 5]);
});

test("equipment rarities follow the quest's place among its rank's star levels", () => {
  const levels = pactLevels(
    [1, 2, 3, 4, 5, 6]
      .map((stars): { band: "low" | "high" | "g"; stars: number } => ({ band: "low", stars }))
      .concat([1, 2, 3].map((stars) => ({ band: "g" as const, stars })))
      .concat([1, 6].map((stars) => ({ band: "high" as const, stars }))),
  );
  const at = (b: number, stars: number) => [
    levels[b * 16 + stars]! & 15,
    levels[b * 16 + stars]! >> 4,
  ];
  assert.deepEqual(at(0, 1), [1, 2], "Low Rank 1 star");
  assert.deepEqual(at(0, 5), [4, 5], "Low Rank 5 stars, of 6");
  assert.deepEqual(at(0, 6), [5, 5]);
  assert.deepEqual(at(0, 0), [1, 2], "the Guild's rank-0 quests count as the first");
  assert.deepEqual(at(0, 15), [5, 5]);
  assert.deepEqual(at(1, 1), [6, 7]);
  assert.deepEqual(at(1, 6), [8, 8]);
  assert.deepEqual(at(2, 1), [9, 10]);
  assert.deepEqual(at(2, 3), [10, 10]);

  // Low Rank: a starter dagger (rarity 1) and a late piece (rarity 5).
  const pieces: PactPool = [
    [
      [],
      [],
      [],
      [
        { id: 159, type: 5, amount: 1, name: "Hunter's Dagger+", rarity: 1, materials: [202] },
        { id: 300, type: 5, amount: 1, name: "Late Blade", rarity: 5, materials: [202] },
      ],
    ],
    [[], [], [], []],
    [[], [], [], []],
  ];
  const q = quest(pieces, [LARGE], levels);
  const seen = (stars: number) => {
    const out = new Set<string>();
    for (let n = 1; n < 150; n++) {
      q.setUpQuest(90000 + stars * 1000 + n);
      q.cpu.setU8(HEADER + 0x66, stars);
      q.settle();
      for (const o of offers(q.frame()))
        if (o.reward === "Hunter's Dagger+" || o.reward === "Late Blade") out.add(o.reward);
    }
    return [...out].sort();
  };
  // Each quest's clock above the last one's, so each is a new quest.
  assert.deepEqual(seen(1), ["Hunter's Dagger+"]);
  assert.deepEqual(seen(5), ["Late Blade"], "5 stars: never the starter dagger");
});

test("a hunt's item rewards are its monster's drops at its rank, and nothing else", () => {
  const q = quest(TIED_POOL, [LARGE], ANY_LEVEL, encodeDrops(TIGREX_DROPS));
  const seen = new Set<string>();
  for (let n = 1; n < 300; n++) {
    for (const reward of next(q, n).map((o) => o.reward)) {
      assert.doesNotMatch(reward, /Ore/, "not an item the quest isn't tied to");
      const item = /^(Tigrex \w+)/.exec(reward)?.[1];
      if (item) seen.add(item);
    }
  }
  assert.deepEqual([...seen].sort(), ["Tigrex Claw", "Tigrex Scale", "Tigrex Shell"]);

  // Another rank's drops, or another monster's, aren't the hunt's: no item at all.
  const other = quest(
    TIED_POOL,
    [LARGE],
    ANY_LEVEL,
    encodeDrops([
      ...TIGREX_DROPS.map((d) => ({ ...d, band: "high" as const })),
      ...TIGREX_DROPS.map((d) => ({ ...d, emId: LARGE + 1 })),
    ]),
  );
  for (let n = 1; n < 300; n++) {
    for (const o of next(other, n)) assert.doesNotMatch(o.reward, /Ore|Tigrex/);
  }
});

test("a quest's own rewards tie its items too, and with nothing tied no item comes", () => {
  const q = quest(TIED_POOL);
  const delivery = (n: number) => {
    q.setUpQuest(90000 + n, 1, "delivery");
    // Its reward tables: one, giving Tigrex Shell (and an empty entry), then the end.
    q.cpu.setU32(HEADER + 0x0c, 0x680);
    q.cpu.load(HEADER + 0x680, [0x0003_8000, 0x6a0, 0x0000_ffff]);
    q.cpu.load(HEADER + 0x6a0, [0x00ce_0032, 0xffff_0001]);
    q.settle();
    return offers(q.frame());
  };
  let shells = 0;
  for (let n = 1; n < 400; n++) {
    for (const reward of delivery(n).map((o) => o.reward)) {
      assert.doesNotMatch(reward, /Ore/, "not an item the quest isn't tied to");
      if (/^Tigrex Shell/.test(reward)) shells++;
    }
  }
  assert.ok(shells > 0);
  // A quest with nothing tied (no rewards, a monster with no drops): no item comes.
  const none = quest(TIED_POOL, [LARGE], ANY_LEVEL, encodeDrops([]));
  for (let n = 1; n < 300; n++) {
    for (const o of next(none, n)) assert.doesNotMatch(o.reward, /Ore|Tigrex/);
  }
});

test("the pool keeps every tied item that fits a grade, whatever rank it's from", () => {
  const values = new Map(
    [1, 2, ...Array.from({ length: 50 }, (_, k) => k + 10)].map((id) => [
      id,
      { price: 300, carry: 99 },
    ]),
  );
  const tied = tiedItems([
    { band: "low", itemId: 2, emId: LARGE }, // a High Rank item a Low Rank monster drops
    { band: "low", itemId: 1 },
    { band: "low", itemId: 5000 }, // past the tied bits: left out
  ]);
  assert.deepEqual([...tied.get("low")!].sort(), [1, 2]);
  const pool = pactPool(values, [], new Map(), tied);
  const grade1 = pool[0]![0]!.map((e) => e.id);
  assert.deepEqual(grade1, [1, 2], "both tied items, and only them");

  const drops = encodeDrops([
    { band: "high", emId: LARGE, itemId: 9 },
    { band: "high", emId: LARGE, itemId: 8 },
    { band: "high", emId: LARGE, itemId: 9 },
    { band: "g", emId: 200, itemId: 1 }, // past the species: left out
  ]);
  const span = (1 * 96 + LARGE) * 4;
  const first = drops.readUInt16LE(span);
  assert.equal(drops.readUInt16LE(span + 2), 2);
  const at = 3 * 96 * 4 + first * 2;
  // Only this species drops them, so they're its own parts.
  assert.deepEqual([drops.readUInt16LE(at), drops.readUInt16LE(at + 2)], [8 | OWN, 9 | OWN]);
  assert.equal(drops.length, 3 * 96 * 4 + 2 * 2);
});

test("the Training School's tokens: what it gives with no price that stacks, in Low Rank's hardest grade alone", () => {
  const values = new Map([
    [925, { price: 0, carry: 99 }], // Blackbelt Ticket
    [147, { price: 0, carry: 99 }], // Expand Pickaxe
    [884, { price: 1000, carry: 99 }], // Kut-Ku Coin: graded as any item
    [860, { price: 10000, carry: 15 }], // Steel Egg: never drawn
    [30, { price: 0, carry: 1 }], // doesn't stack
    [927, { price: 0, carry: 99 }], // a quest item (the Paw Pass Ticket)
  ]);
  const tokens = trainingTokens([925, 147, 884, 860, 30, 927, 925, 5000], values);
  assert.deepEqual(
    [...tokens].sort((a, b) => a - b),
    [147, 925],
  );
  const bits = encodeTokens(tokens);
  assert.equal(bits.length, 2048 / 8);
  assert.equal(bits[925 >> 3]! & (1 << (925 & 7)), 1 << (925 & 7));
  assert.equal(
    bits.reduce((n, b) => n + b.toString(2).replace(/0/g, "").length, 0),
    2,
  );

  const both = new Set([147, 884, 925]);
  const tied = new Map([
    ["low", both],
    ["high", both],
  ] as const);
  const pool = pactPool(values, [], new Map(), tied, [], new Set(), tokens);
  const ids = (band: number, g: number) => pool[band]![g]!.map((e) => [e.id, e.amount]);
  assert.deepEqual(ids(0, 0), [[884, 3]]);
  assert.deepEqual(ids(0, 1), []);
  assert.deepEqual(ids(0, 2), [
    [147, 1],
    [925, 1],
  ]);
  for (let g = 0; g < 3; g++) assert.ok(!ids(1, g).some(([id]) => id === 925 || id === 147));
});

const BLADE = /^(Dull blade|Brittle blade)/;
/** A quest for a Blademaster (melee weapon kind 5), its offers until one matches. */
function bladeQuestOffering(wanted: (o: { penalty: string; reward: string }) => boolean) {
  const q = quest();
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  return questOfferingIn(q, wanted).q;
}
const sharpness = (q: Quest) => [q.cpu.u16(HUNTER + 0x10f2), q.cpu.u16(HUNTER + 0x60c)];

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
    // One sharpness pact a window: Dull and Brittle share a group.
    assert.ok(list.filter(penalty(BLADE)).length <= 1, list.map((o) => o.penalty).join(", "));
  }
  assert.deepEqual([...found].sort(), ["Brittle blade", "Dull blade"]);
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

test("with nothing of the quest's, no item comes, never another quest's own", () => {
  const pool: PactPool = [
    [
      [
        { id: 202, type: 0xff, amount: 10, name: "Iron Ore" },
        { id: 210, type: 0xff, amount: 3, name: "Kirin Hide" },
      ],
      [
        { id: 203, type: 0xff, amount: 5, name: "Machalite Ore" },
        { id: 211, type: 0xff, amount: 2, name: "Kirin Horn" },
      ],
      [{ id: 212, type: 0xff, amount: 1, name: "Kirin Azure Horn" }],
      [],
    ],
    [[], [], [], []],
    [[], [], [], []],
  ];
  const q = quest(pool, [LARGE], ANY_LEVEL, encodeDrops([]));
  for (let n = 1; n < 300; n++) {
    for (const o of next(q, n)) assert.doesNotMatch(o.reward, /Ore|Kirin/, "nothing tied");
  }
  // Kirin's own hunt gets its parts.
  const kirin = quest(
    pool,
    [LARGE],
    ANY_LEVEL,
    encodeDrops([210, 211, 212].map((itemId) => ({ band: "low" as const, emId: LARGE, itemId }))),
  );
  questOfferingIn(kirin, reward(/^Kirin Azure Horn/));
});

test("names that share words are packed, and read the same on the cards", () => {
  const names = ["Helm", "Mail", "Vambraces", "Tasset", "Greaves"].flatMap((part) =>
    ["Rathalos Soul", "Rathian Heart", "Golden Moon"].map((set) => `${set} ${part}`),
  );
  const { packed, dictionary } = packNames(names);
  const bytes = (list: string[]) => list.reduce((n, name) => n + name.length + 1, 0);
  assert.ok(bytes([...packed, ...dictionary]) < bytes(names) * 0.7);
  const pieces = names.map((name, k) => ({ ...POOL[0]![3]![0]!, id: 40 + k, name }));
  const q = quest([[[], [], [], pieces], POOL[1]!, POOL[2]!]);
  q.perks(PERK.armory);
  const seen = new Set<string>();
  for (let n = 1; n <= 600; n++) {
    for (const o of next(q, n)) if (!/^(Zenny|Quest)|z$/.test(o.reward)) seen.add(o.reward);
  }
  assert.deepEqual([...seen].sort(), [...names].sort());
});

test("the pool keeps every tied item, and stays within its u16 offsets", () => {
  // Wider than any disc's: every named item tied at every rank, priced to fit
  // a grade, and every weapon and armor of the game by its own name.
  const ids = Array.from({ length: 1116 }, (_, k) => k + 1);
  const values = new Map(ids.map((id) => [id, { price: 4800, carry: 99 }]));
  const tied = tiedItems(
    (["low", "high", "g"] as const).flatMap((band) => ids.map((itemId) => ({ band, itemId }))),
  );
  const strings = readRawData<Record<string, Record<string, string>>>(DATA, "strings", "en.json");
  const equipment = [
    "leggings",
    "helmet",
    "plate",
    "gauntlets",
    "waist",
    "melee",
    "ranged",
  ].flatMap((table, type) =>
    Object.entries(strings[table]!).map(([id, name]) => ({
      type,
      id: Number(id),
      name,
      rarity: Number(id) % 10,
    })),
  );
  assert.ok(equipment.length > 3400, `${equipment.length} pieces`);
  const pool = pactPool(values, equipment, new Map(), tied);
  const grade = pool[1]![0]!;
  assert.ok(grade.length > 200, `${grade.length} tied items, none sampled out`);
  assert.equal(new Set(grade.map((e) => e.id)).size, grade.length, "each item once");
  const bytes = encodePactPool(pool);
  assert.ok(bytes.length < 0x10000, `${bytes.length} bytes`);
  // Past its u16 offsets it says so, rather than writing a bad pool.
  const huge = Array.from({ length: 3000 }, (_, k) => ({
    id: k + 1,
    type: 0xff,
    amount: 1,
    name: createHash("sha256").update(`${k}`).digest("base64").slice(0, 28), // nothing to share
  }));
  assert.throws(() => encodePactPool([[huge, [], [], []]]), /64 KB/);
  // Nor more pieces for a rank than the blob can mark as owned.
  const pieces = huge.slice(0, RANK_PIECES + 1).map((e) => ({ ...e, type: 5 }));
  assert.throws(() => encodePactPool([[[], [], [], [pieces[1]!, pieces[0]!]]]), /in order/);
  assert.throws(() => encodePactPool([[[], [], [], pieces]]), /past its 2048/);
});

test("an item's record marks it an Account Item by its flag bit alone", () => {
  const table = { base: 0, count: 4, priceField: 12 };
  const eboot = Buffer.alloc(table.count * ITEM_ENTRY_SIZE);
  const record = (id: number, flags: number) => {
    const at = id * ITEM_ENTRY_SIZE;
    eboot.writeUInt8(10, at + STACK_FIELD);
    eboot.writeUInt32LE(2000, at + table.priceField);
    eboot.writeUInt8(flags, at + FLAGS_FIELD);
  };
  record(1, ACCOUNT_ITEM_BIT); // Royal Rhino's
  record(2, 0);
  record(3, 0xff & ~ACCOUNT_ITEM_BIT); // every other bit
  const values = readItemValues(eboot, table);
  assert.deepEqual(values.get(1), { price: 2000, carry: 10, account: true });
  assert.deepEqual(values.get(2), { price: 2000, carry: 10, account: false });
  assert.equal(values.get(3)!.account, false);
});

test("an Account Item is never in the pool, at any grade, so no reward or jackpot pays one", () => {
  const values = new Map([
    [261, { price: 2000, carry: 10, account: true }], // Royal Rhino: worth a grade
    [262, { price: 2500, carry: 99 }], // as much, not one
  ]);
  const tied = tiedItems([261, 262].map((itemId) => ({ band: "low" as const, itemId })));
  const pool = pactPool(values, [], new Map(), tied);
  const items = pool[0]!
    .slice(0, 3)
    .flat()
    .map((e) => e.id);
  assert.ok(items.includes(262), "the other item is drawn");
  assert.ok(!items.includes(261), "the Account Item isn't");
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  let game: ReturnType<typeof loadGame> | undefined;
  const load = () => {
    if (game) return game;
    const source = openDisc(disc.path);
    return (game = loadGame(source, new PatchableImage(source).iso));
  };

  test(
    `${region}: the item table marks exactly the Account Items`,
    { skip: disc.skip },
    async () => {
      const game = await load();
      const values = readItemValues(game.eboot, findItemTable(game)!);
      const marked = [...values].filter(([, v]) => v.account).map(([id]) => id);
      assert.deepEqual(marked, ACCOUNT_ITEMS);
    },
  );

  test(
    `${region}: a hunt's pact can pay every piece made from its monster's parts: Yama Tsukami's`,
    { skip: disc.skip },
    async () => {
      const game = await load();
      const { pool, quests } = readPactPool(game, new Edits(game), findItemTable(game)!);
      assert.ok(encodePactPool(pool).length < 0xf000, "well within its 64 KB");
      const materials = encodePieceMaterials(pool).length;
      assert.ok(
        materials < 18 * 1024,
        `${materials} bytes: PER_DISC (blob-room.test.ts) counts them`,
      );
      const { own } = quests.find((q) => q.band === "g" && q.own?.has(770))!; // AncientDrgnwood
      const top = pool[2]![3]!.filter(
        (e) => e.rarity === 10 && e.materials!.some((id) => own!.has(id)),
      );
      // Every piece, by its recipes, for every hunt.
      const made = pieceMaterials(game.eboot, game.resolver);
      pool.forEach((kinds, b) => {
        const hunts = quests.flatMap((q) => (q.own && q.band === POOL_BANDS[b] ? [q.own] : []));
        for (const e of kinds[3]!.filter((e) => !e.boss)) {
          const parts = mainParts(new Set(made.get(pieceKey(e.type, e.id))), hunts);
          for (const own of hunts.filter((h) => [...parts].some((id) => h.has(id)))) {
            assert.ok(
              e.materials!.some((id) => own.has(id)),
              `${e.name}: a hunt never pays it`,
            );
          }
        }
      });
      // The longsword, lance, gunlance and horn among the first; the bow and heavy bowgun the others.
      assert.ok(top.filter((e) => e.type === 5).length >= 8, `${top.length} pieces`);
      assert.ok(top.filter((e) => e.type === 6).length >= 4);
      assert.deepEqual([...new Set(top.map((e) => e.type))], [0, 1, 2, 3, 4, 5, 6]);
    },
  );

  test(
    `${region}: a Bullfango Head, which seldom drops, comes at most 2 at a time in Low Rank`,
    { skip: disc.skip },
    async () => {
      const game = await load();
      const { pool } = readPactPool(game, new Edits(game), findItemTable(game)!);
      const [light, middling, hard] = pool[0]!.map((grade) => grade.find((e) => e.id === 323));
      assert.equal(light, undefined);
      assert.deepEqual([middling?.amount, middling?.most], [2, 2]);
      assert.equal(hard, undefined);
    },
  );

  test(
    `${region}: the quests to slay small monsters, whatever large ones are there`,
    { skip: disc.skip },
    async () => {
      const { quests } = await load();
      const small = new Map(
        quests.map((q) => [q.parsed.header.questId, slaysSmall(q.file.payload, q.parsed)]),
      );
      for (const [id, slays] of [
        [11101, true], // Remobras, an Iodrome there
        [10410, true], // Shakalakas, a Blue Yian Kut-Ku there
        [10107, true], // Blangos, a Bulldrome there
        [3, true], // the same
        [10412, true], // Remobras alone
        [2013, false], // the Vespoid Queen
        [3007, false],
        [11004, false],
        [1211, false], // Kirin
        [2227, false], // White Fatalis
        [1213, false], // Kushala Daora
      ] as const)
        assert.equal(small.get(id), slays, `${id}`);
    },
  );
}
