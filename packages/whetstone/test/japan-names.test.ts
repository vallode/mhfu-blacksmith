import assert from "node:assert/strict";
import { test } from "node:test";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { readMessageFile } from "mhfu-extract/src/strings/messages.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import { LANGUAGES, ROOM_TABLE, nameDummies, patchJapanNames } from "../src/patches/japan-names.js";
import { openDisc, realDisc } from "./real-discs.js";

/** A message file of these tables. */
function messageFile(tables: string[][]): Buffer {
  const head = Buffer.alloc(8 + tables.length * 4);
  head.writeUInt32LE(tables.length, 0);
  const parts = [head];
  let at = head.length;
  tables.forEach((strings, t) => {
    head.writeUInt32LE(at, 8 + t * 4);
    const offsets = Buffer.alloc((strings.length + 1) * 4, 0xff);
    const texts = strings.map((s) => Buffer.from(`${s}\0`));
    let rel = offsets.length;
    texts.forEach((b, i) => {
      offsets.writeUInt32LE(rel, i * 4);
      rel += b.length;
    });
    parts.push(offsets, ...texts);
    at += rel;
  });
  return Buffer.concat(parts);
}
const texts = (file: Buffer) =>
  readMessageFile(file)!.map((t) => t.strings.map((s) => s.bytes.toString()));

const TEXTS = LANGUAGES[0]!;
const LONG = "The same long description, which many leggings of a set share. ".repeat(2);
/** Seventeen tables: item 518 and bowguns 12 and 224 "dummy", the rest their number. */
function sample(repeats = 4): string[][] {
  const tables = Array.from({ length: ROOM_TABLE + 1 }, (_, t) => [`t${t}`]);
  tables[1] = Array.from({ length: 519 }, (_, i) => `item ${i}`);
  tables[2] = Array.from({ length: 519 }, (_, i) => `about ${i}`);
  tables[1][518] = tables[2][518] = "dummy";
  tables[1][465] = tables[2][465] = "dummy"; // nothing on any disc
  tables[5] = Array.from({ length: 225 }, (_, i) => `gun ${i}`);
  tables[5][12] = tables[5][224] = "dummy";
  tables[6] = ["a gun", "dummy", "dummy"];
  tables[ROOM_TABLE] = ["other", ...Array.from({ length: repeats }, () => LONG), "last"];
  return tables;
}

test("what the disc calls dummy is named and described, and nothing else changes", () => {
  const file = messageFile(sample());
  const size = file.length;
  assert.equal(nameDummies(file, TEXTS), 3);
  assert.equal(file.length, size);
  const want = sample();
  want[1]![518] = "Amezari Shell";
  want[2]![518] = TEXTS.item;
  want[5]![12] = "Amezari Bowgun";
  want[5]![224] = "Amezari Bowgun G";
  want[6] = ["a gun", TEXTS.gear, TEXTS.gear];
  assert.deepEqual(texts(file), want);
});

test("a file without the room, or with another layout, is left as it was", () => {
  const file = messageFile(sample(1));
  const before = Buffer.from(file);
  assert.match(String(nameDummies(file, TEXTS)), /no room/);
  assert.ok(file.equals(before));
  assert.match(String(nameDummies(messageFile([["a"]]), TEXTS)), /laid out/);
});

for (const region of ["EU", "US"] as const) {
  const disc = realDisc(region);
  test(`${region}: every language names them, and keeps all its other text`, disc, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new Iso9660Reader(source));
    const edits = new Edits(game);
    assert.doesNotMatch(patchJapanNames(game, edits).summary ?? "", /not applied/);
    for (const { file, item, gear } of LANGUAGES) {
      const before = texts(game.dataBin.read(file));
      const bytes = edits.files.get(file)!;
      const after = texts(bytes);
      assert.equal(bytes.length, game.dataBin.read(file).length);
      assert.equal(after[5]![224], "Amezari Bowgun G");
      assert.equal(after[1]![518], "Amezari Shell");
      assert.equal(after[2]![518], item);
      const left: string[] = [];
      before.forEach((strings, t) =>
        strings.forEach((text, i) => {
          const now = after[t]![i]!;
          if (!/^dummy$/i.test(text.trim())) assert.equal(now, text, `${file} ${t}:${i}`);
          else if (now === text) left.push(`${t}:${i}`);
          else if (t % 2 === 0) assert.ok(now === item || now === gear, `${file} ${t}:${i} ${now}`);
        }),
      );
      // Nothing on any disc: table 0's and 18's messages, no item, and the Dummy item.
      assert.deepEqual(
        left.filter((at) => !/^(0|18):/.test(at)),
        ["1:465", "2:0", "2:465"],
      );
    }
  });
}
