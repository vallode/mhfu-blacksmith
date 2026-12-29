/**
 * The files in the site's own storage (the origin private file system) that
 * take what the browser has no room for as Blobs (`piece-store.ts`). Each has
 * a lock of the same name, and one whose lock nobody holds may be deleted.
 * The worker holds it from before the file is made until its next run, and
 * the page while it shows the download, so the file outlives a worker that
 * crashes. A download goes on after its page has closed or patched again, and
 * nothing says when it's finished: the page doesn't clear files soon after one
 * starts (`app.ts`).
 */
import type { OverflowFile } from "./piece-store.js";

const PREFIX = "whetstone-disc-";

/** What's used of FileSystemSyncAccessHandle, which only the WebWorker lib declares. */
interface SyncAccessHandle {
  write(bytes: Uint8Array, options: { at: number }): number;
  /** Older browsers give a promise. Closing it again does nothing. */
  close(): void | Promise<void>;
}
type SyncFileHandle = FileSystemFileHandle & {
  createSyncAccessHandle(): Promise<SyncAccessHandle>;
};

export interface DiscFile extends OverflowFile {
  name: string;
  /** Lets it be deleted, once the page has let it go too. */
  release(): void;
}

/** Keeps a file from being deleted. Resolves once it's held, with what lets it go. */
export function holdDiscFile(name: string): Promise<() => void> {
  return new Promise((held, failed) => {
    navigator.locks
      .request(name, { mode: "shared" }, () => new Promise<void>((release) => held(release)))
      .catch(failed);
  });
}

/** Deletes the files nobody holds. Never fails: there may be no such storage. */
export async function clearDiscFiles(): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    const entries = root as unknown as { keys(): AsyncIterable<string> };
    for await (const name of entries.keys()) if (name.startsWith(PREFIX)) names.push(name);
    // Asked for after the files: each is locked before it's made.
    const { held = [] } = await navigator.locks.query();
    const inUse = new Set(held.map((lock) => lock.name));
    await Promise.allSettled(
      names.filter((name) => !inUse.has(name)).map((name) => root.removeEntry(name)),
    );
  } catch {
    // Nothing was kept there, then.
  }
}

/** Opens an empty file, held. Out of room, it takes that of the files nobody holds. */
export async function openDiscFile(): Promise<DiscFile> {
  const root = await navigator.storage.getDirectory();
  const name = PREFIX + crypto.randomUUID();
  const release = await holdDiscFile(name);
  const remove = async () => {
    await root.removeEntry(name).catch(() => {});
    release();
  };
  let file: SyncFileHandle;
  let access: SyncAccessHandle;
  try {
    file = (await root.getFileHandle(name, { create: true })) as SyncFileHandle;
    access = await file.createSyncAccessHandle();
  } catch (error) {
    await remove();
    throw error;
  }
  let at = 0;
  const write = (bytes: Uint8Array) => {
    const n = access.write(bytes, { at });
    if (n !== bytes.byteLength) throw new Error(`Wrote ${n} of ${bytes.byteLength} bytes`);
    at += n;
  };
  return {
    name,
    release,
    async write(bytes) {
      try {
        write(bytes);
      } catch {
        // Even one still downloading: more often that download has failed for
        // want of room, and this run is the player trying again.
        await clearDiscFiles();
        write(bytes);
      }
    },
    async finish() {
      await access.close();
      return file.getFile();
    },
    async discard() {
      try {
        await access.close();
      } finally {
        await remove();
      }
    },
  };
}
