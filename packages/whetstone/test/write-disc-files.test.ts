import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { openDiscImage } from "mhfu-extract/src/container/image.js";
import { Edits } from "../src/edits.js";
import { EBOOT_PATH, loadGame } from "../src/game/load.js";
import { repointedLines, writeEdits } from "../src/write.js";
import { buildFixtureDisc, finish, patchInMemory, tempDir } from "./fixtures.js";

test("writeEdits adds disc files, with an edited EBOOT, and reads them back", async () => {
  const original = buildFixtureDisc();
  const image = patchInMemory(original);
  const game = await loadGame(image.source, image.iso);
  const edits = new Edits(game);
  const eboot = edits.eboot();
  eboot.writeUInt8(eboot.readUInt8(eboot.length - 1) ^ 0xff, eboot.length - 1);
  const blob = Buffer.from("RFU1 a blob that isn't sector sized");
  edits.discFile("/WHTSTN.BIN", blob);

  const summary = writeEdits(image, game, edits);
  assert.equal(summary.discFiles, 1);
  assert.equal(summary.eboot, "in place");

  // The finished image, as the web app assembles it from the overlay's segments.
  const file = path.join(tempDir(), "out.iso");
  writeFileSync(file, finish(image, original));
  const { iso, source } = openDiscImage(file);
  assert.ok(iso.readFile("/WHTSTN.BIN").equals(blob));
  assert.ok(iso.readFile(EBOOT_PATH).equals(eboot));
  assert.equal(source.read(16 * 2048, 2048).readUInt32LE(80), source.totalBytes / 2048);
  source.close();
});

test("writeEdits adds a root file to a disc whose root holds no file, shaped like PARAM.SFO", async () => {
  const original = buildFixtureDisc({ noUmdData: true });
  const image = patchInMemory(original);
  const game = await loadGame(image.source, image.iso);
  const edits = new Edits(game);
  const blob = Buffer.from("RFU1 a blob on a root with only PSP_GAME");
  edits.discFile("/WHTSTN.BIN", blob);
  writeEdits(image, game, edits);

  const file = path.join(tempDir(), "out.iso");
  writeFileSync(file, finish(image, original));
  const { iso, source } = openDiscImage(file);
  assert.ok(iso.readFile("/WHTSTN.BIN").equals(blob));
  source.close();
});

test("writeEdits puts an empty disc file it adds at sector 0, inside the image", async () => {
  const image = patchInMemory(buildFixtureDisc());
  const size = image.source.totalBytes;
  const game = await loadGame(image.source, image.iso);
  const edits = new Edits(game);
  edits.discFile("/WHTSTN.BIN", Buffer.alloc(0));
  const summary = writeEdits(image, game, edits);
  assert.deepEqual(summary.repointed, []);
  assert.deepEqual(summary.outsideFolders, []);
  assert.equal(image.stat("/WHTSTN.BIN").lba, 0);
  assert.equal(image.source.totalBytes, size);
  assert.deepEqual(repointedLines(summary), []);
});

test("writeEdits repoints an empty file in a directory it then adds a disc file to", async () => {
  const image = patchInMemory(buildFixtureDisc());
  const game = await loadGame(image.source, image.iso);
  const edits = new Edits(game);
  edits.discFile("/PSP_GAME/EMPTY.BIN", Buffer.alloc(0));
  writeEdits(image, game, edits);
  // Now pointed outside, as FUComplete's update files are; a second write
  // rewrites the directory's records from a copy read before the repoint.
  const field = Buffer.alloc(8);
  field.writeUInt32LE(0xfffffff0, 0);
  field.writeUInt32BE(0xfffffff0, 4);
  image.source.write(image.stat("/PSP_GAME/EMPTY.BIN").recordOffset + 2, field);
  const again = new Edits(game);
  again.discFile("/PSP_GAME/ZADDED.BIN", Buffer.from("data"));
  const summary = writeEdits(image, game, again);
  assert.deepEqual(summary.repointed, ["/PSP_GAME/EMPTY.BIN"]);
  assert.equal(image.stat("/PSP_GAME/EMPTY.BIN").lba, 0);
});

test("repointedLines counts files and folders, singular for one", () => {
  const summary = {
    quests: 0,
    files: 0,
    discFiles: 0,
    eboot: "unchanged",
    decrypted: false,
  } as const;
  assert.deepEqual(repointedLines({ ...summary, repointed: [], outsideFolders: [] }), []);
  assert.deepEqual(repointedLines({ ...summary, repointed: ["/A"], outsideFolders: [] }), [
    "Pointed 1 empty file inside the image: /A.",
  ]);
  assert.deepEqual(
    repointedLines({ ...summary, repointed: ["/A", "/B"], outsideFolders: ["/U"] }),
    [
      "Pointed 2 empty files inside the image: /A, /B.",
      "Warning: 1 folder outside the image, left as is (PPSSPP calls the ISO corrupt): /U.",
    ],
  );
  assert.deepEqual(repointedLines({ ...summary, repointed: [], outsideFolders: ["/U", "/V"] }), [
    "Warning: 2 folders outside the image, left as is (PPSSPP calls the ISO corrupt): /U, /V.",
  ]);
});
