/*
 * What a list window's rows of settings draw beside their names and values
 * (menu.c, photo-panel.c): a switch's tick box, a choice's pips and the
 * cursor, and where they go in a list RF_ROW_COLUMNS wide.
 * docs/ui.md, "Settings rows". After rf-util.h; needs its rf_fill.
 */
#ifndef ROWS_H
#define ROWS_H

#define RF_ROW_COLUMNS 32
#define RF_ROW_VALUE_X 191 /* values centre at the list's x + this */
#define RF_ROW_ARROWS_X 141 /* from its text's x: 5 left of the game's, as the values are */
#define RF_ROW_ARROWS_W 0x46
#define RF_ROW_ARROWS_ALPHA 0xf0
/* A switch's box and a button's icon, right of the longest value, both centred under R's: the list's x + these. */
#define RF_ROW_TICK_X (RF_ROW_VALUE_X + 30)
#define RF_ROW_BUTTON_X (RF_ROW_VALUE_X + 27)
#define RF_ROW_TICK 9
#define RF_ROW_CURSOR 6 /* the arrow's width, in the column before the names */

static void row_fill(u8 *q, u32 x, u32 y, u32 w, u32 h, u32 rgb) {
  rf_call9(rf_fill, (u32)q, x, y, w, h, rgb >> 16 & 0xff, rgb >> 8 & 0xff, rgb & 0xff, 0xff);
}

/* A switch's box, `y` its row's text. */
static void row_tick(u8 *q, u32 x, u32 y, u32 on) {
  y += 2;
  row_fill(q, x, y, RF_ROW_TICK, RF_ROW_TICK, 0xc8c8b4);
  row_fill(q, x + 1, y + 1, RF_ROW_TICK - 2, RF_ROW_TICK - 2, 0x1c2010);
  if (on) row_fill(q, x + 2, y + 2, RF_ROW_TICK - 4, RF_ROW_TICK - 4, 0xffff50);
}

/*
 * A pip for each of a choice's `n` values, centred under the value, the one it's on
 * brighter. The letters end at y + 10 and the row's line is at y + 14: a pip a
 * pixel tall is clear of both, with the value level with its name. More than
 * fit between the arrows are narrower.
 */
#define ROW_PIPS_WIDE 12
static void row_pips(u8 *q, u32 middle, u32 y, u32 n, u32 at) {
  const u32 step = n > ROW_PIPS_WIDE ? 4 : 5, w = step - 2;
  u32 x = middle - (n * step - (step - w)) / 2;
  for (u32 k = 0; k < n; k++, x += step) row_fill(q, x, y + 12, w, 1, k == at ? 0xffff50 : 0x808478);
}

/* The cursor, drawn: a "▶" is tiny in FUComplete's font. `x` and `y` are its row's text. */
static void row_cursor(u8 *q, u32 x, u32 y) {
  for (u32 k = 0; k < RF_ROW_CURSOR; k++) row_fill(q, x - 1 + k, y + 1 + k, 1, 2 * (RF_ROW_CURSOR - k) - 1, 0xffff50);
}

#endif
