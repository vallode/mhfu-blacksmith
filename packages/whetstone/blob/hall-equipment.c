/*
 * Hall equipment (hall.equipment): the Gathering Hall's Item Box opens as
 * the house's does, with Change Equipment. See src/patches/hall-equipment.ts,
 * which finds the game's addresses below on each disc and the call this takes.
 *
 * Hook: the menu hook's call of the Item Box menu's init(menu, farm) in the
 * case for a box without Change Equipment (type 7), which the farm's box and
 * the hall's share (rf_hall_box_site). With the hunter in the hall this makes
 * the call with `farm` 0, as the house's box does; elsewhere it's the game's.
 *
 * A hook rather than new words in the case: FUComplete's "Full chest
 * guildhall (offline)" writes jumps over that case's words each time the
 * village's code loads, and comes back to this call, so the case keeps the
 * game's own words.
 */
#include "rf.h"

/* Found per disc (src/patches/hall-equipment.ts). */
extern const u8 rf_hall_box_site[];    /* the init call's site */
extern const u8 rf_hall_box_hunter[];  /* hunter(players, index): the local hunter */
extern u8 *const rf_hall_box_players[];

#define SAVE_PLAYER 0x28   /* u8: the local hunter's index */
#define HUNTER_STAGE 0x29a /* u16 */
#define HALL_STAGE 0x55

static u8 *save; /* from rf_init, which registers the hook once a save is loaded */

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->site != (u32)rf_hall_box_site) return;
  u8 *hunter = ((u8 * (*)(u8 *, u32)) rf_hall_box_hunter)(*rf_hall_box_players, save[SAVE_PLAYER]);
  if (!hunter || *(u16 *)(hunter + HUNTER_STAGE) != HALL_STAGE) return;
  m->result = (s32)rf_forward(m, m->args[0], 0, m->args[2], m->args[3]);
  m->handled = 1;
}

void rf_hall_equipment_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, menu);
}
