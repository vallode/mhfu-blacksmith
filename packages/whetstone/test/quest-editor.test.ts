import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { readQuestHeader } from "mhfu-extract/src/quests/parser.js";
import {
  areaNumbers,
  baseValues,
  build,
  checkName,
  discChoices,
  formSpec,
  listFolder,
  nextFreeId,
  readSpec,
  removeQuest,
  saveQuest,
  savedSpec,
  type Disc,
  type SavedSpec,
} from "../scripts/quest-editor/quests.js";
import { QUEST_MAX } from "../src/event-quest.js";
import type { LoadedQuest } from "../src/game/load.js";
import { buildQuestPayload, type FixtureQuest } from "./fixtures.js";
import { tempDir } from "./temp.js";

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
  ],
};

function plain(q: FixtureQuest = BASE): Buffer {
  const payload = buildQuestPayload(q);
  payload.writeUInt32LE(0x4c, 0);
  return payload;
}

const loaded = (payload: Buffer, title: string): LoadedQuest =>
  ({
    file: { payload },
    parsed: { header: readQuestHeader(new BinaryReader(payload)), strings: { title } },
  }) as unknown as LoadedQuest;

const DISC: Disc = {
  path: "/discs/eu.iso",
  quests: [loaded(plain(), "Apex Gathering")],
  docs: [],
  names: (em) => `Monster ${em}`,
};

const REMIX: SavedSpec = {
  id: 60100,
  base: { disc: DISC.path, quest: 3235 },
  text: { title: "Weekly: Apex!" },
};

test("a quest's name: letters, digits, spaces, dots, dashes and underscores, from a letter or digit", () => {
  for (const ok of ["weekly zero", "a.b-c_d", "7", "x".repeat(64)]) assert.equal(checkName(ok), ok);
  for (const bad of ["", "../x", "a/b", ".hidden", "-x", "x.", "x".repeat(65), 5, undefined]) {
    assert.throws(() => checkName(bad), /a name is/, JSON.stringify(bad));
  }
});

test("the next free ID: the lowest event ID, past the game's own 60001-60038", () => {
  assert.equal(nextFreeId([]), 60000);
  assert.equal(nextFreeId([60000, null]), 60039);
  assert.equal(nextFreeId([60000, 60039, 60041]), 60040);
  const all = Array.from({ length: 1000 }, (_, k) => 60000 + k);
  assert.throws(() => nextFreeId(all), /every ID from 60000 to 60999 is taken/);
});

test("saving writes the spec and the quest whole, and lists them", () => {
  const dir = path.join(tempDir(), "quests");
  assert.deepEqual(listFolder(dir), []);
  const payload = build(DISC, formSpec(REMIX)).payload;
  saveQuest(dir, "weekly apex", REMIX, payload);
  assert.deepEqual(readdirSync(dir).sort(), ["weekly apex.json", "weekly apex.mib"]);
  assert.deepEqual(readSpec(dir, "weekly apex"), REMIX);
  assert.deepEqual(readFileSync(path.join(dir, "weekly apex.mib")), payload);
  assert.deepEqual(listFolder(dir), [
    {
      name: "weekly apex",
      id: 60100,
      title: "Weekly: Apex!",
      kind: "remix",
      bytes: payload.length,
      stale: false,
      served: true,
      problems: [],
    },
  ]);
});

test("renaming moves both files, and neither it nor a new quest goes onto another quest", () => {
  const dir = tempDir();
  const payload = build(DISC, formSpec(REMIX)).payload;
  saveQuest(dir, "one", REMIX, payload);
  saveQuest(dir, "two", REMIX, payload, "one");
  assert.deepEqual(readdirSync(dir).sort(), ["two.json", "two.mib"]);
  saveQuest(dir, "three", { ...REMIX, id: 60101 }, payload);
  assert.throws(
    () => saveQuest(dir, "three", REMIX, payload, "two"),
    /already a quest called three/,
  );
  assert.equal(readSpec(dir, "three").id, 60101);
  assert.ok(existsSync(path.join(dir, "two.mib")));
  assert.throws(() => saveQuest(dir, "four", REMIX, payload, "../two"), /a name is/);
  assert.throws(() => saveQuest(dir, "../four", REMIX, payload), /a name is/);
  // A new quest under a name in use is refused too.
  assert.throws(() => saveQuest(dir, "three", REMIX, payload), /already a quest called three/);
  assert.equal(readSpec(dir, "three").id, 60101);
  // Saved again under its own name: no rename.
  saveQuest(dir, "two", REMIX, payload, "two");
  assert.deepEqual(readdirSync(dir).sort(), ["three.json", "three.mib", "two.json", "two.mib"]);
});

test("removing takes both files; a bad name removes nothing", () => {
  const dir = tempDir();
  saveQuest(dir, "gone", REMIX, plain());
  assert.throws(() => removeQuest(dir, "../gone"), /a name is/);
  removeQuest(dir, "gone");
  assert.deepEqual(readdirSync(dir), []);
  removeQuest(dir, "never there");
});

test("the folder's list says what the server would make of each quest", () => {
  const dir = tempDir();
  const quest = (id: number, title = `Q${id}`) =>
    build(DISC, { id, base: { quest: 3235 }, text: { title } }).payload;
  writeFileSync(path.join(dir, "a alone.mib"), quest(60200, "Alone"));
  writeFileSync(path.join(dir, "b bad.mib"), Buffer.alloc(0x100));
  writeFileSync(path.join(dir, "c spec only.json"), JSON.stringify(REMIX));
  writeFileSync(path.join(dir, "d broken.json"), "{");
  writeFileSync(path.join(dir, "d broken.mib"), quest(60201));
  saveQuest(dir, "e other id", { ...REMIX, id: 60202 }, quest(60203));
  saveQuest(dir, "f stale", { ...REMIX, id: 60204 }, quest(60204));
  const old = new Date(Date.now() - 60_000);
  utimesSync(path.join(dir, "f stale.mib"), old, old);
  const big = Buffer.concat([quest(60205), Buffer.alloc(QUEST_MAX)]);
  writeFileSync(path.join(dir, "g big.mib"), big);
  saveQuest(dir, "h same id", { ...REMIX, id: 60200 }, quest(60200));
  writeFileSync(path.join(dir, "i fifth.mib"), quest(60206));
  writeFileSync(path.join(dir, "j sixth.mib"), quest(60207));
  writeFileSync(path.join(dir, "k seventh.mib"), quest(60208));
  const official = quest(60100);
  official.writeUInt16LE(60010, 100);
  writeFileSync(path.join(dir, "l official.mib"), official);
  writeFileSync(path.join(dir, "notes.txt"), "");
  mkdirSync(path.join(dir, "sub"));

  const list = listFolder(dir);
  const by = Object.fromEntries(list.map((q) => [q.name, q]));
  assert.deepEqual(Object.keys(by), [
    "a alone",
    "b bad",
    "c spec only",
    "d broken",
    "e other id",
    "f stale",
    "g big",
    "h same id",
    "i fifth",
    "j sixth",
    "k seventh",
    "l official",
  ]);
  assert.deepEqual(
    { ...by["a alone"], bytes: 0 },
    {
      name: "a alone",
      id: 60200,
      title: "Alone",
      kind: "file",
      bytes: 0,
      stale: false,
      served: true,
      problems: [],
    },
  );
  assert.deepEqual(by["b bad"]!.problems, ["its .mib isn't a plain quest file"]);
  assert.equal(by["b bad"]!.id, null);
  assert.deepEqual(by["c spec only"]!.problems, ["no .mib: save it to build one"]);
  assert.equal(by["c spec only"]!.stale, true);
  assert.equal(by["c spec only"]!.kind, "remix");
  assert.match(by["d broken"]!.problems[0]!, /^its spec can't be read: /);
  assert.equal(by["d broken"]!.id, 60201);
  assert.deepEqual(by["e other id"]!.problems, ["its .mib has ID 60203"]);
  assert.deepEqual(by["f stale"]!.problems, ["its spec is newer than its .mib"]);
  assert.deepEqual(by["g big"]!.problems, [`${big.length} bytes; a slot holds ${QUEST_MAX}`]);
  assert.deepEqual(by["h same id"]!.problems, [
    "a alone has ID 60200 too: the server leaves this one out",
  ]);
  assert.deepEqual(by["k seventh"]!.problems, ["past the first six: the server leaves it out"]);
  assert.deepEqual(by["l official"]!.problems, ["its .mib's ID 60010 isn't an event quest's"]);
  // What the server takes: six, skipping what it would skip, by name.
  assert.deepEqual(
    list.filter((q) => q.served).map((q) => q.name),
    ["a alone", "d broken", "e other id", "f stale", "i fifth", "j sixth"],
  );
});

test("the folder's list counts .mib files as the server does: any case, dotfiles too", () => {
  const dir = tempDir();
  const quest = (id: number) => build(DISC, { id, base: { quest: 3235 } }).payload;
  writeFileSync(path.join(dir, ".old.mib"), quest(60300));
  writeFileSync(path.join(dir, "A.MIB"), quest(60301));
  writeFileSync(path.join(dir, ".b.mib.tmp"), quest(60302)); // the editor's, half written
  for (const n of ["c", "d", "e", "f", "g"])
    saveQuest(
      dir,
      n,
      { ...REMIX, id: 60310 + n.charCodeAt(0) - 99 },
      quest(60310 + n.charCodeAt(0) - 99),
    );
  const list = listFolder(dir);
  assert.deepEqual(
    list.map((q) => [q.name, q.id, q.served]),
    [
      [".old", 60300, true],
      ["A", 60301, true],
      ["c", 60310, true],
      ["d", 60311, true],
      ["e", 60312, true],
      ["f", 60313, true],
      ["g", 60314, false],
    ],
  );
  assert.deepEqual(list.at(-1)!.problems, ["past the first six: the server leaves it out"]);
});

test("a spec as saved names the disc, which the form's leaves out", () => {
  const remix = formSpec(REMIX);
  assert.deepEqual(remix, { ...REMIX, base: { quest: 3235 } });
  assert.deepEqual(savedSpec(DISC, remix), REMIX);
  const made: SavedSpec = {
    id: 60300,
    map: 19,
    rank: "g",
    large: [[65]],
    text: { title: "T", details: "D" },
    disc: DISC.path,
  };
  const form = formSpec(made);
  assert.equal("disc" in form, false);
  assert.deepEqual(savedSpec(DISC, form), made);
});

test("building: a disc quest made over, or one made from nothing, or why not", () => {
  const made = build(DISC, { id: 60100, base: { quest: 3235 }, fee: 5 });
  assert.equal(made.payload.readUInt16LE(100), 60100);
  assert.throws(
    () => build(DISC, { id: 60100, base: {} } as never),
    /pick the quest it's made from/,
  );
  assert.throws(() => build(DISC, { id: 60100, base: { quest: 1 } }), /no quest 1 on the disc/);
  // From nothing goes to the composer, which finds no quest on this disc to take the map from.
  assert.throws(
    () =>
      build(DISC, {
        id: 60100,
        map: 19,
        rank: "g",
        large: [[65]],
        text: { title: "T", details: "D" },
      }),
    /no g rank Hunt or Slay quest on Volcano \(Night\)/,
  );
  assert.throws(() => build(DISC, { id: 60100 } as never), /needs a base quest, or a map/);
});

test("a base quest's values, and the disc's quests to pick from", () => {
  const b = baseValues(DISC, 3235);
  assert.equal(b.text.title, "Apex Gathering");
  assert.deepEqual(
    [b.fee, b.reward, b.penalty, b.minutes, b.stars, b.rank],
    [1000, 9000, 3000, 50, 3, "high"],
  );
  assert.deepEqual(b.large, [
    { em: 11, power: 5 },
    { em: 24, power: 9 },
  ]);
  assert.deepEqual(b.rewards, [
    { item: 110, amount: 1, chance: 60 },
    { item: 111, amount: 2, chance: 40 },
  ]);
  assert.throws(() => baseValues(DISC, 1), /no quest 1 on the disc/);

  // A quest file that isn't plain (QuestCipher on) can't be a base.
  const ciphered = plain({ ...BASE, questId: 3236 });
  ciphered.writeUInt32LE(0, 4);
  const choices = discChoices({ ...DISC, quests: [...DISC.quests, loaded(ciphered, "Hidden")] });
  assert.deepEqual(choices.quests, [
    {
      id: 3235,
      title: "Apex Gathering",
      map: choices.quests[0]?.map,
      rank: "high",
      stars: 3,
      monsters: [11, 24],
    },
  ]);
  assert.deepEqual(choices.ids, { first: 60000, last: 60999, official: [60001, 60038] });
});

test("areas by the map screen's numbers, where the map's stages are known", () => {
  assert.deepEqual(areaNumbers([96, 97, 120], [0, 95, 96, 97]), { 96: 2, 97: 3 });
  assert.deepEqual(areaNumbers([96], undefined), {});
});
