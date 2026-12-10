/*
 * Supply items in the item pouch (the pouch.supplyMark option): in the pouch's
 * list, the names of the items the game takes back when the quest ends are
 * yellow. See src/patches/supply-mark.ts, which finds the game's addresses below
 * on each disc and the call this takes.
 *
 * Hooks: the menu hook, on the pouch list's colour call for a row
 * (rf_supply_mark_site). Only a white row is recoloured: a greyed or picked
 * one (Combine's) keeps the game's colour.
 */
#include "rf.h"

/* Found per disc (src/patches/supply-mark.ts). */
extern const u8 rf_supply_mark_site[];  /* the colour call's site */
extern const u8 rf_supply_mark_items[]; /* the item table */

#define ITEM_SIZE 24
#define ITEM_FLAGS 4
#define FLAG_SUPPLY 0x04 /* the game's own test as the quest ends */
#define WHITE 0
#define YELLOW 5

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->site != (u32)rf_supply_mark_site || m->handled || (m->args[1] & 0xff) != WHITE) return;
  const u32 item = *(const u16 *)m->s0; /* the row's pouch slot: {u16 item, s16 amount} */
  if (!item || !(rf_supply_mark_items[item * ITEM_SIZE + ITEM_FLAGS] & FLAG_SUPPLY)) return;
  m->result = (s32)rf_forward(m, m->args[0], YELLOW, m->args[2], m->args[3]);
  m->handled = 1;
}

void rf_supply_mark_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on(RF_HOOK_MENU, menu);
}
