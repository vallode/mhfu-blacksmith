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
 * PPSSPP before 2.0 (every release to v1.20.4, and Android's) writes its own word, an emuhack
 * (0x68xxxxxx), over the first instruction of each block of code it compiles, and a site that
 * starts a block (the return address of a call, a branch's target) reads back as one once the
 * game has run it. Change Equipment's confirmation tests its button right after a call. The
 * word can't be read there, so the table has the disc's whole word too, and the blob writes the
 * one it wants over PPSSPP's: PPSSPP then compiles that block again from it. It does that once
 * for each file after the file loads and after the setting changes, and takes a JIT's word
 * after that for what it wrote; a site with the disc's word again while it's on says the file
 * was loaded again, and it does it once more. The EBOOT imports only
 * sceKernelIcacheInvalidateAll, which PPSSPP before 2.0 takes as "drop the blocks whose words
 * changed": it doesn't put the game's words back over its own.
 *
 * What it checks of a block leaves out its last instruction when that is a branch's delay slot,
 * and well over a third of the sites are one (`beqzl` and its `andi`): Status, Reference and
 * the START menus all test back there. A word traded in one is never noticed, and the block
 * runs on as it was compiled, with the disc's button. The branch is checked, so after a trade
 * the blob changes the branch before each such site, drops the code, and puts it back and drops
 * the code again. Only this callback's thread runs the menus, so no one runs the changed branch.
 * A branch can start a block too, and read back as an emuhack: the table has its word as well.
 *
 * The pad callback is registered at boot too (runtime.c's rf_init), when there is no save:
 * the title menu, Options, Download and Install come before it, and follow the build's choice
 * (`rf_swap_confirm`) until the save's is known. The save load registers it again.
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
 * u32 its first site's address, u32 its entries (even) and u32 its sites in a delay slot, then
 * a u16 an entry: the words from the site before, shifted left once, and 1 where the disc's
 * word has ×. An entry of SKIP words is a step with no site. Then a u8 an entry, padded to a
 * word: the disc's word, as its place in the list after the groups, and SLOT for a site in a
 * delay slot. Then a u32 each of those: the disc's branch before it. Then 0, and that list.
 */
extern const u32 rf_swap_sites[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

#define CHOICES 2
#define SKIP 0x7fffu
#define SLOT 0x80u
/* The files a table has room for, 32 at most (`changed` has a bit each): there are ten. */
#define GROUPS 12

static const char *const names[CHOICES] = {"OFF", "ON"};

/* A site may hold the traded word: until a pass while off changes nothing, off has work. */
static u8 written;
/*
 * A file's sites made for the setting + 1 since it loaded, so a JIT's word at one stands for
 * what this wrote; 0 when that isn't known.
 */
static u8 settled[GROUPS];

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
  return !(word & RF_BUTTON_CIRCLE) != !(word & RF_BUTTON_CROSS);
}

/* A word PPSSPP's JIT put over the first instruction of a block it compiled. */
static int jit_word(u32 word) { return (word & 0xfc000000u) == 0x68000000u; }

static u32 entries(const u32 *group) { return group[1]; }
/* Where a group's branches are: after the three words, its u16 entries and its u8 places. */
static const u32 *branches(const u32 *group) {
  return group + 3 + entries(group) / 2 + (entries(group) + 3) / 4;
}
static const u32 *next_group(const u32 *group) { return branches(group) + group[2]; }

/* The disc's words, after the groups. */
static const u32 *disc_words(void) {
  const u32 *group = rf_swap_sites;
  while (group[0]) group = next_group(group);
  return group + 1;
}

/*
 * One file's sites: with `on` 2, whether it's loaded (at least three in four of its sites,
 * steps with no site and a JIT's words not counted, have a site's shape); otherwise each made
 * as `on` wants it (× where the disc has ○ while it's on), and whether any word changed. With
 * `known`, a JIT's word stands for what this wrote; without, the wanted word goes over it.
 */
static u32 walk(const u32 *group, u32 on, u32 known) {
  u32 *word = (u32 *)group[0];
  const u16 *entry = (const u16 *)(group + 3);
  const u8 *place = (const u8 *)(entry + entries(group));
  const u32 *disc = known || on == 2 ? 0 : disc_words();
  u32 count = 0, sites = 0, jit = 0;
  for (u32 k = 0; k < entries(group); k++) {
    const u32 step = entry[k] >> 1;
    word += step;
    if (step == SKIP) continue;
    sites++;
    const u32 cross = (entry[k] & 1) ^ on;
    if (jit_word(*word)) {
      jit++;
      if (on == 2 || known) continue;
      const u32 was = disc[place[k] & (SLOT - 1)];
      *word = cross == (entry[k] & 1) ? was : was ^ (RF_BUTTON_CIRCLE | RF_BUTTON_CROSS);
      count = 1;
      continue;
    }
    if (!shaped(*word)) continue;
    if (on == 2) {
      count++;
      continue;
    }
    if (!(*word & RF_BUTTON_CROSS) == !cross) continue;
    *word ^= RF_BUTTON_CIRCLE | RF_BUTTON_CROSS;
    count = 1;
  }
  return on == 2 ? count && count * 4 >= (sites - jit) * 3 : count;
}

/*
 * The branch before each of a file's sites in a delay slot, changed: twice puts them back. A
 * JIT's word there becomes the disc's branch, changed.
 */
static void turn_branches(const u32 *group) {
  u32 *word = (u32 *)group[0];
  const u16 *entry = (const u16 *)(group + 3);
  const u8 *place = (const u8 *)(entry + entries(group));
  const u32 *branch = branches(group);
  for (u32 k = 0; k < entries(group); k++) {
    word += entry[k] >> 1;
    if (!(place[k] & SLOT)) continue;
    word[-1] = (jit_word(word[-1]) ? *branch : word[-1]) ^ 1;
    branch++;
  }
}

static void drop_code(void) {
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

/* turn_branches for each file with a bit in `files`, and the code dropped. */
static void turn_files(u32 files) {
  for (const u32 *group = rf_swap_sites; group[0]; group = next_group(group), files >>= 1) {
    if (files & 1) turn_branches(group);
  }
  drop_code();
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
  u32 changed = 0, g = 0;
  for (const u32 *group = rf_swap_sites; group[0]; group = next_group(group), g++) {
    u8 *mine = g < GROUPS ? &settled[g] : 0;
    if (!walk(group, 2, 0)) {
      if (mine) *mine = 0;
      continue;
    }
    const u32 known = mine && *mine == on + 1;
    u32 c = walk(group, on, known);
    /* A word to change in a file this had made: loaded again, maybe compiled from the disc's. */
    if (known && c) walk(group, on, 0);
    if (mine) *mine = (u8)(on + 1);
    changed |= c << g;
  }
  if (!changed) {
    /* Off, and every loaded file has the disc's words: one loaded later comes with them too. */
    if (!on) written = 0;
    return;
  }
  written = 1;
  turn_files(changed);
  turn_files(changed);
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
    .kind = RF_ROW_SWITCH,
};

void rf_swap_confirm_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  /* What PPSSPP compiled before this, the EBOOT's above all, isn't known. */
  for (u32 g = 0; g < GROUPS; g++) settled[g] = 0;
  /*
   * Nor whether a pass before this load traded words: at boot, or for a character with it on.
   * An overlay comes back with the disc's, but the EBOOT doesn't, so the first pass looks.
   */
  written = 1;
  rf_on(RF_HOOK_PAD, pad);
}

/* After the menu's init, which empties the list of settings. */
void rf_swap_confirm_menu_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  if (rf_add_setting) rf_add_setting(&swap_confirm_setting);
}
