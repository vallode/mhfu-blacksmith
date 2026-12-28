/**
 * A finished image's segments, as the worker sends them to the page: ranges
 * of the user's file, new bytes, and DATA.BIN taken off its cipher (Faster
 * loading) as Blobs made a few megabytes at a time. Those are most of the
 * disc, so they're never held in the worker whole: each chunk is read,
 * transformed and handed to a Blob, which the browser keeps (on disk, past
 * what it keeps in memory).
 */
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { readSegment, segmentLength, type ImageSegment } from "whetstone/src/disc/image.js";
import type { Segment } from "./protocol.js";

/** Bytes of a transformed range read, transformed and made a Blob at a time. */
export const TRANSFORM_CHUNK = 8 << 20;

export function toSegments(
  segments: ImageSegment[],
  source: RandomAccessSource,
  /** Told how much of the transformed ranges is made, 0 to 1, after each chunk. */
  progress: (done: number) => void = () => {},
): { segments: Segment[]; transfer: ArrayBuffer[] } {
  const seenBuffers = new Set<ArrayBufferLike>();
  const out: Segment[] = [];
  const toTransform = segments.reduce(
    (sum, s) => sum + (s.kind === "transformed" ? segmentLength(s) : 0),
    0,
  );
  let transformed = 0;
  for (const s of segments) {
    if (s.kind === "original") {
      out.push({ start: s.start, end: s.end });
    } else if (s.kind === "transformed") {
      const length = segmentLength(s);
      for (let from = 0; from < length; from += TRANSFORM_CHUNK) {
        const bytes = readSegment(s, source, from, Math.min(TRANSFORM_CHUNK, length - from));
        const part = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) as BlobPart;
        out.push({ blob: new Blob([part]) });
        transformed += bytes.byteLength;
        progress(transformed / toTransform);
      }
    } else {
      const ownBuffer =
        s.data.byteOffset === 0 &&
        s.data.byteLength === s.data.buffer.byteLength &&
        !seenBuffers.has(s.data.buffer);
      if (ownBuffer) {
        seenBuffers.add(s.data.buffer);
        out.push({ data: new Uint8Array(s.data.buffer, 0, s.data.byteLength) });
      } else {
        out.push({ data: new Uint8Array(s.data) });
      }
    }
  }
  const transfer = out.flatMap((s) => ("data" in s ? [s.data.buffer as ArrayBuffer] : []));
  return { segments: out, transfer };
}
