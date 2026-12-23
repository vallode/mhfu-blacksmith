/*
 * A blob for the code loader's tests: every save load adds 1000 zenny, so
 * it's seen to run.
 */
#include "rf.h"

void rf_init(u32 reason, u8 *save, u8 *blob, u32 *kept) {
  (void)kept;
  (void)blob;
  if (reason == RF_SAVE_LOADED) *(u32 *)(save + RF_SAVE_ZENNY) += 1000;
}
