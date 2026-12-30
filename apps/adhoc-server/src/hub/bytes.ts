/**
 * Reading and comparing bytes, by hand where it runs for every datagram.
 */
import {
  INIT_SIZE,
  PDP_HEADER,
  PDP_BLOCK_MAX,
  concat,
  INIT_PDP,
  INIT_PDP_UNRELIABLE,
} from "../protocol.js";

export const EMPTY = new Uint8Array(0);

export const ENCODER = new TextEncoder();

export const DECODER = new TextDecoder();

/** A chat message's 64 bytes: the text, cut at 63, then NULs. */
export function chatText(text: string): Uint8Array {
  const out = new Uint8Array(64);
  out.set(ENCODER.encode(text).subarray(0, 63));
  return out;
}

/** Longest UTF-8-valid prefix of `bytes` within `maxBytes`. */
export function utf8Prefix(bytes: Uint8Array, maxBytes: number): Uint8Array {
  if (bytes.length <= maxBytes) return bytes;
  let len = maxBytes;
  while (len > 0 && (bytes[len]! & 0xc0) === 0x80) len--;
  return bytes.subarray(0, len);
}

/**
 * A waiting PDP socket's bytes with its datagrams let go: the init, and the start of a
 * datagram still on its way, if any; undefined if one is bigger than any datagram can be.
 */
export function withoutDatagrams(buf: Uint8Array): Uint8Array | undefined {
  let at = INIT_SIZE;
  while (buf.length - at >= PDP_HEADER) {
    const size = pdpSize(buf, at);
    if (size > PDP_BLOCK_MAX * 2) return undefined;
    if (buf.length - at < PDP_HEADER + size) break;
    at += PDP_HEADER + size;
  }
  if (at === INIT_SIZE) return buf;
  if (at === buf.length) return buf.subarray(0, INIT_SIZE);
  return concat([buf.subarray(0, INIT_SIZE), buf.subarray(at)]);
}

/** A relay socket's init type and its own port, from bytes holding the init. */
export function initType(buf: Uint8Array): number {
  return (buf[0] ?? 0) | ((buf[1] ?? 0) << 8) | ((buf[2] ?? 0) << 16) | ((buf[3] ?? 0) << 24);
}

export function initPort(buf: Uint8Array): number {
  return (buf[12] ?? 0) | ((buf[13] ?? 0) << 8);
}

export function isPdp(type: number): boolean {
  return type === INIT_PDP || type === INIT_PDP_UNRELIABLE;
}

/** The payload size in the PDP datagram header at `at`, read by hand: this runs for every datagram. */
export function pdpSize(buf: Uint8Array, at: number): number {
  return (
    ((buf[at + 10] ?? 0) |
      ((buf[at + 11] ?? 0) << 8) |
      ((buf[at + 12] ?? 0) << 16) |
      ((buf[at + 13] ?? 0) << 24)) >>>
    0
  );
}

export function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  return a !== undefined && a.length === b.length && a.every((x, k) => x === b[k]);
}
