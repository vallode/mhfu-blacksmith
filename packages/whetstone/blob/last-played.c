/*
 * Last played (boot.lastPlayed): on the character select screen, a tab on
 * the top edge of the card of the character last saved says so.
 * src/patches/last-played.ts says what the game does.
 *
 * Hook 8 takes two calls of the routine that draws the cards. The print of a
 * card's name (rf_last_played_site) comes for each used slot just after the
 * card's window: the name is read from the save file the screen has open, so
 * where it points says which slot it is. The tab is drawn at the draw of the
 * selection highlight (rf_last_played_cursor_site), after the three cards, so
 * that the highlight doesn't go over it. The tab hangs on the card's edge, not beside the name: a JP
 * name of 8 full-width characters fills that row.
 *
 * The screen is up before any save has loaded: runtime.c registers this at
 * boot too, and it can't use rf_save_data().
 */
#include "save-file.h"

extern const u8 rf_last_played_site[];        /* its call's number: a card's name */
extern const u8 rf_last_played_cursor_site[]; /* and the highlight's */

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

/* Where the game printed the last saved card's name, until its tab is drawn. */
static struct {
  u8 *printer;
  u32 x, y;
} card;

static void tab(void) {
  const u32 x = card.x + TAB_X, y = card.y + (u32)TAB_Y;
  fill(x, y, TAB_W, TAB_H, 0xb5, 0x73, 0x42); /* the frame's orange */
  fill(x + 1, y + 1, TAB_W - 2, TAB_H - 2, 0x18, 0x14, 0x10);
  /* The game sets the glyph size again after its own text. */
  card.printer[PRINTER_GLYPH_W] = card.printer[PRINTER_GLYPH_H] = GLYPH;
  rf_call8(rf_print, (u32)card.printer, x + TEXT_X, y + TEXT_Y, (u32)"~C05Last played~C00", 0, 0, 0,
           0);
}

static void draw(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->handled) return;
  if (c->site == (u32)rf_last_played_site) {
    const u8 *last = rf_last_slot(); /* its name comes first */
    if (last && c->args[3] == (u32)last) {
      card.printer = (u8 *)c->args[0];
      card.x = c->args[1];
      card.y = c->args[2];
    }
  } else if (c->site == (u32)rf_last_played_cursor_site && card.printer) {
    c->handled = 1;
    c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
    tab();
    card.printer = 0;
  }
}

void rf_last_played_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, draw);
}
