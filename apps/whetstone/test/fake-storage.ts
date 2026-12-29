import assert from "node:assert/strict";

/** A browser's private storage with room for `room` bytes, and its locks. */
export function fakeStorage(room = Infinity, close = () => {}) {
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
  const navigator = {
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
  return { navigator, files, held };
}
