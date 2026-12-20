/*
 * Sprint (hunter.sprint): in a quest, the dash (R held, the weapon away) of
 * a hunter no large monster has spotted is a sprint, the dash's own motion
 * played faster. src/patches/sprint.ts says what the game does.
 *
 * The dash stores its rates (+0x94, +0xD4) every frame, then calls a routine
 * with the hunter in $a0; that call is hook 8's (rf_sprint_site). Before it
 * runs, a hunter no living, uncaptured large monster in their area is
 * engaged with (rf_hunter_in_fight) gets the rate 3.25 for the game's 2.5,
 * or 4.0625 for Sprinter's 3.125 (perks-motion.c): 1.3 times either. The
 * animator plays the motion and moves the hunter at that rate, so the legs
 * keep pace. Spotted, the dash's own rate stands the next frame. Every
 * hunter's dash makes the call, each judged by their own engagement bit, as
 * every console runs the other hunters' actions itself (docs/flutes.md).
 */
#include "captured.h"
#include "rf-util.h"

extern const u8 rf_sprint_site[]; /* its call's number: the dash's call after its rates */
extern u8 rf_em_chunks[];         /* game_task's species table */

#define RATE_A 0x94
#define RATE_B 0xd4

/* IEEE-754 words (the blob is soft-float): the dash's rate, and Sprinter's. */
#define DASH_RATE 0x40200000u     /* 2.5f */
#define SPRINTER_RATE 0x40480000u /* 3.125f */
/* Each 1.3 times as fast. */
#define DASH_SPRINT 0x40500000u     /* 3.25f */
#define SPRINTER_SPRINT 0x40820000u /* 4.0625f */

/* The sprint's rate for the dash's `rate`, or `rate` when it's neither of the dash's. */
static u32 sprint_rate(u32 rate) {
  if (rate == DASH_RATE) return DASH_SPRINT;
  if (rate == SPRINTER_RATE) return SPRINTER_SPRINT;
  return rate;
}

static void call(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->site != (u32)rf_sprint_site || c->handled) return;
  u8 *h = (u8 *)c->args[0];
  if (!rf_in_ram_words(h) || rf_hunter_in_fight(*rf_monsters, rf_em_chunks, h)) return;
  u32 *a = (u32 *)(h + RATE_A);
  u32 *b = (u32 *)(h + RATE_B);
  *a = sprint_rate(*a);
  *b = sprint_rate(*b);
}

void rf_sprint_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, call);
}
