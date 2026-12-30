/** The user's file as the shared code reads it, in the check (worker.ts) and in a run (worker-run.ts). */
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { BlockCache } from "./block-cache.js";
import { UNREADABLE } from "./check-error.js";

/** The browser couldn't read the user's file: it moved, or it's online only, say. */
export class FileReadError extends Error {
  /** What the browser said, for the log and the events. */
  readonly detail: string;

  constructor(reason: unknown) {
    super(UNREADABLE);
    this.detail = `Couldn't read the file: ${String(reason)}`;
  }
}

/** The user's file, read in whole blocks (`BlockCache`) as the shared code asks for pieces. */
export class BlobSource implements RandomAccessSource {
  /** `BlockCache.read` always copies into a fresh buffer, so callers may decrypt it in place. */
  readonly readsFresh = true;
  private readonly reader = new FileReaderSync();
  private readonly cache: BlockCache;
  /** The first read that failed, which the shared code may have caught and called something else. */
  failure: Error | null = null;

  constructor(private readonly blob: Blob) {
    this.cache = new BlockCache(blob.size, (start, end) => {
      try {
        return new Uint8Array(this.reader.readAsArrayBuffer(this.blob.slice(start, end)));
      } catch (error) {
        // Anything else is the browser out of memory, which a new copy wouldn't help.
        this.failure ??=
          error instanceof DOMException ? new FileReadError(error) : (error as Error);
        throw this.failure;
      }
    });
  }

  get totalBytes(): number {
    return this.blob.size;
  }

  read(offset: number, length: number): Buffer {
    const bytes = this.cache.read(offset, length);
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  close(): void {
    this.cache.clear();
  }
}

/** What `use` makes of the user's file, or why it couldn't be read if a read failed. */
export async function reading<T>(iso: File, use: (source: BlobSource) => Promise<T>): Promise<T> {
  const source = new BlobSource(iso);
  try {
    const result = await use(source);
    if (!source.failure) return result;
  } catch (error) {
    if (!source.failure) throw error;
  } finally {
    source.close();
  }
  throw source.failure;
}
