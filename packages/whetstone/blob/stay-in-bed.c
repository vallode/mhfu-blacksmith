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
extern const u8 rf_bed_roll[]; /* roll(save): what a quest's end does for the village */
extern u8 *const rf_bed_save[]; /* the global holding the save */
extern const u8 rf_bed_farm[];  /* farm(object): the quest end's restock of the farm */
extern u32 *const rf_bed_farm_object[]; /* the global holding its object */
extern const u8 rf_bed_stay[];  /* 2 when the hunter stays lying (an extern's never 0) */
extern const u8 rf_bed_cycle[]; /* 2 when resting rolls the village */

#define STEP_RESTING 2
#define WAKE 0xf000 /* △, ○, × and □ */

static u32 held;   /* this frame's buttons */
static u32 before; /* the last resting frame's */

static void rested(void) {
  if (rf_village_night_roll) rf_village_night_roll();
  if (rf_elite_rested) rf_elite_rested();
  if (rf_cook_off_rested) rf_cook_off_rested();
  if ((u32)rf_bed_cycle != 2) return;
  /* The pacts' and Request Board's rounds move on with the village (pact.c, requests.c). */
  if (rf_pact_rested) rf_pact_rested();
  if (rf_requests_rested) rf_requests_rested();
  rf_call8(rf_bed_roll, (u32)*rf_bed_save, 0, 0, 0, 0, 0, 0, 0);
  /* The Seed Shed replants first, as before the quest end's restock (farm-upgrades.c). */
  if (rf_harvest_restock) rf_harvest_restock();
  rf_call8(rf_bed_farm, (u32)*rf_bed_farm_object, 0, 0, 0, 0, 0, 0, 0);
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled || call->game != rf_bed_poll) return;
  u8 *hunter = (u8 *)call->args[0];
  call->handled = 1;
  if ((u32)rf_bed_stay != 2) {
    /* As the game: its 1 gets the hunter up, and this is the once it comes. */
    call->result = (s32)rf_call8(call->game, (u32)hunter, 0, 0, 0, 0, 0, 0, 0);
    if (call->result == 1) rested();
    return;
  }
  if (hunter[HUNTER_STEP] == STEP_RESTING) {
    call->result = (held & ~before & WAKE) != 0;
  } else {
    call->result = (s32)rf_call8(call->game, (u32)hunter, 0, 0, 0, 0, 0, 0, 0);
    if (call->result != 1) return;
    rested();
    hunter[HUNTER_STEP] = STEP_RESTING;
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
  if ((u32)rf_bed_stay == 2) rf_on(RF_HOOK_PAD, pad);
}
