/**
 * Reads a file in whole blocks and keeps the latest few, so many small
 * reads cost a few large ones. A run asks for thousands of small pieces
 * of the disc (directory records, DATA.BIN's table, sectors of its files),
 * and a phone's browser takes long over each read of the user's file,
 * whatever its size: one read per piece took minutes there.
 */
export const BLOCK_SIZE = 1 << 20;
/** Blocks kept: 32 MB, room for every block a run goes back to. */
export const BLOCKS_KEPT = 32;
/** Reads longer than this go to the file as they are, past the blocks. */
const DIRECT_READ = 4 * BLOCK_SIZE;

/** A read past the file's end: of a disc, most often a copy or download that was cut short. */
export class PastEndError extends RangeError {}

export class BlockCache {
  /** Oldest use first: a Map keeps the order its keys were set in. */
  private readonly blocks = new Map<number, Uint8Array>();

  constructor(
    readonly totalBytes: number,
    /** Reads bytes [start, end) of the file. */
    private readonly readRange: (start: number, end: number) => Uint8Array,
  ) {}

  read(offset: number, length: number): Uint8Array {
    if (
      !Number.isInteger(offset) ||
      !Number.isInteger(length) ||
      offset < 0 ||
      length < 0 ||
      offset + length > this.totalBytes
    ) {
      throw new PastEndError(`read past the end of the file at 0x${offset.toString(16)}`);
    }
    if (length > DIRECT_READ) return this.readRange(offset, offset + length);
    const out = new Uint8Array(length);
    let done = 0;
    while (done < length) {
      const at = offset + done;
      const index = Math.floor(at / BLOCK_SIZE);
      const block = this.block(index);
      const from = at - index * BLOCK_SIZE;
      const n = Math.min(block.length - from, length - done);
      out.set(block.subarray(from, from + n), done);
      done += n;
    }
    return out;
  }

  /** Drops the kept blocks, so they can be collected before another pass over the file. */
  clear(): void {
    this.blocks.clear();
  }

  private block(index: number): Uint8Array {
    let block = this.blocks.get(index);
    if (block) {
      this.blocks.delete(index);
    } else {
      const start = index * BLOCK_SIZE;
      block = this.readRange(start, Math.min(start + BLOCK_SIZE, this.totalBytes));
      if (this.blocks.size >= BLOCKS_KEPT) this.blocks.delete(this.blocks.keys().next().value!);
    }
    this.blocks.set(index, block);
    return block;
  }
}
