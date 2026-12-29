/**
 * The output disc image, patched in memory over the user's file
 * (`OverlaySource`), which is never written to.
 *
 * Files are rewritten where they are when they still fit in their sectors.
 * A file that has grown is moved to the end of the image, and its
 * directory record and the volume size are updated. Nothing else in the
 * image moves, so the ISO never needs a full rebuild. The one other record
 * rewritten is an empty file's that points past the image's end (FUComplete's
 * update files), repointed at sector 0 (`repointEmptyFilesOutside`).
 */
import { Iso9660Reader, type DirEntry } from "mhfu-extract/src/container/iso9660.js";
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";

export const SECTOR_SIZE = 2048;
const PVD_OFFSET = 16 * SECTOR_SIZE;
/** Volume space size (sectors), both-endian u32, in the primary volume descriptor. */
const PVD_VOLUME_SIZE = 80;
/** Directory record fields, both-endian u32: extent LBA and data length. */
const RECORD_LBA = 2;
const RECORD_SIZE = 10;
/** A directory record's fixed fields and a one-character name, the shortest there is. */
const MIN_RECORD_BYTES = 34;
/** The most sectors a directory written to can take (512 KB; the discs' roots take one). */
export const MAX_DIR_SECTORS = 256;
/** How deep folders can go: the discs' go three deep, and ISO 9660 allows eight. */
export const MAX_DIR_DEPTH = 32;
/** A file whose record shape `writeFile` copies into a directory with none. */
const TEMPLATE_PATH = "/PSP_GAME/PARAM.SFO";

/** Rewrites whole sectors of an image: `bytes` start `offset` bytes into it. Returns new bytes. */
export type SectorTransform = (bytes: Buffer, offset: number) => Buffer;

/**
 * A source that says its `read` always gives new bytes, which nothing else
 * holds or will be given: those can be written over. One that may give a
 * view of bytes it keeps leaves `readsFresh` out.
 */
export interface FreshSource extends RandomAccessSource {
  readonly readsFresh?: boolean;
}

/** A whole-sector range of an image, read through a transform (DATA.BIN taken off its cipher). */
export interface TransformedRange {
  start: number;
  end: number;
  transform: SectorTransform;
  /** The same as `transform`, written over the bytes given: for ones nothing else holds. */
  transformInPlace?: (bytes: Buffer, offset: number) => void;
  /** Names the transform, for `cancels`. */
  id?: string;
  /** The `id` of a transform this one undoes: the two in turn give the bytes they started from. */
  cancels?: string;
}

/**
 * One piece of a finished image: a byte range of the original, new bytes, or
 * a whole-sector range of the original put through `transform` (made as it's
 * read, so a plain DATA.BIN is never held in memory whole).
 */
export type ImageSegment =
  | { kind: "original"; start: number; end: number }
  | { kind: "data"; data: Buffer }
  | ({ kind: "transformed" } & TransformedRange);

/** How many bytes a segment adds to the image. */
export function segmentLength(segment: ImageSegment): number {
  return segment.kind === "data" ? segment.data.length : segment.end - segment.start;
}

/**
 * Bytes `[from, from + length)` of a segment, counted from its start: read
 * from `original` (the source its ranges are of) or its own data. Never a
 * view of `original`'s bytes that a caller could write through: a
 * transformed range is new bytes, an original range is what `read` gives.
 */
export function readSegment(
  segment: ImageSegment,
  original: FreshSource,
  from: number,
  length: number,
): Buffer {
  if (segment.kind === "data") return segment.data.subarray(from, from + length);
  const start = segment.start + from;
  if (segment.kind === "original") return original.read(start, length);
  return readTransformed(original, segment, start, start + length);
}

/**
 * Bytes `[start, end)` of `source`, inside `range`, put through its
 * transform: the whole sectors around them are read and transformed, and
 * the bytes asked for are cut out.
 */
export function readTransformed(
  source: FreshSource,
  range: TransformedRange,
  start: number,
  end: number,
): Buffer {
  if (start < range.start || end > range.end) {
    throw new RangeError(`read of 0x${start.toString(16)} is outside the transformed range`);
  }
  const first = Math.floor(start / SECTOR_SIZE) * SECTOR_SIZE;
  const last = Math.ceil(end / SECTOR_SIZE) * SECTOR_SIZE;
  let bytes = source.read(first, last - first);
  if (source.readsFresh && range.transformInPlace) range.transformInPlace(bytes, first);
  else bytes = range.transform(bytes, first);
  return bytes.subarray(start - first, end - first);
}

/**
 * Writes kept in memory over a read-only source: a 2 KB sector is copied in
 * the first time it's written. `segments()` describes the finished image as
 * ranges of the original plus the changed sectors, so it can be assembled
 * (for a download, say) without copying the original.
 */
export class OverlaySource implements FreshSource {
  readonly readsFresh = true;
  private readonly sectors = new Map<number, Buffer>();
  private size: number;
  private transformedRange: TransformedRange | null = null;

  constructor(private readonly base: RandomAccessSource) {
    this.size = base.totalBytes;
  }

  get totalBytes(): number {
    return this.size;
  }

  /** The source the writes are kept over, as it was. */
  get original(): RandomAccessSource {
    return this.base;
  }

  /**
   * Has whole sectors `[start, end)` of the original read through
   * `transform` wherever they aren't written over: how DATA.BIN is stored
   * plain. Writes there are of the finished bytes, as anywhere else. One
   * range at most.
   */
  transformOriginal(range: TransformedRange): void {
    if (this.transformedRange) throw new Error("OverlaySource: one transformed range at most");
    if (range.start % SECTOR_SIZE || range.end % SECTOR_SIZE || range.end > this.base.totalBytes) {
      throw new RangeError("OverlaySource: a transformed range is whole sectors of the original");
    }
    this.transformedRange = range;
  }

  /** The range `transformOriginal` set, if any. */
  get transformed(): TransformedRange | null {
    return this.transformedRange;
  }

  /** Bytes `[start, end)` of the original, transformed where the range says. */
  private readBase(start: number, end: number): Buffer {
    const range = this.transformedRange;
    if (!range || end <= range.start || start >= range.end)
      return this.base.read(start, end - start);
    const parts: Buffer[] = [];
    if (start < range.start) parts.push(this.base.read(start, range.start - start));
    const from = Math.max(start, range.start);
    const to = Math.min(end, range.end);
    parts.push(readTransformed(this.base, range, from, to));
    if (end > range.end) parts.push(this.base.read(range.end, end - range.end));
    return parts.length === 1 ? parts[0]! : Buffer.concat(parts);
  }

  /** The sectors written so far, in order. */
  changedSectorIndexes(): number[] {
    return [...this.sectors.keys()].sort((a, b) => a - b);
  }

  private baseSector(index: number): Buffer {
    const sector = Buffer.alloc(SECTOR_SIZE);
    const start = index * SECTOR_SIZE;
    const end = Math.min(start + SECTOR_SIZE, this.base.totalBytes);
    if (end > start) this.readBase(start, end).copy(sector);
    return sector;
  }

  read(offset: number, length: number): Buffer {
    if (offset < 0 || offset + length > this.size) {
      throw new RangeError(`OverlaySource: read past the end at 0x${offset.toString(16)}`);
    }
    const out = Buffer.alloc(length);
    let done = 0;
    while (done < length) {
      const at = offset + done;
      const index = Math.floor(at / SECTOR_SIZE);
      const changed = this.sectors.get(index);
      if (changed) {
        const from = at - index * SECTOR_SIZE;
        const n = Math.min(SECTOR_SIZE - from, length - done);
        changed.copy(out, done, from, from + n);
        done += n;
        continue;
      }
      // A run of unchanged sectors: one read from the original.
      let end = (index + 1) * SECTOR_SIZE;
      while (end < offset + length && !this.sectors.has(end / SECTOR_SIZE)) end += SECTOR_SIZE;
      const n = Math.min(end, offset + length) - at;
      const fromBase = Math.min(n, Math.max(0, this.base.totalBytes - at));
      if (fromBase > 0) this.readBase(at, at + fromBase).copy(out, done);
      done += n;
    }
    return out;
  }

  write(offset: number, data: Buffer): void {
    let done = 0;
    while (done < data.length) {
      const at = offset + done;
      const index = Math.floor(at / SECTOR_SIZE);
      const from = at - index * SECTOR_SIZE;
      const n = Math.min(SECTOR_SIZE - from, data.length - done);
      let sector = this.sectors.get(index);
      if (!sector) {
        sector =
          from === 0 && n === SECTOR_SIZE
            ? Buffer.allocUnsafe(SECTOR_SIZE)
            : this.baseSector(index);
        this.sectors.set(index, sector);
      }
      data.copy(sector, from, done, done + n);
      done += n;
    }
    this.size = Math.max(this.size, offset + data.length);
  }

  truncate(length: number): void {
    this.size = length;
    for (const index of [...this.sectors.keys()]) {
      if (index * SECTOR_SIZE >= length) this.sectors.delete(index);
    }
  }

  /** The finished image, in order: original ranges and changed bytes. */
  segments(): ImageSegment[] {
    const out: ImageSegment[] = [];
    const range = this.transformedRange;
    // A range of the original, split where it's transformed.
    const pushOriginal = (start: number, end: number) => {
      if (!range || end <= range.start || start >= range.end) {
        out.push({ kind: "original", start, end });
        return;
      }
      if (start < range.start) out.push({ kind: "original", start, end: range.start });
      out.push({
        kind: "transformed",
        ...range,
        start: Math.max(start, range.start),
        end: Math.min(end, range.end),
      });
      if (end > range.end) out.push({ kind: "original", start: range.end, end });
    };
    const sectorCount = Math.ceil(this.size / SECTOR_SIZE);
    const pushGap = (fromSector: number, toSector: number) => {
      if (toSector <= fromSector) return;
      const start = fromSector * SECTOR_SIZE;
      const end = Math.min(toSector * SECTOR_SIZE, this.size);
      const baseEnd = Math.min(end, this.base.totalBytes);
      if (baseEnd > start) pushOriginal(start, baseEnd);
      // Past the original's end (only after a move to the end): zeros.
      if (end > Math.max(start, baseEnd)) {
        out.push({ kind: "data", data: Buffer.alloc(end - Math.max(start, baseEnd)) });
      }
    };
    const keys = [...this.sectors.keys()].filter((k) => k < sectorCount).sort((a, b) => a - b);
    let cursor = 0;
    let idx = 0;
    while (idx < keys.length) {
      const startSector = keys[idx]!;
      pushGap(cursor, startSector);
      const run: Buffer[] = [this.sectors.get(startSector)!];
      let endSector = startSector + 1;
      idx++;
      while (idx < keys.length && keys[idx] === endSector) {
        run.push(this.sectors.get(endSector)!);
        endSector++;
        idx++;
      }
      const start = startSector * SECTOR_SIZE;
      const data = run.length === 1 ? run[0]! : Buffer.concat(run);
      out.push({
        kind: "data",
        data: data.subarray(0, Math.min(data.length, this.size - start)),
      });
      cursor = endSector;
    }
    pushGap(cursor, sectorCount);
    return out;
  }

  /** How many sectors are held in memory. */
  get changedSectors(): number {
    return this.sectors.size;
  }

  close(): void {
    this.base.close();
  }
}

function writeBothEndian32(buf: Buffer, offset: number, value: number): void {
  buf.writeUInt32LE(value, offset);
  buf.writeUInt32BE(value, offset + 4);
}

/** Throws unless `record`, cut at its sector's end, is as long as it says and holds its whole name. */
function checkRecord(record: Buffer, path: string): void {
  if (
    record.length < MIN_RECORD_BYTES ||
    record.length !== record[0] ||
    33 + record[32]! > record.length
  ) {
    throw new Error(`${path} has a damaged directory record`);
  }
}

/** Throws for a directory larger than any real one, before it's read or held. */
export function checkDirSectors(path: string, sectors: number): void {
  if (sectors > MAX_DIR_SECTORS) {
    throw new Error(
      `${path} takes ${sectors} sectors; a directory takes at most ${MAX_DIR_SECTORS}`,
    );
  }
}

export interface ReplaceResult {
  path: string;
  moved: boolean;
  lba: number;
  size: number;
}

export class PatchableImage {
  readonly iso: Iso9660Reader;

  constructor(private readonly file: OverlaySource) {
    this.iso = new Iso9660Reader(file);
  }

  get source(): OverlaySource {
    return this.file;
  }

  stat(path: string): DirEntry {
    return this.iso.stat(path);
  }

  /** Overwrites bytes inside an existing file, which must not grow past its end. */
  writeInFile(entry: DirEntry, offsetInFile: number, data: Buffer): void {
    if (offsetInFile < 0 || offsetInFile + data.length > entry.size) {
      throw new RangeError(
        `write of ${data.length} bytes at 0x${offsetInFile.toString(16)} is outside ${entry.name} (${entry.size} bytes)`,
      );
    }
    this.file.write(entry.lba * SECTOR_SIZE + offsetInFile, data);
  }

  /** Replaces a whole file's contents, moving it to the end of the image if it no longer fits. */
  replaceFile(path: string, data: Buffer): ReplaceResult {
    const entry = this.stat(path);
    if (entry.isDirectory) throw new Error(`${path} is a directory`);
    const allocated = Math.ceil(entry.size / SECTOR_SIZE) * SECTOR_SIZE;
    let lba = entry.lba;
    let moved = false;
    if (data.length <= allocated) {
      // Zero the rest of the old extent so no stale bytes are left behind.
      const extent = Buffer.alloc(allocated);
      data.copy(extent);
      this.file.write(entry.lba * SECTOR_SIZE, extent);
    } else {
      const end = Math.ceil(this.file.totalBytes / SECTOR_SIZE) * SECTOR_SIZE;
      lba = end / SECTOR_SIZE;
      const padded = Buffer.alloc(Math.ceil(data.length / SECTOR_SIZE) * SECTOR_SIZE);
      data.copy(padded);
      this.file.write(end, padded);
      moved = true;
      this.setVolumeSize((end + padded.length) / SECTOR_SIZE);
    }

    const record = this.file.read(entry.recordOffset, 18);
    writeBothEndian32(record, RECORD_LBA, lba);
    writeBothEndian32(record, RECORD_SIZE, data.length);
    this.file.write(entry.recordOffset, record);
    return { path, moved, lba, size: data.length };
  }

  /**
   * Writes a file at `path`: replaces it if it's there, otherwise appends
   * its data to the end of the image and adds a record for it to its
   * directory, which must have room in the sectors it already has. Records
   * stay sorted by name, as ISO 9660 wants. A new file's data goes no
   * earlier than `from`, a byte offset; what that leaves empty is zeros.
   */
  writeFile(path: string, data: Buffer, from = 0): ReplaceResult {
    const slash = path.lastIndexOf("/");
    const dirPath = slash <= 0 ? "/" : path.slice(0, slash);
    const name = path.slice(slash + 1).toUpperCase();
    if (!/^[A-Z0-9_]{1,8}\.[A-Z0-9_]{0,3}$/.test(name)) {
      throw new Error(`${name} isn't an 8.3 name`);
    }
    const dir = dirPath === "/" ? this.rootDirectory() : this.stat(dirPath);
    if (!dir.isDirectory) throw new Error(`${dirPath} isn't a directory`);

    // Read every record of the directory, sector by sector.
    const sectors = Math.ceil(dir.size / SECTOR_SIZE);
    checkDirSectors(dirPath, sectors);
    const extent = this.file.read(dir.lba * SECTOR_SIZE, sectors * SECTOR_SIZE);
    const records: Buffer[] = [];
    for (let s = 0; s < sectors; s++) {
      let at = s * SECTOR_SIZE;
      while (at < (s + 1) * SECTOR_SIZE && extent[at]! > 0) {
        const record = extent.subarray(at, Math.min(at + extent[at]!, (s + 1) * SECTOR_SIZE));
        checkRecord(record, dirPath);
        records.push(Buffer.from(record));
        at += record.length;
      }
    }
    const nameOf = (r: Buffer) => r.toString("latin1", 33, 33 + r[32]!);
    if (records.some((r) => nameOf(r).replace(/;1$/, "").toUpperCase() === name)) {
      return this.replaceFile(path, data);
    }
    // A directory with no file of its own (a root holding only PSP_GAME)
    // borrows PARAM.SFO's, which every UMD game has.
    const fileRecord = records.find((r) => (r[25]! & 0x02) === 0) ?? this.recordOf(TEMPLATE_PATH);

    // The data goes at the end of the image; nothing is written until the
    // directory is known to have room for its record.
    const end = Math.ceil(Math.max(this.file.totalBytes, from) / SECTOR_SIZE) * SECTOR_SIZE;
    // An empty file has no sectors, so the image doesn't grow: sector 0 keeps
    // its record inside the image (repointEmptyFilesOutside).
    const lba = data.length === 0 ? 0 : end / SECTOR_SIZE;

    // Shaped like the directory's other files: UMD images name files without
    // the ";1" version (and PPSSPP matches names exactly), and give each an
    // XA system-use field after the name, both copied here.
    const copyName = fileRecord.toString("latin1", 33, 33 + fileRecord[32]!);
    const identifier = Buffer.from(copyName.includes(";") ? `${name};1` : name, "latin1");
    const nameEnd = (n: number) => 33 + n + ((33 + n) % 2);
    const systemUse = fileRecord.subarray(nameEnd(fileRecord[32]!), fileRecord[0]!);
    const length = nameEnd(identifier.length) + systemUse.length;
    const record = Buffer.alloc(length);
    record[0] = length;
    writeBothEndian32(record, RECORD_LBA, lba);
    writeBothEndian32(record, RECORD_SIZE, data.length);
    fileRecord.copy(record, 18, 18, 25); // recording date
    record.writeUInt16LE(1, 28); // volume sequence number, both-endian
    record.writeUInt16BE(1, 30);
    record[32] = identifier.length;
    identifier.copy(record, 33);
    systemUse.copy(record, nameEnd(identifier.length));

    // "." and ".." first, then by name.
    const [self, parent, ...rest] = records;
    if (!self || !parent) throw new Error(`${dirPath} is missing its "." and ".." records`);
    rest.push(record);
    rest.sort((x, y) => (nameOf(x) < nameOf(y) ? -1 : nameOf(x) > nameOf(y) ? 1 : 0));
    const packed = Buffer.alloc(sectors * SECTOR_SIZE);
    let at = 0;
    for (const r of [self, parent, ...rest]) {
      const sectorEnd = Math.floor(at / SECTOR_SIZE) * SECTOR_SIZE + SECTOR_SIZE;
      if (at + r.length > sectorEnd) at = sectorEnd; // records don't cross sectors
      if (at + r.length > packed.length) throw new Error(`${dirPath} has no room for ${name}`);
      r.copy(packed, at);
      at += r.length;
    }
    const padded = Buffer.alloc(Math.ceil(data.length / SECTOR_SIZE) * SECTOR_SIZE);
    data.copy(padded);
    this.file.write(end, padded);
    this.setVolumeSize((end + padded.length) / SECTOR_SIZE);
    this.file.write(dir.lba * SECTOR_SIZE, packed);
    return { path, moved: true, lba, size: data.length };
  }

  /**
   * Points every empty file whose record starts past the end of the image
   * at sector 0, and returns their paths. FUComplete's discs blank the
   * update's files this way (`/PSP_GAME/SYSDIR/UPDATE/*`, sector
   * 0xFFFFFFF0 on), and PPSSPP since late 2026 warns "ISO corrupt" for a
   * file outside the image, even an empty one. An empty file has no data,
   * so where it points reads nothing either way. A directory that is
   * itself outside the image can't be read or moved: it's left as it is
   * and returned in `skipped`, so PPSSPP still warns about it. A damaged
   * disc's folders can hold each other: each is walked once.
   */
  repointEmptyFilesOutside(): { repointed: string[]; skipped: string[] } {
    const sectors = Math.floor(this.file.totalBytes / SECTOR_SIZE);
    const fixed: string[] = [];
    const skipped: string[] = [];
    const walked = new Set([this.rootDirectory().lba]);
    const walk = (dir: string, depth: number) => {
      if (depth > MAX_DIR_DEPTH) {
        throw new Error(`the disc's folders go more than ${MAX_DIR_DEPTH} deep`);
      }
      for (const entry of this.iso.list(dir)) {
        const path = `${dir === "/" ? "" : dir}/${entry.name}`;
        if (entry.isDirectory) {
          if (entry.lba + Math.ceil(entry.size / SECTOR_SIZE) > sectors) skipped.push(path);
          else if (!walked.has(entry.lba)) {
            walked.add(entry.lba);
            walk(path, depth + 1);
          }
        } else if (entry.size === 0 && entry.lba >= sectors) {
          this.file.write(entry.recordOffset + RECORD_LBA, Buffer.alloc(8)); // both-endian 0
          fixed.push(path);
        }
      }
    };
    walk("/", 0);
    return { repointed: fixed, skipped };
  }

  /** A file's directory record, as it is on the image. */
  private recordOf(path: string): Buffer {
    const entry = this.stat(path);
    const length = this.file.read(entry.recordOffset, 1)[0]!;
    const maxInSector = SECTOR_SIZE - (entry.recordOffset % SECTOR_SIZE);
    const record = Buffer.from(this.file.read(entry.recordOffset, Math.min(length, maxInSector)));
    checkRecord(record, path);
    return record;
  }

  private rootDirectory(): DirEntry {
    const pvd = this.file.read(PVD_OFFSET, SECTOR_SIZE);
    return {
      name: "",
      isDirectory: true,
      lba: pvd.readUInt32LE(156 + RECORD_LBA),
      size: pvd.readUInt32LE(156 + RECORD_SIZE),
      recordOffset: PVD_OFFSET + 156,
    };
  }

  private setVolumeSize(sectors: number): void {
    const field = Buffer.alloc(8);
    writeBothEndian32(field, 0, sectors);
    this.file.write(PVD_OFFSET + PVD_VOLUME_SIZE, field);
    this.file.truncate(sectors * SECTOR_SIZE);
  }

  close(): void {
    this.file.close();
  }
}
