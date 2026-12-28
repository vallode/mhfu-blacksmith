import assert from "node:assert/strict";
import { test } from "node:test";
import type { ImageSegment } from "whetstone/src/disc/image.js";
import { memorySource } from "whetstone/test/fixtures.js";
import { TRANSFORM_CHUNK, toSegments } from "../segments.js";

test("toSegments sends ranges as they are, and a transformed range as Blobs a chunk at a time", async () => {
  const size = TRANSFORM_CHUNK * 2 + 4096;
  const file = Buffer.alloc(size + 2048);
  for (let i = 0; i < file.length; i++) file[i] = i & 0xff;
  const flip = (bytes: Buffer) => Buffer.from(bytes.map((b) => b ^ 0xff));
  const own = Buffer.from("new bytes");
  const shared = Buffer.from("xxshared").subarray(2);
  const segments: ImageSegment[] = [
    { kind: "original", start: 0, end: 2048 },
    { kind: "data", data: own },
    { kind: "transformed", start: 2048, end: 2048 + size, transform: flip },
    { kind: "data", data: shared },
  ];
  const progress: number[] = [];
  const { segments: out, transfer } = toSegments(segments, memorySource(file), (done) =>
    progress.push(done),
  );
  assert.equal(progress.length, 3, "after each chunk");
  assert.ok(progress[0]! > 0 && progress[0]! < progress[1]! && progress[1]! < 1);
  assert.equal(progress[2], 1);
  assert.deepEqual(out[0], { start: 0, end: 2048 });
  assert.ok("data" in out[1]! && Buffer.from(out[1].data).equals(own));
  const blobs = out.slice(2, -1);
  assert.equal(blobs.length, 3, "two whole chunks and the rest");
  const made = Buffer.concat(
    await Promise.all(
      blobs.map(async (s) => Buffer.from(await (s as { blob: Blob }).blob.arrayBuffer())),
    ),
  );
  assert.ok(made.equals(flip(file.subarray(2048, 2048 + size))));
  const last = out.at(-1)!;
  assert.ok("data" in last && Buffer.from(last.data).equals(shared));
  // A buffer of its own is handed over; a view of a bigger one is copied.
  assert.equal(transfer.length, 2);
  assert.notEqual(transfer[1], shared.buffer);
});
