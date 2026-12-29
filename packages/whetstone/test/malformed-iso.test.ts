import assert from "node:assert/strict";
import { test } from "node:test";
import { encryptDataBinBlock } from "mhfu-extract/src/container/databin.js";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { DataBin, MAX_TOC_SECTORS, plainStarts } from "../src/disc/databin.js";
import {
  MAX_DIR_DEPTH,
  MAX_DIR_SECTORS,
  PatchableImage,
  SECTOR_SIZE,
  checkDirSectors,
} from "../src/disc/image.js";
import { MAX_UNDO_BYTES, readUndo, UndoError, UNDO_ISO_PATH, writeUndo } from "../src/disc/undo.js";
import {
  checkDisc,
  EBOOT_PATH,
  loadGame,
  MAX_EBOOT_BYTES,
  MAX_PARAM_SFO_BYTES,
} from "../src/game/load.js";
import { buildDataBin, buildIso, buildSfo, memorySource, patchInMemory } from "./fixtures.js";

const PVD_ROOT_RECORD = 16 * SECTOR_SIZE + 156;

function writeBoth32(buf: Buffer, offset: number, value: number): void {
  buf.writeUInt32LE(value, offset);
  buf.writeUInt32BE(value, offset + 4);
}

function errorIs(message: string) {
  return (error: unknown) => error instanceof Error && error.message === message;
}

function undoErrorIs(message: string) {
  return (error: unknown) => error instanceof UndoError && error.message === message;
}

interface TrackedRead {
  offset: number;
  length: number;
}

function trackedSource(base: RandomAccessSource): {
  source: RandomAccessSource;
  reads: TrackedRead[];
} {
  const reads: TrackedRead[] = [];
  const source: RandomAccessSource = {
    totalBytes: base.totalBytes,
    read: (offset, length) => {
      reads.push({ offset, length });
      return base.read(offset, length);
    },
    close: () => base.close(),
  };
  return { source, reads };
}

function strictTrackedSource(image: Buffer): {
  source: RandomAccessSource;
  reads: TrackedRead[];
} {
  const source: RandomAccessSource = {
    totalBytes: image.length,
    read: (offset, length) => {
      if (offset < 0 || length < 0 || offset + length > image.length) {
        throw new RangeError(`read past the end at ${offset} (+${length})`);
      }
      return image.subarray(offset, offset + length);
    },
    close: () => {},
  };
  return trackedSource(source);
}

function recordEntry(image: Buffer, path: string) {
  return new Iso9660Reader(memorySource(image)).stat(path);
}

// ---------------------------------------------------------------- databin

test("DataBin rejects a table of contents claiming more than MAX_TOC_SECTORS without reading it", () => {
  const expectedError =
    `DATA.BIN has no valid table of contents, encrypted or plain: no run of sector offsets ` +
    `ending at the file's size in its first ${MAX_TOC_SECTORS} sectors`;
  for (const claimed of [MAX_TOC_SECTORS + 1, 0x7fffffff, 0xffffffff]) {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(claimed, 0);
    // Claim a huge file so the `tocBytes > size` branch cannot mask a missing cap.
    const size = claimed * SECTOR_SIZE;
    const reads: [number, number][] = [];
    const readAt = (offset: number, length: number): Buffer => {
      reads.push([offset, length]);
      assert.ok(
        length <= MAX_TOC_SECTORS * SECTOR_SIZE,
        `readAt(${offset}, ${length}) reads past the ${MAX_TOC_SECTORS}-sector cap`,
      );
      const out = Buffer.alloc(length);
      // Only the 4-byte TOC header claims the oversized count; a longer read is
      // zeros, so the encrypted first attempt can't accidentally look valid.
      if (length === 4) header.copy(out, 0, offset, Math.min(offset + length, header.length));
      return out;
    };
    assert.throws(() => new DataBin(readAt, size, "jp"), errorIs(expectedError));
    assert.ok(reads.every(([, length]) => length <= MAX_TOC_SECTORS * SECTOR_SIZE));

    const plainReads: [number, number][] = [];
    const plainReadAt = (offset: number, length: number): Buffer => {
      plainReads.push([offset, length]);
      assert.equal(length, 4, "the plain TOC header is all that should be read");
      return header;
    };
    assert.equal(plainStarts(plainReadAt, size), null);
    assert.deepEqual(plainReads, [[0, 4]]);
  }
});

test("DataBin rejects a zero-sector TOC or one larger than the file", () => {
  const expectedError =
    `DATA.BIN has no valid table of contents, encrypted or plain: no run of sector offsets ` +
    `ending at the file's size in its first ${MAX_TOC_SECTORS} sectors`;

  const zeroReads: [number, number][] = [];
  const readZero = (offset: number, length: number): Buffer => {
    zeroReads.push([offset, length]);
    assert.ok(length <= SECTOR_SIZE);
    return Buffer.alloc(length);
  };
  assert.equal(plainStarts(readZero, 4 * SECTOR_SIZE), null);
  assert.deepEqual(zeroReads, [[0, 4]]);
  assert.throws(() => new DataBin(readZero, 4 * SECTOR_SIZE, "jp"), errorIs(expectedError));

  // Two sectors of TOC don't fit in a one-sector file.
  const two = Buffer.alloc(4);
  two.writeUInt32LE(2, 0);
  const size = SECTOR_SIZE;
  const twoReads: [number, number][] = [];
  const readTwo = (offset: number, length: number): Buffer => {
    twoReads.push([offset, length]);
    assert.ok(length <= size);
    const out = Buffer.alloc(length);
    if (length === 4) two.copy(out);
    return out;
  };
  assert.equal(plainStarts(readTwo, size), null);
  assert.deepEqual(twoReads, [[0, 4]]);
  assert.throws(() => new DataBin(readTwo, size, "jp"), errorIs(expectedError));

  // Too short even for the header.
  let called = false;
  assert.equal(
    plainStarts(() => {
      called = true;
      return Buffer.alloc(0);
    }, 3),
    null,
  );
  assert.equal(called, false);
});

test("DataBin accepts a TOC of exactly MAX_TOC_SECTORS sectors, plain and encrypted", () => {
  const toc = Buffer.alloc(MAX_TOC_SECTORS * SECTOR_SIZE);
  toc.writeUInt32LE(MAX_TOC_SECTORS, 0);
  toc.writeUInt32LE(MAX_TOC_SECTORS + 1, 4);
  const totalBytes = (MAX_TOC_SECTORS + 1) * SECTOR_SIZE;

  const plainImage = Buffer.alloc(totalBytes);
  toc.copy(plainImage, 0);
  assert.deepEqual(
    plainStarts((offset, length) => plainImage.subarray(offset, offset + length), totalBytes),
    [MAX_TOC_SECTORS, MAX_TOC_SECTORS + 1],
  );
  const plainBin = new DataBin(
    (offset, length) => plainImage.subarray(offset, offset + length),
    totalBytes,
    "jp",
  );
  assert.equal(plainBin.encrypted, false);
  assert.equal(plainBin.fileCount, 1);
  assert.equal(plainBin.offsetOf(0), MAX_TOC_SECTORS * SECTOR_SIZE);
  assert.equal(plainBin.lengthOf(0), SECTOR_SIZE);

  const encryptedImage = Buffer.alloc(totalBytes);
  encryptDataBinBlock(toc, 0).copy(encryptedImage, 0);
  const encryptedBin = new DataBin(
    (offset, length) => encryptedImage.subarray(offset, offset + length),
    totalBytes,
    "jp",
  );
  assert.equal(encryptedBin.encrypted, true);
  assert.equal(encryptedBin.fileCount, 1);
  assert.equal(encryptedBin.offsetOf(0), MAX_TOC_SECTORS * SECTOR_SIZE);
  assert.equal(encryptedBin.lengthOf(0), SECTOR_SIZE);
});

// ---------------------------------------------------------------- game/load

test("checkDisc and loadGame refuse an oversized PARAM.SFO without reading it", async () => {
  const iso = buildIso([
    { path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") },
    { path: "PSP_GAME/SYSDIR/EBOOT.BIN", data: Buffer.from("\x7fELF") },
  ]);
  const entry = recordEntry(iso, "/PSP_GAME/PARAM.SFO");
  const claimed = MAX_PARAM_SFO_BYTES + 1;
  writeBoth32(iso, entry.recordOffset + 10, claimed);
  const expected = `/PSP_GAME/PARAM.SFO is too large: ${claimed} bytes, over ${MAX_PARAM_SFO_BYTES}`;
  const fileAt = entry.lba * SECTOR_SIZE;

  {
    const { source, reads } = strictTrackedSource(iso);
    assert.throws(() => checkDisc(new Iso9660Reader(source)), errorIs(expected));
    assert.equal(reads.filter((read) => read.offset === fileAt).length, 0);
    assert.ok(reads.every((read) => read.length <= SECTOR_SIZE));
  }
  {
    const { source, reads } = strictTrackedSource(iso);
    await assert.rejects(loadGame(source, new Iso9660Reader(source)), errorIs(expected));
    assert.equal(reads.filter((read) => read.offset === fileAt).length, 0);
    assert.ok(reads.every((read) => read.length <= SECTOR_SIZE));
  }
});

test("checkDisc refuses an oversized EBOOT for both ~PSP and ELF headers without reading it", () => {
  const claimed = MAX_EBOOT_BYTES + 1;
  const expected = `${EBOOT_PATH} is too large: ${claimed} bytes, over ${MAX_EBOOT_BYTES}`;
  for (const magic of ["~PSP", "\x7fELF"]) {
    const iso = buildIso([
      { path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") },
      {
        path: "PSP_GAME/SYSDIR/EBOOT.BIN",
        data: Buffer.concat([Buffer.from(magic, "latin1"), Buffer.alloc(64)]),
      },
    ]);
    const entry = recordEntry(iso, EBOOT_PATH);
    writeBoth32(iso, entry.recordOffset + 10, claimed);
    const { source, reads } = strictTrackedSource(iso);
    assert.throws(() => checkDisc(new Iso9660Reader(source)), errorIs(expected));
    assert.equal(reads.filter((read) => read.offset === entry.lba * SECTOR_SIZE).length, 0);
    assert.ok(reads.every((read) => read.length <= SECTOR_SIZE));
  }
});

test("loadGame refuses an oversized EBOOT for both ~PSP and ELF headers without reading it", async () => {
  const claimed = MAX_EBOOT_BYTES + 1;
  const expected = `${EBOOT_PATH} is too large: ${claimed} bytes, over ${MAX_EBOOT_BYTES}`;
  for (const magic of ["~PSP", "\x7fELF"]) {
    const iso = buildIso([
      { path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULJM05500") },
      {
        path: "PSP_GAME/SYSDIR/EBOOT.BIN",
        data: Buffer.concat([Buffer.from(magic, "latin1"), Buffer.alloc(64)]),
      },
      {
        path: "PSP_GAME/USRDIR/DATA.BIN",
        data: buildDataBin(1, new Map(), new Set(), false),
      },
      // A loader file keeps checkDisc from reading the EBOOT, so loadGame's
      // own readAtMost guard is the one reached.
      { path: "PSP_GAME/USRDIR/WHTSTN.BIN", data: Buffer.alloc(4) },
    ]);
    const entry = recordEntry(iso, EBOOT_PATH);
    writeBoth32(iso, entry.recordOffset + 10, claimed);
    const { source, reads } = strictTrackedSource(iso);
    await assert.rejects(loadGame(source, new Iso9660Reader(source)), errorIs(expected));
    assert.equal(reads.filter((read) => read.offset === entry.lba * SECTOR_SIZE).length, 0);
    assert.ok(reads.every((read) => read.length <= SECTOR_SIZE));
  }
});

test("checkDisc leaves a short EBOOT to the whole read without its 4-byte fast path", () => {
  const iso = buildIso([
    { path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") },
    { path: "PSP_GAME/SYSDIR/EBOOT.BIN", data: Buffer.from("~P") },
  ]);
  const entry = recordEntry(iso, EBOOT_PATH);
  const { source, reads } = trackedSource(memorySource(iso));
  assert.equal(checkDisc(new Iso9660Reader(source)).patched, false);
  const at = entry.lba * SECTOR_SIZE;
  assert.deepEqual(
    reads.filter((read) => read.offset === at).map((read) => read.length),
    [2],
  );
});

test("checkDisc handles a directory EBOOT without its 4-byte fast path", () => {
  const iso = buildIso([
    { path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") },
    { path: "PSP_GAME/SYSDIR/EBOOT.BIN", data: Buffer.alloc(8) },
  ]);
  const entry = recordEntry(iso, EBOOT_PATH);
  iso[entry.recordOffset + 25] = iso[entry.recordOffset + 25]! | 0x02;
  const { source, reads } = strictTrackedSource(iso);
  assert.throws(
    () => checkDisc(new Iso9660Reader(source)),
    errorIs(`${EBOOT_PATH} is a directory, not a file`),
  );
  assert.equal(reads.filter((read) => read.offset === entry.lba * SECTOR_SIZE).length, 0);
});

test("checkDisc checks a past-the-end EBOOT whole rather than reading its first 4 bytes", () => {
  const iso = buildIso([
    { path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") },
    { path: "PSP_GAME/SYSDIR/EBOOT.BIN", data: Buffer.alloc(100, 1) },
  ]);
  const entry = recordEntry(iso, EBOOT_PATH);
  const totalSectors = iso.length / SECTOR_SIZE;
  writeBoth32(iso, entry.recordOffset + 2, totalSectors);
  const { source, reads } = trackedSource(memorySource(iso));
  assert.equal(checkDisc(new Iso9660Reader(source)).patched, false);
  assert.deepEqual(
    reads.filter((read) => read.offset === totalSectors * SECTOR_SIZE).map((read) => read.length),
    [100],
  );
});

// ---------------------------------------------------------------- undo

test("readUndo refuses a claimed oversized undo record without reading it", () => {
  const original = buildIso([{ path: "WHTSTN.UND", data: Buffer.from("placeholder") }]);
  const entry = recordEntry(original, UNDO_ISO_PATH);
  for (const claimed of [MAX_UNDO_BYTES + 1, 0xffffffff]) {
    const iso = Buffer.from(original);
    writeBoth32(iso, entry.recordOffset + 10, claimed);
    const { source, reads } = strictTrackedSource(iso);
    assert.throws(
      () => readUndo(new Iso9660Reader(source)),
      undoErrorIs(`its undo record is too large: ${claimed} bytes, over ${MAX_UNDO_BYTES}`),
    );
    assert.equal(reads.filter((read) => read.offset === entry.lba * SECTOR_SIZE).length, 0);
    assert.ok(reads.every((read) => read.length <= SECTOR_SIZE));
  }
});

test("checkDirSectors allows MAX_DIR_SECTORS and refuses one more", () => {
  assert.doesNotThrow(() => checkDirSectors("/", MAX_DIR_SECTORS));
  assert.throws(
    () => checkDirSectors("/", MAX_DIR_SECTORS + 1),
    errorIs(`/ takes ${MAX_DIR_SECTORS + 1} sectors; a directory takes at most ${MAX_DIR_SECTORS}`),
  );
});

test("writeUndo refuses a root directory claiming more than MAX_DIR_SECTORS sectors", () => {
  const iso = buildIso([{ path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") }]);
  writeBoth32(iso, PVD_ROOT_RECORD + 10, (MAX_DIR_SECTORS + 1) * SECTOR_SIZE);
  const image = patchInMemory(iso);
  assert.throws(
    () =>
      writeUndo(image, {
        version: "2026.12.09",
        settings: "WS1",
      }),
    errorIs(`/ takes ${MAX_DIR_SECTORS + 1} sectors; a directory takes at most ${MAX_DIR_SECTORS}`),
  );
  assert.deepEqual(image.source.changedSectorIndexes(), []);
});

test("writeUndo returns the no-record note when its payload would exceed MAX_UNDO_BYTES without allocating it", () => {
  const count = Math.floor(MAX_UNDO_BYTES / SECTOR_SIZE) + 1;
  const originalBytes = count * SECTOR_SIZE;
  const pvd = Buffer.alloc(SECTOR_SIZE);
  pvd.writeUInt32LE(20, 156 + 2);
  pvd.writeUInt32LE(SECTOR_SIZE, 156 + 10);
  const overlay = {
    transformed: null,
    original: {
      totalBytes: originalBytes,
      read: () => {
        throw new Error("original.read should not be reached");
      },
      close: () => {},
    },
    totalBytes: originalBytes,
    changedSectorIndexes: () => Array.from({ length: count }, (_, sector) => sector),
    read: (offset: number) => (offset === 16 * SECTOR_SIZE ? pvd : Buffer.alloc(0)),
  };
  const image = {
    source: overlay,
    writeFile: () => {
      throw new Error("writeFile should not be reached");
    },
    stat: () => {
      throw new Error("stat should not be reached");
    },
    writeInFile: () => {
      throw new Error("writeInFile should not be reached");
    },
  } as unknown as PatchableImage;
  const meta = { version: "v", settings: "" };
  // metaBytes: align(4 + 1 + 0, 4) = 8; table: count * 8; data: whole sectors.
  const tableAt = 0x1c + 8;
  const dataAt = Math.ceil((tableAt + count * 8) / SECTOR_SIZE) * SECTOR_SIZE;
  const expectedBytes = dataAt + originalBytes;
  assert.ok(expectedBytes > MAX_UNDO_BYTES);
  const note = writeUndo(image, meta);
  assert.equal(
    note,
    `No undo record: it would be ${expectedBytes} bytes, over the ${MAX_UNDO_BYTES} one can be, so this disc can't be updated later. Keep your original.`,
  );
});

// ---------------------------------------------------------------- image

test("repointEmptyFilesOutside walks a folder cycle once instead of recursing forever", () => {
  const rootLoop = buildIso([{ path: "D/F.BIN", data: Buffer.alloc(0) }]);
  const rootLba = rootLoop.readUInt32LE(PVD_ROOT_RECORD + 2);
  const dir = recordEntry(rootLoop, "/D");
  writeBoth32(rootLoop, dir.recordOffset + 2, rootLba);
  assert.deepEqual(patchInMemory(rootLoop).repointEmptyFilesOutside(), {
    repointed: [],
    skipped: [],
  });

  // A -> B -> C, where C's record points back at A's directory extent.
  const mutual = buildIso([{ path: "A/B/C/F.BIN", data: Buffer.alloc(0) }]);
  const aLba = recordEntry(mutual, "/A").lba;
  const c = recordEntry(mutual, "/A/B/C");
  writeBoth32(mutual, c.recordOffset + 2, aLba);
  assert.deepEqual(patchInMemory(mutual).repointEmptyFilesOutside(), {
    repointed: [],
    skipped: [],
  });
});

test("repointEmptyFilesOutside allows MAX_DIR_DEPTH folders and refuses one more", () => {
  const nested = (depth: number) =>
    [...Array.from({ length: depth }, (_, i) => `D${i}`), "F.BIN"].join("/");
  const atLimit = buildIso([{ path: nested(MAX_DIR_DEPTH), data: Buffer.alloc(1) }]);
  assert.deepEqual(patchInMemory(atLimit).repointEmptyFilesOutside(), {
    repointed: [],
    skipped: [],
  });

  const tooDeep = buildIso([{ path: nested(MAX_DIR_DEPTH + 1), data: Buffer.alloc(1) }]);
  assert.throws(
    () => patchInMemory(tooDeep).repointEmptyFilesOutside(),
    errorIs(`the disc's folders go more than ${MAX_DIR_DEPTH} deep`),
  );
});

test("writeFile refuses a directory claiming more than MAX_DIR_SECTORS sectors", () => {
  const nestedIso = buildIso([{ path: "D/A.BIN", data: Buffer.alloc(10, 1) }]);
  const dir = recordEntry(nestedIso, "/D");
  writeBoth32(nestedIso, dir.recordOffset + 10, (MAX_DIR_SECTORS + 1) * SECTOR_SIZE);
  const nestedImage = patchInMemory(nestedIso);
  assert.throws(
    () => nestedImage.writeFile("/D/NEW.BIN", Buffer.alloc(4)),
    errorIs(
      `/D takes ${MAX_DIR_SECTORS + 1} sectors; a directory takes at most ${MAX_DIR_SECTORS}`,
    ),
  );
  assert.deepEqual(nestedImage.source.changedSectorIndexes(), []);

  const rootIso = buildIso([{ path: "D/A.BIN", data: Buffer.alloc(10, 1) }]);
  writeBoth32(rootIso, PVD_ROOT_RECORD + 10, (MAX_DIR_SECTORS + 1) * SECTOR_SIZE);
  const rootImage = patchInMemory(rootIso);
  assert.throws(
    () => rootImage.writeFile("/NEW.BIN", Buffer.alloc(4)),
    errorIs(`/ takes ${MAX_DIR_SECTORS + 1} sectors; a directory takes at most ${MAX_DIR_SECTORS}`),
  );
  assert.deepEqual(rootImage.source.changedSectorIndexes(), []);
});

/** Builds an ISO with directory `/D`, then hands its D extent to `damage`. */
function isoWithDamagedDirectory(damage: (extent: Buffer) => void): Buffer {
  const iso = buildIso([
    { path: "D/A.BIN", data: Buffer.alloc(10, 1) },
    { path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") },
  ]);
  const dir = recordEntry(iso, "/D");
  const start = dir.lba * SECTOR_SIZE;
  damage(iso.subarray(start, start + SECTOR_SIZE));
  return iso;
}

test("writeFile refuses a directory record shorter than 34 bytes", () => {
  const iso = isoWithDamagedDirectory((extent) => {
    extent[0] = 20;
  });
  const image = patchInMemory(iso);
  assert.throws(
    () => image.writeFile("/D/NEW.BIN", Buffer.alloc(4)),
    errorIs("/D has a damaged directory record"),
  );
  assert.deepEqual(image.source.changedSectorIndexes(), []);
});

test("writeFile refuses a directory record that crosses its sector boundary", () => {
  const iso = isoWithDamagedDirectory((extent) => {
    extent.fill(0);
    const count = 58;
    for (let i = 0; i < count; i++) {
      const at = i * 34;
      extent[at] = 34;
      extent[at + 32] = 1;
      extent[at + 33] = 0x78;
    }
    // 58 * 34 = 1972; a 100-byte record runs past the sector's end.
    const at = count * 34;
    extent[at] = 100;
    extent[at + 32] = 1;
  });
  const image = patchInMemory(iso);
  assert.throws(
    () => image.writeFile("/D/NEW.BIN", Buffer.alloc(4)),
    errorIs("/D has a damaged directory record"),
  );
  assert.deepEqual(image.source.changedSectorIndexes(), []);
});

test("writeFile refuses a directory record whose name runs past its end", () => {
  const iso = isoWithDamagedDirectory((extent) => {
    extent[0] = 34;
    extent[32] = 5;
  });
  const image = patchInMemory(iso);
  assert.throws(
    () => image.writeFile("/D/NEW.BIN", Buffer.alloc(4)),
    errorIs("/D has a damaged directory record"),
  );
  assert.deepEqual(image.source.changedSectorIndexes(), []);
});

test("writeFile checks the template record it copies from", () => {
  const iso = buildIso([{ path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") }]);
  const sfo = recordEntry(iso, "/PSP_GAME/PARAM.SFO");
  iso[sfo.recordOffset + 32] = 15; // name now runs past the record
  const image = patchInMemory(iso);
  assert.throws(
    () => image.writeFile("/NEW.BIN", Buffer.alloc(4)),
    errorIs("/PSP_GAME/PARAM.SFO has a damaged directory record"),
  );
  assert.deepEqual(image.source.changedSectorIndexes(), []);
});

test("writeFile refuses a template record that crosses its sector's end", () => {
  const iso = buildIso([{ path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") }]);
  const sfo = recordEntry(iso, "/PSP_GAME/PARAM.SFO");
  const dir = recordEntry(iso, "/PSP_GAME");
  const dirStart = dir.lba * SECTOR_SIZE;
  const origLen = iso[sfo.recordOffset]!;
  const rec = Buffer.from(iso.subarray(sfo.recordOffset, sfo.recordOffset + origLen));
  iso.fill(0, sfo.recordOffset, sfo.recordOffset + origLen);
  let pos = dirStart + iso[dirStart]! + iso[dirStart + iso[dirStart]!]!;
  while (pos + 240 < dirStart + 2000) {
    iso[pos] = 240;
    iso[pos + 32] = 1;
    iso[pos + 33] = 0x41;
    pos += 240;
  }
  iso[pos] = dirStart + 2000 - pos;
  iso[pos + 32] = 1;
  iso[pos + 33] = 0x42;
  rec[0] = 60; // 2000 + 60 > 2048
  rec.copy(iso, dirStart + 2000);
  const image = patchInMemory(iso);
  assert.throws(
    () => image.writeFile("/NEW.BIN", Buffer.alloc(4)),
    errorIs("/PSP_GAME/PARAM.SFO has a damaged directory record"),
  );
  assert.deepEqual(image.source.changedSectorIndexes(), []);
});

test("writeFile refuses a directory with no '.' and '..' records", () => {
  const iso = isoWithDamagedDirectory((extent) => {
    extent.fill(0);
  });
  const image = patchInMemory(iso);
  assert.throws(
    () => image.writeFile("/D/NEW.BIN", Buffer.alloc(4)),
    errorIs('/D is missing its "." and ".." records'),
  );
  assert.deepEqual(image.source.changedSectorIndexes(), []);
});

test("writeFile refuses a directory with only one of its '.' and '..' records", () => {
  const iso = isoWithDamagedDirectory((extent) => {
    extent.fill(0);
    extent[0] = 34;
    extent[25] = 0; // a file record, so no template record is needed
    extent[32] = 1;
    extent[33] = 0x78;
  });
  const image = patchInMemory(iso);
  assert.throws(
    () => image.writeFile("/D/NEW.BIN", Buffer.alloc(4)),
    errorIs('/D is missing its "." and ".." records'),
  );
  assert.deepEqual(image.source.changedSectorIndexes(), []);
});
