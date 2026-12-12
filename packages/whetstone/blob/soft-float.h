/*
 * Floats without an FPU, worked as the PSP's FPU does (round to nearest
 * even), on a float's bits: damage numbers' (damage.c) and Bloodthirst's
 * (pact-keep.c), so both count a hit's HP as the monster's update does.
 */
#ifndef RF_SOFT_FLOAT_H
#define RF_SOFT_FLOAT_H
#include "rf.h"

/* A float's bits to an int, toward zero. */
static inline s32 rf_ftoi(u32 f) {
  s32 e = (s32)((f >> 23) & 0xff) - 127;
  if (e < 0) return 0;
  if (e > 30) e = 30;
  u32 m = (f & 0x7fffff) | 0x800000;
  u32 v = e >= 23 ? m << (e - 23) : m >> (23 - e);
  return (f >> 31) ? -(s32)v : (s32)v;
}

/* A positive m x 2^e (m under 2^60) as a float's bits, rounded to nearest even as the FPU does. */
static inline u32 rf_to_float(unsigned long long m, s32 e) {
  if (!m) return 0;
  while (m < (1ULL << 26)) m <<= 1, e--;
  u32 sticky = 0;
  while (m >= (1ULL << 27)) sticky |= (u32)m & 1, m >>= 1, e++;
  const u32 low = ((u32)m & 7) | sticky;
  m >>= 3;
  e += 3;
  if (low > 4 || (low == 4 && (m & 1))) m++;
  if (m == (1ULL << 24)) m >>= 1, e++;
  return (u32)(e + 23 + 127) << 23 | ((u32)m & 0x7fffff);
}

/* Two positive floats' product, and two whole numbers' quotient (under 2^16), as the FPU's. */
static inline u32 rf_mul_f(u32 a, u32 b) {
  if (!a || !b) return 0;
  const unsigned long long m = (unsigned long long)((a & 0x7fffff) | 0x800000) * ((b & 0x7fffff) | 0x800000);
  return rf_to_float(m, (s32)((a >> 23) & 0xff) + (s32)((b >> 23) & 0xff) - 2 * (127 + 23));
}
static inline u32 rf_div_n(u32 a, u32 b) {
  unsigned long long q = a / b;
  u32 r = a % b;
  for (u32 k = 0; k < 40; k++) { /* long division: no 64-bit divide in the blob */
    r <<= 1;
    q <<= 1;
    if (r >= b) r -= b, q |= 1;
  }
  return rf_to_float(q << 1 | (r != 0), -41);
}
static inline u32 rf_float_n(u32 n) { return rf_to_float(n, 0); }

/*
 * The HP n part damage takes, as the monster's update works it out: n as a
 * float times the defense multiplier, rounded to a float, cut to a whole
 * number, and at least 1 (so 10 at 0.7, a float a hair under it, takes 7).
 */
static inline u32 rf_damage_taken(u32 n, u32 defense) {
  if (!n) return 0;
  const s32 v = rf_ftoi(rf_mul_f(rf_float_n(n), defense));
  return v < 1 ? 1 : v > 0x7fff ? 0x7fff : (u32)v;
}

#endif
