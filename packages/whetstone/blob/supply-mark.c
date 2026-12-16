/*
 * Supply and Account Items in the item pouch (the pouch.supplyMark option): in
 * the pouch's list, a small yellow tab left of a row marks an item the game
 * takes back when the quest ends, and a cyan one an Account Item, one the
 * Guild takes for Pokke Points (Mountain Herbs, Special Mushrooms, Wyvern
 * Eggs). The names keep their colour. See src/patches/supply-mark.ts, which
 * finds the game's addresses below on each disc and the calls this takes.
 *
 * Hooks: the menu hook, on the list's one call (rf_supply_mark_site), for the
 * HUD it draws with, and on each row's place call (rf_supply_mark_place_site),
 * where the tab is drawn with the HUD's fill. Only a white row is marked: a
 * greyed or picked one (Combine's) is left as it is.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/supply-mark.ts). */
extern const u8 rf_supply_mark_site[];       /* the list's call: list(hud, slots, cursor, ..) */
extern const u8 rf_supply_mark_place_site[]; /* a row's place(printer, x, y) */
extern const u8 rf_supply_mark_items[];      /* the item table */

#define ITEM_SIZE 24
#define ITEM_FLAGS 4
#define FLAG_ACCOUNT 0x02 /* "(Account Item)" in the description */
#define FLAG_SUPPLY 0x04  /* the game's own test as the quest ends */
#define WHITE 0
#define SUPPLY_RGB 0xfadc3c
#define ACCOUNT_RGB 0x40d8e8
#define OUTLINE_RGB 0x010101

/* The HUD of the list being drawn, only while it is. */
static u8 *list_hud;

static void fill(s32 x, s32 y, u32 w, u32 h, u32 rgb) {
  rf_call9(rf_fill, (u32)list_hud, (u32)x & 0xffff, (u32)y & 0xffff, w, h, rgb >> 16,
           (rgb >> 8) & 0xff, rgb & 0xff, 0xff);
}

/*
 * A bookmark tab, 6 by 7, its top-left at x, y: an outline round a 4-by-5
 * colour, the bottom cut into a notch.
 *
 *   ######
 *   #cccc#  (four rows)
 *   #c##c#
 *   ##..##
 */
static void tab(s32 x, s32 y, u32 rgb) {
  fill(x, y, 6, 6, OUTLINE_RGB);
  fill(x + 1, y + 1, 4, 5, rgb);
  fill(x + 2, y + 5, 2, 1, OUTLINE_RGB);
  fill(x, y + 6, 2, 1, OUTLINE_RGB);
  fill(x + 4, y + 6, 2, 1, OUTLINE_RGB);
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->site == (u32)rf_supply_mark_site) {
    list_hud = (u8 *)m->args[0];
    m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    m->handled = 1;
    list_hud = 0;
    return;
  }
  if (m->site != (u32)rf_supply_mark_place_site || !list_hud || (m->s2 & 0xff) != WHITE) return;
  const u32 item = *(const u16 *)m->s0; /* the row's pouch slot: {u16 item, s16 amount} */
  if (!item) return;
  const u8 flags = rf_supply_mark_items[item * ITEM_SIZE + ITEM_FLAGS];
  const u32 rgb = flags & FLAG_SUPPLY ? SUPPLY_RGB : flags & FLAG_ACCOUNT ? ACCOUNT_RGB : 0;
  if (!rgb) return;
  const s32 x = (s16)m->args[1], y = (s16)m->args[2]; /* where the name goes */
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  tab(x - 8, y + 3, rgb);
}

void rf_supply_mark_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on(RF_HOOK_MENU, menu);
}
