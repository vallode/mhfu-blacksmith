import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decryptDataBinBlock,
  encryptDataBinBlock,
  isStoredRaw,
} from "mhfu-extract/src/container/databin.js";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { decryptEboot } from "mhfu-extract/src/container/eboot.js";
import { DataBin, DataBinCipher } from "../src/disc/databin.js";
import { OverlaySource, PatchableImage, SECTOR_SIZE, segmentLength } from "../src/disc/image.js";
import { RestoredSource, readUndo, writeUndo } from "../src/disc/undo.js";
import { Edits } from "../src/edits.js";
import { DATA_BIN_PATH, EBOOT_PATH, loadGame } from "../src/game/load.js";
import { isFuComplete } from "../src/patches/fucomplete.js";
import { runWhetstone } from "../src/run.js";
import { applyWhetstoneSettings, defaultWhetstoneSettings } from "../src/settings.js";
import { PLAIN_DATA_SITES, patchPlainData, plainDataReport } from "../src/patches/plain-data.js";
import { writeEdits } from "../src/write.js";
import { assemble, buildFixtureDisc, memorySource } from "./fixtures.js";
import { elfWith } from "./game.js";
import { realDisc } from "./real-discs.js";

// ---------------------------------------------------------------- the cipher over ranges

/** A DATA.BIN: a 2-sector TOC, then files of these sizes in sectors (0 is an empty file). */
function dataBin(sizes: number[], region: "eu" | "jp") {
  const starts = [2];
  for (const n of sizes) starts.push(starts.at(-1)! + n);
  const plain = Buffer.alloc(starts.at(-1)! * SECTOR_SIZE);
  for (let i = 0; i < plain.length; i++) plain[i] = (i * 131 + (i >> 11) * 7) & 0xff;
  // The cipher as the extractor applies it: the TOC from seed 0, each file from its start.
  const encrypted = Buffer.from(plain);
  encryptDataBinBlock(plain.subarray(0, 2 * SECTOR_SIZE), 0).copy(encrypted, 0);
  sizes.forEach((n, i) => {
    if (n === 0 || isStoredRaw(i, region)) return;
    const at = starts[i]! * SECTOR_SIZE;
    encryptDataBinBlock(plain.subarray(at, at + n * SECTOR_SIZE), starts[i]!).copy(encrypted, at);
  });
  return { starts, plain, encrypted, cipher: new DataBinCipher(starts, region) };
}

test("DataBinCipher takes the cipher off any run of sectors, mid-file and across files", () => {
  const { plain, encrypted, cipher } = dataBin([3, 0, 5, 1, 4], "eu");
  const sectors = encrypted.length / SECTOR_SIZE;
  for (let first = 0; first < sectors; first++) {
    for (let last = first + 1; last <= sectors; last++) {
      const at = first * SECTOR_SIZE;
      const end = last * SECTOR_SIZE;
      const got = cipher.decrypt(encrypted.subarray(at, end), at);
      assert.ok(got.equals(plain.subarray(at, end)), `sectors ${first}-${last}`);
      assert.ok(
        cipher.encrypt(got, at).equals(encrypted.subarray(at, end)),
        `back ${first}-${last}`,
      );
    }
  }
});

test("DataBinCipher leaves the files a disc stores raw as they are", () => {
  // JP stores files 22 to 42 raw.
  const sizes = Array.from({ length: 25 }, () => 1);
  const { plain, encrypted, cipher, starts } = dataBin(sizes, "jp");
  const raw = starts[22]! * SECTOR_SIZE;
  assert.ok(
    encrypted.subarray(raw, raw + SECTOR_SIZE).equals(plain.subarray(raw, raw + SECTOR_SIZE)),
  );
  assert.ok(cipher.decrypt(encrypted, 0).equals(plain));
});

test("DataBinCipher matches the extractor's cipher a long way into a file", () => {
  // Far enough for the keystream's jump ahead to wrap both moduli.
  const { plain, encrypted, cipher } = dataBin([80], "eu");
  const at = 70 * SECTOR_SIZE;
  assert.ok(cipher.decrypt(encrypted.subarray(at), at).equals(plain.subarray(at)));
  assert.ok(
    decryptDataBinBlock(encrypted.subarray(2 * SECTOR_SIZE), 2).equals(
      plain.subarray(2 * SECTOR_SIZE),
    ),
  );
});

test("DataBinCipher works only in whole sectors inside DATA.BIN", () => {
  const { encrypted, cipher } = dataBin([2], "eu");
  assert.throws(() => cipher.decrypt(encrypted.subarray(0, 100), 0), /whole sectors/);
  assert.throws(() => cipher.decrypt(encrypted.subarray(0, SECTOR_SIZE), 1), /whole sectors/);
  assert.throws(() => cipher.decrypt(Buffer.alloc(SECTOR_SIZE), encrypted.length), /past the end/);
});

// ---------------------------------------------------------------- the EBOOT patch

/** An EBOOT with the game's words at `region`'s sites. */
function ebootFor(region: "eu" | "jp", change?: (address: number, word: number) => number) {
  const sites = PLAIN_DATA_SITES[region];
  return elfWith(
    sites.map((s) => [s.address, [change ? change(s.address, s.from) : s.from]] as const),
    { vaddr: 0x08804000, size: 0x50000 },
  );
}

function patched(eboot: Buffer, region: "eu" | "us" | "jp", fuc = false, encrypted = true) {
  const copy = Buffer.from(eboot);
  const edits = { eboot: () => copy, plainDataBin: false } as unknown as Edits;
  const result = patchPlainData(eboot, region, fuc, encrypted, edits);
  return { result, copy, edits };
}

test("the patch changes every site's word and has DATA.BIN written plain", () => {
  for (const region of ["eu", "us", "jp"] as const) {
    const eboot = ebootFor(region === "us" ? "eu" : region);
    const { result, copy, edits } = patched(eboot, region);
    assert.deepEqual(result, { applied: true, words: 6 });
    assert.equal(edits.plainDataBin, true);
    for (const site of PLAIN_DATA_SITES[region]) {
      assert.equal(copy.readUInt32LE(0x100 + site.address - 0x08804000), site.to, site.what);
    }
    assert.match(plainDataReport(result).summary!, /stored plain/);
  }
});

test("the patch leaves FUComplete, and a plain DATA.BIN, as they are", () => {
  for (const [fuc, encrypted] of [
    [true, true],
    [false, false],
  ] as const) {
    const eboot = ebootFor("jp");
    const { result, copy, edits } = patched(eboot, "jp", fuc, encrypted);
    assert.equal(result.applied, false);
    assert.equal(edits.plainDataBin, false);
    assert.ok(copy.equals(eboot));
    assert.match(plainDataReport(result).summary!, /FUComplete's already/);
  }
});

test("the patch changes nothing unless every word is the game's", () => {
  const notElf = patched(Buffer.alloc(0x100), "eu");
  assert.deepEqual(notElf.result, { applied: false, why: "the EBOOT isn't an ELF" });

  const short = patched(elfWith([], { vaddr: 0x08804000, size: 0x1000 }), "eu");
  assert.equal(short.result.applied, false);
  assert.match(plainDataReport(short.result).summary!, /not applied \(the EBOOT has no /);

  // One word off, the last one checked: nothing is written.
  const last = PLAIN_DATA_SITES.eu.at(-1)!.address;
  const eboot = ebootFor("eu", (address, word) => (address === last ? word ^ 1 : word));
  const off = patched(eboot, "eu");
  assert.equal(off.result.applied, false);
  assert.match(plainDataReport(off.result).notes[0]!, /isn't the game's/);
  assert.equal(off.edits.plainDataBin, false);
  assert.ok(off.copy.equals(eboot));
});

// ---------------------------------------------------------------- writing it, and the undo record

/** The fixture disc with DATA.BIN written plain, as a run with Faster loading does. */
async function writePlain(original: Buffer, edit = true) {
  const overlay = new OverlaySource(memorySource(original));
  const image = new PatchableImage(overlay);
  const game = await loadGame(overlay, image.iso);
  const edits = new Edits(game);
  if (edit) {
    const file = edits.dataFile(22 + 2); // an encrypted file next to JP's raw ones
    file[0] = file[0]! ^ 0xff;
  }
  edits.plainDataBin = true;
  const summary = writeEdits(image, game, edits);
  assert.equal(writeUndo(image, { version: "v", settings: "WS" }, game.region), null);
  return { segments: overlay.segments(), summary, game, edits };
}

function dataBinOf(disc: Buffer) {
  const iso = new Iso9660Reader(memorySource(disc));
  const entry = iso.stat(DATA_BIN_PATH);
  const base = entry.lba * SECTOR_SIZE;
  return new DataBin((o, n) => disc.subarray(base + o, base + o + n), entry.size, "jp");
}

test("a plain DATA.BIN holds every file as the original does, edits in, and comes off its cipher lazily", async () => {
  const original = buildFixtureDisc();
  const { segments, summary, edits } = await writePlain(original);
  assert.equal(summary.decrypted, true);
  // DATA.BIN is a transformed range of the original, not bytes held in memory.
  const transformed = segments.filter((s) => s.kind === "transformed");
  assert.equal(transformed.length > 0, true);
  const held = segments.filter((s) => s.kind === "data").reduce((n, s) => n + segmentLength(s), 0);
  assert.ok(held < transformed.reduce((n, s) => n + segmentLength(s), 0));

  const disc = assemble(segments, original);
  const before = dataBinOf(original);
  const after = dataBinOf(disc);
  assert.equal(before.encrypted, true);
  assert.equal(after.encrypted, false);
  assert.equal(after.fileCount, before.fileCount);
  for (let i = 0; i < before.fileCount; i++) {
    const want = edits.files.get(i) ?? before.read(i);
    assert.ok(after.read(i).equals(want), `file ${i}`);
  }
});

test("a disc with DATA.BIN plain reads back as its original, and makes the same disc again", async () => {
  const original = buildFixtureDisc();
  const once = assemble((await writePlain(original)).segments, original);
  const record = readUndo(new Iso9660Reader(memorySource(once)))!;
  assert.ok(record.plain);
  assert.equal(record.plain.region, "jp");
  const restored = new RestoredSource(memorySource(once), record);
  assert.ok(restored.read(0, restored.totalBytes).equals(original));

  // Made again over the restored disc, DATA.BIN's own bytes come from the
  // patched disc as they are: nothing is taken through the cipher twice.
  const again = await writePlain(Buffer.from(restored.read(0, restored.totalBytes)));
  const viaRestore = await (async () => {
    const overlay = new OverlaySource(restored);
    const image = new PatchableImage(overlay);
    const game = await loadGame(overlay, image.iso);
    const edits = new Edits(game);
    const file = edits.dataFile(24);
    file[0] = file[0]! ^ 0xff;
    edits.plainDataBin = true;
    writeEdits(image, game, edits);
    writeUndo(image, { version: "v", settings: "WS" }, game.region);
    return restored.resolveSegments(overlay.segments());
  })();
  assert.equal(
    viaRestore.some((s) => s.kind === "transformed"),
    false,
  );
  assert.ok(assemble(viaRestore, once).equals(assemble(again.segments, original)));
  assert.ok(assemble(viaRestore, once).equals(once));
});

/** The fixture disc with an EBOOT that has the game's words at Faster loading's sites, so its patch goes in. */
function patchableDisc(): Buffer {
  const disc = buildFixtureDisc();
  const { lba, size } = new Iso9660Reader(memorySource(disc)).stat(EBOOT_PATH);
  const eboot = ebootFor("jp");
  assert.ok(eboot.length <= size);
  disc.fill(0, lba * SECTOR_SIZE, lba * SECTOR_SIZE + size);
  eboot.copy(disc, lba * SECTOR_SIZE);
  return disc;
}

test("a run leaves half its progress for DATA.BIN's cipher when there's that to do, and only then", async () => {
  const run = async (disc: Buffer, fastLoads: boolean, dryRun = false) => {
    const told: number[] = [];
    const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), {
      "boot.fastLoads": fastLoads,
    });
    const { segments } = await runWhetstone(
      memorySource(disc),
      settings,
      { dryRun },
      () => {},
      (done) => told.push(done),
    );
    assert.ok(
      told.every((done, k) => done >= (told[k - 1] ?? 0)),
      "never goes back",
    );
    return { segments, end: told.at(-1) };
  };
  const check = async (what: string, disc: Buffer, fastLoads: boolean, ciphers: boolean) => {
    const { segments, end } = await run(disc, fastLoads);
    assert.equal(
      segments!.some((s) => s.kind === "transformed"),
      ciphers,
      what,
    );
    assert.equal(end, ciphers ? 0.5 : 1, what);
    assert.equal((await run(disc, fastLoads, true)).end, 1, `${what}, a dry run`);
    return assemble(segments!, disc);
  };
  const original = patchableDisc();
  const plain = await check("an untouched disc", original, true, true);
  const ciphered = await check("one made without Faster loading", original, false, false);
  await check("an update", plain, true, false);
  await check("an update of one made without it", ciphered, true, true);
  await check("an update that puts the cipher back", plain, false, true);
  await check("an update still without it", ciphered, false, false);

  // Faster loading is on, but its patch doesn't go in this EBOOT.
  const other = buildFixtureDisc();
  await check("a disc it can't go in", other, true, false);
  const stored = assemble((await writePlain(other)).segments, other);
  await check("an update of one it no longer goes in", stored, true, true);
});

test("a disc stored plain, made again without Faster loading, gets its cipher back", async () => {
  const original = buildFixtureDisc();
  const once = assemble((await writePlain(original)).segments, original);
  const restored = new RestoredSource(
    memorySource(once),
    readUndo(new Iso9660Reader(memorySource(once)))!,
  );
  const overlay = new OverlaySource(restored);
  const image = new PatchableImage(overlay);
  const game = await loadGame(overlay, image.iso);
  writeEdits(image, game, new Edits(game));
  const segments = restored.resolveSegments(overlay.segments());
  // The cipher is put back as the image is read.
  assert.ok(segments.some((s) => s.kind === "transformed"));
  const disc = assemble(segments, once);
  assert.ok(dataBinOf(disc).encrypted);
  const entry = new Iso9660Reader(memorySource(disc)).stat(DATA_BIN_PATH);
  const at = entry.lba * SECTOR_SIZE;
  assert.ok(disc.subarray(at, at + entry.size).equals(original.subarray(at, at + entry.size)));
});

test("writeUndo needs the region for a plain DATA.BIN", async () => {
  const original = buildFixtureDisc();
  const overlay = new OverlaySource(memorySource(original));
  const image = new PatchableImage(overlay);
  const game = await loadGame(overlay, image.iso);
  const edits = new Edits(game);
  edits.plainDataBin = true;
  writeEdits(image, game, edits);
  assert.throws(
    () => writeUndo(image, { version: "v", settings: "WS" }),
    /needs the disc's region/,
  );
});

// ---------------------------------------------------------------- the real discs

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`the patch finds every site on the ${region} disc`, { skip: disc.skip }, async () => {
    const source = new FileSource(disc.path);
    const iso = new Iso9660Reader(source);
    const eboot = await decryptEboot(iso.readFile(EBOOT_PATH));
    const fuc = isFuComplete(eboot);
    const key = region === "FUC" ? "jp" : (region.toLowerCase() as "eu" | "us" | "jp");
    const { result } = patched(eboot, key, fuc, !fuc);
    if (region === "FUC") assert.equal(result.applied, false);
    else assert.deepEqual(result, { applied: true, words: 6 });
    source.close();
  });
}
