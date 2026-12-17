/*
 * The game's input lock, as its shops and dialogues hold it, for a window of
 * ours that takes the buttons (intro.c, perks.c, pact-window.c, hunt-stats.c,
 * chef-duel.c). Each object that includes this has a lock of its own.
 * (save-anywhere.c and photo.c take it by rules of their own: over a lock the
 * game holds, and for a while after.)
 */
#ifndef RF_PAD_LOCK_H
#define RF_PAD_LOCK_H
#include "rf.h"

static u32 pad_locked; /* the lock is ours */

/*
 * Takes the lock, or with `on` 0 gives it back; left alone if the game holds
 * it. `pad` is the pad object, 0 while there's none.
 */
static void lock_pad(u8 *pad, int on) {
  if (!pad) return;
  if (on && !pad_locked && !pad[PAD_LOCK]) {
    pad[PAD_LOCK] = 1;
    pad_locked = 1;
  } else if (!on && pad_locked) {
    pad[PAD_LOCK] = 0;
    pad_locked = 0;
  }
}

#endif
