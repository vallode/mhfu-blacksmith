/**
 * The undo record: how a disc Whetstone made can be made again by a newer
 * release without the player's original disc.
 *
 * Every write goes through `OverlaySource` in whole sectors, so when a run
 * is done the sectors of the original it overwrote are known exactly.
 * `writeUndo` keeps their original contents in a file of its own on the
 * disc, `UNDO_ISO_PATH`, with a hash of each as patched. `RestoredSource`
 * reads a patched disc as the original again: those sectors from the
 * record, the rest from the file, cut to the original's size. A run over it
 * is a run over the original, and makes the same disc.
 *
 * The hashes cover only the sectors Whetstone wrote: those are checked, so
 * another patcher run over them is caught. Bytes changed anywhere else are
 * the player's own and are carried into the new disc, as they would be if
 * the player had patched their own changed original.
 *
 * The record holds only bytes of the player's own disc, inside their own
 * output: Whetstone still ships no game data.
 *
 * A disc with DATA.BIN stored plain (Faster loading) has every one of its
 * sectors changed, far too many to hold. The record says where it is
 * instead, and `RestoredSource` puts the cipher back on as it reads them
 * (`DataBinCipher`, from the plain table of contents): the cipher is the
 * same every time, so this gives back the original's bytes exactly.
 *
 * Format 1 (every number a little-endian u32 unless said):
 *
 *   0x00  "WHSTUNDO"
 *   0x08  format (1)
 *   0x0C  the original's size, in bytes
 *   0x10  the patched disc's size, in sectors
 *   0x14  N, the sectors held
 *   0x18  FNV-1a of everything after the header
 *   0x1C  u16 length + the Whetstone version that made it ("2026.12.09")
 *         u16 length + its settings string ("WS…"), then zeros to 4 bytes
 *         N × { sector, FNV-1a of that sector as patched }
 *         zeros to a whole sector, then N × 2048 bytes: the originals, in
 *         the table's order
 *
 * Format 2 is format 1 with DATA.BIN stored plain: after the settings
 * string's padding, three u32s, its first sector and the sector after its
 * last, and the disc's region (0 EU, 1 US, 2 JP), which says which files
 * the cipher leaves raw. Only such discs are written as format 2.
 *
 * A later format takes the next number; every reader keeps reading the
 * formats before it, since players keep their discs.
 */
import type { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import type { Region } from "mhfu-extract/src/container/sfo.js";
import { fnv1a } from "../hash.js";
import { DataBinCipher, plainStarts } from "./databin.js";
import {
  SECTOR_SIZE,
  checkDirSectors,
  readTransformed,
  type FreshSource,
  type ImageSegment,
  type PatchableImage,
  type TransformedRange,
} from "./image.js";

/** The undo record's file, next to the blob's (`BLOB_ISO_PATH`). */
export const UNDO_ISO_PATH = "/WHTSTN.UND";

const MAGIC = "WHSTUNDO";
/** The newest format this writes and reads. */
const FORMAT = 2;
const REGIONS: readonly Region[] = ["eu", "us", "jp"];
/**
 * The `id` of the range `RestoredSource` puts back on the cipher: a
 * transform that takes it off again (`cancels` it) gives the patched
 * disc's own bytes.
 */
export const RESTORED_CIPHER = "DATA.BIN cipher put back";
const HEADER_SIZE = 0x1c;
/** The largest record read or written: a disc's is about 9 MB, and a damaged one can claim 4 GB. */
export const MAX_UNDO_BYTES = 64 << 20;
/**
 * The record starts a whole number of these past the original's end, with
 * zeros between it and the files before it. Those grow with nearly every
 * release (WHTSTN.BIN), and would move the record, most of what Whetstone
 * adds, each time: updating a disc in place would write all of it again.
 * They come to about 9 MB (December 2026), in the second step since the shadow meshes. Readers find the record by its
 * directory entry, so where it is isn't part of the format.
 */
export const UNDO_STEP = 8 << 20;
const PVD_SECTOR = 16;
/** The root directory record in the primary volume descriptor: extent LBA and size. */
const PVD_ROOT_LBA = 156 + 2;
const PVD_ROOT_SIZE = 156 + 10;

/** A disc's undo record is missing a part or doesn't match the disc. */
export class UndoError extends Error {
  override name = "UndoError";
}

/** The record is in a format from a Whetstone newer than this one. */
export class NewerUndoError extends UndoError {}

/** Which Whetstone made a disc, from its undo record. */
export interface UndoMeta {
  version: string;
  settings: string;
}

export interface UndoRecord extends UndoMeta {
  /** The original's size in bytes: a disc needn't be whole sectors. */
  originalBytes: number;
  patchedSectors: number;
  /** The sectors held, in order, each with its hash as patched. */
  entries: { sector: number; hash: number }[];
  /** The original sectors, `entries`' order, 2048 bytes each. */
  originals: Buffer;
  /** Where DATA.BIN is stored plain, in sectors (format 2); null when it isn't. */
  plain: PlainDataBin | null;
}

/** A DATA.BIN stored plain: sectors `[start, end)` of the disc, and the disc's region. */
export interface PlainDataBin {
  start: number;
  end: number;
  region: Region;
}

const align = (n: number, to: number) => Math.ceil(n / to) * to;

function sectorHash(sector: Buffer): number {
  return fnv1a(sector);
}

function metaBytes(meta: UndoMeta): Buffer {
  const version = Buffer.from(meta.version, "latin1");
  const settings = Buffer.from(meta.settings, "latin1");
  const out = Buffer.alloc(align(4 + version.length + settings.length, 4));
  out.writeUInt16LE(version.length, 0);
  version.copy(out, 2);
  out.writeUInt16LE(settings.length, 2 + version.length);
  settings.copy(out, 4 + version.length);
  return out;
}

/** The record's bytes. */
export function encodeUndo(record: UndoRecord): Buffer {
  const { bytes } = layOutUndo(record);
  sealUndo(bytes);
  return bytes;
}

/** Puts in the hash of everything after the header, the last thing written. */
function sealUndo(bytes: Buffer): void {
  bytes.writeUInt32LE(fnv1a(bytes.subarray(HEADER_SIZE)), 0x18);
}

/** Total encoded byte size of an undo record with `count` sectors, before allocating it. */
function undoByteLength(meta: UndoMeta, count: number, hasPlain: boolean): number {
  const versionLen = Buffer.byteLength(meta.version, "latin1");
  const settingsLen = Buffer.byteLength(meta.settings, "latin1");
  const metaLen = align(4 + versionLen + settingsLen, 4) + (hasPlain ? 12 : 0);
  const dataAt = align(HEADER_SIZE + metaLen + count * 8, SECTOR_SIZE);
  return dataAt + count * SECTOR_SIZE;
}

/** The record's bytes without their hash, and where its table and its sectors start. */
function layOutUndo(record: UndoRecord): { bytes: Buffer; tableAt: number; dataAt: number } {
  const count = record.entries.length;
  if (record.originals.length !== count * SECTOR_SIZE) {
    throw new Error(`undo record: ${count} sectors but ${record.originals.length} bytes of them`);
  }
  let meta = metaBytes(record);
  if (record.plain) {
    const plain = Buffer.alloc(12);
    plain.writeUInt32LE(record.plain.start, 0);
    plain.writeUInt32LE(record.plain.end, 4);
    plain.writeUInt32LE(REGIONS.indexOf(record.plain.region), 8);
    meta = Buffer.concat([meta, plain]);
  }
  const tableAt = HEADER_SIZE + meta.length;
  const dataAt = align(tableAt + count * 8, SECTOR_SIZE);
  const out = Buffer.alloc(dataAt + record.originals.length);
  out.write(MAGIC, 0, "latin1");
  out.writeUInt32LE(record.plain ? 2 : 1, 0x08);
  out.writeUInt32LE(record.originalBytes, 0x0c);
  out.writeUInt32LE(record.patchedSectors, 0x10);
  out.writeUInt32LE(count, 0x14);
  meta.copy(out, HEADER_SIZE);
  record.entries.forEach(({ sector, hash }, i) => {
    out.writeUInt32LE(sector, tableAt + i * 8);
    out.writeUInt32LE(hash, tableAt + i * 8 + 4);
  });
  record.originals.copy(out, dataAt);
  return { bytes: out, tableAt, dataAt };
}

/** Reads a record's bytes; throws `UndoError` if they aren't one Whetstone can read. */
export function decodeUndo(bytes: Buffer): UndoRecord {
  if (bytes.length < HEADER_SIZE || bytes.toString("latin1", 0, 8) !== MAGIC) {
    throw new UndoError("not a Whetstone undo record");
  }
  const format = bytes.readUInt32LE(0x08);
  if (format > FORMAT) {
    throw new NewerUndoError(`undo record format ${format} is newer than this Whetstone reads`);
  }
  if (format < 1) throw new UndoError("not a Whetstone undo record");
  if (fnv1a(bytes.subarray(HEADER_SIZE)) !== bytes.readUInt32LE(0x18)) {
    throw new UndoError("the undo record is damaged");
  }
  const originalBytes = bytes.readUInt32LE(0x0c);
  const patchedSectors = bytes.readUInt32LE(0x10);
  const count = bytes.readUInt32LE(0x14);
  const short = () => new UndoError("the undo record is the wrong size");
  // Every length is checked before it's read: a record that hashes right can
  // still be cut short or claim too much.
  let at = HEADER_SIZE;
  if (at + 2 > bytes.length) throw short();
  const versionLength = bytes.readUInt16LE(at);
  if (at + 2 + versionLength + 2 > bytes.length) throw short();
  const version = bytes.toString("latin1", at + 2, at + 2 + versionLength);
  at += 2 + versionLength;
  const settingsLength = bytes.readUInt16LE(at);
  if (at + 2 + settingsLength > bytes.length) throw short();
  const settings = bytes.toString("latin1", at + 2, at + 2 + settingsLength);
  at = HEADER_SIZE + align(4 + versionLength + settingsLength, 4);
  let plain: PlainDataBin | null = null;
  if (format >= 2) {
    if (at + 12 > bytes.length) throw short();
    const region = REGIONS[bytes.readUInt32LE(at + 8)];
    plain = { start: bytes.readUInt32LE(at), end: bytes.readUInt32LE(at + 4), region: region! };
    if (!region || plain.end <= plain.start) {
      throw new UndoError("the undo record's plain DATA.BIN doesn't make sense");
    }
    at += 12;
  }
  const dataAt = align(at + count * 8, SECTOR_SIZE);
  if (bytes.length !== dataAt + count * SECTOR_SIZE) throw short();
  const entries: UndoRecord["entries"] = [];
  for (let i = 0; i < count; i++) {
    entries.push({
      sector: bytes.readUInt32LE(at + i * 8),
      hash: bytes.readUInt32LE(at + i * 8 + 4),
    });
  }
  return {
    version,
    settings,
    originalBytes,
    patchedSectors,
    entries,
    originals: bytes.subarray(dataAt),
    plain,
  };
}

/** A disc's undo record, or null when it has none. Throws `UndoError` for one it can't read. */
export function readUndo(iso: Iso9660Reader): UndoRecord | null {
  let size: number;
  try {
    size = iso.stat(UNDO_ISO_PATH).size;
  } catch (error) {
    // Only a disc without the file has no record; a directory that can't be
    // read is a damaged disc, and saying "no record" would blame the wrong thing.
    if ((error as Error).message.startsWith("Path not found")) return null;
    throw new UndoError(`its files can't be read: ${(error as Error).message}`);
  }
  if (size > MAX_UNDO_BYTES) {
    throw new UndoError(`its undo record is too large: ${size} bytes, over ${MAX_UNDO_BYTES}`);
  }
  let bytes: Buffer;
  try {
    bytes = iso.readFile(UNDO_ISO_PATH);
  } catch {
    // Past the end of the file, most often: a copy or download that was cut short.
    throw new UndoError("its undo record runs past the end of the disc, which may be cut short");
  }
  return decodeUndo(bytes);
}

/**
 * Adds the undo record to a finished image: the last write of a run, after
 * every other. Throws if any sector of the original was written that the
 * record doesn't hold. Returns why there's no record when the root
 * directory has no room for one: the disc is still made, and can't be
 * updated later. `region` is the disc's, which a DATA.BIN stored plain
 * (the overlay's transformed range) needs.
 */
export function writeUndo(image: PatchableImage, meta: UndoMeta, region?: Region): string | null {
  const overlay = image.source;
  let plain: PlainDataBin | null = null;
  if (overlay.transformed) {
    if (!region) throw new Error("undo record: a plain DATA.BIN needs the disc's region");
    const { start, end } = overlay.transformed;
    plain = { start: start / SECTOR_SIZE, end: end / SECTOR_SIZE, region };
  }
  const original = overlay.original;
  const originalSectors = Math.ceil(original.totalBytes / SECTOR_SIZE);
  const inOriginal = (sectors: number[]) => sectors.filter((s) => s < originalSectors);

  // The record's own write changes the volume size and the root directory.
  const pvd = overlay.read(PVD_SECTOR * SECTOR_SIZE, SECTOR_SIZE);
  const rootLba = pvd.readUInt32LE(PVD_ROOT_LBA);
  const rootSectors = Math.ceil(pvd.readUInt32LE(PVD_ROOT_SIZE) / SECTOR_SIZE);
  checkDirSectors("/", rootSectors);
  const held = new Set(inOriginal(overlay.changedSectorIndexes()));
  held.add(PVD_SECTOR);
  for (let s = 0; s < rootSectors; s++) held.add(rootLba + s);
  const sectors = [...held].filter((s) => s < originalSectors).sort((a, b) => a - b);
  const plannedBytes = undoByteLength(meta, sectors.length, plain !== null);
  if (plannedBytes > MAX_UNDO_BYTES) {
    return `No undo record: it would be ${plannedBytes} bytes, over the ${MAX_UNDO_BYTES} one can be, so this disc can't be updated later. Keep your original.`;
  }

  // A run of consecutive sectors in one read: the web app's reads are slow
  // one by one, and a run holds thousands of sectors.
  const originals = Buffer.alloc(sectors.length * SECTOR_SIZE);
  for (let first = 0; first < sectors.length;) {
    let end = first + 1;
    while (end < sectors.length && sectors[end] === sectors[end - 1]! + 1) end++;
    const start = sectors[first]! * SECTOR_SIZE;
    const n = Math.min((end - first) * SECTOR_SIZE, original.totalBytes - start);
    original.read(start, n).copy(originals, first * SECTOR_SIZE);
    first = end;
  }
  const record: UndoRecord = {
    ...meta,
    originalBytes: original.totalBytes,
    patchedSectors: 0,
    entries: sectors.map((sector) => ({ sector, hash: 0 })),
    originals,
    plain,
  };
  const { bytes, tableAt, dataAt } = layOutUndo(record);
  const originalEnd = originalSectors * SECTOR_SIZE;
  const from = originalEnd + align(overlay.totalBytes - originalEnd, UNDO_STEP);
  // Written once to place it; then what's before its sectors again, with the
  // patched size and the hashes, which only then are final.
  try {
    image.writeFile(UNDO_ISO_PATH, bytes, from);
  } catch (error) {
    // `writeFile` writes nothing until it knows the directory has room.
    if (!/has no room for/.test((error as Error).message)) throw error;
    return "No undo record: the disc's root directory has no room for it, so this disc can't be updated later. Keep your original.";
  }
  const missed = inOriginal(overlay.changedSectorIndexes()).filter((s) => !held.has(s));
  if (missed.length) {
    throw new Error(`undo record: sectors ${missed.join(", ")} were written but not held`);
  }
  bytes.writeUInt32LE(Math.ceil(overlay.totalBytes / SECTOR_SIZE), 0x10);
  sectors.forEach((sector, i) => {
    const hash = sectorHash(overlay.read(sector * SECTOR_SIZE, SECTOR_SIZE));
    bytes.writeUInt32LE(hash, tableAt + i * 8 + 4);
  });
  sealUndo(bytes);
  image.writeInFile(image.stat(UNDO_ISO_PATH), 0, bytes.subarray(0, dataAt));
  return null;
}

/**
 * A disc Whetstone made, read as the original it was made from. Checks the
 * disc first: throws `UndoError` if any sector the record restores isn't as
 * Whetstone left it.
 */
export class RestoredSource implements FreshSource {
  readonly readsFresh = true;
  private readonly held = new Map<number, number>();
  /** DATA.BIN, stored plain on the patched disc: read back through its cipher. */
  private readonly encrypted: TransformedRange | null = null;
  readonly totalBytes: number;

  constructor(
    private readonly file: FreshSource,
    private readonly record: UndoRecord,
  ) {
    if (file.totalBytes !== record.patchedSectors * SECTOR_SIZE) {
      throw new UndoError("this disc isn't the size Whetstone made it");
    }
    const originalSectors = Math.ceil(record.originalBytes / SECTOR_SIZE);
    if (originalSectors > record.patchedSectors) {
      throw new UndoError("the undo record's sizes don't fit together");
    }
    const { entries } = record;
    // Read a run of consecutive sectors at once: the web app's reads are slow one by one.
    for (let first = 0; first < entries.length;) {
      let end = first + 1;
      while (end < entries.length && entries[end]!.sector === entries[end - 1]!.sector + 1) end++;
      const run = entries.slice(first, end);
      if (run.some(({ sector }) => sector >= originalSectors)) {
        throw new UndoError("the undo record holds a sector past the original's end");
      }
      const bytes = file.read(run[0]!.sector * SECTOR_SIZE, run.length * SECTOR_SIZE);
      run.forEach(({ sector, hash }, k) => {
        const at = k * SECTOR_SIZE;
        if (sectorHash(bytes.subarray(at, at + SECTOR_SIZE)) !== hash) {
          throw new UndoError("this disc was changed after Whetstone made it");
        }
        this.held.set(sector, first + k);
      });
      first = end;
    }
    this.totalBytes = record.originalBytes;
    if (record.plain) this.encrypted = this.cipherRange(record.plain, originalSectors);
  }

  /** The range of the patched disc that `plain` says is DATA.BIN stored plain, with its cipher put back. */
  private cipherRange(plain: PlainDataBin, originalSectors: number): TransformedRange {
    if (plain.end > originalSectors) {
      throw new UndoError("the undo record's plain DATA.BIN runs past the original's end");
    }
    const start = plain.start * SECTOR_SIZE;
    const end = plain.end * SECTOR_SIZE;
    // The table of contents is read as the patched disc has it, where it
    // isn't held (a run that wrote over it holds its original).
    const starts = plainStarts((o, n) => this.file.read(start + o, n), end - start);
    if (!starts)
      throw new UndoError("this disc's DATA.BIN isn't stored plain as its undo record says");
    const cipher = new DataBinCipher(starts, plain.region);
    return {
      start,
      end,
      transform: (bytes, offset) => cipher.encrypt(bytes, offset - start),
      transformInPlace: (bytes, offset) => cipher.encryptInPlace(bytes, offset - start),
      id: RESTORED_CIPHER,
    };
  }

  read(offset: number, length: number): Buffer {
    if (offset < 0 || length < 0 || offset + length > this.totalBytes) {
      throw new RangeError(`RestoredSource: read past the end at 0x${offset.toString(16)}`);
    }
    const out = Buffer.alloc(length);
    for (const part of this.resolve(offset, offset + length)) {
      let data: Buffer;
      if (part.kind === "data") data = part.data;
      else if (part.kind === "original") data = this.file.read(part.start, part.end - part.start);
      else data = readTransformed(this.file, part, part.start, part.end);
      data.copy(out, part.offset - offset);
    }
    return out;
  }

  /** Whether the patched disc has DATA.BIN stored plain, off the cipher the original has it on. */
  get storedPlain(): boolean {
    return this.encrypted !== null;
  }

  /**
   * A range of the original as pieces: ranges of the patched file where it
   * still has the original's bytes, the record's bytes where it doesn't,
   * and ranges of the patched file put back on the cipher where DATA.BIN is
   * stored plain. Each piece's `offset` is where it starts in the original.
   */
  private resolve(start: number, end: number): (ImageSegment & { offset: number })[] {
    const out: (ImageSegment & { offset: number })[] = [];
    let at = start;
    while (at < end) {
      const sector = Math.floor(at / SECTOR_SIZE);
      const index = this.held.get(sector);
      if (index !== undefined) {
        const from = at - sector * SECTOR_SIZE;
        const n = Math.min(SECTOR_SIZE - from, end - at);
        const base = index * SECTOR_SIZE + from;
        out.push({
          kind: "data",
          data: this.record.originals.subarray(base, base + n),
          offset: at,
        });
        at += n;
        continue;
      }
      // Pieces end where DATA.BIN stored plain starts or ends.
      const range = this.encrypted;
      const inRange = !!range && at >= range.start && at < range.end;
      const limit = !range
        ? end
        : inRange
          ? Math.min(end, range.end)
          : at < range.start
            ? Math.min(end, range.start)
            : end;
      let stop = (sector + 1) * SECTOR_SIZE;
      while (stop < limit && !this.held.has(stop / SECTOR_SIZE)) stop += SECTOR_SIZE;
      stop = Math.min(stop, limit);
      const last = out.at(-1);
      if (inRange) {
        if (last?.kind === "transformed" && last.end === at) last.end = stop;
        else out.push({ kind: "transformed", ...range, start: at, end: stop, offset: at });
      } else if (last?.kind === "original" && last.end === at) last.end = stop;
      else out.push({ kind: "original", start: at, end: stop, offset: at });
      at = stop;
    }
    return out;
  }

  /**
   * A finished image's segments over this source, as segments over the
   * patched file: what the web app assembles from the player's file.
   */
  resolveSegments(segments: ImageSegment[]): ImageSegment[] {
    const out: ImageSegment[] = [];
    for (const segment of segments) {
      if (segment.kind === "data") {
        out.push(segment);
        continue;
      }
      for (const { offset, ...part } of this.resolve(segment.start, segment.end)) {
        if (segment.kind === "original") {
          out.push(part.kind === "data" ? { kind: "data", data: Buffer.from(part.data) } : part);
        } else if (part.kind === "data") {
          // A held sector, taken through the new run's transform (whole sectors).
          out.push({ kind: "data", data: segment.transform(part.data, offset) });
        } else if (part.kind === "transformed" && segment.cancels === part.id) {
          // DATA.BIN, plain on the patched disc and plain again: its own bytes.
          out.push({ kind: "original", start: part.start, end: part.end });
        } else if (part.kind === "original") {
          // The same offsets in the patched file, so the same transform.
          out.push({ ...segment, start: part.start, end: part.end });
        } else {
          const outer = segment.transform;
          const inner = part.transform;
          out.push({
            kind: "transformed",
            start: part.start,
            end: part.end,
            transform: (bytes, offset) => outer(inner(bytes, offset), offset),
          });
        }
      }
    }
    return out;
  }

  close(): void {
    this.file.close();
  }
}

/** What opening a disc for patching found: the disc to patch, and who made it before. */
export interface OpenedDisc {
  /** The disc to patch: the original, restored when the disc was Whetstone's. */
  source: RandomAccessSource;
  restored: RestoredSource | null;
  previous: UndoMeta | null;
}

/**
 * Opens a disc for patching: an original as it is, a Whetstone disc with an
 * undo record as the original it was made from. Throws `UndoError` for a
 * record that can't be read or doesn't match the disc.
 */
export function openForPatching(file: RandomAccessSource, iso: Iso9660Reader): OpenedDisc {
  const record = readUndo(iso);
  if (!record) return { source: file, restored: null, previous: null };
  const restored = new RestoredSource(file, record);
  return {
    source: restored,
    restored,
    previous: { version: record.version, settings: record.settings },
  };
}
