/**
 * A finished image's segments, as the worker sends them to the page: ranges
 * of the user's file, and new bytes as Blobs. DATA.BIN taken off its cipher
 * (Faster loading) is most of the disc, so new bytes are never held in the
 * worker whole: each chunk is read, transformed and handed to a `PieceStore`,
 * which sees that the browser keeps it.
 */
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { readSegment, segmentLength, type ImageSegment } from "whetstone/src/disc/image.js";
import type { PieceStore } from "./piece-store.js";
import type { Segment } from "./protocol.js";

/** The most new bytes read, transformed and stored at a time. */
export const CHUNK = 8 << 20;

export async function toSegments(
  segments: ImageSegment[],
  source: RandomAccessSource,
  store: PieceStore,
  /** Told how much of the new bytes is stored, 0 to 1, after each chunk. */
  progress: (done: number) => void = () => {},
): Promise<Segment[]> {
  const out: (Segment | { piece: number })[] = [];
  const total = segments.reduce(
    (sum, s) => sum + (s.kind === "original" ? 0 : segmentLength(s)),
    0,
  );
  let stored = 0;
  for (const s of segments) {
    if (s.kind === "original") {
      out.push({ start: s.start, end: s.end });
      continue;
    }
    const length = segmentLength(s);
    for (let from = 0; from < length; from += CHUNK) {
      const bytes = readSegment(s, source, from, Math.min(CHUNK, length - from));
      out.push({ piece: await store.add(bytes) });
      stored += bytes.byteLength;
      progress(stored / total);
    }
  }
  const blobs = await store.finish();
  return out.map((s) => ("piece" in s ? { blob: blobs[s.piece]! } : s));
}
