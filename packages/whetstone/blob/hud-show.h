/*
 * When each of the quest HUD's parts shows, and where the item bar sits:
 * hud-show.c decides, ratio.c slides them off the screen and back.
 */
#ifndef HUD_SHOW_H
#define HUD_SHOW_H

#include "rf.h"

enum { SHOW_MAP, SHOW_ITEMS, SHOW_VITALS, SHOW_BLADE, SHOW_NAMES, SHOW_PARTS };

/* A part's frames from its place to off the screen. */
#define SHOW_OUT 6

/* Once a frame, as the game draws the part: how far out it is, 0 in place to SHOW_OUT gone. */
u32 rf_show_step(u32 part, const u8 *hud);
/* The same, without counting another frame. */
u32 rf_show_out(u32 part);
/* Whether the item bar sits at the bottom's middle. */
int rf_show_items_middle(void);

#endif
