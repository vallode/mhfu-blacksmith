/**
 * Updating a disc Whetstone made in the player's own file, where the browser
 * lets a page write to one (the File System Access API: Chrome, Edge and
 * other desktop Chromium browsers). `planWrites` compares the finished image
 * with the file and keeps only what differs; `updateInPlace` writes that.
 *
 * On a computer the browser writes to a copy and puts it in the file's
 * place on `close()`, so an update that stops halfway leaves the file as it
 * was. Chrome on Android is said to write some files directly, where it
 * wouldn't, so it's left out (`canWriteInPlace`). Everything taken from the
 * file is read before the first write all the same, so that no range is
 * read after it's been written over.
 *
 * No DOM beyond Blob, so the tests can run it.
 */
import type { Segment } from "./protocol.js";

/** What's used of a `FileSystemWritableFileStream`. */
export interface DiscWriter {
  write(chunk: { type: "write"; position: number; data: Blob | BufferSource }): Promise<void>;
  truncate(size: number): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/** What's used of a `FileSystemFileHandle` (TypeScript's has no permission methods). */
export interface DiscHandle {
  getFile(): Promise<File>;
  createWritable(options: { keepExistingData: boolean }): Promise<DiscWriter>;
  requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
  isSameEntry(other: DiscHandle): Promise<boolean>;
}

/**
 * Why a file wasn't updated: it was changed or moved since it was chosen, the
 * page may not write to it, there's no space, the new disc couldn't be
 * updated again (it would take the place of one that can), or anything else.
 */
export type UpdateFailure = "changed" | "denied" | "space" | "last" | "failed";

export class UpdateError extends Error {
  override name = "UpdateError";
  constructor(
    readonly reason: UpdateFailure,
    /** What the browser said, for the log and the events. */
    readonly detail: string,
  ) {
    super(detail);
  }
}

/** What the page knows of the browser, for `canWriteInPlace`. */
export interface BrowserFacts {
  /** `showOpenFilePicker` exists. */
  picker: boolean;
  userAgent: string;
  maxTouchPoints: number;
  /** The address has `?in-place-test`. */
  testing: boolean;
}

/**
 * Whether to update files in place: the browser has the API, and isn't on
 * Android unless testing. Android's browsers call themselves Linux when asked
 * for a page's desktop version, so Linux with a touch screen counts as Android.
 */
export function canWriteInPlace(facts: BrowserFacts): boolean {
  if (!facts.picker) return false;
  if (facts.testing) return true;
  if (/Android/i.test(facts.userAgent)) return false;
  return !(/Linux/i.test(facts.userAgent) && facts.maxTouchPoints > 0);
}

const SECTOR = 2048;
/** The file is read in blocks of this: phones take long over each read, whatever its size. */
const READ_BLOCK = 1 << 20;
/** Bytes of a moved range read and made a Blob at a time, as segments.ts does. */
const MOVE_CHUNK = 8 << 20;

export interface PlannedWrite {
  position: number;
  data: Blob;
}

export interface WritePlan {
  /** In order, none overlapping. */
  writes: PlannedWrite[];
  /** The finished image's length. */
  size: number;
  /** Bytes the writes come to. */
  bytes: number;
}

const readBytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** Reads new bytes, which failing says nothing of the player's file. */
async function newBytes(blob: Blob): Promise<Uint8Array> {
  try {
    return await readBytes(blob);
  } catch (error) {
    throw new UpdateError("failed", `Couldn't read the new disc: ${String(error)}`);
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * What to write to `file` to make it the image `segments` describes. Ranges
 * already where they belong are left out, and so are new bytes the file
 * already has, a sector at a time. Ranges that move are read here.
 */
export async function planWrites(segments: readonly Segment[], file: Blob): Promise<WritePlan> {
  const writes: PlannedWrite[] = [];
  let block = { index: -1, bytes: new Uint8Array(0) };
  /** The file's bytes `[start, end)`, cut at its end. */
  const existing = async (start: number, end: number): Promise<Uint8Array> => {
    const out = new Uint8Array(Math.max(0, Math.min(end, file.size) - start));
    for (let done = 0; done < out.length;) {
      const index = Math.floor((start + done) / READ_BLOCK);
      const base = index * READ_BLOCK;
      if (block.index !== index) {
        block = { index, bytes: await readBytes(file.slice(base, base + READ_BLOCK)) };
      }
      const part = block.bytes.subarray(start + done - base, start + out.length - base);
      out.set(part, done);
      done += part.length;
    }
    return out;
  };

  let at = 0;
  for (const segment of segments) {
    if ("blob" in segment) {
      const { blob } = segment;
      // Compared a block at a time, so it's never held whole.
      let from = -1;
      for (let start = 0; start < blob.size; start += READ_BLOCK) {
        const end = Math.min(start + READ_BLOCK, blob.size);
        const data = await newBytes(blob.slice(start, end));
        const old = await existing(at + start, at + end);
        for (let s = start; s < end; s += SECTOR) {
          const next = Math.min(s + SECTOR, end);
          const same = sameBytes(
            data.subarray(s - start, next - start),
            old.subarray(s - start, next - start),
          );
          if (same && from >= 0) {
            writes.push({ position: at + from, data: blob.slice(from, s) });
            from = -1;
          } else if (!same && from < 0) from = s;
        }
      }
      if (from >= 0) writes.push({ position: at + from, data: blob.slice(from) });
      at += blob.size;
    } else {
      const { start, end } = segment;
      if (start !== at) {
        for (let from = start; from < end; from += MOVE_CHUNK) {
          const bytes = await readBytes(file.slice(from, Math.min(from + MOVE_CHUNK, end)));
          const data = new Blob([bytes as BlobPart]);
          // The browser may have no room for it, and drops it without an error.
          await newBytes(data.slice(0, 1));
          writes.push({ position: at + from - start, data });
        }
      }
      at += end - start;
    }
  }
  const bytes = writes.reduce((sum, { data }) => sum + data.size, 0);
  return { writes, size: at, bytes };
}

/** The browser's error as an `UpdateError`. */
function updateError(error: unknown): UpdateError {
  if (error instanceof UpdateError) return error;
  const name = error instanceof Error ? error.name : "";
  const reason: UpdateFailure =
    name === "NotFoundError"
      ? "changed"
      : name === "NotAllowedError" || name === "SecurityError"
        ? "denied"
        : name === "QuotaExceededError"
          ? "space"
          : "failed";
  return new UpdateError(reason, String(error));
}

/** Asks to write to the file: call it from a click. Throws an `UpdateError` if the answer is no. */
export async function askToWrite(handle: DiscHandle): Promise<void> {
  let state: PermissionState;
  try {
    state = await handle.requestPermission({ mode: "readwrite" });
  } catch (error) {
    throw new UpdateError("denied", String(error));
  }
  if (state !== "granted") throw new UpdateError("denied", `Permission to write: ${state}`);
}

/**
 * Makes the file behind `handle` the image `segments` describes, their ranges
 * being of `picked`: the file as it was when it was chosen. `noUndo` is why
 * that image couldn't be updated later, if it couldn't. Throws an
 * `UpdateError`, with the file left as it was, if that can't be done.
 */
export async function updateInPlace(
  handle: DiscHandle,
  picked: File,
  segments: readonly Segment[],
  noUndo: string | null = null,
): Promise<WritePlan> {
  if (noUndo) throw new UpdateError("last", noUndo);
  let plan: WritePlan;
  try {
    plan = await planWrites(segments, picked);
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    // The browser refuses to read a file that isn't as it was when chosen.
    // Anything else is it out of memory, say, which a download may not need.
    throw new UpdateError(error instanceof DOMException ? "changed" : "failed", String(error));
  }
  if (plan.writes.length === 0 && plan.size === picked.size) return plan;
  let writer: DiscWriter | null = null;
  try {
    writer = await handle.createWritable({ keepExistingData: true });
    // Checked once the browser has its copy, so it's a copy of what was compared.
    const now = await handle.getFile();
    if (now.size !== picked.size || now.lastModified !== picked.lastModified) {
      throw new UpdateError("changed", "The file isn't the one that was chosen any more");
    }
    for (const { position, data } of plan.writes) {
      await writer.write({ type: "write", position, data });
    }
    if (plan.size < picked.size) await writer.truncate(plan.size);
    await writer.close();
  } catch (error) {
    // A stream that has already failed can't be aborted, and needn't be.
    await writer?.abort().catch(() => {});
    throw updateError(error);
  }
  return plan;
}

/** What the player is told when their file wasn't updated. */
export function updateFailureText(reason: UpdateFailure, sizeMb: number): string {
  switch (reason) {
    case "changed":
      return "Your game was changed or moved after you chose it, so it wasn't updated. Go back and choose it again.";
    case "denied":
      return "Your browser didn't let this page change your game, so it's still as it was. You can download the updated game instead.";
    case "space":
      return `There isn't enough free space to update your game, so it's still as it was. Free up about ${sizeMb} MB and try again, or download the updated game instead.`;
    case "last":
      return "The new version couldn't be updated again later, so your game is still as it was. You can download the updated game instead, but keep this one.";
    case "failed":
      return `Your game couldn't be updated, so it's still as it was. Close the game if it's running, check that you have about ${sizeMb} MB free and try again, or download the updated game instead.`;
  }
}
