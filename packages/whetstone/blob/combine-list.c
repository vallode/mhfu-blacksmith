/*
 * Combine by result (the pouch.combineList option): the item pouch's Combine
 * (START) and the Item Box's open on a list of what can be made right now,
 * from the pouch or from the box, in the Combo List's order. Confirm goes to
 * the game's own "Combine?" with both ingredients picked, so its chances,
 * amounts, Garbage and full pouches are the game's, and Bulk combine's count
 * works there. △ goes to the game's picking of two ingredients and back, and
 * which of the two opens is kept in the save. See src/patches/combine-list.ts,
 * which finds the calls and addresses on each disc.
 *
 * Hooks: the calls of both Combines' run and draw. While the game would pick
 * an ingredient, the list's frame runs and draws in its place; every other
 * step is the game's. The calls are handled only then, and otherwise go on to
 * the callbacks after this one (Item filters', Bulk combine's).
 *
 * As in the game's Combo List, a combination that hasn't been made yet has
 * its rate, amount and description unknown.
 */
/* @small: screens only */
#include "rf-util.h"
#include "pouch.h"

/* Found per disc (src/patches/combine-list.ts). */
extern const u8 rf_combine_list_run[];      /* run(hud, buttons): START's Combine, in both menus */
extern const u8 rf_combine_list_draw[];     /* draw(hud) */
extern const u8 rf_combine_list_box_run[];  /* run(menu, buttons): the Item Box's; 0 where it's out */
extern const u8 rf_combine_list_box_draw[]; /* draw(menu) */
extern const u8 rf_combine_list_box_help[]; /* help(menu, window, message, -1): the box's window at the top */
extern const u16 rf_combine_list_pairs[];   /* the Combo List: PAIRS of two items */
/* find(object, item1, item2, 0, at_box, 0): their recipe, or 0; alchemy's only for who can */
extern const u8 rf_combine_list_find[];
extern const u8 rf_combine_list_rate[];    /* rate(object, item1, item2, at_box): the chance, s8 */
extern const u8 rf_combine_list_amounts[]; /* amounts(hud, recipe): how many it makes, as text */
extern const u8 rf_combine_list_items[];   /* the item table, ITEM_RECORD bytes each */
extern const u8 rf_combine_list_slot[];    /* slot(save, k): the pouch's slot k */
extern const u8 rf_combine_list_room[];    /* room(save, item): how many more fit, -1 for no slot */
extern const u8 rf_box_room[];             /* room(0, item): how many more the box takes */
extern const u8 rf_item_name[];            /* name(save, item) */
/* The game's "SELECT Sort": its places, {x, y, 1 with a frame} each, and that frame(hud, x, y, w, h, alpha). */
extern u16 rf_combine_list_sort[];
extern const u8 rf_combine_list_frame[];
extern const u8 rf_arrows[];               /* arrows(hud, x, y, w, alpha): ◀ ▶ */
extern u8 *const rf_log_object[];          /* the global holding the HUD */

/* item-filters.c, where it's linked, in the town bank: whether its list is open over the box's grid. */
__attribute__((weak)) int rf_item_filters_open(void);

#define PAIRS 172
#define MOST 999 /* what the game's own counts of the box stop at */
#define RECIPE_NUMBER 6 /* in a recipe: its bit in the save's made ones */
#define SAVE_MADE 0x446c

/* The HUD's fields for START's Combine, with game.h's. */
#define SHOWN 0x5b4 /* s16: the result, or -1 unknown */
#define ANSWER 0x5b9
#define WINDOWS 0x528
#define WINDOWS_SORTING 0x10
#define WINDOWS_NO_SORT 0x20 /* another window has the buttons: "SELECT Sort" isn't there */
/* The help bar's place: the Combine's, which comes first, and the Combo List's. */
#define WINDOWS_HELP_COMBINE 0x200
#define WINDOWS_HELP_LOW 0x800

/* The Item Box's menu object in its Combine, with game.h's. */
#define BOX_PICKS 1
#define BOX_ANSWER 0x47
#define BOX_SHOWN 0x96
#define BOX_UNKNOWN 0x98
#define BOX_HELP_ITEM 1 /* its window at the top: an item's icon, rarity and description */

#define HELP_ITEM 0x18 /* an item's description: this + the item */
#define HELP_UNKNOWN 9

enum { POUCH, BOX };

static u8 *save;
static u16 counts[ITEM_IDS]; /* of each item in the pouch or the box, MOST at most */
static u8 listed[PAIRS];    /* the pairs that can be combined, in the Combo List's order */
static const u8 *recipes[PAIRS]; /* and their recipes */
static u32 rows;            /* how many */
static u32 row;             /* the cursor */
static u8 chosen[2];        /* the pair it was on, in the pouch and at the box */
static u8 fresh;            /* `listed` is this frame's, of the place that runs */
static u32 help_place;      /* WINDOWS_HELP_COMBINE while the list has it off */

static int by_item(void) { return rf_save_data()->combine_by_item == 1; }

static const slot_t *pouch_slot(u32 k) {
  if (k < RF_POUCH_SLOTS)
    return ((const slot_t *(*)(u8 *, u32))rf_combine_list_slot)(save, k);
  return (const slot_t *)(rf_pouch_live() + k * 2);
}
/* How many slots the pouch has, its window in town back at the first (pouch-slots.c). */
static u32 pouch_size(void) {
  if (!rf_pouch_live || !rf_pouch_size || !rf_pouch_live()) return RF_POUCH_SLOTS;
  const u32 n = rf_pouch_size();
  if (n > RF_POUCH_SLOTS && rf_pouch_home) rf_pouch_home();
  return n > RF_POUCH_SLOTS ? n : RF_POUCH_SLOTS;
}

static const u8 *find(u32 pair, u32 where) {
  const u16 *p = &rf_combine_list_pairs[pair * 2];
  return (const u8 *)rf_call8(rf_combine_list_find, 0, p[0], p[1], 0, where,
                              0, 0, 0);
}
static u32 result_of(const u8 *recipe) { return *(const u16 *)(recipe + RECIPE_RESULT); }
static int made(const u8 *recipe) {
  const u32 k = recipe[RECIPE_NUMBER];
  return save[SAVE_MADE + (k >> 3)] >> (k & 7) & 1;
}

static void count(const slot_t *s) {
  if (!s->item || s->item >= ITEM_IDS || s->amount <= 0) return;
  const u32 n = counts[s->item] + (u32)s->amount;
  counts[s->item] = (u16)(n > MOST ? MOST : n);
}

/* Whether what's held has both of a pair's items (two of one item for itself). */
static int have(u32 item1, u32 item2) {
  if (item1 >= ITEM_IDS || item2 >= ITEM_IDS) return 0;
  return item1 == item2 ? counts[item1] >= 2 : counts[item1] && counts[item2];
}

/* What can be made now; the cursor stays on its pair, or goes to the next if that's gone. */
static void list(u32 where) {
  for (u32 k = 0; k < ITEM_IDS; k++) counts[k] = 0;
  if (where == BOX) {
    const slot_t *box = (const slot_t *)(save + SAVE_ITEM_BOX);
    for (u32 k = 0; k < ITEM_BOX_SLOTS; k++) count(&box[k]);
  } else {
    const u32 n = pouch_size();
    for (u32 k = 0; k < n; k++) count(pouch_slot(k));
  }
  rows = 0;
  row = 0;
  for (u32 k = 0; k < PAIRS; k++) {
    const u16 *p = &rf_combine_list_pairs[k * 2];
    const u8 *recipe = have(p[0], p[1]) ? find(k, where) : 0;
    if (!recipe) continue;
    if (k < chosen[where]) row = rows + 1;
    recipes[rows] = recipe;
    listed[rows++] = (u8)k;
  }
  if (row >= rows) row = rows ? rows - 1 : 0;
}

static u32 slot_of(u32 item) {
  const u32 n = pouch_size();
  for (u32 k = 0; k < n; k++) {
    const slot_t *s = pouch_slot(k);
    if (s->item == item && s->amount > 0) return k;
  }
  return 0xff;
}
static int last_in_slot(u32 item) {
  const u32 k = slot_of(item);
  return k != 0xff && pouch_slot(k)->amount < 2;
}

/*
 * Whether the result has no room, as the game's "Combine?" finds it: in the
 * pouch it only looks once the combination has been made (EU 0x0881E258: made()
 * is 0, and it goes past every check of room, a free slot's too).
 */
static int full(const u8 *recipe, u32 pair, u32 where) {
  const u32 item = result_of(recipe);
  if (where == BOX) return ((s32(*)(u32, u32))rf_box_room)(0, item) <= 0;
  if (!made(recipe)) return 0;
  const s32 room = ((s32(*)(u8 *, u32))rf_combine_list_room)(save, item);
  if (room >= 0) return !room;
  /* No slot for it, unless combining empties the slot of one: the first with it, as the game takes. */
  const u16 *p = &rf_combine_list_pairs[pair * 2];
  return !last_in_slot(p[0]) && !last_in_slot(p[1]);
}

/*
 * A frame of the list: 1 when a combination is chosen. △ goes to the game's
 * picking; what's left for the game to see is only back and START.
 */
static int choose(u32 where, u32 b, u32 tall) {
  if (b & RF_BUTTON_TRIANGLE) {
    rf_save_data()->combine_by_item = 1;
    rf_play_sound(SOUND_CHOOSE);
    return 0;
  }
  if (b & (rf_back_button() | RF_BUTTON_START) || !rows) return 0;
  const u32 last = rows - 1;
  u32 to = row;
  if (b & RF_BUTTON_UP) to = row ? row - 1 : last;
  else if (b & RF_BUTTON_DOWN) to = row < last ? row + 1 : 0;
  else if (b & RF_BUTTON_LEFT && last >= tall) to = row >= tall ? row - tall : row + last / tall * tall;
  else if (b & RF_BUTTON_RIGHT && last >= tall)
    to = row / tall == last / tall ? row % tall : row + tall;
  if (to > last) to = last;
  if (to != row) {
    row = to;
    chosen[where] = listed[row];
    rf_play_sound(SOUND_MENU_MOVE);
    return 0;
  }
  if (!(b & rf_confirm_button())) return 0;
  chosen[where] = listed[row];
  if (full(recipes[row], listed[row], where)) {
    rf_play_sound(SOUND_REFUSED);
    return 0;
  }
  rf_play_sound(SOUND_CHOOSE);
  return 1;
}

/* --- What's drawn. --- */

#define GLYPH RF_LIST_GLYPH
#define LINE 16
#define ADVANCE 7
#define ICON 16
#define LIST_W 174
#define CARD_W 176 /* 16 columns of a name, the longest, and 3 of how many */
#define CARD_H (LINE * 7 + 16)
#define POUCH_TALL 8
#define BOX_TALL 12
#define TEXT_BYTES 72
#define FIELD (11 * ADVANCE) /* from a label to what it says */

/* The list, the card and △'s window: where the Combo List has them, and at the box under its help. */
static const struct {
  u16 list_x, list_y, tall, card_x, card_y, hint_x, hint_y;
} places[2] = {{298, 44, POUCH_TALL, 118, 44, 96, 206}, {290, 34, BOX_TALL, 28, 100, 28, 230}};
#define HINT_W 124
#define HINT_H 28
/*
 * The game's "SELECT Sort" while it picks: which of its places, and what it's in, whose right
 * edge stays (the pouch's own frame, 80 by 32) or whose middle (the box's window at the top).
 */
#define SORT_BOX 0
#define SORT_POUCH 1
#define SORT_ROOM 72 /* from its icon to △'s: SELECT, and a word of 6 columns at most */
#define SORT_LEFT 12 /* from the frame's edge to its icon, */
#define SORT_ABOVE 8
#define SORT_W 80
#define SORT_H 32
#define BOX_WINDOW_X 12
#define BOX_WINDOW_W 252

static char texts[BOX_TALL][TEXT_BYTES];
static const char *names[BOX_TALL];
static char title[32], line[TEXT_BYTES];
static const char *const heading = "Combine";
static const char *const nothing = "Nothing to combine";
static const char *const rate_label = "SuccessRt:";
static const char *const makes_label = "Result:";
static const char *const have_label = "Amount:";
static const char *const materials_label = "Materials:";
static const char *const unknown = "~C09Unknown~C00";
static const char *const to_items = "By material";
static const char *const to_results = "By result";

/* `s` up to the end of `end`'s room. */
static char *copy(char *p, const char *s, const char *end) {
  while (*s && p < end - 1) *p++ = *s++;
  *p = 0;
  return p;
}

static const char *item_name(u32 item) {
  const char *s = ((const char *(*)(u8 *, u32))rf_item_name)(save, item);
  return s ? s : "";
}

static void print(u32 x, u32 y, const char *text) {
  rf_call8(rf_print, (u32)*rf_printer, x, y, (u32)"%s", (u32)text, 0, 0, 0);
}
static void icon(u8 *hud, u32 item, u32 x, u32 y) {
  rf_call8(rf_item_icon, (u32)hud, item, x, y, ICON, ICON, 0, 0xff);
}

static void window(u8 *hud, u32 x, u32 y, u32 w, u32 h, const char *text) {
  const rf_rect r = {(u16)x, (u16)y, (u16)w,         (u16)h,         GLYPH, GLYPH, 0,
                     0,      (s16)(x + 8), (s16)(y + 8), LINE,           {0}};
  rf_draw_window(hud, &r, text, 0xff);
}

static void hint(u8 *hud, u32 x, u32 y, const char *what) {
  *copy(rf_copy(line, "~B02"), what, line + sizeof line) = 0;
  window(hud, x, y, HINT_W, HINT_H, line);
}

/*
 * The game's own draw while it picks, with △ beside its "SELECT Sort": that goes left to make the
 * room, and its frame in the pouch is drawn here first, wide enough for both.
 */
static void draw_picking(struct rf_menu *m, u8 *hud, u32 where, int sorting) {
  u16 *sort = &rf_combine_list_sort[(where == BOX ? SORT_BOX : SORT_POUCH) * 3];
  const u16 x = sort[0], framed = sort[2];
  const u32 more = SORT_ROOM + RF_HINT_TEXT_X + rf_columns(to_results) * ADVANCE;
  u32 at = x;
  if (!sorting && where == BOX) {
    at = BOX_WINDOW_X + (BOX_WINDOW_W - more) / 2;
  } else if (!sorting) {
    const u32 w = more + SORT_LEFT * 2, right = x - SORT_LEFT + SORT_W;
    at = right - w + SORT_LEFT;
    if (rf_ratio_side) rf_ratio_side(RF_RATIO_RIGHT);
    rf_call8(rf_combine_list_frame, (u32)hud, right - w, sort[1] - SORT_ABOVE, w, SORT_H, 0xff, 0, 0);
    if (rf_ratio_side) rf_ratio_side(RF_RATIO_AUTO);
    sort[2] = 0;
  }
  sort[0] = (u16)at;
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  sort[0] = x, sort[2] = framed;
  if (!sorting) rf_button_hint(*rf_printer, at + SORT_ROOM, sort[1], "~B02", RF_HINT_TEXT_X, to_results);
}

/* A yellow label and, `x` on, what it says. */
static void field(u32 left, u32 y, const char *label, u32 x, const char *text) {
  static char label_text[TEXT_BYTES];
  char *p = copy(rf_copy(label_text, "~C05"), label, label_text + sizeof label_text - 4);
  *rf_copy(p, "~C00") = 0;
  print(left, y, label_text);
  print(left + x, y, text);
}

/* An item's icon and name, and how many are held on the right. */
static void material(u8 *hud, u32 x, u32 y, u32 item) {
  icon(hud, item, x, y - 1);
  print(x + ICON + 2, y, item_name(item));
  static char held[2][8];
  char *text = held[y / LINE & 1];
  *rf_number(text, counts[item]) = 0;
  print(x + CARD_W - 16 - rf_columns(text) * ADVANCE, y, text);
}

static void card(u8 *hud, u32 where, const u8 *recipe, int no_room) {
  static char number[24];
  const u32 left = places[where].card_x + 8u, item = result_of(recipe);
  const u16 *p = &rf_combine_list_pairs[listed[row] * 2];
  const int known = made(recipe);
  u32 y = places[where].card_y + 9u;
  window(hud, places[where].card_x, places[where].card_y, CARD_W, CARD_H, 0);
  icon(hud, item, left, y - 1);
  print(left + ICON + 2, y, item_name(item));
  char *n = rf_number(rf_copy(number, no_room ? "~C02" : ""), item < ITEM_IDS ? counts[item] : 0);
  if (where == POUCH && item < ITEM_IDS)
    n = rf_number(rf_copy(n, "/"), rf_combine_list_items[item * ITEM_RECORD + ITEM_CARRY]);
  *rf_copy(n, no_room ? "~C00" : "") = 0;
  field(left, y += LINE, have_label, FIELD, number);
  if (known) {
    /* What "Combine?" shows next: as there, without the Tactician perk's sure bombs. */
    const s32 rate = (s8)rf_call8(rf_combine_list_rate, 0, p[0], p[1], where,
                                  0, 0, 0, 0);
    *rf_copy(rf_number(number, rate > 0 ? (u32)rate : 0), "%") = 0;
  }
  field(left, y += LINE, rate_label, FIELD, known ? number : unknown);
  const char *makes =
      known ? (const char *)rf_call8(rf_combine_list_amounts, (u32)hud, (u32)recipe, 0, 0, 0, 0, 0, 0)
            : unknown;
  field(left, y += LINE, makes_label, FIELD, makes ? makes : "");
  field(left, y += LINE, materials_label, 0, "");
  material(hud, left, y += LINE, p[0]);
  material(hud, left, y + LINE, p[1]);
}

static void draw(u8 *hud, u32 where) {
  const u32 tall = places[where].tall, x = places[where].list_x, top = places[where].list_y;
  const u32 page = row / tall, pages = rows ? (rows + tall - 1) / tall : 1;
  const u8 *at_cursor = 0;
  int no_room = 0;
  for (u32 k = 0; k < tall; k++) {
    char *p = texts[k], *end = texts[k] + TEXT_BYTES - 4;
    names[k] = texts[k];
    *p = 0;
    const u32 r = page * tall + k;
    if (!rows && !k) *rf_copy(copy(rf_copy(p, "~C09"), nothing, end), "~C00") = 0;
    if (r >= rows) continue;
    const u8 *recipe = recipes[r];
    const int none = full(recipe, listed[r], where);
    if (r == row) at_cursor = recipe, no_room = none;
    /* The icon's room first. */
    p = copy(rf_copy(p, none ? "   ~C09" : "   "), item_name(result_of(recipe)), end);
    *rf_copy(p, none ? "~C00" : "") = 0;
  }
  *rf_number(rf_copy(rf_number(title, page + 1), "/"), pages) = 0;
  char *h = copy(rf_copy(line, "~C05   "), heading, line + sizeof line - 4);
  *rf_copy(h, "~C00") = 0;
  if (rf_ratio_side) rf_ratio_side(RF_RATIO_RIGHT);
  rf_list_window(hud, x, top, LIST_W, tall, tall, names, line, rows ? row % tall : (u32)-1);
  print(x + LIST_W - 24 - rf_columns(title) * ADVANCE, top + RF_LIST_TITLE_Y, title);
  if (pages > 1)
    rf_call8(rf_arrows, (u32)hud, x + 6, top + RF_LIST_TITLE_Y, LIST_W - 12 - GLYPH, 0xf0, 0, 0, 0);
  for (u32 k = 0; k < tall && page * tall + k < rows; k++)
    icon(hud, result_of(recipes[page * tall + k]), x + 8, top + 0x18 + k * LINE);
  /* The card is the box's own windows' side there, and beside the list in the pouch. */
  if (rf_ratio_side && where == BOX) rf_ratio_side(RF_RATIO_LEFT);
  if (at_cursor) card(hud, where, at_cursor, no_room);
  hint(hud, places[where].hint_x, places[where].hint_y, to_items);
  if (rf_ratio_side) rf_ratio_side(RF_RATIO_AUTO);
  *(u16 *)(hud + HUD_HELP_MESSAGE) =
      (u16)(at_cursor && made(at_cursor) ? HELP_ITEM + result_of(at_cursor) : HELP_UNKNOWN);
}

/* --- START's Combine. --- */

static void forget(u8 *hud) {
  hud[COMBINE_STATE] = 0;
  hud[COMBINE_SLOT1] = hud[COMBINE_SLOT2] = 0xff;
  *(u16 *)(hud + COMBINE_ITEM1) = *(u16 *)(hud + COMBINE_ITEM2) = NO_ITEM;
}

static void pouch_run(struct rf_menu *m) {
  u8 *hud = (u8 *)m->args[0];
  const u32 b = m->args[1] & 0xffff;
  fresh = 0;
  u32 *windows = (u32 *)(hud + WINDOWS);
  *windows = (*windows & ~(u32)WINDOWS_HELP_LOW) | help_place;
  help_place = 0;
  if (by_item()) {
    if (hud[COMBINE_STATE] < COMBINE_ASKING && b & RF_BUTTON_TRIANGLE &&
        !(*windows & (WINDOWS_SORTING | WINDOWS_NO_SORT))) {
      forget(hud);
      rf_save_data()->combine_by_item = 0;
      rf_play_sound(SOUND_CHOOSE);
      m->result = 0;
      m->handled = 1;
    }
    return;
  }
  /* An ingredient gone, "Combine?" refuses as ever: confirm pressed again never meets the next row. */
  if (hud[COMBINE_STATE] >= COMBINE_ASKING) return;
  list(POUCH);
  forget(hud);
  *(u32 *)(hud + HUD_HELP) &= ~(u32)HELP_BAR;
  *windows &= ~(u32)WINDOWS_SORTING;
  m->handled = 1;
  m->result = (s32)(b & (rf_back_button() | RF_BUTTON_START));
  if (!choose(POUCH, b, POUCH_TALL)) {
    fresh = !m->result;
    return;
  }
  const u16 *p = &rf_combine_list_pairs[listed[row] * 2];
  const u8 *recipe = recipes[row];
  *(const u8 **)(hud + COMBINE_RECIPE) = recipe;
  *(u16 *)(hud + COMBINE_ITEM1) = p[0], *(u16 *)(hud + COMBINE_ITEM2) = p[1];
  hud[COMBINE_SLOT1] = (u8)slot_of(p[0]), hud[COMBINE_SLOT2] = (u8)slot_of(p[1]);
  *(s16 *)(hud + SHOWN) = (s16)(made(recipe) ? (s32)result_of(recipe) : -1);
  hud[ANSWER] = hud[COMBINE_PROBLEM] = 0;
  hud[COMBINE_STATE] = COMBINE_ASKING;
}

static void pouch_draw(struct rf_menu *m) {
  u8 *hud = (u8 *)m->args[0];
  if (hud[COMBINE_STATE] >= COMBINE_ASKING) return;
  m->handled = 1;
  if (by_item()) {
    draw_picking(m, hud, POUCH, (*(u32 *)(hud + WINDOWS) & (WINDOWS_SORTING | WINDOWS_NO_SORT)) != 0);
    return;
  }
  if (!fresh) list(POUCH);
  fresh = 0;
  draw(hud, POUCH);
  if (!rows) return;
  *(u32 *)(hud + HUD_HELP) |= HELP_BAR;
  u32 *windows = (u32 *)(hud + WINDOWS);
  help_place |= *windows & WINDOWS_HELP_COMBINE;
  *windows = (*windows & ~(u32)WINDOWS_HELP_COMBINE) | WINDOWS_HELP_LOW;
}

/* --- The Item Box's. --- */

static u32 box_slot_of(u32 item) {
  const slot_t *box = (const slot_t *)(save + SAVE_ITEM_BOX);
  for (u32 k = 0; k < ITEM_BOX_SLOTS; k++)
    if (box[k].item == item && box[k].amount > 0) return k;
  return 0xffff;
}

static void box_forget(u8 *menu) {
  menu[BOX_MENU_STEP] = BOX_PICKS;
  menu[BOX_COMBINE_BY_RECIPE] = menu[BOX_MENU_INFO] = 0;
  *(u16 *)(menu + BOX_COMBINE_ITEM1) = *(u16 *)(menu + BOX_COMBINE_ITEM2) = NO_ITEM;
}

/* The game asks how to sort, or Item filters what to show. */
static int box_asks(const u8 *menu) {
  return menu[BOX_MENU_SORTING] ||
         (rf_item_filters_open && rf_town_ready() && rf_item_filters_open());
}

static void box_run(struct rf_menu *m) {
  u8 *menu = (u8 *)m->args[0], *hud = *rf_log_object;
  const u32 b = m->args[1] & 0xffff, step = menu[BOX_MENU_STEP];
  fresh = 0;
  if (!hud || !step || step > BOX_COMBINE_ASKING) return;
  if (by_item()) {
    if (step < BOX_COMBINE_ASKING && b & RF_BUTTON_TRIANGLE && !box_asks(menu)) {
      box_forget(menu);
      rf_save_data()->combine_by_item = 0;
      rf_play_sound(SOUND_CHOOSE);
      m->result = 0;
      m->handled = 1;
    }
    return;
  }
  if (step == BOX_COMBINE_ASKING) return;
  list(BOX);
  box_forget(menu);
  menu[BOX_MENU_SORTING] = 0;
  *(u32 *)(hud + HUD_HELP) &= ~(u32)HELP_BAR;
  m->handled = 1;
  m->result = (s32)(b & (rf_back_button() | RF_BUTTON_START));
  if (!choose(BOX, b, BOX_TALL)) {
    fresh = !m->result;
    return;
  }
  const u16 *p = &rf_combine_list_pairs[listed[row] * 2];
  const u8 *recipe = recipes[row];
  *(const u8 **)(menu + BOX_COMBINE_RECIPE) = recipe;
  *(u16 *)(menu + BOX_COMBINE_ITEM1) = p[0], *(u16 *)(menu + BOX_COMBINE_ITEM2) = p[1];
  *(u16 *)(menu + BOX_COMBINE_SLOT1) = (u16)box_slot_of(p[0]);
  *(u16 *)(menu + BOX_COMBINE_SLOT2) = (u16)box_slot_of(p[1]);
  *(u16 *)(menu + BOX_SHOWN) = (u16)result_of(recipe);
  menu[BOX_UNKNOWN] = !made(recipe);
  menu[BOX_ANSWER] = menu[BOX_COMBINE_PROBLEM] = 0;
  *(u16 *)(hud + HUD_HELP_MESSAGE) =
      (u16)(made(recipe) ? HELP_ITEM + result_of(recipe) : HELP_UNKNOWN);
  menu[BOX_MENU_STEP] = BOX_COMBINE_ASKING;
}

static void box_draw(struct rf_menu *m) {
  u8 *menu = (u8 *)m->args[0], *hud = *rf_log_object;
  if (!hud || menu[BOX_MENU_STEP] >= BOX_COMBINE_ASKING) return;
  m->handled = 1;
  if (by_item()) {
    draw_picking(m, hud, BOX, box_asks(menu));
    return;
  }
  if (!fresh) list(BOX);
  fresh = 0;
  draw(hud, BOX);
  if (rows)
    rf_call8(rf_combine_list_box_help, (u32)menu, BOX_HELP_ITEM, *(u16 *)(hud + HUD_HELP_MESSAGE), (u32)-1, 0, 0, 0,
             0);
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->game == rf_combine_list_run) pouch_run(m);
  else if (m->game == rf_combine_list_draw) pouch_draw(m);
  else if (m->game == rf_combine_list_box_run) box_run(m);
  else if (m->game == rf_combine_list_box_draw) box_draw(m);
}

void rf_combine_list_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  fresh = 0;
  help_place = 0;
  rf_on(RF_HOOK_MENU, menu);
}
