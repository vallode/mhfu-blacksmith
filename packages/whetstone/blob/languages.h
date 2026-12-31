#ifndef RF_LANGUAGES_H
#define RF_LANGUAGES_H
#include "rf.h"

/*
 * The languages players speak (languages.c), for the other online features,
 * weak: not in the blob, nobody says any. A set of them is a mask, a bit a
 * language by its number in languages.c's list; 0 is a player who hasn't said.
 */

/* This player's. */
u32 rf_languages_own(void) __attribute__((weak));
/* Another hunter's name tag's: `mask`'s codes, the shared ones in yellow, over a name whose middle is `middle` and top `y`, in the printer's layer. */
void rf_languages_tag(u8 *printer, u32 mask, s32 middle, s32 y) __attribute__((weak));
/*
 * Prints a hall's codes at `x`, or with `right` up to it, in the printer's
 * size and layer: of `numbers`, languages by theirs from 1 until a 0 or 8 of
 * them, `most` at most. Those this player speaks too are first, in yellow.
 */
void rf_languages_print(u8 *printer, const u8 *numbers, u32 most, s32 x, s32 y, u32 right) __attribute__((weak));

/* The window they're ticked in, menu.c's panel; the hall's list of halls opens it too (hall-marks.c). */
extern const struct rf_panel rf_languages_panel __attribute__((weak));
void rf_languages_open(void) __attribute__((weak));

#endif
