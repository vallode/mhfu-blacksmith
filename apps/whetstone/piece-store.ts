/**
 * Keeps a finished disc's new bytes until the page saves them, checking that
 * the browser really has them. Chrome gives all of a browser's Blobs a set
 * share of the device (on Android, 6% of its storage and 1% of its memory),
 * and one past it is dropped without an error: the download then stops with
 * "network error". So each Blob is read back as it's made, and from the first
 * the browser dropped, the rest go in a file in the site's own storage
 * (`disc-file.ts`), which has far more room.
 */

/** A file that takes the bytes there was no room for as Blobs. */
export interface OverflowFile {
  write(bytes: Uint8Array): Promise<void>;
  /** Closes it for writing and gives all of it, as a Blob on disk. */
  finish(): Promise<Blob>;
  /** Deletes it. */
  discard(): Promise<void>;
}

export class NoRoomError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "Your browser has no room to put your patched game together. Free up about 2 GB of storage on this device, leave private browsing if you're using it, then patch again. If that doesn't help, update your browser.",
      options,
    );
  }
}

export class PieceStore {
  /** A piece in the file is its range there until `finish`. */
  private readonly pieces: (Blob | { from: number; to: number })[] = [];
  private file: OverflowFile | null = null;
  private written = 0;

  constructor(
    /** Whether the browser still has a Blob's bytes. */
    private readonly kept: (blob: Blob) => boolean,
    private readonly openFile: () => Promise<OverflowFile>,
  ) {}

  /** Keeps a copy of `bytes`; its place in what `finish` gives. */
  async add(bytes: Uint8Array): Promise<number> {
    if (!this.file) {
      const blob = new Blob([bytes as BlobPart]);
      if (this.kept(blob)) return this.pieces.push(blob) - 1;
    }
    try {
      this.file ??= await this.openFile();
      await this.file.write(bytes);
    } catch (error) {
      throw new NoRoomError({ cause: error });
    }
    const from = this.written;
    this.written += bytes.byteLength;
    return this.pieces.push({ from, to: this.written }) - 1;
  }

  /** Every piece, in the order they were added. */
  async finish(): Promise<Blob[]> {
    let file: Blob | undefined;
    try {
      file = await this.file?.finish();
    } catch (error) {
      throw new NoRoomError({ cause: error });
    }
    return this.pieces.map((p) => (p instanceof Blob ? p : file!.slice(p.from, p.to)));
  }

  /** Gives up the file's room, for a disc that won't be downloaded. */
  async discard(): Promise<void> {
    await this.file?.discard().catch(() => {});
  }
}
