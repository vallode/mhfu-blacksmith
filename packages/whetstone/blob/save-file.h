/*
 * The save file as Load Game and the boot's autoload read it from the memory
 * stick, which is there before any save has loaded: rf_save_data() isn't.
 * docs/boot.md, "Last played". Its patch gives `rf_last_played_select`
 * (findTitleGlobals, src/patches/boot.ts).
 */
#ifndef RF_SAVE_FILE_H
#define RF_SAVE_FILE_H
#include "rf-util.h"

extern u8 *const rf_last_played_select[]; /* the global holding the select object */

#define SELECT_FILE 0x94c /* the save file, as read */
#define FILE_LAST 0x24    /* u32: the slot last saved, from 1; 0 for none */
#define FILE_SLOTS 0x1000 /* the slots, each with its name first */
#define SLOT_BYTES 0x6b100
#define SLOT_FROM 0x4a0 /* where in the save a slot's first byte loads to */
#define SLOTS 3

/* The slot last saved in the file the select object has open; 0 for none. */
static inline const u8 *rf_last_slot(void) {
  const u8 *select = *rf_last_played_select;
  if (!rf_in_ram_words(select)) return 0;
  const u8 *file = *(const u8 *const *)(select + SELECT_FILE);
  if (!rf_in_ram_words(file)) return 0;
  const u32 last = *(const u32 *)(file + FILE_LAST);
  return last && last <= SLOTS ? file + FILE_SLOTS + (last - 1) * SLOT_BYTES : 0;
}

#endif
