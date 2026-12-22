/*
 * Last played (boot.lastPlayed): on the character select screen, a tab on
 * the top edge of the card of the character last saved says so.
 * src/patches/last-played.ts says what the game does.
 *
 * Hook 8 takes the print of a card's name (rf_last_played_site), which the
 * game makes for each used slot just after the card's window. The name is
 * read from the save file the screen has open, so where it points says which
 * slot it is. The tab hangs on the card's edge, not beside the name: a JP
 * name of 8 full-width characters fills that row.
 *
 * The screen is up before any save has loaded: runtime.c registers this at
 * boot too, and it can't use rf_save_data().
 */
#include "rf-util.h"

extern const u8 rf_last_played_site[];     /* its call's number: a card's name */
extern u8 *const rf_last_played_select[]; /* the global holding the select object */

#define SELECT_FILE 0x94c /* the save file, as read */
#define FILE_LAST 0x24    /* u32: the slot last saved, from 1; 0 for none */
#define FILE_SLOTS 0x1000 /* the slots, each with its name first */
#define SLOT_BYTES 0x6b100
#define SLOTS 3

/* The tab, from where the name goes: across the card's top edge, short of its corner. */
#define TAB_X 58
#define TAB_Y (-14)
#define TAB_W 62
#define TAB_H 12
#define TEXT_X 4
#define TEXT_Y 1
#define GLYPH 10

static void fill(u32 x, u32 y, u32 w, u32 h, u32 r, u32 g, u32 b) {
  rf_call9(rf_fill, (u32)*rf_town_hud, x, y, w, h, r, g, b, 0xff);
}

/* The name of the slot last saved in the file the screen has open; 0 for none. */
static const u8 *last_name(void) {
  const u8 *select = *rf_last_played_select;
  if (!rf_in_ram_words(select)) return 0;
  const u8 *file = *(const u8 *const *)(select + SELECT_FILE);
  if (!rf_in_ram_words(file)) return 0;
  const u32 last = *(const u32 *)(file + FILE_LAST);
  return last && last <= SLOTS ? file + FILE_SLOTS + (last - 1) * SLOT_BYTES : 0;
}

static void name(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->site != (u32)rf_last_played_site || c->handled) return;
  const u8 *last = last_name();
  if (!last || c->args[3] != (u32)last) return;
  c->handled = 1;
  c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
  const u32 x = c->args[1] + TAB_X, y = c->args[2] + (u32)TAB_Y;
  fill(x, y, TAB_W, TAB_H, 0xb5, 0x73, 0x42); /* the frame's orange */
  fill(x + 1, y + 1, TAB_W - 2, TAB_H - 2, 0x18, 0x14, 0x10);
  /* The game sets the glyph size again after the name. */
  u8 *printer = (u8 *)c->args[0];
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  rf_call8(rf_print, (u32)printer, x + TEXT_X, y + TEXT_Y, (u32)"~C05Last played~C00", 0, 0, 0, 0);
}

void rf_last_played_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, name);
}
