/*
 * Swap × and ○ (mods.swapConfirm): confirm and back trade buttons, as a Japanese disc has them
 * against a European one, and nothing else does: the hunter's actions (attacks, rolls,
 * gathering, carving, the Supply Box, the item bar) keep the disc's buttons.
 *
 * The EU release traded the two buttons in the game's menus and prompts, and in talking to
 * people in town, test by test: `rf_swap_sites` lists those tests on this disc (the game's
 * instructions, src/patches/swap-confirm-sites.ts), each with the button the disc has in it.
 * While this is on, the pad callback writes each with its two bits traded, and puts the
 * disc's back while it's off; an overlay loaded again comes back with the disc's words, and
 * gets them on the next frame, before the game reads the pad. Overlays share their address:
 * a file whose sites aren't mostly tests is another overlay's code, and is left alone.
 *
 * Whetstone's own menus follow through rf_swap_mask (runtime.c). The icons the game draws
 * for the two buttons (text's ~B00 and ~B01, the HUD's) are cells of one texture, which
 * button-icons.c rewrites with the circle and cross cells traded while this is on
 * (`rf_swap_confirm_on`). See src/patches/swap-confirm.ts.
 */
#include "rf.h"

/* Constant, not an address: 1 off, 2 on. */
extern const u8 rf_swap_confirm[];
/*
 * The tests the EU release traded (src/patches/swap-confirm.ts, swapSites): a group a file,
 * u32 its first site's address and u32 its entries, then a u16 an entry, padded to a word:
 * the words from the site before, shifted left once, and 1 where the disc's word has ×.
 * An entry of SKIP words is a step with no site. Then 0.
 */
extern const u32 rf_swap_sites[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

#define CHOICES 2
#define PAD_CIRCLE 0x2000u
#define PAD_CROSS 0x4000u
#define SKIP 0x7fffu

static const char *const names[CHOICES] = {"OFF", "ON"};

/* A site may hold the traded word: until a pass while off changes nothing, off has work. */
static u8 written;

static u32 setting(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 chosen = d ? d->swap_confirm : 0;
  return chosen && chosen <= CHOICES ? chosen - 1u : (u32)rf_swap_confirm - 1u;
}

/* For button-icons.c and rf_swap_mask: the icons and Whetstone's menus follow. */
u32 rf_swap_confirm_on(void) { return setting(); }

/* A site's shape: andi, ori, xori, or addiu from $zero, with one of the two bits. */
static int shaped(u32 word) {
  const u32 op = word >> 26;
  if (op != 0x0c && op != 0x0d && op != 0x0e && !(op == 0x09 && !((word >> 21) & 31))) return 0;
  return !(word & PAD_CIRCLE) != !(word & PAD_CROSS);
}

/*
 * One file's sites: with `on` 2, whether it's loaded (at least three in four of its sites,
 * steps with no site not counted, have a site's shape); otherwise each made as `on` wants it
 * (× where the disc has ○ while it's on), and whether any word changed.
 */
static u32 walk(const u32 *group, u32 on) {
  u32 *word = (u32 *)group[0];
  const u16 *entry = (const u16 *)(group + 2);
  u32 count = 0, sites = 0;
  for (u32 k = 0; k < group[1]; k++) {
    const u32 step = entry[k] >> 1;
    word += step;
    if (step == SKIP) continue;
    sites++;
    if (!shaped(*word)) continue;
    if (on == 2) {
      count++;
      continue;
    }
    const u32 cross = (entry[k] & 1) ^ on;
    if (!(*word & PAD_CROSS) == !cross) continue;
    *word ^= PAD_CIRCLE | PAD_CROSS;
    count = 1;
  }
  return on == 2 ? count * 4 >= sites * 3 : count;
}

/*
 * Every frame, before the game reads the pad: each file's sites as the setting wants them.
 * Overlays share their address, so a file whose sites aren't mostly a site's shape is
 * another's code, and is left alone; a site another feature changed is left too.
 */
static void pad(u8 *ctrl) {
  (void)ctrl;
  const u32 on = setting();
  if (!on && !written) return;
  u32 changed = 0;
  for (const u32 *group = rf_swap_sites; group[0]; group += 2 + (group[1] + 1) / 2) {
    if (walk(group, 2)) changed |= walk(group, on);
  }
  if (!changed) {
    /* Off, and every loaded file has the disc's words: one loaded later comes with them too. */
    if (!on) written = 0;
    return;
  }
  written = 1;
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

static void set(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (!d || c >= CHOICES) return;
  d->swap_confirm = (u8)(c + 1);
  if (rf_button_icons_refresh) rf_button_icons_refresh();
}

static const struct rf_setting swap_confirm_setting = {
    "Swap X and O",
    "Trade X and O in menus and\nwhen talking: confirm and\nback. Fighting, gathering\nand carving keep theirs.",
    names,
    CHOICES,
    setting,
    set,
    RF_GROUP_ACCESS,
};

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
