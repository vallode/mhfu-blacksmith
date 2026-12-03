import { test } from "node:test";
import assert from "node:assert/strict";
import { readData } from "game-data";
import { DATA_DIR, GAME } from "../src/lib/paths";
import { armorVersionKey, groupArmorVersions } from "../src/lib/armor-versions";
import type { ArmorRank } from "../src/lib/constants";

const names = (slot: string, name: string) => {
  const { armor } = readData<{
    armor: { name: string; rank: ArmorRank; rarity: number; sex?: string }[];
  }>(DATA_DIR, GAME, "armor", `${slot}.json`);
  const families = groupArmorVersions(armor.map((a) => ({ ...a, slug: "" })));
  return families.find((f) => f.versions.some((v) => v.name === name))?.versions.map((v) => v.name);
};

test("rank suffixes and prefixes share a key", () => {
  assert.equal(armorVersionKey("Rathalos Helm X"), armorVersionKey("Rathalos Helm"));
  assert.equal(armorVersionKey("Silver Sol VestZ"), armorVersionKey("Silver Sol Vest"));
  assert.equal(armorVersionKey("SupremeSteadfastHelm"), armorVersionKey("Steadfast Helm"));
  assert.notEqual(armorVersionKey("Hunter's Vest"), armorVersionKey("Hunter's Ve"));
});

test("versions are grouped across ranks, low rank first", () => {
  assert.deepEqual(names("helmet", "Rathalos Helm S"), [
    "Rathalos Helm",
    "Rathalos Helm S",
    "Rathalos Helm X",
  ]);
  assert.deepEqual(names("helmet", "Garuga Helm S"), [
    "Yian Garuga Helm",
    "Garuga Helm S",
    "Garuga Helm X",
  ]);
});

test("abbreviated names find their versions", () => {
  assert.deepEqual(names("leggings", "RathHeartLeggingsZ"), [
    "RathianHeartLeggings",
    "RthianHeartLeggingsU",
    "RathHeartLeggingsZ",
  ]);
  assert.deepEqual(names("gauntlets", "White Fatalis Claw Z"), [
    "White Fatalis Claw",
    "White Fatalis Claw Z",
  ]);
  assert.deepEqual(names("waist", "Golden Moon Coil Z"), [
    "Golden Moon Tasset",
    "Golden Moon Coil Z",
  ]);
});

test("pieces of one rank are never versions of each other", () => {
  assert.deepEqual(names("helmet", "Red Lobster Helm"), ["Red Lobster Helm"]);
  assert.deepEqual(names("helmet", "Lobster Helm"), ["Lobster Helm"]);
});
