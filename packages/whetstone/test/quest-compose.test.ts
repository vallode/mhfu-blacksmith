import assert from "node:assert/strict";
import { test } from "node:test";
import { parseQuest, type QuestDoc, type Spawn } from "mhfu-extract/src/quests/document.js";
import {
  capturableMonsters,
  composeChoices,
  composeQuest,
  type ComposeSpec,
} from "../src/quest-compose.js";
import { SWARM_MAGIC } from "../src/event-quest.js";

const TEOSTRA = 65;
const LUNASTRA = 64;
const TIGREX = 75;
const NARGACUGA = 81;
const RAJANG = 53;
const RATHALOS = 11;
const KIRIN = 33;
const IODROME = 31;

const spawn = (monster: number, stage: number, power: number): Spawn => ({
  monster,
  variant: 0,
  quantity: 1,
  power,
  attr1: 7,
  attr2: 1,
  stage,
  flag: 3,
  data1: [96000, 0, 0, 1],
  rotation: stage * 10,
  x: stage * 100,
  y: 5,
  z: stage * 1000,
  data2: [2, 0, 0, 0],
});

interface Fixture {
  id: number;
  map: number;
  rank?: number;
  table?: number;
  type?: number;
  /** Goal flags and target. */
  goal: [number, number];
  large: Spawn[][];
  reward: number;
  supplies?: number;
  objective?: boolean;
  /** No small monsters, as in an arena. */
  noSmalls?: boolean;
}

function quest(f: Fixture): QuestDoc {
  return {
    header: {
      objectives: [
        { kind: f.objective ? 1 : 0, id: f.objective ? f.goal[1] : 0, count: 0, slot: 1 },
        { kind: 0, id: 0, count: 0, slot: 2 },
      ],
      sizePercent: 100,
      clearPoints: 0,
      failurePoints: 0,
      rank: f.rank ?? 5,
      spawn: 0,
      supplyCond: 0,
      unk47: 0,
      unk48: 0,
      statTable: f.table ?? 0,
      unk4a: 0,
      attackRoll: 0,
      questType: 0x4000 | (f.type ?? 4),
      fee: 100,
      reward: 1000,
      penalty: 300,
      timeLimit: 90000,
      questId: f.id,
      stars: 1,
      unk67: 0,
      map: f.map,
      specialCond: 0,
      unk6a: 1,
      unk6c: f.goal[0] & 0xff,
      unk6d: (f.goal[0] >> 8) & 0xff,
      unk6e: f.goal[0] >>> 16,
      targetId: f.goal[1],
      targetNum: 1,
      unk74: 0,
      unk78: 0,
    },
    text: {
      slots: [0, 0, 0, 0, 0, 0, 0],
      blocks: [[`Quest ${f.id}`, "Goal", `Fail ${f.id}`, "Details", "Monsters", `Client ${f.id}`]],
    },
    arena: null,
    script: [[1, 0, 0, 0]],
    supplies: Array.from({ length: f.supplies ?? 1 }, (_, k) => ({ item: k + 1, amount: 1 })),
    suppliesEnd: f.id,
    gatherTables: [{ items: [{ chance: 100, item: 3 }] }],
    gatherAreas: [[{ x: 0, y: 0, z: 0, range: 50, table: 0, mostGathers: 1, type: 0, gathers: 1 }]],
    rewards: [
      { kind: 0x8000, param: 0x500, items: [{ chance: 100, item: f.reward, amount: 1 }] },
      { kind: 0x8001, param: 0, items: [{ chance: 100, item: 9, amount: 1 }] },
    ],
    positions: null,
    small: f.noSmalls
      ? { sets: [], lists: [], groups: [] }
      : {
          sets: [0, 0, 0],
          lists: [{ areas: [{ stage: 7, group: 0 }], stamp: 0 }],
          groups: [{ preload: [24], spawns: [{ ...spawn(24, 0, 0), attr1: 0, attr2: 0 }] }],
        },
    large: f.large.map((spawns) => ({
      unk1: 1,
      unk2: 0,
      preload: spawns.map((s) => s.monster),
      spawns,
    })),
  };
}

/**
 * Volcano (Night) at G rank: a Tigrex hunt (the donor), an elder's repel
 * (not a donor: its type), a Rajang slay in stat table 1 with more supplies,
 * and a Rathalos hunt with an objective (not a donor). A High Rank Rathalos
 * and Lunastra, Kirin in the Snowy Mountains, Nargacuga only in an unused copy.
 */
const DISC: QuestDoc[] = [
  quest({
    id: 3101,
    map: 19,
    goal: [1, TIGREX],
    large: [[spawn(TIGREX, 8, 20)], [spawn(IODROME, 11, 3)]],
    reward: 101,
    supplies: 4,
  }),
  quest({
    id: 3102,
    map: 19,
    type: 0x81,
    goal: [0x18004, TEOSTRA],
    large: [[spawn(TEOSTRA, 7, 26)]],
    reward: 102,
  }),
  quest({
    id: 3103,
    map: 19,
    table: 1,
    type: 1,
    goal: [0x201, RAJANG],
    large: [[spawn(RAJANG, 9, 9)]],
    reward: 103,
    supplies: 200,
  }),
  quest({
    id: 3104,
    map: 19,
    goal: [1, RATHALOS],
    large: [[spawn(RATHALOS, 10, 22)]],
    reward: 104,
    objective: true,
  }),
  quest({
    id: 2105,
    map: 19,
    rank: 2,
    goal: [1, RATHALOS],
    large: [[spawn(RATHALOS, 10, 5)]],
    reward: 105,
  }),
  quest({
    id: 2106,
    map: 3,
    rank: 2,
    table: 2,
    goal: [0x201, LUNASTRA],
    large: [[spawn(LUNASTRA, 30, 4)]],
    reward: 106,
  }),
  quest({
    id: 3107,
    map: 11,
    type: 1,
    goal: [0x201, KIRIN],
    large: [[spawn(KIRIN, 40, 12)]],
    reward: 107,
  }),
  // An arena: two Tigrex points on its floor and a ledge above, no small monsters.
  quest({
    id: 3213,
    map: 9,
    goal: [1, TIGREX],
    large: [
      [{ ...spawn(TIGREX, 90, 9), x: 9000, y: 0, z: 8000 }],
      [{ ...spawn(TIGREX, 90, 9), x: 11000, y: 0, z: 11000 }],
      [{ ...spawn(RAJANG, 90, 9), x: 5000, y: 1200, z: 7000 }],
    ],
    reward: 109,
    noSmalls: true,
  }),
  quest({
    id: 30500,
    map: 19,
    goal: [1, NARGACUGA],
    large: [[spawn(NARGACUGA, 12, 1)]],
    reward: 108,
  }),
];

const TEXT = { title: "Weekly: Test", details: "A test quest." };

const compose = (spec: Partial<ComposeSpec>) =>
  composeQuest(DISC, {
    id: 60200,
    map: 19,
    rank: "g",
    large: [[TEOSTRA], [RAJANG]],
    text: TEXT,
    ...spec,
  } as ComposeSpec);

const read = (spec: Partial<ComposeSpec>) => parseQuest(compose(spec).payload);

test("a quest from a map and its monsters: the donor's map parts, the monsters at their kind's points", () => {
  const made = compose({});
  assert.equal(made.donor, 3101);
  const doc = parseQuest(made.payload);
  const h = doc.header;
  assert.equal(h.questId, 60200);
  assert.equal(h.map, 19);
  assert.equal(h.rank, 5);
  // Both start out together: one spawn group, Teostra first.
  assert.equal(doc.large.length, 1);
  const [teostra, rajang] = doc.large[0]!.spawns;
  assert.deepEqual(doc.large[0]!.preload, [TEOSTRA, RAJANG]);
  assert.deepEqual(
    [teostra!.monster, teostra!.stage, teostra!.x, teostra!.z, teostra!.rotation],
    [TEOSTRA, 7, 700, 7000, 70],
  );
  assert.deepEqual([rajang!.monster, rajang!.stage], [RAJANG, 9]);
  // The record's own quest-specific fields are cleared.
  assert.deepEqual(
    [teostra!.flag, teostra!.attr1, teostra!.attr2, teostra!.data1, teostra!.data2],
    [0, 0, 0, [0, 0, 0, 0], [0, 0, 0, 0]],
  );
  // Stat table 0 (Teostra's quest; a tie with Rajang's 1 goes to the lower),
  // Teostra's row in it, Rajang's own row as it has none there.
  assert.equal(h.statTable, 0);
  assert.deepEqual([teostra!.power, rajang!.power], [26, 9]);
  // Neither is ever hunted on the disc: both slain, both needed.
  assert.deepEqual([h.unk6c, h.unk6d, h.unk6e, h.targetId, h.targetNum], [1, 2, 0, TEOSTRA, 1]);
  assert.deepEqual([h.unk74, h.unk78], [0x201, RAJANG | (1 << 16)]);
  assert.equal(h.unk6a, 2);
  assert.equal(h.questType, 0x4001);
  // The donor's map parts.
  assert.equal(doc.supplies.length, 4);
  assert.equal(doc.suppliesEnd, 3101);
  // Rewards: Teostra's quest's main list only (a repel, there being no hunt).
  assert.deepEqual(
    doc.rewards.map((r) => [r.kind, r.items.map((i) => i.item)]),
    [[0x8000, [102]]],
  );
  // Text in every language: generated goal and monsters, the donor's fail and client.
  assert.ok(doc.text.slots.every((s) => s === doc.text.slots[0]));
  assert.deepEqual(doc.text.blocks[doc.text.slots[0]!], [
    "Weekly: Test",
    "Slay a Teostra and a Rajang",
    "Fail 3101",
    "A test quest.",
    "Teostra and Rajang",
    "Client 3101",
  ]);
  assert.ok(made.changes.includes("Teostra: queue 1, area 7, power 26"));
});

test("the map by ID or name, and the rank", () => {
  assert.equal(read({ map: "volcano (night)" }).header.map, 19);
  assert.throws(() => compose({ map: 99 }), /map 99 isn't a map/);
  assert.throws(() => compose({ map: "Moon" }), /"Moon" isn't one of/);
  assert.throws(() => compose({ rank: "x" as "g" }), /rank must be one of low, high, g/);
});

test("the donor: the smallest Hunt or Slay quest at the rank with large monsters and no objectives", () => {
  // 3102 (a repel) and 3104 (an objective) are smaller; 3103 is bigger.
  assert.equal(compose({}).donor, 3101);
  const withoutTigrex = DISC.filter((d) => d.header.questId !== 3101);
  assert.equal(
    composeQuest(withoutTigrex, {
      id: 60200,
      map: 19,
      rank: "g",
      large: [[RAJANG]],
      text: TEXT,
    }).donor,
    3103,
  );
  assert.throws(
    () => compose({ map: 3, large: [[LUNASTRA]] }),
    /no g rank Hunt or Slay quest on Desert \(Day\)/,
  );
  // A quest with no large monsters is no donor either.
  const empty = DISC.map((d) => (d.header.questId === 3101 ? { ...d, large: [] } : d));
  assert.equal(
    composeQuest(empty, { id: 60200, map: 19, rank: "g", large: [[RAJANG]], text: TEXT }).donor,
    3103,
  );
});

test("the queues: one or two, of one to five, the second no longer than the first", () => {
  assert.throws(() => compose({ large: [] }), /one or two queues/);
  assert.throws(() => compose({ large: [[RAJANG], [RAJANG], [RAJANG]] }), /one or two queues/);
  assert.throws(() => compose({ large: "x" as never }), /one or two queues/);
  assert.throws(() => compose({ large: [[]] }), /large\[0\] must hold 1 to 5/);
  assert.throws(() => compose({ large: [Array(6).fill(RAJANG)] }), /large\[0\] must hold 1 to 5/);
  assert.throws(() => compose({ large: [[RAJANG], [RAJANG, RAJANG]] }), /can't be longer/);
  // A queue one after another: a spawn group each, first records only.
  const doc = read({ large: [[TIGREX, RAJANG]], goals: [{ kind: "hunt", monster: TIGREX }] });
  assert.deepEqual(
    doc.large.map((g) => g.spawns.map((s) => s.monster)),
    [[TIGREX], [RAJANG]],
  );
  // Two queues of different lengths: the second's records go with the first groups.
  const two = read({
    large: [[TIGREX, IODROME], [RAJANG]],
    goals: [{ kind: "hunt", monster: TIGREX }],
  });
  assert.deepEqual(
    two.large.map((g) => g.spawns.map((s) => s.monster)),
    [[TIGREX, RAJANG], [IODROME]],
  );
});

test("monsters by emID, name or entry, as long as the disc's playable quests have them", () => {
  assert.equal(read({ large: [["rajang"]] }).large[0]!.spawns[0]!.monster, RAJANG);
  assert.equal(read({ large: [[{ monster: "Rajang" }]] }).large[0]!.spawns[0]!.monster, RAJANG);
  assert.throws(() => compose({ large: [[99]] }), /monster 99 is no large monster/);
  assert.throws(
    () => compose({ large: [["Nargacuga"]] }),
    /no large monster is called "Nargacuga"/,
  );
  assert.throws(() => compose({ large: [["Nobody"]] }), /no large monster is called "Nobody"/);
});

test("two monsters out at once need one overlay, or one of them none", () => {
  assert.throws(
    () => compose({ large: [[TEOSTRA], [TIGREX]] }),
    /can't be out at once.*Teostra; Tigrex/,
  );
  // A second queue with no overlay pairs with anything, a first queue changing overlays.
  const doc = read({
    large: [[TIGREX, TEOSTRA], [RAJANG]],
    goals: [{ kind: "hunt", monster: TIGREX }],
  });
  assert.deepEqual(
    doc.large.flatMap((g) => g.spawns.map((s) => s.monster)),
    [TIGREX, RAJANG, TEOSTRA],
  );
  // One queue changes overlays freely.
  assert.equal(
    read({ large: [[TIGREX, TEOSTRA]], goals: [{ kind: "hunt", monster: TIGREX }] }).large.length,
    2,
  );
  // Kin share theirs.
  assert.equal(
    read({ large: [[TEOSTRA], [{ monster: LUNASTRA, area: 9 }]] }).large[0]!.spawns.length,
    2,
  );
});

test("where each starts: its kind's points, or any monster's in an area the spec names", () => {
  assert.throws(
    () => compose({ large: [[KIRIN]] }),
    /no quest starts Kirin or its kin on Volcano \(Night\); it starts on Snowy Mountains \(Day\)/,
  );
  // Lunastra has no point here; Teostra, her kin, has.
  const kin = read({ large: [[LUNASTRA]] }).large[0]!.spawns[0]!;
  assert.deepEqual([kin.stage, kin.x], [7, 700]);
  // Two at the one point: refused, naming the areas left.
  assert.throws(
    () => compose({ large: [[TEOSTRA], [LUNASTRA]] }),
    /every point Lunastra starts at on Volcano \(Night\) is taken; give it an area where a large monster starts: 8, 11, 9, 10/,
  );
  // An area of another monster's point.
  const moved = read({ large: [[TEOSTRA], [{ monster: LUNASTRA, area: 9 }]] }).large[0]!.spawns[1]!;
  assert.deepEqual([moved.monster, moved.stage, moved.x], [LUNASTRA, 9, 900]);
  // Its kind's own point first in a named area.
  assert.equal(read({ large: [[{ monster: TEOSTRA, area: 7 }]] }).large[0]!.spawns[0]!.stage, 7);
  assert.throws(
    () => compose({ large: [[{ monster: TEOSTRA, area: 99 }]] }),
    /no large monster starts in area 99 of Volcano \(Night\); Teostra does in 7/,
  );
  assert.throws(
    () => compose({ large: [[TEOSTRA], [{ monster: RAJANG, area: 7 }]] }),
    /every point Rajang can start at in area 7 on Volcano \(Night\) is taken/,
  );
});

test("a Vespoid Queen that waits in the air for kills starts on the ground, out at once", () => {
  const QUEEN = 80;
  const waiting = { ...spawn(QUEEN, 7, 9), attr1: 30, y: 2500 };
  const disc = (stage: number, queen: Spawn = waiting) => [
    quest({ id: 3101, map: 19, goal: [1, TIGREX], large: [[spawn(TIGREX, stage, 9)]], reward: 1 }),
    quest({ id: 3102, map: 19, goal: [0x201, QUEEN], large: [[queen]], reward: 2 }),
  ];
  const make = (docs: QuestDoc[], large: ComposeSpec["large"]) =>
    parseQuest(composeQuest(docs, { id: 60100, map: 19, rank: "g", text: TEXT, large }).payload)
      .large[0]!.spawns[0]!;
  const queen = make(disc(7), [[QUEEN]]);
  assert.deepEqual([queen.attr1, queen.stage, queen.x, queen.y], [0, 7, 700, 5]);
  // Nor does another monster get her height, in her area.
  assert.equal(make(disc(7).reverse(), [[{ monster: TIGREX, area: 7 }]]).y, 5);
  // None starts on the ground there: she can't be had, and the form doesn't offer her.
  assert.throws(() => make(disc(8), [[QUEEN]]), /no quest starts Vespoid Queen or its kin/);
  assert.throws(() => make(disc(8), [[{ monster: TIGREX, area: 7 }]]), /no large monster starts/);
  assert.deepEqual(composeChoices(disc(8))[0]!.monsters, [{ em: TIGREX, areas: [8] }]);
  // One out at once in her own quest starts where it has her.
  assert.equal(make(disc(8, { ...waiting, attr1: 0, y: 38 }), [[QUEEN]]).y, 38);
});

test("power and quantity: the spec's, else the usual row in the quest's stat table, else the kin's", () => {
  const rows = (spec: Partial<ComposeSpec>) => read(spec).large[0]!.spawns.map((s) => s.power);
  assert.deepEqual(
    rows({ large: [[{ monster: TEOSTRA, power: 31 }], [{ monster: RAJANG, power: 0 }]] }),
    [31, 0],
  );
  // Lunastra has no G rank quest: Teostra's row.
  assert.deepEqual(rows({ large: [[{ monster: LUNASTRA }]] }), [26]);
  // Stat table 1 from the spec: Rajang's row there; Teostra has none, nor kin, so her record's.
  const doc = read({ monsters: { statTable: 1 } });
  assert.equal(doc.header.statTable, 1);
  assert.deepEqual(
    doc.large[0]!.spawns.map((s) => s.power),
    [26, 9],
  );
  for (const power of [32, -1, 1.5]) {
    assert.throws(
      () => compose({ large: [[{ monster: RAJANG, power }]] }),
      /large\[0\]\[0\]\.power must be a whole number from 0 to 31/,
    );
  }
  for (const quantity of [0, 6, 1.5]) {
    assert.throws(
      () => compose({ large: [[{ monster: RAJANG, quantity }]] }),
      /large\[0\]\[0\]\.quantity must be a whole number from 1 to 5/,
    );
  }
  const two = read({ large: [[{ monster: RAJANG, quantity: 2 }]] });
  assert.equal(two.large[0]!.spawns[0]!.quantity, 2);
  assert.equal(two.header.targetNum, 2);
  assert.equal(two.text.blocks[0]![1], "Slay 2 Rajang");
});

test("goals: by default each kind, hunted if the disc hunts it; else as the spec says", () => {
  const h = (spec: Partial<ComposeSpec>) => read(spec).header;
  // Tigrex is hunted on the disc; Iodrome isn't.
  const hunt = h({ large: [[TIGREX], [IODROME]] });
  assert.deepEqual(
    [hunt.unk6c, hunt.unk6d, hunt.targetId, hunt.unk74, hunt.unk6a, hunt.questType],
    [1, 0, TIGREX, 0x201, 2, 0x4004],
  );
  assert.throws(
    () => compose({ large: [[TIGREX, TEOSTRA, IODROME]] }),
    /3 kinds of large monster; say which/,
  );

  const one = h({ large: [[TIGREX, IODROME]], goals: [{ kind: "capture", monster: "Tigrex" }] });
  assert.deepEqual(
    [one.unk6c, one.unk6d, one.targetId, one.targetNum, one.unk74, one.unk78, one.unk6a],
    [1, 1, TIGREX, 1, 0, 0, 1],
  );
  const slay = h({ large: [[TIGREX]], goals: [{ kind: "slay", monster: TIGREX }] });
  assert.deepEqual([slay.unk6c, slay.unk6d, slay.questType & 0xff], [1, 2, 1]);
  const count = h({
    large: [[{ monster: RAJANG, quantity: 3 }]],
    goals: [{ kind: "slay", monster: RAJANG, count: 2 }],
  });
  assert.equal(count.targetNum, 2);

  assert.throws(() => compose({ goals: [] }), /goals must hold 1 to 2/);
  assert.throws(() => compose({ goals: "x" as never }), /goals must hold 1 to 2/);
  assert.throws(
    () => compose({ goals: Array(3).fill({ kind: "slay", monster: RAJANG }) }),
    /goals must hold 1 to 2/,
  );
  assert.throws(
    () => compose({ goals: [{ kind: "slay", monster: TIGREX }] }),
    /goals\[0\]: the quest has no Tigrex/,
  );
  for (const n of [0, 2, 1.5]) {
    assert.throws(
      () => compose({ goals: [{ kind: "slay", monster: RAJANG, count: n }] }),
      /goals\[0\]\.count must be from 1 to 1/,
    );
  }
  assert.throws(
    () => compose({ goals: [{ kind: "kill" as "slay", monster: RAJANG }] }),
    /goals\[0\]\.kind must be hunt, slay or capture/,
  );
  assert.throws(
    () => compose({ goals: [{ kind: "hunt", monster: RAJANG }] }),
    /goals\[0\]: Rajang can't be captured; slay it/,
  );
  assert.throws(
    () => compose({ goals: [{ kind: "capture", monster: RAJANG }] }),
    /Rajang can't be captured/,
  );
  assert.throws(
    () =>
      compose({
        goals: [
          { kind: "slay", monster: RAJANG },
          { kind: "slay", monster: RAJANG },
        ],
      }),
    /two goals name one monster/,
  );
});

test("rewards: a quest's for the first goal's monster, a hunt before a repel, else the donor's; the spec's over them", () => {
  const items = (spec: Partial<ComposeSpec>) =>
    read(spec).rewards.map((r) => r.items.map((i) => i.item));
  assert.deepEqual(items({ large: [[TIGREX]] }), [[101]]);
  assert.deepEqual(items({ large: [[RAJANG]] }), [[103]]);
  // Lunastra has no quest at this rank: the donor's.
  assert.deepEqual(items({ large: [[LUNASTRA]] }), [[101]]);
  assert.deepEqual(items({ large: [[RAJANG]], rewards: [{ item: 7, amount: 2, chance: 100 }] }), [
    [7],
  ]);
});

test("text: the goal and monster lines made to fit, or the spec's own", () => {
  const block = (spec: Partial<ComposeSpec>) => read(spec).text.blocks[0]!;
  assert.deepEqual(block({ large: [[IODROME]] }).slice(1, 5), [
    "Slay an Iodrome",
    "Fail 3101",
    "A test quest.",
    "Iodrome",
  ]);
  // Two lines when it runs long.
  assert.equal(block({ large: [[TIGREX], [IODROME]] })[1], "Hunt a Tigrex and Slay an\nIodrome");
  const long = { large: [[{ monster: TIGREX, quantity: 2 }], [{ monster: IODROME, quantity: 3 }]] };
  assert.equal(block(long)[1], "Hunt 2 Tigrex and Slay 3\nIodrome");
  assert.deepEqual(
    block({
      ...long,
      text: { ...TEXT, goal: "Clear the volcano", monsters: "Many", client: "Me", fail: "Oops" },
    }),
    ["Weekly: Test", "Clear the volcano", "Oops", "A test quest.", "Many", "Me"],
  );
  assert.throws(() => compose({ text: { ...TEXT, details: "x".repeat(29) } }), /text\.details/);
  const text = (t: unknown) => () => compose({ text: t as ComposeSpec["text"] });
  assert.throws(text(undefined), /text\.title: give one/);
  assert.throws(text({ details: "A test quest." }), /text\.title: give one/);
  assert.throws(text({ title: "Weekly: Test" }), /text\.details: give one/);
  assert.throws(text({ title: "Weekly: Test", details: 7 }), /text\.details: give one/);
});

test("a goal or monster line too long for its window needs the spec's own", () => {
  const long = (em: number) =>
    `${em === RAJANG ? "Rajang" : "Teostra"} the Unbelievably Long-Named`;
  const spec = {
    id: 60200,
    map: 19,
    rank: "g",
    large: [[TEOSTRA], [RAJANG]],
    text: TEXT,
  } as ComposeSpec;
  assert.throws(
    () => composeQuest(DISC, spec, long),
    /text\.goal: .* doesn't fit its window; give one/,
  );
  assert.throws(
    () => composeQuest(DISC, { ...spec, text: { ...TEXT, goal: "Slay both" } }, long),
    /text\.monsters: .* doesn't fit its window; give one/,
  );
  const made = composeQuest(
    DISC,
    { ...spec, text: { ...TEXT, goal: "Slay both", monsters: "Two" } },
    long,
  );
  assert.deepEqual(parseQuest(made.payload).text.blocks[0]!.slice(1, 5), [
    "Slay both",
    "Fail 3101",
    "A test quest.",
    "Two",
  ]);
});

test("refused: no main reward list anywhere, or rewards that aren't a list", () => {
  const bare = DISC.map((d) => ({ ...d, rewards: d.rewards.filter((r) => r.kind !== 0x8000) }));
  assert.throws(
    () => composeQuest(bare, { id: 60200, map: 19, rank: "g", large: [[RAJANG]], text: TEXT }),
    /no main reward list to start from/,
  );
  assert.throws(() => compose({ rewards: "x" as never }), /rewards: the list is empty/);
  assert.throws(() => compose({ rewards: [{ item: 1, amount: 1, chance: 50 }] }), /add up to 50/);
});

test("rewardLists: every list as the spec gives it, in its order, main lists as many as it likes", () => {
  const list = (item: number) => [{ item, amount: 2, chance: 100 }];
  const made = compose({
    rewardLists: [
      { kind: "main", draws: 5, items: list(21) },
      { kind: "main", draws: 4, items: list(22) },
      { kind: "slay", items: list(23) },
      { kind: "extra", items: list(24) },
    ],
  });
  assert.deepEqual(
    parseQuest(made.payload).rewards.map((r) => [r.kind, r.param, r.items.map((i) => i.item)]),
    [
      [0x8000, 0x500, [21]],
      [0x8000, 0x400, [22]],
      [1, 0, [23]],
      [0x8001, 0, [24]],
    ],
  );
  assert.ok(
    made.changes.includes(
      "rewards: the spec's 4 lists (main ×5, main ×4, slay, extra), 14 of the box's 16 quest slots sure; picks past 16 are lost",
    ),
  );
});

test("rewardLists refused: not with rewards, empty, not main first, a bad kind, draws, items, more sure picks than the box", () => {
  const ok = [{ item: 7, amount: 1, chance: 100 }];
  const lists = (l: unknown) => () => compose({ rewardLists: l as ComposeSpec["rewardLists"] });
  assert.throws(
    () => compose({ rewards: ok, rewardLists: [{ kind: "main", draws: 5, items: ok }] }),
    /give rewards or rewardLists, not both/,
  );
  assert.throws(lists([]), /rewardLists: none given/);
  assert.throws(lists("x"), /rewardLists: none given/);
  assert.throws(lists([{ kind: "slay", items: ok }]), /the first list must be a main one/);
  assert.throws(
    lists([
      { kind: "main", draws: 5, items: ok },
      { kind: "bonus", items: ok },
    ]),
    /rewardLists\[1\]\.kind must be main, extra or slay, not "bonus"/,
  );
  assert.throws(
    lists([
      { kind: "main", draws: 5, items: ok },
      { kind: "main", items: ok },
    ]),
    /rewardLists\[1\]\.draws must be a whole number from 1 to 10, not undefined/,
  );
  assert.throws(lists([{ kind: "main", draws: 0, items: ok }]), /draws must be .* not 0/);
  assert.throws(lists([{ kind: "main", draws: 11, items: ok }]), /draws must be .* not 11/);
  assert.throws(lists([{ kind: "main", draws: 2.5, items: ok }]), /draws must be .* not 2.5/);
  assert.throws(
    lists([
      { kind: "main", draws: 5, items: ok },
      { kind: "extra", draws: 2, items: ok },
    ]),
    /rewardLists\[1\]\.draws: only a main list has draws/,
  );
  assert.throws(
    lists([{ kind: "main", draws: 5, items: [{ item: 7, amount: 1, chance: 40 }] }]),
    /rewardLists\[0\]: rewards: the chances add up to 40, not 100/,
  );
  // 10 + 4 + 1 + 1 = 16 fits; one more sure pick doesn't.
  const full = [
    { kind: "main", draws: 10, items: ok },
    { kind: "slay", items: ok },
    { kind: "extra", items: ok },
    { kind: "extra", items: ok },
  ];
  assert.equal(parseQuest(compose({ rewardLists: full as never }).payload).rewards.length, 4);
  assert.throws(
    lists([...full, { kind: "extra", items: ok }]),
    /rewardLists: 17 sure picks, more than the reward box's 16 quest slots/,
  );
});

test("the choices a form offers: maps with a donor, by rank, and who starts where", () => {
  const choices = composeChoices(DISC);
  assert.deepEqual(
    choices.map((c) => [c.map, c.ranks]),
    [
      [3, ["high"]],
      [9, ["g"]],
      [11, ["g"]],
      [19, ["high", "g"]],
    ],
  );
  const volcano = choices.find((c) => c.map === 19)!;
  // By emID. Lunastra by her kin Teostra's point; Nargacuga only in an unused copy, so not at all.
  assert.deepEqual(volcano.monsters, [
    { em: RATHALOS, areas: [10] },
    { em: IODROME, areas: [11] },
    { em: RAJANG, areas: [9] },
    { em: LUNASTRA, areas: [7] },
    { em: TEOSTRA, areas: [7] },
    { em: TIGREX, areas: [8] },
  ]);
  assert.deepEqual(volcano.areas, [7, 8, 9, 10, 11]);
  // What it offers, composeQuest takes.
  for (const c of choices) {
    for (const rank of c.ranks) {
      for (const { em } of c.monsters) {
        const spec = { map: c.map, rank, large: [[em]], goals: [{ kind: "slay", monster: em }] };
        assert.ok(compose(spec as Partial<ComposeSpec>).payload.length > 0, `${em} on ${c.map}`);
      }
    }
  }
});

test("capturable: the monsters a playable quest's Hunt goal names", () => {
  assert.deepEqual(capturableMonsters(DISC), [RATHALOS, TIGREX]);
});

const swarmSpec = (spec: Partial<ComposeSpec> = {}) =>
  compose({ map: 9, large: [[TIGREX], [TIGREX]], ...spec });

test("a swarm: its request appended, counted in the goal, with rows and sizes the same on every game", () => {
  const made = swarmSpec({ swarm: 18, monsters: { size: 40 } });
  const doc = parseQuest(made.payload);
  const h = doc.header;
  assert.deepEqual(
    [h.targetId, h.targetNum],
    [TIGREX, 2],
    "the quest's own: the blob adds each extra",
  );
  assert.ok(h.questType & 0x4000, "rows fixed");
  assert.equal(made.payload[0x4a], 0, "no size variation");
  const at = made.payload.length - (12 + 18 * 8);
  assert.equal(made.payload.readUInt32LE(at), SWARM_MAGIC);
  assert.deepEqual(
    [made.payload.readUInt16LE(at + 4), made.payload[at + 6], made.payload[at + 7]],
    [60200, 18, 2],
  );
  // Rings round the middle of the floor's points, the ledge left out: (10000, 9500), half-width 1000.
  const x = made.payload.readFloatLE(at + 12);
  const z = made.payload.readFloatLE(at + 16);
  assert.deepEqual([x, z], [10400, 9500]);
  assert.ok(made.changes.includes("swarm: 18 more Tigrex out at once, area 90"));
  assert.equal(doc.text.blocks[doc.text.slots[0]!]![1], "Hunt every Tigrex");
  // One queue: one of its own first.
  const one = swarmSpec({ large: [[TIGREX]], swarm: 3 }).payload;
  assert.equal(one[one.length - (12 + 3 * 8) + 7], 1);
});

test("a swarm refuses what every game couldn't agree on", () => {
  for (const swarm of [0, 19, 1.5]) {
    assert.throws(() => swarmSpec({ swarm }), /swarm must be a whole number from 1 to 18/);
  }
  assert.throws(() => compose({ swarm: 4 }), /has small monsters/);
  assert.throws(
    () => swarmSpec({ swarm: 4, monsters: { sizeVariation: 2 } }),
    /sizeVariation must be 0/,
  );
  assert.ok(swarmSpec({ swarm: 4, monsters: { sizeVariation: 0 } }));
  // Without one, the quest is as before: no request, rows as the donor has them.
  const plain = swarmSpec({});
  assert.notEqual(plain.payload.readUInt32LE(plain.payload.length - 12 - 8), SWARM_MAGIC);
});
