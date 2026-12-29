import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import { runWhetstone } from "../src/run.js";
import {
  applyWhetstoneSettings,
  decodeWhetstoneSettings,
  defaultWhetstoneSettings,
  encodeWhetstoneSettings,
} from "../src/settings.js";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { parseSfo } from "mhfu-extract/src/container/sfo.js";
import { PARAM_SFO_PATH, WHETSTONE_DISC_ID, whetstoneTitle } from "../src/patches/disc-id.js";
import { UNDO_ISO_PATH, UNDO_STEP } from "../src/disc/undo.js";
import { WHETSTONE_VERSION } from "../src/version.js";
import { assemble, buildFixtureDisc, memorySource } from "./fixtures.js";

test("runWhetstone leaves the disc alone, returns the finished image and logs what went in", async () => {
  const disc = buildFixtureDisc();
  const original = Buffer.from(disc);
  const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), {
    "camera.fov": "wide",
  });
  const lines: string[] = [];
  const progress: number[] = [];
  const result = await runWhetstone(
    memorySource(disc),
    settings,
    {},
    (line) => lines.push(line),
    (done) => progress.push(done),
  );
  // Loaded, mods in, written and finished, and the features looked for in between.
  assert.ok(progress.length > 4, `told ${progress.length} times`);
  assert.equal(progress.at(-1), 1, "nothing left to take off its cipher");
  assert.ok(progress.every((done, k) => done > (progress[k - 1] ?? 0)));
  assert.ok(disc.equals(original), "the input is never written to");
  assert.ok(lines.some((line) => /Read-back check passed/.test(line)));
  assert.match(result.report, /^Whetstone log/);
  assert.match(result.report, /Settings: WS/);
  assert.match(result.report, /Camera \/ Field of view: Wide/);
  // The fixture's EBOOT has none of the game's code, so the patches say why they aren't in.
  assert.match(result.report, /== Online play ==/);
  assert.match(result.report, /Camera isn't in this image/);
  // The stand-in disc has no cover art, so it goes on the end; a real disc has some to replace.
  // The undo record goes last, a whole step past the original's end.
  const icon =
    Math.ceil(statSync(new URL("../assets/ICON0.PNG", import.meta.url)).size / 2048) * 2048;
  const finished = assemble(result.segments!, disc);
  const undo = new Iso9660Reader(memorySource(finished)).stat(UNDO_ISO_PATH);
  assert.ok(icon > 0 && icon < UNDO_STEP);
  assert.equal(undo.lba * 2048, disc.length + UNDO_STEP);
  assert.equal(finished.length, disc.length + UNDO_STEP + Math.ceil(undo.size / 2048) * 2048);
  // The fixture is a plain JP disc, so its title is MHP2G's, with Whetstone's ID.
  const sfo = parseSfo(new Iso9660Reader(memorySource(finished)).readFile(PARAM_SFO_PATH));
  assert.equal(sfo.get("TITLE"), whetstoneTitle("jp", false));
  assert.equal(sfo.get("DISC_ID"), WHETSTONE_DISC_ID);

  const dry = await runWhetstone(memorySource(disc), settings, { dryRun: true }, () => {});
  assert.equal(dry.segments, null);
  assert.equal(dry.report, result.report, "a dry run previews the same disc");
  assert.equal(result.noUndo, null, "the disc can be updated later");
});

test("a disc left without an undo record is made, and says it can't be updated", async () => {
  const disc = buildFixtureDisc();
  // Fill the root directory's sector with copies of its one file's record.
  const { lba, size } = new Iso9660Reader(memorySource(disc)).stat("/");
  assert.equal(size, 2048);
  const root = disc.subarray(lba * 2048, lba * 2048 + size);
  const from = root.indexOf("UMD_DATA.BIN") - 33;
  const record = Buffer.from(root.subarray(from, from + root[from]!));
  let end = 0;
  while (root[end]) end += root[end]!;
  for (let k = 0; end + record.length <= size; k++, end += record.length) {
    record.write(`ZZ${String(k).padStart(6, "0")}`, 33, "latin1");
    record.copy(root, end);
  }
  const result = await runWhetstone(memorySource(disc), defaultWhetstoneSettings(), {}, () => {});
  assert.match(result.noUndo ?? "", /can't be updated later/);
  assert.ok(result.segments);
});

test("a Whetstone settings string keeps only what isn't a default, and reads back", () => {
  const defaults = defaultWhetstoneSettings();
  const changed = applyWhetstoneSettings(defaults, { "hud.damageNumbers": "split" });
  const { settings, version } = decodeWhetstoneSettings(encodeWhetstoneSettings(changed));
  assert.deepEqual(settings, changed);
  assert.equal(version, WHETSTONE_VERSION);
  assert.ok(encodeWhetstoneSettings(defaults).length < encodeWhetstoneSettings(changed).length);
  assert.throws(() => decodeWhetstoneSettings("RFabc"), /starts with WS/);
});

test("older settings with the options Whetstone no longer offers still load, without them", () => {
  const older = Buffer.from(
    JSON.stringify({ v: 3, "mods.nodeMap": true, "paint.stays": true, "poogie.enabled": false }),
  ).toString("base64url");
  const { settings, version } = decodeWhetstoneSettings(`WS${older}`);
  assert.deepEqual(settings, defaultWhetstoneSettings());
  assert.equal(version, 3, "a numbered version from before the dates");
  assert.ok(!("mods.nodeMap" in settings) && !("poogie.enabled" in settings));
});
