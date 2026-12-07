/*
 * Favorite equipment (the box.favorites option): △ in the Item Box's Change
 * Equipment, Arrange and Sell marks the highlighted piece as a favorite. Every
 * grid of the equipment box shows a gold star on the favorites and an "S" on
 * the pieces that are in an Equipment Set, and the box's own Sort puts the
 * favorites first. See src/patches/favorites.ts, which finds the addresses
 * below on each disc and puts the hooks in.
 *
 * What the game does (lobby_task, read on the EU disc):
 *
 * - The equipment box is the save's +0x548, 1000 slots of 12 bytes: used (1),
 *   type, then u16s: ID, level and three decorations. A piece has no identity
 *   but its slot, which other parts of the save refer to: what's equipped, and
 *   the Equipment Sets (+0x47D4, 20 of 32 bytes, each from six slots, weapon
 *   first, 0xFFFF for none).
 * - The game moves pieces between slots in two places. Arrange swaps two and
 *   then calls `swap(menu, a, b)`, which swaps them in what's equipped and in
 *   the sets. Sort calls `sorted(menu, kind)`, which copies the used slots to
 *   the menu's buffer and sorts them there, once to show what it would do and
 *   again to do it; the buffer is then copied back over the box, and what's
 *   equipped and in sets is found again by what it is.
 * - The grids are drawn by `grid(menu, cursor, flags, layout)`, described in
 *   improve-pips.c; `flags` 0x100 draws the sort's buffer, always its first
 *   page, in place of the box's.
 *
 * Favorites are a bit per slot in Whetstone's save data, kept on the pieces
 * here: swapped in the `swap` call, and moved to the first slots when the box
 * is sorted. `sorted` copies a slot's used byte along and its order doesn't
 * look at it, so the favorites are told apart in the buffer by a 2 there,
 * while it runs. A slot that's empty when a grid draws loses its bit, so a
 * sold favorite doesn't mark the next piece to take its place.
 *
 * Change Equipment turns its pages with △ held and L or R, so △ counts when
 * it's let go without either.
 *
 * Sell refuses a favorite: the confirm button doesn't reach the game on one.
 *
 * SELECT in Change Equipment and Sell opens a list (the game's list window):
 * Sort, which asks as SELECT did, then All, Weapons, Armor and Favorites,
 * which show only those pieces, in box order. The game's cursor stays a box
 * slot, the one under the blob's own cursor in the filtered list, which the
 * d-pad (and L and R, a page) moves in place of the game's. The grid draws a
 * filtered page from the box itself: for the draw, the page's slots hold the
 * filtered pieces and what's equipped and the cursor are moved with them, and
 * then all of it is put back, so the game's own cell colours, cursor and
 * names are right. The grid's page number asks `pages` how many there are,
 * which says the filter's while it draws.
 */
#include "rf.h"

/* Found per disc (src/patches/favorites.ts). */
extern const u8 rf_grid[];             /* grid(menu, cursor, flags, layout) */
extern const u8 rf_grid_layouts[];     /* its layouts, 24 bytes each */
extern u8 *const rf_grid_hud[];        /* the global holding the HUD it draws with */
extern const u8 rf_favorites_site[];   /* the first of this feature's own calls (SITE_*) */
extern const u8 rf_favorites_sound[];  /* sound(object, 0, id, 0, 0, 0, 0, 0, 0) */
extern u8 *const rf_favorites_sound_object[];
extern const u8 rf_fill[];             /* fill(hud, x, y, w, h, r, g, b, alpha) */
extern const u8 rf_favorites_bar[];   /* bar(hud, x, y, w, h, colour, style): the house's control help's */
extern const u8 rf_window[];           /* window(hud, rect, text, alpha) */
extern u8 *const rf_printer[];
extern const u8 rf_print[];            /* print(printer, x, y, format, ...) */
extern const u8 rf_box[];              /* box(hud, list, title, cursor, alpha, names) */
extern const u8 rf_favorites_change_run[]; /* run(menu, buttons): Change Equipment's frame */
extern const u8 rf_favorites_sell_run[];   /* and Sell's */
extern const u8 rf_favorites_pages[];      /* pages(save): the box's, which the grid numbers */
__attribute__((weak)) extern const u8 rf_menu_confirm[];
__attribute__((weak)) extern const u8 rf_menu_back[];

/* The feature's own calls, in order; the smithy's two follow, and may be another feature's. */
enum { SITE_CHANGE, SITE_ARRANGE, SITE_SELL, SITE_SWAP, SITE_SORT, SITE_SORT_PREVIEW, SITES };

#define BOX 0x548
#define SLOTS 1000
#define SLOT_BYTES 12
#define TAG 2 /* a bit of a favorite's used byte, while `sorted` runs */

#define EQUIPPED 0x44c0 /* six slots, 0xFFFF for none */
#define EQUIPPED_PIECES 6
#define NONE 0xffff

#define EQUIPMENT_SETS 0x47d4
#define EQUIPMENT_SET_COUNT 20
#define EQUIPMENT_SET_BYTES 32
#define EQUIPMENT_SET_PIECES 6

/* The grid's flags. */
#define EQUIPMENT 0x10
#define DIMMED 0x20
#define BEHIND 0x8 /* Arrange and Sell with the piece's info over the grid */
#define SORTED 0x100

#define COLUMNS 10
#define CELLS 100
#define LAYOUT_BYTES 24

/* The Item Box's menu. */
#define SUB_ROW 0x37 /* Arrange and Sell: 1 for equipment */
#define CURSOR 0x42  /* the equipment's box slot */
#define OPEN 0x39    /* and 1 once that's chosen */
#define STEP 0x3a    /* 0 while a piece is being picked */
#define SELLING 0x5c /* Sell: -1 but while it asks or answers */
#define SORTING 0x5f /* 1 while Sort asks */

#define SOUND_MARKED 0x13
#define SOUND_CHOSEN 0x13
#define SOUND_BACK 0x14
#define SOUND_REFUSED 0x15
#define SOUND_MOVED 0x17

#define BUTTON_SELECT 0x0001
#define DIRECTIONS (RF_BUTTON_UP | RF_BUTTON_RIGHT | RF_BUTTON_DOWN | RF_BUTTON_LEFT)

/* The filters, and the list SELECT opens: Sort first. */
enum { ALL, WEAPONS, ARMOR, STARRED, FILTERS };
#define CHOICES (FILTERS + 1)
#define AWAY 4             /* pad reads without the screen's draw: it was left */
#define REFUSED_SHOWN 60   /* pad reads the refusal stays */

#define GLYPH 14

typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

static u8 *save;
static u8 held;        /* △ is down, and nothing that turns a page has been */
static u8 tapped;      /* counts down from a tap, for the grid's next draw */
static u32 sorted_favorites; /* how many the sort's buffer starts with */

static u8 filter;      /* ALL, or what Change Equipment or Sell shows */
static u8 filter_site; /* which of the two */
static u8 choosing;    /* SELECT's list is open */
static u8 choice;      /* its cursor */
static u8 away;        /* pad reads since either screen was drawn */
static u8 refused;     /* counts down from Sell refusing a favorite */
static u16 view;       /* the cursor in the filtered list */
static u16 listed[SLOTS];
static s16 cells[CELLS]; /* the box slot each cell of the drawn page shows, -1 for none */
static u32 filtered_pages; /* while a filtered page draws: the filter's pages */

static int is_favorite(u32 slot) {
  return rf_save_data()->favorites[slot >> 3] >> (slot & 7) & 1;
}

static void set_favorite(u32 slot, int on) {
  u8 *byte = &rf_save_data()->favorites[slot >> 3];
  const u8 bit = (u8)(1 << (slot & 7));
  *byte = on ? *byte | bit : *byte & (u8)~bit;
}

static u8 *box_slot(u32 slot) { return save + BOX + slot * SLOT_BYTES; }

static void sound(u32 id) {
  if (!*rf_favorites_sound_object) return;
  rf_call9(rf_favorites_sound, (u32)*rf_favorites_sound_object, 0, id, 0, 0, 0, 0, 0, 0);
}

/* The favorites of slots emptied since (sold), off. */
static void forget_empty(void) {
  const u8 *bits = rf_save_data()->favorites;
  for (u32 slot = 0; slot < SLOTS; slot++) {
    if (!bits[slot >> 3]) {
      slot |= 7;
      continue;
    }
    if (is_favorite(slot) && !*box_slot(slot)) set_favorite(slot, 0);
  }
}

typedef struct {
  s8 x, y;
  u8 w, h;
} part;

/* 7 x 7, its top left at 0, 0: the dark outline, then the star. */
static const part star_outline[] = {{2, -1, 3, 2}, {-1, 1, 9, 3}, {0, 4, 7, 4}};
static const part star[] = {{3, 0, 1, 2}, {0, 2, 7, 1}, {1, 3, 5, 1}, {2, 4, 3, 1},
                            {1, 5, 2, 1}, {4, 5, 2, 1}, {1, 6, 1, 1}, {5, 6, 1, 1}};
/* 4 x 5: the dark ground, then the S. */
static const part letter_ground[] = {{-1, -1, 6, 7}};
static const part letter[] = {{1, 0, 3, 1}, {0, 1, 1, 1}, {1, 2, 2, 1}, {3, 3, 1, 1}, {0, 4, 3, 1}};

#define COUNT(list) (sizeof(list) / sizeof(list)[0])

static void draw(u8 *hud, const part *parts, u32 count, s32 x, s32 y, u32 rgb, u32 alpha) {
  for (u32 k = 0; k < count; k++) {
    rf_call9(rf_fill, (u32)hud, (u32)(x + parts[k].x) & 0xffff, (u32)(y + parts[k].y) & 0xffff,
             parts[k].w, parts[k].h, rgb >> 16, rgb >> 8 & 0xff, rgb & 0xff, alpha);
  }
}

#define DARK 0x101010
#define GOLD 0xffd21e
#define PALE 0x8cf0ff

/* The cells of the page `cursor` is on, from the box. */
static void box_cells(s32 cursor) {
  const u32 first = (u32)cursor / CELLS * CELLS;
  for (u32 k = 0; k < CELLS; k++) cells[k] = (s16)(first + k);
}

/* The stars and S's on the page `cells` says. */
static void marks(u32 flags, u32 layout) {
  u8 *hud = *rf_grid_hud;
  if (!hud) return;
  u8 in_set[SLOTS / 8];
  for (u32 k = 0; k < SLOTS / 8; k++) in_set[k] = 0;
  if (!(flags & SORTED)) {
    for (u32 s = 0; s < EQUIPMENT_SET_COUNT; s++) {
      const u16 *pieces = (const u16 *)(save + EQUIPMENT_SETS + s * EQUIPMENT_SET_BYTES);
      if (pieces[0] == NONE) continue; /* an empty set */
      for (u32 k = 0; k < EQUIPMENT_SET_PIECES; k++) {
        if (pieces[k] < SLOTS) in_set[pieces[k] >> 3] |= (u8)(1 << (pieces[k] & 7));
      }
    }
  }
  const s16 *l = (const s16 *)(rf_grid_layouts + layout * LAYOUT_BYTES);
  const u32 alpha = flags & (DIMMED | BEHIND) ? 0x50 : 0xff;
  for (u32 k = 0; k < CELLS; k++) {
    const s32 slot = cells[k];
    if (slot < 0 || slot >= SLOTS) continue;
    const int favorite = flags & SORTED ? k < sorted_favorites : is_favorite((u32)slot);
    const int set = in_set[slot >> 3] >> (slot & 7) & 1 && *box_slot((u32)slot);
    if (!favorite && !set) continue;
    const s32 x = l[0] + (s32)(k % COLUMNS) * l[4];
    const s32 y = l[1] + (s32)(k / COLUMNS) * l[5];
    if (favorite) {
      const s32 sx = x + l[2] - 7;
      draw(hud, star_outline, COUNT(star_outline), sx, y, DARK, alpha);
      draw(hud, star, COUNT(star), sx, y, GOLD, alpha);
    }
    if (set) {
      const s32 sy = y + l[3] - 5;
      draw(hud, letter_ground, COUNT(letter_ground), x, sy, DARK, alpha);
      draw(hud, letter, COUNT(letter), x, sy, PALE, alpha);
    }
  }
}

/* Whether the menu is waiting for a piece to be picked, at one of its three grids. */
static int picking(const u8 *menu, u32 site) {
  if (menu[STEP] || menu[SORTING]) return 0;
  if (site == SITE_CHANGE) return 1;
  if (menu[OPEN] != 1 || menu[SUB_ROW] != 1) return 0;
  return site == SITE_ARRANGE || (s8)menu[SELLING] < 0;
}

static void toggle(u32 slot) {
  if (slot >= SLOTS || !*box_slot(slot)) {
    sound(SOUND_REFUSED);
    return;
  }
  set_favorite(slot, !is_favorite(slot));
  sound(SOUND_MARKED);
}

static u32 confirm_button(void) {
  return rf_menu_confirm ? (u32)rf_menu_confirm : RF_BUTTON_CROSS;
}
static u32 back_button(void) { return rf_menu_back ? (u32)rf_menu_back : RF_BUTTON_CIRCLE; }

static int shown_by(u32 f, u32 slot) {
  const u8 *piece = box_slot(slot);
  if (!piece[0]) return 0;
  if (f == WEAPONS) return piece[1] >= 5;
  if (f == ARMOR) return piece[1] < 5;
  if (f == STARRED) return is_favorite(slot);
  return 1;
}

/* The filter's pieces, in box order, in `listed`: how many. */
static u32 list(u32 f) {
  u32 n = 0;
  for (u32 slot = 0; slot < SLOTS; slot++) {
    if (shown_by(f, slot)) listed[n++] = (u16)slot;
  }
  return n;
}

/* Change Equipment or Sell (`site`) runs or draws: a filter from another time or the other screen goes. */
static void at_screen(u32 site) {
  if (away > AWAY || site != filter_site) {
    filter = ALL;
    choosing = 0;
    refused = 0;
    filter_site = (u8)site;
  }
  away = 0;
}

static const char *const filter_names[FILTERS] = {"All", "Weapons", "Armor", "Favorites"};

/* --- The hints. --- */

static char hint_text[48], filter_text[16];

static char *copy(char *to, const char *from) {
  while (*from) *to++ = *from++;
  *to = 0;
  return to;
}

/* Columns of 7 px the widest line takes: a button icon is two. */
static u32 columns(const char *text) {
  u32 widest = 0, n = 0;
  for (; *text; text++) {
    if (*text == '\n') {
      n = 0;
      continue;
    }
    if (*text == '~') {
      n += text[1] == 'B' ? 2 : 0;
      text += 3;
      if (widest < n) widest = n;
      continue;
    }
    if (++n > widest) widest = n;
  }
  return widest;
}

#define GLYPH_ADVANCE 7
/* Arrange and Sell: under the window that says what to pick. */
#define HINT_X 10
#define HINT_Y 99
#define HINT_LINE 16
/*
 * Change Equipment: left of the bar with the house's controls (308, 252, 172
 * x 32), as more of it, drawn as the game draws it.
 */
#define BAR_RIGHT 308
#define BAR_Y 252
#define BAR_H 32
#define BAR_COLOUR 0x801d3905
#define BAR_STYLE 0x80

/* Change Equipment's filter: in the empty corner of the lower card, left of its L and R. */
#define FILTER_X 248
#define FILTER_Y 234

static void show_hint(u32 site) {
  u8 *hud = *rf_grid_hud, *printer = *rf_printer;
  if (!hud || !printer) return;
  const int filtered = (site == SITE_CHANGE || site == SITE_SELL) && filter != ALL;
  char *p = hint_text;
  if (site == SITE_SELL && refused) {
    copy(p, "~C05Favorites aren't\nfor sale.~C00");
  } else {
    p = copy(p, "~B02Favorite");
    if (filtered && site == SITE_SELL) {
      p = copy(p, "\n~B07");
      copy(p, filter_names[filter]);
    }
  }
  if (site != SITE_CHANGE) {
    u32 lines = 1;
    for (const char *c = hint_text; *c; c++) lines += *c == '\n';
    const rf_rect r = {HINT_X,
                       HINT_Y,
                       (u16)(16 + columns(hint_text) * GLYPH_ADVANCE + 4),
                       (u16)(14 + HINT_LINE * lines),
                       GLYPH,
                       GLYPH,
                       0,
                       0,
                       HINT_X + 8,
                       HINT_Y + 8,
                       HINT_LINE,
                       {0}};
    ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(hud, &r, hint_text, 0xff);
    return;
  }
  const u32 w = 4 + columns(hint_text) * GLYPH_ADVANCE + 8;
  const u32 x = BAR_RIGHT - w;
  rf_call8(rf_favorites_bar, (u32)hud, x, BAR_Y, w, BAR_H, BAR_COLOUR, BAR_STYLE, 0);
  rf_call8(rf_print, (u32)printer, x + 2, BAR_Y + 2, (u32)hint_text, 0, 0, 0, 0);
  if (filtered) {
    copy(copy(filter_text, "~B07"), filter_names[filter]);
    rf_call8(rf_print, (u32)printer, FILTER_X, FILTER_Y, (u32)filter_text, 0, 0, 0, 0);
  }
}

/* --- SELECT's list. --- */

/* The list window box() reads (menu.c's). */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u16 line_height, rows;
  const char *const *names;
  u32 flags;
  u16 bar_x, bar_y, bar_w, bar_h;
  u16 title_x, title_y;
} rf_list;

#define NAMES_STRINGS 3
#define LIST_COLUMNS 12
#define LIST_FLAGS 0x8000c040

static const char *const plain_rows[CHOICES] = {"Sort", "All", "Weapons", "Armor", "Favorites"};
/* The filter shown now, in the colour of a setting's value. */
static const char *const current_rows[CHOICES] = {"Sort", "~C05All~C00", "~C05Weapons~C00",
                                                  "~C05Armor~C00", "~C05Favorites~C00"};
static const char *rows[CHOICES];
static const char list_title[] = "Show~C00";

static void draw_choices(u32 layout) {
  u8 *hud = *rf_grid_hud;
  if (!hud) return;
  const s16 *g = (const s16 *)(rf_grid_layouts + layout * LAYOUT_BYTES);
  for (u32 k = 0; k < CHOICES; k++) rows[k] = k == filter + 1u ? current_rows[k] : plain_rows[k];
  rf_list l;
  const u16 line = GLYPH + 2;
  l.x = (u16)(g[0] + g[4] * 2), l.y = (u16)(g[1] + g[5]);
  l.glyph_w = l.glyph_h = GLYPH;
  l.colour = 5, l.style = 3;
  l.w = (u16)(((GLYPH * LIST_COLUMNS) / 2 + 0x17) & 0x7ff8);
  l.h = (u16)(line * (CHOICES + 1) + 0x10);
  l.text_x = (s16)(l.x + 8), l.text_y = (s16)(l.y + 0x19);
  l.line_height = line, l.rows = CHOICES;
  l.names = rows;
  l.flags = LIST_FLAGS;
  l.bar_x = (u16)(l.x + 6), l.bar_y = (u16)(l.text_y - 2), l.bar_w = (u16)(l.w - 12);
  l.bar_h = (u16)(line + 1);
  l.title_x = (u16)(l.x + 8), l.title_y = (u16)(l.y + 7);
  rf_call8(rf_box, (u32)hud, (u32)&l, (u32)list_title, choice, 0xff, NAMES_STRINGS, 0, 0);
}

/* A frame of the open list: what the game gets of the buttons. */
static u32 choose(u8 *menu, u32 b) {
  if (b & back_button()) {
    choosing = 0;
    sound(SOUND_BACK);
    return 0;
  }
  if (b & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
    choice = (u8)((choice + (b & RF_BUTTON_UP ? CHOICES - 1 : 1)) % CHOICES);
    sound(SOUND_MOVED);
    return 0;
  }
  if (!(b & confirm_button())) return 0;
  if (!choice) {
    /* Sort: the game asks, as for SELECT, of the whole box. */
    choosing = 0;
    filter = ALL;
    return BUTTON_SELECT;
  }
  const u32 f = choice - 1u;
  const u32 n = list(f);
  if (!n) {
    sound(SOUND_REFUSED);
    return 0;
  }
  sound(SOUND_CHOSEN);
  choosing = 0;
  filter = (u8)f;
  /* The piece under the cursor stays under it, if it's shown. */
  const u32 at = *(const u16 *)(menu + CURSOR);
  view = 0;
  for (u32 k = 0; k < n; k++) {
    if (listed[k] == at) view = (u16)k;
  }
  return 0;
}

/* A frame of the filtered list: the d-pad and L and R move `view`; the game's cursor follows. */
static u32 steer(u8 *menu, u32 b) {
  const u32 n = list(filter);
  if (!n) {
    filter = ALL;
    return b;
  }
  if (view >= n) view = (u16)(n - 1);
  const u32 last = n - 1, col = view % COLUMNS;
  u32 to = view;
  if (b & RF_BUTTON_RIGHT) to = view < last ? view + 1u : 0;
  else if (b & RF_BUTTON_LEFT) to = view ? view - 1u : last;
  else if (b & RF_BUTTON_DOWN) {
    if (view + COLUMNS <= last) to = view + COLUMNS;
    else to = view / COLUMNS == last / COLUMNS ? col : last;
  } else if (b & RF_BUTTON_UP) {
    if (view >= COLUMNS) to = view - COLUMNS;
    else to = last / COLUMNS * COLUMNS + col <= last ? last / COLUMNS * COLUMNS + col : last;
  } else if (b & RF_BUTTON_L) {
    to = view >= CELLS ? view - CELLS : view;
  } else if (b & RF_BUTTON_R) {
    if (view + CELLS <= last) to = view + CELLS;
    else if (view / CELLS < last / CELLS) to = last;
  }
  if (to != view) {
    view = (u16)to;
    sound(SOUND_MOVED);
  }
  *(u16 *)(menu + CURSOR) = listed[view];
  return b & ~(u32)(DIRECTIONS | RF_BUTTON_L | RF_BUTTON_R);
}

/* Change Equipment's or Sell's frame, with the game's run. */
static void run(struct rf_menu *call, u32 site) {
  u8 *menu = (u8 *)call->args[0];
  u32 b = call->args[1] & 0xffff;
  at_screen(site);
  if (picking(menu, site)) {
    if (choosing) {
      b = choose(menu, b);
    } else if (b & BUTTON_SELECT) {
      choosing = 1;
      choice = (u8)(filter + 1);
      sound(SOUND_CHOSEN);
      b &= ~(u32)BUTTON_SELECT;
    }
    if (filter != ALL) b = steer(menu, b);
    const u32 slot = *(const u16 *)(menu + CURSOR);
    if (site == SITE_SELL && b & confirm_button() && slot < SLOTS && is_favorite(slot) &&
        *box_slot(slot)) {
      b &= ~confirm_button();
      sound(SOUND_REFUSED);
      refused = REFUSED_SHOWN;
    }
  } else {
    choosing = 0;
  }
  call->result = (s32)rf_call8(call->game, call->args[0], b, call->args[2], call->args[3], 0, 0,
                               0, 0);
  call->handled = 1;
}

static u8 kept_page[CELLS * SLOT_BYTES], shown_page[CELLS * SLOT_BYTES];

/* The grid's draw of the filtered page `view` is on; `cells` says what's where. */
static s32 filtered_grid(const u32 *a, u32 n) {
  u8 *menu = (u8 *)a[0];
  const u32 first = view / CELLS * CELLS;
  u8 *page = box_slot(first);
  for (u32 k = 0; k < CELLS; k++) {
    u8 *to = shown_page + k * SLOT_BYTES;
    if (first + k < n) {
      const u8 *from = box_slot(listed[first + k]);
      for (u32 j = 0; j < SLOT_BYTES; j++) to[j] = from[j];
      cells[k] = (s16)listed[first + k];
    } else {
      for (u32 j = 0; j < SLOT_BYTES; j++) to[j] = 0;
      cells[k] = -1;
    }
  }
  u16 *equipped = (u16 *)(save + EQUIPPED);
  u16 kept_equipped[EQUIPPED_PIECES];
  for (u32 j = 0; j < EQUIPPED_PIECES; j++) {
    kept_equipped[j] = equipped[j];
    u16 moved = NONE;
    for (u32 k = 0; k < CELLS; k++) {
      if (cells[k] >= 0 && (u32)cells[k] == equipped[j]) moved = (u16)(first + k);
    }
    equipped[j] = moved;
  }
  for (u32 j = 0; j < CELLS * SLOT_BYTES; j++) {
    kept_page[j] = page[j];
    page[j] = shown_page[j];
  }
  const u16 kept_cursor = *(u16 *)(menu + CURSOR);
  *(u16 *)(menu + CURSOR) = view;
  filtered_pages = (n + CELLS - 1) / CELLS;
  const s32 result = (s32)rf_call8(rf_grid, a[0], view, a[2], a[3], 0, 0, 0, 0);
  filtered_pages = 0;
  *(u16 *)(menu + CURSOR) = kept_cursor;
  for (u32 j = 0; j < CELLS * SLOT_BYTES; j++) page[j] = kept_page[j];
  for (u32 j = 0; j < EQUIPPED_PIECES; j++) equipped[j] = kept_equipped[j];
  return result;
}

static void grid(struct rf_menu *call) {
  const u32 *a = call->args;
  const u32 flags = a[2];
  const u32 site = call->site - (u32)rf_favorites_site;
  const int filters = (site == SITE_CHANGE || site == SITE_SELL) && flags & EQUIPMENT;
  if (filters) at_screen(site);
  u32 n = 0;
  if (filters && filter != ALL && !(flags & SORTED)) {
    n = list(filter);
    if (!n) filter = ALL;
    else if (view >= n) view = (u16)(n - 1);
  }
  /* The smithy's Improve may have been drawn already, with its pips (improve-pips.c). */
  if (!call->handled) {
    call->result = n ? filtered_grid(a, n)
                     : (s32)rf_call8(rf_grid, a[0], a[1], a[2], a[3], 0, 0, 0, 0);
    call->handled = 1;
  }
  if (!(flags & EQUIPMENT)) return;
  const s32 cursor = (s16)a[1];
  forget_empty();
  if (!n) {
    if (cursor < 0 || cursor >= SLOTS) return;
    box_cells(flags & SORTED ? 0 : cursor);
  }
  const u8 *menu = (const u8 *)a[0];
  if (site <= SITE_SELL && !(flags & (SORTED | BEHIND)) && picking(menu, site)) {
    if (tapped && !choosing) toggle((u32)cursor);
    tapped = 0;
    marks(flags, a[3]);
    show_hint(site);
    if (filters && choosing) draw_choices(a[3]);
    return;
  }
  marks(flags, a[3]);
}

static void copy_slot(u16 *to, const u16 *from) {
  for (u32 k = 0; k < SLOT_BYTES / 2; k++) to[k] = from[k];
}

/* `sorted`, with the favorites first. */
static void sorted(struct rf_menu *call) {
  if (!(call->args[1] & 0xff)) return; /* the items */
  for (u32 slot = 0; slot < SLOTS; slot++) {
    if (is_favorite(slot) && *box_slot(slot)) *box_slot(slot) |= TAG;
  }
  if (rf_history_tag) rf_history_tag();
  call->result = (s32)rf_call8(call->game, call->args[0], call->args[1], call->args[2],
                               call->args[3], 0, 0, 0, 0);
  call->handled = 1;
  for (u32 slot = 0; slot < SLOTS; slot++) {
    if (*box_slot(slot) & TAG) *box_slot(slot) &= (u8)~TAG;
  }
  u8 *list = (u8 *)call->result;
  u32 count = 0;
  for (u32 k = 0; k < SLOTS; k++) {
    u8 *slot = list + k * SLOT_BYTES;
    if (!*slot) break;
    if (!(*slot & TAG)) continue;
    *slot &= (u8)~TAG;
    u16 piece[SLOT_BYTES / 2];
    copy_slot(piece, (const u16 *)slot);
    for (u32 j = k; j > count; j--) {
      copy_slot((u16 *)(list + j * SLOT_BYTES), (const u16 *)(list + (j - 1) * SLOT_BYTES));
    }
    copy_slot((u16 *)(list + count * SLOT_BYTES), piece);
    count++;
  }
  sorted_favorites = count;
  /* The weapons' histories follow their pieces to where they are now. */
  if (rf_history_follow) rf_history_follow(list, call->site - (u32)rf_favorites_site == SITE_SORT);
  if (call->site - (u32)rf_favorites_site != SITE_SORT) return;
  /* The list goes over the box now. */
  for (u32 slot = 0; slot < SLOTS; slot++) set_favorite(slot, slot < count);
}

static void menu(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->game == rf_grid) {
    grid(call);
    return;
  }
  if (call->game == rf_favorites_pages) {
    /* The grid's page number says the filter's pages, not the box's. */
    if (!call->handled && filtered_pages) {
      call->result = (s32)filtered_pages;
      call->handled = 1;
    }
    return;
  }
  if (call->game == rf_favorites_change_run || call->game == rf_favorites_sell_run) {
    /* Item sets' row is Sell's run too, and handled by now. */
    if (!call->handled) run(call, call->game == rf_favorites_change_run ? SITE_CHANGE : SITE_SELL);
    return;
  }
  const u32 site = call->site - (u32)rf_favorites_site;
  if (call->handled || site >= SITES) return;
  if (site == SITE_SWAP) {
    const u32 a = call->args[1] & 0xffff, b = call->args[2] & 0xffff;
    if (a >= SLOTS || b >= SLOTS) return;
    const int was = is_favorite(a);
    set_favorite(a, is_favorite(b));
    set_favorite(b, was);
  } else {
    sorted(call);
  }
}

static void pad(u8 *ctrl) {
  const u32 buttons = *(const u32 *)(ctrl + 4);
  if (tapped) tapped--;
  if (away <= AWAY) away++;
  if (refused) refused--;
  if (buttons & (RF_BUTTON_L | RF_BUTTON_R)) held = 0;
  else if (!(buttons & RF_BUTTON_TRIANGLE)) {
    if (held) tapped = 2;
    held = 0;
  }
  static u8 down;
  if (buttons & RF_BUTTON_TRIANGLE && !down) held = !(buttons & (RF_BUTTON_L | RF_BUTTON_R));
  down = (buttons & RF_BUTTON_TRIANGLE) != 0;
}

void rf_favorites_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  held = 0;
  tapped = 0;
  sorted_favorites = 0;
  filtered_pages = 0;
  filter = ALL;
  choosing = 0;
  away = AWAY + 1;
  refused = 0;
  view = 0;
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_PAD, pad);
}
