/*
 * Guild perks Iron Skull and Wyvern Skull (guild.perks): the hunter takes 10,
 * then 25, more stun before they're dizzy, and the raised threshold also
 * gets them up quickly after a knockdown.
 *
 * The game tests the stun gauge (hunter +0x440) with slti reg, reg, 50 in
 * game_task, in 14 places (one of them the knockdown quick-recovery gate);
 * src/patches/perks-stun.ts lists those instructions per disc.
 * Each quest frame writes the threshold the perks owned give into them, 50
 * with neither, so another save loaded gets the game's again.
 */
#include "rf.h"

/* The tests' addresses, 0 last; absent when they weren't found. */
extern const u32 rf_perks_stun_tests[] __attribute__((weak));

#define STUN_SLTI 0x0a
#define STUN_DIZZY 50
#define STUN_IRON 60
#define STUN_WYVERN 75

/* Its perks' bits in stun_perks: 0 Iron Skull, 1 Wyvern Skull; -1 for another perk. */
static s32 stun_perk(u32 p) {
  static const char *const names[] = {"Iron Skull", "Wyvern Skull"};
  for (s32 k = 0; k < 2; k++) {
    const char *a = perks[p].name, *b = names[k];
    while (*a && *a == *b) a++, b++;
    if (*a == *b) return k;
  }
  return -1;
}

static int stun_built(u32 p) { return (u32)rf_perks_stun_tests != 0 && stun_perk(p) >= 0; }

/* The game_task overlay can be loaded again, so this checks every quest frame. */
static void stun_frame(u8 *hud) {
  if ((u32)rf_perks_stun_tests == 0 || !data) return;
  const u32 want = data->stun_perks & 2 ? STUN_WYVERN : data->stun_perks & 1 ? STUN_IRON : STUN_DIZZY;
  int changed = 0;
  for (const u32 *test = rf_perks_stun_tests; *test; test++) {
    u32 *w = (u32 *)*test;
    const u32 now = *w & 0xffff;
    if (*w >> 26 != STUN_SLTI || now == want) continue;
    if (now != STUN_DIZZY && now != STUN_IRON && now != STUN_WYVERN) continue;
    *w = (*w & 0xffff0000) | want;
    changed = 1;
  }
  if (!changed) return;
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

static void stun_init(void) { rf_on(RF_HOOK_QUEST_FRAME, stun_frame); }
