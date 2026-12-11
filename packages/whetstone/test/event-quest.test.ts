import assert from "node:assert/strict";
import { test } from "node:test";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import {
  LANG_SLOTS,
  readQuestHeader,
  readQuestStrings,
  readRewards,
} from "mhfu-extract/src/quests/parser.js";
import {
  QUEST_MAGIC,
  QUEST_MAX,
  TEXT_LINES,
  buildEventQuest,
  type EventQuestSpec,
} from "../src/event-quest.js";
import { readSpawns } from "../src/game/spawns.js";
import { buildQuestPayload, type FixtureQuest } from "./fixtures.js";

const BASE: FixtureQuest = {
  questId: 3235,
  rank: 2,
  stars: 3,
  monsters: [11, 24],
  powers: [5, 9],
  sizePercent: 100,
  terms: { fee: 1000, reward: 9000, penalty: 3000, minutes: 50 },
  text: { title: "Apex Gathering", goal: "Hunt them all", otherGoal: "Jagt sie alle" },
  rewards: [
    [
      { chance: 60, itemId: 110, amount: 1 },
      { chance: 40, itemId: 111, amount: 2 },
    ],
    [{ chance: 100, itemId: 112, amount: 1 }],
  ],
};

/** The fixture as the game has a plain quest: its header's offset first. */
function base(q: FixtureQuest = BASE): Buffer {
  const payload = buildQuestPayload(q);
  payload.writeUInt32LE(0x4c, 0);
  return payload;
}

const parse = (payload: Buffer) => {
  const reader = new BinaryReader(payload);
  const header = readQuestHeader(reader);
  return {
    header,
    strings: readQuestStrings(reader, header),
    rewards: readRewards(reader, header),
    spawns: readSpawns(payload, header),
  };
};

test("a quest made from a base: its ID, terms, monsters, rewards and text, the rest kept", () => {
  const spec: EventQuestSpec = {
    id: 60100,
    text: { title: "Weekly: Apex!", details: "Every apex at once.\nGood luck." },
    fee: 5000,
    reward: 60000,
    penalty: 6000,
    minutes: 30,
    monsters: { size: 120, sizeVariation: 4, statTable: 1, power: [null, 31] },
    rewards: [
      { item: 200, amount: 1, chance: 10 },
      { item: 201, amount: 3, chance: 90 },
    ],
  };
  const { payload, changes } = buildEventQuest(base(), spec);
  assert.equal(payload.readUInt32LE(0), 0x4c);
  assert.equal(payload.readUInt32LE(4), QUEST_MAGIC, "2NDG");
  assert.equal(payload.length % 4, 0);
  const q = parse(payload);
  assert.equal(q.header.questId, 60100);
  assert.deepEqual(
    [q.header.fee, q.header.reward, q.header.penalty, q.header.timeLimit],
    [5000, 60000, 6000, 30 * 1800],
  );
  assert.deepEqual(
    [q.header.monSizeModifier, q.header.sizeVariation, q.header.statTable],
    [120, 4, 1],
  );
  assert.deepEqual(
    q.spawns.large.map((s) => s.power),
    [5, 31],
    "null keeps the first",
  );
  // The main list is the new one; the extra list stays.
  assert.deepEqual(
    q.rewards.map((t) => t.items.map((i) => [i.chance, i.itemId, i.amount])),
    [
      [
        [10, 200, 1],
        [90, 201, 3],
      ],
      [[100, 112, 1]],
    ],
  );
  // Every language shows the new text; the fields not given are the base's English.
  for (const slot of LANG_SLOTS) {
    assert.deepEqual(q.strings[slot], {
      title: "Weekly: Apex!",
      goal: "Hunt them all",
      fail: "Fail",
      details: "Every apex at once.\nGood luck.",
      monsters: "Monsters",
      client: "Client",
    });
  }
  assert.equal(changes[0], "id 3235 -> 60100");
  assert.ok(changes.some((c) => c.startsWith("monster 1 (emID 24) power 9 -> 31")));
  assert.ok(!changes.some((c) => c.startsWith("monster 0")), "a kept power isn't listed");
});

test("with only an ID, nothing else changes", () => {
  const before = base();
  const { payload, changes } = buildEventQuest(before, { id: 60500 });
  const expected = Buffer.concat([before, Buffer.alloc((4 - (before.length % 4)) % 4)]);
  expected.writeUInt16LE(60500, 100);
  assert.deepEqual(payload, expected);
  assert.deepEqual(changes, ["id 3235 -> 60500"]);
});

const fails = (spec: Partial<EventQuestSpec>, pattern: RegExp, from = base()) =>
  assert.throws(() => buildEventQuest(from, { id: 60100, ...spec }), pattern);

test("the base must be a plain quest file", () => {
  assert.throws(() => buildEventQuest(Buffer.alloc(0x40), { id: 60100 }), /plain quest/);
  const header = base();
  header.writeUInt32LE(0x50, 0);
  assert.throws(
    () => buildEventQuest(header, { id: 60100 }),
    /plain quest/,
    "its header elsewhere",
  );
  const magic = base();
  magic.writeUInt32LE(0, 4);
  assert.throws(() => buildEventQuest(magic, { id: 60100 }), /plain quest/, "no 2NDG");
  const ciphered = base();
  ciphered.writeUInt32LE(0x12345678, 0);
  assert.throws(() => buildEventQuest(ciphered, { id: 60100 }), /plain quest/);
});

test("the ID is an event quest's, and not one of the game's own", () => {
  fails({ id: 59999 }, /id must be a whole number from 60000 to 60999/);
  fails({ id: 61000 }, /id must be/);
  fails({ id: 60100.5 }, /id must be/);
  fails({ id: "60100" as unknown as number }, /id must be/);
  fails({ id: 60001 }, /game's own/);
  fails({ id: 60038 }, /game's own/);
  assert.doesNotThrow(() => buildEventQuest(base(), { id: 60000 }));
  assert.doesNotThrow(() => buildEventQuest(base(), { id: 60039 }));
  assert.doesNotThrow(() => buildEventQuest(base(), { id: 60999 }));
});

test("terms are checked: fee, reward and penalty 0-999999, minutes 1-50", () => {
  fails({ fee: -1 }, /fee must be/);
  fails({ reward: 1000000 }, /reward must be/);
  fails({ penalty: 1.5 }, /penalty must be/);
  fails({ minutes: 0 }, /minutes must be/);
  fails({ minutes: 51 }, /minutes must be/);
  const { payload } = buildEventQuest(base(), { id: 60100, fee: 0, reward: 999999, minutes: 1 });
  assert.deepEqual(
    [parse(payload).header.fee, parse(payload).header.reward, parse(payload).header.timeLimit],
    [0, 999999, 1800],
  );
});

test("monster settings are checked: size, its variation, the stat table and each power", () => {
  fails({ monsters: { size: 24 } }, /monsters.size must be/);
  fails({ monsters: { size: 251 } }, /monsters.size must be/);
  fails({ monsters: { sizeVariation: 5 } }, /monsters.sizeVariation must be/);
  fails({ monsters: { statTable: 3 } }, /monsters.statTable must be/);
  fails({ monsters: { power: [32] } }, /monsters.power\[0\] must be/);
  fails({ monsters: { power: [null, -1] } }, /monsters.power\[1\] must be/);
  fails({ monsters: { power: [1, 2, 3] } }, /3 entries; the quest has 2 large monsters/);
});

test("rewards are checked: not empty, each item, amount and chance, and the chances make 100", () => {
  fails({ rewards: [] }, /the list is empty/);
  fails({ rewards: [{ item: 0, amount: 1, chance: 100 }] }, /rewards\[0\].item must be/);
  fails({ rewards: [{ item: 5, amount: 100, chance: 100 }] }, /rewards\[0\].amount must be/);
  fails(
    {
      rewards: [
        { item: 5, amount: 1, chance: 50 },
        { item: 6, amount: 1, chance: 0 },
      ],
    },
    /rewards\[1\].chance must be/,
  );
  fails(
    {
      rewards: [
        { item: 5, amount: 1, chance: 50 },
        { item: 6, amount: 1, chance: 40 },
      ],
    },
    /add up to 90, not 100/,
  );
  // A base whose only list is an extra one has no main list to replace.
  const extraOnly = base({ ...BASE, rewards: [] });
  fails({ rewards: [{ item: 5, amount: 1, chance: 100 }] }, /no main reward list/, extraOnly);
});

test("text is checked: known fields, printable ASCII, lines and their width, a base with text", () => {
  fails({ text: { name: "x" } as never }, /text.name: not one of/);
  fails({ text: { title: "Caf\u00e9" } }, /text.title: printable ASCII/);
  fails({ text: { goal: "tab\there" } }, /text.goal: printable ASCII/);
  fails({ text: { client: 5 as unknown as string } }, /text.client: printable ASCII/);
  for (const [field, { lines, width }] of Object.entries(TEXT_LINES)) {
    const full = Array.from({ length: lines }, () => "x".repeat(width)).join("\n");
    assert.doesNotThrow(
      () => buildEventQuest(base(), { id: 60100, text: { [field]: full } }),
      field,
    );
    fails({ text: { [field]: `${full}\nx` } }, new RegExp(`text.${field}: ${lines + 1} lines`));
    fails(
      { text: { [field]: "x".repeat(width + 1) } },
      new RegExp(`text.${field}: .* is ${width + 1} characters; a line holds ${width}`),
    );
  }
  const silent = base({ ...BASE, text: undefined });
  fails({ text: { title: "Hi" } }, /no text table/, silent);
});

test("a quest that grows past a FUComplete slot is refused", () => {
  // A base near the limit: big reward lists, then a new one on top.
  const items = Array.from({ length: 20 }, (_, k) => ({ chance: 5, itemId: 300 + k, amount: 1 }));
  const big = base({ ...BASE, rewards: [items, ...Array.from({ length: 61 }, () => items)] });
  assert.ok(big.length < QUEST_MAX && big.length > QUEST_MAX - 200, `${big.length}`);
  fails(
    { rewards: items.map((r) => ({ item: r.itemId, amount: 1, chance: 5 })) },
    new RegExp(`bytes; a slot holds ${QUEST_MAX}`),
    big,
  );
});
