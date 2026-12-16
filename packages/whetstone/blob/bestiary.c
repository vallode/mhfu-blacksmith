/*
 * The Bestiary (setting monsterList.bestiary): the game's Monster List
 * (START, Reference, Monster List), gutted and made a monster book, in a
 * quest as in the village. It's drawn full screen over the menu: the
 * families and their monsters in MHFU's notched window frame on the left
 * (falling back to a leather panel if rf_window isn't linked), and on the
 * right a Guild Hall folio page on native 0x8001 quest parchment (falling
 * back to a flat stack of pages if HUD sprites aren't linked):
 *
 * - Overview: its name and family, the game's own description, its large
 *   stylized monster icon (36x36 cell of texture 0x8002 set 11 framed on
 *   0x8001 dark hide), how many the hunter slew and captured (the save's
 *   counts) beside the Guild Card's crowns for its group (the HUD's gold
 *   and silver crowns, with the gold one smaller for a mini), what it's weak
 *   to (native 0x8001 gold stars), and its weak spot.
 * - Hitzones: a cutaway of the monster seen side on, each part coloured by
 *   how well the chosen kind of damage goes in (cut, impact, shot or an
 *   element), and the table of every part's values.
 * - Status: its poison, paralysis, sleep and KO tolerances with native
 *   0x8001 status icons and visual tolerance bars, and base HP.
 *
 * Up and down pick a monster, left and right jump a family, L and R turn the
 * page, △ and □ change the kind of damage the cutaway shows. ○ goes back to
 * Reference and START closes the menu: the game's Reference does both
 * before it runs the list, as it did for its own.
 *
 * It runs on hook 8's calls of the list's run and draw (rf_bestiary_site:
 * Reference's `run(menu, buttons)` and `draw(menu)` of it), in place of the
 * game's. The table (rf_bestiary) is built per disc by
 * src/patches/bestiary.ts: hitzones and tolerances from the disc's
 * game_task (only in memory during a quest), names, descriptions and
 * stylized monster icon UVs from the disc, and the cutaways from
 * src/bestiary-art.ts. Cut, impact and shot show as icons
 * (bestiary-icons.h). The HUD's draw list takes about 3,600 fills a frame;
 * this stays well below 2,500 on every page.
 */
#include "rf.h"
#include "rf-util.h"
#include "bestiary-icons.h"

/* Found per disc (src/patches/menu.ts, src/patches/bestiary.ts). */
/* Weak: menu.ts provides rf_window; bestiary.ts provides rf_hud_sprite/sprites (fallback if absent). */
__attribute__((weak)) extern const u8 rf_window[];      /* window(hud, rect, text, alpha) */
__attribute__((weak)) extern const u8 rf_hud_sprite[];  /* sprite(hud, x, y, w, h, index): 0x8001 sprite */
__attribute__((weak)) extern const u8 rf_hud_sprites[]; /* HUD sprite table */
/* Weak: left out on a disc whose crown code isn't found (src/patches/monster-hp.ts), and then no crowns show. */
__attribute__((weak)) extern const u8 rf_crowns[];              /* the Guild Card's crown table */
__attribute__((weak)) extern const u8 *const rf_crown_groups[]; /* by emID: its group's emIDs */
/* Built per disc (src/patches/bestiary.ts). */
extern const u8 rf_bestiary[];
/* Hook 8's site for the list's run call; its draw call's follows. */
extern const u8 rf_bestiary_site[];

/* --- The table: entry, part and header must match src/patches/bestiary.ts. --- */
#define FAMILIES 8
#define ZONE_ROWS 8
#define MAX_PARTS 8
#define COLUMNS 9 /* cut, impact, shot, fire, water, ice, thunder, dragon, KO */
struct part {
  u32 name;
  u8 row, table, values[COLUMNS], pad;
};
struct entry {
  u32 name, desc, art; /* offsets from the table's start; desc 0 for none */
  u8 em, family, parts, rows;
  u16 hp;
  u16 status[4][3]; /* poison, paralysis, sleep, KO: initial, increase, duration (poison: damage) */
  u8 zone[ZONE_ROWS][COLUMNS];
  u8 book[2]; /* the Info books that unlock it: item ID - 830 (Lynian Info is 1), 0 for none; either opens it */
  u8 icon_u, icon_v, icon_has, pad; /* stylized 36x36 monster icon cell on texture 0x8002 set 11 */
  struct part part[MAX_PARTS];
};
_Static_assert(sizeof(struct part) == 16, "part");
_Static_assert(sizeof(struct entry) == 248, "entry");
struct header {
  u16 count, families;
  u32 family_name[FAMILIES];
};
#define ART_W 104
#define ART_H 44
#define ART_BODY 15
#define ART_EDGE 0x10
#define IMMUNE 0xffff

/*
 * The save's item flags: a bit per item ID (u32s from here), set when the
 * game's shops hand over an Info book (831 to 859), as the Info items' own
 * bookshelf pages read it (lobby_task.ovl).
 */
#define SAVE_ITEM_FLAGS 0x6ac54
#define BOOK_FIRST 830

static u8 *save;
static const struct header *table(void) { return (const struct header *)rf_bestiary; }
static const struct entry *entry(u32 k) {
  return (const struct entry *)(rf_bestiary + sizeof(struct header)) + k;
}
static const char *str(u32 offset) { return (const char *)rf_bestiary + offset; }

/* --- The book's state. --- */
#define MAX_MONSTERS 96
static u8 order[MAX_MONSTERS]; /* entries by family, in the table's order within one */
static u8 family_start[FAMILIES + 1];
static u32 total;
static u32 cursor; /* into order */
static u32 page;   /* PAGE_* */
static u32 kind;   /* the damage the cutaway shows: into KINDS */
static u32 top;    /* the list's first row shown */
#define PAGE_OVERVIEW 0
#define PAGE_HITZONES 1
#define PAGE_STATUS 2
#define PAGES 3

/* The kinds the cutaway shows, by their column, in the game's order of elements. */
static const u8 kinds[] = {0, 1, 2, 3, 4, 6, 5, 7};
static const char *const kind_names[] = {"Cut", "Impact", "Shot", "Fire", "Water", "Thunder", "Ice", "Dragon"};
#define KINDS 8

/* Whether the hunter has bought a book for entry `k`; a monster without one is always known. */
static u32 known(u32 k) {
  const struct entry *e = entry(k);
  if (!e->book[0] && !e->book[1]) return 1;
  for (u32 i = 0; i < 2; i++) {
    const u32 id = e->book[i] + BOOK_FIRST;
    if (e->book[i] && ((*(const u32 *)(save + SAVE_ITEM_FLAGS + (id >> 5) * 4) >> (id & 31)) & 1)) return 1;
  }
  return 0;
}
static u32 visible(u32 at) { return known(order[at]); }

static void sort(void) {
  const struct header *h = table();
  const u32 count = h->count < MAX_MONSTERS ? h->count : MAX_MONSTERS;
  total = 0;
  for (u32 f = 0; f < FAMILIES; f++) {
    family_start[f] = (u8)total;
    for (u32 k = 0; k < count; k++) {
      if (entry(k)->family == f) order[total++] = (u8)k;
    }
  }
  family_start[FAMILIES] = (u8)total;
}
static u32 family_of(u32 at) {
  u32 f = 0;
  while (f + 1 < FAMILIES && at >= family_start[f + 1]) f++;
  return f;
}

/* The cursor moves to the nearest monster that's known, `dir` steps at a time (wrapping), or stays if none is. */
static void step(s32 dir) {
  u32 at = cursor;
  for (u32 n = 0; n < total; n++) {
    at = dir > 0 ? (at + 1 < total ? at + 1 : 0) : (at ? at - 1 : total - 1);
    if (visible(at)) {
      cursor = at;
      return;
    }
  }
}
/* Keeps the cursor on a known monster (the save changes between visits). */
static void settle(void) {
  if (total && !visible(cursor)) step(1);
}

static void run(u32 b) {
  if (!total) return;
  settle();
  if (b & RF_BUTTON_UP) step(-1);
  if (b & RF_BUTTON_DOWN) step(1);
  if (b & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
    /* The next (or previous) family with a known monster, at its first. */
    u32 f = family_of(cursor);
    for (u32 n = 0; n < FAMILIES; n++) {
      f = (b & RF_BUTTON_RIGHT) ? (f + 1) % FAMILIES : (f + FAMILIES - 1) % FAMILIES;
      u32 first = family_start[f];
      while (first < family_start[f + 1] && !visible(first)) first++;
      if (first < family_start[f + 1]) {
        cursor = first;
        break;
      }
    }
  }
  if (b & RF_BUTTON_L) page = (page + PAGES - 1) % PAGES;
  if (b & RF_BUTTON_R) page = (page + 1) % PAGES;
  if (b & RF_BUTTON_TRIANGLE) kind = (kind + 1) % KINDS;
  if (b & RF_BUTTON_SQUARE) kind = (kind + KINDS - 1) % KINDS;
}

/* --- Drawing. --- */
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
/* A colour times n/8. */
static u32 shade(u32 rgb, u32 n) {
  return ((((rgb >> 16) & 0xff) * n / 8) << 16) | ((((rgb >> 8) & 0xff) * n / 8) << 8) |
         ((rgb & 0xff) * n / 8);
}

/* The icon of a physical damage column (cut, impact, shot), its top left at (x, y). */
static void icon(u32 column, s32 x, s32 y, u32 alpha) {
  for (u32 k = icon_starts[column]; k < icon_starts[column + 1]; k++) {
    const struct icon_rect *q = &icon_rects[k];
    fill(x + q->x, y + q->y, q->w, q->h, q->rgb, alpha);
  }
}

/* Native 0x8001 HUD texture sprites (system/resides.tmh), resident in village and quests. */
typedef struct {
  s16 u, v, w, h;
  u16 texture, set;
} rf_sprite;
#define HUD_TEX 0x8001
#define MON_ICON_TEX 0x8002
static const rf_sprite spr_parchment __attribute__((aligned(4))) = {89, 97, 130, 126, HUD_TEX, 0};
static const rf_sprite spr_hide __attribute__((aligned(4))) = {140, 224, 80, 32, HUD_TEX, 0};
static const rf_sprite spr_star __attribute__((aligned(4))) = {122, 1, 13, 14, HUD_TEX, 0};
static const rf_sprite spr_poison __attribute__((aligned(4))) = {216, 37, 12, 13, HUD_TEX, 0};
static const rf_sprite spr_para __attribute__((aligned(4))) = {204, 20, 12, 15, HUD_TEX, 0};
static const rf_sprite spr_sleep __attribute__((aligned(4))) = {192, 20, 12, 15, HUD_TEX, 0};
static const rf_sprite spr_ko __attribute__((aligned(4))) = {228, 37, 12, 14, HUD_TEX, 0};
static rf_sprite spr_monster __attribute__((aligned(4))) = {0, 0, 36, 36, MON_ICON_TEX, 11};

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

/*
 * A crown not yet won: its silhouette in dark ink, w×h (16×12 for the big
 * crown, 12×9 for the mini): three points over a body and a band.
 */
static void crown_shadow(s32 x, s32 y, s32 w, s32 h) {
  static const u8 parts[][4] = {
      /* x, y, w, h on a 16×12 crown */
      {1, 1, 3, 4}, {7, 0, 2, 5}, {12, 1, 3, 4}, {2, 4, 12, 4}, {1, 8, 14, 3},
  };
  for (u32 k = 0; k < sizeof parts / sizeof parts[0]; k++) {
    const u8 *p = parts[k];
    const s32 px = x + p[0] * w / 16, py = y + p[1] * h / 12;
    const s32 pw = (p[0] + p[2]) * w / 16 - p[0] * w / 16, ph = (p[1] + p[3]) * h / 12 - p[1] * h / 12;
    fill(px, py, pw, ph, 0x3b2c1e, 0xb0);
  }
}

/*
 * The Guild Card's crowns for em's group, as the card gives them: its
 * largest record across the group against the gold and silver thresholds,
 * its smallest against the mini one. *big is GOLD_CROWN_SPRITE,
 * SILVER_CROWN_SPRITE or 0, *mini 1 for a mini crown. Returns 0 if the group
 * has no crowns (or the table isn't linked).
 */
static u32 crowns(u32 em, u32 *big, u32 *mini) {
  *big = *mini = 0;
  if (!rf_crowns || !rf_crown_groups || !save) return 0;
  for (u32 i = 0; i < CROWN_ENTRIES; i++) {
    const u8 *c = rf_crowns + i * CROWN_BYTES;
    const s32 silver = *(const s16 *)(c + CROWN_SILVER), gold = *(const s16 *)(c + CROWN_GOLD),
              small = *(const s16 *)(c + CROWN_MINI);
    if (!silver && !gold && !small) continue;
    const u8 *group = rf_crown_groups[c[CROWN_GROUP]];
    if (!group) continue;
    u32 member = 0;
    for (u32 k = 0; k < EM_SPECIES && group[k] != CROWN_GROUP_END; k++) member |= group[k] == em;
    if (!member) continue;
    s32 largest = 0, smallest = 0;
    for (u32 k = 0; k < EM_SPECIES && group[k] != CROWN_GROUP_END; k++) {
      const s32 l = *(const u16 *)(save + SAVE_LARGEST + group[k] * 2);
      const s32 s = *(const u16 *)(save + SAVE_SMALLEST + group[k] * 2);
      if (l > largest) largest = l;
      if (s && (!smallest || s < smallest)) smallest = s;
    }
    if (largest && largest >= gold) *big = GOLD_CROWN_SPRITE;
    else if (largest && largest >= silver) *big = SILVER_CROWN_SPRITE;
    *mini = smallest && smallest <= small;
    return 1;
  }
  return 0;
}

typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

static void mh_window(s32 x, s32 y, s32 w, s32 h) {
  rf_rect r;
  r.x = (u16)x, r.y = (u16)y, r.w = (u16)w, r.h = (u16)h;
  r.glyph_w = r.glyph_h = 14;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = 16;
  ((void (*)(u8 *, rf_rect *, const char *, u32))rf_window)(hud, &r, 0, 0xff);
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
/* n right-aligned in `width` columns. */
static void number_in(u32 n, u32 width) {
  u32 digits = 1;
  for (u32 v = n; v >= 10; v /= 10) digits++;
  while (digits++ < width) put(" ");
  number(n);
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

/* --- The list: MHFU's notched rf_window frame (fallback to leather without rf_window). --- */
static void draw_list(void) {
  const int notched = rf_window != 0;
  if (notched) {
    mh_window(LIST_X, LIST_Y, LIST_W, LIST_H);
  } else {
    box(LIST_X, LIST_Y, LIST_W, LIST_H, LEATHER);
    frame(LIST_X, LIST_Y, LIST_W, LIST_H, 2, TRIM);
    frame(LIST_X + 4, LIST_Y + 4, LIST_W - 8, LIST_H - 8, 1, LEATHER_DARK);
    for (s32 y = LIST_Y + 10; y < LIST_Y + LIST_H - 10; y += 8) box(LIST_X + LIST_W - 8, y, 1, 4, TRIM);
  }
  put("Bestiary");
  print_in(LIST_X + 12, LIST_Y + 8, YELLOW, LARGE);
  box(LIST_X + 10, LIST_Y + 25, LIST_W - 22, 1, TRIM);

  /* Rows: each family's name, and the cursor's family's monsters under it. */
  const u32 open = family_of(cursor);
  u32 rows = 0, at = 0;
  for (u32 f = 0; f < FAMILIES; f++) {
    if (family_start[f + 1] == family_start[f]) continue;
    rows++;
    if (f == open) {
      at = rows + (cursor - family_start[f]);
      rows += family_start[f + 1] - family_start[f];
    }
  }
  /* Scroll so the cursor's row shows, with its family's name above it when it can. */
  if (at < top + 1) top = at > 1 ? at - 1 : 0;
  if (at >= top + LIST_ROWS) top = at - LIST_ROWS + 1;
  if (rows <= LIST_ROWS) top = 0;
  u32 row = 0;
  for (u32 f = 0; f < FAMILIES; f++) {
    if (family_start[f + 1] == family_start[f]) continue;
    if (row >= top && row < top + LIST_ROWS) {
      const s32 y = LIST_TOP + (s32)(row - top) * LIST_ROW;
      put(f == open ? "- " : "+ ");
      put(str(table()->family_name[f]));
      print(LIST_X + 10, y, f == open ? PEACH : TAUPE);
    }
    row++;
    if (f != open) continue;
    for (u32 k = family_start[f]; k < family_start[f + 1]; k++, row++) {
      if (row < top || row >= top + LIST_ROWS) continue;
      const s32 y = LIST_TOP + (s32)(row - top) * LIST_ROW;
      if (k == cursor) {
        box(LIST_X + 6, y - 1, LIST_W - 14, LIST_ROW, notched ? MENU_SEL : BAR);
        box(LIST_X + 6, y - 1, 2, LIST_ROW, 0xf0d040);
      }
      if (visible(k)) {
        put(str(entry(order[k])->name));
        print(LIST_X + 20, y, k == cursor ? YELLOW : WHITE);
      } else {
        put("???");
        print(LIST_X + 20, y, GREY);
      }
    }
  }
  /* More above or below. */
  if (top > 0) box(LIST_X + LIST_W / 2 - 6, LIST_TOP - 4, 12, 2, TRIM);
  if (top + LIST_ROWS < rows) box(LIST_X + LIST_W / 2 - 6, LIST_TOP + LIST_ROWS * LIST_ROW, 12, 2, TRIM);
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

static const char *const page_names[PAGES] = {"Overview", "Hitzones", "Status"};
static void draw_tabs(void) {
  const int spr = has_sprites();
  s32 x = PAGE_X + 34;
  for (u32 p = 0; p < PAGES; p++) {
    const s32 w = (s32)rf_length(page_names[p]) * COL + 12;
    if (p == page) {
      if (spr) {
        fill(x - 6, PAGE_Y + 3, w, 15, 0x261a10, 0xa8);
        fill(x - 6, PAGE_Y + 17, w, 2, 0xf0d040, 0xff);
      } else {
        box(x - 6, PAGE_Y + 3, w, 15, TAB);
        box(x - 6, PAGE_Y + 3, w, 1, PAPER_EDGE);
      }
    }
    put(page_names[p]);
    print_shadow(x, PAGE_Y + 5, p == page ? (spr ? YELLOW : CRIMSON) : (spr ? WHITE : TAUPE));
    x += w + 10;
  }
  fill(PAGE_X + 8, PAGE_Y + 19, PAGE_W - 16, 1, spr ? 0x3b2c1e : PAPER_EDGE, spr ? 0x90 : 0xff);
  put("~B04");
  print(PAGE_X + 8, PAGE_Y + 4, WHITE);
  put("~B05");
  print(PAGE_X + PAGE_W - 22, PAGE_Y + 4, WHITE);
}

/* How well damage of a column goes in at value v: 0 (barely) to 4 (a weak spot). */
static u32 tier(u32 column, u32 v) {
  static const u8 physical[4] = {20, 30, 40, 50}, element[4] = {10, 15, 20, 30};
  const u8 *t = column < 3 ? physical : element;
  u32 n = 0;
  while (n < 4 && v >= t[n]) n++;
  return n;
}
static const u32 tiers[5] = {0x6c7078, 0xa8a088, 0xe0b440, 0xe07020, 0xc02418};
#define BODY_COLOUR 0x8c7c64

/* The cutaway: the monster's cells, each its row's tier for the kind of damage chosen. */
#define CELL 2
static void cutaway(const struct entry *e, s32 x0, s32 y0) {
  const u8 *art = rf_bestiary + e->art;
  const u32 column = kinds[kind];
  for (u32 y = 0; y < ART_H; y++) {
    const u32 runs = *art++;
    for (u32 k = 0; k < runs; k++, art += 3) {
      const u32 cell = art[2], row = cell & 15;
      u32 rgb = row < e->rows && row < ZONE_ROWS ? tiers[tier(column, e->zone[row][column])]
                                                 : BODY_COLOUR;
      if (cell & ART_EDGE) rgb = shade(rgb, 5);
      box(x0 + art[0] * CELL, y0 + (s32)y * CELL, art[1] * CELL, CELL, rgb);
    }
  }
}

/*
 * A star per tier above 1, for the overview's weaknesses: the named part that
 * takes it best. Not every zone row: the Hermitaurs' and Ceanataurs' tables
 * end in a row of 100s that no part is, which gave every element 3 stars.
 */
static u32 stars(const struct entry *e, u32 column) {
  u32 best = 0;
  for (u32 p = 0; p < e->parts && p < MAX_PARTS; p++) {
    if (e->part[p].values[column] > best) best = e->part[p].values[column];
  }
  const u32 t = tier(column, best);
  return t > 1 ? t - 1 : 0;
}

static void draw_overview(const struct entry *e) {
  const int spr = has_sprites();
  const u32 title_c = spr ? YELLOW : CRIMSON;
  const u32 body_c = spr ? WHITE : INK;
  const u32 label_c = spr ? PEACH : TAUPE;
  const u32 dim_c = spr ? TAUPE : GREY;
  const char *c_body = spr ? C_WHITE : C_INK;
  const char *c_label = spr ? C_PEACH : C_TAUPE;

  s32 y = PAGE_Y + 24;
  put(str(e->name));
  print_shadow_in(PAGE_IN, y, title_c, LARGE);
  const char *family = str(table()->family_name[e->family]);
  put(family);
  print_shadow(PAGE_X + PAGE_W - 10 - (s32)rf_length(family) * COL, y + 2, label_c);
  y += 20;
  /* The game's description, a line at a time. */
  if (e->desc) {
    const char *s = str(e->desc);
    while (*s) {
      while (*s && *s != '\n' && used < sizeof line - 1) line[used++] = *s++;
      line[used] = 0;
      if (*s == '\n') s++;
      print_shadow(PAGE_IN, y, body_c);
      y += 14;
    }
  } else {
    put("The Guild has no notes on it.");
    print_shadow(PAGE_IN, y, dim_c);
    y += 14;
  }

  /* Large stylized monster sprite (0x8002 set 11) framed on MHFU's dark hide plaque. */
  const s32 stats_y = PAGE_Y + PAGE_H - 72;
  const s32 avail = stats_y - 6 - y;
  if (spr && e->icon_has && avail >= 40) {
    const s32 sz = avail >= 66 ? 54 : avail >= 56 ? 48 : avail - 10;
    const s32 pw = sz + 26, ph = sz + 10;
    const s32 px = PAGE_X + (PAGE_W - pw) / 2;
    const s32 py = y + (avail - ph) / 2;
    hud_sprite(px, py, pw, ph, &spr_hide);
    frame(px, py, pw, ph, 1, 0x3b2c1e);
    spr_monster.u = (s16)e->icon_u;
    spr_monster.v = (s16)e->icon_v;
    hud_sprite(px + (pw - sz) / 2, py + (ph - sz) / 2, sz, sz, &spr_monster);
  }

  y = stats_y;
  fill(PAGE_IN, y - 4, PAGE_W - 20, 1, spr ? 0x3b2c1e : PAPER_EDGE, spr ? 0x90 : 0xff);
  /* Hunts: the save's counts for this monster. */
  const u32 slain = save ? *(const u16 *)(save + SAVE_SLAIN + e->em * 2) : 0;
  const u32 captured = save ? *(const u16 *)(save + SAVE_CAPTURED + e->em * 2) : 0;
  put("Slain ");
  put(c_body);
  number(slain);
  put(c_label);
  put("   Captured ");
  put(c_body);
  number(captured);
  print_shadow(PAGE_IN, y, label_c);
  /*
   * At the line's end, its crowns: gold or silver for the largest, the gold
   * one smaller for the mini; a dark silhouette for each not yet won.
   */
  u32 big, mini;
  if (spr && crowns(e->em, &big, &mini)) {
    const s32 mx = PAGE_X + PAGE_W - 10 - 12, bx = mx - 4 - 16;
    if (big) hud_sprite_at(bx, y - 1, 16, 12, big);
    else crown_shadow(bx, y - 1, 16, 12);
    if (mini) hud_sprite_at(mx, y + 1, 12, 9, GOLD_CROWN_SPRITE);
    else crown_shadow(mx, y + 1, 12, 9);
  }
  /* Weak to: the elements' stars, from the part each goes in best. */
  y += 16;
  put("Weak to");
  print_shadow(PAGE_IN, y, label_c);
  static const char *const short_names[5] = {"Fire", "Water", "Thunder", "Ice", "Dragon"};
  for (u32 k = 0; k < 5; k++) {
    const u32 column = kinds[3 + k], n = stars(e, column);
    const s32 x = PAGE_IN + 56 + (s32)(k % 3) * 76, sy = y + (s32)(k / 3) * 14;
    put(short_names[k]);
    print_shadow(x, sy, n ? body_c : dim_c);
    const s32 sx = x + (s32)rf_length(short_names[k]) * COL + 4;
    for (u32 j = 0; j < 3; j++) {
      if (spr) {
        if (j < n) hud_sprite(sx + (s32)j * 9, sy + 1, 8, 9, &spr_star);
        else fill(sx + (s32)j * 9 + 2, sy + 4, 4, 4, 0x3b2c1e, 0x60);
      } else {
        const u32 rgb = j < n ? 0xc02418 : 0xc8b490;
        box(sx + (s32)j * 7 + 1, sy + 2, 2, 8, rgb);
        box(sx + (s32)j * 7, sy + 4, 4, 4, rgb);
      }
    }
  }
  /* Its weak spot: the part cut goes in best. */
  y += 28;
  u32 best = 0;
  for (u32 p = 1; p < e->parts; p++) {
    if (e->part[p].values[0] > e->part[best].values[0]) best = p;
  }
  if (e->parts) {
    put("Weak spot ");
    put(c_body);
    put(str(e->part[best].name));
    print_shadow(PAGE_IN, y, label_c);
    /* After the name, the cut icon and the value. */
    const s32 x = PAGE_IN + (10 + (s32)rf_length(str(e->part[best].name))) * COL + 6;
    icon(0, x, y - 2, 0xff);
    number(e->part[best].values[0]);
    print_shadow(x + ICON_SIZE + 4, y, spr ? YELLOW : INK);
  }
}

/* The table's columns left to right: physical, the elements in the game's order, KO. */
static const u8 shown[COLUMNS] = {0, 1, 2, 3, 4, 6, 5, 7, 8};
static const char *const column_heads[COLUMNS] = {"", "", "", " Fir", " Wtr",
                                                  " Ice", " Thn", " Drg", "  KO"};
#define PHYSICAL 3 /* cut, impact and shot: the first columns, headed by icons */
#define NAME_COLUMNS 11
static void draw_hitzones(const struct entry *e) {
  const int spr = has_sprites();
  const u32 column = kinds[kind];
  /* The cutaway, framed, centred under the tabs. */
  const s32 ax = PAGE_X + (PAGE_W - ART_W * CELL) / 2, ay = PAGE_Y + 25;
  if (spr) {
    fill(ax - 4, ay - 3, ART_W * CELL + 8, ART_H * CELL + 6, 0x1c1610, 0x88);
    frame(ax - 4, ay - 3, ART_W * CELL + 8, ART_H * CELL + 6, 1, 0x4a3824);
  } else {
    box(ax - 4, ay - 3, ART_W * CELL + 8, ART_H * CELL + 6, BAND);
    frame(ax - 4, ay - 3, ART_W * CELL + 8, ART_H * CELL + 6, 1, 0xc4ac80);
  }
  cutaway(e, ax, ay);
  /* Under it, the kind of damage shown (△ changes it) and the key, tough to weak. */
  const s32 ky = ay + ART_H * CELL + 4;
  const u32 kind_c = spr ? YELLOW : CRIMSON;
  const u32 label_c = spr ? PEACH : TAUPE;
  put("~B02");
  print(PAGE_IN, ky, kind_c);
  if (column < PHYSICAL) {
    icon(column, PAGE_IN + 16, ky - 2, 0xff);
    put(kind_names[kind]);
    print_shadow(PAGE_IN + 35, ky, kind_c);
  } else {
    put(kind_names[kind]);
    print_shadow(PAGE_IN + 16, ky, kind_c);
  }
  put("Tough");
  print_shadow(PAGE_IN + 96, ky, label_c);
  for (u32 t = 0; t < 5; t++) box(PAGE_IN + 130 + (s32)t * 13, ky + 2, 11, 8, tiers[t]);
  put("Weak");
  print_shadow(PAGE_IN + 198, ky, label_c);

  /*
   * The table: a part a row, one line each, its values in columns of 4, the chosen kind's in
   * yellow/crimson (its head) and coloured by tier (its values).
   */
  s32 y = ky + 14;
  put("Part       ");
  for (u32 c = 0; c < COLUMNS; c++) {
    if (c < PHYSICAL) {
      put("    ");
      continue;
    }
    if (shown[c] == column) put(spr ? C_YELLOW : C_CRIMSON);
    put(column_heads[shown[c]]);
    if (shown[c] == column) put(spr ? C_PEACH : C_TAUPE);
  }
  print_shadow(PAGE_IN, y + 2, label_c);
  for (u32 c = 0; c < PHYSICAL; c++) {
    /* Over its values' right end; the chosen kind's on a tab. */
    const s32 x = PAGE_IN + (NAME_COLUMNS + 4 * (s32)c + 4) * COL - ICON_SIZE;
    if (shown[c] == column) {
      fill(x - 2, y - 1, ICON_SIZE + 4, ICON_SIZE + 1, spr ? 0x261a10 : TAB, spr ? 0xa0 : 0xff);
      box(x - 2, y + ICON_SIZE - 1, ICON_SIZE + 4, 1, spr ? 0xf0d040 : 0xc02418);
    }
    icon(shown[c], x, y - 1, 0xff);
  }
  y += 16;
  for (u32 p = 0; p < e->parts; p++, y += 13) {
    if (p & 1) fill(PAGE_IN - 2, y - 1, PAGE_W - 16, 13, spr ? 0x18120c : BAND, spr ? 0x48 : 0xff);
    const struct part *part = &e->part[p];
    const char *name = str(part->name);
    u32 n = 0;
    while (name[n] && n < NAME_COLUMNS) line[used++] = name[n++];
    while (n++ < NAME_COLUMNS) line[used++] = ' ';
    line[used] = 0;
    for (u32 c = 0; c < COLUMNS; c++) {
      const u32 col = shown[c], v = part->values[col];
      if (col == column) {
        const u32 t = tier(col, v);
        if (spr) put(t >= 4 ? C_RED : t >= 3 ? C_YELLOW : t >= 2 ? C_WHITE : C_TAUPE);
        else put(t >= 4 ? C_RED : t >= 3 ? C_CRIMSON : t >= 2 ? C_INK : C_TAUPE);
        number_in(v, 4);
        if (c + 1 < COLUMNS) put(spr ? C_WHITE : C_INK);
      } else {
        number_in(v, 4);
      }
    }
    print_shadow(PAGE_IN, y, spr ? WHITE : INK);
  }
}

static void seconds(u32 frames) {
  number(frames / 30);
  if (frames % 30) {
    put(".");
    number(frames % 30 * 10 / 30);
  }
  put("s");
}

static void draw_status(const struct entry *e) {
  const int spr = has_sprites();
  const u32 body_c = spr ? WHITE : INK;
  const u32 label_c = spr ? PEACH : TAUPE;
  const u32 head_c = spr ? YELLOW : CRIMSON;
  const u32 dim_c = spr ? TAUPE : GREY;
  static const char *const names[4] = {"Poison", "Paralysis", "Sleep", "KO"};
  static const rf_sprite *const status_spr[4] = {&spr_poison, &spr_para, &spr_sleep, &spr_ko};
  s32 y = PAGE_Y + 26;
  put("The build-up that sets each one off, and\nhow much more it takes each time after.");
  print_shadow(PAGE_IN, y, body_c);
  y += 34;
  const s32 col_off = spr ? 20 : 0;
  put("            First   More  Lasts");
  print_shadow(PAGE_IN + col_off, y, label_c);
  y += 15;
  const s32 row_h = spr ? 25 : 17;
  for (u32 k = 0; k < 4; k++, y += row_h) {
    if (k & 1) fill(PAGE_IN - 2, y - 2, PAGE_W - 16, row_h - 1, spr ? 0x18120c : BAND, spr ? 0x48 : 0xff);
    const u16 *s = e->status[k];
    if (spr) hud_sprite(PAGE_IN + 2, y, status_spr[k]->w, status_spr[k]->h, status_spr[k]);
    put(names[k]);
    print_shadow(PAGE_IN + col_off, y, head_c);
    if (s[0] == IMMUNE) {
      put("Immune");
      print_shadow(PAGE_IN + col_off + 12 * COL, y, dim_c);
      continue;
    }
    number_in(s[0], 5);
    put("    +");
    number(s[1]);
    while (used < 14) put(" ");
    if (k == 0) {
      number(s[2]);
      put(" dmg");
    } else {
      seconds(s[2]);
    }
    print_shadow(PAGE_IN + col_off + 12 * COL, y, body_c);
    /* Visual vulnerability bar: shorter initial threshold = easier to trigger = longer bar. */
    if (spr) {
      const s32 bx = PAGE_IN + col_off + 12 * COL, by = y + 14, bw = 120;
      fill(bx, by, bw, 4, 0x1a140e, 0x90);
      u32 w = s[0] <= 100 ? (u32)bw : s[0] >= 400 ? 18 : (u32)((400 - s[0]) * (bw - 18) / 300 + 18);
      const u32 bar_rgb = s[0] <= 150 ? 0x58c850 : s[0] <= 220 ? 0xe8b438 : 0xd84838;
      fill(bx + 1, by + 1, (s32)w - 2, 2, bar_rgb, 0xf0);
    }
  }
  y += 6;
  fill(PAGE_IN, y, PAGE_W - 20, 1, spr ? 0x3b2c1e : PAPER_EDGE, spr ? 0x90 : 0xff);
  y += 8;
  put("Base HP ");
  put(spr ? C_WHITE : C_INK);
  number(e->hp);
  print_shadow(PAGE_IN, y, label_c);
}

static void draw(u8 *q) {
  u8 *printer = *rf_printer;
  if (!printer) return;
  hud = q;
  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  fill(0, 0, 480, 272, DESK, 0xe8);
  draw_list();
  draw_stack();
  draw_tabs();
  settle();
  if (total && !visible(cursor)) {
    const u32 note_c = has_sprites() ? WHITE : GREY;
    put("Buy monster Info books in the village");
    print_shadow(PAGE_IN, 40, note_c);
    put("to fill the Bestiary.");
    print_shadow(PAGE_IN, 54, note_c);
  } else if (total) {
    const struct entry *e = entry(order[cursor]);
    if (page == PAGE_OVERVIEW) draw_overview(e);
    else if (page == PAGE_HITZONES) draw_hitzones(e);
    else draw_status(e);
  }
  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = colour;
  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 site = (u32)rf_bestiary_site;
  if (m->handled || (m->site != site && m->site != site + 1)) return;
  if (m->site == site) run(m->args[1] & 0xffff);
  else draw((u8 *)m->args[0]);
  m->result = 0;
  m->handled = 1;
}

void rf_bestiary_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  sort();
  if (cursor >= total) cursor = 0;
  rf_on(RF_HOOK_MENU, menu);
}
