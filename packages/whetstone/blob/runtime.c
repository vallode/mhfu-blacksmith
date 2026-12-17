/*
 * The blob's runtime, linked into every feature build: rf_init, and the game
 * hooks' callbacks (see rf.h). Features are linked in when chosen; each has a
 * weak init (inits.h), which is 0 when it isn't linked.
 */
#include "rf.h"

/* Callbacks a hook can take: test/blob-link.test.ts checks the features' rf_on calls fit. */
#define PER_HOOK 72

/* Zeroed data comes zeroed from the file, so every load starts empty. */
static rf_hook_fn hooks[RF_HOOKS][PER_HOOK];

void rf_on(u32 hook, rf_hook_fn fn) {
  if (hook >= RF_HOOKS) return;
  for (u32 k = 0; k < PER_HOOK; k++) {
    if (!hooks[hook][k]) {
      hooks[hook][k] = fn;
      return;
    }
  }
}

static void run(u32 hook, u8 *arg) {
  for (u32 k = 0; k < PER_HOOK && hooks[hook][k]; k++) hooks[hook][k](arg);
}

void rf_hook0(u8 *arg) { run(RF_HOOK_QUEST_FRAME, arg); }
void rf_hook1(u8 *arg) { run(RF_HOOK_HUD, arg); }
void rf_hook2(u8 *arg) { run(RF_HOOK_PAD, arg); }
void rf_hook3(u8 *arg) { run(RF_HOOK_QUEST_LOAD, arg); }
void rf_hook4(u8 *arg) { run(RF_HOOK_REWARDS, arg); }
void rf_hook6(u8 *arg) { run(RF_HOOK_QUEST_CARD, arg); }
void rf_hook7(u8 *arg) { run(RF_HOOK_HIT, arg); }
void rf_hook8(u8 *arg) { run(RF_HOOK_MENU, arg); }

#define INIT(name) __attribute__((weak)) void rf_##name##_init(u32 reason, u8 *save);
#include "inits.h"
#undef INIT

static struct rf_save_data *save_data;

struct rf_save_data *rf_save_data(void) { return save_data; }

/* rf.h: a menu's mask as the player presses it, × and ○ traded while Swap × and ○ is on. */
u32 rf_swap_mask(u32 mask) {
  if (!rf_swap_confirm_on || !rf_swap_confirm_on()) return mask;
  return (mask & ~(u32)(RF_BUTTON_CIRCLE | RF_BUTTON_CROSS)) | ((mask & RF_BUTTON_CIRCLE) << 1) |
         ((mask & RF_BUTTON_CROSS) >> 1);
}
static struct rf_save_more *save_more;
struct rf_save_more *rf_save_more(void) { return save_more; }

/*
 * Received Guild Cards: 96 slots at save +0x4A58, each with a summary and a
 * table entry the compaction moves with it (src/patches/guild-card-space.ts).
 */
#define CARDS 0x4A58
#define CARD_BYTES 4216
#define CARD_SUMMARIES 0x687D0
#define CARD_SUMMARY_BYTES 40
#define CARD_TABLE 0x6A384
/* Discs from before 2026.12.03.12 kept 3 cards and loaded the blob into the rest, from slot 3. */
#define OLD_KEPT 3
#define OLD_SLOTS_END ((RF_SAVE_DATA - CARDS) / CARD_BYTES)
#define BLOB_MAGIC 0x31554652 /* "RFU1" */
/*
 * The save data slot's last word: "RFC1" once one of those discs has loaded
 * the save (the last of them; the first left only the blob's header).
 */
#define CARDS_LAYOUT (RF_SAVE_DATA + RF_SAVE_DATA_BYTES - 4)
#define CARDS_LAYOUT_MAGIC 0x31434652 /* "RFC1" */
_Static_assert(RF_SAVE_MORE == CARDS + RF_SAVE_MORE_CARD * CARD_BYTES, "the card RF_SAVE_MORE is");
_Static_assert(sizeof(struct rf_save_data) <= RF_SAVE_DATA_BYTES - 4,
               "the save data's last word is the cards layout mark");

static void clear_words(u8 *from, u32 bytes) {
  volatile u32 *word = (volatile u32 *)from;
  for (u32 k = 0; k < bytes / 4; k++) word[k] = 0;
}

/*
 * The game would list the old blob's bytes in a save played on such a disc as
 * cards. The mark says they're there (or, from discs before the mark, the
 * blob's header at slot 3): those slots never held a card then, so they're
 * cleared with their summaries and table entries. A load that failed there
 * leaves the bytes without the header, so the mark is what finds them.
 */
static void clear_old_blob(u8 *save) {
  volatile u32 *mark = (volatile u32 *)(save + CARDS_LAYOUT);
  const struct rf_save_data *data = (const struct rf_save_data *)(save + RF_SAVE_DATA);
  int marked = data->magic == RF_SAVE_DATA_MAGIC && *mark == CARDS_LAYOUT_MAGIC;
  if (!marked && *(volatile u32 *)(save + CARDS + OLD_KEPT * CARD_BYTES) != BLOB_MAGIC) return;
  u32 slots = OLD_SLOTS_END - OLD_KEPT;
  clear_words(save + CARDS + OLD_KEPT * CARD_BYTES, slots * CARD_BYTES);
  clear_words(save + CARD_SUMMARIES + OLD_KEPT * CARD_SUMMARY_BYTES, slots * CARD_SUMMARY_BYTES);
  clear_words(save + CARD_TABLE + OLD_KEPT * 4, slots * 4);
  *mark = 0;
}

void rf_init(u32 reason, u8 *save, u8 *blob) {
  (void)blob;
  /* The game's calls reach the hooks from here on, with nothing registered until a save is loaded. */
  if (reason == RF_BOOT) return;
  for (u32 h = 0; h < RF_HOOKS; h++) {
    for (u32 k = 0; k < PER_HOOK; k++) hooks[h][k] = 0;
  }
  clear_old_blob(save);
  save_data = (struct rf_save_data *)(save + RF_SAVE_DATA);
  if (save_data->magic != RF_SAVE_DATA_MAGIC) {
    volatile u32 *word = (volatile u32 *)save_data;
    for (u32 k = 0; k < RF_SAVE_DATA_BYTES / 4; k++) word[k] = 0;
    save_data->magic = RF_SAVE_DATA_MAGIC;
    /* A save new to Whetstone: the welcome window shows (intro.c). */
    save_data->intro = RF_INTRO_DUE;
  }
  save_more = (struct rf_save_more *)(save + RF_SAVE_MORE);
  if (save_more->magic != RF_SAVE_MORE_MAGIC) {
    /*
     * What the slots held were received cards (the game kept more before): this one and the
     * spare ones before it, each with its summary and table entry.
     */
    const u32 slots = RF_SAVE_MORE_CARD + 1 - RF_SPARE_CARD;
    clear_words(save + CARDS + RF_SPARE_CARD * CARD_BYTES, slots * CARD_BYTES);
    clear_words(save + CARD_SUMMARIES + RF_SPARE_CARD * CARD_SUMMARY_BYTES, slots * CARD_SUMMARY_BYTES);
    clear_words(save + CARD_TABLE + RF_SPARE_CARD * 4, slots * 4);
    save_more->magic = RF_SAVE_MORE_MAGIC;
  }
#define INIT(name) \
  if (rf_##name##_init) rf_##name##_init(reason, save);
#include "inits.h"
#undef INIT
}

/* --- A list window, as the game's: box() from a template like its menus'. --- */

__attribute__((weak)) extern const u8 rf_box[]; /* box(hud, list, title, cursor, alpha, names) */

/*
 * What box() reads: window()'s rect, then its rows and their names, and
 * where its title and cursor bar go (EU 0x0882FA24 makes one from a
 * template; colour 5 is the title's, style 3 the START menu's frame).
 */
struct list_window {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u16 line_height, rows;
  const char *const *names;
  u32 flags;
  u16 bar_x, bar_y, bar_w, bar_h;
  u16 title_x, title_y;
};

void rf_list_window(u8 *hud, u32 x, u32 y, u32 w, u32 tall, u32 rows, const char *const *names,
                    const char *title, u32 cursor) {
  const u16 line = RF_LIST_GLYPH + 2;
  struct list_window l;
  l.x = (u16)x, l.y = (u16)y, l.w = (u16)w;
  l.h = (u16)(line * (tall + 1) + 0x10);
  l.glyph_w = l.glyph_h = RF_LIST_GLYPH;
  l.colour = 5, l.style = 3;
  l.text_x = (s16)(x + 8), l.text_y = (s16)(y + 0x19);
  l.line_height = line, l.rows = (u16)rows;
  l.names = names;
  l.flags = 0x8000c040;
  l.bar_x = (u16)(x + 6), l.bar_y = (u16)(l.text_y - 2), l.bar_w = (u16)(w - 12);
  l.bar_h = (u16)(line + 1);
  l.title_x = (u16)(x + 8), l.title_y = (u16)(y + RF_LIST_TITLE_Y);
  /* 3: the names are string pointers; 0xff opaque. */
  rf_call8(rf_box, (u32)hud, (u32)&l, (u32)title, cursor, 0xff, 3, 0, 0);
}

__attribute__((weak)) extern const u8 rf_print[]; /* print(printer, x, y, format, ...) */

void rf_button_hint(u8 *printer, u32 x, u32 y, const char *icon, u32 text_x, const char *text) {
  printer[PRINTER_GLYPH_W] = 14, printer[PRINTER_GLYPH_H] = 16;
  rf_call8(rf_print, (u32)printer, x, y, (u32)"%s", (u32)icon, 0, 0, 0);
  printer[PRINTER_GLYPH_H] = 14;
  rf_call8(rf_print, (u32)printer, x + text_x, y, (u32)"%s", (u32)text, 0, 0, 0);
}

/*
 * A box grid's cursor after a press, in a list of `last` + 1 cells, 10 a row
 * and 100 a page: → and ← wrap through the list, ↓ and ↑ go a row (to the
 * last cell, or round to the first row's column), L and R a page.
 */
u32 rf_grid_step(u32 view, u32 last, u32 b) {
  const u32 col = view % 10;
  if (b & RF_BUTTON_RIGHT) return view < last ? view + 1u : 0;
  if (b & RF_BUTTON_LEFT) return view ? view - 1u : last;
  if (b & RF_BUTTON_DOWN) {
    if (view + 10 <= last) return view + 10;
    return view / 10 == last / 10 ? col : last;
  }
  if (b & RF_BUTTON_UP) {
    if (view >= 10) return view - 10;
    return last / 10 * 10 + col <= last ? last / 10 * 10 + col : last;
  }
  if (b & RF_BUTTON_L) return view >= 100 ? view - 100 : view;
  if (b & RF_BUTTON_R) {
    if (view + 100 <= last) return view + 100;
    if (view / 100 < last / 100) return last;
  }
  return view;
}

u8 rf_box_page[RF_BOX_PAGE_BYTES];
