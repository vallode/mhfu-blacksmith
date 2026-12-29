/*
 * Item filters (the box.itemFilters option): SELECT in the Item Box's Take Out
 * Item, Combine Items and Sell Item opens a list, as favorites.c's does over
 * the equipment: Sort, which asks as SELECT did, then kinds of items, each
 * showing only its own, in box order. See src/patches/item-filters.ts, which
 * finds the calls and addresses on each disc.
 *
 * It works as favorites.c's filters do. The game's cursor (the menu's +0x40)
 * stays the box slot under the blob's own cursor in the filtered list, which
 * the d-pad, L and R move. For the grid's draw the page's slots hold the
 * filtered items, and then the box is put back.
 *
 * The rows' frames, `run(menu, buttons)`, aren't handled here: the callback
 * only changes the buttons the call gets, as bulk combine and favorites take
 * the same calls after it.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/favorites.ts and item-filters.ts). */
extern const u8 rf_grid[];         /* grid(menu, cursor, flags, layout) */
extern const u8 rf_grid_layouts[]; /* its layouts, 24 bytes each */
extern u8 *const rf_grid_hud[];    /* the global holding the HUD it draws with */
extern const u8 rf_favorites_pages[]; /* pages(save): the box's, which the page number says */
extern const u8 rf_favorites_sound[]; /* sound(object, 0, id, 0, 0, 0, 0, 0, 0) */
extern u8 *const rf_favorites_sound_object[];
extern const u8 rf_item_filters_take_run[]; /* run(menu, buttons): each row's frame */
extern const u8 rf_item_filters_combine_run[];
extern const u8 rf_item_filters_sell_run[];

enum { ROW_TAKE = 1, ROW_COMBINE = 2, ROW_SELL = 5 };
/* The Item Box's menu object, with game.h's. */
#define BOX_MENU_ITEM 0x40 /* u16: the cursor's item box slot */
#define ITEM_ALCHEMY_GUIDE 6 /* in the box, it lets alchemy's recipes combine there */

#define DIRECTIONS (RF_BUTTON_UP | RF_BUTTON_RIGHT | RF_BUTTON_DOWN | RF_BUTTON_LEFT)
#define PAGES (RF_BUTTON_L | RF_BUTTON_R)
#define AWAY 4 /* pad reads without the screen's run or draw: it was left */

typedef struct {
  u16 item, amount;
} slot_t;
_Static_assert(BOX_GRID_CELLS * sizeof(slot_t) <= RF_BOX_PAGE_BYTES, "a page of items fits the kept page");

/*
 * The kinds, by item ID: the Item List's categories (scripts/item-reference-data.ts),
 * with the small ones together. Other is what no range has.
 */
enum { ALL, CONSUMABLES, TOOLS, AMMO, PLANTS, ORES, FISH, MONSTERS, JEWELS, COINS, OTHER, FILTERS };
static const struct {
  u16 first, last;
  u8 kind;
} ranges[] = {
    {7, 56, CONSUMABLES}, {57, 92, TOOLS},      {93, 135, AMMO},    {136, 160, TOOLS},
    {161, 196, PLANTS},   {197, 228, ORES},     {229, 265, FISH},   {266, 815, MONSTERS},
    {884, 943, COINS},    {944, 1115, JEWELS},
};
static const char *const names[FILTERS] = {
    "Sort",          "Consumables", "Tools",           "Ammo & Coatings", "Plants", "Ores & Spheres",
    "Fish & Bugs", "Monster Parts", "Jewels", "Coins & Tickets", "Other"};
#define LIST_COLUMNS 15

static u8 *save;
static u8 filter;     /* ALL, or the kind the row shows */
static u8 filter_row; /* the row it's for */
static u8 choosing;   /* SELECT's list is open */
static u8 choice;     /* its cursor */
static u8 away;       /* pad reads since a row ran or drew */
static u16 view;      /* the cursor in the filtered list */
static u32 filtered_pages; /* while a filtered page draws: the filter's pages */
static u16 listed[ITEM_BOX_SLOTS];

static slot_t *box(void) { return (slot_t *)(save + SAVE_ITEM_BOX); }

static void sound(u32 id) {
  if (!*rf_favorites_sound_object) return;
  rf_call9(rf_favorites_sound, (u32)*rf_favorites_sound_object, 0, id, 0, 0, 0, 0, 0, 0);
}

static u32 kind_of(u32 item) {
  for (u32 k = 0; k < sizeof ranges / sizeof *ranges; k++) {
    if (item >= ranges[k].first && item <= ranges[k].last) return ranges[k].kind;
  }
  return OTHER;
}

/* The filter's slots, in box order, in `listed`: how many. */
static u32 list(u32 f) {
  const slot_t *slots = box();
  u32 n = 0;
  for (u32 k = 0; k < ITEM_BOX_SLOTS; k++) {
    if (slots[k].item && kind_of(slots[k].item) == f) listed[n++] = (u16)k;
  }
  return n;
}

/*
 * `view` for the slot the game's cursor is on, in the list of `n`: combining can
 * empty or fill a slot before it. From a slot that's gone it goes to the next.
 */
static void follow(const u8 *menu, u32 n) {
  const u32 at = *(const u16 *)(menu + BOX_MENU_ITEM);
  view = 0;
  while (view + 1u < n && listed[view] < at) view++;
}

/* A row runs or draws: a filter from another time or another row goes. */
static void at_row(u32 row) {
  if (away > AWAY || row != filter_row) {
    filter = ALL;
    choosing = 0;
    filter_row = (u8)row;
  }
  away = 0;
}

/* Whether SELECT's list is open, for what else takes the rows' buttons (combine-list.c). */
int rf_item_filters_open(void) { return choosing; }

/* Whether the row waits for an item to be picked. */
static int picking(const u8 *menu) {
  if (menu[BOX_MENU_SORTING]) return 0;
  if (menu[BOX_MENU_ROW] == ROW_TAKE) return menu[BOX_MENU_STEP] == 0;
  if (menu[BOX_MENU_ROW] == ROW_COMBINE) return menu[BOX_MENU_STEP] == 1 || menu[BOX_MENU_STEP] == 2;
  return menu[BOX_MENU_STEP] == 1 && menu[BOX_MENU_SUB_ROW] == 0 && menu[BOX_MENU_PICK] == 0 && (s8)menu[BOX_MENU_SELLING] < 0;
}

/* A frame of the open list: what the game gets of the buttons. */
static u32 choose(u8 *menu, u32 b) {
  if (b & rf_back_button()) {
    choosing = 0;
    sound(SOUND_BACK);
    return 0;
  }
  if (b & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
    choice = (u8)((choice + (b & RF_BUTTON_UP ? FILTERS - 1 : 1)) % FILTERS);
    sound(SOUND_MENU_MOVE);
    return 0;
  }
  if (!(b & rf_confirm_button())) return 0;
  if (!choice) {
    /* Sort: the game asks, as for SELECT, of the whole box. */
    choosing = 0;
    filter = ALL;
    return RF_BUTTON_SELECT;
  }
  const u32 n = list(choice);
  if (!n) {
    sound(SOUND_REFUSED);
    return 0;
  }
  sound(SOUND_CHOOSE);
  choosing = 0;
  filter = choice;
  /* The item under the cursor stays under it if it's shown; if not, the first one. */
  u16 *cursor = (u16 *)(menu + BOX_MENU_ITEM);
  follow(menu, n);
  if (listed[view] != *cursor) *cursor = listed[0];
  return 0;
}

/* A frame of the filtered list: the d-pad and L and R move `view`; the game's cursor follows. */
static u32 steer(u8 *menu, u32 b) {
  const u32 n = list(filter);
  if (!n) {
    filter = ALL;
    return b;
  }
  follow(menu, n);
  const u32 to = rf_grid_step(view, n - 1, b);
  if (to != view) {
    view = (u16)to;
    sound(b & DIRECTIONS ? SOUND_MENU_MOVE : SOUND_PAGE);
  }
  *(u16 *)(menu + BOX_MENU_ITEM) = listed[view];
  return b & ~(u32)(DIRECTIONS | PAGES);
}

/* A row's frame: the buttons its call goes on with. */
static void run(struct rf_menu *call) {
  u8 *menu = (u8 *)call->args[0];
  u32 b = call->args[1] & 0xffff;
  if (menu[BOX_MENU_ROW] == ROW_SELL) {
    if (!menu[BOX_MENU_STEP]) filter = ALL, choosing = 0; /* back at its Items or Equipment */
    if (!menu[BOX_MENU_STEP] || menu[BOX_MENU_SUB_ROW]) return; /* the equipment: favorites.c's */
  }
  at_row(menu[BOX_MENU_ROW]);
  if (picking(menu)) {
    if (choosing) {
      b = choose(menu, b);
    } else if (b & RF_BUTTON_SELECT) {
      choosing = 1;
      choice = filter;
      menu[BOX_MENU_INFO] = 0; /* as the game's Sort closes it */
      sound(SOUND_CHOOSE);
      b = 0;
    }
    if (filter != ALL) b = steer(menu, b);
  } else {
    choosing = 0;
    /* "Combine?" still turns the grid's pages; its Yes and No keep the d-pad. */
    if (filter != ALL && menu[BOX_MENU_ROW] == ROW_COMBINE && menu[BOX_MENU_STEP] == BOX_COMBINE_ASKING)
      b = (b & ~(u32)PAGES) | steer(menu, b & PAGES);
  }
  call->args[1] = b;
}

/*
 * The grid's draw of the filtered page `view` is on. In Combine it looks for the
 * Alchemy Guide in the box, to dim what only alchemy combines, so a Guide on the
 * page is in a slot of another page meanwhile.
 */
static s32 filtered_grid(const u32 *a, u32 n) {
  slot_t *kept = (slot_t *)rf_box_page;
  const u32 first = view / BOX_GRID_CELLS * BOX_GRID_CELLS;
  slot_t *page = box() + first;
  static slot_t shown[BOX_GRID_CELLS];
  for (u32 k = 0; k < BOX_GRID_CELLS; k++) {
    if (first + k < n) shown[k] = box()[listed[first + k]];
    else shown[k].item = shown[k].amount = 0;
  }
  for (u32 k = 0; k < BOX_GRID_CELLS; k++) kept[k] = page[k], page[k] = shown[k];
  slot_t *spare = box() + (first ? 0 : BOX_GRID_CELLS);
  const slot_t spared = *spare;
  for (u32 k = 0; k < BOX_GRID_CELLS; k++) {
    if (kept[k].item == ITEM_ALCHEMY_GUIDE) *spare = kept[k];
  }
  filtered_pages = (n + BOX_GRID_CELLS - 1) / BOX_GRID_CELLS;
  const s32 result = (s32)rf_call8(rf_grid, a[0], view, a[2], a[3], 0, 0, 0, 0);
  filtered_pages = 0;
  *spare = spared;
  for (u32 k = 0; k < BOX_GRID_CELLS; k++) page[k] = kept[k];
  return result;
}

#define GLYPH 14
/* The filter's name: under the window that says what to pick, or under Combine's materials. */
#define LABEL_X 10
#define LABEL_Y 99
#define LABEL_COMBINE_X 28
#define LABEL_COMBINE_Y 192
#define LABEL_H 30
/* Two bytes a column at most, and the codes round it (a space clears SELECT's wide icon). */
#define TEXT_BYTES (LIST_COLUMNS * 2 + 16)

static char label[TEXT_BYTES], current[TEXT_BYTES];

static void show_filter(u8 *hud, const u8 *menu) {
  *rf_copy(rf_copy(label, "~B07 "), names[filter]) = 0;
  const int combining = menu[BOX_MENU_ROW] == ROW_COMBINE;
  const u32 x = combining ? LABEL_COMBINE_X : LABEL_X, y = combining ? LABEL_COMBINE_Y : LABEL_Y;
  const rf_rect r = {(u16)x,
                     (u16)y,
                     (u16)(16 + rf_columns(label) * GLYPH / 2 + 4),
                     LABEL_H,
                     GLYPH,
                     GLYPH,
                     0,
                     0,
                     (s16)(x + 8),
                     (s16)(y + 8),
                     GLYPH + 2,
                     {0}};
  rf_draw_window(hud, &r, label, 0xff);
}

/* SELECT's list, over the grid; the filter shown now in the colour of a setting's value. */
static void draw_choices(u8 *hud, u32 layout) {
  static const char *rows[FILTERS];
  const s16 *g = (const s16 *)(rf_grid_layouts + layout * BOX_GRID_LAYOUT_BYTES);
  for (u32 k = 0; k < FILTERS; k++) rows[k] = names[k];
  if (filter != ALL) {
    *rf_copy(rf_copy(rf_copy(current, "~C05"), names[filter]), "~C00") = 0;
    rows[filter] = current;
  }
  rf_list_window(hud, (u32)(g[0] + g[4] * 2), (u32)g[1], RF_LIST_WIDTH(LIST_COLUMNS), FILTERS,
                 FILTERS, rows, "Show~C00", choice);
}

static void grid(struct rf_menu *call) {
  const u32 *a = call->args;
  const u8 *menu = (const u8 *)a[0];
  const u32 row = menu[BOX_MENU_ROW];
  if (call->handled || a[2] & BOX_GRID_EQUIPMENT) return;
  if (row != ROW_TAKE && row != ROW_COMBINE && row != ROW_SELL) return;
  at_row(row);
  u32 n = 0;
  if (filter != ALL && !(a[2] & BOX_GRID_SORTED)) {
    n = list(filter);
    if (!n) filter = ALL;
    else follow(menu, n);
  }
  call->result =
      n ? filtered_grid(a, n) : (s32)rf_call8(rf_grid, a[0], a[1], a[2], a[3], 0, 0, 0, 0);
  call->handled = 1;
  u8 *hud = *rf_grid_hud;
  if (!hud || !picking(menu)) return;
  if (filter != ALL && !menu[BOX_MENU_INFO]) show_filter(hud, menu);
  if (choosing) draw_choices(hud, a[3]);
}

static void menu(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->game == rf_grid) {
    grid(call);
  } else if (call->game == rf_favorites_pages) {
    if (call->handled || !filtered_pages) return;
    call->result = (s32)filtered_pages;
    call->handled = 1;
  } else if (!call->handled) {
    /* By the row too: Item Sets' and the Wardrobe's share Sell's call. */
    const u8 *q = (const u8 *)call->args[0];
    if ((call->game == rf_item_filters_take_run && q[BOX_MENU_ROW] == ROW_TAKE) ||
        (call->game == rf_item_filters_combine_run && q[BOX_MENU_ROW] == ROW_COMBINE) ||
        (call->game == rf_item_filters_sell_run && q[BOX_MENU_ROW] == ROW_SELL))
      run(call);
  }
}

static void pad(u8 *ctrl) {
  (void)ctrl;
  if (away <= AWAY) away++;
}

void rf_item_filters_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  filter = ALL;
  choosing = 0;
  filtered_pages = 0;
  view = 0;
  away = AWAY + 1;
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_PAD, pad);
}
