/*
 * Stay in bed: after the House's bed, the hunter stays lying, with the
 * house's music, until △, ○, × or □, then gets up as usual. See
 * src/patches/stay-in-bed.ts, which finds the game's call below on each disc.
 *
 * Hooks: the menu hook's call of the bed's save dialogs, poll(hunter), which
 * the lying hunter's action makes every frame and which gives 1 once they're
 * done and the game goes on, 2 for Exit game. This holds its 1 back: the
 * hunter's step (`+0x1D5`, 0 or 1 in the game's action) becomes 2, which the
 * action runs as 1, and the dialogs aren't polled again. A new press then
 * gives the 1. The pad hook keeps the buttons.
 */
#include "rf.h"

/* Found per disc (src/patches/stay-in-bed.ts). */
extern const u8 rf_bed_poll[]; /* poll(hunter): the bed's save dialogs */

#define H_STEP 0x1d5
#define STEP_RESTING 2
#define WAKE 0xf000 /* △, ○, × and □ */

static u32 held;   /* this frame's buttons */
static u32 before; /* the last resting frame's */

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled || call->game != rf_bed_poll) return;
  u8 *hunter = (u8 *)call->args[0];
  call->handled = 1;
  if (hunter[H_STEP] == STEP_RESTING) {
    call->result = (held & ~before & WAKE) != 0;
  } else {
    call->result = (s32)rf_call8(call->game, (u32)hunter, 0, 0, 0, 0, 0, 0, 0);
    if (call->result != 1) return;
    hunter[H_STEP] = STEP_RESTING;
    call->result = 0;
  }
  /* A button already down, as the dialog's last answer may be, doesn't wake. */
  before = held;
}

static void pad(u8 *ctrl) { held = *(u32 *)(ctrl + 4); }

void rf_stay_in_bed_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  held = before = 0;
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
