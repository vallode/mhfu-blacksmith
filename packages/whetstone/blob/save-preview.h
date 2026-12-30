/*
 * The hunters on the character select screen (save-preview.c), whom the game
 * dresses from the save file's slots before any of them has loaded: what a
 * feature keeps in a save is read there from the hunter's own slot.
 */
#ifndef RF_SAVE_PREVIEW_H
#define RF_SAVE_PREVIEW_H
#include "rf.h"

/*
 * While that screen shows its hunters, where hunter n's save would start: SAVE_FILE and
 * the offsets after it are in the slot, nothing before. 0 on any other screen.
 */
const u8 *rf_save_preview(u32 n);

/* Whetstone's data in such a save, or 0 for a character it hasn't had yet. */
static inline const struct rf_save_data *rf_preview_data(const u8 *save) {
  const struct rf_save_data *d = (const struct rf_save_data *)(save + RF_SAVE_DATA);
  return d->magic == RF_SAVE_DATA_MAGIC ? d : 0;
}
static inline const struct rf_save_more *rf_preview_more(const u8 *save) {
  const struct rf_save_more *m = (const struct rf_save_more *)(save + RF_SAVE_MORE);
  return m->magic == RF_SAVE_MORE_MAGIC ? m : 0;
}

#endif
