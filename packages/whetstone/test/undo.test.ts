import assert from "node:assert/strict";
import { test } from "node:test";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource, PatchableImage, SECTOR_SIZE } from "../src/disc/image.js";
import {
  decodeUndo,
  encodeUndo,
  openForPatching,
  readUndo,
  RestoredSource,
  NewerUndoError,
  UndoError,
  UNDO_ISO_PATH,
  UNDO_STEP,
  writeUndo,
  type UndoRecord,
} from "../src/disc/undo.js";
import { fnv1a } from "../src/hash.js";
import { openDisc } from "../src/game/open.js";
import { runWhetstone } from "../src/run.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { WHETSTONE_VERSION } from "../src/version.js";
import { assemble, buildFixtureDisc, memorySource } from "./fixtures.js";

/** The record's header, before the bytes its hash covers. */
const HEADER_SIZE = 0x1c;

let patchedOnce: Promise<{ original: Buffer; patched: Buffer }> | undefined;

/** A fixture disc and Whetstone's finished image of it, run once for the whole file. */
function patchedDisc(): Promise<{ original: Buffer; patched: Buffer }> {
  patchedOnce ??= (async () => {
    const original = buildFixtureDisc();
    const result = await runWhetstone(
      memorySource(original),
      defaultWhetstoneSettings(),
      {},
      () => {},
    );
    assert.ok(result.segments, "a run that isn't a dry run has a finished image");
    return { original, patched: assemble(result.segments, original) };
  })();
  return patchedOnce;
}

function recordOn(image: Buffer): UndoRecord {
  const record = readUndo(new Iso9660Reader(memorySource(image)));
  assert.ok(record, "the image has an undo record");
  return record;
}

/** A predicate for `assert.throws`: an `UndoError` whose message matches. */
function undoError(pattern: RegExp) {
  return (error: unknown) => error instanceof UndoError && pattern.test(error.message);
}

function flip(image: Buffer, offset: number): void {
  image[offset] = image[offset]! ^ 0xff;
}

/** A record with one held sector, for encoding. */
function sampleRecord(): UndoRecord {
  const originals = Buffer.alloc(SECTOR_SIZE);
  for (let i = 0; i < originals.length; i++) originals[i] = (i * 29 + 7) & 0xff;
  return {
    version: "2026.12.09",
    settings: "WS1",
    originalBytes: 30 * SECTOR_SIZE,
    patchedSectors: 31,
    entries: [{ sector: 5, hash: 0x12345678 }],
    originals,
    plain: null,
  };
}

/** Rewrites the record's hash over its body, so a later check is the one tested. */
function fixHash(bytes: Buffer): Buffer {
  bytes.writeUInt32LE(fnv1a(bytes.subarray(HEADER_SIZE)), 0x18);
  return bytes;
}

// ---------------------------------------------------------------- encode/decode

test("encodeUndo and decodeUndo round-trip a record, padding and all", () => {
  const originals = Buffer.alloc(2 * SECTOR_SIZE);
  for (let i = 0; i < originals.length; i++) originals[i] = (i * 37 + 11) & 0xff;
  // The version is 10 bytes and the settings 3: their pair needs padding.
  const record: UndoRecord = {
    version: "2026.12.09",
    settings: "WSx",
    originalBytes: 41 * SECTOR_SIZE - 100,
    patchedSectors: 43,
    entries: [
      { sector: 0, hash: 0xdeadbeef },
      { sector: 40, hash: 0x01020304 },
    ],
    originals,
    plain: null,
  };
  const decoded = decodeUndo(encodeUndo(record));
  assert.equal(decoded.version, record.version);
  assert.equal(decoded.settings, record.settings);
  assert.equal(decoded.originalBytes, record.originalBytes);
  assert.equal(decoded.patchedSectors, record.patchedSectors);
  assert.deepEqual(decoded.entries, record.entries);
  assert.ok(decoded.originals.equals(originals));
});

test("encodeUndo round-trips an empty list of held sectors", () => {
  // One-byte and empty strings are odd lengths too.
  const record: UndoRecord = {
    version: "v",
    settings: "",
    originalBytes: SECTOR_SIZE,
    patchedSectors: 2,
    entries: [],
    originals: Buffer.alloc(0),
    plain: null,
  };
  const decoded = decodeUndo(encodeUndo(record));
  assert.equal(decoded.version, "v");
  assert.equal(decoded.settings, "");
  assert.equal(decoded.originalBytes, SECTOR_SIZE);
  assert.equal(decoded.patchedSectors, 2);
  assert.deepEqual(decoded.entries, []);
  assert.equal(decoded.originals.length, 0);
});

test("encodeUndo refuses originals that don't cover its entries", () => {
  const record = sampleRecord();
  assert.throws(
    () => encodeUndo({ ...record, originals: Buffer.alloc(0) }),
    /1 sectors but 0 bytes of them/,
  );
  assert.throws(
    () => encodeUndo({ ...record, originals: Buffer.alloc(2 * SECTOR_SIZE) }),
    /1 sectors but 4096 bytes of them/,
  );
});

test("decodeUndo refuses something that isn't a record at all", () => {
  assert.throws(() => decodeUndo(Buffer.alloc(10)), undoError(/not a Whetstone undo record/));
  assert.throws(
    () => decodeUndo(Buffer.alloc(HEADER_SIZE)),
    undoError(/not a Whetstone undo record/),
  );
});

test("decodeUndo refuses a format it doesn't read, with the hash kept good", () => {
  const newer = Buffer.from(encodeUndo(sampleRecord()));
  newer.writeUInt32LE(3, 0x08);
  fixHash(newer);
  assert.throws(() => decodeUndo(newer), undoError(/format 3 is newer/));
  assert.throws(() => decodeUndo(newer), NewerUndoError);
});

test("decodeUndo refuses a record damaged after its header", () => {
  const damaged = Buffer.from(encodeUndo(sampleRecord()));
  flip(damaged, 0x20);
  assert.throws(() => decodeUndo(damaged), undoError(/damaged/));
});

test("decodeUndo refuses a record the wrong size, with the hash kept good", () => {
  const encoded = encodeUndo(sampleRecord());
  const longer = fixHash(Buffer.concat([encoded, Buffer.alloc(SECTOR_SIZE)]));
  assert.throws(() => decodeUndo(longer), undoError(/wrong size/));
  const shorter = Buffer.from(encoded.subarray(0, encoded.length - 1));
  fixHash(shorter);
  assert.throws(() => decodeUndo(shorter), undoError(/wrong size/));
});

test("decodeUndo refuses lengths past the end, with the hash kept good, as an UndoError", () => {
  const header = (count: number, tail: Buffer) => {
    const head = Buffer.alloc(HEADER_SIZE);
    head.write("WHSTUNDO", 0, "latin1");
    head.writeUInt32LE(1, 0x08);
    head.writeUInt32LE(count, 0x14);
    return fixHash(Buffer.concat([head, tail]));
  };
  // No room for the version's length.
  assert.throws(() => decodeUndo(header(0, Buffer.alloc(1))), undoError(/wrong size/));
  // A version longer than the record.
  assert.throws(
    () => decodeUndo(header(0, Buffer.from([0xff, 0xff, 0, 0]))),
    undoError(/wrong size/),
  );
  // Settings longer than the record.
  assert.throws(
    () => decodeUndo(header(0, Buffer.from([0, 0, 0xff, 0xff]))),
    undoError(/wrong size/),
  );
  // More sectors than the record holds: refused before the table is read.
  assert.throws(
    () => decodeUndo(header(0x7fffffff, Buffer.from([0, 0, 0, 0]))),
    undoError(/wrong size/),
  );
});

// ---------------------------------------------------------------- readUndo

test("readUndo finds no record on a disc Whetstone hasn't made", async () => {
  const { original } = await patchedDisc();
  assert.equal(readUndo(new Iso9660Reader(memorySource(original))), null);
});

test("readUndo returns the record on a disc Whetstone made", async () => {
  const { patched } = await patchedDisc();
  const record = readUndo(new Iso9660Reader(memorySource(patched)));
  assert.ok(record);
  assert.equal(record.version, WHETSTONE_VERSION);
});

test("readUndo throws for a record someone damaged", async () => {
  const { patched } = await patchedDisc();
  const entry = new Iso9660Reader(memorySource(patched)).stat(UNDO_ISO_PATH);
  const damaged = Buffer.from(patched);
  flip(damaged, entry.lba * SECTOR_SIZE + 0x20);
  assert.throws(() => readUndo(new Iso9660Reader(memorySource(damaged))), undoError(/damaged/));
});

// ---------------------------------------------------------------- RestoredSource

test("RestoredSource refuses a file that isn't the size Whetstone made", async () => {
  const { patched } = await patchedDisc();
  const record = recordOn(patched);
  assert.throws(
    () =>
      new RestoredSource(memorySource(patched.subarray(0, patched.length - SECTOR_SIZE)), record),
    undoError(/isn't the size/),
  );
  assert.throws(
    () =>
      new RestoredSource(memorySource(Buffer.concat([patched, Buffer.alloc(SECTOR_SIZE)])), record),
    undoError(/isn't the size/),
  );
});

test("RestoredSource refuses a record whose sizes don't fit together", async () => {
  const { patched } = await patchedDisc();
  const record = recordOn(patched);
  const wrong = { ...record, originalBytes: (record.patchedSectors + 1) * SECTOR_SIZE };
  assert.throws(
    () => new RestoredSource(memorySource(patched), wrong),
    undoError(/sizes don't fit together/),
  );
});

test("RestoredSource refuses a record that holds a sector past the original's end", async () => {
  const { patched } = await patchedDisc();
  const record = recordOn(patched);
  const wrong = {
    ...record,
    entries: [
      { sector: Math.ceil(record.originalBytes / SECTOR_SIZE), hash: record.entries[0]!.hash },
      ...record.entries.slice(1),
    ],
  };
  assert.throws(
    () => new RestoredSource(memorySource(patched), wrong),
    undoError(/past the original's end/),
  );
});

test("RestoredSource refuses a disc changed after Whetstone made it", async () => {
  const { patched } = await patchedDisc();
  const record = recordOn(patched);
  const changed = Buffer.from(patched);
  flip(changed, record.entries[0]!.sector * SECTOR_SIZE + 5);
  assert.throws(
    () => new RestoredSource(memorySource(changed), record),
    undoError(/changed after/),
  );
});

/** The sectors the record holds. */
function heldSectors(record: UndoRecord): Set<number> {
  return new Set(record.entries.map(({ sector }) => sector));
}

/**
 * A held sector the patch changed, with the next sector free, both whole
 * inside `original`: a read of the whole sector that took the patched bytes
 * would show.
 */
function heldThenFree(
  record: UndoRecord,
  original: Buffer,
  patched: Buffer,
): { held: number; free: number } {
  const held = heldSectors(record);
  const lastFull = Math.floor(original.length / SECTOR_SIZE) - 1;
  const whole = (image: Buffer, sector: number) =>
    image.subarray(sector * SECTOR_SIZE, (sector + 1) * SECTOR_SIZE);
  for (const sector of [...held].sort((a, b) => a - b)) {
    if (sector + 1 > lastFull || held.has(sector + 1)) continue;
    if (!whole(original, sector).equals(whole(patched, sector))) {
      return { held: sector, free: sector + 1 };
    }
  }
  throw new Error("the fixture has no changed held sector before a free one");
}

/** A whole sector inside `original` that's neither held nor the undo file's. */
function freeSector(record: UndoRecord, original: Buffer, patched: Buffer): number {
  const held = heldSectors(record);
  const undo = new Iso9660Reader(memorySource(patched)).stat(UNDO_ISO_PATH);
  const undoFirst = undo.lba;
  const undoLast = undo.lba + Math.ceil(undo.size / SECTOR_SIZE) - 1;
  const lastFull = Math.floor(original.length / SECTOR_SIZE) - 1;
  for (let sector = 0; sector <= lastFull; sector++) {
    if (!held.has(sector) && (sector < undoFirst || sector > undoLast)) return sector;
  }
  throw new Error("every sector of the fixture is held or the undo file's");
}

test("RestoredSource takes the player's own byte from outside the held sectors", async () => {
  const { original, patched } = await patchedDisc();
  const record = recordOn(patched);
  const offset = freeSector(record, original, patched) * SECTOR_SIZE + 7;
  const changed = Buffer.from(patched);
  flip(changed, offset);
  assert.notEqual(changed[offset], original[offset], "the flipped byte really changed");
  const restored = new RestoredSource(memorySource(changed), record);
  assert.equal(restored.read(offset, 1)[0], changed[offset]);
});

test("RestoredSource.read refuses ranges outside the original", async () => {
  const { patched } = await patchedDisc();
  const restored = new RestoredSource(memorySource(patched), recordOn(patched));
  assert.throws(() => restored.read(restored.totalBytes, 1), RangeError);
  assert.throws(() => restored.read(restored.totalBytes - 1, 2), RangeError);
  assert.throws(() => restored.read(-1, 1), RangeError);
});

test("RestoredSource.read returns the original's bytes across a held sector's edge", async () => {
  const { original, patched } = await patchedDisc();
  const record = recordOn(patched);
  const restored = new RestoredSource(memorySource(patched), record);
  const { held } = heldThenFree(record, original, patched);
  const start = held * SECTOR_SIZE;
  const length = SECTOR_SIZE + 100;
  assert.ok(restored.read(start, length).equals(original.subarray(start, start + length)));
});

// ---------------------------------------------------------------- resolveSegments

test("resolveSegments keeps data segments and reads original ranges over the patched file", async () => {
  const { original, patched } = await patchedDisc();
  const record = recordOn(patched);
  const restored = new RestoredSource(memorySource(patched), record);

  const segment = { kind: "data" as const, data: Buffer.from("new bytes", "latin1") };
  const passed = restored.resolveSegments([segment]);
  assert.equal(passed.length, 1);
  assert.equal(passed[0], segment, "a data segment passes through unchanged");

  const sameOverPatched = (start: number, end: number) => {
    const pieces = restored.resolveSegments([{ kind: "original", start, end }]);
    assert.ok(
      assemble(pieces, patched).equals(original.subarray(start, end)),
      `0x${start.toString(16)}-0x${end.toString(16)}`,
    );
  };

  const { held, free } = heldThenFree(record, original, patched);
  sameOverPatched(held * SECTOR_SIZE, (held + 1) * SECTOR_SIZE); // one whole held sector
  sameOverPatched(free * SECTOR_SIZE + 100, free * SECTOR_SIZE + 300); // inside one unheld sector
  sameOverPatched(held * SECTOR_SIZE, free * SECTOR_SIZE + 100); // across their edge
});

// ---------------------------------------------------------------- openDisc

/**
 * The patched disc with its record rewritten in place: each held sector's
 * original replaced by `original(sector, patchedBytes)`. The hashes still
 * match, so only what the record gives back changes.
 */
function withOriginals(
  patched: Buffer,
  original: (sector: number, patchedBytes: Buffer) => Buffer,
): Buffer {
  const record = recordOn(patched);
  const originals = Buffer.concat(
    record.entries.map(({ sector }) =>
      original(sector, patched.subarray(sector * SECTOR_SIZE, (sector + 1) * SECTOR_SIZE)),
    ),
  );
  const encoded = encodeUndo({ ...record, originals });
  const entry = new Iso9660Reader(memorySource(patched)).stat(UNDO_ISO_PATH);
  assert.equal(encoded.length, entry.size, "the rewritten record keeps its size");
  const out = Buffer.from(patched);
  encoded.copy(out, entry.lba * SECTOR_SIZE);
  return out;
}

test("openDisc opens an original as it is and a Whetstone disc as its original", async () => {
  const { original, patched } = await patchedDisc();
  const plain = memorySource(original);
  assert.equal(openDisc(plain).source, plain);
  const opened = openDisc(memorySource(patched));
  assert.equal(opened.previous?.version, WHETSTONE_VERSION);
  assert.ok(opened.source.read(0, opened.source.totalBytes).equals(original));
});

test("openDisc refuses a record that gives back a disc that's still patched", async () => {
  const { patched } = await patchedDisc();
  // The patched sectors as their own "originals", and the size kept, gives the patched disc back.
  const same = withOriginals(patched, (_, bytes) => Buffer.from(bytes));
  const record = recordOn(same);
  const sized = encodeUndo({ ...record, originalBytes: record.patchedSectors * SECTOR_SIZE });
  const entry = new Iso9660Reader(memorySource(same)).stat(UNDO_ISO_PATH);
  sized.copy(same, entry.lba * SECTOR_SIZE);
  assert.throws(() => openDisc(memorySource(same)), undoError(/unpatched/));
});

test("openDisc refuses a record that gives back a disc it can't read", async () => {
  const { patched } = await patchedDisc();
  // A zeroed volume descriptor: no ISO 9660 to read.
  const broken = withOriginals(patched, (sector, bytes) =>
    sector === 16 ? Buffer.alloc(SECTOR_SIZE) : Buffer.from(bytes),
  );
  assert.throws(() => openDisc(memorySource(broken)), undoError(/can't be read/));
});

// ---------------------------------------------------------------- openForPatching

test("openForPatching leaves an original disc as it is", async () => {
  const { original } = await patchedDisc();
  const source = memorySource(original);
  const opened = openForPatching(source, new Iso9660Reader(source));
  assert.equal(opened.source, source);
  assert.equal(opened.restored, null);
  assert.equal(opened.previous, null);
});

test("openForPatching restores a disc Whetstone made, and says who made it", async () => {
  const { original, patched } = await patchedDisc();
  const source = memorySource(patched);
  const opened = openForPatching(source, new Iso9660Reader(source));
  const restored = opened.restored;
  assert.ok(restored instanceof RestoredSource);
  assert.equal(opened.source, restored);
  assert.equal(opened.previous?.version, WHETSTONE_VERSION);
  assert.equal(opened.previous?.settings, recordOn(patched).settings);
  assert.equal(restored.totalBytes, Math.ceil(original.length / SECTOR_SIZE) * SECTOR_SIZE);
});

// ---------------------------------------------------------------- damaged and unusual discs

/** A source over `image` that throws past its end, as the web app's file reader does. */
function strictSource(image: Buffer): RandomAccessSource {
  return {
    totalBytes: image.length,
    read: (offset, length) => {
      if (offset < 0 || offset + length > image.length) throw new RangeError("read past the end");
      return image.subarray(offset, offset + length);
    },
    close: () => {},
  };
}

test("a Whetstone disc cut short in its undo record can't be updated, as an UndoError", async () => {
  const { patched } = await patchedDisc();
  const entry = new Iso9660Reader(memorySource(patched)).stat(UNDO_ISO_PATH);
  const cut = patched.subarray(0, entry.lba * SECTOR_SIZE + SECTOR_SIZE);
  assert.throws(() => openDisc(strictSource(cut)), undoError(/cut short/));
});

test("readUndo calls a directory it can't read a damaged disc, not one without a record", () => {
  const broken = {
    stat: () => {
      throw new Error("bad directory record");
    },
  } as unknown as Iso9660Reader;
  assert.throws(() => readUndo(broken), undoError(/can't be read: bad directory record/));
});

test("writeUndo leaves the record out when the root directory has no room, and says why", async () => {
  const original = buildFixtureDisc();
  class FullRoot extends PatchableImage {
    override writeFile(path: string): never {
      throw new Error(`/ has no room for ${path.slice(1)}`);
    }
  }
  const image = new FullRoot(new OverlaySource(memorySource(original)));
  const note = writeUndo(image, { version: WHETSTONE_VERSION, settings: "WS" });
  assert.match(note ?? "", /no room for it, so this disc can't be updated later/);
  assert.deepEqual(image.source.changedSectorIndexes(), [], "nothing was written");

  class Broken extends PatchableImage {
    override writeFile(): never {
      throw new Error("something else");
    }
  }
  const other = new Broken(new OverlaySource(memorySource(original)));
  assert.throws(
    () => writeUndo(other, { version: WHETSTONE_VERSION, settings: "WS" }),
    /something else/,
  );
});

test("an original that isn't whole sectors is given back at its own size, byte for byte", async () => {
  const original = Buffer.concat([buildFixtureDisc(), Buffer.alloc(100, 0x5a)]);
  const result = await runWhetstone(
    memorySource(original),
    defaultWhetstoneSettings(),
    {},
    () => {},
  );
  const patched = assemble(result.segments!, original);
  const record = recordOn(patched);
  assert.equal(record.originalBytes, original.length);
  const restored = new RestoredSource(memorySource(patched), record);
  assert.equal(restored.totalBytes, original.length);
  assert.ok(restored.read(0, restored.totalBytes).equals(original));
  const again = await runWhetstone(memorySource(patched), defaultWhetstoneSettings(), {}, () => {});
  assert.ok(assemble(again.segments!, patched).equals(patched), "made again, the same disc");
});

test("writeUndo reads each run of held sectors in one read, up to the original's end", () => {
  const original = Buffer.concat([buildFixtureDisc(), Buffer.alloc(100, 0x5a)]);
  original.fill(0x33, original.length - 100 - 3 * SECTOR_SIZE, original.length - 100);
  const reads: [number, number][] = [];
  const base = memorySource(original);
  const counted: RandomAccessSource = {
    totalBytes: base.totalBytes,
    read: (offset, length) => (reads.push([offset, length]), base.read(offset, length)),
    close: () => {},
  };
  const image = new PatchableImage(new OverlaySource(counted));
  // Two sectors in a row, a gap, then the last sector, which is 100 bytes.
  const last = Math.floor(original.length / SECTOR_SIZE);
  for (const sector of [last - 3, last - 2, last]) {
    image.source.write(sector * SECTOR_SIZE, Buffer.alloc(16, 0xee));
  }
  reads.length = 0;
  assert.equal(writeUndo(image, { version: WHETSTONE_VERSION, settings: "WS" }), null);

  const run = (last - 3) * SECTOR_SIZE;
  assert.deepEqual(
    reads.filter(([offset]) => offset >= run),
    [
      [run, 2 * SECTOR_SIZE],
      [last * SECTOR_SIZE, 100],
    ],
  );
  const record = decodeUndo(image.iso.readFile(UNDO_ISO_PATH));
  const at = (sector: number) =>
    record.entries.findIndex((entry) => entry.sector === sector) * SECTOR_SIZE;
  const held = (sector: number, n = SECTOR_SIZE) =>
    record.originals.subarray(at(sector), at(sector) + n);
  assert.ok(held(last - 3).equals(original.subarray(run, run + SECTOR_SIZE)));
  assert.ok(held(last - 2).equals(original.subarray(run + SECTOR_SIZE, run + 2 * SECTOR_SIZE)));
  assert.ok(held(last, 100).equals(original.subarray(last * SECTOR_SIZE)));
  assert.ok(
    held(last)
      .subarray(100)
      .equals(Buffer.alloc(SECTOR_SIZE - 100)),
    "zeros past the end",
  );
});

test("writeUndo keeps the record in one place as the files before it grow, until they fill the step", () => {
  const original = buildFixtureDisc();
  /** Where the record goes after `added` bytes of new files, and the image. */
  const place = (added: number) => {
    const overlay = new OverlaySource(memorySource(original));
    const image = new PatchableImage(overlay);
    if (added) image.writeFile("/NEW.BIN", Buffer.alloc(added, 0xaa));
    assert.equal(writeUndo(image, { version: WHETSTONE_VERSION, settings: "WS" }), null);
    const made = assemble(overlay.segments(), original);
    return { at: image.stat(UNDO_ISO_PATH).lba * SECTOR_SIZE - original.length, made };
  };
  assert.equal(place(0).at, 0);
  const { at, made } = place(SECTOR_SIZE + 1);
  assert.equal(at, UNDO_STEP);
  const end = original.length + 2 * SECTOR_SIZE;
  assert.ok(
    made.subarray(end, original.length + UNDO_STEP).every((byte) => byte === 0),
    "zeros up to the record",
  );
  assert.equal(place(UNDO_STEP).at, UNDO_STEP);
  assert.equal(place(UNDO_STEP + 1).at, 2 * UNDO_STEP);
  const opened = openForPatching(memorySource(made), new Iso9660Reader(memorySource(made)));
  assert.ok(opened.source.read(0, opened.source.totalBytes).equals(original));
});

test("a disc with its record right after its files, as they were made until December 2026, is updated to the same disc", async () => {
  const { original, patched } = await patchedDisc();
  class Packed extends PatchableImage {
    override writeFile(path: string, data: Buffer) {
      return super.writeFile(path, data);
    }
  }
  const overlay = new OverlaySource(memorySource(original));
  const image = new Packed(overlay);
  image.writeFile("/NEW.BIN", Buffer.alloc(5000, 0xaa));
  writeUndo(image, { version: "2026.12.24", settings: "WS" });
  assert.ok(image.stat(UNDO_ISO_PATH).lba * SECTOR_SIZE < original.length + UNDO_STEP);
  const old = assemble(overlay.segments(), original);
  const again = await runWhetstone(memorySource(old), defaultWhetstoneSettings(), {}, () => {});
  assert.equal(again.previous?.version, "2026.12.24");
  assert.ok(assemble(again.segments!, old).equals(patched));
});
