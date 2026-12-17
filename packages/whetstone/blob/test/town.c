/*
 * Not a feature: an object for test/town-bank.test.ts with what the town
 * bank holds (zeroed statics, data with a pointer into a town table) and
 * code that minds rf_town_ready(), as a feature's must.
 */
#include "rf.h"

extern const u8 rf_test_table[]; /* a town table */

RF_TOWN_BEGIN
u32 rf_test_counts[64];
u8 rf_test_scratch[1000];
RF_TOWN_END
/* Data with bytes: its relocation goes into the bank's stored part. */
const u8 *rf_test_ref __attribute__((section(".town.data"))) = rf_test_table + 4;
u32 rf_test_resident = 7;

/* Adds `v` to the bank's count, and gives it plus the table's first byte: 0, untouched, without the bank. */
u32 rf_test_touch(u32 v) {
  if (!rf_town_ready()) return 0;
  rf_test_counts[0] += v;
  rf_test_scratch[999] = (u8)v;
  return rf_test_counts[0] + rf_test_table[0] + *rf_test_ref + rf_test_resident;
}
