import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { openDiscImage } from "mhfu-extract/src/container/image.js";
import { decryptQuest } from "mhfu-extract/src/quests/mib.js";
import { DataBin } from "../src/disc/databin.js";
import { openQuestFile } from "../src/disc/quest-file.js";
import { checkDisc } from "../src/game/load.js";
import {
  buildDataBin,
  buildIso,
  buildSfo,
  buildQuestEntry,
  buildQuestPayload,
  finish,
  FIXTURE_QUESTS,
  JP_RAW,
  patchInMemory,
  SECTOR,
  tempDir,
  UMD_FILE_XA,
} from "./fixtures.js";

function writeTemp(name: string, data: Buffer): string {
  const file = path.join(tempDir(), name);
  writeFileSync(file, data);
  return file;
}

test("replaceFile rewrites a file in place when it still fits", () => {
  const iso = buildIso([
    { path: "D/A.BIN", data: Buffer.alloc(3000, 1) },
    { path: "D/B.BIN", data: Buffer.alloc(100, 2) },
  ]);
  const image = patchInMemory(iso);
  const before = image.stat("/D/A.BIN");
  const result = image.replaceFile("/D/A.BIN", Buffer.alloc(3500, 9));
  const file = writeTemp("img.iso", finish(image, iso));
  assert.equal(result.moved, false);

  const { iso: reader, source } = openDiscImage(file);
  assert.ok(reader.readFile("/D/A.BIN").equals(Buffer.alloc(3500, 9)));
  assert.equal(reader.stat("/D/A.BIN").lba, before.lba);
  assert.ok(reader.readFile("/D/B.BIN").equals(Buffer.alloc(100, 2)));
  assert.equal(source.totalBytes, iso.length);
  source.close();
});

test("replaceFile moves a grown file to the end and updates the volume size", () => {
  const iso = buildIso([
    { path: "D/A.BIN", data: Buffer.alloc(100, 1) },
    { path: "D/B.BIN", data: Buffer.alloc(100, 2) },
  ]);
  const image = patchInMemory(iso);
  const result = image.replaceFile("/D/A.BIN", Buffer.alloc(5000, 7));
  const file = writeTemp("img.iso", finish(image, iso));
  assert.equal(result.moved, true);
  assert.equal(result.lba, iso.length / SECTOR);

  const { iso: reader, source } = openDiscImage(file);
  assert.ok(reader.readFile("/D/A.BIN").equals(Buffer.alloc(5000, 7)));
  assert.ok(reader.readFile("/D/B.BIN").equals(Buffer.alloc(100, 2)));
  const pvd = source.read(16 * SECTOR, SECTOR);
  assert.equal(pvd.readUInt32LE(80), source.totalBytes / SECTOR);
  assert.equal(pvd.readUInt32BE(84), source.totalBytes / SECTOR);
  source.close();
});

test("writeFile adds a file at the end of the image with a sorted directory record", () => {
  const iso = buildIso([
    { path: "D/A.BIN", data: Buffer.alloc(100, 1) },
    { path: "D/Z.BIN", data: Buffer.alloc(100, 2) },
  ]);
  const image = patchInMemory(iso);
  const result = image.writeFile("/D/M.BIN", Buffer.alloc(3000, 5));
  assert.equal(result.lba, iso.length / SECTOR);
  // Writing it again replaces it in place.
  assert.equal(image.writeFile("/D/M.BIN", Buffer.alloc(10, 6)).moved, false);
  assert.throws(() => image.writeFile("/D/LONGNAME1.BIN", Buffer.alloc(1)), /8.3/);
  const file = writeTemp("img.iso", finish(image, iso));

  const { iso: reader, source } = openDiscImage(file);
  assert.ok(reader.readFile("/D/M.BIN").equals(Buffer.alloc(10, 6)));
  assert.ok(reader.readFile("/D/A.BIN").equals(Buffer.alloc(100, 1)));
  assert.ok(reader.readFile("/D/Z.BIN").equals(Buffer.alloc(100, 2)));
  const dir = reader.stat("/D");
  const extent = source.read(dir.lba * SECTOR, SECTOR);
  const names: string[] = [];
  for (let at = 0; extent[at]! > 0; at += extent[at]!) {
    names.push(extent.toString("latin1", at + 33, at + 33 + extent[at + 32]!));
  }
  assert.deepEqual(names, ["\0", "\x01", "A.BIN;1", "M.BIN;1", "Z.BIN;1"]);
  const pvd = source.read(16 * SECTOR, SECTOR);
  assert.equal(pvd.readUInt32LE(80), source.totalBytes / SECTOR);
  source.close();
});

test("writeFile names a new file as the directory's other files are named", () => {
  // UMD images have no ";1" and an XA field; PPSSPP looks names up exactly.
  const iso = buildIso([{ path: "D/A.BIN", data: Buffer.alloc(100, 1) }], { umd: true });
  const image = patchInMemory(iso);
  image.writeFile("/D/M.BIN", Buffer.alloc(10, 6));
  const file = writeTemp("umd.iso", finish(image, iso));

  const { iso: reader, source } = openDiscImage(file);
  assert.ok(reader.readFile("/D/M.BIN").equals(Buffer.alloc(10, 6)));
  const extent = source.read(reader.stat("/D").lba * SECTOR, SECTOR);
  const records: Buffer[] = [];
  for (let at = 0; extent[at]! > 0; at += extent[at]!) {
    records.push(extent.subarray(at, at + extent[at]!));
  }
  const m = records.find((r) => r.toString("latin1", 33, 33 + r[32]!) === "M.BIN")!;
  assert.ok(m, "named M.BIN, without a version");
  assert.equal(m[0], 33 + 5 + 14);
  assert.ok(m.subarray(m[0]! - UMD_FILE_XA.length).equals(UMD_FILE_XA));
  source.close();
});

test("writeFile names a root file like PARAM.SFO when the root has no file", () => {
  const iso = buildIso([{ path: "PSP_GAME/PARAM.SFO", data: Buffer.alloc(100, 1) }], {
    umd: true,
  });
  const image = patchInMemory(iso);
  image.writeFile("/WHTSTN.BIN", Buffer.alloc(10, 6));
  const file = writeTemp("umd-root.iso", finish(image, iso));

  const { iso: reader, source } = openDiscImage(file);
  assert.ok(reader.readFile("/WHTSTN.BIN").equals(Buffer.alloc(10, 6)));
  const root = source.read(source.read(16 * SECTOR + 156 + 2, 4).readUInt32LE(0) * SECTOR, SECTOR);
  const records: Buffer[] = [];
  for (let at = 0; root[at]! > 0; at += root[at]!) records.push(root.subarray(at, at + root[at]!));
  const r = records.find((x) => x.toString("latin1", 33, 33 + x[32]!) === "WHTSTN.BIN")!;
  assert.ok(r, "named WHTSTN.BIN, without a version");
  assert.equal(r[0], 33 + 10 + 1 + UMD_FILE_XA.length);
  assert.ok(r.subarray(r[0]! - UMD_FILE_XA.length).equals(UMD_FILE_XA));
  source.close();
});

test("DataBin reads files lazily and re-encrypts them to the same bytes", () => {
  const files = new Map<number, Buffer>([
    [0, Buffer.from("first")],
    [3, Buffer.alloc(5000, 3)],
    [22, Buffer.from("stored raw")],
  ]);
  const raw = buildDataBin(25, files, JP_RAW);
  const bin = new DataBin((o, l) => raw.subarray(o, o + l), raw.length, "jp");
  assert.equal(bin.encrypted, true);
  assert.equal(bin.fileCount, 25);
  assert.equal(bin.lengthOf(3), 3 * SECTOR);
  assert.equal(bin.read(0).toString("latin1", 0, 5), "first");
  assert.equal(bin.read(22).toString("latin1", 0, 10), "stored raw");
  for (const index of [0, 3, 22, 24]) {
    const onDisc = raw.subarray(bin.offsetOf(index), bin.offsetOf(index) + bin.lengthOf(index));
    assert.ok(bin.encode(index, bin.read(index)).equals(onDisc), `file ${index}`);
  }
  assert.throws(() => bin.encode(0, Buffer.alloc(SECTOR * 2)), /change size/);
  assert.throws(() => bin.read(25), RangeError);
});

test("DataBin reads and writes a plain DATA.BIN (FUComplete) as it is", () => {
  const files = new Map<number, Buffer>([
    [0, Buffer.from("first")],
    [3, Buffer.alloc(5000, 3)],
  ]);
  const raw = buildDataBin(25, files, JP_RAW, false);
  const bin = new DataBin((o, l) => raw.subarray(o, o + l), raw.length, "jp");
  assert.equal(bin.encrypted, false);
  assert.equal(bin.fileCount, 25);
  assert.equal(bin.lengthOf(3), 3 * SECTOR);
  assert.equal(bin.read(0).toString("latin1", 0, 5), "first");
  const edited = Buffer.from(bin.read(0));
  edited.write("edits", 0, "latin1");
  assert.ok(bin.encode(0, edited).equals(edited));
});

test("DataBin rejects a DATA.BIN with no table of contents either way", () => {
  const junk = Buffer.alloc(4 * SECTOR, 0xff);
  assert.throws(
    () => new DataBin((o, l) => junk.subarray(o, o + l), junk.length, "jp"),
    /no valid table of contents/,
  );
});

test("a quest re-seals to its exact bytes, padding included, and carries edits", () => {
  const payload = buildQuestPayload(FIXTURE_QUESTS[0]!);
  assert.equal(payload.length % 2, 1, "fixture payload should be odd-sized");
  const entry = buildQuestEntry(payload, 2);
  const quest = openQuestFile(entry, "jp");
  assert.ok(quest.payload.equals(payload));
  assert.ok(quest.seal(Buffer.from(payload)).equals(entry));

  const edited = Buffer.from(payload);
  edited[payload.length - 1] = 0x77;
  const sealed = quest.seal(edited);
  assert.equal(sealed.length, entry.length);
  assert.ok(decryptQuest(sealed, "jp").equals(edited));
  assert.ok(sealed.subarray(0, 8).equals(entry.subarray(0, 8)), "keeps the seeds");

  // It can grow into its sector padding, and no further; it can't shrink.
  assert.equal(quest.capacity, 2 * SECTOR - 8 - 24);
  const grown = Buffer.concat([edited, Buffer.from("more")]);
  const resealed = quest.seal(grown);
  assert.equal(resealed.length, entry.length);
  assert.ok(decryptQuest(resealed, "jp").equals(grown));
  assert.ok(quest.seal(Buffer.alloc(quest.capacity, 1)).length === entry.length);
  assert.throws(() => quest.seal(Buffer.alloc(quest.capacity + 2)), /at most/);
  assert.throws(() => quest.seal(edited.subarray(0, 10)), /at most/);
});

test("writeFile changes nothing when the directory has no room for the record", () => {
  // 47 records of 42 bytes, plus "." and "..", fill the directory's one sector.
  const files = Array.from({ length: 47 }, (_, k) => ({
    path: `D/F${String(k).padStart(2, "0")}.BIN`,
    data: Buffer.alloc(10, k),
  }));
  const iso = buildIso(files);
  const image = patchInMemory(iso);
  assert.throws(() => image.writeFile("/D/M.BIN", Buffer.alloc(10, 6)), /no room/);
  assert.ok(finish(image, iso).equals(iso));
});

test("checkDisc knows the EU, US and JP discs, and no other", () => {
  const check = (discId: string) =>
    checkDisc(
      patchInMemory(buildIso([{ path: "PSP_GAME/PARAM.SFO", data: buildSfo(discId) }])).iso,
    );
  assert.deepEqual(check("ULES01213"), {
    region: "eu",
    discId: "ULES01213",
    supported: true,
    patched: false,
  });
  assert.deepEqual(check("ULUS10391"), {
    region: "us",
    discId: "ULUS10391",
    supported: true,
    patched: false,
  });
  assert.deepEqual(check("ULJM05500"), {
    region: "jp",
    discId: "ULJM05500",
    supported: true,
    patched: false,
  });
  assert.deepEqual(check("ULES01500"), {
    region: null,
    discId: "ULES01500",
    supported: false,
    patched: false,
  });
});

test("checkDisc spots a disc Whetstone or randomfu already patched", () => {
  const sfo = (discId: string) => ({ path: "PSP_GAME/PARAM.SFO", data: buildSfo(discId) });
  const patched = (files: Parameters<typeof buildIso>[0]) =>
    checkDisc(patchInMemory(buildIso(files)).iso).patched;
  // An EBOOT with and without a Whetstone save folder's name.
  const eboot = (text: string) => ({ path: "PSP_GAME/SYSDIR/EBOOT.BIN", data: Buffer.from(text) });
  assert.equal(patched([sfo("ULES01213"), eboot("ULES01213\0MHP2NDG.BIN")]), false);
  assert.equal(patched([sfo("ULES01213"), eboot("WHSTONE_EU\0\0MHP2NDG.BIN")]), true);
  assert.equal(patched([sfo("ULES01213"), eboot("WHSTONE\0_EU\0<>\0\0MHP2NDG.BIN")]), true);
  // The game ID of its own, then each place the loader's file has been.
  assert.equal(patched([sfo("WHST00001")]), true);
  for (const path of ["WHTSTN.BIN", "PSP_GAME/USRDIR/WHTSTN.BIN", "PSP_GAME/USRDIR/RANDOMFU.BIN"]) {
    assert.equal(patched([sfo("ULES01213"), { path, data: Buffer.alloc(4) }]), true, path);
  }
});

test("repointEmptyFilesOutside points empty files past the image's end at sector 0, and only those", () => {
  const iso = buildIso([
    { path: "D/E/GONE.BIN", data: Buffer.alloc(0) },
    { path: "D/HERE.BIN", data: Buffer.alloc(0) },
    { path: "D/LOST.BIN", data: Buffer.alloc(100, 3) },
    { path: "D/KEEP.BIN", data: Buffer.alloc(100, 4) },
  ]);
  const image = patchInMemory(iso);
  const setLba = (path: string, lba: number) => {
    const field = Buffer.alloc(8);
    field.writeUInt32LE(lba, 0);
    field.writeUInt32BE(lba, 4);
    image.source.write(image.stat(path).recordOffset + 2, field);
  };
  const past = iso.length / SECTOR;
  setLba("/D/E/GONE.BIN", 0xfffffff0); // FUComplete's update files
  setLba("/D/LOST.BIN", past); // has data: left for the warning to show
  const here = image.stat("/D/HERE.BIN").lba;
  const keep = image.stat("/D/KEEP.BIN").lba;

  assert.deepEqual(image.repointEmptyFilesOutside(), {
    repointed: ["/D/E/GONE.BIN"],
    skipped: [],
  });
  const record = image.source.read(image.stat("/D/E/GONE.BIN").recordOffset, 10);
  assert.equal(record.readUInt32LE(2), 0);
  assert.equal(record.readUInt32BE(6), 0);
  assert.equal(image.stat("/D/HERE.BIN").lba, here);
  assert.equal(image.stat("/D/LOST.BIN").lba, past);
  assert.equal(image.stat("/D/KEEP.BIN").lba, keep);
  assert.ok(image.iso.readFile("/D/KEEP.BIN").equals(Buffer.alloc(100, 4)));
  assert.deepEqual(image.repointEmptyFilesOutside(), { repointed: [], skipped: [] });
});

test("repointEmptyFilesOutside skips a directory outside the image, reads none of it, and says so", () => {
  const iso = buildIso([
    { path: "D/E/GONE.BIN", data: Buffer.alloc(0) },
    { path: "D/KEEP.BIN", data: Buffer.alloc(100, 4) },
  ]);
  const image = patchInMemory(iso);
  const field = Buffer.alloc(8);
  field.writeUInt32LE(0xfffffff0, 0);
  field.writeUInt32BE(0xfffffff0, 4);
  image.source.write(image.stat("/D/E").recordOffset + 2, field);
  assert.deepEqual(image.repointEmptyFilesOutside(), { repointed: [], skipped: ["/D/E"] });
  assert.equal(image.stat("/D/E").lba, 0xfffffff0);
});
