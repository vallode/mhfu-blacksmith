/**
 * The built-in name table (`strings/names.ts`) and how `mhfu-extract names`
 * builds it from an EU disc (`strings/build-names.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readStringsDoc } from "game-data";
import { defaultDataDir } from "../src/cli/paths.js";
import { GAME } from "../src/game.js";
import { buildNames, NameTableError, UNNAMED_MONSTERS } from "../src/strings/build-names.js";
import type { MessageTable } from "../src/strings/messages.js";
import { getNameResolver, nameTables, useMonsterNames } from "../src/strings/names.js";

const table = (...strings: string[]): MessageTable => ({
  offset: 0,
  strings: strings.map((s) => ({ offset: 0, bytes: Buffer.from(s) })),
});

/** Message file 19's tables 0-15, each naming "None", "T<table> one" and an unnamed slot. */
const messages = Array.from({ length: 16 }, (_, t) =>
  t === 0
    ? table(
        ...Array.from({ length: 906 }, (_, i) =>
          i === 483 ? "RapdLv1" : i === 806 ? "None" : i === 807 ? "Torso Inc" : "",
        ),
      )
    : table("Nothing", `T${t} one `, "dummy"),
);

test("buildNames takes the disc's names, and data/'s where the disc names nothing", () => {
  const names = buildNames(messages, [null, "Rathian"], {
    item: { "1": "Old name", "2": "Other release's item" },
    melee: { "2": "Other release's blade", "4": "dummy (Past the table)" },
    monster: { "1": "Ignored", "2": "Kept monster" },
  });
  assert.deepEqual(names.ItemID, [null, "T1 one", "Other release's item"]);
  assert.deepEqual(names.WepBMID, [
    null,
    "T3 one",
    "Other release's blade",
    null,
    "Past the table",
  ]);
  assert.deepEqual(names.LegArmorID, [null, "T15 one"]);
  assert.deepEqual(names.SkillID, ["None", "Torso Inc"]);
  assert.deepEqual(names.BowChargeID, ["RapdLv1"]);
  assert.deepEqual(names.emID!.slice(0, 3), [UNNAMED_MONSTERS[0], "Rathian", "Kept monster"]);
  assert.equal(names.emID![74], UNNAMED_MONSTERS[74]);
  assert.throws(() => buildNames(messages.slice(0, 3), [], {}), NameTableError);
});

test("the committed table names what data/ names, as data/ does", () => {
  const data = readStringsDoc(defaultDataDir(), GAME);
  const tables = nameTables();
  for (const [name, kind] of [
    ["ItemID", "item"],
    ["WepBMID", "melee"],
    ["WepGunID", "ranged"],
    ["HeadArmorID", "helmet"],
    ["ChestArmorID", "plate"],
    ["ArmArmorID", "gauntlets"],
    ["WaistArmorID", "waist"],
    ["LegArmorID", "leggings"],
    ["SkillID", "skill"],
    ["emID", "monster"],
  ] as const) {
    for (const [id, kept] of Object.entries(data[kind]!))
      assert.equal(
        tables[name]![Number(id)],
        kept.replace(/^dummy \((.*)\)$/, "$1"),
        `${name} ${id}`,
      );
  }
});

test("getNameResolver reads the table, with the disc's monsters while it has them", () => {
  assert.equal(getNameResolver().resolve("WepBMID", 1), "Carbalite Sword");
  assert.equal(getNameResolver().resolve("HeadArmorID", 0), null);
  assert.equal(getNameResolver().resolve("ItemID", 999999), null);
  useMonsterNames([null, "From the disc"]);
  try {
    assert.equal(getNameResolver().resolve("emID", 1), "From the disc");
    assert.equal(getNameResolver().resolve("WepBMID", 1), "Carbalite Sword");
  } finally {
    useMonsterNames(null);
  }
});
