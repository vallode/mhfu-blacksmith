import assert from "node:assert/strict";
import { test } from "node:test";
import type { ImageSegment } from "whetstone/src/disc/image.js";
import { memorySource } from "whetstone/test/fixtures.js";
import { NoRoomError, PieceStore, type OverflowFile } from "../piece-store.js";
import type { Segment } from "../protocol.js";
import { CHUNK, toSegments } from "../segments.js";

const size = CHUNK * 2 + 4096;
const file = Buffer.alloc(size + 2048);
for (let i = 0; i < file.length; i++) file[i] = (i * 7 + (i >> 12)) & 0xff;
const flip = (bytes: Buffer) => Buffer.from(bytes.map((b) => b ^ 0xff));
const segments: ImageSegment[] = [
  { kind: "original", start: 0, end: 2048 },
  { kind: "data", data: Buffer.from("new bytes") },
  { kind: "transformed", start: 2048, end: 2048 + size, transform: flip },
  { kind: "data", data: Buffer.from("xxshared").subarray(2) },
];
const image = Buffer.concat([
  file.subarray(0, 2048),
  Buffer.from("new bytes"),
  flip(file.subarray(2048, 2048 + size)),
  Buffer.from("shared"),
]);

/** The disc as the page puts it together. */
async function assemble(made: Segment[]): Promise<Buffer> {
  const parts = made.map((s) => ("blob" in s ? s.blob : file.subarray(s.start, s.end)));
  return Buffer.from(await new Blob(parts as BlobPart[]).arrayBuffer());
}

/** A browser with room for `room` Blobs, and a file for the rest. */
function browser(room: number) {
  const written: Buffer[] = [];
  let opened = 0;
  const overflow: OverflowFile = {
    write: async (bytes) => void written.push(Buffer.from(bytes)),
    finish: async () => new Blob(written as BlobPart[]),
    discard: async () => {},
  };
  const store = new PieceStore(
    () => room-- > 0,
    async () => {
      opened++;
      return overflow;
    },
  );
  return { store, written, opened: () => opened };
}

test("toSegments sends ranges as they are, and new bytes as Blobs a chunk at a time", async () => {
  const { store, opened } = browser(Infinity);
  const progress: number[] = [];
  const made = await toSegments(segments, memorySource(file), store, (done) => progress.push(done));
  assert.deepEqual(made[0], { start: 0, end: 2048 });
  assert.equal(made.length, 6, "a range, two pieces of data and three chunks");
  assert.ok((await assemble(made)).equals(image));
  assert.equal(progress.length, 5, "after each piece");
  assert.ok(progress.every((done, i) => i === 0 || done > progress[i - 1]!));
  assert.equal(progress.at(-1), 1);
  assert.equal(opened(), 0);
});

test("what the browser drops goes in the file, from the first piece it dropped", async () => {
  for (const room of [0, 2, 4]) {
    const { store, written, opened } = browser(room);
    const made = await toSegments(segments, memorySource(file), store);
    assert.ok((await assemble(made)).equals(image), `room for ${room}`);
    assert.equal(written.length, 5 - room);
    assert.equal(opened(), 1);
  }
});

test("no room in the file either, or no file, is a NoRoomError with the reason", async () => {
  const fails = (name: string) => async () => {
    throw new Error(name);
  };
  const works: OverflowFile = {
    write: async () => {},
    finish: async () => new Blob(),
    discard: async () => {},
  };
  const opens: [string, () => Promise<OverflowFile>][] = [
    ["none", fails("none")],
    ["full", async () => ({ ...works, write: fails("full") })],
    ["unfinished", async () => ({ ...works, finish: fails("unfinished") })],
  ];
  for (const [reason, open] of opens) {
    const store = new PieceStore(() => false, open);
    await assert.rejects(toSegments(segments, memorySource(file), store), (error) => {
      assert.ok(error instanceof NoRoomError);
      assert.match(String(error.cause), new RegExp(reason));
      return true;
    });
  }
});
