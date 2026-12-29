/**
 * `node:crypto` for the browser build: the synchronous SHA-1 and SHA-256
 * Whetstone needs (quest checksums, the button icons' check), with the same `createHash`
 * interface. Tested against Node's own (test/shims.test.ts), so the
 * browser makes the same disc as Node.
 */
import { Buffer } from "buffer";

const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));

function compressSha256(h: Uint32Array, view: DataView, at: number, w: Uint32Array): void {
  for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
  for (let i = 16; i < 64; i++) {
    const w15 = w[i - 15]!;
    const w2 = w[i - 2]!;
    const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
    const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
    w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
  }
  let a = h[0]!;
  let b = h[1]!;
  let c = h[2]!;
  let d = h[3]!;
  let e = h[4]!;
  let f = h[5]!;
  let g = h[6]!;
  let hh = h[7]!;
  for (let i = 0; i < 64; i++) {
    const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const ch = (e & f) ^ (~e & g);
    const t1 = (hh + S1 + ch + K256[i]! + w[i]!) >>> 0;
    const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + maj) >>> 0;
    hh = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }
  h[0] = (h[0]! + a) >>> 0;
  h[1] = (h[1]! + b) >>> 0;
  h[2] = (h[2]! + c) >>> 0;
  h[3] = (h[3]! + d) >>> 0;
  h[4] = (h[4]! + e) >>> 0;
  h[5] = (h[5]! + f) >>> 0;
  h[6] = (h[6]! + g) >>> 0;
  h[7] = (h[7]! + hh) >>> 0;
}

function compressSha1(h: Uint32Array, view: DataView, at: number, w: Uint32Array): void {
  for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
  for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
  let a = h[0]!;
  let b = h[1]!;
  let c = h[2]!;
  let d = h[3]!;
  let e = h[4]!;
  for (let i = 0; i < 80; i++) {
    // No array of the two: this loop hashes every quest, and allocating in it is slow.
    let f: number;
    let k: number;
    if (i < 20) {
      f = (b & c) | (~b & d);
      k = 0x5a827999;
    } else if (i < 40) {
      f = b ^ c ^ d;
      k = 0x6ed9eba1;
    } else if (i < 60) {
      f = (b & c) | (b & d) | (c & d);
      k = 0x8f1bbcdc;
    } else {
      f = b ^ c ^ d;
      k = 0xca62c1d6;
    }
    const t = (rotl(a, 5) + f + e + k + w[i]!) >>> 0;
    e = d;
    d = c;
    c = rotl(b, 30) >>> 0;
    b = a;
    a = t;
  }
  h[0] = (h[0]! + a) >>> 0;
  h[1] = (h[1]! + b) >>> 0;
  h[2] = (h[2]! + c) >>> 0;
  h[3] = (h[3]! + d) >>> 0;
  h[4] = (h[4]! + e) >>> 0;
}

/** One hash's running state: whole 64-byte blocks go in as they arrive, the rest waits in a block. */
class Stream {
  private readonly h: Uint32Array;
  private readonly w: Uint32Array;
  private readonly block = new Uint8Array(64);
  private readonly blockView = new DataView(this.block.buffer);
  /** How many bytes of `block` are filled, 0 to 63. */
  private buffered = 0;
  private totalBytes = 0;

  constructor(private readonly algorithm: "sha1" | "sha256") {
    this.h =
      algorithm === "sha1"
        ? new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0])
        : new Uint32Array([
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
            0x5be0cd19,
          ]);
    this.w = new Uint32Array(algorithm === "sha1" ? 80 : 64);
  }

  private compress(h: Uint32Array, view: DataView, at: number): void {
    if (this.algorithm === "sha1") compressSha1(h, view, at, this.w);
    else compressSha256(h, view, at, this.w);
  }

  update(data: Uint8Array): void {
    this.totalBytes += data.length;
    let offset = 0;
    if (this.buffered > 0) {
      const take = Math.min(64 - this.buffered, data.length);
      this.block.set(data.subarray(0, take), this.buffered);
      this.buffered += take;
      offset = take;
      if (this.buffered === 64) {
        this.compress(this.h, this.blockView, 0);
        this.buffered = 0;
      }
    }
    const remaining = data.length - offset;
    const full = remaining - (remaining % 64);
    if (full > 0) {
      const view = new DataView(data.buffer, data.byteOffset + offset, full);
      for (let at = 0; at < full; at += 64) this.compress(this.h, view, at);
      offset += full;
    }
    const rest = data.length - offset;
    if (rest > 0) {
      this.block.set(data.subarray(offset), 0);
      this.buffered = rest;
    }
  }

  /** The digest of everything updated so far, without disturbing the state (so it can be called again). */
  finish(): Uint8Array {
    const h = this.h.slice();
    const final = new Uint8Array(this.buffered <= 55 ? 64 : 128);
    final.set(this.block.subarray(0, this.buffered));
    final[this.buffered] = 0x80;
    const view = new DataView(final.buffer);
    const bitsHigh = Math.floor(this.totalBytes / 0x20000000);
    const bitsLow = (this.totalBytes % 0x20000000) * 8;
    view.setUint32(final.length - 8, bitsHigh);
    view.setUint32(final.length - 4, bitsLow);
    for (let at = 0; at < final.length; at += 64) this.compress(h, view, at);
    const bytes = new Uint8Array(this.algorithm === "sha1" ? 20 : 32);
    const out = new DataView(bytes.buffer);
    for (let i = 0; i < h.length; i++) out.setUint32(i * 4, h[i]!);
    return bytes;
  }
}

function hashBytes(algorithm: "sha1" | "sha256", data: Uint8Array): Uint8Array {
  const stream = new Stream(algorithm);
  stream.update(data);
  return stream.finish();
}

export function sha256(data: Uint8Array): Uint8Array {
  return hashBytes("sha256", data);
}

export function sha1(data: Uint8Array): Uint8Array {
  return hashBytes("sha1", data);
}

class Hash {
  private readonly stream: Stream;

  constructor(algorithm: "sha1" | "sha256") {
    this.stream = new Stream(algorithm);
  }

  update(data: string | Uint8Array, encoding?: BufferEncoding): this {
    this.stream.update(typeof data === "string" ? Buffer.from(data, encoding ?? "utf8") : data);
    return this;
  }

  digest(): Buffer;
  digest(encoding: BufferEncoding): string;
  digest(encoding?: BufferEncoding): Buffer | string {
    const bytes = this.stream.finish();
    const out = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return encoding ? out.toString(encoding) : out;
  }
}

export function createHash(algorithm: string): Hash {
  const name = algorithm.toLowerCase();
  if (name !== "sha1" && name !== "sha256") {
    throw new Error(`The browser build only has sha1 and sha256, not ${algorithm}`);
  }
  return new Hash(name);
}

export function randomBytes(size: number): Buffer {
  const out = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += 65536) {
    globalThis.crypto.getRandomValues(out.subarray(offset, Math.min(offset + 65536, size)));
  }
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}
