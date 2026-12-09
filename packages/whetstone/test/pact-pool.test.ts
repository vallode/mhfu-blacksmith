import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  GATHERED,
  OWN,
  demandCaps,
  pactLevels,
  pactPool,
  RANK_PIECES,
  RELATED_PIECES,
  tiedItems,
  trainingTokens,
  type PactPool,
} from "../src/patches/pact-pool.js";
import {
  encodeDrops,
  encodePactPool,
  encodePieceMaterials,
  encodeTokens,
  packNames,
} from "../src/patches/pact-tables.js";
import { Rng } from "../src/rng.js";
import {
  HEADER,
  REWARD_BOX,
  EQUIPMENT_BOX,
  LARGE,
  POOL,
  ANY_LEVEL,
  quest,
  Quest,
  offers,
  take,
  next,
  questOfferingIn,
  penalty,
  reward,
  amount,
  glass,
  JACKPOT,
  jackpot,
  PERK,
  left,
  TIED_POOL,
  TIGREX_DROPS,
} from "./pact-harness.js";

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

test("a piece made from the quest's own materials comes up far more than another", () => {
  const kris = POOL[0]![3]![0]!;
  const hunted = { ...kris, name: "Bone Kris", materials: [900, 202] }; // 202: the hunt's monster drops it
  const other = { ...kris, id: 41, name: "Bone Axe", materials: [901] };
  /** How often 800 windows offer each piece. */
  const count = (pieces: PactPool[0][0], owned?: number) => {
    const q = quest([[[], [], [], pieces], POOL[1]!, POOL[2]!]);
    q.perks(PERK.armory);
    if (owned) q.cpu.setU32(EQUIPMENT_BOX, owned);
    const seen = { kris: 0, axe: 0 };
    for (let n = 1; n <= 800; n++) {
      const list = next(q, n);
      seen.kris += list.filter(reward(/^Bone Kris$/)).length;
      seen.axe += list.filter(reward(/^Bone Axe$/)).length;
    }
    return seen;
  };
  const both = count([hunted, other]);
  // 100 to 10, the 10 either.
  assert.ok(both.axe > 0 && both.axe * 8 < both.kris, JSON.stringify(both));
  const none = count([{ ...hunted, materials: [900] }, other]);
  assert.ok(none.kris + none.axe > 100, `with nothing related, any piece: ${JSON.stringify(none)}`);
  assert.ok(none.kris < none.axe * 2 && none.axe < none.kris * 2, JSON.stringify(none));
  const had = count([hunted, other], 0x0028_0501);
  assert.ok(had.axe > had.kris * 3, `related but owned, a new one: ${JSON.stringify(had)}`);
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
    const seen = { own: 0, shared: 0 };
    for (let n = 1; n <= 1200; n++) {
      q.setUpQuest(90000 + n);
      if (target !== undefined) {
        q.cpu.setU8(HEADER + 0x4c, 1);
        q.cpu.load(HEADER + 0x28, [1, target | (1 << 16)]);
      }
      q.settle();
      const list = offers(q.frame());
      seen.own += list.filter(reward(/^Own Sword$/)).length;
      seen.shared += list.filter(reward(/^Shared Sword$/)).length;
    }
    return seen;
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
  const pool = pactPool(values, [], new Rng("piles"), new Map(), tied, quests);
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
  const pool = pactPool(new Map(), equipment, new Rng("parts"), new Map(), new Map(), quests);
  assert.deepEqual(
    pool[0]![3]!.map((e) => [...e.materials!].sort()),
    [[20, 21], [10, 11], []],
  );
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
    new Rng("gathered"),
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

test("a piece keeps its monster's parts where they can be gathered too, and its rank's rarest gathered materials", () => {
  const low = { band: "low" as const, stars: 1 };
  const pool = pactPool(
    new Map(),
    [
      { type: 5, id: 1, name: "Scale Blade", rarity: 0, materials: [60, 61] },
      { type: 5, id: 2, name: "Ore Blade", rarity: 0, materials: [5, 10, 11, 12] },
    ],
    new Rng("both"),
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
      [11 | GATHERED, 12 | GATHERED],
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
  const pool = pactPool(new Map(), equipment, new Rng("kin"), new Map(), new Map(), quests);
  const pieces = pool[0]![3]!;
  for (const n of quests.keys()) {
    const related = pieces.filter((e) => e.materials!.includes(100 + n));
    assert.equal(related.length, RELATED_PIECES, `hunt ${n}`);
  }
  assert.ok(
    pieces.every((e) => !e.materials!.includes(50)),
    "what every quest gives says nothing",
  );

  const piece = { id: 1, type: 5, amount: 1, name: "A" };
  const bytes = encodePieceMaterials([
    [[], [], [], [piece, { ...piece, materials: [7, 8] }]],
    [[], [], [], [{ ...piece, materials: [9] }]],
    [[], [], [], []],
  ]);
  const words = Array.from({ length: bytes.length / 2 }, (_, k) => bytes.readUInt16LE(k * 2));
  assert.deepEqual(words, [0, 2, 3, 0, 0, 0, 0, 7, 8, 0, 0, 9, 0, 0, 0]);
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
  const pool = pactPool(values, equipment, new Rng("pool"), new Map(), tied);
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
    new Rng("demand"),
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
  const loose = pactPool(values, [], new Rng("demand"), new Map([[2, 5]]), tied);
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

test("a jackpot's pile stops at the item's share of what recipes need", () => {
  const capped: PactPool = [
    [[], [], [{ id: 204, type: 0xff, amount: 2, name: "Dragonite Ore", most: 5 }], []],
    [[], [], [], []],
    [[], [], [], []],
  ];
  const { q } = questOfferingIn(quest(capped), glass);
  const list = offers(q.frame());
  assert.equal(list.find(glass)!.reward, "Dragonite Ore x5 +30000z");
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
        { id: 159, type: 5, amount: 1, name: "Hunter's Dagger+", rarity: 1 },
        { id: 300, type: 5, amount: 1, name: "Late Blade", rarity: 5 },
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
  const pool = pactPool(values, [], new Rng("tied"), new Map(), tied);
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
  const pool = pactPool(values, [], new Rng("tokens"), new Map(), tied, [], new Set(), tokens);
  const ids = (band: number, g: number) => pool[band]![g]!.map((e) => [e.id, e.amount]);
  assert.deepEqual(ids(0, 0), [[884, 3]]);
  assert.deepEqual(ids(0, 1), []);
  assert.deepEqual(ids(0, 2), [
    [147, 1],
    [925, 1],
  ]);
  for (let g = 0; g < 3; g++) assert.ok(!ids(1, g).some(([id]) => id === 925 || id === 147));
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
  for (let n = 1; n <= 300; n++) {
    for (const o of next(q, n)) if (!/^(Zenny|Quest)|z$/.test(o.reward)) seen.add(o.reward);
  }
  assert.deepEqual([...seen].sort(), [...names].sort());
});

test("the pool keeps every tied item, and stays within its u16 offsets", () => {
  // The widest a seed can make it: every named item tied at every rank,
  // priced to fit a grade, and 12 pieces of every rarity.
  const ids = Array.from({ length: 1116 }, (_, k) => k + 1);
  const values = new Map(ids.map((id) => [id, { price: 4800, carry: 99 }]));
  const tied = tiedItems(
    (["low", "high", "g"] as const).flatMap((band) => ids.map((itemId) => ({ band, itemId }))),
  );
  const equipment = Array.from({ length: 11 }, (_, rarity) =>
    Array.from({ length: 12 }, (_, k) => ({
      type: 5,
      id: 1000 + rarity * 12 + k,
      name: `Piece ${rarity} ${k} of a long name`.slice(0, 28),
      rarity,
    })),
  ).flat();
  const pool = pactPool(values, equipment, new Rng("cap"), new Map(), tied);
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
  assert.throws(() => encodePactPool([[[], [], [], pieces]]), /past its 256/);
});
