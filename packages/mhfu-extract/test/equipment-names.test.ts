import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readStringsDoc, stringsPath, serializeStrings } from "game-data";
import { runBuildData } from "../src/cli/build-data.js";
import { GAME } from "../src/game.js";
import type { MessageTable } from "../src/strings/messages.js";
import { equipmentNames, type EquipmentNames } from "../src/strings/skill-item-names.js";

const table = (...strings: string[]): MessageTable => ({
  offset: 0,
  strings: strings.map((s) => ({ offset: 0, bytes: Buffer.from(s) })),
});

test("equipmentNames reads each slot's table by ID, without unnamed slots", () => {
  const tables = Array.from({ length: 16 }, (_, i) =>
    table("Nothing equipped.", `Gear ${i} `, "dummy"),
  );
  const names = equipmentNames(tables);
  assert.deepEqual(names.melee, { 1: "Gear 3" });
  assert.deepEqual(names.leggings, { 1: "Gear 15" });
  assert.throws(() => equipmentNames(tables.slice(0, 4)), /ranged names/);
});

test("runBuildData renames equipment, keeping old names as aliases, once", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "mhfu-extract-equipment-"));
  try {
    const data = path.join(root, "data");
    const extracted = path.join(root, "extracted");
    await mkdir(path.join(data, GAME, "strings"), { recursive: true });
    await mkdir(extracted);
    await writeFile(
      stringsPath(data, GAME),
      serializeStrings({ helmet: { 1: "Naruga Helm", 2: "Kept Helm" } }),
    );
    const disc = { helmet: { 1: "Narga Helm", 3: "Unlisted" } } as unknown as EquipmentNames;
    await writeFile(path.join(extracted, "equipment-names.json"), JSON.stringify(disc));

    const options = { extracted, data, only: ["equipment-names" as const] };
    const report = await runBuildData(options);
    assert.deepEqual(report.equipmentNames, [
      { table: "helmet", id: 1, before: "Naruga Helm", after: "Narga Helm" },
    ]);
    const doc = readStringsDoc(data, GAME);
    assert.deepEqual(doc.helmet, { 1: "Narga Helm", 2: "Kept Helm" });
    assert.deepEqual(doc.aliases!.helmet, { 1: ["Naruga Helm"] });
    assert.deepEqual((await runBuildData(options)).equipmentNames, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
