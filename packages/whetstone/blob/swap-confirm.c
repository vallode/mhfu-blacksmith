/*
 * Swap × and ○ (mods.swapConfirm): the game's confirm and back buttons trade places, as a
 * Japanese disc has them against a European one. The pad callback swaps the two bits of the
 * system's SceCtrlData before the game reads it, so every menu, prompt and action (the game's
 * and Whetstone's) works on the swapped buttons. The icons the game draws for them (text's
 * ~B00 and ~B01, the HUD's) are cells of one texture, which button-icons.c rewrites with the
 * circle and cross cells traded while this is on (`rf_swap_confirm_on`).
 * See src/patches/swap-confirm.ts.
 */
#include "rf.h"

/* Constant, not an address: 1 off, 2 on. */
extern const u8 rf_swap_confirm[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

#define CHOICES 2
#define PAD_CIRCLE 0x2000u
#define PAD_CROSS 0x4000u

static const char *const names[CHOICES] = {"OFF", "ON"};

static u32 setting(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 chosen = d ? d->swap_confirm : 0;
  return chosen && chosen <= CHOICES ? chosen - 1u : (u32)rf_swap_confirm - 1u;
}

/* For button-icons.c: the icons follow. */
u32 rf_swap_confirm_on(void) { return setting(); }

static void pad(u8 *ctrl) {
  if (!ctrl || !setting()) return;
  u32 *buttons = (u32 *)(ctrl + 4);
  const u32 b = *buttons;
  *buttons = (b & ~(PAD_CIRCLE | PAD_CROSS)) | ((b & PAD_CIRCLE) ? PAD_CROSS : 0) |
             ((b & PAD_CROSS) ? PAD_CIRCLE : 0);
}

static void set(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (!d || c >= CHOICES) return;
  d->swap_confirm = (u8)(c + 1);
  if (rf_button_icons_refresh) rf_button_icons_refresh();
}

static const struct rf_setting swap_confirm_setting = {
    "Swap X and O",
    "Trade the X and O buttons:\nconfirm and back, and every\nother use, with the icons in\nprompts to match.",
    names,
    CHOICES,
    setting,
    set,
    RF_GROUP_ACCESS,
};

/* First of all the features, so every pad callback after it sees the buttons as the game will. */
void rf_swap_confirm_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_PAD, pad);
}

/* After the menu's init, which empties the list of settings. */
void rf_swap_confirm_menu_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  if (rf_add_setting) rf_add_setting(&swap_confirm_setting);
}
