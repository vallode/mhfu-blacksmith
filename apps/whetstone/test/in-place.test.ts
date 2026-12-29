import assert from "node:assert/strict";
import { test } from "node:test";
import {
  UpdateError,
  askToWrite,
  canWriteInPlace,
  planWrites,
  updateFailureText,
  updateInPlace,
  type DiscHandle,
  type UpdateFailure,
} from "../in-place.js";
import type { Segment } from "../protocol.js";

const SECTOR = 2048;
const MB = 1 << 20;

/** Bytes that differ from sector to sector. */
function noise(length: number, seed = 1): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  for (let i = 0, x = seed; i < length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = x >>> 16;
  }
  return out;
}

/** New bytes, as the worker sends them. */
const fresh = (bytes: Uint8Array<ArrayBuffer>): Segment => ({ blob: new Blob([bytes]) });

/** The image the download would be: what app.ts makes a Blob of. */
async function downloaded(segments: Segment[], file: Blob): Promise<Buffer> {
  const parts = segments.map((s) => ("blob" in s ? s.blob : file.slice(s.start, s.end)));
  return Buffer.from(await new Blob(parts as BlobPart[]).arrayBuffer());
}

const domError = (name: string) => new DOMException(name, name);

/** A file as the browser gives it: writes go to a copy, which `close` puts in its place. */
class FakeHandle implements DiscHandle {
  modified = 1000;
  answer: PermissionState | Error = "granted";
  /** Thrown by the step it's named for. */
  fail: Partial<Record<"create" | "getFile" | "write" | "truncate" | "close" | "abort", Error>> =
    {};
  readonly calls: string[] = [];

  constructor(public bytes: Uint8Array<ArrayBuffer>) {}

  private step(name: keyof FakeHandle["fail"]): void {
    this.calls.push(name);
    const error = this.fail[name];
    if (error) throw error;
  }

  async getFile(): Promise<File> {
    this.step("getFile");
    return new File([this.bytes], "game.iso", { lastModified: this.modified });
  }

  async requestPermission(): Promise<PermissionState> {
    if (this.answer instanceof Error) throw this.answer;
    return this.answer;
  }

  async isSameEntry(other: DiscHandle): Promise<boolean> {
    return other === this;
  }

  async createWritable({ keepExistingData }: { keepExistingData: boolean }) {
    this.step("create");
    let copy = keepExistingData ? Buffer.from(this.bytes) : Buffer.alloc(0);
    return {
      write: async (chunk: { position: number; data: Blob | BufferSource }) => {
        this.step("write");
        const data = Buffer.from(await new Blob([chunk.data]).arrayBuffer());
        const grown = Buffer.alloc(Math.max(copy.length, chunk.position + data.length));
        copy.copy(grown);
        data.copy(grown, chunk.position);
        copy = grown;
      },
      truncate: async (size: number) => {
        this.step("truncate");
        copy = Buffer.from(copy.subarray(0, size));
      },
      close: async () => {
        this.step("close");
        this.bytes = new Uint8Array(copy);
        this.modified++;
      },
      abort: async () => this.step("abort"),
    };
  }
}

/** Updates a file of `bytes` with `segments` and checks it's what the download would be. */
async function updated(bytes: Uint8Array<ArrayBuffer>, segments: Segment[]) {
  const handle = new FakeHandle(bytes);
  const picked = await handle.getFile();
  const expected = await downloaded(segments, picked);
  const plan = await updateInPlace(handle, picked, segments);
  assert.ok(Buffer.from(handle.bytes).equals(expected), "the same as the download");
  assert.equal(plan.size, expected.length);
  return { plan, handle };
}

const spans = (plan: { writes: { position: number; data: Blob }[] }) =>
  plan.writes.map(({ position, data }) => [position, data.size]);

// ---------------------------------------------------------------- planWrites

test("ranges that stay where they are aren't written, and a disc already up to date isn't opened", async () => {
  const bytes = noise(6 * SECTOR);
  const { plan, handle } = await updated(bytes, [
    { start: 0, end: 2 * SECTOR },
    fresh(bytes.slice(2 * SECTOR, 4 * SECTOR)),
    { start: 4 * SECTOR, end: 6 * SECTOR },
  ]);
  assert.deepEqual(spans(plan), []);
  assert.equal(plan.bytes, 0);
  assert.deepEqual(handle.calls, ["getFile"], "only the test's own");
});

test("of new bytes, only the sectors that differ are written, neighbours together", async () => {
  const bytes = noise(10 * SECTOR);
  const data = bytes.slice(SECTOR, 9 * SECTOR);
  // The image's sectors 2, 3 and 6 differ, and the piece's last.
  for (const sector of [1, 2, 5, 7]) data[sector * SECTOR + 9]! ^= 0xff;
  const { plan } = await updated(bytes, [
    { start: 0, end: SECTOR },
    fresh(data),
    { start: 9 * SECTOR, end: 10 * SECTOR },
  ]);
  assert.deepEqual(spans(plan), [
    [2 * SECTOR, 2 * SECTOR],
    [6 * SECTOR, SECTOR],
    [8 * SECTOR, SECTOR],
  ]);
  assert.equal(plan.bytes, 4 * SECTOR);
});

test("a piece across the blocks the file is read in is compared whole", async () => {
  const bytes = noise(3 * MB);
  const data = bytes.slice(MB - SECTOR, 2 * MB + 3 * SECTOR);
  // Either side of the piece's own block edge, and of the file's.
  for (const at of [0, SECTOR, MB - SECTOR, MB, data.length - 1]) data[at]! ^= 0xff;
  const { plan } = await updated(bytes, [
    { start: 0, end: MB - SECTOR },
    fresh(data),
    { start: 2 * MB + 3 * SECTOR, end: 3 * MB },
  ]);
  assert.deepEqual(spans(plan), [
    [MB - SECTOR, 2 * SECTOR],
    [2 * MB - 2 * SECTOR, 2 * SECTOR],
    [2 * MB + 2 * SECTOR, SECTOR],
  ]);
});

test("the file is read a block at a time, however many pieces are in it", async () => {
  const bytes = noise(2 * MB);
  const file = new Blob([bytes]);
  let reads = 0;
  const counted = {
    size: file.size,
    slice: (start: number, end: number) => (reads++, file.slice(start, end)),
  } as unknown as Blob;
  const segments: Segment[] = [];
  for (let at = 0; at < bytes.length; at += 4 * SECTOR) {
    segments.push(fresh(bytes.slice(at, at + SECTOR)));
    segments.push({ start: at + SECTOR, end: at + 4 * SECTOR });
  }
  assert.deepEqual((await planWrites(segments, counted)).writes, []);
  assert.equal(reads, 2);
});

test("ranges that move later or earlier, over each other, come from the file as it was", async () => {
  const bytes = noise(8 * SECTOR);
  const { plan } = await updated(bytes, [
    fresh(noise(2 * SECTOR, 7)),
    { start: 0, end: 3 * SECTOR }, // later, over what the next range reads
    { start: 2 * SECTOR, end: 3 * SECTOR }, // later
    { start: 7 * SECTOR, end: 8 * SECTOR }, // earlier
    { start: 7 * SECTOR, end: 8 * SECTOR }, // stays
  ]);
  assert.deepEqual(spans(plan), [
    [0, 2 * SECTOR],
    [2 * SECTOR, 3 * SECTOR],
    [5 * SECTOR, SECTOR],
    [6 * SECTOR, SECTOR],
  ]);
});

test("a long moved range is read in chunks", async () => {
  const bytes = noise(9 * MB);
  const { plan } = await updated(bytes, [fresh(new Uint8Array(SECTOR)), { start: 0, end: 9 * MB }]);
  assert.deepEqual(spans(plan), [
    [0, SECTOR],
    [SECTOR, 8 * MB],
    [SECTOR + 8 * MB, MB],
  ]);
});

test("a disc that grows is written past its end, even with zeros", async () => {
  const bytes = noise(2 * SECTOR + 100);
  const data = new Uint8Array(4 * SECTOR);
  data.set(bytes.subarray(SECTOR, 2 * SECTOR + 100));
  const { plan, handle } = await updated(bytes, [{ start: 0, end: SECTOR }, fresh(data)]);
  assert.deepEqual(spans(plan), [[2 * SECTOR, 3 * SECTOR]], "from the sector the file ends in");
  assert.ok(!handle.calls.includes("truncate"));
});

test("a disc that shrinks is cut, with nothing else to write or something", async () => {
  const bytes = noise(4 * SECTOR);
  const cut = await updated(bytes, [{ start: 0, end: 3 * SECTOR }]);
  assert.deepEqual(cut.handle.calls, ["getFile", "create", "getFile", "truncate", "close"]);
  const both = await updated(bytes, [{ start: 0, end: SECTOR }, fresh(noise(100, 5))]);
  assert.deepEqual(both.handle.calls, [
    "getFile",
    "create",
    "getFile",
    "write",
    "truncate",
    "close",
  ]);
});

// ---------------------------------------------------------------- updateInPlace

/** Tries an update that must fail for `reason`, and leave the file as it was. */
async function refused(
  reason: UpdateFailure,
  set: (handle: FakeHandle) => void,
  segments: Segment[] = [fresh(noise(SECTOR, 9))],
): Promise<FakeHandle> {
  const bytes = noise(2 * SECTOR);
  const handle = new FakeHandle(bytes);
  const picked = await handle.getFile();
  handle.calls.length = 0;
  set(handle);
  const before = handle.bytes;
  await assert.rejects(
    updateInPlace(handle, picked, segments),
    (error) => error instanceof UpdateError && error.reason === reason,
  );
  assert.equal(handle.bytes, before, "the file is as it was");
  return handle;
}

test("a file changed since it was chosen is left alone, by its size or its date", async () => {
  const dated = await refused("changed", (h) => h.modified++);
  assert.deepEqual(dated.calls, ["create", "getFile", "abort"]);
  await refused("changed", (h) => (h.bytes = noise(3 * SECTOR)));
});

test("a file that's gone is said to have moved", async () => {
  const missing = await refused("changed", (h) => (h.fail.create = domError("NotFoundError")));
  assert.deepEqual(missing.calls, ["create"], "nothing to abort");
  const later = await refused("changed", (h) => (h.fail.getFile = domError("NotFoundError")));
  assert.equal(later.calls.at(-1), "abort");
});

test("a file the browser won't read any more is said to have changed, before it's opened", async () => {
  const handle = new FakeHandle(noise(2 * SECTOR));
  const stale = {
    size: 2 * SECTOR,
    slice: () => ({ arrayBuffer: () => Promise.reject(domError("NotReadableError")) }),
  } as unknown as File;
  for (const segment of [fresh(noise(SECTOR, 9)), { start: SECTOR, end: 2 * SECTOR }]) {
    await assert.rejects(
      updateInPlace(handle, stale, [segment]),
      (error) => error instanceof UpdateError && error.reason === "changed",
    );
  }
  assert.deepEqual(handle.calls, []);
});

test("running out of memory while comparing isn't blamed on the file", async () => {
  const handle = new FakeHandle(noise(SECTOR));
  const file = {
    size: SECTOR,
    slice: () => ({ arrayBuffer: () => Promise.reject(new RangeError("allocation failed")) }),
  } as unknown as File;
  await assert.rejects(
    updateInPlace(handle, file, [fresh(noise(SECTOR, 9))]),
    (error) => error instanceof UpdateError && error.reason === "failed",
  );
  assert.deepEqual(handle.calls, []);
});

test("new bytes the browser lost aren't blamed on the file", async () => {
  const lost = {
    size: SECTOR,
    slice: () => ({ arrayBuffer: () => Promise.reject(domError("NotReadableError")) }),
  } as unknown as Blob;
  const handle = await refused("failed", () => {}, [{ blob: lost }]);
  assert.deepEqual(handle.calls, []);
});

test("a disc that can be updated isn't replaced by one that can't", async () => {
  const handle = new FakeHandle(noise(SECTOR));
  await assert.rejects(
    updateInPlace(handle, await handle.getFile(), [fresh(noise(SECTOR, 9))], "No undo record"),
    (error) => error instanceof UpdateError && error.reason === "last",
  );
  assert.deepEqual(handle.calls, ["getFile"], "only the test's own");
});

test("a failure at any step aborts the writer and says what kind it was", async () => {
  const cases: [keyof FakeHandle["fail"], string, UpdateFailure][] = [
    ["create", "NotAllowedError", "denied"],
    ["create", "SecurityError", "denied"],
    ["create", "NoModificationAllowedError", "failed"],
    ["write", "QuotaExceededError", "space"],
    ["write", "NotReadableError", "failed"],
    ["truncate", "QuotaExceededError", "space"],
    ["close", "AbortError", "failed"],
  ];
  for (const [step, name, reason] of cases) {
    const handle = await refused(reason, (h) => (h.fail[step] = domError(name)));
    assert.equal(handle.calls.at(-1), step === "create" ? "create" : "abort", `${step} ${name}`);
  }
});

test("an abort that fails too doesn't hide why, and neither does something that's no Error", async () => {
  const handle = await refused("space", (h) => {
    h.fail.write = domError("QuotaExceededError");
    h.fail.abort = new TypeError("already errored");
  });
  assert.equal(handle.calls.at(-1), "abort");
  await refused("failed", (h) => (h.fail.write = "odd" as unknown as Error));
});

test("an updated file is updated again from the file as it is then", async () => {
  const handle = new FakeHandle(noise(4 * SECTOR));
  await updateInPlace(handle, await handle.getFile(), [fresh(noise(SECTOR, 2))]);
  const picked = await handle.getFile();
  const segments: Segment[] = [{ start: 0, end: SECTOR }, fresh(noise(SECTOR, 3))];
  const expected = await downloaded(segments, picked);
  await updateInPlace(handle, picked, segments);
  assert.ok(Buffer.from(handle.bytes).equals(expected));
});

// ---------------------------------------------------------------- the browser

test("askToWrite passes only when the player agrees", async () => {
  const handle = new FakeHandle(noise(1));
  await askToWrite(handle);
  for (const answer of ["denied", "prompt", domError("SecurityError")] as const) {
    handle.answer = answer;
    await assert.rejects(
      askToWrite(handle),
      (error) => error instanceof UpdateError && error.reason === "denied",
    );
  }
});

test("canWriteInPlace is for computers whose browser has the API, and Android only to test", () => {
  const mac = {
    picker: true,
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/143.0.0.0 Safari/537.36",
    maxTouchPoints: 0,
    testing: false,
  };
  const android = {
    ...mac,
    userAgent: "Mozilla/5.0 (Linux; Android 10; K) Chrome/143.0.0.0 Mobile Safari/537.36",
    maxTouchPoints: 5,
  };
  const linux = { ...mac, userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/143.0.0.0" };
  assert.equal(canWriteInPlace(mac), true);
  assert.equal(canWriteInPlace({ ...mac, picker: false }), false);
  assert.equal(canWriteInPlace({ ...mac, picker: false, testing: true }), false);
  assert.equal(canWriteInPlace({ ...mac, maxTouchPoints: 10 }), true, "a touch screen elsewhere");
  assert.equal(canWriteInPlace(linux), true);
  assert.equal(canWriteInPlace({ ...linux, maxTouchPoints: 5 }), false, "Android's desktop site");
  assert.equal(canWriteInPlace(android), false);
  assert.equal(canWriteInPlace({ ...android, maxTouchPoints: 0 }), false);
  assert.equal(canWriteInPlace({ ...android, testing: true }), true);
});

test("a player whose file wasn't updated is offered the download, unless it changed", () => {
  for (const reason of ["denied", "space", "last", "failed"] as const) {
    assert.match(updateFailureText(reason, 774), /still as it was.*download the updated game/);
  }
  assert.match(updateFailureText("space", 774), /774 MB/);
  assert.match(updateFailureText("failed", 774), /Close the game.*774 MB/);
  assert.match(updateFailureText("changed", 774), /changed or moved.*choose it again/);
});
