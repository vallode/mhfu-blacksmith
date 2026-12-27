#ifndef RF_AWAY_H
#define RF_AWAY_H
#include "rf.h"

/*
 * Away hunters (away.c): a hunter whose player has pressed nothing for a
 * while has their name tag's name at half brightness, with two small z's
 * after it. village-ghosts.c calls these, weak there: not in the blob, no
 * hunter is away.
 */

/* Whether the local hunter's player is away. */
u32 rf_away_now(void) __attribute__((weak));
/* The colour of the printer's that is `colour` at half brightness. */
u32 rf_away_colour(u8 *printer, u32 colour) __attribute__((weak));
/* The z's after a name that ends at `x`, its top at `y`, its glyphs `glyph_w` wide, in the printer's layer. */
void rf_away_mark(const u8 *printer, s32 x, s32 y, u32 glyph_w) __attribute__((weak));

#endif
