/**
 * SipHash-2-4 (Aumasson and Bernstein): a keyed hash for short messages. A
 * linked hunter proves it holds its key with it (link.ts), and the Whetstone
 * blob has the same function in C (packages/whetstone/blob/link.c), so the two
 * are tested against the same vectors.
 */

const MASK = (1n << 64n) - 1n;

const rotl = (x: bigint, b: bigint) => ((x << b) | (x >> (64n - b))) & MASK;

function readLe64(bytes: Uint8Array, at: number): bigint {
  let x = 0n;
  for (let k = 7; k >= 0; k--) x = (x << 8n) | BigInt(bytes[at + k] ?? 0);
  return x;
}

/** The 8-byte SipHash-2-4 of `message` under a 16-byte `key`, little endian. */
export function siphash24(key: Uint8Array, message: Uint8Array): Uint8Array {
  if (key.length !== 16) throw new Error("SipHash needs a 16-byte key");
  const k0 = readLe64(key, 0);
  const k1 = readLe64(key, 8);
  let v0 = k0 ^ 0x736f6d6570736575n;
  let v1 = k1 ^ 0x646f72616e646f6dn;
  let v2 = k0 ^ 0x6c7967656e657261n;
  let v3 = k1 ^ 0x7465646279746573n;
  const round = () => {
    v0 = (v0 + v1) & MASK;
    v1 = rotl(v1, 13n) ^ v0;
    v0 = rotl(v0, 32n);
    v2 = (v2 + v3) & MASK;
    v3 = rotl(v3, 16n) ^ v2;
    v0 = (v0 + v3) & MASK;
    v3 = rotl(v3, 21n) ^ v0;
    v2 = (v2 + v1) & MASK;
    v1 = rotl(v1, 17n) ^ v2;
    v2 = rotl(v2, 32n);
  };
  const compress = (m: bigint) => {
    v3 ^= m;
    round();
    round();
    v0 ^= m;
  };
  const whole = message.length - (message.length % 8);
  for (let at = 0; at < whole; at += 8) compress(readLe64(message, at));
  let last = BigInt(message.length & 0xff) << 56n;
  for (let k = whole; k < message.length; k++)
    last |= BigInt(message[k]!) << BigInt(8 * (k - whole));
  compress(last);
  v2 ^= 0xffn;
  for (let k = 0; k < 4; k++) round();
  const out = new Uint8Array(8);
  let h = v0 ^ v1 ^ v2 ^ v3;
  for (let k = 0; k < 8; k++, h >>= 8n) out[k] = Number(h & 0xffn);
  return out;
}
