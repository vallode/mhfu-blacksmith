/*
 * The look of Whetstone's books over the START menu (the Bestiary and the
 * Item List): a full screen of MHFU's own art, the list in its notched window
 * frame on the left (a leather panel if rf_window isn't linked) and on the
 * right a page of native 0x8001 quest parchment under a row of tabs (a flat
 * stack of pages if HUD sprites aren't linked); and the text they print.
 *
 * Static, so each book has its own: a file includes this once, calls
 * book_open before it draws and book_close after.
 */
#ifndef RF_BOOK_H
#define RF_BOOK_H

#include "rf-util.h"

/* Weak: menu.ts provides rf_window, and each book's patch the sprites (fallback if absent). */
__attribute__((weak)) extern const u8 rf_window[];      /* window(hud, rect, text, alpha) */
__attribute__((weak)) extern const u8 rf_hud_sprite[];  /* sprite(hud, x, y, w, h, index): 0x8001 sprite */
__attribute__((weak)) extern const u8 rf_hud_sprites[]; /* HUD sprite table */

static u8 *hud;
static void fill(s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  if (w <= 0 || h <= 0) return;
  rf_call9(rf_fill, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, (rgb >> 8) & 0xff,
           rgb & 0xff, alpha);
}
static void box(s32 x, s32 y, s32 w, s32 h, u32 rgb) { fill(x, y, w, h, rgb, 0xff); }
static void frame(s32 x, s32 y, s32 w, s32 h, s32 t, u32 rgb) {
  box(x, y, w, t, rgb);
  box(x, y + h - t, w, t, rgb);
  box(x, y + t, t, h - 2 * t, rgb);
  box(x + w - t, y + t, t, h - 2 * t, rgb);
}
/* Native 0x8001 HUD texture sprites (system/resides.tmh), resident in village and quests. */
typedef struct {
  s16 u, v, w, h;
  u16 texture, set;
} rf_sprite;
#define HUD_TEX 0x8001
static const rf_sprite spr_parchment __attribute__((aligned(4))) = {89, 97, 130, 126, HUD_TEX, 0};
static const rf_sprite spr_hide __attribute__((aligned(4))) = {140, 224, 80, 32, HUD_TEX, 0};
static const rf_sprite spr_star __attribute__((aligned(4))) = {122, 1, 13, 14, HUD_TEX, 0};

static int has_sprites(void) { return rf_hud_sprite && rf_hud_sprites; }
static u32 sprite_index(const void *record) {
  return (((u32)record - (u32)rf_hud_sprites) >> 2) * 0xaaaaaaabu;
}
static void hud_sprite_at(s32 x, s32 y, s32 w, s32 h, u32 index) {
  if (w > 0 && h > 0) rf_call8(rf_hud_sprite, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, index, 0, 0);
}
static void hud_sprite(s32 x, s32 y, s32 w, s32 h, const void *record) {
  hud_sprite_at(x, y, w, h, sprite_index(record));
}

static void mh_window(s32 x, s32 y, s32 w, s32 h) {
  rf_rect r;
  r.x = (u16)x, r.y = (u16)y, r.w = (u16)w, r.h = (u16)h;
  r.glyph_w = r.glyph_h = 14;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = 16;
  rf_draw_window(hud, &r, 0, 0xff);
}

/*
 * A sheet turned a little: fallback backer when 0x8001 sprites aren't linked.
 */
#define STRIP 2
static void sheet(s32 cx, s32 cy, s32 hw, s32 hh, s32 s, s32 c, u32 rgb) {
  s32 px[4], py[4];
  const s32 dx[4] = {-hw, hw, hw, -hw}, dy[4] = {-hh, -hh, hh, hh};
  s32 y0 = 9999, y1 = -9999;
  for (u32 k = 0; k < 4; k++) {
    px[k] = cx + (dx[k] * c - dy[k] * s) / 1024;
    py[k] = cy + (dx[k] * s + dy[k] * c) / 1024;
    if (py[k] < y0) y0 = py[k];
    if (py[k] > y1) y1 = py[k];
  }
  for (s32 y = y0; y < y1; y += STRIP) {
    const s32 m = y + STRIP / 2;
    s32 l = 9999, r = -9999;
    for (u32 k = 0; k < 4; k++) {
      const u32 n = (k + 1) & 3;
      const s32 a = py[k], b = py[n];
      if (a == b || m < (a < b ? a : b) || m > (a < b ? b : a)) continue;
      const s32 x = px[k] + (px[n] - px[k]) * (m - a) / (b - a);
      if (x < l) l = x;
      if (x > r) r = x;
    }
    if (r > l) box(l, y, r - l, STRIP, rgb);
  }
}


/*
 * Text: a line built, then printed with the code-reading print. The printer
 * queues at most 128 runs a layer a frame (EU: its lists at +0x140, 12-byte
 * {x, y, attr, text} each, counts at +0x134), a run for each line and each
 * colour code, and keeps the glyph size and colour with each run. So a line
 * starts in its colour by setting the printer's (a leading code would cost
 * an empty run), changes colour mid-line only where it must, and ends a line
 * that does with ~C00.
 */
static char line[160];
static u32 used;
static const char percent_s[] = "%s";
static void put(const char *s) {
  while (*s && used < sizeof line - 1) line[used++] = *s++;
  line[used] = 0;
}
static void number(u32 n) {
  char digits[10];
  u32 k = 0;
  do digits[k++] = (char)('0' + n % 10), n /= 10;
  while (n && k < sizeof digits);
  while (k && used < sizeof line - 1) line[used++] = digits[--k];
  line[used] = 0;
}
/* Body text is 12-pixel glyphs, 6 pixels a column; titles 14, 7 a column. */
#define SMALL 12
#define LARGE 14
#define COL 6
static void print_in(s32 x, s32 y, u32 colour, u32 size) {
  /* A line that changes colour ends the coloured run with ~C00. */
  for (u32 k = 0; k + 1 < used; k++) {
    if (line[k] == '~' && line[k + 1] == 'C') {
      put("~C00");
      break;
    }
  }
  u8 *printer = *rf_printer;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = (u8)size;
  printer[PRINTER_COLOUR] = (u8)colour;
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)percent_s, (u32)line, 0, 0, 0);
  used = 0;
  line[0] = 0;
}
static void print(s32 x, s32 y, u32 colour) { print_in(x, y, colour, SMALL); }
/* Print with a 1px black drop shadow (for crisp legibility over weathered 0x8001 parchment). */
static char shadow_buf[sizeof line];
static void print_shadow_in(s32 x, s32 y, u32 colour, u32 size) {
  if (has_sprites()) {
    u32 n = 0;
    for (u32 k = 0; k < used; k++) {
      if (line[k] == '~' && k + 3 < used && line[k + 1] == 'C') {
        k += 3;
        continue;
      }
      shadow_buf[n++] = line[k];
    }
    shadow_buf[n] = 0;
    u8 *printer = *rf_printer;
    printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = (u8)size;
    printer[PRINTER_COLOUR] = 1; /* black drop shadow (INK) */
    rf_call8(rf_print, (u32)printer, (u32)(x + 1), (u32)(y + 1), (u32)percent_s, (u32)shadow_buf, 0, 0, 0);
  }
  print_in(x, y, colour, size);
}
static void print_shadow(s32 x, s32 y, u32 colour) { print_shadow_in(x, y, colour, SMALL); }

/* Colours. */
#define DESK 0x201610
#define LEATHER 0x4a3220
#define LEATHER_DARK 0x2e1e12
#define TRIM 0x8a6a40
#define BAR 0x7a5430
#define MENU_SEL 0x226834
#define MOTIF_OLIVE 0x2d4a18
#define PAPER 0xefe0bc
#define PAPER_BACK 0xdcc89e
#define PAPER_BACKER 0xc8b086
#define PAPER_EDGE 0x9c8058
#define TAB 0xd8c49a
#define BAND 0xe6d6ac
/*
 * Text colours (packages/randomfu/src/hints/style.ts): ink on paper, as the
 * perks chart; on the leather, the game's white and yellow.
 */
#define WHITE 0
#define INK 1
#define YELLOW 5
#define PEACH 6
#define GREY 10
#define TAUPE 12
#define CRIMSON 13
#define RED 19
#define C_WHITE "~C00"
#define C_INK "~C01"
#define C_YELLOW "~C05"
#define C_PEACH "~C06"
#define C_GREY "~C10"
#define C_TAUPE "~C12"
#define C_CRIMSON "~C13"
#define C_RED "~C19"

/* The layout: the list on the left, the pages on the right (480 x 272). */
#define LIST_X 8
#define LIST_Y 8
#define LIST_W 148
#define LIST_H 256
#define LIST_ROW 14
#define LIST_TOP (LIST_Y + 28)
#define LIST_ROWS 16
#define PAGE_X 170
#define PAGE_Y 12
#define PAGE_W 300
#define PAGE_H 250
#define PAGE_IN (PAGE_X + 10)

/* --- The list's frame and title: MHFU's notched rf_window (fallback to leather without rf_window). --- */
static void draw_panel(const char *title) {
  if (rf_window) {
    mh_window(LIST_X, LIST_Y, LIST_W, LIST_H);
  } else {
    box(LIST_X, LIST_Y, LIST_W, LIST_H, LEATHER);
    frame(LIST_X, LIST_Y, LIST_W, LIST_H, 2, TRIM);
    frame(LIST_X + 4, LIST_Y + 4, LIST_W - 8, LIST_H - 8, 1, LEATHER_DARK);
    for (s32 y = LIST_Y + 10; y < LIST_Y + LIST_H - 10; y += 8) box(LIST_X + LIST_W - 8, y, 1, 4, TRIM);
  }
  put(title);
  print_in(LIST_X + 12, LIST_Y + 8, YELLOW, LARGE);
  box(LIST_X + 10, LIST_Y + 25, LIST_W - 22, 1, TRIM);
}
/* The bar under the list's chosen row, whose text is at `y`. */
static void draw_chosen(s32 y) {
  box(LIST_X + 6, y - 1, LIST_W - 14, LIST_ROW, rf_window ? MENU_SEL : BAR);
  box(LIST_X + 6, y - 1, 2, LIST_ROW, 0xf0d040);
}
/* That there's more above the list's rows, which start at `y`, or below its `rows`. */
static void draw_more(s32 y, u32 rows, int above, int below) {
  if (above) box(LIST_X + LIST_W / 2 - 6, y - 4, 12, 2, TRIM);
  if (below) box(LIST_X + LIST_W / 2 - 6, y + (s32)rows * LIST_ROW - 1, 12, 2, TRIM);
}

/* --- The pages: native 0x8001 quest parchment with olive quest-sheet motifs (fallback to flat stack). --- */
static void draw_stack(void) {
  if (has_sprites()) {
    fill(PAGE_X + 3, PAGE_Y + 4, PAGE_W, PAGE_H, 0x000000, 0x68);
    hud_sprite(PAGE_X, PAGE_Y, PAGE_W, PAGE_H, &spr_parchment);
    /* Olive-green MHFU quest-sheet trident motifs along the bottom edge. */
    for (s32 mx = PAGE_X + 12; mx <= PAGE_X + PAGE_W - 22; mx += 19) {
      fill(mx, PAGE_Y + PAGE_H - 13, 2, 6, MOTIF_OLIVE, 0x88);
      fill(mx + 4, PAGE_Y + PAGE_H - 13, 2, 9, MOTIF_OLIVE, 0x88);
      fill(mx + 8, PAGE_Y + PAGE_H - 13, 2, 6, MOTIF_OLIVE, 0x88);
      fill(mx, PAGE_Y + PAGE_H - 8, 10, 2, MOTIF_OLIVE, 0x88);
    }
    return;
  }
  const s32 cx = PAGE_X + PAGE_W / 2, cy = PAGE_Y + PAGE_H / 2;
  sheet(cx + 4, cy + 3, PAGE_W / 2 + 1, PAGE_H / 2 + 1, 89, 1020, PAPER_EDGE);
  sheet(cx + 4, cy + 3, PAGE_W / 2 - 1, PAGE_H / 2 - 1, 89, 1020, PAPER_BACKER);
  sheet(cx - 3, cy + 1, PAGE_W / 2 + 1, PAGE_H / 2 + 1, -54, 1023, PAPER_EDGE);
  sheet(cx - 3, cy + 1, PAGE_W / 2 - 1, PAGE_H / 2 - 1, -54, 1023, PAPER_BACK);
  fill(PAGE_X + 3, PAGE_Y + 3, PAGE_W, PAGE_H, 0x000000, 0x60);
  box(PAGE_X, PAGE_Y, PAGE_W, PAGE_H, PAPER);
  frame(PAGE_X, PAGE_Y, PAGE_W, PAGE_H, 1, PAPER_EDGE);
  box(PAGE_X + 6, PAGE_Y + 22, 1, PAGE_H - 28, 0xd8b8a0);
}

/* The page's tabs from x, `gap` between their names, with the L and R that turn them. */
static void draw_tabs(const char *const *names, u32 count, u32 tab, s32 x, s32 gap) {
  const int spr = has_sprites();
  const s32 pad = gap < 12 ? gap / 2 : 6;
  for (u32 p = 0; p < count; p++) {
    const s32 w = (s32)rf_columns(names[p]) * COL;
    if (p == tab) {
      if (spr) {
        fill(x - pad, PAGE_Y + 3, w + 2 * pad, 15, 0x261a10, 0xa8);
        fill(x - pad, PAGE_Y + 17, w + 2 * pad, 2, 0xf0d040, 0xff);
      } else {
        box(x - pad, PAGE_Y + 3, w + 2 * pad, 15, TAB);
        box(x - pad, PAGE_Y + 3, w + 2 * pad, 1, PAPER_EDGE);
      }
    }
    put(names[p]);
    print_shadow(x, PAGE_Y + 5, p == tab ? (spr ? YELLOW : CRIMSON) : (spr ? WHITE : TAUPE));
    x += w + gap;
  }
  fill(PAGE_X + 8, PAGE_Y + 19, PAGE_W - 16, 1, spr ? 0x3b2c1e : PAPER_EDGE, spr ? 0x90 : 0xff);
  put("~B04");
  print(PAGE_X + 8, PAGE_Y + 4, WHITE);
  put("~B05");
  print(PAGE_X + PAGE_W - 22, PAGE_Y + 4, WHITE);
}

/* What book_open changes of the HUD's and the printer's, for book_close to put back. */
static u8 book_was[5];
/* Draws from here on over everything, on a dark desk; 0 while there's no printer to do it with. */
static int book_open(u8 *q) {
  u8 *printer = *rf_printer;
  if (!printer) return 0;
  hud = q;
  book_was[0] = printer[PRINTER_GLYPH_W], book_was[1] = printer[PRINTER_GLYPH_H];
  book_was[2] = printer[PRINTER_COLOUR], book_was[3] = printer[PRINTER_LAYER];
  book_was[4] = q[HUD_LAYER];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  fill(0, 0, 480, 272, DESK, 0xe8);
  return 1;
}
static void book_close(void) {
  u8 *printer = *rf_printer;
  printer[PRINTER_GLYPH_W] = book_was[0], printer[PRINTER_GLYPH_H] = book_was[1];
  printer[PRINTER_COLOUR] = book_was[2], printer[PRINTER_LAYER] = book_was[3];
  hud[HUD_LAYER] = book_was[4];
}

#endif
