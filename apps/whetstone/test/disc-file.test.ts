import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { clearDiscFiles, holdDiscFile, openDiscFile } from "../disc-file.js";
import { fakeStorage } from "./fake-storage.js";

const real = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
afterEach(() => Object.defineProperty(globalThis, "navigator", real));

function browser(...args: Parameters<typeof fakeStorage>) {
  const { navigator: value, ...storage } = fakeStorage(...args);
  Object.defineProperty(globalThis, "navigator", { value, configurable: true });
  return storage;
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

test("a write there's no room for fails, and leaves the files nobody holds alone", async () => {
  const { files } = browser(30);
  const old = await make(10);
  // Its page may have closed since this run began, with its download going.
  old.release();
  await assert.rejects(make(21), /QuotaExceededError/);
  assert.ok(files.has(old.name));
});

test("without such storage, clearing does nothing and opening fails", async () => {
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
  await clearDiscFiles();
  await assert.rejects(openDiscFile());
});
