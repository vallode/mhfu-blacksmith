import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readData } from "game-data";
import { writeNamedData } from "../src/build/legacy-data.js";
import { mergeSkills } from "../src/build/skills.js";
import { runBuildData } from "../src/cli/build-data.js";
import { GAME } from "../src/game.js";
import { emitSkills, skillThresholds } from "../src/emit/skills.js";
import type { MessageTable } from "../src/strings/messages.js";
import { readSkillTable, SkillTableError } from "../src/tables/skills.js";

/** Paralysis's and Sleep's rows (the table's start), then Guard-like tiers. */
const TABLE = [
  [2, 3, 3, 3, 1, 2, 2],
  [3, 6, 6, 6, 4, 5, 5],
  [4, 8, 8, 7, 9, 9, 10],
];
const eboot = Buffer.from([0, 0, ...TABLE.flat(), 0xff, 0]);

/** A message table naming tree `n` "Tree n" and activation `n` "Skill n". */
const names: MessageTable = {
  offset: 0,
  strings: Array.from({ length: 1000 }, (_, i) => ({
    offset: 0,
    bytes: Buffer.from(i >= 906 ? `Skill ${i - 906} ` : `Tree ${i - 806}`),
  })),
};

test("readSkillTable reads the rows up to the end marker", () => {
  const rows = readSkillTable(eboot);
  assert.deepEqual(
    rows.map((r) => [r.tree, ...r.activations]),
    TABLE,
  );
  assert.throws(() => readSkillTable(Buffer.alloc(32)), SkillTableError);
});

test("skillThresholds keeps the fewest points that give each skill, highest first", () => {
  assert.deepEqual(skillThresholds({ tree: 4, activations: [8, 8, 7, 9, 9, 10] }), [
    { points: 20, activation: 10 },
    { points: 10, activation: 9 },
    { points: -10, activation: 7 },
    { points: -15, activation: 8 },
  ]);
  assert.deepEqual(skillThresholds({ tree: 5, activations: [0, 0, 0, 4, 4, 4] }), [
    { points: 10, activation: 4 },
  ]);
});

test("emitSkills names trees and skills from the message table, Torso Up first", () => {
  const trees = emitSkills(readSkillTable(eboot), names);
  assert.deepEqual(trees[0], { id: 1, tree: "Tree 1", skills: [{ name: "Tree 1", points: 10 }] });
  assert.deepEqual(trees[1], {
    id: 2,
    tree: "Tree 2",
    skills: [
      { name: "Skill 2", points: 15 },
      { name: "Skill 1", points: 10 },
      { name: "Skill 3", points: -10 },
    ],
  });
});

test("mergeSkills takes the disc's trees in the committed order, aliasing a renamed tree", () => {
  const committed = {
    skills: [
      { id: 3, tree: "Old Sleep", aliases: ["Zzz"], skills: [{ name: "Skill 4", points: 10 }] },
      { id: 99, tree: "Gone", skills: [{ name: "Gone", points: 10 }] },
    ],
  };
  const disc = emitSkills(readSkillTable(eboot), names);
  const { content, changes, missing } = mergeSkills(committed, disc);
  assert.deepEqual(
    content.skills.map((t) => t.id),
    [3, 99, 1, 2, 4],
  );
  assert.deepEqual(content.skills[0]!.aliases, ["Zzz", "Old Sleep"]);
  assert.deepEqual(missing, [{ id: 99, name: "Gone" }]);
  assert.deepEqual(changes[0], {
    tree: "Tree 3",
    points: null,
    before: "Old Sleep",
    after: "Tree 3",
  });
  assert.deepEqual(mergeSkills(content, disc).changes, []);
});

test("runBuildData writes the disc's skills, and a second run is a no-op", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "mhfu-extract-skills-"));
  try {
    const data = path.join(root, "data");
    const extracted = path.join(root, "extracted");
    await mkdir(data);
    await mkdir(extracted);
    writeNamedData(data, {
      "skills.json": { skills: [{ tree: "Paralysis", skills: [{ name: "Old", points: 20 }] }] },
    });
    const disc = emitSkills(readSkillTable(eboot), names);
    await writeFile(path.join(extracted, "skills.json"), JSON.stringify({ skills: disc }));

    const report = await runBuildData({ extracted, data, only: ["skills"] });
    assert.deepEqual(report.skills!.filesWritten, ["skills.json", "strings/en.json"]);
    const written = readData<{ skills: { tree: string; skills: unknown[] }[] }>(
      data,
      GAME,
      "skills.json",
    );
    assert.deepEqual(
      written.skills.map((t) => t.tree),
      ["Tree 2", "Tree 1", "Tree 3", "Tree 4"],
    );

    const again = await runBuildData({ extracted, data, only: ["skills"] });
    assert.deepEqual(again.skills!.filesWritten, []);
    assert.deepEqual(again.skills!.changes, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
