import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { clearDiscFiles, holdDiscFile, openDiscFile } from "../disc-file.js";

const real = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
afterEach(() => Object.defineProperty(globalThis, "navigator", real));

/** A browser's private storage with room for `room` bytes, and its locks. */
function browser(room = Infinity, close = () => {}) {
  const files = new Map<string, Buffer>();
  const held: { name: string }[] = [];
  const used = () => [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0);
  const root = {
    async *keys() {
      yield* [...files.keys()];
    },
    getFileHandle: async (name: string) => {
      assert.ok(
        held.some((lock) => lock.name === name),
        "locked before it's made",
      );
      files.set(name, Buffer.alloc(0));
      return {
        getFile: async () => new Blob([files.get(name)! as BlobPart]),
        createSyncAccessHandle: async () => ({
          write(bytes: Uint8Array) {
            if (used() + bytes.length > room) throw new Error("QuotaExceededError");
            files.set(name, Buffer.concat([files.get(name)!, bytes]));
            return bytes.length;
          },
          close,
        }),
      };
    },
    removeEntry: async (name: string) => void files.delete(name),
  };
  const value = {
    storage: { getDirectory: async () => root },
    locks: {
      async request(name: string, _: object, use: () => Promise<void>) {
        const lock = { name };
        held.push(lock);
        await use();
        held.splice(held.indexOf(lock), 1);
      },
      query: async () => ({ held: [...held] }),
    },
  };
  Object.defineProperty(globalThis, "navigator", { value, configurable: true });
  return { files, held };
}

/** A finished file of `size` bytes. */
async function make(size: number) {
  const file = await openDiscFile();
  await file.write(new Uint8Array(size).fill(size));
  return { ...file, blob: await file.finish() };
}

test("a file gives back what was written, and discard deletes it", async () => {
  const { files, held } = browser();
  const { blob } = await make(3);
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [3, 3, 3]);
  const file = await openDiscFile();
  await file.write(new Uint8Array(5));
  assert.equal(files.size, 2);
  await file.discard();
  await clearDiscFiles();
  assert.equal(files.size, 1);
  assert.equal(held.length, 1);
});

test("discard deletes a file that can't be closed", async () => {
  const { files, held } = browser(Infinity, () => {
    throw new Error("InvalidStateError");
  });
  const file = await openDiscFile();
  await assert.rejects(file.discard(), /InvalidStateError/);
  await clearDiscFiles();
  assert.equal(files.size, 0);
  assert.equal(held.length, 0);
});

test("a file is cleared only once both its worker and its page let it go", async () => {
  const { files } = browser();
  const file = await make(1);
  const release = await holdDiscFile(file.name);
  files.set("not-ours", Buffer.alloc(1));
  await clearDiscFiles();
  assert.equal(files.size, 2);
  file.release();
  await clearDiscFiles();
  assert.equal(files.size, 2, "the page shows its download");
  release();
  await clearDiscFiles();
  assert.deepEqual([...files.keys()], ["not-ours"]);
});

test("a file out of room takes that of the ones nobody holds", async () => {
  const { files } = browser(30);
  const old = await make(10);
  const shown = await make(10);
  old.release();
  const next = await make(20);
  assert.equal(next.blob.size, 20);
  assert.deepEqual([...files.keys()], [shown.name, next.name]);
  await assert.rejects(make(1), /QuotaExceededError/);
});

test("without such storage, clearing does nothing and opening fails", async () => {
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
  await clearDiscFiles();
  await assert.rejects(openDiscFile());
});
