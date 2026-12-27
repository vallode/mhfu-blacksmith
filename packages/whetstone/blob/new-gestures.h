#ifndef RF_NEW_GESTURES_H
#define RF_NEW_GESTURES_H

/*
 * New gestures (new-gestures.c): puts our motions in the game's table, which
 * is read anew with each overlay. ghost-gesture.c calls it before it looks a
 * motion up, weak there: not in the blob, the game has only its own.
 */
void rf_new_gestures_ready(void) __attribute__((weak));

#endif
