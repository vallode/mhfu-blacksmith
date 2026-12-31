/*
 * The Peddling Granny sells her five stocks at once (the village.peddlerStock
 * option). Today's comes first, then the rest, each item once. On her two sale
 * days, stocks 4 and 5, what's in today's stock is half price, as on the disc;
 * the rest isn't, and what is has -50% by its price. SELECT in her Buy lists
 * shows one kind of item, as item-filters.c's does in the Item Box. See
 * src/patches/peddler-stock.ts, which finds the calls and addresses on each
 * disc.
 *
 * Her shop is the item shops' own screen. It asks for a list of item IDs once,
 * as it opens, and makes its rows from it each time Buy opens or something is
 * bought. So the list is here, and a filter fills it again and has the game
 * make the rows.
 */
#include "rf.h"
#include "rf-util.h"
#include "item-kinds.h"

/* Found per disc (src/patches/peddler-stock.ts). */
extern const u8 rf_peddler_list[];          /* list(): today's stock */
extern const u8 rf_peddler_half[];          /* half(shop): whether an item is half price, the item in $s2 */
extern const u8 rf_peddler_pick[];          /* pick(shop): a frame of the list of items */
extern const u8 rf_peddler_draw[];          /* draw(shop): that list */
extern const u8 rf_peddler_rows[];          /* rows(shop): makes its rows */
extern const u8 rf_peddler_input[];         /* input(save): the buttons pressed or repeating */
extern const u16 *const rf_peddler_lists[]; /* her stocks: item IDs, each up to 0xFFFF */
extern u8 *const rf_peddler_hud[];          /* the global holding the HUD */
extern const u8 rf_peddler_stock_at[];      /* where the save keeps which stock she has */
/* 1 when stock 1 is unlocked for everyone, or 0: weak, or clang takes it for true. */
__attribute__((weak)) extern const u8 rf_peddler_bonus[];

/* The shop's object. */
#define SHOP_NPC 0x04    /* u8 *: whose it is */
#define SHOP_ROWS 0x10   /* u8 *: the list's rows, ROW_BYTES each */
#define SHOP_STEP 0x21   /* 6 while an item is picked */
#define SHOP_VIEW 0x22   /* 0 for the list, else □'s Info */
#define SHOP_ROW 0x24    /* Buy, Sell, Buy to Item Box */
#define SHOP_PAGE 0x32   /* s16 */
#define SHOP_LINE 0x3c   /* s16: the cursor on the page */
#define SHOP_CURSOR 0x40 /* s32: and in the list */
#define SHOP_COUNT 0x48  /* s32: how many rows */
enum { ROW_BUY, ROW_SELL, ROW_BUY_TO_BOX };
#define STEP_PICKING 6
#define ROW_BYTES 16
#define ROW_PRICE 0x00 /* u32 */
#define ROW_ITEM 0x0c  /* u16 */
#define PAGE_ROWS 8

/* What pick() gives. */
#define PICK_STAYS 2
#define PICK_BACK 3

#define END 0xffff
#define MOST_ITEMS 400 /* the discs' five have 169, and 76 kinds; randomfu's can be longer */
#define BONUS_STOCK 0
#define FIRST_SALE 3 /* stocks 4 and 5 */
/* A bonus the player downloaded: the save's word of them, and hers. */
#define SAVE_BONUSES 0x6adf8
#define BONUS_PEDDLER 0x1000

static u8 *save;
static u16 stock[MOST_ITEMS + 1];
static u8 filter;            /* KIND_ALL, or the kind the list shows */
static u8 choosing;          /* SELECT's list is open */
static u8 choice;            /* its cursor, in `kinds` */
static u8 kinds[ITEM_KINDS]; /* the kinds she has, after KIND_ALL */
static u32 kind_count;

/* As the shop reads it: past the five stocks is the second. */
static u32 today(void) {
  const u32 at = save[(u32)rf_peddler_stock_at];
  return at < PEDDLER_STOCKS ? at : 1;
}

static int has(const u16 *list, u32 item) {
  for (; *list != END; list++) {
    if (*list == item) return 1;
  }
  return 0;
}

/* Stock 1 is a download's: only where it's unlocked, or she has it now. */
static int sold(u32 k) {
  return k != BONUS_STOCK || (u32)rf_peddler_bonus || today() == BONUS_STOCK ||
         *(const u32 *)(save + SAVE_BONUSES) & BONUS_PEDDLER;
}

/* Fills `stock` with what the filter shows, and `kinds` with all she has. */
static void fill(void) {
  const u32 first = today();
  u32 n = 0, seen = 0;
  stock[0] = END;
  for (u32 k = 0; k <= PEDDLER_STOCKS; k++) {
    /* Today's, then each in turn. */
    const u32 from = k ? k - 1 : first;
    if ((k && from == first) || !sold(from)) continue;
    for (const u16 *item = rf_peddler_lists[from]; *item != END && n < MOST_ITEMS; item++) {
      const u32 kind = item_kind(*item);
      seen |= 1u << kind;
      if ((filter != KIND_ALL && kind != filter) || has(stock, *item)) continue;
      stock[n++] = *item;
      stock[n] = END;
    }
  }
  kind_count = 0;
  for (u32 k = 0; k < ITEM_KINDS; k++) {
    if (k == KIND_ALL || seen >> k & 1) kinds[kind_count++] = (u8)k;
  }
}

/* On her sale days today's stock is half price, and only that. */
static int on_sale(u32 item) {
  const u32 k = today();
  return k >= FIRST_SALE && has(rf_peddler_lists[k], item);
}

static int hers(const u8 *shop) {
  return (*(const u8 *const *)(shop + SHOP_NPC))[NPC_ROLE] == NPC_ROLE_PEDDLER;
}

/* Shows `kind`'s items, from the first. */
static void show(u8 *shop, u32 kind) {
  filter = (u8)kind;
  fill();
  *(s16 *)(shop + SHOP_PAGE) = 0;
  *(s16 *)(shop + SHOP_LINE) = 0;
  *(s32 *)(shop + SHOP_CURSOR) = 0;
  rf_call8(rf_peddler_rows, (u32)shop, 0, 0, 0, 0, 0, 0, 0);
}

/* A frame of the open list of kinds. */
static void choose(u8 *shop, u32 b) {
  if (b & rf_back_button()) {
    choosing = 0;
    rf_play_sound(SOUND_BACK);
  } else if (b & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
    choice = (u8)((choice + (b & RF_BUTTON_UP ? kind_count - 1 : 1)) % kind_count);
    rf_play_sound(SOUND_MENU_MOVE);
  } else if (b & rf_confirm_button()) {
    choosing = 0;
    rf_play_sound(SOUND_CHOOSE);
    show(shop, kinds[choice]);
  }
}

static s32 pick(u8 *shop) {
  const u32 b = rf_call8(rf_peddler_input, (u32)save, 0, 0, 0, 0, 0, 0, 0) & 0xffff;
  if (choosing) {
    choose(shop, b);
    return PICK_STAYS;
  }
  if (b & RF_BUTTON_SELECT) {
    choosing = 1;
    choice = 0;
    for (u32 k = 0; k < kind_count; k++) {
      if (kinds[k] == filter) choice = (u8)k;
    }
    shop[SHOP_VIEW] = 0;
    rf_play_sound(SOUND_CHOOSE);
    return PICK_STAYS;
  }
  const s32 result = (s32)rf_call8(rf_peddler_pick, (u32)shop, 0, 0, 0, 0, 0, 0, 0);
  if (result == PICK_BACK && filter != KIND_ALL) {
    /* Out of the list: the next one opens with everything. */
    filter = KIND_ALL;
    fill();
  }
  return result;
}

#define GLYPH 14
#define LIST_COLUMNS 15
/* Under the window that says what to pick, left of the items. */
#define LEFT 8
#define LABEL_Y 104
#define LABEL_H 30
#define LIST_Y 104
#define LIST_BOTTOM 264 /* a longer list (randomfu's stocks can have every kind) starts higher */
/* Two bytes a column at most, and the codes round it (a space clears SELECT's wide icon). */
#define TEXT_BYTES (LIST_COLUMNS * 2 + 16)

static char label[TEXT_BYTES], current[TEXT_BYTES];

/* SELECT and what it does, or the kind that shows. */
static void show_filter(u8 *hud) {
  *rf_copy(rf_copy(label, "~B07 "), filter == KIND_ALL ? "Show" : item_kind_names[filter]) = 0;
  const rf_rect r = {LEFT,
                     LABEL_Y,
                     (u16)(16 + rf_columns(label) * GLYPH / 2 + 4),
                     LABEL_H,
                     GLYPH,
                     GLYPH,
                     0,
                     0,
                     LEFT + 8,
                     LABEL_Y + 8,
                     GLYPH + 2,
                     {0}};
  rf_draw_window(hud, &r, label, 0xff);
}

/* SELECT's list; the kind shown now in the colour of a setting's value. */
static void draw_choices(u8 *hud) {
  static const char *rows[ITEM_KINDS];
  for (u32 k = 0; k < kind_count; k++) {
    rows[k] = kinds[k] == KIND_ALL ? "All" : item_kind_names[kinds[k]];
    if (kinds[k] != filter) continue;
    *rf_copy(rf_copy(rf_copy(current, "~C05"), rows[k]), "~C00") = 0;
    rows[k] = current;
  }
  const u32 tall = (RF_LIST_GLYPH + 2) * (kind_count + 1) + 0x10; /* as rf_list_window has it */
  const u32 y = LIST_Y + tall > LIST_BOTTOM ? LIST_BOTTOM - tall : LIST_Y;
  rf_list_window(hud, LEFT, y, RF_LIST_WIDTH(LIST_COLUMNS), kind_count, kind_count, rows,
                 "Show~C00", choice);
}

/*
 * Between the names, up to 16 columns from 280 in any language, and the sale's
 * prices, three digits from 432 at most. Four fit; randomfu's stocks can have
 * more, and the tag moves left for those. The rows are the same on every disc.
 */
#define SALE_X 396
#define SALE_Y 48
#define SALE_ROW_H 16
#define SALE_COLOUR 5 /* yellow, ~C05 */

/* -50% on the page's rows that are half price, greyed ones too. */
static void mark_sale(const u8 *shop) {
  u8 *printer = *rf_printer;
  const s32 first = *(const s16 *)(shop + SHOP_PAGE) * PAGE_ROWS;
  const s32 count = *(const s32 *)(shop + SHOP_COUNT);
  const u8 *row = *(const u8 *const *)(shop + SHOP_ROWS) + first * ROW_BYTES;
  const u8 w = printer[PRINTER_GLYPH_W], h = printer[PRINTER_GLYPH_H];
  const u8 colour = printer[PRINTER_COLOUR];
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  printer[PRINTER_COLOUR] = SALE_COLOUR;
  for (s32 k = 0; k < PAGE_ROWS && first + k < count; k++, row += ROW_BYTES) {
    if (!on_sale(*(const u16 *)(row + ROW_ITEM))) continue;
    u32 x = SALE_X;
    for (u32 price = *(const u32 *)(row + ROW_PRICE); price >= 10000; price /= 10) x -= GLYPH / 2;
    rf_call8(rf_print, (u32)printer, x, (u32)(SALE_Y + k * SALE_ROW_H), (u32)"%s",
             (u32)"-50%", 0, 0, 0);
  }
  printer[PRINTER_GLYPH_W] = w, printer[PRINTER_GLYPH_H] = h;
  printer[PRINTER_COLOUR] = colour;
}

static void menu(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  if (call->game == rf_peddler_list) {
    filter = KIND_ALL;
    choosing = 0;
    fill();
    call->result = (s32)(u32)stock;
    call->handled = 1;
    return;
  }
  const int half = call->game == rf_peddler_half, picks = call->game == rf_peddler_pick;
  if (!half && !picks && call->game != rf_peddler_draw) return;
  u8 *shop = (u8 *)call->args[0];
  if (!hers(shop)) return;
  if (half) {
    call->result = on_sale(call->s2 & 0xffff);
    call->handled = 1;
    return;
  }
  if (shop[SHOP_ROW] == ROW_SELL) return; /* SELECT sorts the pouch there */
  call->handled = 1;
  if (picks) {
    call->result = pick(shop);
    return;
  }
  call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
  mark_sale(shop);
  u8 *hud = *rf_peddler_hud;
  if (!hud || shop[SHOP_STEP] != STEP_PICKING || shop[SHOP_VIEW]) return;
  if (choosing) draw_choices(hud);
  else show_filter(hud);
}

void rf_peddler_stock_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  filter = KIND_ALL;
  choosing = 0;
  rf_on(RF_HOOK_MENU, menu);
}
