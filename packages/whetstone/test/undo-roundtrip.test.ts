import assert from "node:assert/strict";
import { test } from "node:test";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { RestoredSource, readUndo } from "../src/disc/undo.js";
import { checkDisc } from "../src/game/load.js";
import { runWhetstone } from "../src/run.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { WHETSTONE_VERSION } from "../src/version.js";
import { assemble, buildFixtureDisc, memorySource } from "./fixtures.js";

async function patch(disc: Buffer) {
  const result = await runWhetstone(memorySource(disc), defaultWhetstoneSettings(), {}, () => {});
  return { disc: assemble(result.segments!, disc), previous: result.previous };
}

test("a Whetstone disc reads back as the disc it was made from", async () => {
  const original = buildFixtureDisc();
  const { disc: patched, previous } = await patch(original);
  assert.equal(previous, null, "an original has no maker");
  const record = readUndo(new Iso9660Reader(memorySource(patched)))!;
  assert.equal(record.version, WHETSTONE_VERSION);
  const restored = new RestoredSource(memorySource(patched), record);
  assert.ok(restored.read(0, restored.totalBytes).equals(original));
  assert.equal(checkDisc(new Iso9660Reader(restored)).patched, false);
});

test("a Whetstone disc made again is the disc its original makes", async () => {
  const original = buildFixtureDisc();
  const once = await patch(original);
  const twice = await patch(once.disc);
  assert.equal(twice.previous?.version, WHETSTONE_VERSION);
  assert.ok(twice.disc.equals(once.disc), "repatched matches patched");
  const thrice = await patch(twice.disc);
  assert.ok(thrice.disc.equals(once.disc), "and again");
});
