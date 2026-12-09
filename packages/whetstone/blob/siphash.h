/*
 * SipHash-2-4 (Aumasson and Bernstein), for link.c's proof that a game holds
 * its link key: the ad hoc server checks it with the same function
 * (apps/adhoc-server/src/siphash.ts), and blob/test/siphash.c runs the
 * reference vectors on the tests' CPU.
 *
 * Every rotate and shift is by a constant, so clang keeps the 64-bit sums
 * inline: the blob has no libgcc for a variable one.
 */
#ifndef RF_SIPHASH_H
#define RF_SIPHASH_H
#include "rf.h"

typedef unsigned long long rf_u64;

#define RF_ROTL(x, b) (rf_u64)(((x) << (b)) | ((x) >> (64 - (b))))

static inline rf_u64 rf_le64(const u8 *p) {
  return (rf_u64)(p[0] | p[1] << 8 | p[2] << 16 | (u32)p[3] << 24) |
         (rf_u64)(p[4] | p[5] << 8 | p[6] << 16 | (u32)p[7] << 24) << 32;
}

#define RF_SIPROUND                                                                                \
  do {                                                                                             \
    v0 += v1;                                                                                      \
    v1 = RF_ROTL(v1, 13);                                                                          \
    v1 ^= v0;                                                                                      \
    v0 = RF_ROTL(v0, 32);                                                                          \
    v2 += v3;                                                                                      \
    v3 = RF_ROTL(v3, 16);                                                                          \
    v3 ^= v2;                                                                                      \
    v0 += v3;                                                                                      \
    v3 = RF_ROTL(v3, 21);                                                                          \
    v3 ^= v0;                                                                                      \
    v2 += v1;                                                                                      \
    v1 = RF_ROTL(v1, 17);                                                                          \
    v1 ^= v2;                                                                                      \
    v2 = RF_ROTL(v2, 32);                                                                          \
  } while (0)

/* The 8-byte tag of `length` bytes under a 16-byte key, little endian, into `out`. */
static void rf_siphash24(const u8 *key, const u8 *in, u32 length, u8 *out) {
  const rf_u64 k0 = rf_le64(key), k1 = rf_le64(key + 8);
  rf_u64 v0 = k0 ^ 0x736f6d6570736575ULL;
  rf_u64 v1 = k1 ^ 0x646f72616e646f6dULL;
  rf_u64 v2 = k0 ^ 0x6c7967656e657261ULL;
  rf_u64 v3 = k1 ^ 0x7465646279746573ULL;
  const u32 whole = length & ~7u;
  for (u32 at = 0; at < whole; at += 8) {
    const rf_u64 m = rf_le64(in + at);
    v3 ^= m;
    RF_SIPROUND;
    RF_SIPROUND;
    v0 ^= m;
  }
  /* The last block: what's left, and the length in its top byte. */
  u8 last[8] = {0};
  for (u32 k = 0; k < (length & 7); k++) last[k] = in[whole + k];
  last[7] = (u8)length;
  const rf_u64 b = rf_le64(last);
  v3 ^= b;
  RF_SIPROUND;
  RF_SIPROUND;
  v0 ^= b;
  v2 ^= 0xff;
  RF_SIPROUND;
  RF_SIPROUND;
  RF_SIPROUND;
  RF_SIPROUND;
  const rf_u64 h = v0 ^ v1 ^ v2 ^ v3;
  for (u32 k = 0; k < 4; k++) {
    out[k] = (u8)((u32)h >> (8 * k));
    out[4 + k] = (u8)((u32)(h >> 32) >> (8 * k));
  }
}
#endif
