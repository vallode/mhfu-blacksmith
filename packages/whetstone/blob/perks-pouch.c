/*
 * Guild perks Belt Pouch, Field Satchel and Bottomless Pouch (guild.perks):
 * the item pouch has 8 more slots with each, 32, 40 and then 48, a road off
 * Tool Belt's island in the Field Pouch.
 *
 * Owned, each is a bit of rf_save_data's pouch_perks, which pouch-slots.c
 * (linked whenever guild.perks is on) reads for the pouch's slots. A refund
 * takes the last 8 away again, so it waits until they're empty.
 */
#include "rf.h"

/* pouch-slots.c's, linked only where its sites were found: the perks are for sale only there. */
__attribute__((weak)) void rf_pouch_home(void);

#define POUCH_PERKS 3
#define POUCH_GAME_SLOTS 24
#define POUCH_PERK_SLOTS 8

/* Its perks' bits in pouch_perks: 0 Belt Pouch, 1 Field Satchel, 2 Bottomless Pouch; -1 for another perk. */
static s32 pouch_perk(u32 p) {
  static const char *const names[POUCH_PERKS] = {"Belt Pouch", "Field Satchel", "Bottomless Pouch"};
  for (s32 k = 0; k < POUCH_PERKS; k++) {
    const char *a = perks[p].name, *b = names[k];
    while (*a && *a == *b) a++, b++;
    if (*a == *b) return k;
  }
  return -1;
}

static int pouch_built(u32 p) { return rf_pouch_home && pouch_perk(p) >= 0; }

/*
 * Whether a refund of `p` must wait: it's the last of its perks owned (the road's edge), and
 * the 8 slots it would take away hold something. Refunds happen in the Guild Hall, where the
 * town's window is at 0, so slots 24 on are in the live pouch.
 */
static int pouch_kept(u32 p) {
  /* Without pouch-slots.c the pouch is the game's 24: its saved slots past them are left alone. */
  if (!rf_pouch_home) return 0;
  const s32 k = pouch_perk(p);
  if (k < 0 || !data || !((data->pouch_perks >> k) & 1) || (data->pouch_perks >> (k + 1))) return 0;
  u32 owned_n = 0;
  for (u32 b = 0; b < POUCH_PERKS; b++) owned_n += (data->pouch_perks >> b) & 1;
  const u32 last = POUCH_GAME_SLOTS + owned_n * POUCH_PERK_SLOTS;
  for (u32 s = last - POUCH_PERK_SLOTS; s < last; s++) {
    if (data->pouch[s][0] && data->pouch[s][1]) return 1;
  }
  return 0;
}
