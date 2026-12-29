/*
 * Whose save the character select screen's hunters are drawn from, for Hide
 * helmet and the Wardrobe (save-preview.h). src/patches/save-preview.ts says
 * what the game does.
 *
 * Hook 8 takes two calls there: the step that builds the three hunters, asked
 * every frame until they're loaded, and one the routine that draws them makes
 * once a frame. The screen is up while either came in the last few frames.
 *
 * The screen is there before any save has loaded: runtime.c registers this at
 * boot too. It's there again after one, back at the title.
 */
#include "save-preview.h"
#include "save-file.h"

/*
 * The two calls' numbers. Not told by their targets: the town and quests move
 * their hunters with the same function, and Wall transparency and others take those calls.
 */
extern const u8 rf_preview_build_site[];
extern const u8 rf_preview_draw_site[];

/* Pad frames the screen stays up for after a call: the game asks between them too. */
#define LASTS 8
static u32 left;

const u8 *rf_save_preview(u32 n) {
  if (!left || n >= SLOTS) return 0;
  const u8 *select = *rf_last_played_select;
  if (!rf_in_ram_words(select)) return 0;
  const u8 *file = *(const u8 *const *)(select + SELECT_FILE);
  return rf_in_ram_words(file) ? file + FILE_SLOTS + n * SLOT_BYTES - SLOT_FROM : 0;
}

/* The calls stay the game's. */
static void call(u8 *arg) {
  const u32 site = ((const struct rf_menu *)arg)->site;
  if (site == (u32)rf_preview_build_site || site == (u32)rf_preview_draw_site) left = LASTS;
}

static void frame(u8 *ctrl) {
  (void)ctrl;
  if (left) left--;
}

void rf_save_preview_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, call);
  rf_on(RF_HOOK_PAD, frame);
}
