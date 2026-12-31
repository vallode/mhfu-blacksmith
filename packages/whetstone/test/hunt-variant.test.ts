import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { SAVE_FOLDER, testing, variant } from "../scripts/hunt/layout.js";
import { tempDir } from "./temp.js";

const OWN = path.join("saves", SAVE_FOLDER);

test("the game's own disc and save need no name of their own", () => {
  assert.equal(variant({}, OWN), "");
});

test("HUNT_SAVE is told by what's in it, not where it is", () => {
  const dir = tempDir();
  const [one, two] = [path.join(dir, "one"), path.join(dir, "two")];
  mkdirSync(path.join(one, "a folder"), { recursive: true });
  writeFileSync(path.join(one, "MHP2NDG.BIN"), "a save");
  cpSync(one, two, { recursive: true });
  const first = variant({ HUNT_SAVE: one }, one);
  assert.notEqual(first, "");
  assert.equal(variant({ HUNT_SAVE: two }, two), first);
  writeFileSync(path.join(one, "MHP2NDG.BIN"), "played on");
  assert.notEqual(variant({ HUNT_SAVE: one }, one), first);
});

test("HUNT_DISC is told by its file, and again once that's another", () => {
  const disc = path.join(tempDir(), "a.iso");
  writeFileSync(disc, "disc");
  const first = variant({ HUNT_DISC: disc }, OWN);
  assert.notEqual(first, "");
  writeFileSync(disc, "another disc");
  assert.notEqual(variant({ HUNT_DISC: disc }, OWN), first);
});

test("HUNT_TESTING takes the testing options there are, and no other name", () => {
  assert.deepEqual(testing({ HUNT_TESTING: "online,huntRejoin" }), {
    huntRejoin: true,
    online: true,
  });
  assert.throws(() => testing({ HUNT_TESTING: "huntrejoin" }), /no huntrejoin/);
});
