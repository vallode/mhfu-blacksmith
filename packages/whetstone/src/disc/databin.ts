/**
 * Random access to the files inside `DATA.BIN`, and re-encrypting edited
 * ones in place.
 *
 * The extractor's `unpackDataBin` decrypts every file at once. Here only the
 * table of contents is read up front, and each file is decrypted when asked
 * for, so a randomizer run touches a few files instead of the whole archive.
 *
 * Every file is encrypted with a key seeded from its starting sector, so an
 * edited file that keeps its size can be re-encrypted and written back where
 * it was, leaving every other file untouched. Files that change size would
 * move every file after them; that isn't supported yet.
 *
 * FUComplete's DATA.BIN has no cipher at all: its files are read and
 * written as they are. Whetstone's discs store it the same way when the
 * game is patched to read it so (Faster loading, `src/patches/plain-data.ts`):
 * `DataBinCipher` takes the cipher off, or puts it back on, any run of its
 * sectors without reading the whole file.
 */
import {
  decryptDataBinBlock,
  encryptDataBinBlock,
  isStoredRaw,
} from "mhfu-extract/src/container/databin.js";
import {
  DATA_CIPHER_DECODE_TABLE,
  DATA_CIPHER_ENCODE_TABLE,
} from "mhfu-extract/src/container/data-cipher-tables.js";
import type { Region } from "mhfu-extract/src/container/sfo.js";
import { SECTOR_SIZE } from "./image.js";

/**
 * The most sectors a table of contents can take (512 KB; the discs' take
 * 17 or fewer): a damaged disc's can claim the whole of DATA.BIN.
 */
export const MAX_TOC_SECTORS = 256;

/** Reads `length` bytes at `offset` within DATA.BIN. */
export type ReadAt = (offset: number, length: number) => Buffer;

export class DataBin {
  /** Start sector of each file, plus a final entry for the end of the last one. */
  private readonly starts: number[];
  private readonly cache = new Map<number, Buffer>();
  private stored: "encrypted" | "plain";

  constructor(
    private readonly readAt: ReadAt,
    readonly size: number,
    readonly region: Region,
  ) {
    const encrypted = readStarts(readAt, size, true);
    const starts = encrypted ?? readStarts(readAt, size, false);
    if (!starts) {
      throw new Error(
        `DATA.BIN has no valid table of contents, encrypted or plain: no run of sector offsets ending at the file's size in its first ${MAX_TOC_SECTORS} sectors`,
      );
    }
    this.starts = starts;
    this.stored = encrypted ? "encrypted" : "plain";
  }

  /** False when DATA.BIN is stored without its cipher (FUComplete, or a disc being written plain). */
  get encrypted(): boolean {
    return this.stored === "encrypted";
  }

  /**
   * From now on, reads the DATA.BIN as stored plain: what the source reads
   * once the output is written that way (`OverlaySource.transformOriginal`).
   * Files already read are kept.
   */
  readAsPlain(): void {
    this.stored = "plain";
  }

  private storedRaw(index: number): boolean {
    return !this.encrypted || isStoredRaw(index, this.region);
  }

  get fileCount(): number {
    return this.starts.length - 1;
  }

  /** Byte offset of file `index` within DATA.BIN. */
  offsetOf(index: number): number {
    return this.startLba(index) * SECTOR_SIZE;
  }

  /** Length of file `index` in bytes (whole sectors). */
  lengthOf(index: number): number {
    return (this.starts[index + 1]! - this.startLba(index)) * SECTOR_SIZE;
  }

  private startLba(index: number): number {
    if (!Number.isInteger(index) || index < 0 || index >= this.fileCount) {
      throw new RangeError(`DATA.BIN has no file ${index} (it has ${this.fileCount})`);
    }
    return this.starts[index]!;
  }

  /** File `index`, decrypted. Callers must copy before editing. */
  read(index: number): Buffer {
    const data = this.readOnce(index);
    this.cache.set(index, data);
    return data;
  }

  /** As `read`, but not kept: for going through many files, which would fill a phone's memory. */
  readOnce(index: number): Buffer {
    const cached = this.cache.get(index);
    if (cached) return cached;
    const raw = this.readAt(this.offsetOf(index), this.lengthOf(index));
    return this.storedRaw(index) ? raw : decryptDataBinBlock(raw, this.startLba(index));
  }

  /**
   * The on-disc bytes for file `index` with new plaintext contents of the
   * same length: encrypted as the disc has it, or as they are for a
   * DATA.BIN written `plain`.
   */
  encode(index: number, data: Buffer, plain = false): Buffer {
    if (data.length !== this.lengthOf(index)) {
      throw new Error(
        `DATA.BIN file ${index} would change size (${this.lengthOf(index)} -> ${data.length} bytes); only same-size edits are supported`,
      );
    }
    return plain || this.storedRaw(index)
      ? Buffer.from(data)
      : encryptDataBinBlock(data, this.startLba(index));
  }

  /** The cipher over any run of this DATA.BIN's sectors; null when it has none (FUComplete). */
  cipher(): DataBinCipher | null {
    return this.encrypted ? new DataBinCipher(this.starts, this.region) : null;
  }
}

/** The DATA.BIN at `size` bytes, stored plain, read with `readAt`: its files' start sectors, or null. */
export function plainStarts(readAt: ReadAt, size: number): number[] | null {
  return readStarts(readAt, size, false);
}

const KEY_DEFAULT = [0x2345, 0x7f8d] as const;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const KEY_MODULUS = [0xffd9, 0xfff1] as const;

/** `base` to the `exponent`, modulo `modulus` (all under 2^16, so products stay exact). */
function powMod(base: number, exponent: number, modulus: number): number {
  let result = 1;
  let b = base % modulus;
  for (let e = exponent; e > 0; e = Math.floor(e / 2)) {
    if (e % 2 === 1) result = (result * b) % modulus;
    b = (b * b) % modulus;
  }
  return result;
}

/**
 * DATA.BIN's cipher over any run of its sectors. The table of contents
 * (the sectors before the first file) and each file are their own streams,
 * seeded from their start sector (`decryptDataBinBlock`); a run starting
 * mid-file jumps its keystream ahead to where it is. The files the disc
 * stores raw (`isStoredRaw`) are left as they are.
 */
export class DataBinCipher {
  constructor(
    /** Each file's start sector, then the end of the last (the TOC's entries). */
    private readonly starts: readonly number[],
    private readonly region: Region,
  ) {}

  /** `bytes` taken off the cipher: whole sectors of DATA.BIN, starting `offset` bytes in. */
  decrypt(bytes: Buffer, offset: number): Buffer {
    return this.apply(bytes, offset, false);
  }

  /** `bytes` put back on the cipher: whole sectors of plain DATA.BIN, starting `offset` bytes in. */
  encrypt(bytes: Buffer, offset: number): Buffer {
    return this.apply(bytes, offset, true);
  }

  /** `decrypt` over `bytes` themselves: only for bytes nothing else holds. */
  decryptInPlace(bytes: Buffer, offset: number): void {
    this.applyInPlace(bytes, offset, false);
  }

  /** `encrypt` over `bytes` themselves: only for bytes nothing else holds. */
  encryptInPlace(bytes: Buffer, offset: number): void {
    this.applyInPlace(bytes, offset, true);
  }

  private apply(bytes: Buffer, offset: number, encrypt: boolean): Buffer {
    const out = Buffer.from(bytes);
    this.applyInPlace(out, offset, encrypt);
    return out;
  }

  private applyInPlace(bytes: Buffer, offset: number, encrypt: boolean): void {
    if (offset % SECTOR_SIZE !== 0 || bytes.length % SECTOR_SIZE !== 0) {
      throw new RangeError("DataBinCipher works in whole sectors");
    }
    const first = offset / SECTOR_SIZE;
    const end = first + bytes.length / SECTOR_SIZE;
    // The stream a sector belongs to: -1 for the TOC, else the file's index.
    let file = this.fileAt(first);
    for (let sector = first; sector < end;) {
      if (file + 1 >= this.starts.length) throw new RangeError("past the end of DATA.BIN");
      const streamStart = file < 0 ? 0 : this.starts[file]!;
      const streamEnd = Math.min(end, file < 0 ? this.starts[0]! : this.starts[file + 1]!);
      if (streamEnd > sector && (file < 0 || !isStoredRaw(file, this.region))) {
        const from = (sector - first) * SECTOR_SIZE;
        const to = (streamEnd - first) * SECTOR_SIZE;
        const word = ((sector - streamStart) * SECTOR_SIZE) / 4;
        cipherRun(bytes, from, to, streamStart, word, encrypt);
      }
      sector = Math.max(sector, streamEnd);
      file++;
    }
  }

  /** The stream sector `sector` is in: -1 for the TOC, else the last file starting at or before it. */
  private fileAt(sector: number): number {
    if (sector < this.starts[0]!) return -1;
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid]! <= sector) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}

/**
 * The cipher on `buf[from, to)` in place: a stream seeded from sector
 * `seed`, starting at its `word`th word. Decrypting substitutes each byte
 * and then XORs each little-endian word with the keystream; encrypting
 * undoes the two in the other order.
 */
function cipherRun(
  buf: Buffer,
  from: number,
  to: number,
  seed: number,
  word: number,
  encrypt: boolean,
): void {
  const hi = seed >>> 16;
  const lo = seed & 0xffff;
  // The constants written out in the loops below: V8 turns a modulo by a
  // literal into multiplications, many times faster than a division.
  const [a0, a1] = KEY_DEFAULT;
  const [m0, m1] = KEY_MODULUS;
  // The keystream's nth word comes from each key times its multiplier n + 1
  // times. `| 0` keeps the keys small integers: as floating point, each
  // modulo below is a slow division.
  let k0 = (((hi === 0 ? a0 : hi) * powMod(a0, word, m0)) % m0) | 0;
  let k1 = (((lo === 0 ? a1 : lo) * powMod(a1, word, m1)) % m1) | 0;
  if (!encrypt) for (let i = from; i < to; i++) buf[i] = DATA_CIPHER_DECODE_TABLE[buf[i]!]!;
  // Whole words at once where the bytes are aligned (a sector always is, in
  // a buffer of its own) on a little-endian machine, as every one running
  // this is; byte by byte otherwise.
  const at = buf.byteOffset + from;
  if (LITTLE_ENDIAN && at % 4 === 0) {
    const words = new Uint32Array(buf.buffer, at, (to - from) / 4);
    for (let i = 0; i < words.length; i++) {
      k0 = (k0 * 0x2345) % 0xffd9;
      k1 = (k1 * 0x7f8d) % 0xfff1;
      words[i] = words[i]! ^ (((k0 << 16) >>> 0) + k1);
    }
  } else {
    for (let i = from; i < to; i += 4) {
      k0 = (k0 * 0x2345) % 0xffd9;
      k1 = (k1 * 0x7f8d) % 0xfff1;
      const key = ((k0 << 16) >>> 0) + k1;
      const w = (buf[i]! | (buf[i + 1]! << 8) | (buf[i + 2]! << 16) | (buf[i + 3]! << 24)) ^ key;
      buf[i] = w & 0xff;
      buf[i + 1] = (w >>> 8) & 0xff;
      buf[i + 2] = (w >>> 16) & 0xff;
      buf[i + 3] = (w >>> 24) & 0xff;
    }
  }
  if (encrypt) for (let i = from; i < to; i++) buf[i] = DATA_CIPHER_ENCODE_TABLE[buf[i]!]!;
}

/**
 * The TOC's file start sectors up to and including the end-of-file entry,
 * or null unless it is a real TOC: it fits in the file and in
 * `MAX_TOC_SECTORS`, its first entry is its own size, the sectors never go backwards, and one of them is the
 * file's size in sectors. FUComplete stores DATA.BIN without the cipher,
 * which shows here, so callers try both.
 */
function readStarts(readAt: ReadAt, size: number, encrypted: boolean): number[] | null {
  const decode = (buf: Buffer) => (encrypted ? decryptDataBinBlock(buf, 0) : buf);
  if (size < 4) return null;
  const tocSectors = decode(readAt(0, 4)).readUInt32LE(0);
  const tocBytes = tocSectors * SECTOR_SIZE;
  // Null, not an error: a plain TOC's size is nonsense read through the cipher.
  if (tocSectors === 0 || tocSectors > MAX_TOC_SECTORS || tocBytes > size) return null;
  const toc = decode(readAt(0, tocBytes));
  const totalSectors = size / SECTOR_SIZE;
  const starts: number[] = [];
  for (let i = 0; i < toc.length / 4; i++) {
    const lba = toc.readUInt32LE(i * 4);
    if (lba < (starts.at(-1) ?? 0)) return null;
    starts.push(lba);
    if (lba === totalSectors) return starts.length > 1 ? starts : null;
  }
  return null;
}
