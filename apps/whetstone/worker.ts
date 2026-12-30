/**
 * Whetstone in a worker: reads the user's ISO through FileReaderSync (the
 * shared code reads synchronously), runs Whetstone's `runWhetstone` over it,
 * which keeps every write in memory, and sends back the finished image as
 * ranges of the user's file plus changed sectors. Nothing leaves the browser.
 */
import { Buffer } from "buffer";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { DataBin } from "whetstone/src/disc/databin.js";
import { NewerUndoError, UndoError } from "whetstone/src/disc/undo.js";
import { DATA_BIN_PATH, EBOOT_PATH, checkDisc } from "whetstone/src/game/load.js";
import type { Locale, LocaleBundle } from "whetstone/src/locale.js";
import { saveFolderMoved } from "whetstone/src/patches/save-folder.js";
import { openDisc, runWhetstone } from "whetstone/src/run.js";
import { applyWhetstoneSettings, defaultWhetstoneSettings } from "whetstone/src/settings.js";
import { BlockCache, PastEndError } from "./block-cache.js";
import { UNREADABLE, isDiscFormatError } from "./check-error.js";
import { clearDiscFiles, openDiscFile, type DiscFile } from "./disc-file.js";
import { NoRoomError, PieceStore } from "./piece-store.js";
import { provideFile } from "./shims/fs.js";
import type { Request, Response, Segment } from "./protocol.js";
import { toSegments } from "./segments.js";

interface WorkerScope {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: Response): void;
}
const scope = self as unknown as WorkerScope;
const post = (message: Response) => scope.postMessage(message);

/** The browser couldn't read the user's file: it moved, or it's online only, say. */
class FileReadError extends Error {
  /** What the browser said, for the log and the events. */
  readonly detail: string;

  constructor(reason: unknown) {
    super(UNREADABLE);
    this.detail = `Couldn't read the file: ${String(reason)}`;
  }
}

/** The user's file, read in whole blocks (`BlockCache`) as the shared code asks for pieces. */
class BlobSource implements RandomAccessSource {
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
async function reading<T>(iso: File, use: (source: BlobSource) => Promise<T>): Promise<T> {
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

function checkFormat(source: BlobSource): void {
  if (source.totalBytes < 8) {
    throw new Error("This file is empty or incomplete. Choose your game's .iso file.");
  }
  const head = source.read(0, 8);
  const ascii4 = head.subarray(0, 4).toString("latin1");
  if (ascii4 === "CISO") {
    throw new Error("This is a .cso file. Convert it to an .iso file first.");
  }
  if (head.subarray(0, 8).toString("latin1") === "MComprHD") {
    throw new Error("This is a .chd file. Convert it to an .iso file first.");
  }
  if (
    (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) ||
    (head[0] === 0x37 && head[1] === 0x7a && head[2] === 0xbc && head[3] === 0xaf) ||
    ascii4 === "Rar!"
  ) {
    throw new Error("This is a zipped file. Unzip it, then choose the .iso file inside.");
  }
}

const NOT_A_PSP_DISC =
  "This isn't a PSP game. Choose the .iso file of your Monster Hunter Freedom Unite.";

/** Whether the file ends before DATA.BIN does, by far the largest file on the disc. */
function cutShort(source: BlobSource, reader: Iso9660Reader): boolean {
  if (!reader.exists(DATA_BIN_PATH)) return false;
  const { lba, size } = reader.stat(DATA_BIN_PATH);
  return lba * 2048 + size > source.totalBytes;
}

async function check(source: BlobSource): Promise<Response> {
  checkFormat(source);
  let reader: Iso9660Reader | undefined;
  let disc: ReturnType<typeof checkDisc>;
  try {
    reader = new Iso9660Reader(source);
    disc = checkDisc(reader);
    if (disc.supported && cutShort(source, reader)) throw new PastEndError("DATA.BIN is cut short");
  } catch (error) {
    // A disc whose files lie past its end: a copy or download that was cut short.
    if (reader && error instanceof PastEndError) throw new Error(UNREADABLE);
    // Not ISO 9660, no PARAM.SFO, or malformed directory records: some other kind of file or disc.
    if (isDiscFormatError(error)) throw new Error(NOT_A_PSP_DISC);
    // Anything else (out of memory, an internal failure) isn't the file's fault: report it as it is.
    throw error;
  }
  // A disc Whetstone made can be made again from its undo record, and is
  // named by the disc it was made from.
  let previous: { version: string; settings: string } | null = null;
  let undoProblem: { newer: boolean; reason: string } | null = null;
  let original: RandomAccessSource = source;
  if (disc.patched) {
    // The same test the run makes (`openDisc`), so the picker and the run agree.
    try {
      const opened = openDisc(source);
      if (opened.previous) {
        const restored = new Iso9660Reader(opened.source);
        disc = { ...checkDisc(restored), patched: true };
        reader = restored;
        original = opened.source;
        previous = opened.previous;
      }
    } catch (error) {
      if (!(error instanceof UndoError)) throw error;
      undoProblem = { newer: error instanceof NewerUndoError, reason: error.message };
    }
  }
  // FUComplete is the JP disc with its DATA.BIN stored without the cipher.
  let fuc = false;
  let moved = false;
  if (disc.region === "jp") {
    try {
      const entry = reader.stat(DATA_BIN_PATH);
      const base = entry.lba * 2048;
      fuc = !new DataBin((o, n) => original.read(base + o, n), entry.size, "jp").encrypted;
      // FUComplete's EBOOT isn't encrypted.
      if (fuc && disc.discId) moved = saveFolderMoved(disc.discId, reader.readFile(EBOOT_PATH));
    } catch {
      // Left for the run to report: the check only names the disc.
    }
  }
  return { type: "checked", ...disc, previous, undoProblem, fuc, saveFolderMoved: moved };
}

/** Fetches a file of the build, for the shared code to read as a file. */
async function fetchAsset(url: string, what: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Couldn't load ${what}. Reload the page and try again.`);
  return new Uint8Array(await response.arrayBuffer());
}

/** The build's cover art and Pokke Village's night music, fetched once between requests. */
let assets: Promise<void> | null = null;

/** Fetches the build's cover art and Pokke Village's night music, together. */
function loadAssets(): Promise<void> {
  assets ??= Promise.all([
    fetchAsset("images/ICON0.PNG", "the cover art").then((icon) =>
      provideFile("assets/ICON0.PNG", icon),
    ),
    fetchAsset("audio/pokke-night.at3", "the night music").then((night) =>
      provideFile("assets/pokke-night.at3", night),
    ),
  ]).then(
    () => {},
    (error: unknown) => {
      // Don't keep a failed load: a later run can try again.
      assets = null;
      throw error;
    },
  );
  return assets;
}

/** Fetches a merged community translation bundle when a non-English language is chosen. */
async function loadLocale(locale: Locale): Promise<LocaleBundle | undefined> {
  if (locale === "en") return undefined;
  const response = await fetch(`locales/${locale}.json`);
  if (!response.ok) {
    throw new Error(`Couldn't load the ${locale} language pack. Reload the page and try again.`);
  }
  return (await response.json()) as LocaleBundle;
}

/** Whether the browser has a Blob's bytes: reading one it dropped, for want of room, fails. */
function kept(blob: Blob): boolean {
  try {
    new FileReaderSync().readAsArrayBuffer(blob.slice(0, 1));
    return true;
  } catch {
    return false;
  }
}

/** The last run's file, if its disc needed one. */
let discFile: DiscFile | null = null;

function releaseDiscFile(): void {
  discFile?.release();
  discFile = null;
}

async function run(
  request: Extract<Request, { type: "run" }>,
  source: BlobSource,
): Promise<Response> {
  // The page let go of it as it asked for this run.
  releaseDiscFile();
  await clearDiscFiles();
  const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), { ...request.settings });
  await loadAssets();
  const localeBundle = await loadLocale(settings["mods.language"]);
  let done = 0;
  const progress = (now: number) => {
    done = now;
    if (request.progress) post({ type: "progress", done });
  };
  const result = await runWhetstone(
    source,
    settings,
    { ...request.options, ...(localeBundle && { localeBundle }) },
    (line) => post({ type: "log", line }),
    progress,
  );
  const { report, noUndo } = result;
  if (!result.segments) {
    return { type: "done", report, segments: null, noUndo, file: null };
  }
  if (result.segments.some((s) => s.kind === "transformed")) {
    post({ type: "log", line: "Writing DATA.BIN without its cipher..." });
  }
  // What the run left of the bar is DATA.BIN's. Drop the read cache's 32 MB before making segments.
  const before = done;
  source.close();
  const store = new PieceStore(kept, async () => (discFile = await openDiscFile()));
  let segments: Segment[];
  try {
    segments = await toSegments(result.segments, source, store, (part) =>
      progress(before + (1 - before) * part),
    );
    // `reading` fails the run for it, even if the shared code got by.
    if (source.failure) throw source.failure;
  } catch (error) {
    await store.discard();
    discFile = null;
    throw error;
  }
  const file = (discFile as DiscFile | null)?.name ?? null;
  if (file) {
    post({
      type: "log",
      line: "The browser's memory for downloads is full: used its storage too.",
    });
  }
  return { type: "done", report, segments, noUndo, file };
}

scope.onmessage = (event) => {
  const request = event.data;
  if (request.type === "release") {
    releaseDiscFile();
    return post({ type: "released" });
  }
  void (async () => {
    try {
      post(
        await reading(request.iso, (source) =>
          request.type === "check" ? check(source) : run(request, source),
        ),
      );
    } catch (error) {
      post({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
        ...(error instanceof FileReadError && { detail: error.detail }),
        ...(error instanceof NoRoomError && { why: String(error.cause) }),
      });
    }
  })();
};
