/*
 * Guild perk At Ease (guild.perks): the hunter's stamina stays full until a
 * large monster spots them.
 *
 * "In combat" is the game's own engagement: a living large monster in the
 * hunter's area whose +0x503 has the hunter's bit (it sees them, or did in
 * the last `emChunk +0x146` frames; docs/monster-ai.md "Senses"). Leaving
 * the area ends it at once. Small monsters don't count. A living fortress
 * siege monster (Lao-Shan Lung, Shen Gaoren) in the area is always a fight:
 * whether it ever engages a hunter isn't known.
 *
 * Each quest frame out of combat, the current stamina (+0x55A) goes to the
 * max (+0x62E), as the game's own stamina change clamps it (EU 0x09A6A1D0).
 * The max is left alone, so hunger still shortens the bar.
 *
 * The monster manager and species table are the Vitals gauges' externs
 * (perks-vitals.c), so the perk is built when those are.
 */
#include "monsters.h"


static int at_ease(u32 p) {
  const char *a = perks[p].name, *b = "At Ease";
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}
static int calm_built(u32 p) { return (u32)rf_perks_vitals == 1 && at_ease(p); }

static void calm_frame(u8 *hud) {
  if ((u32)rf_perks_vitals != 1 || !data || !data->at_ease || !hud) return;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!hunter || rf_hunter_in_fight(*rf_perks_vitals_monsters, rf_perks_vitals_em_chunks, hunter)) return;
  const s16 max = *(const s16 *)(hunter + HUNTER_STAMINA_MAX);
  if (*(s16 *)(hunter + HUNTER_STAMINA) < max) *(s16 *)(hunter + HUNTER_STAMINA) = max;
}

static void calm_init(void) { rf_on(RF_HOOK_QUEST_FRAME, calm_frame); }
