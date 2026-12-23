/*
 * siphash.h on its own, for test/siphash.test.ts: the tag of `length` bytes at
 * `in` under the key at `key`, into `out`.
 */
#include "../siphash.h"

void rf_test_siphash(const u8 *key, const u8 *in, u32 length, u8 *out) {
  rf_siphash24(key, in, length, out);
}

void rf_init(u32 reason, u8 *save, u8 *blob, u32 *kept) {
  (void)kept;
  (void)reason;
  (void)save;
  (void)blob;
}
