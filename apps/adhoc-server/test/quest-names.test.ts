import assert from "node:assert/strict";
import { test } from "node:test";
import { questName } from "../src/labels.js";
import { fileQuestName } from "../src/quest-names.js";
import { takeQuests } from "../src/events.js";
import { questFile } from "./quest-file.js";

/** A quest file whose first language's first text is `name`. */
function named(name: string, id = 60100): Uint8Array {
  const q = questFile(id);
  const view = new DataView(q.buffer);
  view.setUint32(0x60, 200, true); // the languages
  view.setUint32(200, 240, true); // the first one's texts
  view.setUint32(240, 300, true); // its name
  q.set(new TextEncoder().encode(`${name}\0`), 300);
  return q;
}

test("the game's quests have their English names", () => {
  assert.equal(questName(2), "Reckless Bulldrome Hunter");
  assert.equal(questName(60009), "Magazine: Battle of the Great Birds");
  assert.equal(questName(60999), undefined);
});

test("a quest file's name, or none if it can't be read", () => {
  assert.equal(fileQuestName(named("Ten ~C05Tigrex~C00\n")), "Ten Tigrex");
  assert.equal(fileQuestName(named("Weekly:\nTwin Tigrex")), "Weekly: Twin Tigrex");
  assert.equal(fileQuestName(named("")), undefined);
  assert.equal(fileQuestName(named("x".repeat(65))), undefined, "too long for a name");
  assert.equal(fileQuestName(questFile(60100)), undefined, "pointers out of the file");
  assert.equal(fileQuestName(new Uint8Array(50)), undefined, "too short");
  const zero = named("A");
  new DataView(zero.buffer).setUint32(200, 0, true);
  assert.equal(fileQuestName(zero), undefined, "no language");
  zero.fill(0, 204, 212);
  new DataView(zero.buffer).setUint32(212, 240, true);
  assert.equal(fileQuestName(zero), "A", "only the fourth");
  const open = named("A").fill(0x41, 300);
  assert.equal(fileQuestName(open), undefined, "no end");
  const last = named("A");
  new DataView(last.buffer).setUint32(240, last.length, true);
  assert.equal(fileQuestName(last), undefined, "past the end");
});

test("the quests handed out are named from their files", () => {
  const { quests } = takeQuests([
    { name: "a.mib", data: named("Ours") },
    { name: "b.mib", data: questFile(60101) },
  ]);
  assert.deepEqual(
    quests.map((q) => q.name),
    ["Ours", undefined],
  );
});
