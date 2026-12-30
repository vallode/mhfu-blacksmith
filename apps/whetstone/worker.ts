/**
 * Whetstone in a worker: reads the user's ISO through FileReaderSync (the
 * shared code reads synchronously) and checks which disc it is, or patches
 * it. Nothing leaves the browser.
 *
 * The check is all that's here, so a chosen game is named at once. A run has
 * all of Whetstone's mods and data, megabytes of them, in a script of its own
 * (worker-run.ts), loaded once a game has been checked.
 */
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { DataBin } from "whetstone/src/disc/databin.js";
import { NewerUndoError, UndoError } from "whetstone/src/disc/undo.js";
import { DATA_BIN_PATH, EBOOT_PATH, checkDisc } from "whetstone/src/game/load.js";
import { openDisc } from "whetstone/src/game/open.js";
import { saveFolderMoved } from "whetstone/src/patches/save-folder.js";
import { WHETSTONE_VERSION } from "whetstone/src/version.js";
import { PastEndError } from "./block-cache.js";
import { UNREADABLE, isDiscFormatError } from "./check-error.js";
import { reading, type BlobSource } from "./disc-source.js";
import { failure } from "./failure.js";
import type { Request, Response, RunPart } from "./protocol.js";

interface WorkerScope {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: Response): void;
  importScripts(url: string): void;
  /** Set by worker-run.js. */
  whetstoneRun?: RunPart;
}
const scope = self as unknown as WorkerScope;
const post = (message: Response) => scope.postMessage(message);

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

/** The script the runs are in. A load that failed is tried again by the next call. */
function runPart(): RunPart {
  if (!scope.whetstoneRun) {
    try {
      // Not a module's import(): older Safaris have no module workers.
      scope.importScripts("worker-run.js");
    } catch (error) {
      if ((error as Error).name !== "NetworkError") throw error;
    }
  }
  if (!scope.whetstoneRun)
    throw new Error("Couldn't load the patcher. Reload the page and try again.");
  return scope.whetstoneRun;
}

/** Loads the runs' script while the player reads on, so the first run needn't wait for it. */
function loadAhead(): void {
  try {
    runPart();
  } catch {
    // The run tries again, and says why it can't.
  }
}

async function answer(request: Request): Promise<Response> {
  switch (request.type) {
    case "check":
      return reading(request.iso, check);
    case "run": {
      const part = runPart();
      // A release since the page opened: its disc isn't the one the page told the player of.
      if (part.version !== (request.version ?? WHETSTONE_VERSION))
        throw new Error("Whetstone has been updated. Reload the page and try again.");
      return part.run(request, post);
    }
    case "release":
      // With no run there's nothing held.
      scope.whetstoneRun?.release();
      return { type: "released" };
  }
}

scope.onmessage = (event) => {
  void answer(event.data)
    .then((response) => {
      post(response);
      if (response.type === "checked") loadAhead();
    })
    // An answer the browser can't send is an error too: the page waits for one.
    .catch((error: unknown) => post(failure(error)));
};
